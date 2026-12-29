const communityPanel = (() => {
  const dialog = document.getElementById('communityDialog');
  const body = document.getElementById('communityBody');
  const status = document.getElementById('communityStatus');
  const title = document.getElementById('communityTitle');
  let generation = 0;
  const node = (tag,text,cls) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const action = (label,handler,primary=false) => {
    const button = node('button',label,primary?'tool primary':'tool');
    button.type = 'button';
    button.onclick = async () => {
      const view = generation;
      button.disabled = true;
      status.textContent = '';
      try { await handler(); }
      catch (err) {
        if (view === generation) {
          status.textContent = err.message || 'Please try again.';
          status.scrollIntoView({block:'nearest'});
        }
      } finally { button.disabled = false; }
    };
    return button;
  };
  dialog.querySelector('header button').onclick = () => dialog.close();
  dialog.addEventListener('close',()=>{ generation++; body.replaceChildren(); });
  function open(label) {
    title.textContent = label;
    body.replaceChildren();
    status.textContent = '';
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    return ++generation;
  }

  function report(id) {
    const view = open('Report a spot');
    const reason = node('select');
    reason.setAttribute('aria-label','Reason for reporting');
    for (const label of ['Incorrect travel information','Spam or undisclosed advertising','Harassment','Privacy concern','Other']) {
      reason.add(new Option(label,label));
    }
    const note = node('textarea');
    note.setAttribute('aria-label','Report details');
    note.placeholder = 'Add details (optional)';
    note.maxLength = 340;
    body.append(node('p','Your report goes to the moderation team.'),reason,note,
      action('Submit report',async()=>{
        await api('/posts/'+id+'/report',{method:'POST',body:JSON.stringify({reason:[reason.value,note.value.trim()].filter(Boolean).join(' — ')})});
        if (generation === view) dialog.close();
        showToast('Report submitted for review.');
      },true));
  }

  async function profile(target) {
    if (target) {
      open('Block @'+target+'?');
      body.append(node('p','You will stop following each other. Your posts, messages and notifications will be hidden from each other while signed in. Public posts remain visible to guests.'),
        action('Block traveler',async()=>{
          await api('/community/blocks',{method:'POST',body:JSON.stringify({target,block:true})});
          location.reload();
        },true),action('Cancel',()=>dialog.close()));
      return;
    }
    const view = open('Privacy & safety');
    status.textContent = 'Loading…';
    try {
      const settings = await api('/community/settings');
      if (view !== generation) return;
      status.textContent = '';
      if (settings.moderator) body.append(action('Review reports',()=>queue(),true));
      body.append(node('h3','Blocked travelers'));
      if (!settings.blocked.length) body.append(node('p','No blocked travelers. To block someone, open their profile.'));
      for (const name of settings.blocked) {
        const row = node('div','','community-row');
        row.append(node('strong','@'+name),action('Unblock',async()=>{
          await api('/community/blocks',{method:'POST',body:JSON.stringify({target:name,block:false})});
          if (view===generation) await profile();
        }));
        body.append(row);
      }
    } catch (err) { if (view===generation) status.textContent = err.message; }
  }

  async function queue(history=false,offset=0) {
    const view = open(history?'Review history':'Reports');
    body.append(action('Privacy & safety',()=>profile()),action(history?'Pending reports':'Review history',()=>queue(!history)));
    status.textContent = 'Loading…';
    let data;
    try { data = await api('/admin/reports?history='+Number(history)+'&offset='+offset); }
    catch (err) { if (view===generation) status.textContent=err.message; return; }
    if (view!==generation) return;
    status.textContent = '';
    if (offset && !data.reports.length) return queue(history,Math.max(0,offset-20));
    if (!data.total) body.append(node('p',history?'No reviewed reports.':'No pending reports.'));
    for (const row of data.reports) {
      const card = node('article');
      card.append(node('strong','@'+row.author+' · '+row.status),node('p',row.reason));
      if (row.post) {
        card.append(node('h3',row.post.location),node('p',row.post.description));
        const src = row.post.media;
        if (src && (/^https:\/\//i.test(src) || src.startsWith('/api/media/') || /^data:(image|video)\//.test(src))) {
          const preview = action('Preview media',()=>{
            const video = /\.(mp4|webm)(\?|$)|^data:video/i.test(src);
            const media = node(video?'video':'img');
            if (video) media.controls = true;
            else { media.alt = 'Reported spot'; media.referrerPolicy = 'no-referrer'; }
            media.src = src;
            preview.replaceWith(media);
          });
          card.append(preview);
        }
      } else card.append(node('p','Post deleted.'));
      for (const h of row.history) card.append(node('p',new Date(h.at).toLocaleString()+' · @'+h.by+' · '+h.status+' — '+h.note));
      if (!history || (row.status==='hidden' && row.post?.hidden)) {
        const note = node('textarea');
        note.placeholder = 'Review note (required)';
        note.maxLength = 400;
        note.setAttribute('aria-label','Review note');
        const decide = async action => {
          if (!note.value.trim()) {note.focus();throw Error('Explain the decision before saving.');}
          await api('/admin/reports/'+encodeURIComponent(row.id),{method:'PATCH',body:JSON.stringify({action,note:note.value})});
          if (view===generation) await queue(history,offset);
        };
        card.append(note);
        if (history) card.append(action('Restore post',()=>decide('restore')));
        else {
          if (row.post) card.append(action('Hide post',()=>decide('hide'),true));
          card.append(action('Dismiss report',()=>decide('dismiss')));
        }
      }
      body.append(card);
    }
    if (offset) body.append(action('Previous',()=>queue(history,offset-20)));
    if (offset+20 < data.total) body.append(action('Next',()=>queue(history,offset+20)));
  }
  return {report,profile};
})();
