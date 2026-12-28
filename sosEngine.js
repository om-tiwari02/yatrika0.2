/**
 * SOS & Emergency Safety Suite Engine
 * Features:
 * - Safety Mode ON / OFF Toggle
 * - Web Speech API Voice Panic Keyword Listening ("help", "save me", "emergency", "sos", "danger")
 * - Accelerometer / DeviceMotion Violent Shake Detection
 * - Multi-Signal AI Danger Confidence Scoring
 * - 10-Second Auto Emergency Countdown ("Are You Safe?")
 * - Live GPS Location & MediaRecorder 3-Second Audio/Video Recording
 * - Platform alert logging
 */

var API_BASE = window.yatrikaApi;

class SOSEngine {
  constructor() {
    this.safetyMode = sessionStorage.getItem('safetyModeActive') === 'true' &&
      localStorage.getItem('safetyModeActive') === 'true' && !location.pathname.endsWith('auth.html');
    this.dangerScore = 0;
    this.recognition = null;
    this.isListening = false;
    this.triggerText='';
    this.speechDraft='';
    this.countdownTimer = null;
    this.countdownSeconds = 10;
    this.mediaRecorder = null;
    this.mediaStream = null;
    this.recordedChunks = [];
    this.currentLocation = null;
    this.lastShakeTime = 0;
    this.emergencyActive = false;
    this.workflowId = 0;
    this.sensorId=0;
    this.weights={voice:45,shake:35,repeat:15,threshold:70,...window.safetyWeights};
    window.addEventListener('storage',e=>{
      if(e.key==='safetyModeActive'&&e.newValue==='false'&&this.safetyMode){
        sessionStorage.removeItem('safetyModeActive');
        this.safetyMode=false;this.deactivateSafetySensors();this.deactivateEmergencyWorkflow();
        document.getElementById('safetyModeCapsule')?.setAttribute('aria-pressed','false');
        const status=document.getElementById('safetyModeStatusText');if(status)status.textContent='Safety Mode off';
      }
    });
    window.addEventListener('pagehide', () => {
      this.deactivateEmergencyWorkflow();
      this.emergencyActive = false;
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
      this.stopRecording();
      this.deactivateSafetySensors();
    });
    window.addEventListener('pageshow', e => {
      if (!e.persisted) return;
      document.getElementById('sosCountdownOverlay').classList.add('hidden');
      document.getElementById('sosWorkflowDrawer').classList.add('hidden');
      this.safetyMode=sessionStorage.getItem('safetyModeActive')==='true'&&localStorage.getItem('safetyModeActive')==='true'&&!location.pathname.endsWith('auth.html');
      document.getElementById('safetyModeCapsule')?.setAttribute('aria-pressed',String(this.safetyMode));
      this.voiceStatus('');
      if (this.safetyMode) this.activateSafetySensors();
    });

    this.initUI();
    this.voiceStatus('');
    document.getElementById('safetyModeCapsule')?.setAttribute('aria-pressed',String(this.safetyMode));
    if (this.safetyMode && !location.pathname.endsWith('auth.html')) {
      this.activateSafetySensors();
    }
  }

