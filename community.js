const {randomUUID} = require('node:crypto');

// Usernames are immutable. Keep one directed entry per block and enforce it
// in both directions. Removing one entry never removes the other user's block.
function blocked(db, a, b) {
  if (!a || !b) return false;
  return (db.blocks || []).some(row => (row.by === a && row.target === b) ||
    (row.by === b && row.target === a));
}

// This is a read projection only. Never persist a viewer's filtered snapshot.
function visible(db, viewer) {
  const hidden = new Set();
  if (viewer) for (const row of db.blocks || []) {
    if (row.by === viewer) hidden.add(row.target);
    if (row.target === viewer) hidden.add(row.by);
  }
  const posts = db.posts.filter(p => !p.moderated && !hidden.has(p.username));
  const ids = new Set(posts.map(p=>String(p.id)));
  return {...db, posts,
    users:db.users.filter(u=>!hidden.has(u.username)),
    comments:db.comments.filter(c=>ids.has(String(c.post_id)) && !hidden.has(c.username)),
    messages:db.messages.filter(m=>!hidden.has(m.from_username) && !hidden.has(m.to_username))
  };
}

function install(app, {readDB, writeDB, current, requireAuth, requireAdmin, isAdmin, syncFollowCounts, findUserByUsername, createRateLimiter}) {
  app.use(['/api/community','/api/admin/reports'],requireAuth,(req,res,next)=>{
    res.set('Cache-Control','no-store');
    next();
  });
  app.get('/api/community/settings',(req,res)=>{
    res.json({
      blocked:(current().blocks || []).filter(row=>row.by===req.authUser.username).map(row=>row.target),
      moderator:isAdmin(req.authUser)
    });
  });
  app.post('/api/community/blocks',createRateLimiter('blocks',40,60000,r=>r.authUser.id),(req,res)=>{
    const {target,block} = req.body;
    const db = readDB();
    const me = req.authUser;
    const peer = typeof target === 'string' && findUserByUsername(db,target);
    if (!peer || me.username === peer.username || typeof block !== 'boolean') {
      return res.status(400).json({error:'Select another traveler.'});
    }
    db.blocks = (db.blocks || []).filter(row=>row.by!==me.username || row.target!==peer.username);
    if (block) {
      db.blocks.push({by:me.username,target:peer.username});
      db.follows = db.follows.filter(row=>!(
        (String(row.follower_id)===String(me.id) && row.following_username===peer.username) ||
        (String(row.follower_id)===String(peer.id) && row.following_username===me.username)
      ));
      syncFollowCounts(db);
    }
    writeDB(db);
    res.json({blocked:block});
  });

  app.use('/api/admin/reports',requireAdmin);
  app.get('/api/admin/reports',(req,res)=>{
    const db=current();
    const posts=new Map(db.posts.map(p=>[String(p.id),p]));
    const history=req.query.history==='1';
    const rows=db.reports.filter(r=>history ? r.status !== 'pending' : r.status === 'pending').reverse();
    const offset=Math.max(0,parseInt(req.query.offset,10)||0);
    const reports=rows.slice(offset,offset+20).map(r=>{
      const p=posts.get(String(r.post_id));
      return {id:r.id, reason:r.reason, status:r.status, created:r.created_at, author:r.post_username,
        history:r.history||[], post:p ? {description:p.description,location:p.location,
          media:p.media, hidden:!!p.moderated} : null};
    });
    res.json({reports,total:rows.length});
  });
  app.patch('/api/admin/reports/:id',(req,res)=>{
    const db=readDB();
    const report=db.reports.find(r=>String(r.id)===req.params.id);
    if (!report) return res.status(404).json({error:'Report no longer available.'});
    const post=db.posts.find(p=>String(p.id)===String(report.post_id));
    const {action,note}=req.body;
    if (!['hide','dismiss','restore'].includes(action) || typeof note!=='string' || !note.trim() || note.length>400) {
      return res.status(400).json({error:'Choose a decision and enter a review note.'});
    }
    if (action==='restore' ? report.status!=='hidden' || !post?.moderated :
        report.status!=='pending' || (action==='hide' && !post)) {
      return res.status(409).json({error:'This report changed. Reload the review queue.'});
    }
    const status={hide:'hidden',restore:'restored',dismiss:'dismissed'}[action];
    if (action==='hide') post.moderated=true;
    if (action==='restore') delete post.moderated;
    const decision={at:new Date().toISOString(),by:req.authUser.username,status,note:note.trim()};
    const previous=report.status;
    for (const row of db.reports) {
      if (row!==report && (action==='dismiss' || row.post_id!==report.post_id || row.status!==previous)) continue;
      row.status=status;
      (row.history ||= []).push(decision);
    }
    writeDB(db);
    res.json({status});
  });

  app.post('/api/posts/:id/report',createRateLimiter('reports',20,60000,r=>r.authUser.id),(req,res)=>{
    const db=readDB();
    const post=db.posts.find(p=>String(p.id)===req.params.id && !p.moderated);
    if (!post) return res.status(404).json({error:'Post unavailable.'});
    const reporter=req.authUser;
    const pending=db.reports.find(r=>r.post_id===post.id && r.reporter_id===reporter.id && r.status==='pending');
    if (pending) return res.json({status:'reported',report:pending});
    const report={id:randomUUID(),post_id:post.id,post_username:post.username,
      reporter_id:reporter.id,reporter_username:reporter.username,
      reason:String(req.body.reason||'Suspicious review').trim().slice(0,400),
      status:'pending',created_at:new Date().toISOString()};
    db.reports.push(report);
    writeDB(db);
    res.json({status:'reported',report});
  });

  // Runs after the write queue lock, so an already committed block takes effect
  // even if a client has an old feed open.
  app.post(['/api/posts/:id/like','/api/posts/:id/comment','/api/posts/:id/save','/api/comments/:id/like','/api/stories/:id/view'],(req,res,next)=>{
    const db=current();
    const me=req.authUser.username;
    const comment=req.path.toLowerCase().startsWith('/api/comments/') && db.comments.find(c=>String(c.id)===req.params.id);
    const item=req.path.toLowerCase().startsWith('/api/stories/') ? db.stories.find(s=>String(s.id)===req.params.id)
      :db.posts.find(p=>String(p.id)===String(comment ? comment.post_id : req.params.id));
    if (!item || item.moderated || blocked(db,me,item.username) || blocked(db,me,comment?.username)) {
      return res.status(404).json({error:'This item is unavailable.'});
    }
    next();
  });
}
module.exports={install,visible,blocked};
