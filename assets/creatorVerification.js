// Shared by the feed, the profile sheet and the legacy verification URL.
window.openCreatorVerification = async function (onVerified) {
  if (document.getElementById('proVerifyModal')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'proVerifyModal';
  dialog.setAttribute('aria-labelledby','proTitle');
  dialog.innerHTML = `
    <button type="button" class="pro-close" aria-label="Close verification">×</button>
    <small>PRO CREATOR</small>
    <h2 id="proTitle">Verify your Aadhaar</h2>
    <p id="proStatus" role="status">Checking availability…</p>
    <form id="proForm" autocomplete="off" novalidate hidden>
      <label for="aadhaarInput">Aadhaar number</label>
      <input id="aadhaarInput" type="password" autocomplete="off" inputmode="numeric"
        maxlength="12" placeholder="12 digits" aria-describedby="aadhaarError" required disabled>
      <p class="pro-consent">By selecting Send OTP, you consent to sharing your Aadhaar with the verification provider for this badge. YATRIKA keeps a hash to prevent duplicate profiles. Verification is optional.</p>
      <p id="aadhaarError" role="alert"></p>
      <button class="pro-submit" type="submit" disabled>Send OTP</button>
      <button class="pro-restart" type="button" hidden>Use a different number or request a new OTP</button>
    </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const field = form.querySelector('input');
  const label = form.querySelector('label');
  const submit = form.querySelector('.pro-submit');
  const restart = form.querySelector('.pro-restart');
  const consent = form.querySelector('.pro-consent');
  const status = dialog.querySelector('#proStatus');
  const error = form.querySelector('[role=alert]');
  const controller = new AbortController();
  const token = window.getAuthToken();
  let challenge = '';
  dialog.querySelector('.pro-close').onclick = () => dialog.close();
  dialog.onclose = () => {
    controller.abort();
    field.value = '';
    dialog.remove();
  };
  dialog.showModal();

  function step(next = '') {
    challenge = next;
    form.hidden = false;
    error.textContent = '';
    field.value = '';
    field.maxLength = challenge ? 6 : 12;
    field.autocomplete = challenge ? 'one-time-code' : 'off';
    field.type = challenge ? 'text' : 'password';
    field.placeholder = challenge ? '6 digits' : '12 digits';
    label.textContent = challenge ? 'One-time password' : 'Aadhaar number';
    consent.hidden = !!challenge;
    restart.hidden = !challenge;
    status.textContent = challenge ? 'Enter the code sent to your Aadhaar-linked mobile number. It expires in 5 minutes.'
      : 'We’ll send a code to your Aadhaar-linked mobile number.';
    setBusy(false);
    field.focus();
  }

  function setBusy(busy) {
    field.disabled = submit.disabled = restart.disabled = busy;
    submit.textContent = challenge ? (busy ? 'Verifying…' : 'Verify OTP') : (busy ? 'Sending…' : 'Send OTP');
  }

  function finish(user) {
    form.hidden = true;
    status.textContent = 'Your Pro Creator badge is active.';
    dialog.querySelector('h2').textContent = 'Verification complete';
    if (user) onVerified(user);
  }

  // This preview has no provider challenge and never calls the verification API.
  async function showPreviewOrUnavailable() {
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    if (local) {
      const response = await fetch(window.yatrikaApi + '/capabilities', {signal:controller.signal});
      if (response.ok && (await response.json()).creatorPreview === true && dialog.open) return showDemo();
    }
    dialog.querySelector('h2').textContent = token ? 'Verification unavailable' : 'Log in to continue';
    status.textContent = token ? 'Creator verification is currently unavailable. Your account is unchanged.' :
      'You need a YATRIKA account to verify your creator profile.';
  }

  function showDemo() {
    const title = dialog.querySelector('h2');
    title.textContent = 'Try a demo OTP';
    status.textContent = 'Enter the code shown here within 5 minutes. This preview uses no Aadhaar number and sends no SMS.';
    const demo = document.createElement('form');
    demo.autocomplete = 'off';
    demo.innerHTML = `
      <output id="demoCode" class="pro-demo" aria-label="Demo OTP"></output>
      <label for="demoOtp">Enter demo OTP</label>
      <input id="demoOtp" inputmode="numeric" autocomplete="off" maxlength="6"
        placeholder="6 digits" aria-describedby="demoError">
      <p id="demoError" role="alert"></p>
      <button class="pro-submit" type="submit">Verify demo OTP</button>
      <button class="pro-restart" type="button">Get a new demo code</button>`;
    form.replaceWith(demo);
    const code = demo.querySelector('output');
    const input = demo.querySelector('input');
    const message = demo.querySelector('[role=alert]');
    let expires;
    function refresh() {
      let next;
      do {
        next = String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000);
      } while (next === code.textContent);
      code.textContent = next;
      expires = Date.now() + 5 * 60000;
      message.textContent = input.value = '';
      input.focus();
    }
    input.oninput = () => { input.value = input.value.replace(/\D/g,''); };
    demo.querySelector('.pro-restart').onclick = refresh;
    demo.onsubmit = event => {
      event.preventDefault();
      if (Date.now() >= expires) {
        message.textContent = 'This code expired. Get a new demo code.';
      } else if (input.value !== code.textContent) {
        message.textContent = 'Enter the six digits shown above.';
        input.select();
      } else {
        title.textContent = 'Demo complete';
        status.textContent = 'Code accepted. Your Aadhaar and profile verification status are unchanged.';
        const badge = document.createElement('strong');
        badge.className = 'pro-demo';
        badge.textContent = '✓ Pro Creator · Preview';
        demo.replaceWith(badge);
        dialog.querySelector('.pro-close').focus();
      }
    };
    refresh();
  }

  async function request(suffix, payload) {
    if (!token || token !== window.getAuthToken()) throw Error('Sign in to verify your creator profile.');
    const response = await fetch(window.yatrikaApi + '/auth/verify-professional' + suffix, {
      method: payload ? 'POST' : 'GET', signal:controller.signal, cache:'no-store',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)
    });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 410) step();
      throw Error(data.error || 'Verification is unavailable.');
    }
    return data;
  }

  restart.onclick = () => step();
  // Normalize grouped numbers before maxlength can cut off trailing digits.
  field.onpaste = event => {
    const text = event.clipboardData?.getData('text');
    if (!text || !/^[\d\s-]+$/.test(text)) return;
    const digits = text.replace(/\D/g,'');
    if (digits.length !== field.maxLength) return;
    event.preventDefault();
    field.value = digits;
    error.textContent = '';
  };
  field.oninput = () => { field.value = field.value.replace(/\D/g,''); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled || form.hidden) return;
    if (challenge ? !/^\d{6}$/.test(field.value) : !/^[2-9]\d{11}$/.test(field.value)) {
      error.textContent = challenge ? 'Enter the six-digit OTP.' : 'Enter a valid 12-digit Aadhaar number.';
      field.focus();
      return;
    }
    const payload = challenge ? {challenge,otp:field.value} : {aadhaar_no:field.value,consent:true};
    field.value = '';
    error.textContent = '';
    setBusy(true);
    try {
      const result = await request(challenge ? '' : '/otp', payload);
      if (!dialog.open) return;
      if (!challenge && result.challenge) step(result.challenge);
      else if (challenge && result.status === 'verified' && result.user?.is_verified_pro) finish(result.user);
      else throw Error('Verification could not be confirmed.');
    } catch (err) {
      if (!dialog.open) return;
      error.textContent = err.message;
      setBusy(false);
      field.focus();
    }
  };

  try {
    if (!token) return await showPreviewOrUnavailable();
    if (!window.isSecureContext || location.protocol === 'file:') throw Error('Verification requires a secure connection.');
    const info = await request('');
    if (!dialog.open) return;
    if (info.verified) finish();
    else if (info.enabled) step();
    else await showPreviewOrUnavailable();
  } catch (err) {
    status.textContent = err instanceof TypeError ? 'Could not connect to verification. Please try again.' : err.message;
  }
};
