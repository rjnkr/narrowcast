(async function () {
  const cfg = window.MCSSE_KIOSK_CONFIG;
  if (!cfg || !cfg.narrowcastUrl || !cfg.token) {
    console.warn('[mcsse-autologin] config.js is not set up — skipping');
    return;
  }

  function findLoginForm() {
    const username = document.querySelector('#username');
    const password = document.querySelector('#password');
    const submit = document.querySelector('#kc-login');
    return username && password && submit ? { username, password, submit } : null;
  }

  // Keycloak's page may still be rendering when document_idle fires.
  let form = null;
  for (let i = 0; i < 40 && !form; i++) {
    form = findLoginForm();
    if (!form) await new Promise((r) => setTimeout(r, 250));
  }
  if (!form) return; // not a login page, or it never appeared

  let creds;
  try {
    const url = `${cfg.narrowcastUrl}/api/mcsse-credentials?token=${encodeURIComponent(cfg.token)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} for ${url}`);
    creds = await res.json();
  } catch (e) {
    console.error('[mcsse-autologin] Could not fetch credentials:', e);
    return;
  }

  function setValue(input, value) {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  setValue(form.username, creds.username);
  setValue(form.password, creds.password);
  form.submit.click();

  console.log('[mcsse-autologin] Login submitted');
})();
