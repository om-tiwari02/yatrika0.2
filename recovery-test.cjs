const assert = require('node:assert/strict');
const {once} = require('node:events');
const {randomUUID} = require('node:crypto');
const WebSocket = require('ws');
const fixture = require('./smoke');

async function test() {
  let clock = Date.now(), deliveries = 0, failMail = false;
  const f = await fixture({now:()=>clock, mailError:m=>{
    if (m.subject.includes('Reset')) { deliveries++; return failMail; }
  }});
  const {api,mail,signup} = f;
  const route = 'auth/recovery';
  let ws;
  try {
    const user = await signup('traveler');
    const email = user.email;
    const password = randomUUID();
    const request = () => api(route, {email}, null, 202);
    const confirm = (code, status) => api(route+'/confirm', {email,code,password}, null, status);
    const member = () => api('posts/saved', undefined, user.token);
    const receipt = await request();
    assert.deepEqual(await api(route,{email:'unknown@example.invalid'},null,202),receipt);
    assert.equal(deliveries,1);
    await request();
    assert.equal(deliveries,1);
    const first = mail.get(email);
    clock += 61000;
    await request();
    assert.equal(deliveries,2);
    const second = mail.get(email);
    if (first !== second) await confirm(first,400);
    clock += 600001;
    await confirm(second,400);
    await request();
    const third = mail.get(email);
    const wrong = third === '000000' ? '000001' : '000000';
    for (let i=0; i<5; i++) await confirm(wrong,400);
    await confirm(third,400);
    clock += 61000;
    await request();
    f.failNext();
    await confirm(mail.get(email),503);
    await member();
    await confirm(mail.get(email),400);
    clock += 61000;
    failMail = true;
    assert.deepEqual(await request(),receipt);
    await confirm(mail.get(email),400);
    await member();
    console.log('PASS generic response, cooldown, replacement, expiry, attempt limit, storage and mail failures');

    clock += 3600001;
    failMail = false;
    ws = new WebSocket(f.origin.replace('http','ws')+'/live');
    await once(ws,'open');
    ws.send(JSON.stringify({token:user.token}));
    assert.equal(JSON.parse((await once(ws,'message'))[0]).type,'ready');
    const closed = once(ws,'close');
    await request();
    const code = mail.get(email);
    await api(route+'/confirm',{email,code,password:'short'},null,400);
    await confirm(code,200);
    assert.equal((await closed)[0],1008);
    await confirm(code,400);
    await api('posts/saved',undefined,user.token,401);
    const fresh = await api('auth/login',{username:email,password});
    await api('posts/saved',undefined,fresh.token);
    await f.reconnect();
    await api('posts/saved',undefined,user.token,401);
    await api('posts/saved',undefined,fresh.token);
    console.log('PASS single use, session revocation, live disconnect and fresh login after reload');
  } finally { ws?.terminate(); f.server.close(); }
}
test().catch(err=>{console.error(err);process.exitCode=1;});
