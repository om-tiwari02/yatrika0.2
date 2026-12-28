// Contact numbers and speech text stay out of the snapshot. Receipts are channel specific.
const crypto = require('node:crypto');

module.exports = function sosMessaging(env, request) {
  const {TWILIO_ACCOUNT_SID:account, TWILIO_AUTH_TOKEN:token,
    TWILIO_FROM_NUMBER:sender, TWILIO_VERIFY_SERVICE_SID:service, SESSION_SECRET:secret} = env;
  const valid = phone => typeof phone==='string' && /^\+[1-9]\d{7,14}$/.test(phone);
  const configured=!!(account && token && service && secret);
  const sms=configured&&valid(sender);
  const waSender=env.TWILIO_WHATSAPP_FROM_NUMBER;
  const template=env.TWILIO_WHATSAPP_CONTENT_SID;
  const whatsapp=configured&&valid(waSender)&&/^HX[a-f0-9]{32}$/i.test(template||'');
  const available=channel=>channel==='whatsapp'?whatsapp:channel==='sms'&&sms;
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
  function signature(uid,phone,expires,channel) {
    const purpose=channel==='whatsapp'?'sos-whatsapp-v1':'sos-contact-v1';
    return crypto.createHmac('sha256',secret).update(JSON.stringify([purpose,uid,phone,expires])).digest();
  }
  function consented(uid,entry) {
    if(!entry || !available(entry.channel??'sms') || !valid(entry.phone) || !Number.isSafeInteger(entry.expires) ||
      entry.expires<=Date.now() || typeof entry.proof!=='string' || entry.proof.length!==43)return false;
    const value=Buffer.from(entry.proof,'base64url');
    return value.length===32 && crypto.timingSafeEqual(value,signature(uid,entry.phone,entry.expires,entry.channel));
  }

  async function verify(req,res) {
    const {phone,code,channel='sms'}=req.body||{};
    if(!available(channel))return res.status(503).json({error:'This messaging channel is unavailable.'});
    if(!valid(phone))return res.status(400).json({error:'Use a phone number with country code.'});
    const uid=req.authUser.id;
    const key=uid+':'+channel+':'+phone;
    for(const [k,v] of pending)if(v.until<Date.now())pending.delete(k);
    try {
      if(code===undefined){
        const check=await post(verifyUrl+'/Verifications',{To:phone,Channel:channel});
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
      res.json({phone,channel,expires,proof:signature(uid,phone,expires,channel).toString('base64url')});
    } catch {
      res.status(503).json({error:'Could not verify the number. Check the code or try again later.'});
    }
  }

  async function notify(user,alert,body){
    if(!configured||!user||!alert.client_id||!Array.isArray(body.contacts))return [];
    const recipients=new Map();
    body.contacts.slice(0,3).forEach((c,recipient)=>{
      if(consented(user.id,c))recipients.set(c.phone,{recipient,channel:c.channel??'sms'});
    });
    const coords=alert.coordinates;
    const text=typeof body.transcript==='string'?body.transcript.replace(/\s+/g,' ').trim().slice(0,240):'';
    const location=coords?'https://www.google.com/maps?q='+coords.lat+','+coords.lng:'Location unavailable';
    const message=['Yatrika SOS from @'+user.username+'. I need help. Please contact me.',location,
      text?'Speech transcript: '+text:''].filter(Boolean).join('\n');
    return Promise.all([...recipients].map(async ([phone,{recipient,channel}])=>{
      const payload=channel==='whatsapp'?{
        To:'whatsapp:'+phone,From:'whatsapp:'+waSender,ContentSid:template,
        ContentVariables:JSON.stringify({'1':'@'+user.username,'2':location,'3':text||'No speech transcribed'})
      }:{To:phone,From:sender,Body:message};
      try{
        const result=await post(sendUrl,payload);
        if(result.sid && ['accepted','queued','sending','sent','delivered'].includes(result.status))
          return {recipient,channel,status:result.status};
      }catch{/* Never log the phone number, text or provider response. */}
      return {recipient,channel,status:'unconfirmed'};
    }));
  }
  return {sms,whatsapp,verify,notify};
};
