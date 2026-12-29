const crypto = require('node:crypto');

// Verhoeff validates the number's checksum. It does not establish identity.
function validCreatorNumber(value) {
  if (!/^[2-9]\d{11}$/.test(value)) return false;
  const d = ['0123456789','1234067895','2340178956','3401289567','4012395678',
    '5987604321','6598710432','7659821043','8765932104','9876543210'];
  const p = ['0123456789','1576283049','5803796142','8916043527',
    '9453126870','4286573901','2793806415','7046913258'];
  let check = 0;
  for (let i = 0; i < value.length; i++) check = Number(d[check][p[i % 8][value[11 - i]]]);
  return check === 0;
}

// The approved Aadhaar gateway holds the provider transaction. Only its opaque
// reference, a checksum-validated number's hash and challenge metadata stay here.
module.exports = function registerCreatorVerification(app, {
  env, fetch, requireAuth, createRateLimiter, queuedMutation, readDB, writeDB, findUserById, publicUser
}) {
  const path = '/api/auth/verify-professional';
  const key = env.AADHAAR_GATEWAY_TOKEN?.trim();
  const challenges = new Map();
  const ttl = 5 * 60000;
  const digest = value => crypto.createHash('sha256').update(value).digest('hex');
  let gateway;
  if (key && env.AADHAAR_GATEWAY_URL) {
    const url = new URL(env.AADHAAR_GATEWAY_URL);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
      throw Error('AADHAAR_GATEWAY_URL must be an HTTPS base URL without credentials or query parameters.');
    gateway = url.href.replace(/\/+$/, '');
  }

  async function request(endpoint, body) {
    const response = await fetch(gateway + endpoint, {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(12000),
      headers:{'Content-Type':'application/json', Authorization:'Bearer ' + key},
      body:JSON.stringify(body)
    });
    if (!response.ok) throw Error('Gateway unavailable');
    return response.json();
  }

  const unavailable = res => res.status(503).json({error:'Aadhaar OTP verification is unavailable. Please try again later.'});
  const expired = res => res.status(410).json({error:'Request a new OTP to continue.'});
  const account = req => String(req.authUser.id);
  app.use(path, requireAuth, (req,res,next) => {
    res.set('Cache-Control','no-store');
    if (!gateway && req.method !== 'GET') return unavailable(res);
    next();
  });
  app.get(path, (req,res) => res.json({enabled:!!gateway, verified:!!req.authUser.is_verified_pro}));

  app.post(path + '/otp',
    createRateLimiter('creator-ip',15,15*60000),
    createRateLimiter('creator-start',5,15*60000,account),
    (req,res,next) => {
      const value = req.body.aadhaar_no;
      if (typeof value !== 'string' || !validCreatorNumber(value) || req.body.consent !== true)
        return res.status(400).json({error:'Enter a valid 12-digit Aadhaar number and consent to verification.'});
      req.creatorHash = digest(value);
      next();
    },
    createRateLimiter('creator-number',3,15*60000,req=>req.creatorHash),
    async (req,res) => {
      const id = account(req);
      const previous = challenges.get(id);
      if (previous?.busy || previous?.sentAt > Date.now()-30000)
        return res.status(429).json({error:'Wait 30 seconds before requesting another OTP.'});
      const entry = {busy:true, challenge:crypto.randomUUID(), hash:req.creatorHash, attempts:0};
      challenges.set(id,entry);
      try {
        const result = await request('/otp', {aadhaar_no:req.body.aadhaar_no, consent:true, purpose:'Pro Creator verification'});
        if (result?.sent !== true || typeof result.reference !== 'string' ||
            !result.reference.trim() || result.reference.length > 512 || result.reference.includes(req.body.aadhaar_no))
          throw Error('Invalid gateway response');
        Object.assign(entry,{reference:result.reference, sentAt:Date.now(), busy:false});
        setTimeout(()=>{ if (challenges.get(id) === entry) challenges.delete(id); },ttl).unref();
        res.json({challenge:entry.challenge});
      } catch {
        challenges.delete(id);
        unavailable(res);
      }
    });

  app.post(path, createRateLimiter('creator-check',20,15*60000,account), async (req,res) => {
    const {challenge,otp} = req.body;
    if (typeof challenge !== 'string' || typeof otp !== 'string' || !/^\d{6}$/.test(otp))
      return res.status(400).json({error:'Enter the six-digit OTP.'});
    const id = account(req);
    const entry = challenges.get(id);
    if (!entry || entry.challenge !== challenge || Date.now()-entry.sentAt >= ttl) return expired(res);
    if (entry.busy) return res.status(409).json({error:'Verification is in progress.'});
    entry.busy = true;
    try {
      const result = await request('/verify',{reference:entry.reference,otp});
      if (challenges.get(id) !== entry || Date.now()-entry.sentAt >= ttl) return expired(res);
      if (result?.reference !== entry.reference || typeof result.verified !== 'boolean') return unavailable(res);
      if (!result.verified) {
        if (++entry.attempts >= 5 || result.expired === true) {
          challenges.delete(id);
          return expired(res);
        }
        return res.status(400).json({error:'Incorrect OTP. Please try again.'});
      }
      challenges.delete(id);
      // Serialize the uniqueness check and the durable write, never the network wait.
      await queuedMutation(async () => {
        const db = readDB();
        const user = findUserById(db,id);
        if (!user) return res.status(401).json({error:'Sign in again.'});
        const linkedHash = u => u.aadhaar_hash || (u.aadhaar_no && digest(String(u.aadhaar_no).replace(/\s/g,'')));
        if (db.users.some(u=>u !== user && linkedHash(u) === entry.hash))
          return res.status(409).json({error:'This number is already linked to another profile.'});
        if (linkedHash(user) && linkedHash(user) !== entry.hash)
          return res.status(409).json({error:'Your profile is already linked to a different number.'});
        delete user.aadhaar_no;
        delete user.face_scan_verified;
        Object.assign(user,{aadhaar_hash:entry.hash,role:'professional',is_verified_pro:true,verified_at:new Date().toISOString()});
        await writeDB(db);
        res.json({status:'verified',user:publicUser(user,db)});
      });
    } catch {
      unavailable(res);
    } finally {
      entry.busy = false;
    }
  });
};
