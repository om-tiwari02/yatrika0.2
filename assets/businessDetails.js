const showListingDetails=(()=>{
  let view=0;
  function node(tag,text){
    const el=document.createElement(tag);
    if(text!=null)el.textContent=text;
    return el;
  }
  return function show(b){
    const ticket=++view;
    const gallery=document.getElementById('listingPhotos');
    const reviews=document.getElementById('listingReviews');
    gallery.closest('.overflow-y-auto').scrollTop=0;
    gallery.replaceChildren();
    const strip=node('div');
    for(const url of new Set([b.image,...(b.gallery||[])].map(safeImageUrl).filter(Boolean))){
      const image=node('img');
      image.alt=b.name+' · photo '+(strip.childElementCount+1);
      image.loading='lazy';image.decoding='async';image.referrerPolicy='no-referrer';
      image.onerror=()=>image.remove();
      image.src=url;
      strip.append(image);
    }
    if(strip.childElementCount){
      strip.tabIndex=0;strip.setAttribute('aria-label','Listing photos');
      gallery.append(strip);
    }
    if(b.hours)gallery.append(node('p','Hours · '+b.hours));
    if(b.availability)gallery.append(node('p','Availability · '+b.availability));
    if((b.hours||b.availability)&&b.updated_at)gallery.append(node('small','Owner update · '+new Date(b.updated_at).toLocaleString()));
    const path=API_BASE+'/businesses/'+encodeURIComponent(b.id)+'/reviews';
    async function request(method='GET',data){
      const res=await fetch(path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      const json=await res.json();
      if(!res.ok)throw Error(json.error||'Could not load reviews.');
      return json;
    }
    async function load(){
      const data=await request();
      if(ticket!==view)return;
      reviews.replaceChildren(node('h4','Traveler reviews'));
      reviews.append(node('strong',data.reviews?'★ '+data.rating+' / 5 · '+data.reviews+' ratings':'No published reviews yet.'));
      if(data.stats){
        reviews.append(node('p',data.stats.opens+' detail views since server startup · owner only'));
        if(data.reviews)reviews.append(node('small',data.stats.distribution.map((n,i)=>(5-i)+'★ '+n).join('  ·  ')));
      }else if(window.getAuthToken()){
        const form=node('form'),stars=node('select'),note=node('textarea'),message=node('small');
        const own=data.mine,submit=node('button',own?'Update review':'Submit review');
        stars.setAttribute('aria-label','Star rating');
        stars.add(new Option('Rate your visit',''));
        for(let n=5;n>0;n--)stars.add(new Option(n+' ★',n));
        stars.value=own?.stars||'';stars.required=true;
        note.value=own?.note||'';note.maxLength=650;note.required=true;
        note.placeholder='How was your visit?';note.setAttribute('aria-label','Your review');
        message.setAttribute('role','status');
        message.textContent=own?'Your review is '+own.status+'.':'A moderator checks reviews before publication.';
        submit.className='tool primary';
        form.append(stars,note,message,submit);
        async function change(method){
          const buttons=[...form.querySelectorAll('button')];
          buttons.forEach(btn=>btn.disabled=true);
          try{
            await request(method,method==='POST'?{stars:Number(stars.value),note:note.value}:undefined);
            if(ticket===view){await load();await loadBusinesses();}
          }catch(e){message.textContent=e.message;}
          finally{buttons.forEach(btn=>btn.disabled=false);}
        }
        form.onsubmit=ev=>{ev.preventDefault();change('POST');};
        if(own){
          const remove=node('button','Remove review');remove.className='tool';remove.type='button';
          remove.onclick=()=>change('DELETE');form.append(remove);
        }
        reviews.append(form);
      }else{
        const link=node('a','Log in to review');
        link.href='auth.html?mode=login&next=businesses&listing='+encodeURIComponent(b.id);
        reviews.append(link);
      }
      for(const row of data.entries){
        const item=node('article');
        item.append(node('strong','★ '+row.stars+' · @'+row.author),node('p',row.note),node('small',new Date(row.updated).toLocaleDateString()));
        reviews.append(item);
      }
    }
    reviews.textContent='Loading reviews…';
    load().catch(()=>{if(ticket===view)reviews.textContent='Reviews unavailable. Reopen to retry.';});
  };
})();
