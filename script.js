(() => {
  const section = document.querySelector(".cinema-scroll");
  const root = document.documentElement;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const track = document.querySelector(".sights-track");
  const sightsControls = document.querySelector(".sights-controls");
  const prevBtn = document.querySelector(".sight-prev");
  const nextBtn = document.querySelector(".sight-next");
  const originalCards = Array.from(document.querySelectorAll(".sight-card"));

  if (!section || !track) return;

  let targetMouseX = 0;
  let targetMouseY = 0;
  let mouseX = 0;
  let mouseY = 0;
  let targetScroll = 0;
  let smoothScroll = 0;
  let initialized = false;
  let rafPending = false;

  let sightCards = [];
  const originalSightCount = originalCards.length;
  let activeSight = originalSightCount;

  function clamp(v, min = 0, max = 1) {
    return Math.min(max, Math.max(min, v));
  }
  function smoothstep(e0, e1, v) {
    const x = clamp((v - e0) / (e1 - e0));
    return x * x * (3 - 2 * x);
  }
  function lerp(a, b, t) {
    return a + (b - a) * t;
  }
  function segmentInOut(s, a, b, c, d) {
    const enter = smoothstep(a, b, s);
    const exit = smoothstep(c, d, s);
    return { enter, exit, active: enter * (1 - exit) };
  }
  function getScrollDistance() {
    const rect = section.getBoundingClientRect();
    return clamp(-rect.top, 0, section.offsetHeight - window.innerHeight);
  }

  function setVar(name, value) {
    root.style.setProperty(name, value);
  }

  function update() {
    rafPending = false;

    targetScroll = getScrollDistance();
    if (!initialized || reduceMotion.matches || window.lenis) {
      smoothScroll = targetScroll;
      initialized = true;
    } else {
      smoothScroll = lerp(smoothScroll, targetScroll, 0.14);
    }
    if (Math.abs(smoothScroll - targetScroll) < 0.08) smoothScroll = targetScroll;

    mouseX = lerp(mouseX, targetMouseX, 0.12);
    mouseY = lerp(mouseY, targetMouseY, 0.12);

    const x = reduceMotion.matches ? 0 : mouseX;
    const y = reduceMotion.matches ? 0 : mouseY;
    const intro = 1 - smoothstep(170, 740, smoothScroll);
    const feed = segmentInOut(smoothScroll, 400, 900, 1390, 1910).active;
    const bazaar = segmentInOut(smoothScroll, 1510, 2040, 2590, 3100).active;
    const market = smoothstep(1320, 2050, smoothScroll);
    const cards = smoothstep(2680, 3490, smoothScroll);
    const motion = reduceMotion.matches ? 0 : 1;
    setVar("--scene-x", x * -25 + 'px');
    setVar("--scene-y", y * -14 + 'px');
    setVar("--zoom", 1.04 + motion * smoothScroll / 5300);
    setVar("--market", market);
    setVar("--market-zoom", 1.04 + motion * (1 - cards) * .13);
    setVar("--shade", .08 + .42 * (feed + bazaar) + .18 * cards);
    setVar("--title-opacity", intro);
    setVar("--title-y", (intro - 1) * 120 * motion + 'px');
    setVar("--intro-copy-opacity", intro);
    setVar("--intro-copy-y", (1 - intro) * 72 * motion + 'px');
    setVar("--panel2-opacity", feed);
    setVar("--panel3-opacity", bazaar);
    setVar("--panel2-y", 'calc(-50% + ' + clamp((1100 - smoothScroll) * .15, -92, 92) * motion + 'px)');
    setVar("--panel3-y", 'calc(-50% + ' + clamp((2340 - smoothScroll) * .15, -92, 92) * motion + 'px)');
    setVar("--sights-opacity", cards);
    setVar("--sights-enter-x", (1 - cards) * motion * 36 + "vw");
    setVar("--sights-visibility", cards > 0 ? "visible" : "hidden");
    setVar("--sights-controls-opacity", cards);
    for (const [element, visible] of [[sightsControls, cards], [track, cards], [businessPanel, bazaar], [feedPanel, feed], [cue, intro], [introCopy, intro]]) {
      if (element.inert !== (visible < .5)) element.inert = visible < .5;
    }
    sightsControls.classList.toggle("is-ready", cards > .5);

    const scrollDelta = Math.abs(smoothScroll - targetScroll);
    const mouseDeltaX = Math.abs(mouseX - targetMouseX);
    const mouseDeltaY = Math.abs(mouseY - targetMouseY);
    if (scrollDelta > 0.08 || mouseDeltaX > 0.001 || mouseDeltaY > 0.001) {
      requestTick();
    }
  }

  function requestTick() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(update);
  }

  function updateSightSlider() {
    if (!sightCards.length) return;
    const cardWidth = parseFloat(getComputedStyle(sightCards[0]).width);
    const gap = parseFloat(getComputedStyle(track).columnGap || "0");
    setVar("--sights-shift", `${(track.clientWidth - cardWidth) / 2 - (cardWidth + gap) * activeSight}px`);
    sightCards.forEach((card) => {
      const idx = Number(card.dataset.sightIndex);
      card.classList.toggle("is-active", idx === activeSight);
      card.tabIndex = idx === activeSight ? 0 : -1;
      card.setAttribute("aria-hidden", String(idx !== activeSight));
    });
  }

  function normalizeSightSlider() {
    const focused = track.contains(document.activeElement);
    if (activeSight >= originalSightCount * 2) {
      jumpSightSlider(activeSight - originalSightCount);
    } else if (activeSight < originalSightCount) {
      jumpSightSlider(activeSight + originalSightCount);
    }
    if (focused) sightCards[activeSight].focus({ preventScroll: true });
  }

  function jumpSightSlider(index) {
    track.classList.add("is-jumping");
    activeSight = index;
    updateSightSlider();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        track.classList.remove("is-jumping");
      });
    });
  }

  function selectSightCard(card) {
    const idx = Number(card.dataset.sightIndex);
    if (idx === activeSight) {
      location.href = ['feed.html#create', 'businesses.html', 'businesses.html', 'planner.html', 'businesses.html'][idx % originalSightCount];
      return;
    }
    if (Number.isFinite(idx)) {
      activeSight = idx;
      updateSightSlider();
    }
  }

  function moveSightSlider(direction) {
    if (reduceMotion.matches || activeSight + direction < 0 || activeSight + direction >= sightCards.length) {
      activeSight = originalSightCount + (activeSight + direction + originalSightCount) % originalSightCount;
    } else activeSight += direction;
    updateSightSlider();
  }

  function setupSightSlider() {
    track.replaceChildren();
    const allCards = [];
    for (let setIndex = 0; setIndex < 3; setIndex += 1) {
      originalCards.forEach((card, cardIndex) => {
        const clone = card.cloneNode(true);
        clone.dataset.sightIndex = String(setIndex * originalSightCount + cardIndex);
        clone.addEventListener("click", () => selectSightCard(clone));
        clone.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            selectSightCard(clone);
          }
        });
        track.appendChild(clone);
        allCards.push(clone);
      });
    }
    sightCards = allCards;
    activeSight = originalSightCount;
    track.addEventListener("transitionend", event => {
      if (event.target === track && event.propertyName === "transform") normalizeSightSlider();
    });
    track.addEventListener('keydown', event => {
      if (!['ArrowRight', 'ArrowLeft'].includes(event.key)) return;
      event.preventDefault();
      moveSightSlider(event.key === 'ArrowRight' ? 1 : -1);
      sightCards[activeSight].focus({preventScroll:true});
    });
    let touchX;
    track.addEventListener('touchstart', e => { touchX = e.touches[0].clientX; }, { passive:true });
    track.addEventListener('touchend', e => {
      const dx = e.changedTouches[0].clientX - touchX;
      if (Math.abs(dx) > 45) moveSightSlider(dx < 0 ? 1 : -1);
    });
    updateSightSlider();
  }

  if (window.lenis) {
    window.lenis.on("scroll", requestTick);
  }
  window.addEventListener("scroll", requestTick, { passive: true });
  window.addEventListener("resize", () => {
    updateSightSlider();
    requestTick();
  });
  window.addEventListener(
    "pointermove",
    (event) => {
      targetMouseX = event.clientX / window.innerWidth - 0.5;
      targetMouseY = event.clientY / window.innerHeight - 0.5;
      requestTick();
    },
    { passive: true }
  );

  if (prevBtn) prevBtn.addEventListener("click", () => moveSightSlider(-1));
  if (nextBtn) nextBtn.addEventListener("click", () => moveSightSlider(1));

  const introCopy = document.querySelector('.intro-copy');
  const cue = document.querySelector('.scroll-cue');
  const businessPanel = document.querySelector('.story-panel-bazaar');
  const feedPanel = document.querySelector('.story-panel-bridge');
  const menu = document.querySelector('.site-nav');
  const toggle = document.querySelector('.menu-toggle');
  function showMenu(open) {
    menu.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
  }
  toggle.onclick = () => showMenu(!menu.classList.contains('open'));
  document.addEventListener('click', e => { if (!toggle.contains(e.target)) showMenu(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') showMenu(false); });
  const language = document.querySelector('.language-switcher');
  const labels = document.querySelectorAll('.menu-toggle,.sight-kicker,.sight-card h3,.sight-card p,.intro-copy p,.scroll-cue span,.story-panel h2,.story-panel p,.facts dd');
  const english = Array.from(labels, el => el.innerHTML);
  const navTranslations = {'Feed':'फ़ीड','Sign Up':'साइन अप','Log In':'लॉग इन','Dashboard':'डैशबोर्ड','Business Portal':'व्यापार','Explore the feed':'फ़ीड देखें','Explore YATRIKA':'YATRIKA देखें','Plan a Trip':'यात्रा की योजना','Privacy':'गोपनीयता','Community guidelines':'सामुदायिक दिशानिर्देश','Help & appeals':'मदद और अपील','Open business tools':'व्यापार पोर्टल खोलें'};
  const navLabels = Array.from(document.querySelectorAll('.site-nav a,.note-button span:last-child,.hero-actions a,.site-footer nav a'), el => [el, el.textContent.trim()]);
  const hindi = ['मेन्यू',
    'बनाएँ','जगह साझा करें','अपनी यात्रा की तस्वीर और जगह की जानकारी साझा करें।',
    'ठहरें','होटल और होमस्टे','अपने ठहरने की जगह, अनुभव और संपर्क की जानकारी दें।',
    'सफ़र','यातायात','सवारी, किराया और संपर्क की जानकारी साझा करें।',
    'योजना','रास्ता','अपनी यात्रा का रास्ता और खर्च बताएं।',
    'खाना','स्थानीय व्यंजन','रेस्तरां, खाने और दाम की जानकारी साझा करें।',
    'हर यात्रा में कोई दोस्त पहले वहाँ जा चुका होता है। अपनी जगह, ठहरने और रास्ते की जानकारी बाँटें।',
    'नीचे जाएँ','अपनी यात्रा की शुरुआत फ़ीड से करें।',
    'तस्वीरें, होटल, सवारी, रास्ते और खाना सीधे यात्रियों से जानें।',
    'स्थानीय व्यवसायों के लिए भी।','यात्रियों की पोस्ट से रुझान जानें और अपने होटल, रेस्तरां या सवारी की सेवा जोड़ें।'];
  const accountLink = menu.querySelector('[data-account-link]');
  const storyLink = feedPanel.querySelector('.note-button');
  function renderAccountLinks() {
    const signedIn = Boolean(window.getAuthToken());
    const label = signedIn ? 'Feed' : 'Sign Up';
    const text = root.lang === 'hi' ? navTranslations[label] : label;
    accountLink.href = storyLink.href = signedIn ? 'feed.html' : 'auth.html?mode=signup';
    accountLink.textContent = text;
    storyLink.lastElementChild.textContent = text;
  }

  async function refreshAccountLinks() {
    renderAccountLinks();
    if (!window.getAuthToken()) return;
    try {
      // The shared API client clears rejected sessions, but keeps them on network errors.
      await fetch(window.yatrikaApi + '/auth/me', { method: 'HEAD', cache: 'no-store' });
      renderAccountLinks();
    } catch { /* Keep the saved session while offline. */ }
  }

  window.addEventListener('yatrika-session-change', refreshAccountLinks);
  window.addEventListener('pageshow', event => {
    if (event.persisted) refreshAccountLinks();
  });
  refreshAccountLinks();

  function setLanguage(hi) {
    root.lang = hi ? 'hi' : 'en';
    navLabels.forEach(([el, label]) => { el.textContent = hi ? navTranslations[label] || label : label; });
    renderAccountLinks();
    labels.forEach((el,i) => { el.innerHTML = hi ? hindi[i] : english[i]; });
    language.textContent = hi ? 'EN' : 'हिंदी';
    language.setAttribute('aria-label', hi ? 'Switch to English' : 'Switch to Hindi');
    setupCardLabels();
    updateSightSlider();
  }
  function setupCardLabels() {
    sightCards.forEach((card,i) => {
      const original = originalCards[i % originalSightCount];
      card.innerHTML = original.innerHTML;
      card.setAttribute('aria-label', original.querySelector('h3').textContent);
    });
  }
  language.onclick = () => {
    setLanguage(root.lang !== 'hi');
    try{localStorage.yatrikaLanguage=root.lang;}catch{}
  };
  setupSightSlider();
  try{if(localStorage.yatrikaLanguage==='hi')setLanguage(true);}catch{}
  update();
  // Browser restores scroll after the initial script on back/forward navigation.
  window.addEventListener('pageshow',()=>{initialized=false;updateSightSlider();requestTick();});
  document.fonts?.ready.then(()=>{updateSightSlider();requestTick();});
  reduceMotion.addEventListener('change',requestTick);
})();
