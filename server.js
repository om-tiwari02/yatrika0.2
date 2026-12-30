const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dns = require('dns');
const nodemailer = require('nodemailer');
const { MongoClient, GridFSBucket } = require('mongodb');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { gzipSync, gunzipSync } = require('zlib');
const { AsyncLocalStorage } = require('async_hooks');
const { createServer } = require('node:http');
const { once } = require('node:events');

// Load local configuration without requiring a runtime dependency. Environment
// variables already provided by the host take precedence over .env values.
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) require('./environment').applyEnv(process.env,fs.readFileSync(envFile,'utf8'));
const SESSION_SECRET = String(process.env.SESSION_SECRET || '').trim();
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

if (process.env.MONGODB_DNS_SERVERS) {
  const dnsServers = process.env.MONGODB_DNS_SERVERS.split(',').map(server => server.trim()).filter(Boolean);
  if (dnsServers.length) dns.setServers(dnsServers);
}

const app = express();
app.set('trust proxy', process.env.RENDER === 'true' ? 1 : false);
const configuredOrigins = new Set(
  String(process.env.CORS_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean)
);
if (process.env.RENDER_EXTERNAL_URL) configuredOrigins.add(process.env.RENDER_EXTERNAL_URL.replace(/\/$/, ''));
app.use(cors({
  origin(origin, callback) {
    const localDevelopmentOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin || '');
    callback(null, !origin || localDevelopmentOrigin || configuredOrigins.has(origin));
  }
}));
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ limit: '25mb', extended: true }));
for (const folder of ['assets','fonts']) app.use('/' + folder, express.static(path.join(__dirname, folder)));
// Only publish the map libraries' distributable files.
for (const library of ['leaflet','leaflet.markercluster','leaflet.heat']) {
  app.use('/maps/'+library,express.static(path.join(__dirname,'node_modules',library,'dist')));
}
const { pages, browserFiles, renderPage } = require('./publicFiles.cjs');
app.get('/exifr.js', (req,res)=>res.sendFile(path.join(__dirname,'node_modules/exifr/dist/lite.umd.js')));
app.get(['/', ...pages.map(file => '/' + file)], async (req,res)=>{
  const file = req.path==='/' ? 'index.html' : req.path.slice(1).toLowerCase().replace(/\/$/,'');
  res.type('html').send(await renderPage(file, process.env));
});
app.get(browserFiles.map(file => '/' + file), (req,res) => {
  res.sendFile(path.join(__dirname, req.path.slice(1)));
});

// Vercel imports the app without running startServer. Share the first connection
// across concurrent requests and keep the public pages independent of MongoDB.
app.use('/api', async (req, res, next) => {
  if (!SESSION_SECRET || !process.env.MONGODB_URI) {
    return res.status(503).json({ status: 'unavailable', error: 'Server configuration is incomplete.' });
  }
  if (!storeReady) {
    try {
      await connectMongoStore();
    } catch {
      return res.status(503).json({ status: 'unavailable', error: 'Storage is unavailable. Please retry shortly.' });
    }
  }
  next();
});

// Every API mutation is persisted to MongoDB before its response is sent.
const requestPersistence = new AsyncLocalStorage();
app.use((req, res, next) => {
  const context = { writes: [] };
  const sendJson = res.json.bind(res);
  res.json = payload => {
    if (!context.writes.length) return sendJson(payload);
    return Promise.all(context.writes).then(() => sendJson(payload)).catch(err => {
      console.error('MongoDB write failed:', err.message);
      if (res.headersSent) return res;
      res.statusCode = 503;
      return sendJson({ error: 'MongoDB could not save this change. Please retry.' });
    });
  };
  requestPersistence.run(context, next);
});

