(()=>{
  const root=document.documentElement;
  const read=(key,fallback)=>{try{return localStorage.getItem(key)||fallback;}catch{return fallback;}};
  const save=(key,value)=>{try{localStorage.setItem(key,value);}catch{}};
  const theme='yatrikaTheme',locale='yatrikaLanguage';
  root.dataset.theme=read(theme,'dark')==='light'?'light':'dark';
  const hi={
    'Feed':'फ़ीड','Sign Up':'साइन अप','Log In':'लॉग इन','Log in':'लॉग इन','Back to Home':'होम पर जाएँ',
    'Dashboard':'डैशबोर्ड','Business Portal':'व्यापार','Business':'व्यापार','Businesses':'व्यापार','Directory':'सूची',
    'Plan a trip':'यात्रा बनाएँ','Alerts':'सूचनाएँ','Latest':'नया','Explore':'खोजें','Clips':'क्लिप','Saved':'सहेजे गए',
    'Plan your trip':'अपनी यात्रा बनाएँ','My Trips':'मेरी यात्राएँ','Collections':'संग्रह','Offline trips':'ऑफ़लाइन यात्राएँ',
    'Choose your trip length, interests and budget for a day-by-day route.':'हर दिन का कार्यक्रम बनाने के लिए अवधि, रुचियाँ और बजट चुनें।',
    'Starting city':'शुरुआती शहर','Main transport':'यात्रा का साधन','Train':'ट्रेन','Bus':'बस','Own car':'अपनी कार','Flight':'उड़ान',
    'Show map & insights':'नक्शा और जानकारी','One way':'एक तरफ़','Round trip':'आना-जाना','Compare fares':'किराये की तुलना करें',
    'Destination':'गंतव्य','Group budget in ₹ (optional)':'कुल बजट ₹ में (वैकल्पिक)','Travelers':'यात्री','Group Type':'समूह',
    'Travel Style':'यात्रा का प्रकार','Start date (optional)':'शुरू होने की तारीख (वैकल्पिक)','Specific Interests':'खास रुचियाँ',
    'Budget Tier':'बजट का स्तर','Trip Length (Days)':'यात्रा की अवधि (दिन)','Quick':'जल्दी चुनें','Generate Itinerary':'यात्रा बनाएँ',
    'Solo Traveler':'अकेले','Couple / Duo':'दो लोग','Friends Group':'दोस्तों के साथ','Family with Kids':'बच्चों के साथ परिवार',
    'Budget / Backpacker (Hostels, Street Food)':'कम खर्च (हॉस्टल और स्ट्रीट फूड)','Mid-Range (Boutique Hotels & Cafes)':'मध्यम (होटल और कैफ़े)',
    'Luxury (5-Star Stays, Fine Dining)':'लक्ज़री (पाँच सितारा होटल)','Heritage & Architecture':'विरासत और वास्तुकला','Slow & Relaxed Vibes':'आराम से घूमना',
    'Foodie & Night Markets':'खानपान और रात्रि बाज़ार','Balanced · Highlights + Hidden Spots':'मशहूर और अनदेखी जगहें','Adventure & Nature':'रोमांच और प्रकृति',
    'Save trip':'यात्रा सहेजें','Share itinerary':'यात्रा साझा करें','Regenerate this day':'इस दिन की नई योजना','All scheduled stops':'सभी पड़ाव',
    'Tourism & Safety Dashboard':'पर्यटन और सुरक्षा','Destination research':'गंतव्य की जानकारी','All destinations':'सभी स्थान',
    'Search a city or place':'शहर या जगह खोजें','Post period':'पोस्ट की अवधि','All time':'अब तक','24 hours':'24 घंटे','7 days':'7 दिन','30 days':'30 दिन',
    'Analyze':'जानकारी देखें','Retry':'फिर कोशिश करें','Explore the city':'शहर में घूमें','Recenter':'केंद्र पर जाएँ','Near me':'मेरे आसपास','Crowd heat':'भीड़ का नक्शा',
    'Refresh':'फिर देखें','Find a place on this map':'नक्शे पर जगह खोजें','How crowd estimates work':'भीड़ का अनुमान कैसे लगता है',
    'Sights':'दर्शनीय स्थल','Food':'खाना','Stays':'ठहरना','Quiet':'कम','Moderate':'मध्यम','Busy':'ज़्यादा',
    'Crowd outlook':'भीड़ का अनुमान','When to visit':'कब जाएँ','Local weather':'स्थानीय मौसम','Travel news · Last 7 days':'पिछले 7 दिन की खबरें',
    'Traveler posts':'यात्रियों की पोस्ट','Show more posts':'और पोस्ट देखें','Posts by place':'जगह के अनुसार पोस्ट','Community advisories':'सामुदायिक सूचनाएँ',
    'Safety':'सुरक्षा','Traffic':'ट्रैफ़िक','Weather':'मौसम','Construction':'निर्माण','Business & Services Portal':'व्यापार और सेवाएँ',
    'Local directory':'स्थानीय सूची','Find a local business':'स्थानीय व्यवसाय खोजें','List your business':'अपना व्यवसाय जोड़ें',
    'Sign in to list your business':'व्यवसाय जोड़ने के लिए लॉग इन करें','Sign in to list':'लॉग इन करें','Filter Listings':'फ़िल्टर करें',
    'All Locations':'सभी जगहें','All locations':'सभी जगहें','All':'सभी','Cafés':'कैफ़े','Restaurants':'रेस्तरां','Travel & stays':'ठहरना','Tours':'टूर',
    'Tour packages':'टूर पैकेज','Transport':'यातायात','Shops':'दुकानें','Newest':'सबसे नए','Price ↑':'दाम ↑','Price ↓':'दाम ↓','Name':'नाम',
    'Business Name':'व्यवसाय का नाम','Category':'श्रेणी','City / Location':'शहर या जगह','Opening hours':'खुलने का समय','Availability':'उपलब्धता',
    'Latitude':'अक्षांश','Longitude':'देशांतर','Publish Listing':'प्रकाशित करें','Cancel':'रद्द करें','Close':'बंद करें',
    'Email address':'ईमेल पता','Full Name':'पूरा नाम','Username':'यूज़रनेम','Password':'पासवर्ड','Confirm Password':'पासवर्ड फिर लिखें',
    'Create Account':'खाता बनाएँ','Forgot password?':'पासवर्ड भूल गए?','Send code':'कोड भेजें','Enter password':'पासवर्ड लिखें',
    'Sign in to like, comment and share spots':'लाइक, कमेंट और साझा करने के लिए लॉग इन करें','Add an update':'अपडेट जोड़ें',
    'Safety Mode':'सुरक्षा मोड','Emergency contacts':'आपातकालीन संपर्क','Save contacts':'संपर्क सहेजें','Privacy & help':'गोपनीयता और मदद',
    'Back to feed ↗':'फ़ीड पर लौटें ↗','Your data':'आपका डेटा','Guidelines':'दिशानिर्देश','Account controls':'खाता सेटिंग','Support':'मदद',
    'On this device':'इस डिवाइस पर','Open Nomad ↗':'Nomad खोलें ↗'
  };
  document.addEventListener('DOMContentLoaded',()=>{
    const home=document.querySelector('.nav-tools');
    const host=home||document.querySelector('.feed-head,body>.glass-nav>div:first-child,.auth-cards-column,body>header');
    if(!host)return;
    const language=document.querySelector('.language-switcher');
    const trigger=document.createElement('button');
    trigger.type='button';
    trigger.className='display-settings';
    trigger.setAttribute('aria-haspopup','dialog');
    trigger.innerHTML='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="8.7"/><path fill="currentColor" d="M12 3.3a8.7 8.7 0 0 0 0 17.4z"/></svg>';
    if(home||host.matches('.auth-cards-column'))host.prepend(trigger);
    else host.append(trigger);
    const dialog=document.createElement('dialog');
    dialog.id='displayDialog';dialog.setAttribute('aria-labelledby','displayTitle');
    dialog.innerHTML='<div><strong id="displayTitle"></strong><button aria-label="Close" autofocus>×</button></div>'+
      '<div><button data-mode="dark"></button><button data-mode="light"></button></div>'+
      '<div><button data-lang="en" lang="en">English</button><button data-lang="hi" lang="hi">हिंदी</button></div>';
    document.body.append(dialog);
    const texts=[],fields=[];
    // Capture existing interface copy once. Never look through travelers’ posts or returned data.
    if(!home){
      for(const el of document.querySelectorAll('nav a,header a,nav span,nav button,main label,.auth-cards-column label,.auth-cards-column button,.back-link,.intro>*,h1,h2,.eyebrow,main button,main button>span,.guest-login-banner strong,.guest-login-banner a,option[value],summary,.map-key span,form label,main .section')){
        if(el.closest('#feedContainer,#businessesGrid,#dashResults article,#dashQuickTags,#placeEntries,#planRows'))continue;
        for(const part of el.childNodes){
          if(part.nodeType!==3)continue;
          const en=part.data,key=en.trim();
          if(Object.hasOwn(hi,key))texts.push([part,en,en.replace(key,hi[key])]);
        }
      }
      for(const field of document.querySelectorAll('input[placeholder],textarea[placeholder]')){
        if(Object.hasOwn(hi,field.placeholder))fields.push([field,field.placeholder,hi[field.placeholder]]);
      }
    }
    function update(){
      const hindi=read(locale,'en')==='hi';
      if(language){if((root.lang==='hi')!==hindi)language.click();}
      else{
        root.lang=hindi?'hi':'en';
        for(const [node,en,value] of texts)if(node.data===en||node.data===value)node.data=hindi?value:en;
        for(const [node,en,value] of fields)node.placeholder=hindi?value:en;
      }
      trigger.title=hindi?'रंग और भाषा':'Appearance and language';
      trigger.setAttribute('aria-label',trigger.title);
      dialog.querySelector('strong').textContent=trigger.title;
      for(const btn of dialog.querySelectorAll('[data-mode]')){
        btn.textContent=btn.dataset.mode==='light'?(hindi?'हल्का':'Light'):(hindi?'गहरा':'Dark');
        btn.setAttribute('aria-pressed',String(btn.dataset.mode===root.dataset.theme));
      }
      for(const btn of dialog.querySelectorAll('[data-lang]'))btn.setAttribute('aria-pressed',String(btn.dataset.lang===root.lang));
    }
    trigger.onclick=()=>{update();dialog.showModal();};
    dialog.onclick=e=>{
      if(e.target.dataset.mode){root.dataset.theme=e.target.dataset.mode;save(theme,root.dataset.theme);}
      else if(e.target.dataset.lang)save(locale,e.target.dataset.lang);
      else if(e.target.tagName==='BUTTON'||e.target===dialog)dialog.close();
      update();
    };
    update();
  });
})();
