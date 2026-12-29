function mediaNames(db, publicOnly=false) {
  const names=new Set();
  function add(src) {
    if (typeof src !== 'string') return;
    const match=/^\/api\/media\/([a-f0-9]{64}\.(?:png|jpeg|webp|mp4|webm))$/.exec(src);
    if (match) names.add(match[1]);
  }
  for (const p of db.posts) {
    if (publicOnly && p.moderated) continue;
    add(p.media);
    for (const src of p.carousel_media || []) add(src);
  }
  for (const s of db.stories) add(s.media);
  for (const b of db.businesses) add(b.image);
  return names;
}

function removeAccount(db, user) {
  const same=id=>String(id)===String(user.id);
  const name=user.username;
  const mine=row=>same(row.user_id) || row.username===name;
  const before=mediaNames(db);
  const removedIds=(items,predicate)=>new Set(items.filter(predicate).map(x=>String(x.id)));
  const posts=removedIds(db.posts,mine);
  const stories=removedIds(db.stories,mine);
  const comments=removedIds(db.comments,c=>mine(c)||posts.has(String(c.post_id)));
  const onPost=x=>posts.has(String(x.post_id));
  db.collections=(db.collections||[]).filter(c=>!same(c.owner));
  db.trips=(db.trips||[]).filter(t=>!same(t.owner));
  for(const t of db.trips)t.editors=t.editors.filter(id=>!same(id));
  db.journals=(db.journals||[]).filter(j=>!same(j.uid)&&db.trips.some(t=>t.id===j.trip));
  db.users=db.users.filter(u=>!same(u.id));
  db.posts=db.posts.filter(p=>!mine(p));
  db.comments=db.comments.filter(c=>!comments.has(String(c.id)));
  db.comment_likes=db.comment_likes.filter(l=>!same(l.user_id)&&!comments.has(String(l.comment_id)));
  db.stories=db.stories.filter(s=>!mine(s));
  db.story_views=db.story_views.filter(v=>!same(v.user_id)&&!stories.has(String(v.story_id)));
  const listings=removedIds(db.businesses,b=>same(b.owner_id));
  db.reviews=(db.reviews||[]).filter(r=>!same(r.uid)&&!listings.has(r.venue));
  for(const r of db.reviews)if(same(r.reviewer))delete r.reviewer;
  db.businesses=db.businesses.filter(b=>!same(b.owner_id));
  db.follows=db.follows.filter(f=>!same(f.follower_id)&&f.following_username!==name);
  db.blocks=(db.blocks||[]).filter(b=>b.by!==name&&b.target!==name);
  db.saves=db.saves.filter(s=>!same(s.user_id)&&!onPost(s));
  db.likes=db.likes.filter(l=>!same(l.user_id)&&!onPost(l));
  const likes=new Map();
  for (const l of db.likes) likes.set(String(l.post_id),(likes.get(String(l.post_id))||0)+1);
  for (const p of db.posts) p.likes=likes.get(String(p.id))||0;
  db.notification_reads=db.notification_reads.filter(r=>!same(r.user_id));
  db.messages=db.messages.filter(m=>m.to_username!==name&&m.from_username!==name);
  db.sos_alerts=db.sos_alerts.filter(a=>a.user_id!=null ? !same(a.user_id) : a.username!==name||name==='Unknown');
  db.reports=db.reports.filter(r=>!onPost(r)&&!same(r.reporter_id)&&r.post_username!==name);
  for (const report of db.reports) for (const review of report.history || []) {
    if (review.by===name) review.by='deleted account';
  }
  const keep=mediaNames(db);
  db.pending_media_removal=[...new Set([...(db.pending_media_removal||[]),...before])].filter(file=>!keep.has(file));
}

// Run under the same write lock as uploads. Never remove a file shared by
// another post, story or listing, even when retrying a previous cleanup.
async function cleanMedia(db,bucket,writeDB) {
  if (!db.pending_media_removal?.length) return;
  const keep=mediaNames(db);
  const remaining=[];
  for (const filename of db.pending_media_removal) {
    if (keep.has(filename)) continue;
    try {
      for (const file of await bucket.find({filename}).toArray()) await bucket.delete(file._id);
    } catch { remaining.push(filename); }
  }
  if (remaining.length!==db.pending_media_removal.length) await writeDB({...db,pending_media_removal:remaining});
  if (remaining.length) console.warn('Account media cleanup pending. Will retry on restart.');
}
module.exports={mediaNames,removeAccount,cleanMedia};