// ---------- Signed session tokens ----------
function issueSessionToken(user) {
  const payload = {
    uid: String(user.id),
    version: user.session_version || 0,
    iat: Date.now(),
    exp: Date.now() + SESSION_TTL_MS
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${signature}`;
}

function readSessionToken(req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+([^\s]+)$/i.exec(header);
  if (!match) return null;
  if (!/^[\w-]+\.[\w-]{43}$/.test(match[1])) return null;
  const [body, signature] = match[1].split('.');
  if (!body || !signature || !/^[A-Za-z0-9_-]+$/.test(signature)) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  try {
    const providedBytes = Buffer.from(signature);
    const expectedBytes = Buffer.from(expected);
    if (providedBytes.length !== expectedBytes.length ||
        !crypto.timingSafeEqual(providedBytes, expectedBytes)) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.uid || !payload.exp || payload.exp < Date.now()) return null;
    const user = dbCache && findUserById(dbCache, payload.uid);
    if (!user || (payload.version ?? 0) !== (user.session_version || 0)) return null;
    return payload;
  } catch (err) {
    return null;
  }
}

// Attach the authenticated user (if any) and make identity-derived fields
// authoritative. Clients can no longer act as another user by sending IDs.
app.use('/api', (req, res, next) => {
  req.body ||= {};
  if (typeof req.body !== 'object' || Array.isArray(req.body) || Object.values(req.query).some(v => typeof v !== 'string' || v.length > 2048)) return res.status(400).json({ error: 'Invalid request.' });
  if (/^\/auth\/(login|signup|recovery)(\/|$)/i.test(req.path)) return next();
  const session = readSessionToken(req);
  if (session && dbCache) {
    const user = (dbCache.users || []).find(u => String(u.id) === session.uid);
    if (user) req.authUser = user;
  }
  if (req.authUser) {
    const u = req.authUser;
    // Personalised reads must reflect the token owner, not a query-string ID.
    // Express exposes `query` as a getter, so replace it with a fixed object.
    const safeQuery = { ...req.query };
    if (Object.prototype.hasOwnProperty.call(safeQuery, 'user_id')) {
      safeQuery.user_id = u.id;
    }
    Object.defineProperty(req, 'query', { value: safeQuery, writable: true, configurable: true });
    req.body = req.body || {};
    req.body.user_id = u.id;
    req.body.username = u.username;
    req.body.from_user_id = u.id;
    req.body.from_username = u.username;
    req.body.follower_id = u.id;
    req.body.reporter_id = u.id;
    req.body.id = u.id;
    if (Object.prototype.hasOwnProperty.call(req.body, 'is_verified_pro')) {
      req.body.is_verified_pro = !!u.is_verified_pro;
    }
  }
  next();
});

function requireAuth(req, res, next) {
  if (!req.authUser) {
    return res.status(401).json({ error: 'Please log in to continue.' });
  }
  next();
}

function createRateLimiter(name, maxRequests, windowMs, getKey = req => req.ip || req.socket.remoteAddress || 'unknown') {
  const buckets = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = `${name}:${String(getKey(req) || 'unknown').toLowerCase()}`;
    let bucket = buckets.get(key);
    if (!bucket || now - bucket.startedAt >= windowMs) {
      bucket = { startedAt: now, count: 0 };
      buckets.set(key, bucket);
    }
    if (buckets.size > 10000) {
      for (const [oldKey, oldBucket] of buckets) {
        if (now - oldBucket.startedAt >= windowMs) buckets.delete(oldKey);
      }
    }
    if (bucket.count >= maxRequests) {
      res.setHeader('Retry-After', String(Math.ceil((bucket.startedAt + windowMs - now) / 1000)));
      return res.status(429).json({ error: 'Too many requests. Please wait and try again.' });
    }
    bucket.count++;
    next();
  };
}

const loginRateLimit = createRateLimiter('login', 10, 15 * 60 * 1000);
const signupRateLimit = createRateLimiter('signup', 8, 60 * 60 * 1000);
const verifyOtpRateLimit = createRateLimiter('verify-otp', 20, 15 * 60 * 1000);
const plannerRateLimit = createRateLimiter('planner', 12, 60 * 1000,req=>req.authUser?.id||req.ip);
const sosRateLimit = createRateLimiter('sos', 10, 60 * 1000,req=>req.authUser?.id||req.ip);

function isAdmin(user) {
  const adminIds = new Set(String(process.env.ADMIN_USER_IDS || '').split(',').map(id => id.trim()).filter(Boolean));
  return !!user && adminIds.has(String(user.id));
}
function requireAdmin(req, res, next) {
  if (!isAdmin(req.authUser)) {
    return res.status(403).json({ error: 'Administrator access is required.' });
  }
  next();
}

// Mutations always need a session except for auth, public analytics and SOS.
const AUTH_FREE_PATHS = [/^\/auth\/(signup|signup\/verify|login|recovery|recovery\/confirm)$/, /^\/dashboard\//, /^\/(ai-planner|journey)$/, /^\/sos\/trigger$/];
app.use('/api', (req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  if (AUTH_FREE_PATHS.some(pattern => pattern.test(req.path))) return next();
  return requireAuth(req, res, next);
});

const PRIVATE_READ_PATHS = new Set([
  '/posts/saved', '/notifications', '/messages/threads', '/messages/thread'
]);
app.use('/api', (req, res, next) => {
  if (['GET','HEAD'].includes(req.method) && PRIVATE_READ_PATHS.has(req.path.toLowerCase().replace(/\/$/, ''))) return requireAuth(req, res, next);
  next();
});

// Snapshot mutations use full-state copies, so serialize them in this process.
// The message read-state endpoint also writes and must share the same queue.
let stateMutationQueue = Promise.resolve();
const community = require('./community');
const deletion = require('./accountDeletion');
const visibleDB = req => community.visible(readDB(),req.authUser?.username);
const live=require('./realtime')(token=>{
  if(typeof token!=='string')return null;
  const session=readSessionToken({headers:{authorization:'Bearer '+token}});
  const user=session&&findUserById(dbCache,session.uid);
  return user?{username:user.username,exp:session.exp}:null;
}, (a,b)=>community.blocked(dbCache,a,b));
function queuedMutation(fn) {
  const result=stateMutationQueue.then(()=>requestPersistence.run(null,fn));
  stateMutationQueue=result.catch(()=>{});
  return result;
}
app.use('/api', (req, res, next) => {
  const route = req.path.toLowerCase().replace(/\/$/, '');
  const writes = ['GET','HEAD'].includes(req.method)
    ? ['/messages/thread','/stories'].includes(route)
    : ['POST','PUT','PATCH','DELETE'].includes(req.method) &&
      !['/explore/live','/explore/report','/users/account','/auth/login','/auth/signup','/auth/recovery','/auth/recovery/confirm','/auth/verify-professional/otp','/auth/verify-professional','/messages','/messages/delivered','/models/warm','/suggest','/voice','/sos/contacts','/sos/trigger','/dashboard/analyze-place','/ai-planner','/journey','/config/groq-key'].includes(route);
  if (!writes) return next();

  const previous = stateMutationQueue;
  let release;
  stateMutationQueue = new Promise(resolve => { release = resolve; });
  previous.catch(() => undefined).then(() => {
    if (res.destroyed) return release();
    let released = false;
    const finish = () => {
      if (released) return;
      released = true;
      persistenceQueue.then(release, release);
    };
    res.once('finish', finish);
    res.once('close', finish);
    if (req.authUser && !readSessionToken(req)) return res.status(401).json({error:'Please log in again.'});
    next();
  });
});

// Chrome DevTools probe and Favicon handlers to eliminate 404 & CSP errors
app.all('/.well-known/appspecific/com.chrome.devtools.json', (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Content-Security-Policy', "default-src * 'unsafe-inline' 'unsafe-eval'; connect-src *;");
  if (req.method === 'OPTIONS') return res.status(200).end();
  res.status(200).json({});
});

app.get('/favicon.ico', (req, res) => {
  res.sendFile(path.join(__dirname,'assets','yatrika.svg'));
});

app.get('/api/public-info',(req,res)=>{
  const email=String(process.env.SUPPORT_EMAIL||'').trim();
  res.json({supportEmail:/^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email) ? email : null});
});

app.get('/api/health', async (req, res) => {
  try {
    if (!mongoDb || !dbCache) return res.status(503).json({ status: 'unavailable' });
    await mongoDb.command({ ping: 1 });
    res.json({ status: 'ok', storage: 'mongodb' });
  } catch (_) {
    res.status(503).json({ status: 'unavailable' });
  }
});

const pendingSignups = new Map();
const signupSendLimits = new Map();
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_WAIT_MS = 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
let mongoClient = null;
let mongoDb = null;
let mongoBucket = null;
let mediaBucket;
async function protectOriginal(snapshot) {
  // Independent of rolling retention. Never replace an existing baseline.
  const backups = new GridFSBucket(mongoDb, {bucketName:'yatrika_backups'});
  const filename = 'before-yatrika-upgrade.json.gz';
  const prior = await backups.find({filename}).limit(1).toArray();
  if(prior.length){
    const baseline=JSON.parse(gunzipSync(await streamToBuffer(backups.openDownloadStream(prior[0]._id))));
    if(!Array.isArray(baseline.users)||!Array.isArray(baseline.posts))throw Error('Backup verification failed');
    return;
  }
  const data = gzipSync(JSON.stringify(snapshot));
  const stream = backups.openUploadStream(filename);
  await pipeline(Readable.from([data]),stream);
  const copy = await streamToBuffer(backups.openDownloadStream(stream.id));
  if (!data.equals(copy)) throw Error('Backup verification failed');
}
let dbCache = null;
let persistenceQueue = Promise.resolve();

function emptyDatabase() {
  return {
    users: [], posts: [], comments: [], likes: [], follows: [], businesses: [],
    stories: [], saves: [], comment_likes: [], messages: [], reports: [],
    story_views: [], notification_reads: [], sos_alerts: []
  };
}

function streamToBuffer(readStream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    readStream.on('data', chunk => chunks.push(Buffer.from(chunk)));
    readStream.on('error', reject);
    readStream.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

async function persistSnapshot(snapshot) {
  const state = mongoDb.collection('app_state');
  const previous = await state.findOne({ _id: 'primary' });
  const fileName = `app-state-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json.gz`;
  const compressed = gzipSync(Buffer.from(JSON.stringify(snapshot)));
  const upload = mongoBucket.openUploadStream(fileName, {
    metadata: { contentType: 'application/gzip', purpose: 'application-state' }
  });
  await pipeline(Readable.from([compressed]), upload);
  await state.updateOne(
    { _id: 'primary' },
    { $set: { fileId: upload.id, updatedAt: new Date() } },
    { upsert: true }
  );
  // Keep a short recovery window so a corrupt active file does not make the
  // entire application unavailable. GridFS is still the only data store.
  try {
    const files = await mongoBucket.find({ 'metadata.purpose': 'application-state' })
      .sort({ uploadDate: -1 }).toArray();
    for (const oldFile of files.slice(3)) {
      if (String(oldFile._id) === String(upload.id) || String(oldFile._id) === String(previous?.fileId)) continue;
      await mongoBucket.delete(oldFile._id);
    }
  } catch (err) {
    console.warn('Old MongoDB snapshot cleanup skipped:', err.message);
  }
}

let storeReady = false;
let openingStore;
function connectMongoStore() {
  if (openingStore) return openingStore;
  storeReady = false;
  openingStore = openMongoStore().then(() => {
    storeReady = true;
  }).catch(async err => {
    console.error('MongoDB initialization failed:', err.code || err.name);
    if (mongoClient) await mongoClient.close().catch(() => {});
    mongoClient = mongoDb = mongoBucket = mediaBucket = dbCache = null;
    throw err;
  }).finally(() => { openingStore = null; });
  return openingStore;
}

async function openMongoStore() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required. Add it to the local .env file; local JSON storage is disabled.');
  mongoClient = new MongoClient(uri, { serverSelectionTimeoutMS: 10000, appName: 'KnowASpot' });
  await mongoClient.connect();
  mongoDb = mongoClient.db(process.env.MONGODB_DB_NAME || undefined);
  await mongoDb.command({ ping: 1 });
  mongoBucket = new GridFSBucket(mongoDb, { bucketName: 'app_state_files' });

  mediaBucket = new GridFSBucket(mongoDb, {bucketName:'travel_media'});
  const state = await mongoDb.collection('app_state').findOne({ _id: 'primary' });
  const files = await mongoBucket.find({ 'metadata.purpose': 'application-state' })
    .sort({ uploadDate: -1 }).limit(3).toArray();
  const candidateIds = [state?.fileId, ...files.map(file => file._id)].filter(Boolean);
  const uniqueIds = [...new Map(candidateIds.map(id => [String(id), id])).values()];
  let loadedId = null;
  let lastReadError = null;
  for (const fileId of uniqueIds) {
    try {
      const compressed = await streamToBuffer(mongoBucket.openDownloadStream(fileId));
      const parsed = JSON.parse(gunzipSync(compressed).toString('utf8'));
      if (!parsed || !Array.isArray(parsed.users) || !Array.isArray(parsed.posts)) {
        throw new Error('Snapshot has an invalid application-state shape.');
      }
      dbCache = Object.assign(emptyDatabase(), parsed);
      loadedId = fileId;
      break;
    } catch (err) {
      lastReadError = err;
    }
  }
  if (loadedId) await protectOriginal(dbCache);
  if (loadedId && dbCache.pending_media_removal?.length) await deletion.cleanMedia(dbCache,mediaBucket,writeDB);
  if (loadedId && String(loadedId) !== String(state?.fileId)) {
    console.warn('Active MongoDB snapshot was unreadable; loaded the latest valid recovery snapshot.');
  }
  if (!loadedId && uniqueIds.length) {
    throw new Error(`No valid MongoDB application snapshot could be loaded: ${lastReadError?.message || 'snapshot missing'}`);
  }
  if (!loadedId) {
    dbCache = emptyDatabase();
    await persistSnapshot(dbCache);
  }
}

function readDB() {
  if (!dbCache) throw new Error('MongoDB storage has not finished connecting.');
  return structuredClone(dbCache);
}

function writeDB(data) {
  if (!mongoDb) throw new Error('MongoDB storage is unavailable.');
  // readDB returns a private copy. Publish it only after persistence succeeds.
  const task = persistenceQueue.catch(() => undefined).then(async () => {
    await persistSnapshot(data);
    dbCache = data;
  });
  persistenceQueue = task;
  const context = requestPersistence.getStore();
  if (context) context.writes.push(task);
  return task;
}

// ---------- Shared helpers ----------
function ensureCollection(db, key) {
  if (!Array.isArray(db[key])) db[key] = [];
  return db[key];
}

function inspectMediaSource(value) {
  if (typeof value !== 'string' || value.length > 22_500_000) return null;
  const video = /^data:video\/(mp4|webm);base64,([a-z0-9+/]+={0,2})$/i.exec(value);
  if (video) {
    const data = Buffer.from(video[2], 'base64');
    const ok = video[1] === 'mp4' ? data.toString('ascii',4,8) === 'ftyp' : data.subarray(0,4).toString('hex') === '1a45dfa3';
    return ok && data.length <= 15*1024*1024 ? {value, bytes:data.length, video:true} : null;
  }
  const image = value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i);
  if (image) {
    const bytes = Buffer.from(image[2], 'base64');
    if (bytes.toString('base64').replace(/=+$/, '') !== image[2].replace(/=+$/, '') || bytes.length > 16 * 1024 * 1024) return null;
    const format = image[1].toLowerCase();
    if ((format === 'jpeg' && !bytes.subarray(0,3).equals(Buffer.from([255,216,255]))) ||
        (format === 'png' && bytes.subarray(0,8).toString('hex') !== '89504e470d0a1a0a') ||
        (format === 'webp' && (bytes.toString('ascii',0,4) !== 'RIFF' || bytes.toString('ascii',8,12) !== 'WEBP'))) return null;
    return { value, bytes: bytes.length };
  }
  if (value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return { value, bytes: 0 };
  } catch (_) {
    return null;
  }
}

function validProfile(body) {
  const {avatar, vibes} = body;
  if (avatar) {
    const image = inspectMediaSource(avatar);
    if (!image || image.video || image.bytes > 2 * 1024 * 1024) return false;
  }
  return boundedField(body, 'name', 100) !== null && boundedField(body,'bio',1000) !== null &&
    (!vibes || (Array.isArray(vibes) && vibes.length <= 30 && vibes.every(v => typeof v === 'string' && v.length <= 80)));
}

function boundedField(body, key, maxLength) {
  const value = body[key];
  if (value === undefined || value === null || value === '') return '';
  return typeof value === 'string' && value.length <= maxLength ? value.trim() : null;
}

function avatarFor(seed) {
  const words = String(seed || 'traveler').trim().replace(/^@/, '').split(/[\s._-]+/).filter(Boolean);
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || 'T').slice(0, 2)).replace(/[^a-z0-9]/gi, '').toUpperCase() || 'T';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="48" fill="#2a3027"/><text x="48" y="56" text-anchor="middle" font-family="Arial,sans-serif" font-size="30" fill="#d2a35c">${initials}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function findUserByUsername(db, username) {
  if (!username) return null;
  const q = String(username).toLowerCase();
  return (db.users || []).find(u => (u.username || '').toLowerCase() === q) || null;
}

function findUserById(db, id) {
  if (id === undefined || id === null || id === '') return null;
  return (db.users || []).find(u => String(u.id) === String(id)) || null;
}

// A location that is only a map URL has no place name, so it is not a destination.
function cleanLocationName(loc) {
  if (!loc) return '';
  if (/^https?:\/\//i.test(loc)) return '';
  return String(loc).replace(/^📍\s*/, '').trim();
}

function extractHashtags(text) {
  if (!text) return [];
  const matches = String(text).match(/#[\p{L}\p{N}_]+/gu) || [];
  return matches.map(m => m.slice(1)).filter(Boolean);
}

function publicUser(user, db) {
  if (!user) return null;
  const follows = db.follows || [];
  const posts = db.posts || [];
  return {
    id: user.id,
    username: user.username,
    name: user.name || user.username,
    avatar: user.avatar || avatarFor(user.username),
    bio: user.bio || '',
    vibes: user.vibes || [],
    role: user.role || 'normal',
    is_verified_pro: !!user.is_verified_pro,
    posts_count: posts.filter(p => p.username === user.username).length,
    followers_count: follows.filter(f => f.following_username === user.username).length
  };
}

// AI Content Integrity Engine
const aiIntegrity = require('./aiIntegrityService');
const inference=require('./inference')(process.env,fetch);
const localModels=require('./localModels');
const useLocal=!!require.main&&require.main===module&&!process.env.MODEL_SERVICE_URL&&process.env.LOCAL_MODELS!=='false'&&localModels.installed();
let worker;
function startModels(){
  if(!useLocal)return;
  worker=localModels.start();
  worker.ready.then(origin=>inference.configure(origin)).catch(()=>console.warn('Local models unavailable. Using text rules.'));
  worker.child.once('exit',()=>inference.configure(null));
}
const voiceEnabled=(process.env.ENABLE_WHISPER==='true'||(useLocal&&!process.env.ENABLE_WHISPER))&&!!process.env.GROQ_API_KEY;
const sosMessaging = require('./sosMessaging')(process.env,fetch);
app.get('/api/capabilities',(req,res)=>res.set('Cache-Control','no-store').json({
  models:inference.enabled, voice:voiceEnabled, sms:sosMessaging.sms,
  creatorPreview: process.env.NODE_ENV !== 'production' && process.env.RENDER !== 'true' &&
    ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
}));
app.post('/api/sos/contacts', requireAuth,
  createRateLimiter('contact-ip',24,3600000),
  createRateLimiter('contact-account',12,3600000,r=>r.authUser.id),
  createRateLimiter('contact-number',8,3600000,r=>String(r.body?.phone||'').slice(0,20)),sosMessaging.verify);
app.get('/api/models/health',async(req,res)=>res.json({...await inference.health(),voice:voiceEnabled}));
app.post('/api/models/warm',createRateLimiter('warm',6,60000,r=>r.authUser.id),async(req,res)=>{
  await inference.warm();
  res.json({enabled:inference.enabled});
});
app.post('/api/suggest',createRateLimiter('suggest',30,60000,r=>r.authUser.id),async(req,res)=>{
  const {caption,photo}=req.body;
  if(typeof caption!=='string'||caption.length>5000||
    (photo&&(!String(photo).startsWith('data:image/')||!inspectMediaSource(photo))))return res.status(400).json({error:'Invalid suggestion input.'});
  res.json(inference.suggestions(await inference.analyze({caption,photo},75000),caption));
});
app.post('/api/voice',createRateLimiter('voice',20,60000,r=>r.authUser.id),async(req,res)=>{
  const match=voiceEnabled&&typeof req.body.audio==='string'&&req.body.audio.length<1500000&&
    /^data:audio\/(webm|mp4|ogg|wav)(?:;codecs=[\w.-]+)?;base64,([\w+/]+=*)$/i.exec(req.body.audio);
  if(!match)return res.status(400).json({error:'Voice transcription unavailable.'});
  const body=new FormData();
  body.append('file',new Blob([Buffer.from(match[2],'base64')],{type:'audio/'+match[1]}),'voice.'+match[1]);
  body.append('model','whisper-large-v3-turbo');
  try{
    const response=await fetch('https://api.groq.com/openai/v1/audio/transcriptions',{method:'POST',body,
      headers:{Authorization:'Bearer '+process.env.GROQ_API_KEY},signal:AbortSignal.timeout(7500)});
    if(!response.ok)throw Error();
    res.json({text:(await response.json()).text?.slice(0,5000)||''});
  }catch{res.status(503).json({error:'Voice unavailable. Please type instead.'});}
});
function enrich(saved,post,media){
  if(!inference.enabled)return;
  saved.then(async()=>{
    // Caption edits keep their GridFS link. Read only this app's stored image.
    const local=/^\/api\/media\/([0-9a-f]{64}\.(?:jpeg|png|webp))$/.exec(media);
    if(local){
      const [file]=await mediaBucket.find({filename:local[1]}).limit(1).toArray();
      if(file&&file.length<=16*1024*1024){
        const bytes=await streamToBuffer(mediaBucket.openDownloadStream(file._id));
        media='data:'+file.metadata.mime+';base64,'+bytes.toString('base64');
      }
    }
    const signals=await inference.analyze({caption:post.description,place:post.location,
      photo:media?.startsWith('data:image/')?media:null},90000);
    if(!Object.keys(signals).length)return;
    await queuedMutation(async()=>{
      const db=readDB(),row=db.posts.find(p=>p.id===post.id);
      if(!row||row.media!==post.media||row.description!==post.description)return;
      inference.signals(row,signals,db);
      await writeDB(db);
    });
  }).catch(()=>{});
}

// Auth Routes. An account is persisted only after its email address is verified.
async function sendAccountEmail(email, code, purpose = 'signup') {
  const gmailUser = String(process.env.GMAIL_USER || '').trim();
  const gmailAppPassword = String(process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  const changed = purpose === 'changed';
  const title = changed ? 'Password changed' : purpose === 'reset' ? 'Reset your password' : 'Verify your email';
  const subject = 'YATRIKA · ' + title;
  const note = changed
    ? 'Your YATRIKA password was changed and previous sessions were signed out. If this was unexpected, reset your password from the Log In page.'
    : 'This code expires in 10 minutes. Keep it private. If you did not request this email, ignore it.';
  const text = changed ? note : title + ' · ' + code + '. ' + note;
  const html = `<div style="font-family:Arial,sans-serif;color:#111;max-width:520px;margin:auto;padding:28px">
    <p style="letter-spacing:.16em">YATRIKA</p><h1 style="font-size:24px">${title}</h1>
    ${changed ? '' : '<p style="font-size:32px;letter-spacing:.35em">' + code + '</p>'}
    <p>${note}</p></div>`;

  if (gmailUser || gmailAppPassword) {
    if (!gmailUser || !gmailAppPassword) {
      const err = new Error('Set both GMAIL_USER and GMAIL_APP_PASSWORD in .env to send signup codes through Gmail.');
      err.statusCode = 503;
      throw err;
    }
    const transporter = nodemailer.createTransport({
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
      service: 'gmail',
      auth: { user: gmailUser, pass: gmailAppPassword }
    });
    try {
      await transporter.sendMail({
        from: { name: 'YATRIKA', address: gmailUser },
        to: email,
        subject,
        text,
        html
      });
    } catch (err) {
      if (err.code === 'EAUTH') {
        const smtpDetail = String(err.response || '').replace(/\s+/g, ' ').slice(0, 180);
        err.providerReason = smtpDetail
          ? `Gmail SMTP authentication failed (${err.responseCode || 'EAUTH'}): ${smtpDetail}`
          : 'Gmail rejected the credentials. Use a Google App Password, not your regular account password.';
      }
      throw err;
    }
    return;
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from) {
    const err = new Error('Signup email is not configured. Set GMAIL_USER and GMAIL_APP_PASSWORD in .env, then restart the server.');
    err.statusCode = 503;
    throw err;
  }

  const response = await fetch('https://api.resend.com/emails', {
    signal: AbortSignal.timeout(15000),
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject,
      text,
      html
    })
  });

  if (!response.ok) {
    const providerError = await response.json().catch(() => ({}));
    const err = new Error('The verification email could not be sent. Check the email provider settings.');
    err.providerReason = providerError.message || providerError.error || providerError.name || `Resend returned HTTP ${response.status}`;
    err.statusCode = 502;
    throw err;
  }
}

function signupConflict(db, username, email) {
  return db.users.some(u =>
    ((u.username || '').toLowerCase() === username.toLowerCase() ||
      (u.email || '').toLowerCase() === email.toLowerCase()) &&
    !((u.email || '').toLowerCase() === email.toLowerCase() &&
      (u.username || '').toLowerCase() === username.toLowerCase() &&
      u.email_verified !== true)
  );
}

function findPendingLegacySignup(db, username, email) {
  return db.users.find(u =>
    (u.email || '').toLowerCase() === email.toLowerCase() &&
    (u.username || '').toLowerCase() === username.toLowerCase() &&
    u.email_verified !== true
  ) || null;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password), salt, 64, (err, derived) => {
      if (err) return reject(err);
      resolve(`scrypt$${salt.toString('hex')}$${derived.toString('hex')}`);
    });
  });
}

function verifyPassword(password, storedHash) {
  const [scheme, saltHex, hashHex] = String(storedHash || '').split('$');
  if (scheme !== 'scrypt' || !/^[a-f0-9]{32}$/i.test(saltHex) || !/^[a-f0-9]{128}$/i.test(hashHex)) return Promise.resolve(false);
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password), salt, expected.length, (err, derived) => {
      if (err) return reject(err);
      resolve(derived.length === expected.length && crypto.timingSafeEqual(derived, expected));
    });
  });
}

app.post('/api/auth/signup', signupRateLimit, async (req, res) => {
  const { name, username, email, password, avatar, bio, vibes } = req.body || {};
  if (![name, username, email, password].every(v => typeof v === 'string') ||
      name.length > 100 || !/^[\p{L}\p{N}_.-]{1,50}$/u.test(username.trim()) ||
      email.length > 254 || password.length > 512 || !validProfile(req.body)) {
    return res.status(400).json({error:'Check your profile details. Use letters, numbers, dots, underscores or hyphens in your username.'});
  }
  const cleanName = String(name || '').trim();
  const cleanUsername = String(username || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanName || !cleanUsername || !cleanEmail || !password) {
    return res.status(400).json({ error: 'Name, username, email, and password are required.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  const db = readDB();
  if (signupConflict(db, cleanUsername, cleanEmail)) {
    return res.status(409).json({ error: 'Username or email already exists.' });
  }

  for (const [key, item] of pendingSignups) if (item.expiresAt < Date.now()) pendingSignups.delete(key);
  for (const [key, item] of signupSendLimits) if (Date.now() - item.startedAt > 3600000 && !item.sending) signupSendLimits.delete(key);
  const existing = pendingSignups.get(cleanEmail);
  if (existing && Date.now() - existing.sentAt < OTP_RESEND_WAIT_MS) {
    return res.status(429).json({ error: 'A code was just sent. Check your inbox or wait one minute before requesting another.' });
  }
  const sendWindow = signupSendLimits.get(cleanEmail) || { startedAt: Date.now(), count: 0 };
  if (Date.now() - sendWindow.startedAt > 60 * 60 * 1000) {
    sendWindow.startedAt = Date.now();
    sendWindow.count = 0;
  }
  if (sendWindow.sending || sendWindow.count >= 5) {
    return res.status(429).json({ error: 'Too many code requests. Try again in an hour.' });
  }

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  sendWindow.sending = true;
  signupSendLimits.set(cleanEmail, sendWindow);
  let passwordHash;
  try {
    passwordHash = await hashPassword(password);
    await sendAccountEmail(cleanEmail, code);
  } catch (err) {
    console.error('Signup verification email failed', err.code || err.statusCode || 'provider unavailable');
    return res.status(err.statusCode === 503 ? 503 : 502).json({error: 'Could not send the verification email. Please try again later.'});
  } finally {
    sendWindow.sending = false;
  }

  sendWindow.count++;
  signupSendLimits.set(cleanEmail, sendWindow);
  pendingSignups.set(cleanEmail, {
    user: {
      name: cleanName,
      username: cleanUsername,
      email: cleanEmail,
      password: passwordHash,
      avatar: avatar || avatarFor(cleanUsername),
      bio: bio || '',
      vibes: Array.isArray(vibes) ? vibes : [],
      role: 'normal'
    },
    codeHash: crypto.createHash('sha256').update(`${cleanEmail}:${code}`).digest('hex'),
    expiresAt: Date.now() + OTP_TTL_MS,
    sentAt: Date.now(),
    attempts: 0
  });
  res.json({ status: 'verification_sent', email: cleanEmail, expires_in_seconds: OTP_TTL_MS / 1000 });
});

app.post('/api/auth/signup/verify', verifyOtpRateLimit, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const code = String(req.body?.code || '').trim();
  const pending = pendingSignups.get(email);
  if (!pending) return res.status(400).json({ error: 'Request a new verification code to continue.' });
  if (Date.now() > pending.expiresAt) {
    pendingSignups.delete(email);
    return res.status(400).json({ error: 'That code expired. Request a new one.' });
  }
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter the six-digit code from your email.' });
  pending.attempts++;
  const submittedHash = crypto.createHash('sha256').update(`${email}:${code}`).digest();
  const expectedHash = Buffer.from(pending.codeHash, 'hex');
  if (pending.attempts > OTP_MAX_ATTEMPTS) {
    pendingSignups.delete(email);
    return res.status(429).json({ error: 'Too many incorrect codes. Request a new one.' });
  }
  if (submittedHash.length !== expectedHash.length || !crypto.timingSafeEqual(submittedHash, expectedHash)) {
    return res.status(400).json({ error: 'That code is not correct. Check the email and try again.' });
  }

  const db = readDB();
  if (signupConflict(db, pending.user.username, email)) {
    pendingSignups.delete(email);
    return res.status(409).json({ error: 'Username or email already exists.' });
  }
  const passwordHash = pending.user.password;
  let newUser = findPendingLegacySignup(db, pending.user.username, email);
  if (newUser) {
    Object.assign(newUser, pending.user, {
      password: passwordHash,
      email_verified: true,
      email_verified_at: new Date().toISOString()
    });
  } else {
    newUser = {
      id: Date.now(),
      ...pending.user,
      password: passwordHash,
      is_verified_pro: false,
      email_verified: true,
      email_verified_at: new Date().toISOString(),
      aadhaar_hash: null,
      followers_count: 0,
      created_at: new Date().toISOString()
    };
    db.users.push(newUser);
  }
  writeDB(db).then(() => {
    if (pendingSignups.get(email) === pending) pendingSignups.delete(email);
  }, () => {});
  res.json({
    id: newUser.id,
    name: newUser.name,
    username: newUser.username,
    email: newUser.email,
    avatar: newUser.avatar,
    bio: newUser.bio,
    vibes: newUser.vibes,
    role: newUser.role,
    is_verified_pro: newUser.is_verified_pro,
    email_verified: true,
    token: issueSessionToken(newUser)
  });
});

require('./accountRecovery')(app, {
  createRateLimiter, queuedMutation, readDB, writeDB, sendAccountEmail, hashPassword,
  revoke: live.revoke, ttl: OTP_TTL_MS, cooldown: OTP_RESEND_WAIT_MS, maxAttempts: OTP_MAX_ATTEMPTS
});

require('./creatorVerification')(app, {
  env:process.env, fetch, requireAuth, createRateLimiter, queuedMutation,
  readDB, writeDB, findUserById, publicUser
});

// Restore the account from the signed session, including in a new browser tab.
app.get('/api/auth/me', requireAuth, (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (req.method === 'HEAD') return res.end();
  res.json(publicUser(req.authUser, dbCache));
});

app.post('/api/auth/login', loginRateLimit, async (req, res) => {
  const { username, password } = req.body;
  if (typeof username !== 'string' || typeof password !== 'string' || username.length > 254 || password.length > 512) return res.status(400).json({error:'Enter your username and password.'});
  const db = readDB();

  const cleanInput = (username || '').trim().toLowerCase();
  const user = db.users.find(u =>
    (u.username && u.username.toLowerCase() === cleanInput) ||
    (u.email && u.email.toLowerCase() === cleanInput)
  );
  if (!user || !await verifyPassword(password, user.password)) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }

  res.json({
    id: user.id,
    name: user.name || user.username,
    username: user.username,
    email: user.email,
    avatar: user.avatar || avatarFor(user.username),
    bio: user.bio || '',
    vibes: user.vibes || [],
    role: user.role || 'normal',
    is_verified_pro: !!user.is_verified_pro,
    token: issueSessionToken(user)
  });
});

async function storeMedia(value) {
  if (!value.startsWith('data:')) return value;
  const mime = value.slice(5, value.indexOf(';'));
  const ext = mime.split('/')[1];
  const data = Buffer.from(value.slice(value.indexOf(',')+1),'base64');
  const filename = crypto.createHash('sha256').update(data).digest('hex') + '.' + ext;
  if (!(await mediaBucket.find({filename}).limit(1).toArray()).length) {
    await pipeline(Readable.from([data]),mediaBucket.openUploadStream(filename,{metadata:{mime}}));
  }
  return '/api/media/' + filename;
}
// A committed snapshot is immutable. Rebuild the media index only on change.
const publicMedia = new WeakMap();
app.get('/api/media/:name',async(req,res)=>{
  const filename = req.params.name;
  if (!/^[a-f0-9]{64}\.(png|jpeg|webp|mp4|webm)$/.test(filename)) return res.sendStatus(404);
  if (!publicMedia.has(dbCache)) publicMedia.set(dbCache,deletion.mediaNames(dbCache,true));
  if (!publicMedia.get(dbCache).has(filename) && !isAdmin(req.authUser)) return res.sendStatus(404);
  const [file] = await mediaBucket.find({filename}).limit(1).toArray();
  if (!file) return res.sendStatus(404);
  let start=0, end=file.length;
  if (req.headers.range) {
    const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
    if (!match || +match[1]>=end || (match[2] && +match[2]<+match[1])) return res.sendStatus(416);
    start=+match[1];
    if (match[2]) end=Math.min(end,+match[2]+1);
    res.status(206).set('Content-Range','bytes '+start+'-'+(end-1)+'/'+file.length);
  }
  res.set({'Content-Type':file.metadata.mime,'Content-Length':String(end-start),'Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff','Cache-Control':'private,no-store'});
  await pipeline(mediaBucket.openDownloadStream(file._id,{start,end}),res);
});

// Posts Routes with AI Alteration & Promotion Analysis
require('./streetTiles').install(app,{request:fetch,createRateLimiter});
const clearCrowdVotes=require('./cityMap')(app,{businesses:()=>dbCache.businesses,request:fetch,env:process.env,requireAuth,createRateLimiter});
require('./tripLibrary')(app,{readDB,writeDB,requireAuth,findUserByUsername,findUserById,createRateLimiter});
community.install(app, {
  readDB, writeDB, current:()=>dbCache, requireAuth, requireAdmin, isAdmin,
  syncFollowCounts, findUserByUsername, createRateLimiter
});

app.post('/api/posts', async (req, res) => {
  const p = req.body || {};
  if (typeof p.username !== 'string' || !p.username.trim()) {
    return res.status(400).json({ error: 'Username is required' });
  }
  if (typeof p.location !== 'string' || !p.location.trim() || p.location.length > 200) {
    return res.status(400).json({ error: 'Spot location is required' });
  }
  const clientId=typeof p.client_id==='string'&&/^[\w-]{8,80}$/.test(p.client_id)?p.client_id:null;
  const prior=clientId&&dbCache.posts.find(row=>row.client_id===clientId&&String(row.user_id)===String(req.authUser.id));
  if(prior)return res.json({id:prior.id,ai_audit:{trustScore:prior.ai_trust_score,isAiAltered:prior.is_ai_altered,alterationNote:prior.ai_alteration_note,promotionStatus:prior.promotion_status,promotionReason:prior.promotion_reason,badge:prior.ai_badge}});
  const suppliedCarousel = p.carousel_media === undefined ? [] : p.carousel_media;
  if (!Array.isArray(suppliedCarousel)) {
    return res.status(400).json({ error: 'Carousel media must be a list of image URLs.' });
  }
  const mediaItems = p.media && suppliedCarousel[0] === p.media
    ? suppliedCarousel.slice()
    : p.media ? [p.media, ...suppliedCarousel] : suppliedCarousel.slice();
  if (mediaItems.length === 0) {
    return res.status(400).json({ error: 'At least one media item is required' });
  }
  if (mediaItems.length > 8) return res.status(400).json({ error: 'Choose no more than 8 media items.' });
  const inspectedMedia = mediaItems.map(inspectMediaSource);
  if (inspectedMedia.some(media => !media) || inspectedMedia.reduce((sum, media) => sum + media.bytes, 0) > 16 * 1024 * 1024) {
    return res.status(413).json({ error: 'Use HTTP(S) media URLs or JPG, PNG, and WebP images with a combined size under 16 MB.' });
  }
  const fieldLimits = {
    tags: 300, category: 80, hotel_price: 120, description: 5000, hotel_name: 160, hotel_contact: 300, hotel_feedback: 3000,
    transport_type: 120, transport_price: 160, transport_contact: 300, route_desc: 3000,
    route_cost: 160, food_place: 160, food_price: 160, food_location: 200,
    food_feedback: 3000, must_visit_name: 160, must_visit_transport: 200
  };
  const fields = {};
  for (const [key, maxLength] of Object.entries(fieldLimits)) {
    fields[key] = boundedField(p, key, maxLength);
    if (fields[key] === null) return res.status(400).json({ error: `Post ${key.replaceAll('_', ' ')} is invalid or too long.` });
  }
  const db = readDB();

  const author = db.users.find(u => 
    (u.username && p.username && u.username.toLowerCase() === p.username.toLowerCase()) || 
    (p.user_id && String(u.id) === String(p.user_id))
  ) || {
    role: p.is_verified_pro ? 'professional' : 'normal',
    is_verified_pro: !!p.is_verified_pro
  };

  p.media = inspectedMedia[0].value;
  const userPastPosts = db.posts.filter(past => past.username === p.username || past.user_id === p.user_id);

  // Run AI Integrity Analysis
  const aiAudit = aiIntegrity.analyzePostIntegrity(p, userPastPosts, author);
  if(!aiAudit.isAiAltered&&inspectedMedia.slice(1).some(m=>aiIntegrity.detectAIAlteration(m.value).isAltered)){
    aiAudit.isAiAltered=true;aiAudit.badge='Synthetic marker flagged';aiAudit.badgeColor='red';
    aiAudit.alterationNote='A carousel item contains a synthetic media marker.';
    aiAudit.trustScore=null;
  }

  const links = [];
  for (const item of inspectedMedia) links.push(await storeMedia(item.value));
  const newPost = {
    id: Date.now(),client_id:clientId,
    user_id: p.user_id,
    username: p.username,
    author_avatar: (author && author.avatar) || avatarFor(p.username),
    user_role: author.role || 'normal',
    is_verified_pro: !!author.is_verified_pro,
    author_badge: author.is_verified_pro ? '☑️ Verified Pro Creator' : '👤 Normal Member',
    location: p.location.trim(),
    media: links[0],
    carousel_media: links.length > 1 ? links : [],
    filter_css: typeof p.filter_css === 'string' && /^[a-z0-9.%()\s-]{1,160}$/i.test(p.filter_css) ? p.filter_css : 'none',
    ...fields,
    likes: 0,
    created_at: new Date().toISOString(),
    // AI Content Integrity Fields
    ai_trust_score: aiAudit.trustScore,
    is_ai_altered: aiAudit.isAiAltered,
    ai_alteration_note: aiAudit.alterationNote,
    promotion_status: aiAudit.promotionStatus,
    promotion_reason: aiAudit.promotionReason,
    ai_badge: aiAudit.badge,
    ai_badge_color: aiAudit.badgeColor
  };

  db.posts.push(newPost);
  enrich(writeDB(db),newPost,p.media);
  res.json({ id: newPost.id, ai_audit: aiAudit });
});

app.get('/api/posts', (req, res) => {
  const db = visibleDB(req);
  const userId = req.authUser ? req.authUser.id : null;
  ensureCollection(db, 'saves');
  ensureCollection(db, 'likes');
  ensureCollection(db, 'follows');
  ensureCollection(db, 'comments');

  const posts = [...db.posts].reverse().map(post => {
    const author = findUserByUsername(db, post.username);
    const comments = db.comments.filter(c => c.post_id === post.id).map(c => {
      const commenter = findUserByUsername(db, c.username);
      return {
        ...c,
        avatar: c.avatar || (commenter && commenter.avatar) || avatarFor(c.username),
        likes: (db.comment_likes || []).filter(cl => cl.comment_id === c.id).length,
        isLiked: userId
          ? (db.comment_likes || []).some(cl => cl.comment_id === c.id && String(cl.user_id) === String(userId))
          : false
      };
    });

    return {
      ...post,
      // Carousel posts already include their primary image at index zero.
      // Omitting the duplicate base64 field keeps every feed response smaller.
      media: Array.isArray(post.carousel_media) && post.carousel_media.length ? undefined : post.media,
      author_avatar: post.author_avatar || (author && author.avatar) || avatarFor(post.username),
      author_name: (author && author.name) || post.username,
      comments,
      comment_count: comments.length,
      isLiked: userId ? db.likes.some(l => l.post_id === post.id && String(l.user_id) === String(userId)) : false,
      isSaved: userId ? db.saves.some(s => s.post_id === post.id && String(s.user_id) === String(userId)) : false,
      isFollowing: userId ? db.follows.some(f => String(f.follower_id) === String(userId) && f.following_username === post.username) : false,
      isOwner: userId
        ? (String(post.user_id) === String(userId) || (post.username && post.username === (findUserById(db, userId) || {}).username))
        : false
    };
  });
  res.json(posts);
});

// Update a post's media and description (author only).
app.put('/api/posts/:id', async (req, res) => {
  const id = parseInt(req.params.id);
  const db = readDB();
  const post = (db.posts || []).find(p => String(p.id) === String(id));
  if (!post) return res.status(404).json({ error: 'Post not found' });

  const requester = findUserById(db, req.body && req.body.user_id) || findUserByUsername(db, req.body && req.body.username);
  const isOwner = requester && (String(post.user_id) === String(requester.id) || post.username === requester.username);
  if (!isOwner) return res.status(403).json({ error: 'You can only edit your own spots' });

  const { media, carousel_media = [], description } = req.body;
  if (!Array.isArray(carousel_media) || carousel_media.length > 8 || !media || boundedField(req.body,'description',5000) === null) {
    return res.status(400).json({error:'Check the image selection and caption.'});
  }
  const items = carousel_media[0] === media ? carousel_media : [media, ...carousel_media];
  const inspected = items.map(v => typeof v === 'string' && v.startsWith('/api/media/') &&
    [post.media,...(post.carousel_media || [])].includes(v) ? {value:v,bytes:0} : inspectMediaSource(v));
  if (items.length > 8 || inspected.some(m => !m) || inspected.reduce((n,m) => n + m.bytes, 0) > 16 * 1024 * 1024) {
    return res.status(400).json({error:'Invalid or oversized media.'});
  }
  const retained=post.media===media;
  post.media = media;
  post.carousel_media = [];
  if (typeof description === 'string') post.description = description;
  const audit = aiIntegrity.analyzePostIntegrity(post, db.posts.filter(p => p.user_id === requester.id && p.id !== post.id), requester);
  if(retained&&media.startsWith('/api/media/')){
    audit.isAiAltered=post.is_ai_altered;audit.alterationNote=post.ai_alteration_note;
    audit.trustScore=post.ai_trust_score;audit.badge=post.ai_badge;audit.badgeColor=post.ai_badge_color;
  }
  delete post.place_entities;
  if(!retained){delete post.clip_match;delete post.possible_reuse;}
  for (const item of items) post.carousel_media.push(await storeMedia(item));
  post.media = post.carousel_media[0];
  Object.assign(post, { ai_trust_score:audit.trustScore, is_ai_altered:audit.isAiAltered,
    ai_alteration_note:audit.alterationNote, promotion_status:audit.promotionStatus,
    promotion_reason:audit.promotionReason, ai_badge:audit.badge, ai_badge_color:audit.badgeColor });
  enrich(writeDB(db),post,media);
  res.json({ status: 'updated', id: post.id });
});

// Single post lookup — used by shared deep links (feed.html#post-<id>).
// Registered after /api/posts/saved so the literal path wins over the :id param.
function handleGetPost(req, res) {
  const id = parseInt(req.params.id);
  const db = visibleDB(req);
  const post = (db.posts || []).find(p => String(p.id) === String(id));
  if (!post) return res.status(404).json({ error: 'Post not found' });
  const author = findUserByUsername(db, post.username);
  res.json({
    ...post,
    author_avatar: post.author_avatar || (author && author.avatar) || avatarFor(post.username),
    comments: (db.comments || []).filter(c => c.post_id === post.id)
  });
}

// Delete a post (author only). Removes its comments, likes and saves too.
app.delete('/api/posts/:id', (req, res) => {
  const id = parseInt(req.params.id);
  const db = readDB();
  const post = (db.posts || []).find(p => String(p.id) === String(id));
  if (!post) return res.status(404).json({ error: 'Post not found' });

  const requester = findUserById(db, req.body && req.body.user_id) || findUserByUsername(db, req.body && req.body.username);
  const isOwner = requester && (String(post.user_id) === String(requester.id) || post.username === requester.username);
  if (!isOwner) return res.status(403).json({ error: 'You can only delete your own spots' });

  const removedCommentIds = new Set((db.comments || [])
    .filter(comment => String(comment.post_id) === String(id))
    .map(comment => String(comment.id)));
  db.posts = db.posts.filter(p => String(p.id) !== String(id));
  db.comments = (db.comments || []).filter(c => String(c.post_id) !== String(id));
  db.comment_likes = (db.comment_likes || []).filter(like => !removedCommentIds.has(String(like.comment_id)));
  db.likes = (db.likes || []).filter(l => String(l.post_id) !== String(id));
  db.saves = (db.saves || []).filter(s => String(s.post_id) !== String(id));
  // Retain the decision history when the author deletes a reported post.
  for (const report of db.reports || []) {
    if (String(report.post_id) === String(id) && report.status === 'pending') report.status = 'deleted';
  }
  writeDB(db);
  res.json({ status: 'deleted', id: post.id });
});

app.post('/api/posts/:id/save', (req, res) => {
  const id = parseInt(req.params.id);
  const { user_id } = req.body;
  const db = readDB();
  if (!(db.posts || []).some(p => String(p.id) === String(id))) {
    return res.status(404).json({ error: 'Post not found' });
  }
  ensureCollection(db, 'saves');

  const saveIndex = db.saves.findIndex(s => String(s.post_id) === String(id) && String(s.user_id) === String(user_id));
  if (saveIndex !== -1) {
    db.saves.splice(saveIndex, 1);
    writeDB(db);
    res.json({ status: 'unsaved' });
  } else {
    db.saves.push({ post_id: id, user_id, saved_at: new Date().toISOString() });
    writeDB(db);
    res.json({ status: 'saved' });
  }
});

app.get('/api/posts/saved', (req, res) => {
  const userId = req.authUser.id;
  const db = visibleDB(req);
  if (!db.saves) db.saves = [];
  const userSaves = db.saves.filter(s => String(s.user_id) === String(userId)).map(s => s.post_id);
  const savedPosts = (db.posts || []).filter(p => userSaves.includes(p.id)).reverse().map(post => ({
    ...post,
    author_avatar: post.author_avatar || (findUserByUsername(db, post.username) || {}).avatar || avatarFor(post.username),
    comments: (db.comments || []).filter(c => c.post_id === post.id),
    isLiked: userId ? (db.likes || []).some(l => l.post_id === post.id && String(l.user_id) === String(userId)) : false,
    isSaved: true
  }));
  res.json(savedPosts);
});

// Registered after /api/posts/saved so the literal path is matched first.
app.get('/api/posts/:id', handleGetPost);

const STORY_TTL_MS = 24 * 60 * 60 * 1000;

app.get('/api/stories', (req, res) => {
  const db = readDB();
  const userId = req.authUser ? req.authUser.id : null;
  const now = Date.now();

  // Stories live for 24 hours, then they are gone — exactly like field guide.
  const allStories = db.stories || [];
  const live = allStories.filter(s => {
    const created = new Date(s.created_at || s.time || 0).getTime();
    return Number.isFinite(created) && created <= now && now - created < STORY_TTL_MS;
  });
  if (live.length !== allStories.length) {
    const liveIds = new Set(live.map(story => String(story.id)));
    db.stories = live;
    db.story_views = (db.story_views || []).filter(view => liveIds.has(String(view.story_id)));
    writeDB(db);
  }

  const views = db.story_views || [];
  res.json(live.filter(s=>!community.blocked(db,req.authUser?.username,s.username)).map(s => ({
    ...s,
    isSeen: userId
      ? views.some(v => v.story_id === s.id && String(v.user_id) === String(userId))
      : false
  })));
});

app.post('/api/stories', async (req, res) => {
  const s = req.body;
  if (String(s.media).startsWith('data:video') || !inspectMediaSource(s.media) || !s.username || boundedField(s,'caption',2000) === null || boundedField(s,'spot',200) === null) {
    return res.status(400).json({ error: 'A story needs an image and an author' });
  }
  const db = readDB();
  if (!db.stories) db.stories = [];
  const newStory = {
    id: Date.now(),
    user_id: s.user_id || 0,
    username: s.username,
    name: req.authUser.name || s.username,
    avatar: req.authUser.avatar || avatarFor(s.username),
    is_verified_pro: !!req.authUser.is_verified_pro,
    spot: s.spot || '',
    media: await storeMedia(s.media),
    caption: s.caption || '',
    created_at: new Date().toISOString(),
    time: 'Just now'
  };
  db.stories.unshift(newStory);
  writeDB(db);
  res.json(newStory);
});

// Mark a story as seen by a viewer
function ownStory(req,res,next) {
  const story = dbCache.stories.find(s => String(s.id)===req.params.id && Date.parse(s.created_at)>Date.now()-STORY_TTL_MS);
  if (!story) return res.status(404).json({error:'Story expired or missing.'});
  if (String(story.user_id)!==String(req.authUser.id)) return res.status(403).json({error:'Only the author can manage this story.'});
  next();
}
app.get('/api/stories/:id/viewers',requireAuth,ownStory,(req,res)=>{
  const views = dbCache.story_views.filter(v=>String(v.story_id)===req.params.id && String(v.user_id)!==String(req.authUser.id));
  res.json(views.map(v=>({username:findUserById(dbCache,v.user_id)?.username, viewed_at:v.viewed_at})).filter(v=>v.username&&!community.blocked(dbCache,req.authUser.username,v.username)));
});
app.delete('/api/stories/:id',requireAuth,ownStory,(req,res)=>{
  const db=readDB();
  db.stories=db.stories.filter(s=>String(s.id)!==req.params.id);
  db.story_views=db.story_views.filter(v=>String(v.story_id)!==req.params.id);
  writeDB(db);
  res.json({deleted:true});
});
app.post('/api/stories/:id/view', (req, res) => {
  const id = parseInt(req.params.id);
  const db = readDB();
  ensureCollection(db, 'story_views');
  if (!(db.stories || []).some(story => String(story.id) === String(id) && Date.parse(story.created_at) > Date.now()-STORY_TTL_MS)) {
    return res.status(404).json({ error: 'Story not found' });
  }
  const { user_id } = req.body || {};
  const already = db.story_views.some(v => v.story_id === id && String(v.user_id) === String(user_id));
  if (!already) {
    db.story_views.push({ story_id: id, user_id, viewed_at: new Date().toISOString() });
    writeDB(db);
  }
  res.json({ status: already ? 'already_seen' : 'seen' });
});

app.get('/api/users/suggestions', (req, res) => {
  const db = visibleDB(req);
  const userId = req.authUser ? req.authUser.id : null;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 5;
  const me = findUserById(db, userId);

  const suggestions = (db.users || [])
    .filter(u => String(u.id) !== String(userId))
    .map(u => ({
      id: u.id,
      username: u.username,
      name: u.name || u.username,
      role: u.role || 'normal',
      is_verified_pro: !!u.is_verified_pro,
      bio: u.bio || '',
      avatar: u.avatar || avatarFor(u.username),
      posts_count: (db.posts || []).filter(p => p.username === u.username).length,
      followers_count: (db.follows || []).filter(f => f.following_username === u.username).length,
      isFollowing: (db.follows || []).some(f => String(f.follower_id) === String(userId) && f.following_username === u.username),
      // People you already follow are not "suggestions" anymore.
      isSelf: me && u.username === me.username
    }))
    // Not-yet-followed people with more activity come first.
    .sort((a, b) => {
      if (a.isFollowing !== b.isFollowing) return a.isFollowing ? 1 : -1;
      if (b.posts_count !== a.posts_count) return b.posts_count - a.posts_count;
      return b.followers_count - a.followers_count;
    })
    .slice(0, limit);

  res.json(suggestions);
});

// Search people by username or display name
app.get('/api/users/search', (req, res) => {
  const db = visibleDB(req);
  const userId = req.authUser ? req.authUser.id : null;
  const q = String(req.query.q || '').trim().toLowerCase();
  if (!q) return res.json([]);

  const results = (db.users || [])
    .filter(u => {
      if (String(u.id) === String(userId)) return false;
      const hay = `${u.username || ''} ${u.name || ''}`.toLowerCase();
      return hay.includes(q);
    })
    .map(u => ({
      id: u.id,
      username: u.username,
      name: u.name || u.username,
      bio: u.bio || '',
      role: u.role || 'normal',
      is_verified_pro: !!u.is_verified_pro,
      avatar: u.avatar || avatarFor(u.username),
      posts_count: (db.posts || []).filter(p => p.username === u.username).length,
      followers_count: (db.follows || []).filter(f => f.following_username === u.username).length,
      isFollowing: (db.follows || []).some(f => String(f.follower_id) === String(userId) && f.following_username === u.username)
    }))
    .slice(0, 10);

  res.json(results);
});

// Update your own profile (name, bio, avatar, vibes)
app.post('/api/users/profile', (req, res) => {
  if (!validProfile(req.body)) return res.status(400).json({ error:'Invalid profile or photo.' });
  const db = readDB();
  const { user_id, username, name, bio, avatar, vibes } = req.body || {};
  const user = findUserById(db, user_id) || findUserByUsername(db, username);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const avatarValue = typeof avatar === 'string' ? avatar.trim() : '';
  if (avatarValue) {
    const inlineImage = avatarValue.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i);
    const isImageUrl = avatarValue.length <= 2048 && /^https?:\/\/\S+$/i.test(avatarValue);
    if (!inlineImage && !isImageUrl) {
      return res.status(400).json({ error: 'Profile photo must be a JPG, PNG or WebP image.' });
    }
    if (inlineImage && Buffer.byteLength(inlineImage[2], 'base64') > 2 * 1024 * 1024) {
      return res.status(413).json({ error: 'Profile photo is too large. Choose a smaller image.' });
    }
  }

  if (typeof name === 'string' && name.trim()) user.name = name.trim();
  if (typeof bio === 'string') user.bio = bio.trim();
  if (avatarValue) user.avatar = avatarValue;
  if (Array.isArray(vibes)) user.vibes = vibes;

  writeDB(db);
  res.json(publicUser(user, db));
});

// Trending hashtags and locations, computed from real posts only
app.get('/api/trending', (req, res) => {
  try {
    const db = visibleDB(req);
    const posts = db.posts || [];

    const tagCounts = new Map();
    const locCounts = new Map();

    posts.forEach(post => {
      extractHashtags(post.description).forEach(tag => {
        const key = tag.toLowerCase();
        tagCounts.set(key, (tagCounts.get(key) || 0) + 1);
      });

      const loc = cleanLocationName(post.location);
      if (loc) {
        const key = loc.toLowerCase();
        locCounts.set(key, (locCounts.get(key) || 0) + 1);
      }
    });

    const tags = [...tagCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([tag, count]) => ({ tag, count, label: `#${tag}` }));

    const locations = [...locCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([loc, count]) => ({ location: loc, count, label: loc }));

    res.json({ tags, locations, total_posts: posts.length });
  } catch (err) {
    console.error('Error computing trending:', err);
    res.status(500).json({ error: 'Failed to compute trending spots' });
  }
});