  initUI() {
    // 1. Inject Floating Safety Mode Widget & SOS Trigger Button
    const isFeedOrAuth = window.location.pathname.endsWith('feed.html') || window.location.pathname.endsWith('auth.html') || document.getElementById('quickSosBtn');
    if (!isFeedOrAuth && !document.getElementById('sosWidgetContainer')) {
      const widget = document.createElement('div');
      widget.id = 'sosWidgetContainer';
      widget.className = 'fixed bottom-6 right-6 z-[9999] flex flex-col items-end gap-3 font-sans';
      widget.innerHTML = `
        <button type="button" id="safetyModeCapsule" class="glass-modal px-3.5 py-1.5 rounded-full text-xs font-bold border flex items-center gap-2 cursor-pointer shadow-xl transition-all hover:scale-105 ${this.safetyMode ? 'border-emerald-500/50 text-emerald-300 bg-emerald-950/80' : 'border-white/20 text-white/70 bg-black/80'}">
          <span class="w-2.5 h-2.5 rounded-full ${this.safetyMode ? 'bg-emerald-400 animate-pulse' : 'bg-gray-400'} inline-block"></span>
          <span id="safetyModeStatusText">${this.safetyMode ? 'SAFETY MODE ACTIVE' : 'SAFETY MODE OFF'}</span>
          <span class="text-[10px] opacity-60 ml-1 font-normal">(Click to Toggle)</span>
        </button>

        <button id="globalSOSButton" aria-label="Trigger SOS Emergency" class="relative w-16 h-16 rounded-full bg-red-600 hover:bg-red-500 text-white font-black text-base border-4 border-white/30 shadow-[0_10px_25px_rgba(239,68,68,0.6)] hover:scale-110 active:scale-95 transition-all flex items-center justify-center">
          <span class="absolute inset-0 rounded-full border-2 border-red-400 animate-ping opacity-40"></span>
          <span>SOS</span>
        </button>
      `;
      document.body.appendChild(widget);

      document.getElementById('safetyModeCapsule').onclick = () => this.toggleSafetyMode();
      document.getElementById('globalSOSButton').onclick = () => this.triggerManualSOS();
    }

    // 2. Inject 10-Second Countdown Overlay Modal
    if (!document.getElementById('sosCountdownOverlay')) {
      const overlay = document.createElement('div');
      overlay.id = 'sosCountdownOverlay';
      overlay.setAttribute('role','alertdialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','Are you safe?');
      overlay.className = 'hidden fixed inset-0 z-[10000] flex items-center justify-center bg-red-950/90 backdrop-blur-md p-4 text-[white] animate-fade-in';
      overlay.innerHTML = `
        <div class="glass-modal max-w-md w-full p-8 rounded-3xl text-center border-2 border-red-500 shadow-2xl space-y-6">
          <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-red-500/20 text-red-300 border border-red-500/40 animate-pulse">
            <span>DANGER SIGNAL DETECTED</span>
          </div>

          <h2 class="font-ogg text-4xl text-red-400 font-bold">Are You Safe?</h2>
          <p class="text-xs text-[white]/80 leading-relaxed" id="sosSignalReason">
            Voice panic keyword or phone shaking motion detected. An alert will be logged on the platform.
          </p>

          <!-- Large 10-Second Countdown Counter -->
          <div class="relative w-32 h-32 mx-auto flex items-center justify-center">
            <div class="absolute inset-0 rounded-full border-8 border-red-500/30"></div>
            <div id="sosCountdownRing" class="absolute inset-0 rounded-full border-8 border-red-500 border-t-transparent animate-spin"></div>
            <span id="sosCountdownNum" aria-live="assertive" class="text-5xl font-black text-white">10</span>
          </div>

          <div class="space-y-3 pt-2">
            <button id="cancelSOSBtn" class="w-full bg-emerald-500 hover:bg-emerald-400 text-black font-black py-4 rounded-2xl text-lg shadow-xl transition-all transform hover:scale-105">
              I'M SAFE — CANCEL
            </button>
            <p class="text-[10px] text-[white]/50">AI-assisted alerts are not guaranteed. Call 112 in India. No emergency service is contacted.</p>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);

      document.getElementById('cancelSOSBtn').onclick = () => this.cancelEmergency();
    }

    // 3. Inject Emergency Active Workflow & Media Recording Drawer
    if (!document.getElementById('sosWorkflowDrawer')) {
      const drawer = document.createElement('div');
      drawer.id = 'sosWorkflowDrawer';
      drawer.className = 'hidden fixed inset-0 z-[10001] flex items-center justify-center bg-black/90 backdrop-blur-md p-4 text-[white]';
      drawer.innerHTML = `
        <div class="glass-modal max-w-lg w-full p-6 md:p-8 rounded-3xl border-2 border-red-600 shadow-2xl space-y-5 relative max-h-[90vh] overflow-y-auto custom-scrollbar">
          <div class="flex justify-between items-center border-b border-red-500/30 pb-3">
            <div class="flex items-center gap-2">
              <span class="w-3 h-3 rounded-full bg-red-500 animate-ping inline-block"></span>
              <h3 class="font-ogg text-2xl text-red-400 font-bold">EMERGENCY ACTIVE</h3>
            </div>
            <span class="text-xs bg-red-500/20 text-red-300 border border-red-500/40 px-2.5 py-0.5 rounded-full font-bold">Alert Recording</span>
          </div>

          <p>AI-assisted · No guaranteed response. Call 112 for emergencies.</p>
          <p id="sosTranscript"></p>
          <p id="sosDelivery" role="status"></p>
          <div id="sosShares"></div>
          <p id="sosSmsStatus" role="status"></p>
          <!-- GPS Location Box -->
          <div class="bg-black/60 p-4 rounded-2xl border border-white/10 space-y-1.5 text-xs">
            <div class="text-[#7fb4d4] font-bold flex items-center gap-1.5">
              <span>GPS location</span>
            </div>
            <div class="text-[white]/90 font-mono text-xs" id="sosGpsText">Acquiring GPS location...</div>
            <a href="#" id="sosGpsLink" target="_blank" class="text-blue-400 hover:underline block text-[11px] font-medium hidden">Open in Google Maps →</a>
          </div>

          <!-- 3-Second Audio/Video Recording Box -->
          <div class="bg-black/60 p-4 rounded-2xl border border-red-500/30 space-y-3 text-xs">
            <div class="flex justify-between items-center">
              <strong class="text-red-400 flex items-center gap-1.5">
                <span>Emergency 3-Sec Media Clip</span>
              </strong>
              <span id="recordingStatusBadge" class="text-[10px] bg-red-500/20 text-red-300 px-2 py-0.5 rounded-full font-bold animate-pulse">Recording...</span>
            </div>
            
            <div class="relative w-full h-44 bg-black rounded-xl overflow-hidden flex items-center justify-center border border-white/10">
              <video id="sosPreviewVideo" autoplay muted playsinline class="w-full h-full object-cover"></video>
              <div id="sosMediaFallbackText" class="text-xs text-[white]/50 text-center p-4">Camera stream initializing...</div>
            </div>

            <div class="flex gap-2 justify-end">
              <button id="stopRecBtn" class="px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold">Stop Recording</button>
              <button id="saveRecBtn" class="px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs">Save Clip</button>
            </div>
          </div>

          <!-- Nearby Devices Broadcast Status -->
          <div class="p-4 rounded-2xl bg-blue-500/10 border border-blue-500/30 text-xs space-y-1.5">
            <strong class="text-blue-300 block">Platform Alert Log:</strong>
            <p class="text-[white]/80 leading-relaxed" id="sosBroadcastStatus">
              This platform records the SOS alert and reported location only.
            </p>
          </div>

          <div class="pt-2 flex justify-between items-center border-t border-white/10">
            <button id="deactivateSOSBtn" class="w-full bg-red-600 hover:bg-red-500 text-white font-bold py-3.5 rounded-2xl text-sm transition-all shadow-lg">
              Deactivate SOS & Return
            </button>
          </div>
        </div>
      `;
      document.body.appendChild(drawer);

      document.getElementById('deactivateSOSBtn').onclick = () => this.deactivateEmergencyWorkflow();
      document.getElementById('stopRecBtn').onclick = () => this.stopRecording();
      document.getElementById('saveRecBtn').onclick = () => this.saveRecording();
    }
  }

  toggleSafetyMode() {
    this.safetyMode = !this.safetyMode;
    sessionStorage.setItem('safetyModeActive',this.safetyMode);
    localStorage.setItem('safetyModeActive', this.safetyMode);

    const capsule = document.getElementById('safetyModeCapsule');
    const text = document.getElementById('safetyModeStatusText');
    capsule.setAttribute('aria-pressed',String(this.safetyMode));

    if (this.safetyMode) {
      capsule.className = 'glass-modal px-3.5 py-1.5 rounded-full text-xs font-bold border flex items-center gap-2 cursor-pointer shadow-xl transition-all hover:scale-105 border-emerald-500/50 text-emerald-300 bg-emerald-950/80';
      text.textContent = 'SAFETY MODE ACTIVE';
      this.activateSafetySensors();

    } else {
      capsule.className = 'glass-modal px-3.5 py-1.5 rounded-full text-xs font-bold border flex items-center gap-2 cursor-pointer shadow-xl transition-all hover:scale-105 border-white/20 text-[white]/60 bg-black/80';
      text.textContent = 'SAFETY MODE OFF';
      this.deactivateSafetySensors();
      this.deactivateEmergencyWorkflow();

    }
  }

  activateSafetySensors() {
    this.sensorId++;
    this.voiceStatus('Starting microphone…');
    this.monitorSound(this.sensorId);
    if(document.getElementById('voiceConsent')?.checked)this.cloudListen(this.sensorId);
    else this.initVoiceListening();
    if(typeof window.DeviceMotionEvent?.requestPermission==='function'){
      const id=this.sensorId;
      window.DeviceMotionEvent.requestPermission().then(result=>{
        if(result==='granted'&&id===this.sensorId)this.initShakeDetection();
      }).catch(()=>{});
    }else this.initShakeDetection();
    this.updateArea();
  }

  async cloudListen(id){
    let stream;
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(id!==this.sensorId)return;
      this.voiceStream=stream;
      this.voiceStatus('Listening with Groq transcription');
      while(id===this.sensorId&&this.safetyMode){
        const rec=this.voiceRecorder=new MediaRecorder(stream);
        const blob=await new Promise((resolve,reject)=>{
          rec.ondataavailable=e=>resolve(e.data);rec.onerror=reject;
          rec.start();this.clipTimer=setTimeout(()=>{if(rec.state==='recording')rec.stop();},3000);
        });
        if(id!==this.sensorId)return;
        const audio=await readFileAsDataUrl(blob);
        if(id!==this.sensorId)return;
        const ctrl=this.voiceRequest=new AbortController();
        const timeout=setTimeout(()=>ctrl.abort(),9000);
        try{
          const res=await api('/voice',{method:'POST',body:JSON.stringify({audio}),signal:ctrl.signal});
          if(id===this.sensorId)this.hear(res.text);
        }finally{clearTimeout(timeout);}
      }
    }catch{
      if(id===this.sensorId&&this.safetyMode){
        this.voiceStatus('Groq unavailable. Starting browser speech…');
        this.initVoiceListening();
      }
    }finally{stream?.getTracks().forEach(t=>t.stop());}
  }

  updateArea(){
    if(typeof inbox==='undefined')return;
    if(this.areaWatch!=null)navigator.geolocation?.clearWatch(this.areaWatch);
    this.areaWatch=null;clearInterval(this.areaTimer);this.areaId=(this.areaId||0)+1;
    const id=this.areaId;
    inbox.emit({type:'area'});
    if(!this.safetyMode||!document.getElementById('nearbyConsent')?.checked||!navigator.geolocation)return;
    this.areaWatch=navigator.geolocation.watchPosition(pos=>{
      if(id!==this.areaId||!this.safetyMode)return;
      const area={type:'area',lat:Math.round(pos.coords.latitude*100)/100,lon:Math.round(pos.coords.longitude*100)/100};
      const renew=()=>{if(Date.now()-pos.timestamp<90000)inbox.emit(area);};
      renew();clearInterval(this.areaTimer);this.areaTimer=setInterval(renew,30000);
    },()=>{inbox.emit({type:'area'});clearInterval(this.areaTimer);},{maximumAge:30000,timeout:15000});
  }

  deactivateSafetySensors() {
    this.sensorId++;this.areaId=(this.areaId||0)+1;
    clearTimeout(this.clipTimer);this.voiceRequest?.abort();
    this.releaseSound();
    this.voiceStatus('');
    this.speechDraft='';
    if(this.voiceRecorder?.state==='recording')this.voiceRecorder.stop();
    this.voiceRecorder=null;
    this.voiceStream?.getTracks().forEach(t=>t.stop());this.voiceStream=null;
    clearInterval(this.areaTimer);
    if(this.areaWatch!=null)navigator.geolocation?.clearWatch(this.areaWatch);
    this.areaWatch=null;if(typeof inbox!=='undefined')inbox.emit({type:'area'});
    this.lastShakeTime=0;
    clearTimeout(this.restartTimer);
    clearTimeout(this.scoreTimer);
    if (this.recognition) {
      try { this.recognition.onend=this.recognition.onresult=this.recognition.onerror=null;
        if(this.recognition.abort)this.recognition.abort();else this.recognition.stop(); } catch (e) {}
      this.recognition = null;
    }
    this.isListening = false;
    window.removeEventListener('devicemotion', this.handleShakeEvent);
    this.dangerScore = 0;
  }

  voiceStatus(value){
    const toggle=document.getElementById('feedSafetySwitch');
    if(toggle){
      toggle.setAttribute('aria-checked',String(this.safetyMode));
      document.getElementById('feedSafetyValue').textContent=this.safetyMode?'On':'Off';
      document.getElementById('feedSafetyOptions').hidden=!this.safetyMode;
      document.getElementById('feedListening').textContent=this.safetyMode?
        (value||'Starting microphone…'):'Turn on to listen for “help” or “bachao”.';
    }
    const status=document.getElementById('voiceState');
    if(status)status.textContent=value;
    const label=document.getElementById('safetyModeStatusText');
    if(label)label.textContent=this.safetyMode?'Safety Mode on':'Safety Mode off';
  }

  hear(value,final=true){
    if(!this.safetyMode||this.emergencyActive)return;
    const text=String(value||'').trim().replace(/\s+/g,' ').slice(0,240);
    if(!text)return;
    if(this.countdownTimer){
      if(final){
        if(!this.triggerText.endsWith(text))this.triggerText=(this.triggerText+' '+text).trim().slice(0,240);
        this.speechDraft='';
      }else this.speechDraft=text;
      return;
    }
    if(!final)return;
    const distress=/\b(?:help|s[. ]?o[. ]?s|save me|emergency|danger|police|rescue me|bach+a+o+|bachaav|madad|madat|bachaiye|bachana|a{3,}h*|a+h{3,})\b|बचाओ|बचाइए|बचाना|मदद|पुलिस|खतरा|आ{3,}/iu;
    if(!distress.test(text))return;
    this.triggerText=text;
    this.addDangerConfidence(this.weights.threshold,'Distress words heard. Cancel if you are safe.');
  }

  // Sustained, loud voice-band sound is a heuristic. A single spike does not count.
  async monitorSound(id){
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio||!navigator.mediaDevices?.getUserMedia)return;
    try{
      const context=this.soundContext=new Audio();
      if(context.state==='suspended')await context.resume();
      if(id!==this.sensorId)return;
      const stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(id!==this.sensorId){stream.getTracks().forEach(t=>t.stop());return;}
      this.soundStream=stream;
      const analyser=context.createAnalyser();
      analyser.fftSize=2048;
      context.createMediaStreamSource(stream).connect(analyser);
      const samples=new Float32Array(analyser.fftSize);
      const frequencies=new Float32Array(analyser.frequencyBinCount);
      const hz=context.sampleRate/analyser.fftSize;
      let loud=0;
      this.soundTimer=setInterval(()=>{
        if(id!==this.sensorId||!this.safetyMode||this.countdownTimer||this.emergencyActive){loud=0;return;}
        analyser.getFloatTimeDomainData(samples);
        let energy=0;
        for(const v of samples)energy+=v*v;
        if(energy/samples.length<0.01){loud=0;return;}
        analyser.getFloatFrequencyData(frequencies);
        let peak=0;
        for(let i=1;i<frequencies.length;i++)if(frequencies[i]>frequencies[peak])peak=i;
        const voiced=peak*hz>=220&&peak*hz<=1600;
        loud=voiced?loud+1:0;
        if(loud>=16){
          loud=0;
          this.addDangerConfidence(this.weights.threshold,'Sustained loud sound detected. Cancel if you are safe.');
        }
      },100);
    }catch{
      if(id===this.sensorId){
        this.releaseSound();
        const el=document.getElementById('voiceState');
        if(el)el.textContent+=' Loud sound detection unavailable.';
      }
    }
  }

  releaseSound(){
    clearInterval(this.soundTimer);
    this.soundStream?.getTracks().forEach(t=>t.stop());
    this.soundStream=null;
    this.soundContext?.close().catch(()=>{});
    this.soundContext=null;
  }

  initVoiceListening() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      this.voiceStatus('Speech recognition unavailable. Use manual SOS.');
      return;
    }

    try {
      this.recognition = new SpeechRecognition();
      this.recognition.continuous = true;
      this.recognition.interimResults = true;
      this.recognition.lang = navigator.language.startsWith('hi')?'hi-IN':'en-IN';

      const listener=this.recognition;
      listener.onstart=()=>{if(this.recognition===listener)this.voiceStatus('Listening for distress words');};
      listener.onresult=event=>{
        if(!this.safetyMode||listener!==this.recognition)return;
        for(let i=event.resultIndex;i<event.results.length;i++){
          const result=event.results[i];
          this.hear(result[0].transcript,result.isFinal!==false);
        }
      };
      listener.onerror = e => {
        this.isListening = false;
        if (['not-allowed','service-not-allowed','audio-capture','network'].includes(e.error)) {
          listener.onend = null;
          this.voiceStatus('Voice unavailable. Check microphone access and connection, or open SOS contacts for speech options.');
        }
      };
      listener.onend = () => {
        if (this.safetyMode && listener === this.recognition) {
          this.voiceStatus('Restarting speech recognition…');
          clearTimeout(this.restartTimer);
          this.restartTimer = setTimeout(() => this.restartVoiceListening(), 1800);
        }
      };

      this.recognition.start();
      this.isListening = true;
    } catch (e) {
      this.voiceStatus('Could not start speech recognition. Use manual SOS.');
    }
  }

  restartVoiceListening() {
    if (this.safetyMode && this.recognition) {
      try { this.recognition.start(); } catch { this.voiceStatus('Voice stopped. Toggle Safety Mode to retry.'); }
    }
  }

  // 2. Accelerometer Shake Event Listener
  initShakeDetection() {
    this.handleShakeEvent = (e) => {
      if (!this.safetyMode) return;
      const acc = e.accelerationIncludingGravity || e.acceleration;
      if (!acc) return;

      const delta = Math.sqrt(acc.x * acc.x + acc.y * acc.y + acc.z * acc.z);
      const now = Date.now();

      // Violent shake threshold (> 26 m/s2) with 1.5s cooldown
      if (delta > 26 && (now - this.lastShakeTime > 1500)) {
        const repeat=now-this.lastShakeTime<10000;
        this.lastShakeTime = now;
        this.addDangerConfidence(repeat?this.weights.repeat:this.weights.shake, 'Sudden Violent Device Shaking Detected');
      }
    };

    window.addEventListener('devicemotion', this.handleShakeEvent);
  }

  addDangerConfidence(amount, reason) {
    if (this.emergencyActive || this.countdownTimer) return;
    clearTimeout(this.scoreTimer);
    this.dangerScore = Math.min(100, this.dangerScore + amount);
    if (this.dangerScore < this.weights.threshold) this.scoreTimer = setTimeout(() => { this.dangerScore = 0; }, 10000);

    if (this.dangerScore >= this.weights.threshold) {
      clearTimeout(this.scoreTimer);this.triggerCountdown(reason);
    }
  }

  triggerManualSOS() {
    this.addDangerConfidence(100, 'Manual Emergency SOS Button Triggered');
  }

  // 3. 10-Second Auto Emergency Countdown
  triggerCountdown(reason) {
    if (this.countdownTimer || this.emergencyActive) return;

    const overlay = document.getElementById('sosCountdownOverlay');
    const reasonText = document.getElementById('sosSignalReason');
    const countNum = document.getElementById('sosCountdownNum');

    reasonText.textContent = reason || 'Possible danger signal detected. An alert will be logged on the platform.';
    this.countdownSeconds = 10;
    countNum.textContent = this.countdownSeconds;
    document.getElementById('sosConfirmModal')?.classList.add('hidden');
    document.getElementById('sosConfirmModal')?.classList.remove('flex');
    overlay.classList.remove('hidden');document.getElementById('cancelSOSBtn').focus();

    this.countdownTimer = setInterval(() => {
      this.countdownSeconds--;
      countNum.textContent = this.countdownSeconds;

      if (this.countdownSeconds <= 0) {
        clearInterval(this.countdownTimer);
        this.countdownTimer = null;
        overlay.classList.add('hidden');
        this.startEmergencyWorkflow();
      }
    }, 1000);
  }

  cancelEmergency() {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    this.dangerScore = 0; this.lastShakeTime=0;
    this.emergencyActive = false;
    document.getElementById('sosCountdownOverlay').classList.add('hidden');
    this.triggerText='';this.speechDraft='';
  }

  // 4. Emergency Workflow (GPS + MediaRecorder 3-sec clip + Nearby Broadcast)
  async startEmergencyWorkflow() {
    if (this.emergencyActive) return;
    this.emergencyActive = true;
    this.alertId=crypto.randomUUID?.()||String(Date.now());
    this.workflowId++;
    this.currentLocation = null;
    this.alertContacts=this.savedContacts();
    this.transcript=(this.triggerText+' '+this.speechDraft).trim().slice(0,240);
    this.triggerText='';this.speechDraft='';
    document.getElementById('sosTranscript').textContent=this.transcript?'Heard “'+this.transcript+'”':'No speech transcribed.';
    document.getElementById('sosDelivery').textContent='';
    document.getElementById('sosSmsStatus').textContent='';
    this.recordedChunks = [];
    document.getElementById('sosGpsLink').classList.add('hidden');
    document.getElementById('sosGpsText').textContent = 'Looking for your location…';
    document.getElementById('sosBroadcastStatus').textContent = 'Waiting to log the alert. Emergency services are not contacted.';
    document.getElementById('recordingStatusBadge').textContent = 'Awaiting permission';
    const drawer = document.getElementById('sosWorkflowDrawer');
    drawer.classList.remove('hidden');

    // Acquire GPS
    document.getElementById('sosShares').replaceChildren();
    const shareLocation=document.getElementById('sosShareLocation')?.checked ??
      (localStorage.getItem(this.contactKey()+'-location')==='yes');
    if(!shareLocation){
      document.getElementById('sosGpsText').textContent='Location sharing off';this.sendSOSAlertToBackend();
    }else this.acquireLocation();

    // Start 3-Second Audio/Video Recording
    this.startRecording();
  }

  acquireLocation() {
    const gpsText = document.getElementById('sosGpsText');
    const gpsLink = document.getElementById('sosGpsLink');

    const id = this.workflowId;
    if (window.isSecureContext && navigator.geolocation) {
      this.locationDeadline=setTimeout(()=>{
        if(this.workflowId!==id||this.gpsWatch==null)return;
        navigator.geolocation.clearWatch(this.gpsWatch);this.gpsWatch=null;
        gpsText.textContent='Location timed out. Use a manual message to add directions.';
        this.sendSOSAlertToBackend();
      },11000);
      try {
      this.gpsWatch=navigator.geolocation.watchPosition(
        (pos) => {
          if (id !== this.workflowId) return;
          if(this.gpsWatch==null)return;
          navigator.geolocation.clearWatch(this.gpsWatch);this.gpsWatch=null;
          const lat = pos.coords.latitude.toFixed(5);
          const lng = pos.coords.longitude.toFixed(5);
          this.currentLocation = { lat, lng };
          gpsText.textContent = `Lat: ${lat}, Lng: ${lng} (Accuracy: ${Math.round(pos.coords.accuracy)}m)`;
          gpsLink.href = `https://www.google.com/maps?q=${lat},${lng}`;
          gpsLink.classList.remove('hidden');
          // Send SOS alert to backend
          this.sendSOSAlertToBackend();
        },
        (err) => {
          if (id !== this.workflowId) return;
          if(this.gpsWatch==null)return;
          navigator.geolocation.clearWatch(this.gpsWatch);this.gpsWatch=null;
          gpsText.textContent = 'GPS location permission denied or unavailable.';
          this.sendSOSAlertToBackend();
        },
        { enableHighAccuracy: true, timeout: 10000 }
      );
      } catch {
        gpsText.textContent='Location unavailable.';
        this.sendSOSAlertToBackend();
      }
    } else {
      gpsText.textContent = window.isSecureContext ? 'Location unavailable.' : 'GPS requires HTTPS.';
      this.sendSOSAlertToBackend();
    }
  }

  contactKey(){
    let user;
    try{user=JSON.parse(sessionStorage.currentUser||'{}');}catch{}
    return 'sos-contacts-'+(user?.id&&window.getAuthToken?.()?user.id:0);
  }

  savedContacts(){
    try{
      const raw=localStorage.getItem(this.contactKey())||'';
      let entries;
      if(raw.startsWith('['))entries=JSON.parse(raw);
      else entries=raw.split(',').map(number=>{
        const digits=number.replace(/\D/g,'');
        return {phone:'+'+(/^[6-9]\d{9}$/.test(digits)?'91':'')+digits};
      });
      return entries.filter(c=>/^\+[1-9]\d{7,14}$/.test(c?.phone)).slice(0,3);
    }catch{return [];}
  }

  canAutoSend(c){
    return (c.channel??'sms')==='sms'&&this.smsAvailable!==false&&!!c.proof&&c.expires>Date.now();
  }

  // Only WhatsApp can send the message. Never open a second chat on API retries.
  openWhatsApp(phone,encoded){
    const query='phone='+phone.slice(1)+'&text='+encoded;
    const mobile=navigator.userAgentData?.mobile || /Android|iPhone|iPod|iPad/i.test(navigator.userAgent) ||
      (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
    if(!mobile){
      // Keep recording and logging in the original tab while the draft is open.
      const tab=window.open('about:blank','_blank');
      if(tab){
        tab.opener=null;
        tab.location.replace('https://web.whatsapp.com/send?'+query);
        return 'web';
      }
    }
    this.launchWhatsAppApp('whatsapp://send?'+query);
    return 'app';
  }

  launchWhatsAppApp(url){
    window.location.assign(url);
  }

  prepareSharing(){
    const box=document.getElementById('sosShares');
    const status=document.getElementById('sosDelivery');
    box.replaceChildren();
    const [primary,...others]=this.alertContacts;
    if(!primary){
      status.textContent='No emergency contact saved. No draft opened.';
      return;
    }
    const coords=this.currentLocation;
    const message=['Yatrika SOS. I need help. Please contact me.',
      coords?'My location: https://www.google.com/maps?q='+coords.lat+','+coords.lng:'Location unavailable.',
      this.transcript?'Speech transcript: '+this.transcript:''].filter(Boolean).join('\n');
    const encoded=encodeURIComponent(message);
    const draftLink=(phone,whatsapp)=>{
      const link=document.createElement('a');
      link.className='tool';
      link.rel='noopener noreferrer';
      if(whatsapp){
        link.href='https://wa.me/'+phone.slice(1)+'?text='+encoded;
        link.target='_blank';
      }else link.href='sms:'+phone+'?body='+encoded;
      link.textContent=(whatsapp?'WhatsApp':'SMS')+' · '+phone.slice(-4);
      return link;
    };
    const alternatives=document.createElement('details');
    const heading=document.createElement('summary');
    heading.textContent=others.length?'Other contacts and SMS':'SMS fallback';
    const links=document.createElement('div');
    links.className='tools';
    for(const {phone} of others)links.append(draftLink(phone,true));
    for(const {phone} of this.alertContacts)links.append(draftLink(phone,false));
    alternatives.append(heading,links);
    box.append(alternatives);

    const id=this.workflowId;
    const retry=()=>{
      this.clearDraftWatch();
      if(id!==this.workflowId||!this.emergencyActive||document.hidden)return;
      const link=draftLink(primary.phone,true);
      link.textContent='Open WhatsApp draft';
      box.prepend(link);
      status.textContent='If WhatsApp did not open, use the link below. Tap Send in WhatsApp.';
    };
    status.textContent='Opening WhatsApp for ••'+primary.phone.slice(-4)+'. Tap Send in WhatsApp.';
    this.draftVisibility=()=>{if(document.hidden)this.clearDraftWatch();};
    document.addEventListener('visibilitychange',this.draftVisibility);
    this.draftTimer=setTimeout(retry,2000);
    try{
      if(this.openWhatsApp(primary.phone,encoded)==='web')this.clearDraftWatch();
    }catch{retry();}
  }

  clearDraftWatch(){
    clearTimeout(this.draftTimer);
    if(this.draftVisibility)document.removeEventListener('visibilitychange',this.draftVisibility);
    this.draftVisibility=null;
  }

  deliveryStatus(results){
    document.getElementById('sosSmsStatus').textContent=this.autoRecipients.map((c,i)=>{
      const response=results.find(r=>r.recipient===i);
      return '••'+c.phone.slice(-4)+' · SMS '+(response?.status||'unconfirmed');
    }).join(' / ');
  }

  async startRecording() {
    const videoElem = document.getElementById('sosPreviewVideo');
    const fallbackText = document.getElementById('sosMediaFallbackText');
    const recBadge = document.getElementById('recordingStatusBadge');

    const id = this.workflowId;
    fallbackText.classList.remove('hidden');
    fallbackText.textContent = 'Waiting for camera access…';
    try {
      if (!window.isSecureContext || !window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) throw Error('Recording unavailable');
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      if (id !== this.workflowId) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.mediaStream = stream;
      videoElem.srcObject = stream;
      fallbackText.classList.add('hidden');

      this.recordedChunks = [];
      this.mediaRecorder = new MediaRecorder(stream);
      this.mediaRecorder.onstop = () => {
        stream.getTracks().forEach(track => track.stop());
        if (videoElem.srcObject === stream) videoElem.srcObject = null;
        if (this.mediaStream === stream) this.mediaStream = null;
      };
      this.mediaRecorder.ondataavailable = (e) => {
        if (id === this.workflowId && e.data.size > 0) this.recordedChunks.push(e.data);
      };

      this.mediaRecorder.start();
      recBadge.textContent = 'Recording 3-sec Clip...';

      // Auto-cut clip after 3 seconds as requested
      this.recordTimer = setTimeout(() => {
        if (id === this.workflowId && this.mediaRecorder && this.mediaRecorder.state === 'recording') {
          this.mediaRecorder.stop();
          recBadge.textContent = '✓ 3-Sec Clip Captured';
          recBadge.className = 'text-[10px] bg-emerald-500/20 text-emerald-300 px-2 py-0.5 rounded-full font-bold';
        }
      }, 3000);

    } catch (err) {
      if (id !== this.workflowId) return;
      this.stopRecording();
      videoElem.srcObject = null;
      fallbackText.classList.remove('hidden');
      recBadge.textContent = 'Recording unavailable';
      fallbackText.textContent = 'Camera/Mic permission required for emergency clip recording.';
    }
  }

  stopRecording() {
    clearTimeout(this.recordTimer);
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      this.mediaRecorder.stop();
      document.getElementById('recordingStatusBadge').textContent = 'Stopped';
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach(track => track.stop());
      this.mediaStream = null;
    }
  }

  saveRecording() {
    if (this.recordedChunks.length === 0) {
      alert('No recording data available to save.');
      return;
    }
    const blob = new Blob(this.recordedChunks, { type: 'video/webm' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `emergency_sos_clip_${Date.now()}.webm`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async sendSOSAlertToBackend(attempt=0) {
    let currentUser = { username: 'Anonymous User' };
    const id = this.workflowId;
    const broadcastStatus = document.getElementById('sosBroadcastStatus');
    clearTimeout(this.locationDeadline);
    if(!attempt){
      this.autoRecipients=this.alertContacts.filter(c=>this.canAutoSend(c));
      this.prepareSharing();
    }
    const controller=this.alertRequest=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),10000);

    try {
      try { currentUser = JSON.parse(sessionStorage.getItem('currentUser')) || currentUser; }
      catch (_) { currentUser = { username: 'Anonymous User' }; }
      const res = await fetch(`${API_BASE}/sos/trigger`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id:this.alertId,
          ...(this.autoRecipients.length?{contacts:this.autoRecipients,transcript:this.transcript}:{}),
          nearby:this.safetyMode&&!!document.getElementById('nearbyConsent')?.checked,
          username: currentUser.username,
          location: this.currentLocation ? `${this.currentLocation.lat}, ${this.currentLocation.lng}` : 'Unknown Location',
          coordinates: this.currentLocation,
          dangerScore: this.dangerScore,
          timestamp: new Date().toISOString()
        })
      });

      if (id !== this.workflowId) return;
      if(res.status===429){broadcastStatus.textContent='Alert limit reached. Call 112 if needed.';return;}
      if (!res.ok) throw Error('Alert was not accepted');
      if (res.ok) {
        const result=await res.json();
        if(id!==this.workflowId)return;
        this.deliveryStatus(result.messages||[]);
        if(broadcastStatus)broadcastStatus.textContent='SOS recorded. Emergency services have not been contacted.';
      }
    } catch (e) {
      if(id===this.workflowId&&attempt<3){
        this.retryTimer=setTimeout(()=>{if(id===this.workflowId)this.sendSOSAlertToBackend(attempt+1);},3000*2**attempt);
      }
      if (id === this.workflowId && broadcastStatus) broadcastStatus.textContent = 'Alert not confirmed. Check your connection. No emergency services were contacted.';
    } finally{clearTimeout(timeout);}
  }

  deactivateEmergencyWorkflow() {
    clearInterval(this.countdownTimer);this.countdownTimer=null;
    clearTimeout(this.retryTimer);clearTimeout(this.locationDeadline);this.alertRequest?.abort();
    this.triggerText='';this.speechDraft='';this.transcript='';
    this.clearDraftWatch();
    this.autoRecipients=[];this.alertContacts=[];
    for(const name of ['sosTranscript','sosDelivery','sosGpsText','sosSmsStatus']){
      const node=document.getElementById(name);if(node)node.textContent='';
    }
    document.getElementById('sosGpsLink')?.removeAttribute('href');
    if(this.gpsWatch!=null)navigator.geolocation?.clearWatch(this.gpsWatch);
    this.gpsWatch=null;
    document.getElementById('sosCountdownOverlay')?.classList.add('hidden');
    this.workflowId++;
    this.stopRecording();
    this.currentLocation=null;this.recordedChunks=[];
    document.getElementById('sosShares')?.replaceChildren();
    this.dangerScore = 0;
    this.emergencyActive = false;
    document.getElementById('sosWorkflowDrawer').classList.add('hidden');
  }
}

// Auto-instantiate global SOS Engine on page load
let globalSOSEngineInstance = null;
document.addEventListener('DOMContentLoaded', () => {
  globalSOSEngineInstance = new SOSEngine();
});
