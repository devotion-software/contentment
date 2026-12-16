// Consent page for connecting an AI app. Everything it needs comes from data- attributes the server checked.
(() => {
  const me = document.currentScript.dataset;
  const BASE = me.base;
  const app = document.getElementById('app');
  const RANK = { editor: 1, publisher: 2, admin: 3 };
  let csrf = '';
  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.filter((k) => k != null));
    return n;
  };
  async function api(path, body) {
    const res = await fetch(`${BASE}/api${path}`, {
      method: body ? 'POST' : 'GET',
      credentials: 'same-origin',
      headers: { ...(body && { 'content-type': 'application/json' }), ...(csrf && { 'x-csrf-token': csrf }) },
      body: body && JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong');
    return data;
  }
  const row = (...kids) => el('div', { className: 'row' }, ...kids);
  const say = (...kids) => app.replaceChildren(el('h1', { textContent: 'Connect an AI app' }), ...kids);

  function login(info) {
    if (info.external || info.sso) {
      return say(
        el('p', { textContent: `${me.client} wants to connect to this site. Sign in to the site first, then reload this page.` }),
        info.loginUrl
          ? el('p', {}, el('a', { href: info.loginUrl, textContent: 'Sign in' }))
          : el('p', { textContent: `You can sign in at ${location.origin}${info.admin || `${BASE}/admin`}` }),
      );
    }
    const msg = el('div', { className: 'msg error' });
    const email = el('input', { type: 'email', autocomplete: 'username' });
    const password = el('input', { type: 'password', autocomplete: 'current-password' });
    const code = el('input', { autocomplete: 'one-time-code' });
    let ticket;
    const form = el(
      'form',
      {},
      el('label', {}, 'Email', email),
      el('label', {}, 'Password', password),
      msg,
      el('button', { className: 'primary', textContent: 'Sign in' }),
    );
    form.onsubmit = async (e) => {
      e.preventDefault();
      msg.textContent = '';
      try {
        const r = ticket
          ? await api('/login/2fa', { ticket, code: code.value })
          : await api('/login', { email: email.value, password: password.value });
        if (r.needs2fa) {
          ticket = r.ticket;
          form.replaceChildren(
            el('label', {}, 'Code from your authenticator app', code),
            msg,
            el('button', { className: 'primary', textContent: 'Continue' }),
          );
          return;
        }
        start();
      } catch (err) {
        msg.textContent = err.message;
      }
    };
    say(el('p', { textContent: `Sign in to let ${me.client} work on this site.` }), form);
  }

  function consent(info) {
    const max = RANK[info.user.role] ?? 1;
    const options = [
      ['read', 'Read only: look at content, change nothing', 1],
      ['editor', 'Edit: save drafts and upload files', 1],
      ['publisher', 'Edit and publish: can make changes live', 2],
      ['admin', 'Admin: also manage people and read the activity log. Only for tasks that need it', 3],
    ].filter(([, , need]) => need <= max);
    // The app chose its own name, so it proves nothing. An app the owner has not vetted never starts on admin access.
    const host = new URL(me.redirect).host;
    const checked = me.checked === '1';
    const chosen = options.some(([v]) => v === me.cap) && (checked || me.cap !== 'admin') ? me.cap : 'editor';
    const radios = options.map(([value, text]) =>
      el(
        'label',
        { style: 'display:flex;gap:.5rem;align-items:center' },
        el('input', { type: 'radio', name: 'cap', value, checked: value === chosen }),
        text,
      ),
    );
    const msg = el('div', { className: 'msg error' });
    // Admin access for an app the owner has not vetted: the person confirms it is really them.
    const proof = info.totp
      ? el('input', { autocomplete: 'one-time-code', inputMode: 'numeric' })
      : el('input', { type: 'password', autocomplete: 'current-password' });
    const confirm = el(
      'label',
      { hidden: true },
      info.totp ? 'To give admin access, enter the code from your authenticator app' : 'To give admin access, enter your password',
      proof,
    );
    const capNow = () => radios.map((l) => l.firstChild).find((r) => r.checked).value;
    const showConfirm = () => {
      confirm.hidden = checked || capNow() !== 'admin';
    };
    for (const l of radios) l.firstChild.addEventListener('change', showConfirm);
    const go = (url) => {
      location.assign(url);
    };
    const deny = () => {
      const u = new URL(me.redirect);
      u.searchParams.set('error', 'access_denied');
      if (me.state) u.searchParams.set('state', me.state);
      go(u.href);
    };
    const approve = async () => {
      try {
        const cap = capNow();
        const r = await api('/oauth/approve', {
          client_id: me.clientId,
          redirect_uri: me.redirect,
          code_challenge: me.challenge,
          state: me.state,
          cap,
          ...(!confirm.hidden && (info.totp ? { code: proof.value } : { password: proof.value })),
        });
        go(r.redirect);
      } catch (e) {
        msg.textContent = e.message;
      }
    };
    const adminRadio = radios.find((l) => l.firstChild.value === 'admin');
    if (adminRadio && !checked) adminRadio.append(el('strong', { textContent: ' Only for an app you set up yourself.' }));
    say(
      el('p', {}, 'An app wants to work on this site as ', el('strong', { textContent: info.user.email }), '.'),
      el(
        'div',
        { className: 'msg', role: 'note', style: 'border:2px solid #b26a00;padding:.75rem;border-radius:6px;margin:1rem 0' },
        el(
          'p',
          { style: 'margin:0 0 .25rem' },
          'Access goes to ',
          el('strong', { style: 'font-size:1.25em;word-break:break-all', textContent: host }),
        ),
        el('p', {
          style: 'margin:0',
          textContent: checked
            ? `It calls itself “${me.client}”. The site owner allowed apps that return to this address.`
            : `It calls itself “${me.client}”, but any app can use any name. Only continue if you started this from an app you trust and ${host} belongs to it.`,
        }),
      ),
      el('p', {
        textContent:
          'It will only be able to do what you choose here, and what your own account can do. You can disconnect it any time under Account, API tokens.',
      }),
      ...radios,
      confirm,
      msg,
      row(
        el('button', { textContent: 'Cancel', onclick: deny }),
        el('button', { className: 'primary', textContent: 'Allow', onclick: approve }),
      ),
    );
    showConfirm();
  }

  async function start() {
    try {
      const info = await api('/me');
      csrf = info.csrf ?? '';
      if (!info.user) return login(info);
      if (info.user.role === 'viewer') return say(el('p', { textContent: 'Your account cannot connect apps.' }));
      consent(info);
    } catch (e) {
      say(el('p', { textContent: e.message }));
    }
  }
  start();
})();