// Toggle a like on a comment
app.post('/api/comments/:id/like', (req, res) => {
  const id = parseInt(req.params.id);
  const { user_id } = req.body || {};
  const db = readDB();
  if (!(db.comments || []).some(c => String(c.id) === String(id))) {
    return res.status(404).json({ error: 'Comment not found' });
  }
  ensureCollection(db, 'comment_likes');

  const index = db.comment_likes.findIndex(cl => cl.comment_id === id && String(cl.user_id) === String(user_id));
  if (index !== -1) {
    db.comment_likes.splice(index, 1);
    writeDB(db);
    res.json({ status: 'unliked', likes: db.comment_likes.filter(cl => cl.comment_id === id).length });
  } else {
    db.comment_likes.push({ comment_id: id, user_id, liked_at: new Date().toISOString() });
    writeDB(db);
    res.json({ status: 'liked', likes: db.comment_likes.filter(cl => cl.comment_id === id).length });
  }
});

app.post('/api/posts/:id/like', (req, res) => {
  const id = parseInt(req.params.id);
  const { user_id } = req.body;
  const db = readDB();
  if (!(db.posts || []).some(p => String(p.id) === String(id))) {
    return res.status(404).json({ error: 'Post not found' });
  }
  ensureCollection(db, 'likes');

  const likeIndex = db.likes.findIndex(l => String(l.post_id) === String(id) && String(l.user_id) === String(user_id));
  const post = db.posts.find(p => String(p.id) === String(id));

  if (likeIndex !== -1) {
    db.likes.splice(likeIndex, 1);
    if (post) post.likes = Math.max(0, (post.likes || 0) - 1);
    writeDB(db);
    res.json({ status: 'unliked', likes: post ? post.likes : 0 });
  } else {
    db.likes.push({ post_id: id, user_id, liked_at: new Date().toISOString() });
    if (post) post.likes = (post.likes || 0) + 1;
    writeDB(db);
    res.json({ status: 'liked', likes: post ? post.likes : 0 });
  }
});

