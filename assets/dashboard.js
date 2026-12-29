(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const input = byId('placeSearchInput');
  const range = byId('range');
  const categories = byId('notifFilterPills');
  let pending, requested = '', data, visible, category = 'all';
  let sortKey = 'created_at', direction = -1;

  function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  function source(id, text) {
    const a = element('a', text);
    a.href = 'feed.html#post-' + encodeURIComponent(id);
    return a;
  }

  function placeButton(name, label) {
    const button = element('button', label, 'tool dash-tag-btn');
    button.dataset.place = name;
    button.title = name || label;
    button.setAttribute('aria-pressed', String(name.toLowerCase() === requested.toLowerCase()));
    button.onclick = () => loadPlaceAnalytics(name);
    return button;
  }

  function renderSummary() {
    byId('dashboardPlaceTitle').textContent = data.locationName;
    byId('valPostsCount').textContent = data.userPostsCount;
    byId('placeCount').textContent = data.places.length;
    byId('flagCount').textContent = data.notifications.length;
    byId('pinCount').textContent = data.heatmapPoints.length;
    window.citySearch?.add(data.destinations);
    byId('dashQuickTags').replaceChildren(placeButton('', 'All destinations'),
      ...data.destinations.slice(0, 4).map(d => placeButton(d.name, d.name)));
    const total = Object.values(data.excluded).reduce((a, b) => a + b, 0);
    const drawer = byId('excluded');
    drawer.open = false;
    drawer.replaceChildren(element('summary', total + ' posts excluded'),
      ...Object.entries(data.excluded).map(([why, count]) => element('p', count + ' · ' + why)),
      element('p', data.unknown + ' included with unknown trust scores.'));
    return total;
  }

  function renderUpdates() {
    const {weather,news,newsUnavailable}=data.current;
    const {crowd}=data.brief;
    const zone=weather?.timezone||'UTC';
    const date=(time,clock=false)=>new Date(time).toLocaleString('en-IN',{
      timeZone:zone,month:'short',day:'numeric',...(clock?{hour:'numeric',minute:'2-digit',timeZoneName:'short'}:{})
    });
    byId('crowdLevel').textContent=crowd.level==='Unknown'?'Unavailable':'Likely '+crowd.level.toLowerCase();
    byId('crowdReason').textContent=crowd.reason;
    byId('crowdBasis').textContent=crowd.level==='Unknown'?'No live counter available.':
      (crowd.newsRef!=null?'Recent report · '+date(news[crowd.newsRef].date):'Typical visitor patterns')+' · AI estimate, not a live count';
    byId('visitTip').textContent=crowd.visit||'No suggested time available. Check the venue’s current schedule before visiting.';
    byId('weatherNow').textContent=weather?[weather.temperature+' °C',weather.sky].filter(Boolean).join(' · '):'Unavailable';
    byId('weatherTime').textContent=weather?weather.place+' · '+date(weather.time,true):'No recent forecast for this location.';
    const rows=byId('recentNews');
    rows.replaceChildren();
    if(!news.length)rows.append(element('p',newsUnavailable?'Recent news could not be retrieved.':'No matching travel headlines in the last week.'));
    for(const [i,item] of news.entries()){
      const link=element('a');
      link.href=item.url;
      link.target='_blank';
      link.rel='noopener noreferrer';
      link.append(element('span',item.title+' ↗'),element('small',[item.publisher,date(item.date),crowd.newsRef===i?'Crowd report':''].filter(Boolean).join(' · ')));
      rows.append(link);
    }
  }

  function renderBrief() {
    const brief = data.brief;
    renderUpdates();
    const photos=byId('dashPhotos');
    photos.replaceChildren();
    for(const p of data.uploads.filter(p=>p.photo).slice(0,4)){
      const card=source(p.id,'');
      const img=document.createElement('img');
      img.loading='lazy';img.alt=p.place+' by @'+p.username;img.src=window.yatrikaApi+p.photo.slice(4);
      card.append(img);photos.append(card);
    }
    photos.hidden=!photos.childElementCount;
    byId('dashChecked').textContent=data.checkedAt?'Research started '+new Date(data.checkedAt).toLocaleString():'';
    const history=byId('dashPrices');
    history.hidden=!data.comparisons?.length;
    const at=p=>new Date(p.at).toLocaleDateString()+' · ₹'+p.amount.toLocaleString('en-IN');
    history.querySelector('div').replaceChildren(...(data.comparisons||[]).map(c=>element('p',c.first.name+' · '+at(c.first)+' → '+at(c.last))),
      element('small','Traveler reports for the same listed stay. Room type and taxes may differ.'));
    byId('briefTitle').textContent = (data.overview ? 'Destination spotlight · ' : 'Travel brief · ') + brief.focus;
    byId('briefText').textContent = brief.summary;
    byId('briefNote').textContent = [
      brief.sources.includes('groq') ? '' : 'AI summary unavailable.',
      brief.web_status === 'unavailable' ? 'Web search unavailable.' : brief.web_status === 'empty' ? 'No matching web guides.' : '',
      'Check current conditions before traveling.'
    ].filter(Boolean).join(' ');
  }

  function renderUploads() {
    const uploads = byId('uploadList');
    uploads.replaceChildren();
    for (const post of data.uploads.slice(0, visible)) {
      const link = source(post.id);
      if (post.photo) {
        const photo = element('img');
        photo.alt = '';
        photo.loading = 'lazy';
        photo.onerror = () => photo.remove();
        photo.src = window.yatrikaApi + post.photo.slice('/api'.length);
        link.append(photo);
      }
      const copy = element('div');
      const date = Number.isFinite(Date.parse(post.created_at))
        ? new Date(post.created_at).toLocaleDateString(undefined, {day:'numeric', month:'short', year:'numeric'})
        : 'Date unknown';
      copy.append(element('strong', post.place), element('small', '@' + (post.username || 'traveler') + ' · ' + date));
      if (post.excerpt) copy.append(element('p', post.excerpt));
      link.append(copy, element('span', 'View post ↗'));
      uploads.append(link);
    }
    byId('morePosts').hidden = visible >= data.uploads.length;
    byId('uploadLimit').hidden = data.userPostsCount <= data.uploads.length || !byId('morePosts').hidden;
  }

  function renderPlaces() {
    const groups = byId('placeGroups');
    groups.replaceChildren();
    for (const group of data.places) {
      const article = element('article');
      const meter = element('progress');
      meter.max = data.userPostsCount;
      meter.value = group.count;
      meter.setAttribute('aria-label', 'Share of posts for ' + group.place);
      const button = placeButton(group.place, group.place);
      const weight = group.weight == null ? 'unknown' : group.weight.toLocaleString(undefined, {maximumSignificantDigits:3});
      article.append(button, element('b', group.count), meter, element('small', 'Recency weight · ' + weight));
      groups.append(article);
    }
    byId('weights').textContent = 'Each post starts at 1. Its weight halves every ' + data.halfLife + ' days.';
    const points = data.heatmapPoints;
    byId('pinPanel').hidden = !points.length;
    byId('pinLegend').textContent = points.length
      ? 'Brighter dots show more recent posts. Select a dot to open the post.'
      : 'No posts here have coordinates within the India heatmap bounds. Named places appear above.';
    byId('mapTooltip').textContent = '';
    const overlay = byId('heatmapOverlay');
    overlay.replaceChildren();
    for (const point of points) {
      const dot = element('a', null, 'map-dot');
      dot.href = 'feed.html#' + encodeURIComponent(point.id);
      dot.setAttribute('aria-label', point.title);
      dot.style.left = point.x + '%';
      dot.style.top = point.y + '%';
      dot.style.opacity = point.intensity == null ? 0.4 : 0.45 + point.intensity * 0.55;
      dot.onmouseenter = dot.onfocus = () => { byId('mapTooltip').textContent = point.title + ' · ' + point.detail; };
      dot.onmouseleave = dot.onblur = () => { byId('mapTooltip').textContent = ''; };
      overlay.append(dot);
    }
  }

  const columns = {locationDetail:'Place', category:'Type', urgency:'Severity', created_at:'Reported', status:'Verification'};
  for (const [key, label] of Object.entries(columns)) {
    const th = element('th'), btn = element('button', label + ' ↕');
    btn.onclick = () => {
      direction = key === sortKey ? -direction : 1;
      sortKey = key;
      renderNotifications();
    };
    th.append(btn);
    byId('sortReports').append(th);
  }

  function renderNotifications() {
    for (const button of categories.children) button.setAttribute('aria-pressed', String(category === button.dataset.cat));
    const list = byId('notificationsList'), rows = byId('reports');
    list.replaceChildren();
    rows.replaceChildren();
    const filtered = data.notifications.filter(n => category === 'all' || n.category === category)
      .sort((a,b) => direction * String(a[sortKey]).localeCompare(String(b[sortKey])));
    byId('reportTable').hidden = !filtered.length;
    if (!filtered.length) {
      list.append(element('p', 'No matching advisories in these posts. Conditions may change. Check local updates before traveling.'));
      return;
    }
    Object.keys(columns).forEach((key,i) => byId('sortReports').children[i].setAttribute('aria-sort',
      key !== sortKey ? 'none' : direction > 0 ? 'ascending' : 'descending'));
    for (const n of filtered) {
      const card = element('article');
      card.append(element('span', n.urgency, 'severity ' + n.urgency), source(n.postId, n.title),
        element('small', n.locationDetail + ' · ' + n.timestamp), element('p', n.message), element('b', n.status, 'verification'));
      if (n.news) {
        const link = element('a', n.news.headline + ' · ' + new Date(n.news.time).toLocaleString());
        link.href = n.news.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        card.append(link);
      }
      if (n.category === 'weather') card.append(element('p', n.weather ?
        'Current precipitation ' + n.weather.rain + ' mm · ' + n.weather.time + ' UTC' : 'Weather unverified'));
      list.append(card);
      const row = element('tr'), place = element('td');
      place.append(source(n.postId, n.locationDetail));
      row.append(place, ...[n.category, n.urgency, n.timestamp, n.status].map(value => element('td', value)));
      rows.append(row);
    }
  }

  let searchTimer;
  async function loadPlaceAnalytics(location = '') {
    clearTimeout(searchTimer);
    pending?.abort();
    const request = new AbortController();
    pending = request;
    const timeout = setTimeout(() => request.abort(), 40500);
    requested = location.trim();
    const address=new URL(window.location.href);
    address.searchParams.delete('location');
    if(requested)address.searchParams.set('place',requested);else address.searchParams.delete('place');
    if(address.href!==window.location.href&&address.protocol!=='file:')history.replaceState(history.state,'',address);
    input.value = requested;
    window.cityExplorer?.open(requested);
    byId('dashboardPlaceTitle').textContent = requested || 'All destinations';
    byId('dashResults').hidden = byId('retry').hidden = true;
    byId('dashStatus').textContent = 'Checking travel guides, recent news, weather and traveler posts…';
    try {
      const res = await fetch(window.yatrikaApi + '/dashboard/analyze-place', {
        method: 'POST', headers: {'Content-Type':'application/json'}, signal: request.signal,
        body: JSON.stringify({...(requested ? {location:requested} : {scope:'all'}), days:Number(range.value)})
      });
      if (!res.ok) throw Error('Reports unavailable');
      const result = await res.json();
      if (pending !== request) return;
      data = result;
      window.cityExplorer?.news(requested, result.current?.news || []);
      visible = 4;
      category = 'all';
      const excluded = renderSummary();
      renderBrief();
      renderUploads();
      renderPlaces();
      renderNotifications();
      byId('dashColumns').hidden = byId('communityAdvisories').hidden = !data.userPostsCount;
      document.querySelector('#dashResults .metrics').hidden = !data.userPostsCount;
      document.querySelector('#dashResults .dash-notes').hidden = !data.userPostsCount && !excluded;
      byId('dashStatus').textContent = data.userPostsCount ? '' : excluded ?
        'All matching posts were excluded. Open the exclusion details below.' :
        'No posts for this place and period.';
      byId('dashResults').hidden = false;
    } catch (error) {
      if (pending !== request) return;
      byId('dashStatus').textContent = request.signal.aborted ? 'Loading took too long.' : 'Could not load reports. Check the connection to the server.';
      byId('retry').hidden = false;
    } finally {
      clearTimeout(timeout);
    }
  }

  byId('placeForm').onsubmit = e => {
    e.preventDefault();
    input.blur();
    loadPlaceAnalytics(input.value);
    if(requested)byId('cityExplorer').scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  };
  // A selected suggestion is already a committed choice. Plain typing only
  // previews a matched city, so it does not spend research or forecast credits.
  input.addEventListener('input',e=>{
    clearTimeout(searchTimer);
    const name=input.value.trim();
    if(!name||requested===name)return;
    const chosen=e.inputType==='insertReplacementText'||(!e.inputType&&[...input.list.options].some(o=>o.value===name));
    if(chosen){loadPlaceAnalytics(name);return;}
    searchTimer=setTimeout(async()=>{
      const cities=await window.citySearch?.ready;
      if(input.value.trim()===name&&requested!==name&&cities?.find(name))window.cityExplorer?.preview(name);
    },450);
  });
  range.onchange = () => loadPlaceAnalytics(input.value);
  byId('retry').onclick = () => loadPlaceAnalytics(requested);
  byId('morePosts').onclick = () => { visible += 6; renderUploads(); };
  categories.onclick = e => {
    if (!e.target.dataset.cat) return;
    category = e.target.dataset.cat;
    renderNotifications();
  };
  window.loadPlaceAnalytics = loadPlaceAnalytics;
  const query = new URLSearchParams(window.location.search);
  loadPlaceAnalytics(query.get('place') || query.get('location') || '');
})();
