// Preserve the host's settings and the first non-empty definition in .env.
// Never include values in diagnostics.
function applyEnv(env, source) {
  const counts = new Map();
  for (const line of source.split(/\r?\n/)) {
    const match=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    const key=match[1];
    const value=match[2].replace(/^(['"])(.*)\1$/, '$2').trim();
    if (!value) continue;
    counts.set(key,(counts.get(key)||0)+1);
    if (!env[key]) env[key]=value;
  }
  return [...counts].filter(([,count])=>count>1);
}

function checks(env, duplicates) {
  const results=[];
  function check(label,pass) { results.push({label,ok:!!pass}); }
  const set=key=>!!env[key]?.trim() && !/^(your-|replace-|change-me|example-)|<[^>]+>/.test(env[key]);
  const address=env.PUBLIC_SITE_URL||env.RENDER_EXTERNAL_URL;
  const url=address && URL.canParse(address) && new URL(address);
  check('One value per local setting',!duplicates.length);
  check('Production mode',env.NODE_ENV==='production');
  check('Public HTTPS origin',url && url.protocol==='https:' && !url.username && !url.password && url.href===url.origin+'/');
  check('MongoDB connection string',set('MONGODB_URI') && /^mongodb(\+srv)?:\/\//.test(env.MONGODB_URI));
  check('Session signing secret configured',set('SESSION_SECRET') && env.SESSION_SECRET.trim().length>=32);
  check('Mail provider settings',env.GMAIL_USER || env.GMAIL_APP_PASSWORD
    ? set('GMAIL_USER') && set('GMAIL_APP_PASSWORD')
    : set('RESEND_API_KEY') && !!env.RESEND_FROM_EMAIL?.includes('@'));
  check('Groq key configured',set('GROQ_API_KEY'));
  check('Moderator account IDs',/^\s*\d+(\s*,\s*\d+)*\s*$/.test(env.ADMIN_USER_IDS||''));
  check('Public support address',/^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(env.SUPPORT_EMAIL||''));
  const gateway=env.AADHAAR_GATEWAY_URL;
  check('Creator provider disabled or configured',(!gateway&&!env.AADHAAR_GATEWAY_TOKEN) ||
    (set('AADHAAR_GATEWAY_TOKEN') && URL.canParse(gateway) && new URL(gateway).protocol==='https:'));
  return results;
}

if (require.main===module) {
  const fs=require('node:fs');
  const file=require('node:path').join(__dirname,'.env');
  const env={...process.env};
  const duplicates=applyEnv(env,fs.existsSync(file)?fs.readFileSync(file,'utf8'):'');
  console.log('Deployment settings only. Credentials, external services and delivery are not tested.');
  for (const [key,count] of duplicates) {
    const label=['SESSION_SECRET','MONGODB_URI','GROQ_API_KEY','PORT','ADMIN_USER_IDS','PUBLIC_SITE_URL','SUPPORT_EMAIL'].includes(key)?key:'a local setting';
    console.log('Duplicate definitions for '+label+' ('+count+').');
  }
  for (const {label,ok} of checks(env,duplicates)) {
    console.log((ok?'PASS  ':'CHECK ')+label);
    if (!ok) process.exitCode=1;
  }
}
module.exports={applyEnv,checks};