function flagPromotion(db,matched,userId){
  for(const c of matched)c.promotion_signal=true;
  for(const p of db.posts){
    if(p.user_id===userId&&matched.some(c=>c.post_id===p.id)){
      p.promotion_status='Repeated promotional comments';p.promotion_reason='Repeated offers in author comments';
    }
  }
}

app.post('/api/posts/:id/comment', (req, res) => {
  const id = parseInt(req.params.id);
  const { username, text, user_id, avatar } = req.body;
  const db = readDB();
  ensureCollection(db, 'comments');

  if (typeof text !== 'string' || text.length > 3000 || !text.trim()) {
    return res.status(400).json({ error: 'Comment text is required' });
  }
  if (!(db.posts || []).some(p => String(p.id) === String(id))) {
    return res.status(404).json({ error: 'Post not found' });
  }

  const author = findUserByUsername(db, username);
  const comment = {
    id: Date.now(),
    post_id: id,
    username,
    user_id: user_id || (author ? author.id : null),
    avatar: (author && author.avatar) || avatarFor(username),
    text: String(text).trim(),
    created_at: new Date().toISOString()
  };
  db.comments.push(comment);
  const repeated=db.comments.filter(c=>c.user_id===user_id&&c.text.toLowerCase()===comment.text.toLowerCase());
  const promo=/book now|discount|promo code|buy now|छूट/i.test(comment.text);
  if(promo&&new Set(repeated.map(c=>c.post_id)).size>=3)flagPromotion(db,repeated,user_id);
  const saved=writeDB(db);
  if(promo&&inference.enabled)saved.then(async()=>{
    const result=await inference.analyze({caption:comment.text},75000);
    await queuedMutation(async()=>{
      const current=readDB();
      if(!current.comments.some(c=>c.id===comment.id))return;
      const matched=inference.commentSignal(comment,result,current);
      if(!matched.length)return;
      flagPromotion(current,matched,user_id);
      await writeDB(current);
    });
  }).catch(()=>{});

  res.json(comment);
});

