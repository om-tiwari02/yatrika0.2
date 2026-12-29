const {randomUUID}=require('node:crypto');
const {blocked}=require('./community');
const owned=(row,user)=>row.owner_id!=null && String(row.owner_id)===String(user?.id);
const forVenue=(db,id,user)=>(db.reviews||[]).filter(r=>r.venue===String(id)&&r.status==='approved'&&!blocked(db,r.author,user?.username));
function rating(db,id,user){
  const rows=forVenue(db,id,user);
  return {rating:rows.length?Number((rows.reduce((n,r)=>n+r.stars,0)/rows.length).toFixed(1)):null,reviews:rows.length};
}
function install(app,{readDB,current,writeDB,requireAuth,requireAdmin,createRateLimiter,directory}){
  const route='/api/businesses/:id/reviews';
  const views=new Map();
  const venue=(db,id)=>db.businesses.find(b=>String(b.id)===id)||directory.find(b=>b.id===id);
  app.get(route,createRateLimiter('listing',60,60000),(req,res)=>{
    const db=current(),id=req.params.id,listing=venue(db,id);
    if(!listing)return res.status(404).json({error:'Listing no longer available.'});
    const owner=owned(listing,req.authUser);
    if(!owner)views.set(id,(views.get(id)||0)+1);
    const rows=forVenue(db,id,req.authUser);
    const own=(db.reviews||[]).find(r=>r.venue===id&&r.uid===req.authUser?.id);
    res.set('Cache-Control','no-store').json({...rating(db,id,req.authUser),
      entries:rows.slice(-30).reverse().map(({stars,note,author,updated})=>({stars,note,author,updated})),
      stats:owner?{opens:views.get(id)||0,distribution:[5,4,3,2,1].map(n=>rows.filter(r=>r.stars===n).length)}:null,
      mine:own?{note:own.note,stars:own.stars,status:own.status}:null});
  });
  app.post(route,requireAuth,createRateLimiter('write-review',12,3600000,r=>r.authUser.id),(req,res)=>{
    const db=readDB(),id=req.params.id,listing=venue(db,id);
    const {stars,note}=req.body;
    if(!listing||owned(listing,req.authUser))return res.status(403).json({error:'Review another business.'});
    if(!Number.isInteger(stars)||stars<1||stars>5||typeof note!=='string'||!note.trim()||note.length>650)
      return res.status(400).json({error:'Select 1–5 stars and describe your visit.'});
    db.reviews=(db.reviews||[]).filter(r=>r.venue!==id||r.uid!==req.authUser.id);
    db.reviews.push({id:randomUUID(),venue:id,stars,note:note.trim(),uid:req.authUser.id,author:req.authUser.username,
      status:'pending',updated:new Date().toISOString()});
    writeDB(db);res.json({status:'pending'});
  });
  app.delete(route,requireAuth,(req,res)=>{
    const db=readDB();
    db.reviews=(db.reviews||[]).filter(r=>r.venue!==req.params.id||r.uid!==req.authUser.id);
    writeDB(db);res.json({removed:true});
  });
  app.get('/api/admin/reviews',requireAdmin,(req,res)=>{
    const db=current(),history=req.query.history==='1';
    const entries=(db.reviews||[]).filter(r=>r.status===(history?'approved':'pending')).reverse();
    const start=Math.max(0,Number(req.query.offset)||0);
    res.set('Cache-Control','no-store').json({total:entries.length,rows:entries.slice(start,start+20).map(r=>({
      id:r.id,stars:r.stars,author:r.author,note:r.note,place:venue(db,r.venue)?.name
    }))});
  });
  app.patch('/api/admin/reviews/:id',requireAdmin,(req,res)=>{
    const db=readDB(),review=db.reviews?.find(r=>r.id===req.params.id);
    if(!review)return res.status(404).json({error:'Review has changed.'});
    if(review.uid===req.authUser.id || owned(venue(db,review.venue)||{},req.authUser))return res.status(403).json({error:'Another moderator must review this.'});
    if(!['approved','rejected'].includes(req.body.status))return res.status(400).json({error:'Invalid decision.'});
    review.status=req.body.status;review.reviewer=req.authUser.id;review.reviewed=new Date().toISOString();
    writeDB(db);res.json({status:review.status});
  });
}
module.exports={install,rating};
