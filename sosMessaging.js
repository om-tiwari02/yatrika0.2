// Contact numbers and recognition text are never written to the snapshot.
const crypto = require('node:crypto');

module.exports = function sosMessaging(env, request) {
  const {TWILIO_ACCOUNT_SID:account, TWILIO_AUTH_TOKEN:token,
    TWILIO_FROM_NUMBER:sender, TWILIO_VERIFY_SERVICE_SID:service, SESSION_SECRET:secret} = env;
  const valid = phone => typeof phone==='string' && /^\+[1-9]\d{7,14}$/.test(phone);
  const enabled = !!(account && token && service && valid(sender) && secret);
  const pending = new Map();
  const verifyUrl = 'https://verify.twilio.com/v2/Services/'+encodeURIComponent(service);
  const sendUrl = 'https://api.twilio.com/2010-04-01/Accounts/'+encodeURIComponent(account)+'/Messages.json';
  async function post(url, values) {
    const r=await request(url,{method:'POST',signal:AbortSignal.timeout(6000),
      headers:{Authorization:'Basic '+Buffer.from(account+':'+token).toString('base64')},
      body:new URLSearchParams(values)});
    if(!r.ok)throw Error('Provider unavailable');
    return r.json();
  }
  function signature(uid,phone,expires) {
    return crypto.createHmac('sha256',secret).update(JSON.stringify(['sos-contact-v1',uid,phone,expires])).digest();
  }
  function consented(uid,entry) {
    if(!entry || !valid(entry.phone) || !Number.isSafeInteger(entry.expires) ||
      entry.expires<=Date.now() || typeof entry.proof!=='string' || entry.proof.length!==43)return false;
    const value=Buffer.from(entry.proof,'base64url');
    return value.length===32 && crypto.timingSafeEqual(value,signature(uid,entry.phone,entry.expires));
  }

  async function verify(req,res) {
    if(!enabled)return res.status(503).json({error:'Automatic SMS is not configured.'});
    const {phone,code}=req.body||{};
    if(!valid(phone))return res.status(400).json({error:'Use a phone number with country code.'});
    const uid=req.authUser.id;
    const key=uid+':'+phone;
    for(const [k,v] of pending)if(v.until<Date.now())pending.delete(k);
    try {
      if(code===undefined){
        const check=await post(verifyUrl+'/Verifications',{To:phone,Channel:'sms'});
        if(check.status!=='pending'||!check.sid)throw Error();
        pending.set(key,{sid:check.sid,until:Date.now()+600000});
        return res.json({status:'pending'});
      }
      const challenge=pending.get(key);
      if(!challenge||typeof code!=='string'||!/^\d{4,10}$/.test(code))
        return res.status(400).json({error:'Request a new code or check the digits.'});
      const result=await post(verifyUrl+'/VerificationCheck',{VerificationSid:challenge.sid,Code:code});
      if(result.status!=='approved'||result.to!==phone)
        return res.status(400).json({error:'The contact code was not accepted.'});
      pending.delete(key);
      const expires=Date.now()+90*86400000;
      res.json({phone,expires,proof:signature(uid,phone,expires).toString('base64url')});
    } catch {
      res.status(503).json({error:'Could not verify the number. Check the code or try again later.'});
    }
  }

  async function notify(user,alert,body){
    if(!enabled||!user||!alert.client_id||!Array.isArray(body.contacts))return [];
    const phones=new Set(body.contacts.slice(0,3).filter(c=>consented(user.id,c)).map(c=>c.phone));
    const coords=alert.coordinates;
    const text=typeof body.transcript==='string'?body.transcript.replace(/\s+/g,' ').trim().slice(0,240):'';
    const message=['Yatrika SOS from @'+user.username+'. I need help. Please contact me.',
      coords?'https://www.google.com/maps?q='+coords.lat+','+coords.lng:'Location unavailable.',
      text?'Speech transcript: '+text:''].filter(Boolean).join('\n');
    return Promise.all([...phones].map(async phone=>{
      const recipient=body.contacts.findIndex(c=>c?.phone===phone);
      try{
        const result=await post(sendUrl,{To:phone,From:sender,Body:message});
        if(result.sid && ['accepted','queued','sending','sent','delivered'].includes(result.status))
          return {recipient,status:result.status};
      }catch{/* Never log the phone number, text or provider response. */}
      return {recipient,status:'unconfirmed'};
    }));
  }
  return {enabled,verify,notify};
};