app.get('/api/users/profile', (req, res) => {
  try {
    const db = visibleDB(req);
    const username = req.query.username;
    const user = findUserByUsername(db, username);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const users = db.users || [];
    const followers = (db.follows || []).filter(f => f.following_username === username).length;
    const following = (db.follows || []).filter(f => {
      const follower = users.find(u => String(u.id) === String(f.follower_id));
      return follower && follower.username === username;
    }).length;
    const postsCount = (db.posts || []).filter(p => p.username === username).length;
    const savedCount = (db.saves || []).filter(s => {
      const saver = users.find(u => String(u.id) === String(s.user_id));
      return saver && saver.username === username;
    }).length;

    res.json({
      id: user.id,
      username: user.username,
      name: user.name || user.username,
      avatar: user.avatar || avatarFor(user.username),
      bio: user.bio || '',
      vibes: user.vibes || [],
      role: user.role || 'normal',
      is_verified_pro: !!user.is_verified_pro,
      followers_count: followers,
      following_count: following,
      posts_count: postsCount,
      saved_count: savedCount
    });
  } catch (err) {
    console.error('Error fetching user profile:', err);
    res.status(500).json({ error: 'Failed to fetch user profile' });
  }
});

app.post('/api/users/follow', (req, res) => {
  const { follower_id } = req.body;
  const target = findUserByUsername(dbCache, req.body.following_username);
  if (!target || String(target.id) === String(follower_id)) return res.status(400).json({error:'Select another member to follow.'});
  if (community.blocked(dbCache,req.authUser.username,target.username)) return res.status(403).json({error:'Cannot follow this account.'});
  const following_username = target.username;
  const db = readDB();
  ensureCollection(db, 'follows');

  const followIndex = db.follows.findIndex(f =>
    String(f.follower_id) === String(follower_id) && f.following_username === following_username
  );

  if (followIndex !== -1) {
    db.follows.splice(followIndex, 1);
    syncFollowCounts(db);
    writeDB(db);
    res.json({ status: 'unfollowed', followers_count: countFollowers(db, following_username) });
  } else {
    db.follows.push({ follower_id, following_username, followed_at: new Date().toISOString() });
    syncFollowCounts(db);
    writeDB(db);
    res.json({ status: 'followed', followers_count: countFollowers(db, following_username) });
  }
});

