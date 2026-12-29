const assert=require('node:assert/strict');
const fixture=require('./smoke');
async function run(){
  const f=await fixture({moderator:'reviewer'});
  const {api,signup}=f;
  try{
    const a=await signup('owner'), b=await signup('visitor'), mod=await signup('reviewer');
    const post=await api('posts',{location:'Jaipur',media:'https://example.invalid/photo.jpg'},a.token);
    const path='posts/'+post.id;
    const block=(actor,target,block=true)=>api('community/blocks',{target,block},actor.token);
    await api('users/follow',{following_username:a.username},b.token);
    await api(path+'/comment',{text:'Visit'},b.token);
    await api(path+'/save',{},b.token);
    await api('messages',{to_username:a.username,text:'Hi'},b.token);
    await api('community/settings',undefined,null,401);
    await api('community/blocks',{target:'visitor',block:true},b.token,400);
    await block(a,'VISITOR');
    await f.reconnect();
    assert.deepEqual((await api('community/settings',undefined,a.token)).blocked,['visitor']);
    assert.equal(f.db().follows.length,0);
    assert.deepEqual((await api(path,undefined,a.token)).comments,[]);
    for(const route of ['posts','posts/saved','messages/threads','messages/thread?peer=owner'])
      assert.deepEqual(await api(route,undefined,b.token),[]);
    assert.deepEqual(await api('notifications',undefined,a.token),[]);
    await api(path,undefined,b.token,404);
    await api(path+'/comment',{text:'Hello'},b.token,404);
    await api(path+'/like',{},b.token,404);
    await api('users/follow',{following_username:b.username},a.token,403);
    await api('messages',{to_username:'OWNER',text:'Hello'},b.token,403);
    await api('messages',{to_username:'visitor',text:'Hello'},a.token,403);
    await block(b,'owner');
    await block(a,'visitor',false);
    await api(path,undefined,b.token,404);
    await block(b,'owner',false);
    assert.equal((await api(path,undefined,b.token)).comments.length,1);
    console.log('PASS two-way blocks, independent unblock, search paths, messages and notifications');

    const {report}=await api(path+'/report',{reason:'spam'},b.token);
    await api(path+'/report',{reason:'duplicate'},b.token);
    const queue='admin/reports', item=queue+'/'+report.id;
    await api(queue,undefined,b.token,403);
    await api(item,{action:'hide',note:'none'},a.token,403,'PATCH');
    assert.equal((await api(queue,undefined,mod.token)).total,1);
    const review=(action,status=200)=>api(item,{action,note:'Reviewed'},mod.token,status,'PATCH');
    await review('hide');
    await review('dismiss',409);
    await api(path,undefined,null,404);
    assert.equal((await api('posts')).length,0);
    assert.equal((await api('destinations')).length,0);
    await review('restore');
    await api(path);
    const resolved=(await api(queue+'?history=1',undefined,mod.token)).reports[0];
    assert.deepEqual(resolved.history.map(h=>h.status),['hidden','restored']);
    assert(!JSON.stringify(resolved).includes(b.email));
    console.log('PASS moderator permissions, report deduplication, hide, restore and audit history');
  }finally{f.server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
