(() => {
  const byId = id => document.getElementById(id);
  const dialog = byId('recoveryDialog');
  const form = byId('recoveryForm');
  const email = byId('recoveryEmail');
  const code = byId('recoveryCode');
  const fields = byId('recoveryFields');
  const error = byId('recoveryError');
  const hint = byId('recoveryHint');
  const instruction = hint.textContent;
  const submit = byId('recoverySubmit');
  const resend = byId('resendRecovery');
  const edit = byId('editRecoveryEmail');
  const login = byId('signin-username');
  let timer, deadline = 0, request;

  function refresh() {
    const seconds = Math.ceil((deadline - Date.now()) / 1000);
    submit.disabled = edit.disabled = !!request;
    submit.textContent = request ? 'Please wait…' : fields.hidden ? 'Send code' : 'Update password';
    resend.disabled = !!request || seconds > 0;
    resend.textContent = seconds > 0 ? 'Resend in ' + seconds + 's' : 'Resend code';
    if (seconds <= 0) clearInterval(timer);
  }

  function firstStep() {
    clearInterval(timer);
    error.textContent = '';
    hint.textContent = instruction;
    fields.hidden = fields.disabled = byId('recoveryOptions').hidden = true;
    email.readOnly = false;
    fields.querySelectorAll('input').forEach(input => input.value = '');
    refresh();
    email.focus();
  }

  byId('forgotPassword').onclick = () => {
    byId('recoverySuccess').hidden = true;
    email.value = login.value.includes('@') ? login.value.trim() : '';
    dialog.showModal();
    firstStep();
  };
  dialog.querySelector('.recovery-close').onclick = () => dialog.close();
  dialog.onclose = () => {
    clearInterval(timer);
    request?.abort();
    request = null;
    form.reset();
  };
  edit.onclick = firstStep;
  resend.onclick = () => send(false);
  form.onsubmit = event => {
    event.preventDefault();
    send(!fields.hidden);
  };

  async function send(confirming) {
    if (request) return;
    error.textContent = '';
    const payload = {email:email.value.trim()};
    if (confirming) {
      payload.code = code.value;
      payload.password = byId('newPassword').value;
      if (payload.password !== byId('confirmNewPassword').value) {
        error.textContent = 'The passwords do not match.';
        byId('confirmNewPassword').focus();
        return;
      }
    }
    const controller = request = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    refresh();
    try {
      const response = await fetch(window.yatrikaApi + '/auth/recovery' + (confirming ? '/confirm' : ''), {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload), signal:controller.signal
      });
      const data = await response.json();
      if (!dialog.open || request !== controller) return;
      if (!response.ok) throw Error(data.error || 'Please try again.');
      if (confirming) {
        login.value = payload.email;
        byId('signin-password').value = '';
        byId('loginErrorMsg').classList.add('hidden');
        byId('recoverySuccess').hidden = false;
        dialog.close();
        byId('signin-password').focus();
        return;
      }
      hint.textContent = 'If this email belongs to a verified account, check your inbox and spam folder. The latest code lasts 10 minutes.';
      fields.hidden = fields.disabled = byId('recoveryOptions').hidden = false;
      email.readOnly = true;
      code.value = '';
      code.focus();
      deadline = Date.now() + data.resendAfter * 1000;
      clearInterval(timer);
      timer = setInterval(refresh, 1000);
    } catch (err) {
      if (request === controller && dialog.open) error.textContent =
        err instanceof TypeError || err.name === 'AbortError' || err instanceof SyntaxError
          ? 'Could not reach YATRIKA. Check your connection and retry.' : err.message;
    } finally {
      clearTimeout(timeout);
      if (request === controller) { request = null; refresh(); }
    }
  }
})();