function countFollowers(db, username) {
  return (db.follows || []).filter(f => f.following_username === username).length;
}

// Keep the denormalised counters on the user record in sync with the follow rows.
function syncFollowCounts(db) {
  (db.users || []).forEach(u => {
    u.followers_count = countFollowers(db, u.username);
  });
}

// AI Travel Planner Routes
const travelPlanner = require('./travelPlannerService');
const dashboardService = require('./dashboardService');

app.post('/api/dashboard/analyze-place', createRateLimiter('dashboard',24,60000,req=>req.authUser?.id||req.ip), async (req, res) => {
  try {
    const { location, scope, days = 0 } = req.body || {};
    const overview = scope === 'all';
    if (!overview && !boundedField(req.body,'location',200)) return res.status(400).json({error:'Invalid location.'});
    if (![0,1,7,30].includes(days)) return res.status(400).json({error:'Invalid report period.'});
    const analytics = await dashboardService.generatePlaceAnalytics(
      overview ? '' : location, visibleDB(req), fetch, process.env, inference.advisory, {overview, days}
    );
    res.json(analytics);
  } catch (err) {
    console.error('Error in /api/dashboard/analyze-place:', err);
    res.status(500).json({ error: 'Failed to generate place analytics' });
  }
});

app.post('/api/ai-planner', plannerRateLimit, async (req, res) => {
  try {
    const db = community.visible(dbCache,req.authUser?.username);
    const { destination, days = 3 } = req.body;
    if (!boundedField(req.body,'destination',200) || !Number.isInteger(+days) || +days < 1 || +days > 14 ||
        ['budgetTier','groupSize','travelStyle','interests'].some(k => boundedField(req.body,k,500) === null) ||
        (req.body.travelers!=null&&(!Number.isInteger(req.body.travelers)||req.body.travelers<1||req.body.travelers>50))||
        (req.body.tripDays!=null&&(!Number.isInteger(req.body.tripDays)||req.body.tripDays<1||req.body.tripDays>14))||
        (req.body.regenerateDay!=null&&(!Number.isInteger(req.body.regenerateDay)||req.body.regenerateDay<1||req.body.regenerateDay>14))||
        (req.body.budget && !/^\d{1,9}(?:\.\d{1,2})?$/.test(String(req.body.budget)))) return res.status(400).json({error:'Enter a destination and a trip length of 1 to 14 days.'});
    const journey=await app.locals.journey(req.body.journey,destination.trim(),req.body.travelers,req.body.budget);
    const localBudget=req.body.budget&&journey?Math.max(0,Number(req.body.budget)-journey.total):req.body.budget;
    const plan = await travelPlanner.generateTravelPlan({ ...req.body,journey,plannerPlaces:app.locals.plannerPlaces,destination:destination.trim(),days:+days,
      budget:localBudget==null?'':String(localBudget),groqApiKey:'' },db);
    res.json(plan);
  } catch (err) {
    if(err.code==='BUSY')return res.status(503).json({error:'The planner is busy. Try again in a minute.'});
    if(err.code==='JOURNEY')return res.status(400).json({error:err.message});
    if(err.code==='BAD_PLAN'||err.name==='TimeoutError')return res.status(503).json({error:'Could not find enough details to plan this trip. Add a state or country, or try again shortly.'});
    console.warn('Planner request failed', err.name);
    res.status(503).json({ error: 'The planner is temporarily unavailable. Please try again shortly.' });
  }
});

app.get('/api/config/groq-key', (req, res) => {
  res.json({ configured: travelPlanner.getGroqKeyStatus().configured, masked: null });
});

app.post('/api/config/groq-key', requireAdmin, (req, res) => {
  const { apiKey } = req.body;
  if (typeof apiKey !== 'string' || !/^[a-zA-Z0-9_-]{12,256}$/.test(apiKey)) {
    return res.status(400).json({ error: 'Valid apiKey string required' });
  }
  travelPlanner.saveGroqKey(apiKey.trim());
  res.json({ status: 'saved', ...travelPlanner.getGroqKeyStatus() });
});

// Public directory records stay separate from owner submissions and admin verification.
const directory = require('./businessDirectory.json').map(entry => ({
  ...entry, id: 'directory-' + entry.id, source: 'directory', owner_id: null, verified: false,
  image: '/assets/businesses/' + entry.id + '.jpg'
}));
const businessKey = b => [b.name, b.location].map(v => String(v || '').trim().toLowerCase()).join('|');

const reviews = require('./venueReviews');
reviews.install(app,{readDB,current:()=>dbCache,writeDB,requireAuth,requireAdmin,createRateLimiter,directory});

// Business Portal Routes
app.get('/api/businesses', (req, res) => {
  try {
    const db = readDB();
    const submitted = db.businesses || [];
    const listed = new Set(submitted.map(businessKey));
    let list = submitted.concat(directory.filter(entry => !listed.has(businessKey(entry))));
    const { category, location, search } = req.query;

    if (category && category !== 'all') {
      list = list.filter(b => (b.category || '').toLowerCase() === category.toLowerCase() ||
        (category.toLowerCase() === 'travel' && b.category === 'hotel'));
    }

    if (location) {
      const locQ = location.toLowerCase();
      list = list.filter(b => (b.location || '').toLowerCase().includes(locQ));
    }

    if (search) {
      const sQ = search.toLowerCase();
      list = list.filter(b =>
        (b.name || '').toLowerCase().includes(sQ) ||
        (b.location || '').toLowerCase().includes(sQ) ||
        (b.description || '').toLowerCase().includes(sQ) ||
        (b.menu_items || '').toLowerCase().includes(sQ)
      );
    }

    res.set('Cache-Control','no-store').json(list.map(b=>({...b,...reviews.rating(db,b.id,req.authUser)})));
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch businesses' });
  }
});

