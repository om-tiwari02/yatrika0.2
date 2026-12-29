fetch('/api/public-info').then(r=>r.json()).then(info=>{
  if (!info.supportEmail) return;
  const link=document.createElement('a');
  link.href='mailto:'+info.supportEmail;
  link.textContent=info.supportEmail;
  document.getElementById('supportContact').replaceChildren('Contact the team at ',link,'.');
}).catch(()=>{});
