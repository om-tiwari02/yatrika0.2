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
  const previews = new Set();
  function clearBody() {
    for (const url of previews) URL.revokeObjectURL(url);
    previews.clear();
    body.replaceChildren();
  }
  dialog.addEventListener('close',()=>{ generation++; clearBody(); });
  function open(label) {
    title.textContent = label;
    clearBody();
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

  function deleteAccount() {
    open('Delete account?');
    body.append(node('p','This permanently removes your profile, posts, stories, messages, listings, saved posts and SOS records from the active service. Other people will lose your shared conversations.'),
      node('p','Backup copies and data already shared with third parties may remain. This cannot be undone.'));
    const form=node('form');
    form.method='dialog';
    const username=node('input');
    username.autocomplete='username';
    username.id='confirmAccount';
    username.required=true;
    const label=node('label','Type your username ('+currentUser.username+')');
    label.htmlFor=username.id;
    const password=node('input');
    password.type='password';
    password.required=true;
    password.id='confirmPassword';
    password.autocomplete='current-password';
    const passLabel=node('label','Current password');
    passLabel.htmlFor=password.id;
    const submit=node('button','Permanently delete account','tool danger');
    submit.type='submit';
    form.append(label,username,passLabel,password,action('Cancel',()=>profile()),submit);
    body.append(form);
    form.onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled) return;
      if (username.value.trim()!==currentUser.username) {
        status.textContent='Type your username exactly as shown.';
        username.focus();
        return;
      }
      submit.disabled=true;
      status.textContent='Deleting your account…';
      try {
        await api('/users/account',{method:'DELETE',body:JSON.stringify({confirmUsername:username.value.trim(),password:password.value})});
        const key='sos-contacts-'+currentUser.id;
        localStorage.removeItem(key);
        localStorage.removeItem(key+'-location');
        sessionStorage.removeItem('outbox-'+currentUser.id);
        sessionStorage.removeItem('currentUser');
        sessionStorage.removeItem('safetyModeActive');
        localStorage.removeItem('safetyModeActive');
        window.setAuthToken(null);
        location.replace('index.html');
      } catch (err) {
        password.value='';
        submit.disabled=false;
        status.textContent=err.message;
      }
    };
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
      const privacy=node('a','Privacy and community guidelines','tool');
      privacy.href='community.html';
      body.append(privacy);
      if (settings.moderator) body.append(action('Review reports',()=>queue(),true),action('Business reviews',()=>businessQueue()));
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
      body.append(action('Delete account',deleteAccount));
    } catch (err) { if (view===generation) status.textContent = err.message; }
  }

  async function businessQueue(history=false,offset=0){
    const view=open(history?'Published reviews':'Business reviews');
    body.append(action('Privacy & safety',()=>profile()),action(history?'Pending reviews':'Published reviews',()=>businessQueue(!history)));
    try{
      const {rows,total}=await api('/admin/reviews?history='+Number(history)+'&offset='+offset);
      if(view!==generation)return;
      if(offset&&!rows.length)return businessQueue(history,offset-20);
      if(!rows.length)body.append(node('p','No reviews here yet.'));
      for(const row of rows){
        const item=node('article');
        item.append(node('strong',row.place+' · '+row.stars+' / 5'),node('p','@'+row.author+' · '+row.note));
        const decide=async status=>{
          await api('/admin/reviews/'+encodeURIComponent(row.id),{method:'PATCH',body:JSON.stringify({status})});
          if(view===generation)await businessQueue(history,offset);
        };
        if(!history)item.append(action('Publish',()=>decide('approved'),true));
        item.append(action(history?'Unpublish':'Reject',()=>decide('rejected')));
        body.append(item);
      }
      if(offset)body.append(action('Previous',()=>businessQueue(history,offset-20)));
      if(offset+20<total)body.append(action('Next',()=>businessQueue(history,offset+20)));
    }catch(err){if(view===generation)status.textContent=err.message;}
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
          const preview = action('Preview media',async()=>{
            const video = /\.(mp4|webm)(\?|$)|^data:video/i.test(src);
            const media = node(video?'video':'img');
            if (video) media.controls = true;
            else { media.alt = 'Reported spot'; media.referrerPolicy = 'no-referrer'; }
            if (row.post.hidden && src.startsWith('/api/media/')) {
              const response = await fetch(window.yatrikaApi + src.slice(4));
              if (!response.ok) throw Error('Media unavailable.');
              const blob = await response.blob();
              if (view !== generation) return;
              media.src = URL.createObjectURL(blob);
              previews.add(media.src);
            } else media.src = src;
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
