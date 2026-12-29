// Keep horizontal gestures separate from vertical scrolling, media controls and double taps.
function bindPhotoViewer(card,box,post){
  const list=getMediaList(post);
  if(!list.length)return;
  const index=()=>Number(card.dataset.carouselIndex)||0;
  const move=dir=>changeCarouselSlide(post.id,dir);
  function gestures(host,swipe,tap){
    let start=null;
    host.addEventListener('touchstart',e=>{
      start=e.touches.length===1&&!e.target.closest('video,button,.post-ai-badge-pill')?e.touches[0]:null;
    },{passive:true});
    host.addEventListener('touchcancel',()=>start=null);
    host.addEventListener('touchend',e=>{
      if(!start||e.touches.length)return;
      const end=e.changedTouches[0],dx=end.clientX-start.clientX,dy=end.clientY-start.clientY;
      start=null;
      if(Math.abs(dx)>48&&Math.abs(dx)>1.6*Math.abs(dy)&&list.length>1)swipe(dx<0?1:-1);
      else if(Math.hypot(dx,dy)<12)tap?.(e,end);
    });
  }
  let last;
  box.addEventListener('dblclick',e=>{
    if(e.target.closest('.post-media-img'))handleDoubleTapLike(post.id);
  });
  gestures(box,move,(e,point)=>{
    if(!e.target.closest('.post-media-img'))return;
    if(last&&Date.now()-last.at<310&&Math.hypot(point.clientX-last.x,point.clientY-last.y)<50){
      e.preventDefault();last=null;
      handleDoubleTapLike(post.id);
    }else last={at:Date.now(),x:point.clientX,y:point.clientY};
  });
  box.querySelector('.expand-media').onclick=()=>{
    const dialog=document.createElement('dialog');
    dialog.className='spot-viewer';
    dialog.setAttribute('aria-label','Full screen media');
    dialog.innerHTML='<header><strong></strong><button aria-label="Close viewer" autofocus>×</button></header>'+
      '<div class="viewer-stage"></div><footer><button aria-label="Previous slide">‹</button>'+
      '<span aria-live="polite"></span><button aria-label="Next slide">›</button><button aria-label="Zoom photo"></button></footer>';
    const [close,prev,next,zoom]=dialog.querySelectorAll('button');
    const stage=dialog.querySelector('.viewer-stage');
    const title=post.location||'@'+post.username;
    dialog.querySelector('strong').textContent=title;
    prev.hidden=next.hidden=list.length<2;
    let large=false;
    const resize=()=>{
      stage.classList.toggle('zoomed',large);
      zoom.textContent=large?'Fit':'2×';
      zoom.setAttribute('aria-pressed',String(large));
      stage.scrollTo((stage.scrollWidth-stage.clientWidth)/2,(stage.scrollHeight-stage.clientHeight)/2);
    };
    function display(dir=0){
      if(dir&&list.length>1)move(dir);
      const src=list[index()],video=isVideoSource(src);
      const item=document.createElement(video?'video':'img');
      if(video){
        item.controls=true;item.playsInline=true;
        item.currentTime=box.querySelector('video')?.currentTime||0;
      }else{
        item.alt=title+' · photo '+(index()+1);
        item.ondblclick=()=>zoom.click();
      }
      item.style.filter=post.filter_css||'none';
      item.src=src;
      stage.replaceChildren(item);
      dialog.querySelector('span').textContent=(index()+1)+' / '+list.length;
      zoom.hidden=video;large=false;resize();
    }
    prev.onclick=()=>display(-1);
    next.onclick=()=>display(1);
    zoom.onclick=()=>{large=!large;resize();};
    gestures(stage,dir=>{if(!large)display(dir);});
    dialog.onkeydown=e=>{
      if(e.target.tagName==='VIDEO'||large)return;
      if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();display(e.key==='ArrowLeft'?-1:1);}
    };
    close.onclick=()=>dialog.close();
    dialog.onclose=()=>{
      stage.querySelector('video')?.pause();
      dialog.remove();
    };
    box.querySelector('video')?.pause();
    document.body.append(dialog);
    dialog.showModal();display();
  };
}