async function upsertBusiness(req,res){
  try {
    const db=readDB();
    const existing=req.params.id?db.businesses.find(row=>String(row.id)===req.params.id):null;
    if(req.params.id&&!existing)return res.status(404).json({error:'Listing not found.'});
    if(existing&&String(existing.owner_id)!==String(req.authUser.id))return res.status(403).json({error:'Only the listing owner can edit.'});
    const b = req.body || {};
    if (!b || typeof b !== 'object' || Array.isArray(b) ||
        !['name', 'category', 'location'].every(key => typeof b[key] === 'string' && b[key].trim())) {
      return res.status(400).json({ error: 'Business name, category, and location are required' });
    }

    const limits = { name: 120, category: 40, location: 180, website: 2048, phone: 32,
      hours: 140, availability: 140, price_range: 100, image: 2_800_000, description: 2500, menu_items: 4000 };
    for (const [key, maxLength] of Object.entries(limits)) {
      if (b[key] !== undefined && (typeof b[key] !== 'string' || b[key].length > maxLength)) {
        return res.status(400).json({ error: `Business ${key.replace('_', ' ')} is invalid or too long.` });
      }
    }
    if (b.website) {
      try {
        const website = new URL(b.website);
        if (!['http:', 'https:'].includes(website.protocol)) throw new Error('Unsupported URL scheme');
      } catch (_) {
        return res.status(400).json({ error: 'Website must be a valid HTTP or HTTPS URL.' });
      }
    }
    if(!['hotel','travel','transport','tours','packages','food','cafe','shops'].includes(b.category.toLowerCase()))
      return res.status(400).json({error:'Choose a valid category.'});
    if(b.phone&&(!/^\+?[\d ()-]+$/.test(b.phone.trim())||!/^\d{10,15}$/.test(b.phone.replace(/\D/g,''))))
      return res.status(400).json({error:'Enter a valid 10–15 digit phone number.'});
    const price=b.price_range?.trim()||'';
    const amount='(?:₹|INR|Rs\\.?)?\\s*(\\d{1,8}|\\d{1,3}(?:,\\d{2})*,\\d{3})(?:\\.\\d{1,2})?';
    const match=new RegExp('^'+amount+'(?:\\s*[-–]\\s*'+amount+')?(?:\\s*\\/\\s*(?:day|night|hour|person|trip|km|meal))?$','i').exec(price);
    const prices=price.replaceAll(',','').match(/\d+(?:\.\d+)?/g)?.map(Number)||[];
    if(price&&(!match||prices[0]>prices[1]))return res.status(400).json({error:'Use a price or an ascending range, e.g. ₹800 – ₹2200/night.'});
    const gallery=b.gallery??[];
    if(!Array.isArray(gallery)||gallery.length>4||gallery.some(url=>{
      if(typeof url!=='string'||url.length>2048)return true;
      try{
        const parsed=new URL(url);
        return parsed.protocol!=='https:'||!!parsed.username||!!parsed.password;
      }catch{return true;}
    }))return res.status(400).json({error:'Use up to four HTTPS photo links, one per line.'});
    const lat=b.lat??null,lng=b.lng??null;
    if((lat!==null||lng!==null)&&(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180))
      return res.status(400).json({error:'Enter both coordinates for a public map pin, or leave both blank.'});
    let image=b.image?.trim()||'';
    if(image&&image!==existing?.image){
      const parsed=inspectMediaSource(image);
      if(!parsed||parsed.video||parsed.bytes>2*1024*1024||(/\.(?:svg|gif|mp4|webm)(?:[?#]|$)/i.test(image)))
        return res.status(400).json({error:'Choose a JPG, PNG or WebP up to 2 MB, or an HTTP(S) photo link.'});
      image=await storeMedia(image);
    }
    const newBusiness = {
      lat,lng,gallery,hours:b.hours?.trim()||'',availability:b.availability?.trim()||'',updated_at:new Date().toISOString(),
      id:existing?.id??Date.now(),owner_id:req.authUser.id,verified:false,
      price_min:prices[0]??null,price_max:prices[1]??prices[0]??null,
      name: b.name.trim(),
      category: b.category.trim().toLowerCase(),
      location: b.location.trim(),
      website: b.website ? b.website.trim() : '',
      phone: b.phone ? b.phone.trim() : '',
      price_range: b.price_range ? b.price_range.trim() : '',
      image,
      description: b.description ? b.description.trim() : '',
      menu_items: b.menu_items ? b.menu_items.trim() : '',
      created_at: existing?.created_at||new Date().toISOString()
    };

    if(existing)Object.assign(existing,newBusiness);
    else db.businesses.unshift(newBusiness);
    writeDB(db);

    res.json(newBusiness);
  } catch (err) {
    console.error('Error adding business:', err);
    res.status(500).json({error:'Could not save the listing.'});
  }
}
app.post('/api/businesses',upsertBusiness);
app.put('/api/businesses/:id',upsertBusiness);
app.patch('/api/businesses/:id/verification',requireAdmin,(req,res)=>{
  const db=readDB(),row=db.businesses.find(b=>String(b.id)===req.params.id);
  if(!row)return res.status(404).json({error:'Listing not found.'});
  if(typeof req.body.verified!=='boolean')return res.status(400).json({error:'Choose a verification state.'});
  if(row.owner_id==null&&req.body.owner_id!=null){
    const owner=findUserById(db,req.body.owner_id);
    if(!owner)return res.status(400).json({error:'Unknown owner.'});
    row.owner_id=owner.id;
  }
  if(row.owner_id==null)return res.status(400).json({error:'Confirm the owner first.'});
  if(req.body.verified&&String(row.owner_id)===String(req.authUser.id))return res.status(403).json({error:'Another moderator must verify your listing.'});
  row.verified=req.body.verified;writeDB(db);res.json(row);
});
app.delete('/api/businesses/:id',(req,res)=>{
  const db=readDB(),i=db.businesses.findIndex(b=>String(b.id)===req.params.id);
  if(i<0)return res.status(404).json({error:'Listing not found.'});
  if(String(db.businesses[i].owner_id)!==String(req.authUser.id))return res.status(403).json({error:'Only the owner can remove a listing.'});
  db.reviews=(db.reviews||[]).filter(r=>r.venue!==req.params.id);
  db.businesses.splice(i,1);writeDB(db);res.json({status:'deleted'});
});

// SOS Emergency Trigger Route
app.post('/api/sos/trigger', sosRateLimit, async (req,res) => {
  try {
    const data=req.body;
    if(!data||typeof data!=='object'||Array.isArray(data))
      return res.status(400).json({error:'A valid SOS alert payload is required.'});
    const number=v=>typeof v==='number'||(typeof v==='string'&&v.trim())?Number(v):NaN;
    const lat=number(data.coordinates?.lat), lng=number(data.coordinates?.lng??data.coordinates?.lon);
    const coordinates=Math.abs(lat)<=90&&Math.abs(lng)<=180?{lat,lng}:null;
    const username=req.authUser?.username||'Unknown';
    const client_id=typeof data.client_id==='string'&&/^[\w-]{8,80}$/.test(data.client_id)?data.client_id:null;
    const alert=await queuedMutation(async()=>{
      const db=readDB();
      db.sos_alerts ||= [];
      if(client_id&&db.sos_alerts.some(a=>a.client_id===client_id&&a.username===username))return null;
      const score=Number(data.dangerScore);
      const record={id:Date.now(),client_id,user_id:req.authUser?.id??null,username,coordinates,
        location:coordinates?lat+', '+lng:'Unknown Location',
        dangerScore:Number.isFinite(score)?Math.max(0,Math.min(100,score)):0,
        timestamp:new Date().toISOString()};
      db.sos_alerts.push(record);
      await writeDB(db);
      return record;
    });
    // A retry may arrive after a provider timeout. Do not send a second SMS.
    if(!alert)return res.json({status:'success',duplicate:true,message:'Alert already saved.'});
    if(req.authUser&&coordinates&&data.nearby===true)
      live.nearby(username,Math.round(lat*100)/100,Math.round(lng*100)/100);
    const messages=await sosMessaging.notify(req.authUser,alert,data);
    res.json({status:'success',messages,message:'SOS alert recorded.'});
  } catch (err) {
    console.error('Error handling SOS trigger:', err);
    res.status(500).json({ error: 'Failed to process SOS alert' });
  }
});

app.delete('/api/users/account',requireAuth,createRateLimiter('close-account',5,15*60000,r=>r.authUser.id),async(req,res)=>{
  const {password,confirmUsername}=req.body;
  const user=req.authUser;
  if (confirmUsername!==user.username || typeof password!=='string' || password.length>512 ||
      !await verifyPassword(password,user.password)) {
    return res.status(403).json({error:'Check your username and current password.'});
  }
  const removed=await queuedMutation(async()=>{
    if (!readSessionToken(req)) return false;
    const db=readDB();
    deletion.removeAccount(db,user);
    syncFollowCounts(db);
    try { await writeDB(db); }
    catch { return null; }
    live.revoke(user.username);
    clearCrowdVotes(user.id);
    try { await deletion.cleanMedia(db,mediaBucket,writeDB); }
    catch { console.warn('Account media cleanup will retry on restart.'); }
    return true;
  });
  if (removed===null) return res.status(503).json({error:'Account deletion could not be saved. Please retry.'});
  if (!removed) return res.status(401).json({error:'Please log in again.'});
  res.json({status:'deleted'});
});

// Keep registered users' profile details in sync with their active session.
app.post('/api/users/sync', (req, res) => {
  if (!validProfile(req.body)) return res.status(400).json({ error:'Invalid profile or photo.' });
  const db = readDB();
  const { id, username, name, email, avatar, bio, vibes, role, is_verified_pro } = req.body || {};
  if (!username) return res.status(400).json({ error: 'username is required' });

  const user = (db.users || []).find(u =>
    (id && String(u.id) === String(id)) ||
    (u.username || '').toLowerCase() === String(username).toLowerCase()
  );

  if (!user) return res.status(404).json({ error: 'Registered account not found' });
  if (name) user.name = name;
  if (avatar) user.avatar = avatar;
  if (typeof bio === 'string') user.bio = bio;
  if (Array.isArray(vibes)) user.vibes = vibes;

  syncFollowCounts(db);
  writeDB(db);
  res.json(publicUser(user, db));
});

// Delete your own comment
app.delete('/api/comments/:id', (req, res) => {
  const id = parseInt(req.params.id);
  const db = readDB();
  const comment = (db.comments || []).find(c => String(c.id) === String(id));
  if (!comment) return res.status(404).json({ error: 'Comment not found' });

  const requester = findUserById(db, req.body && req.body.user_id) || findUserByUsername(db, req.body && req.body.username);
  const isOwner = requester && (String(comment.user_id) === String(requester.id) || comment.username === requester.username);
  if (!isOwner) return res.status(403).json({ error: 'You can only delete your own comments' });

  db.comments = db.comments.filter(c => String(c.id) !== String(id));
  db.comment_likes = (db.comment_likes || []).filter(cl => String(cl.comment_id) !== String(id));
  writeDB(db);
  res.json({ status: 'deleted', id: comment.id });
});

// ---------- Notifications ----------
// Activity is derived from the real like/comment/follow/message rows so the
// drawer always reflects what actually happened on the platform.
app.get('/api/notifications', (req, res) => {
  try {
    const db = visibleDB(req);
    const userId = req.authUser.id;
    const me = findUserById(db, userId);
    if (!me) return res.json([]);

    const myUsernames = new Set([me.username]);
    const myPostIds = new Set((db.posts || []).filter(p => p.username === me.username).map(p => p.id));
    const items = [];

    (db.likes || []).forEach(like => {
      const post = (db.posts || []).find(p => String(p.id) === String(like.post_id));
      if (!post || !myPostIds.has(post.id)) return;
      const actor = findUserById(db, like.user_id);
      if (!actor || actor.username === me.username) return;
      const place = cleanLocationName(post.location);
      items.push({
        key: `like-${like.post_id}-${actor.id}`,
        type: 'like',
        actor_username: actor.username,
        actor_avatar: actor.avatar || avatarFor(actor.username),
        post_id: post.id,
        text: place ? `liked your spot at ${place}.` : 'liked your spot.',
        created_at: like.liked_at || post.created_at
      });
    });

    (db.comments || []).forEach(comment => {
      if (!myPostIds.has(comment.post_id)) return;
      const actor = findUserByUsername(db, comment.username);
      if (!actor || actor.username === me.username) return;
      const post = (db.posts || []).find(p => String(p.id) === String(comment.post_id));
      items.push({
        key: `comment-${comment.id}`,
        type: 'comment',
        actor_username: actor.username,
        actor_avatar: actor.avatar || avatarFor(actor.username),
        post_id: comment.post_id,
        text: `commented: "${comment.text}"`,
        created_at: comment.created_at
      });
    });

    (db.follows || []).forEach(follow => {
      const actor = findUserById(db, follow.follower_id);
      if (!actor || actor.username === me.username) return;
      if (follow.following_username !== me.username) return;
      items.push({
        key: `follow-${actor.id}`,
        type: 'follow',
        actor_username: actor.username,
        actor_avatar: actor.avatar || avatarFor(actor.username),
        post_id: null,
        text: 'started following you.',
        created_at: follow.followed_at
      });
    });

    (db.messages || []).forEach(msg => {
      if (msg.to_username !== me.username) return;
      items.push({
        key: `message-${msg.id}`,
        type: 'message',
        actor_username: msg.from_username,
        actor_avatar: (findUserByUsername(db, msg.from_username) || {}).avatar || avatarFor(msg.from_username),
        post_id: msg.post_id || null,
        text: `sent you a message: "${msg.text}"`,
        created_at: msg.created_at
      });
    });

    items.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

    const readKeys = new Set(
      (db.notification_reads || [])
        .filter(r => String(r.user_id) === String(userId))
        .map(r => r.key)
    );

    res.json(items.map(item => ({ ...item, is_read: readKeys.has(item.key) })));
  } catch (err) {
    console.error('Error building notifications:', err);
    res.status(500).json({ error: 'Failed to build notifications' });
  }
});

app.post('/api/notifications/read', (req, res) => {
  const db = readDB();
  const { user_id, keys } = req.body || {};
  ensureCollection(db, 'notification_reads');
  if (!Array.isArray(keys) || keys.length > 500 || keys.some(k => typeof k !== 'string' || k.length > 250)) return res.status(400).json({error:'Invalid notifications.'});
  const list = [...new Set(keys)];
  list.forEach(key => {
    if (!db.notification_reads.some(r => r.key === key && String(r.user_id) === String(user_id))) {
      db.notification_reads.push({ key, user_id, read_at: new Date().toISOString() });
    }
  });
  writeDB(db);
  res.json({ status: 'ok', read: list.length });
});

// ---------- Direct Messages ----------
app.get('/api/messages/threads', (req, res) => {
  // Message list reads need only user and message metadata. Avoid cloning the
  // full app snapshot (including every base64 post image) on each inbox open.
  const db = dbCache;
  const userId = req.authUser.id;
  const me = findUserById(db, userId);
  if (!me) return res.json([]);

  const messages = db.messages || [];
  const peers = new Map();

  messages.forEach(msg => {
    let peer = null;
    if (msg.from_username === me.username) peer = msg.to_username;
    else if (msg.to_username === me.username) peer = msg.from_username;
    if (!peer || community.blocked(db,me.username,peer)) return;

    const existing = peers.get(peer);
    const isNewer = !existing || new Date(msg.created_at || 0) >= new Date(existing.last_message_at || 0);
    if (isNewer) {
      peers.set(peer, {
        peer_username: peer,
        peer_avatar: (findUserByUsername(db, peer) || {}).avatar || avatarFor(peer),
        peer_name: (findUserByUsername(db, peer) || {}).name || peer,
        last_message: msg.text,
        last_id: msg.id,
        last_message_at: msg.created_at,
        unread: Boolean(existing?.unread || (msg.to_username === me.username && !msg.read))
      });
    } else if (msg.to_username === me.username && !msg.read) {
      existing.unread = true;
    }
  });

  const threads = [...peers.values()].sort(
    (a, b) => new Date(b.last_message_at || 0) - new Date(a.last_message_at || 0)
  );
  res.json(threads);
});

app.get('/api/messages/thread', (req, res) => {
  // Keep this read path light too; only persist a full snapshot if unread flags
  // actually change when a conversation is opened.
  const db = readDB();
  const peer = String(req.query.peer || '');
  const me = findUserById(db, req.authUser.id);
  if (!me) return res.json([]);

  if (community.blocked(db,me.username,peer)) return res.json([]);
  const messages = (db.messages || []).filter(m =>
    (m.from_username === me.username && m.to_username === peer) ||
    (m.to_username === me.username && m.from_username === peer)
  );

  // Opening a thread marks the incoming messages as read.
  let changed = false;
  messages.forEach(m => {
    if (m.to_username === me.username && !m.read) {
      m.read = true;
      const reads=ensureCollection(db,'notification_reads');
      if(!reads.some(r=>String(r.user_id)===String(me.id)&&r.key==='message-'+m.id))
        reads.push({key:'message-'+m.id,user_id:me.id,read_at:new Date().toISOString()});
      m.read_at = new Date().toISOString();
      changed = true;
    }
  });
  if (changed) writeDB(db).then(()=>live.notify(peer,{type:'sync'}),()=>{});
  res.json(messages);
});

// One durable snapshot per burst. Never acknowledge a message before commit.
let pendingMessages=[];
function enqueueMessage(change){
  return new Promise((resolve,reject)=>{
    pendingMessages.push({change,resolve,reject});
    if(pendingMessages.length>1)return;
    setTimeout(()=>{
      const batch=pendingMessages;pendingMessages=[];
      queuedMutation(async()=>{
        const db=readDB();
        const results=batch.map(job=>job.change(db));
        if(results.some(r=>r.changed))await writeDB(db);
        results.forEach((result,i)=>{
          for(const name of result.notify||[])live.notify(name,{type:'sync'});
          batch[i].resolve(result.data);
        });
      }).catch(err=>batch.forEach(job=>job.reject(err)));
    },35);
  });
}
app.post('/api/messages/delivered',async(req,res)=>{
  const me=req.authUser.username;
  const upto=Number(req.body.upto);
  res.json(await enqueueMessage(db=>{
    const notify=new Set();
    for(const m of db.messages){
      if(m.to_username===me&&!m.read&&!m.delivered_at&&Number(m.id)<=upto&&!community.blocked(db,me,m.from_username)){
        m.delivered_at=new Date().toISOString();notify.add(m.from_username);
      }
    }
    return {changed:notify.size>0,notify,data:{ok:true}};
  }));
});
app.post('/api/messages',async(req,res)=>{
  const {from_user_id,from_username,to_username,text,post_id,client_id}=req.body;
  if(typeof to_username!=='string'||typeof text!=='string'||!text.trim()||text.length>5000||
    (post_id&&!/^\d{1,18}$/.test(String(post_id)))||(client_id&&!/^[\w-]{1,80}$/.test(client_id)))
    return res.status(400).json({error:'A recipient and message body are required'});
  const recipient=findUserByUsername(dbCache,to_username);
  if(!recipient)return res.status(404).json({error:'Recipient not found'});
  const result = await enqueueMessage(db=>{
    if (!readSessionToken(req) || !findUserById(db,recipient.id) || community.blocked(db,from_username,recipient.username)) return {data:null};
    const messages=ensureCollection(db,'messages');
    const duplicate=client_id&&messages.find(m=>m.from_username===from_username&&m.client_id===client_id);
    if(duplicate)return {data:duplicate};
    const data={id:Math.max(Date.now(),(Number(messages.at(-1)?.id)||0)+1),client_id:client_id||null,
      from_user_id,from_username,to_username:recipient.username,text:text.trim(),post_id:post_id||null,
      read:false,created_at:new Date().toISOString()};
    messages.push(data);
    return {changed:true,data,notify:[from_username,recipient.username]};
  });
  if (!result) return res.status(403).json({error:'This conversation is unavailable.'});
  res.json(result);
});

// ---------- Destinations ----------
// Derived from real posts: only places that actually have a spot attached.
app.get('/api/destinations', (req, res) => {
  try {
    const db = visibleDB(req);
    const counts = new Map();
    const seen = new Set();

    (db.posts || []).forEach(post => {
      if(req.query.planner==='1'&&require('./trust').reason(post))return;
      const place=cleanLocationName(post.location);
      const dest=req.query.planner==='1'?require('./trust').placeName(place):place;
      if (!dest) return;
      const key = dest.toLowerCase();
      counts.set(key, (counts.get(key) || 0) + 1);
      if (!seen.has(key)) {
        seen.add(key);
        counts.set(key, counts.get(key));
      }
    });

    const destinations = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));

    res.json(destinations);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch destinations' });
  }
});

app.use('/api', (req,res) => res.status(404).json({error: 'Route not found.'}));
app.use((req,res) => res.status(404).sendFile(path.join(__dirname,'assets','error.html')));
app.use((err,req,res,next) => {
  if (res.headersSent) return next(err);
  const status = err.status === 413 ? 413 : err.status === 400 ? 400 : 500;
  if (!req.path.startsWith('/api/') && req.accepts('html')) {
    return res.status(status).sendFile(path.join(__dirname,'assets','error.html'));
  }
  res.status(status).json({error: status === 413 ? 'Upload too large.' : status === 400 ? 'Invalid request.' : 'Request failed. Please try again.'});
});

const PORT = process.env.PORT || 3000;

async function runningLocalYatrika(port) {
  if (process.env.NODE_ENV === 'production') return false;
  const origin = `http://localhost:${Number(port)}`;
  const options = { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(2000) };
  try {
    const logo = await fetch(origin + '/assets/yatrika.svg', options);
    if (!logo.ok || !logo.headers.get('content-type')?.startsWith('image/svg+xml')) return false;
    const health = await fetch(origin + '/api/health', options);
    return health.ok && health.headers.get('content-type')?.startsWith('application/json');
  } catch {
    return false;
  }
}

async function startServer() {
  if (!SESSION_SECRET) {
    console.error('Server startup failed: SESSION_SECRET must be set in the environment or .env file.');
    process.exitCode = 1;
    return;
  }
  // Claim the port before touching shared storage or attaching WebSocket listeners.
  let ready = false;
  const server = createServer((req, res) => {
    if (ready) return app(req, res);
    res.writeHead(503, { 'Retry-After': '2', 'Cache-Control': 'no-store' });
    res.end('YATRIKA is starting. Please retry shortly.');
  });
  try {
    await once(server.listen(PORT), 'listening');
  } catch (err) {
    if (err.code === 'EADDRINUSE') {
      if (await runningLocalYatrika(PORT)) {
        console.log(`YATRIKA is already running at http://localhost:${PORT}. No second server was started.`);
        return;
      }
      console.error(`Port ${PORT} is in use. Stop the existing listener or set PORT to a free port.`);
    } else {
      console.error('HTTP startup failed:', err.code || err.name);
    }
    process.exitCode = 1;
    return;
  }

  let stage = 'MongoDB';
  try {
    await connectMongoStore();
    stage = 'YATRIKA';
    live.attach(server);
    startModels();
    ready = true;
    const port = server.address().port;
    console.log(`Server running at: http://localhost:${port}`);
    console.log(`Open in browser:  http://localhost:${port}/index.html`);
    console.log(`Persistent storage: MongoDB (${mongoDb.databaseName})`);
    const shutdown = async () => {
      worker?.stop();
      server.close();
      if (mongoClient) await mongoClient.close();
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch (err) {
    console.error(`${stage} startup failed:`, err.name, err.code || 'Check server configuration and connectivity.');
    worker?.stop();
    server.close();
    if (mongoClient) await mongoClient.close().catch(() => {});
    process.exitCode = 1;
  }
}

if (require.main === module && process.env.VERCEL !== '1') startServer();

// Vercel expects a callable CommonJS export. Keep the named test helpers.
module.exports = app;
module.exports.app = app;
module.exports.connectMongoStore = connectMongoStore;
module.exports.attachLive = live.attach;
