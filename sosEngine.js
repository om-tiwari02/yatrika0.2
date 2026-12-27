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
    this.safetyMode = localStorage.getItem('safetyModeActive') === 'true';
    this.dangerScore = 0;
    this.recognition = null;
    this.isListening = false;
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
      if (this.safetyMode) this.activateSafetySensors();
    });

    this.initUI();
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
          <div id="sosShares" class="tools"></div>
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
    localStorage.setItem('safetyModeActive', this.safetyMode);

    const capsule = document.getElementById('safetyModeCapsule');
    const text = document.getElementById('safetyModeStatusText');
    capsule.setAttribute('aria-pressed',String(this.safetyMode));

    if (this.safetyMode) {
      capsule.className = 'glass-modal px-3.5 py-1.5 rounded-full text-xs font-bold border flex items-center gap-2 cursor-pointer shadow-xl transition-all hover:scale-105 border-emerald-500/50 text-emerald-300 bg-emerald-950/80';
      text.textContent = 'SAFETY MODE ACTIVE';
      this.activateSafetySensors();
      alert('Safety mode uses available voice and motion sensors while this page is open. Alerts are logged on the platform only.');
    } else {
      capsule.className = 'glass-modal px-3.5 py-1.5 rounded-full text-xs font-bold border flex items-center gap-2 cursor-pointer shadow-xl transition-all hover:scale-105 border-white/20 text-[white]/60 bg-black/80';
      text.textContent = 'SAFETY MODE OFF';
      this.deactivateSafetySensors();
      this.deactivateEmergencyWorkflow();
      alert('SAFETY MODE OFF: Sensors, voice listening, and location tracking stopped.');
    }
  }

  activateSafetySensors() {
    this.sensorId++;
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
          if(id===this.sensorId&&/\b(help|save me|sos|bachao|emergency|madad)\b|बचाओ|मदद/i.test(res.text))
            this.addDangerConfidence(this.weights.voice,'Voice distress keyword');
        }finally{clearTimeout(timeout);}
      }
    }catch{
      if(id===this.sensorId&&this.safetyMode)this.initVoiceListening();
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
    if(this.voiceRecorder?.state==='recording')this.voiceRecorder.stop();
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

  // 1. Web Speech API Panic Keyword Listener
  initVoiceListening() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      console.log('Web Speech API not supported in this browser.');
      return;
    }

    try {
      this.recognition = new SpeechRecognition();
      this.recognition.continuous = true;
      this.recognition.interimResults = false;
      this.recognition.lang = navigator.language.startsWith('hi')?'hi-IN':'en-IN';

      const panicKeywords = ['help', 'help me', 'save me', 'emergency', 'sos', 'danger', 'police', 'बचाओ','मदद','bachao', 'madad'];

      this.recognition.onresult = (event) => {
        if (!this.safetyMode) return;
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0].transcript.toLowerCase().trim();
          if (panicKeywords.some(kw => transcript.includes(kw))) {
            this.addDangerConfidence(this.weights.voice, 'Voice panic keyword detected');
            break;
          }
        }
      };

      const listener = this.recognition;
      listener.onerror = e => {
        this.isListening = false;
        if (['not-allowed','service-not-allowed','audio-capture','network'].includes(e.error)) {
          listener.onend = null;
          const status = document.getElementById('safetyModeStatusText');
          if (status) status.textContent = 'Voice unavailable';
        }
      };
      listener.onend = () => {
        if (this.safetyMode && listener === this.recognition) {
          clearTimeout(this.restartTimer);
          this.restartTimer = setTimeout(() => this.restartVoiceListening(), 1800);
        }
      };

      this.recognition.start();
      this.isListening = true;
    } catch (e) {
      console.log('Voice listener start error:', e);
    }
  }

  restartVoiceListening() {
    if (this.safetyMode && this.recognition) {
      try { this.recognition.start(); } catch (e) {}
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
    alert('SOS countdown cancelled.');
  }

  // 4. Emergency Workflow (GPS + MediaRecorder 3-sec clip + Nearby Broadcast)
  async startEmergencyWorkflow() {
    if (this.emergencyActive) return;
    this.emergencyActive = true;
    this.alertId=crypto.randomUUID?.()||String(Date.now());
    this.workflowId++;
    this.currentLocation = null;
    this.recordedChunks = [];
    document.getElementById('sosGpsLink').classList.add('hidden');
    document.getElementById('sosGpsText').textContent = 'Looking for your location…';
    document.getElementById('sosBroadcastStatus').textContent = 'Waiting to log the alert. Emergency services are not contacted.';
    document.getElementById('recordingStatusBadge').textContent = 'Awaiting permission';
    const drawer = document.getElementById('sosWorkflowDrawer');
    drawer.classList.remove('hidden');

    // Acquire GPS
    document.getElementById('sosShares').replaceChildren();
    if(document.getElementById('sosShareLocation')?.checked===false){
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
          const user=JSON.parse(sessionStorage.currentUser||'{}');
          const contacts=document.getElementById('sosContacts')?.value||localStorage.getItem('sos-contacts-'+user.id)||'';
          for(const phone of contacts.split(',').map(v=>v.replace(/[^0-9]/g,'')).filter(v=>/^\d{8,15}$/.test(v))){
            const link=document.createElement('a');link.className='tool';link.target='_blank';link.rel='noopener noreferrer';
            link.href='https://wa.me/'+phone+'?text='+encodeURIComponent('I need help. My location at '+new Date().toLocaleTimeString()+' '+gpsLink.href);
            link.textContent='WhatsApp · '+phone.slice(-4);document.getElementById('sosShares').append(link);
          }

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
    } else {
      gpsText.textContent = window.isSecureContext ? 'Location unavailable.' : 'GPS requires HTTPS.';
      this.sendSOSAlertToBackend();
    }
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
        if (broadcastStatus) broadcastStatus.textContent = 'SOS alert recorded by the platform. It is not forwarded to emergency services. Contact local emergency services if you are in immediate danger.';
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
    clearTimeout(this.retryTimer);this.alertRequest?.abort();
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
