const crypto = require('node:crypto');

// Recovery challenges are separate from signup and disappear on restart.
// Only the issuing process can validate a code. The app currently has one writer.
module.exports = function accountRecovery(app, {
  createRateLimiter, queuedMutation, readDB, writeDB, sendAccountEmail, hashPassword,
  revoke, ttl, cooldown, maxAttempts, now = Date.now
}) {
  const path = '/api/auth/recovery';
  const challenges = new Map();
  const secret = crypto.randomBytes(32);
  const digest = (email, code) => crypto.createHmac('sha256', secret).update(email + ':' + code).digest();
  const clean = value => typeof value === 'string' && value.length <= 254 ? value.trim().toLowerCase() : '';
  const owner = (db, email) => db.users.find(u => u.email_verified === true && u.email?.toLowerCase() === email);

  app.use(path, (req,res,next) => { res.set('Cache-Control','no-store'); next(); });
  app.post(path, createRateLimiter('recover', 10, 15*60000), (req,res) => {
    const email = clean(req.body.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({error:'Enter a valid email address.'});
    // Do not wait on an account lookup or the mail provider before acknowledging.
    res.status(202).json({status:'accepted', resendAfter:cooldown/1000});
    const time = now();
    for (const [key,c] of challenges) if (time - c.start >= 3600000) challenges.delete(key);
    const previous = challenges.get(email);
    if (previous && (previous.sending || time - previous.sent < cooldown || previous.count >= 5)) return;
    const user = owner(readDB(), email);
    if (!user) return;
    const code = String(crypto.randomInt(1000000)).padStart(6,'0');
    const challenge = {
      id:user.id, version:user.session_version || 0, digest:digest(email,code),
      sent:time, start:previous?.start ?? time, count:(previous?.count || 0)+1,
      attempts:0, sending:true
    };
    challenges.set(email, challenge);
    sendAccountEmail(email, code, 'reset').then(() => {
      challenge.sending = false;
    }, () => {
      challenge.sending = false;
      challenge.digest = null;
      console.warn('Recovery email delivery failed.');
    });
  });

  app.post(path+'/confirm', createRateLimiter('recover-confirm', 20, 15*60000), async (req,res) => {
    const email = clean(req.body.email);
    const {code,password} = req.body;
    const invalid = () => res.status(400).json({error:'Code invalid or expired. Check your email or request a new code.'});
    if (typeof password !== 'string' || password.length < 8 || password.length > 512) {
      return res.status(400).json({error:'Use a password with 8 to 512 characters.'});
    }
    const c = challenges.get(email);
    if (!c?.digest || c.sending || now()-c.sent >= ttl || c.attempts >= maxAttempts ||
        typeof code !== 'string' || !/^\d{6}$/.test(code)) return invalid();
    c.attempts++;
    if (!crypto.timingSafeEqual(digest(email,code),c.digest)) return invalid();
    // Consume before awaiting. Concurrent submissions cannot reuse this challenge.
    c.digest = null;
    try {
      const hash = await hashPassword(password);
      const changed = await queuedMutation(async () => {
        const db = readDB();
        const user = owner(db,email);
        if (challenges.get(email) !== c || !user || user.id !== c.id ||
            (user.session_version || 0) !== c.version) return false;
        user.password = hash;
        user.session_version = c.version + 1;
        await writeDB(db);
        revoke(user.username);
        return true;
      });
      if (!changed) return invalid();
    } catch {
      return res.status(503).json({error:'Could not update your password. Request a new code and try again.'});
    }
    res.json({status:'changed'});
    sendAccountEmail(email, null, 'changed').catch(() => console.warn('Password notification delivery failed.'));
  });
};
