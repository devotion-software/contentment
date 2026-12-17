(async () => {
  'use strict';
  const {
    base: BASE,
    richTools,
    api,
    el,
    button,
    field,
    modal,
    confirmBox,
    upload,
    apiUpload,
    pickImage,
    editLink,
    editSections,
    askTime,
    history,
    preview,
    setCsrf,
    signOutButton,
    editSeo,
    seoKey,
  } = window.Contentment;
  const app = document.getElementById('app');
  const notice = el('p', { className: 'error', role: 'alert' });
  const guard = (fn) => async (event) => {
    event?.preventDefault?.();
    notice.textContent = '';
    try {
      await fn();
    } catch (e) {
      notice.textContent = e.message;
      if (notice.isConnected && notice.getBoundingClientRect().top < 0) notice.scrollIntoView({ block: 'nearest' });
    }
  };
  const input = (props) => el('input', props);
  const roleSelect = (value) => {
    const s = el('select');
    s.append(...['editor', 'publisher', 'admin'].map((r) => el('option', { value: r, textContent: r })));
    s.value = value;
    return s;
  };

  // ---- Small pieces of the page ---------------------------------------------------------------------
  const ICONS = {
    pages: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6',
    text: 'M4 6h16M4 12h16M4 18h10',
    list: 'M4 6h16M4 12h16M4 18h10',
    media:
      'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM21 16l-5-5-9 9M9 8.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3',
    seo: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
    review: 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9',
    redirects: 'M5 12h14M13 6l6 6-6 6',
    people:
      'M9 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM2.5 20c0-3.5 3-5.5 6.5-5.5s6.5 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c2 .7 3.5 2.4 3.5 5.2',
    activity: 'M3 12h4l3-8 4 16 3-8h4',
    backup: 'M12 3v12M7 10l5 5 5-5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
    account: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c0-4 4-6 8-6s8 2 8 6',
    settings: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
    home: 'M4 11l8-7 8 7M6 9.5V20h4.5v-5h3v5H18V9.5',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    check: 'M5 12l5 5L20 7',
    tree: 'M4 5h6M9 12h6M9 19h6M4 5v14M4 12h5M4 19h5',
    graph:
      'M6 4.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM18 5.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM12 16.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM7 7l4.4 9.6M17.4 8.4L12.8 16.6M7.5 6.1l9 .8',
    refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6',
    edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
    ext: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
    chev: 'M9 6l6 6-6 6',
    down: 'M6 9l6 6 6-6',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    // Collection icons (the `icon` option).
    collection: 'M7 4h10M5 8h14M5 12h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z',
    article: 'M5 4h11l3 3v13H5zM8 9h8M8 13h8M8 17h5',
    calendar: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 10h16M8 3v4M16 3v4',
    heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
    paw: 'M12 13c-3 0-5 3-5 5 0 1.5 1.5 2 3 1.5s2.5-.5 4 0 3 0 3-1.5c0-2-2-5-5-5zM6 8.5a1.5 2 0 1 0 0 4 1.5 2 0 0 0 0-4zM18 8.5a1.5 2 0 1 0 0 4 1.5 2 0 0 0 0-4zM9.5 4a1.5 2 0 1 0 0 4 1.5 2 0 0 0 0-4zM14.5 4a1.5 2 0 1 0 0 4 1.5 2 0 0 0 0-4z',
    tag: 'M3 12V4h8l9 9-8 8zM7.5 7.5h.01',
    box: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
    star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
    user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c0-4 4-6 8-6s8 2 8 6',
    folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
    image: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM21 16l-5-5-9 9',
    megaphone: 'M3 10v4h4l8 5V5L7 10zM18 9a4 4 0 0 1 0 6M7 14l1 6h3l-1-5',
    map: 'M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11zM12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
    book: 'M4 5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2zM4 20a2 2 0 0 0 2 2h13v-4',
    code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16',
    forms: 'M9 3h6v3H9zM7 4.5H5V21h14V4.5h-2M8 11h1M11 11h5M8 15h1M11 15h5M8 19h1M11 19h3',
  };
  const icon = (name, size = 18) => {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    for (const [k, v] of Object.entries({
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': name === 'more' ? 3 : 1.8,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    }))
      svg.setAttribute(k, v);
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  };

  /** A short confirmation in the corner that goes away by itself. */
  const toasts = el('div', { className: 'toasts', role: 'status' });
  toasts.setAttribute('aria-live', 'polite');
  const toast = (text) => {
    if (!toasts.isConnected) document.body.append(toasts);
    const t = el('div', { className: 'toast' }, icon('check'), el('span', { textContent: text }));
    toasts.append(t);
    setTimeout(() => t.remove(), 4000);
  };

  /** The heading of a screen: title, a line under it, and buttons on the right. */
  const head = (title, intro, ...buttons) =>
    el(
      'div',
      { className: 'head' },
      el('div', {}, el('h1', { textContent: title }), intro ? el('p', { textContent: intro }) : null),
      buttons.some(Boolean) ? el('div', { className: 'actions' }, ...buttons) : null,
    );

  /** One row in a .list panel. */
  const row = ({ title, badges = [], meta = [], text, lead, actions = [] }) =>
    el(
      'div',
      { className: 'item' },
      lead ?? null,
      el(
        'div',
        { className: 'main' },
        el(
          'div',
          { className: 'title' },
          typeof title === 'string' ? el('span', { className: 'clamp', textContent: title, title: title.length > 80 ? title : '' }) : title,
          ...badges.filter(Boolean),
        ),
        text ? el('div', { className: 'text', textContent: text }) : null,
        meta.length
          ? el(
              'div',
              { className: 'meta' },
              ...meta.filter(Boolean).map((m) => (typeof m === 'string' ? el('span', { textContent: m, title: m }) : m)),
            )
          : null,
      ),
      actions.some(Boolean) ? el('div', { className: 'actions' }, ...actions.filter(Boolean)) : null,
    );
  const listOf = (rows, empty) =>
    rows.length ? el('div', { className: 'list' }, ...rows) : el('div', { className: 'list empty', textContent: empty });
  const badge = (text, kind = '') => el('span', { className: `badge ${kind}`.trim(), textContent: text });

  /** A "More" button with a small menu. Entries are buttons, or null, or 'line' for a divider. */
  function more(label, entries) {
    const items = entries.filter(Boolean);
    if (!items.length) return null;
    const menu = el('div', { className: 'menu', hidden: true });
    const toggle = el(
      'button',
      { type: 'button', className: 'icon', ariaLabel: label, title: label, ariaExpanded: 'false' },
      icon('more', 16),
    );
    toggle.setAttribute('aria-haspopup', 'true');
    const close = () => {
      menu.hidden = true;
      toggle.ariaExpanded = 'false';
      removeEventListener('click', outside, true);
      removeEventListener('keydown', escape, true);
    };
    const outside = (e) => {
      if (!wrap.contains(e.target)) close();
    };
    const escape = (e) => {
      if (e.key === 'Escape') {
        close();
        toggle.focus();
      }
    };
    toggle.onclick = () => {
      if (!menu.hidden) return close();
      for (const m of document.querySelectorAll('.menu:not([hidden])')) m.hidden = true;
      menu.hidden = false;
      toggle.ariaExpanded = 'true';
      addEventListener('click', outside, true);
      addEventListener('keydown', escape, true);
      menu.querySelector('button')?.focus();
    };
    menu.append(...items.map((b) => (b === 'line' ? el('hr') : b)));
    menu.addEventListener('click', (e) => {
      if (e.target.closest('button')) close();
    });
    const wrap = el('div', { className: 'menu-wrap' }, toggle, menu);
    return wrap;
  }

  const STATUS = {
    published: ['Published', 'ok'],
    changed: ['Unpublished changes', 'warn'],
    unpublished: ['Not published', 'warn'],
  };
  /** What an item shows you: your draft, else what is live, else a draft someone shared with you. */
  const valueOf = (item) => item.value ?? item.shared?.[0]?.value ?? {};
  const statusBadge = (doc) =>
    doc.scheduled?.length
      ? badge(`Scheduled ${new Date(doc.scheduled[0].at).toLocaleString()}`)
      : badge(...(STATUS[doc.status] ?? [doc.status, 'muted']));
  const ago = (t) => {
    const s = (Date.now() - new Date(t)) / 1000;
    if (!(s >= 0)) return new Date(t).toLocaleString();
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return new Date(t).toLocaleDateString();
  };

  // ---- Before signing in ----------------------------------------------------------------------------
  const me = await api('/me');
  // The site's password rules (the passwords option), for the boxes where a new password is chosen.
  const pwMin = me.password?.minLength ?? 12;
  const pwHint = me.password?.hint ?? '12+ characters';
  // The ways in this site offers (the signIn option).
  const methods = new Set(me.methods ?? ['password']);

  // Passkeys (WebAuthn): the server sends options as JSON with base64url bytes; browsers want ArrayBuffers.
  const fromB64 = (v) => Uint8Array.from(atob(v.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer;
  const toB64 = (buf) =>
    btoa(String.fromCharCode(...new Uint8Array(buf)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  const withIds = (list) => (list ?? []).map((c) => ({ ...c, id: fromB64(c.id) }));
  const passkey = {
    supported: !!window.PublicKeyCredential && window.isSecureContext,
    async create(o) {
      const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON
        ? PublicKeyCredential.parseCreationOptionsFromJSON(o)
        : {
            ...o,
            challenge: fromB64(o.challenge),
            user: { ...o.user, id: fromB64(o.user.id) },
            excludeCredentials: withIds(o.excludeCredentials),
          };
      const c = await navigator.credentials.create({ publicKey });
      if (c.toJSON) return c.toJSON();
      return {
        id: c.id,
        rawId: toB64(c.rawId),
        type: c.type,
        authenticatorAttachment: c.authenticatorAttachment,
        clientExtensionResults: c.getClientExtensionResults(),
        response: {
          clientDataJSON: toB64(c.response.clientDataJSON),
          attestationObject: toB64(c.response.attestationObject),
          transports: c.response.getTransports?.() ?? [],
        },
      };
    },
    async get(o, extra = {}) {
      const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON
        ? PublicKeyCredential.parseRequestOptionsFromJSON(o)
        : { ...o, challenge: fromB64(o.challenge), allowCredentials: withIds(o.allowCredentials) };
      const c = await navigator.credentials.get({ publicKey, ...extra });
      if (!c) return null;
      if (c.toJSON) return c.toJSON();
      return {
        id: c.id,
        rawId: toB64(c.rawId),
        type: c.type,
        authenticatorAttachment: c.authenticatorAttachment,
        clientExtensionResults: c.getClientExtensionResults(),
        response: {
          clientDataJSON: toB64(c.response.clientDataJSON),
          authenticatorData: toB64(c.response.authenticatorData),
          signature: toB64(c.response.signature),
          userHandle: c.response.userHandle ? toB64(c.response.userHandle) : undefined,
        },
      };
    },
  };
  setCsrf(me.csrf);
  // branding: the site's own name, logo, accent colour and sign-in message, when the site sets them.
  const brand = me.brand ?? {};
  const siteName = brand.name || location.host;
  // The accent colour: the person's own (Account), else the site's (branding.color), else the default.
  // People signed in through the site's own login have no record here, so theirs stays in this browser.
  const ACCENT_KEY = 'contentment-accent';
  const ownAccent = () => me.accent || (me.external ? localStorage.getItem(ACCENT_KEY) : null) || null;
  const applyAccent = (color) => {
    const root = document.documentElement.style;
    if (!color) {
      for (const p of ['--accent', '--accent-ink', '--accent-soft']) root.removeProperty(p);
      return;
    }
    root.setProperty('--accent', color);
    root.setProperty('--accent-ink', `color-mix(in srgb, ${color} 78%, black)`);
    root.setProperty('--accent-soft', `color-mix(in srgb, ${color} 10%, white)`);
  };
  applyAccent(ownAccent() || brand.color);
  const logo = (title = siteName) =>
    brand.logo
      ? el('img', { className: 'logo picture', src: brand.logo, alt: title })
      : el('div', { className: 'logo', textContent: title.trim().charAt(0).toUpperCase() || 'C', ariaHidden: 'true' });
  const gate = (title, intro, ...kids) => {
    app.className = 'gate';
    app.replaceChildren(
      el(
        'div',
        { className: 'inner' },
        el('div', { className: 'intro' }, logo(), el('h1', { textContent: title }), intro ? el('p', { textContent: intro }) : null),
        ...kids,
      ),
    );
  };

  if (!me.user && me.external) {
    gate(
      'Sign in required',
      'Sign in to the website with an account that can edit content.',
      me.loginUrl
        ? el('div', { className: 'card' }, el('a', { className: 'button primary', href: me.loginUrl, textContent: 'Go to sign in' }))
        : null,
    );
    return;
  }
  const resetToken = /^#reset=([\w-]+)$/.exec(location.hash)?.[1];
  if (!me.user && resetToken) {
    const next = input({ type: 'password', autocomplete: 'new-password', required: true, minLength: pwMin });
    const form = el(
      'form',
      { className: 'card' },
      field(`New password (${pwHint})`, next),
      el('button', { className: 'primary', textContent: 'Set password' }),
      notice,
    );
    form.onsubmit = guard(async () => {
      await api('/password/reset', { method: 'POST', body: { token: resetToken, password: next.value } });
      location.hash = '';
      location.reload();
    });
    gate('Choose a new password', `For ${siteName}`, form);
    next.focus();
    return;
  }
  if (!me.user) {
    const usePasskeys = methods.has('passkey') && passkey.supported;
    const usePassword = methods.has('password');
    const useCode = methods.has('email');
    // "webauthn" lets the browser offer saved passkeys right in the email box.
    const email = input({ type: 'email', autocomplete: usePasskeys ? 'username webauthn' : 'username', required: true });
    const password = input({ type: 'password', autocomplete: 'current-password', required: true });
    // Passkeys: the browser checks the person (fingerprint, face or device PIN), so no email or password is typed.
    let quiet = null;
    const passkeySignIn = async (extra = {}) => {
      const options = await api('/login/passkey/options', { method: 'POST', body: {} });
      const response = await passkey.get(options, extra);
      if (!response) return;
      await api('/login/passkey', { method: 'POST', body: { response }, busy: 'Signing in' });
      location.reload();
    };
    const passkeyButton = usePasskeys
      ? button(
          'Sign in with a passkey',
          guard(async () => {
            quiet?.abort();
            try {
              await passkeySignIn();
            } catch (e) {
              // Closing the browser's own window is not an error worth showing.
              if (e.name === 'NotAllowedError' || e.name === 'AbortError') return;
              throw e;
            }
          }),
        )
      : null;
    const sendCode = async () => {
      if (!email.checkValidity()) {
        email.focus();
        throw new Error('Type your email address first');
      }
      await api('/login/code', { method: 'POST', body: { email: email.value }, busy: 'Sending' });
      codeStep(email.value);
    };
    const form = el(
      'form',
      { className: 'card' },
      ...(me.sso
        ? [
            el('a', { className: 'button', href: `${BASE}/api/sso/start`, textContent: `Sign in with ${me.sso.label}` }),
            el('div', { className: 'or', textContent: 'or' }),
          ]
        : []),
      ...(passkeyButton ? [passkeyButton, el('div', { className: 'or', textContent: 'or' })] : []),
      field('Email', email),
      usePassword ? field('Password', password) : null,
      el('button', { className: 'primary', textContent: usePassword ? 'Sign in' : 'Email me a sign-in code' }),
      usePassword && useCode ? button('Email me a code instead', guard(sendCode)) : null,
      notice,
    );
    const codeStep = (address) => {
      const code = input({ autocomplete: 'one-time-code', inputMode: 'numeric', required: true, maxLength: 12, pattern: '[0-9 ]*' });
      const step = el(
        'form',
        { className: 'card' },
        field('Code', code),
        el('button', { className: 'primary', textContent: 'Continue' }),
        notice,
      );
      step.onsubmit = guard(async () => {
        const r = await api('/login/code/check', { method: 'POST', body: { email: address, code: code.value }, busy: 'Checking' });
        if (!r.needs2fa) return location.reload();
        twoStep(r.ticket);
      });
      const again = el(
        'div',
        { className: 'below' },
        button(
          'Send a new code',
          guard(async () => {
            await api('/login/code', { method: 'POST', body: { email: address } });
            toast('A new code is on its way.');
          }),
        ),
        button('Use another address', () => location.reload()),
      );
      gate('Check your email', `If ${address} has an account, we sent it a 6-digit code. It works for 10 minutes.`, step, again);
      code.focus();
    };
    const twoStep = (ticket) => {
      const code = input({ autocomplete: 'one-time-code', inputMode: 'numeric', required: true, maxLength: 40 });
      const second = el(
        'form',
        { className: 'card' },
        field('Code', code),
        el('button', { className: 'primary', textContent: 'Continue' }),
        notice,
      );
      second.onsubmit = guard(async () => {
        await api('/login/2fa', { method: 'POST', body: { ticket, code: code.value } });
        location.reload();
      });
      gate('Two-step check', 'Enter the 6-digit code from your authenticator app, or a recovery code.', second);
      code.focus();
    };
    form.onsubmit = guard(async () => {
      if (!usePassword) return sendCode();
      const r = await api('/login', { method: 'POST', body: { email: email.value, password: password.value } });
      if (!r.needs2fa) return location.reload();
      twoStep(r.ticket);
    });
    // Single sign-on passed, but this account also uses two-step sign-in.
    const ssoTicket = /^#sso-2fa=([\w.-]+)$/.exec(location.hash)?.[1];
    if (ssoTicket) {
      window.history.replaceState(null, '', location.pathname + location.search);
      twoStep(ssoTicket);
      return;
    }
    const below = el('div', { className: 'below' });
    if (me.canReset) {
      below.append(
        button(
          'Forgot password?',
          guard(async () => {
            if (!email.value) {
              email.focus();
              throw new Error('Type your email above first');
            }
            await api('/password/forgot', { method: 'POST', body: { email: email.value } });
            toast('If that address has an account, an email is on its way.');
          }),
        ),
      );
    }
    const problem = /^#sso-error=([\w-]+)$/.exec(location.hash)?.[1];
    if (problem)
      notice.textContent =
        {
          state: 'That sign-in link was not valid or had already been used. Try again.',
          expired: 'That sign-in took too long. Try again.',
          denied: 'Sign-in was cancelled.',
          failed: 'The sign-in provider could not confirm who you are.',
          mismatch: 'This account is linked to a different sign-in with that provider.',
          unverified: 'Your email address is not verified with the provider.',
          email: 'The provider did not share an email address.',
          'no-account': 'There is no account for you here. Ask an admin to add you.',
          disabled: 'Your account is switched off.',
          admin: 'Admins sign in here with their email and password, not single sign-on.',
        }[problem] ?? 'Sign-in failed.';
    gate(`Sign in to ${siteName}`, brand.message || 'Edit your site’s content.', form, below);
    email.focus();
    // Offer saved passkeys in the email box's suggestions, where the browser can.
    if (usePasskeys && (await PublicKeyCredential.isConditionalMediationAvailable?.())) {
      quiet = new AbortController();
      passkeySignIn({ mediation: 'conditional', signal: quiet.signal }).catch((e) => {
        if (e.name !== 'AbortError' && e.name !== 'NotAllowedError') notice.textContent = e.message;
      });
    }
    return;
  }

  // ---- Signed in ------------------------------------------------------------------------------------
  const role = me.user.role;
  const canPublish = role !== 'editor';
  // Hiding a whole page reaches beyond any one person's limits, so people limited to some content cannot.
  const canHide = canPublish && (role === 'admin' || !me.user.scope);
  const view = el('div');

  function editValue(entry) {
    if (entry.type === 'seo') return editSeo(entry.value, `SEO: ${entry.key}`);
    if (entry.type === 'image') return pickImage(entry.value, { focus: true });
    if (entry.type === 'link') return editLink(entry.value);
    if (entry.type === 'sections') return editSections(entry.value, { embeds: !!me.embeds });
    return modal(`Edit ${entry.key}`, (done) => {
      // Rich HTML from the API is already sanitised by the server.
      const box =
        entry.type === 'rich'
          ? el('div', {
              contentEditable: 'true',
              innerHTML: entry.value,
              style: 'border:1px solid #d4d8df;border-radius:8px;padding:10px 12px;max-height:45vh;overflow:auto;line-height:1.6',
            })
          : el('textarea', { value: entry.value, rows: 6 });
      return [
        box,
        el(
          'div',
          { className: 'row' },
          button('Cancel', () => done(null)),
          button('Save draft', () => done(entry.type === 'rich' ? box.innerHTML : box.value), 'primary'),
        ),
      ];
    });
  }

  const label = (key) => (key === 'seo-default' ? 'Site defaults' : key.startsWith('seo:') ? `/${key.slice(4).replaceAll(':', '/')}` : key);
  const SECTION_NAMES = {
    text: 'text',
    image: 'picture',
    columns: 'columns',
    button: 'button',
    quote: 'quote',
    divider: 'divider',
    html: 'HTML',
  };
  const TYPES = { text: 'Text', rich: 'Formatted text', image: 'Image', link: 'Link', sections: 'Sections', seo: 'Search and sharing' };

  /**
   * Finds the site's pages the way a visitor would: from the home page, the sitemap and the links between pages, read here
   * in the editor's browser (same site, so it sees what visitors see). Scripts on those pages never run: they are parsed only.
   */
  const SCAN_KEY = 'contentment-pages';
  async function scanSite(progress) {
    const MAX = 200;
    const admin = me.admin || `${BASE}/admin`;
    // ownSite: the address comes from Contentment's own sitemap, whose host (seo.siteUrl) can differ from where the
    // dashboard is open (a development server, a staging copy); its path still names one of this site's pages.
    const pathOf = (href, from, ownSite = false) => {
      let u;
      try {
        u = new URL(href, location.origin + from);
      } catch {
        return null;
      }
      if ((!ownSite && u.origin !== location.origin) || !/^https?:$/.test(u.protocol)) return null;
      const p = u.pathname === '/' ? '/' : u.pathname.replace(/\/+$/, '');
      if (p === admin || p.startsWith(`${BASE}/`) || /\.(?!html?$)[a-z0-9]{1,5}$/i.test(p)) return null;
      // Item pages that take ?slug= keep it; every other query string is the same page.
      return /^\?slug=[\w-]+$/.test(u.search) ? p + u.search : p;
    };
    const queue = ['/'];
    try {
      const r = await fetch('/sitemap.xml', { cache: 'no-cache' }); // pages may have been published or archived since
      if (r.ok)
        for (const m of (await r.text()).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g))
          queue.push(pathOf(m[1].replaceAll('&amp;', '&'), '/', true));
    } catch {
      /* no sitemap: links will do */
    }
    // Hidden pages are left out of the sitemap, but are still the site's pages.
    for (const h of await api('/hidden').catch(() => [])) queue.push(h.path);
    const pages = new Map();
    const read = async (path) => {
      const page = { path, title: '', parts: [], links: [], status: 0 };
      pages.set(path, page);
      try {
        const r = await fetch(path, { headers: { accept: 'text/html' }, cache: 'no-cache' });
        page.status = r.status;
        if (r.redirected) page.movedTo = pathOf(r.url, '/');
        if (!r.ok || !(r.headers.get('content-type') ?? '').includes('text/html')) return;
        const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
        page.title = doc.title.trim().slice(0, 200);
        // The page's layout: headings and editable areas in reading order, with lists of collection items folded together.
        const inItem = (n) => n.parentElement?.closest('[data-cms-collection], [data-cms-item], [data-cms-of], template');
        for (const n of doc.body?.querySelectorAll('h1, h2, [data-cms], [data-cms-collection], [data-cms-item], [data-cms-of]') ?? []) {
          if (n.closest('template') || inItem(n)) continue;
          const last = page.parts.at(-1);
          if (n.dataset.cms) {
            const type = n.dataset.cmsType || { IMG: 'image', A: 'link' }[n.tagName] || 'text';
            page.parts.push({
              kind: 'area',
              key: n.dataset.cms,
              type,
              text: n.textContent.trim().replace(/\s+/g, ' ').slice(0, 120),
              alt: n.getAttribute('alt') ?? '',
              // What the page shows before anything is saved, to start editing from in the dashboard. Rich HTML is
              // kept as text here and cleaned (cleanHtml) before it is ever shown.
              fallback:
                type === 'image'
                  ? { src: n.getAttribute('src') ?? '', alt: n.getAttribute('alt') ?? '' }
                  : type === 'link'
                    ? { href: n.getAttribute('href') ?? '', text: n.textContent.trim() }
                    : type === 'rich'
                      ? n.innerHTML.slice(0, 20000)
                      : type === 'text'
                        ? n.textContent.trim().slice(0, 5000)
                        : null,
            });
          } else if (n.dataset.cmsCollection || n.dataset.cmsOf) {
            const name = n.dataset.cmsCollection || n.dataset.cmsOf;
            const count = n.dataset.cmsCollection ? n.querySelectorAll(':scope > :not(template)').length : 1;
            if (n.dataset.cmsOf && last?.kind === 'list' && last.name === name && !last.own) last.count++;
            else page.parts.push({ kind: 'list', name, count, own: !!n.dataset.cmsCollection });
          } else if (n.dataset.cmsItem) page.parts.push({ kind: 'item', name: n.dataset.cmsItem });
          else if (n.textContent.trim())
            page.parts.push({ kind: 'heading', level: n.tagName, text: n.textContent.trim().replace(/\s+/g, ' ').slice(0, 120) });
        }
        const links = new Set();
        for (const a of doc.querySelectorAll('a[href]')) {
          const p = pathOf(a.getAttribute('href'), path);
          if (p && p !== path) links.add(p);
        }
        page.links = [...links];
        queue.push(...page.links);
      } catch {
        page.status = page.status || -1;
      }
    };
    const worker = async () => {
      while (pages.size < MAX) {
        const next = queue.shift();
        if (next === undefined) {
          if (busy === 0) return;
          await new Promise((r) => setTimeout(r, 50));
          continue;
        }
        if (!next || pages.has(next)) continue;
        busy++;
        await read(next);
        busy--;
        progress(pages.size);
      }
    };
    let busy = 0;
    await Promise.all([worker(), worker(), worker(), worker()]);
    const result = { at: Date.now(), capped: pages.size >= MAX, pages: [...pages.values()] };
    try {
      sessionStorage.setItem(SCAN_KEY, JSON.stringify(result));
    } catch {
      /* too big to keep: scan again next time */
    }
    return result;
  }

  // Pages: the site's pages as a tree (nested by address) or as a map of the links between them, with the chosen page's
  // layout, links and buttons beside either view. What is shown is kept between visits to the screen.
  const mediaUi = { sort: 'new', kind: 'all', search: '', selected: new Set(), open: null };
  const pagesUi = {
    mode: 'tree',
    selected: '/',
    filter: 'all',
    search: '',
    open: new Set(['/']),
    items: true,
    view: null,
    lastClick: null,
  };

  async function pagesView(rescan = false) {
    let scan;
    try {
      scan = rescan ? null : JSON.parse(sessionStorage.getItem(SCAN_KEY));
    } catch {
      /* unreadable: scan again */
    }
    if (!scan) {
      const note = el('p', { className: 'muted', textContent: 'Reading your site’s pages…' });
      view.replaceChildren(head('Pages', 'Every page of your site, what can be edited on it and how the pages link to each other.'), note);
      scan = await scanSite((n) => (note.textContent = `Reading your site’s pages… ${n} found`));
    }
    const entries = new Map((await api('/entries')).map((e) => [e.key, e]));
    const site = sitePages(scan, entries);
    // Pages Contentment serves itself (the pages option), made and archived here.
    const madeIn = collections.find((c) => c.served);
    const made = madeIn ? await allItems(madeIn) : [];
    site.made = new Map(made.filter((i) => i.status !== 'unpublished').map((i) => [valueOf(i).path, i]));
    site.madeIn = madeIn;
    const hidden = new Map((await api('/hidden').catch(() => [])).map((h) => [h.path, h]));
    for (const p of site.pages) p.hidden = hidden.get(p.path) ?? null;
    for (const p of site.pages) p.made = site.made.get(p.path) ?? null;
    if (!site.byPath.has(pagesUi.selected)) pagesUi.selected = site.pages[0]?.path ?? '/';

    const counts = {
      all: site.pages.length,
      draft: site.pages.filter((p) => p.waiting).length,
      orphan: site.pages.filter((p) => p.orphan).length,
      broken: site.broken.length,
    };
    const body = el('div', { className: 'pages-body' });
    const side = el('aside', { className: 'card page-detail', ariaLabel: 'Chosen page' });
    const grip = detailGrip(body, side);
    const draw = () => {
      body.replaceChildren(pagesUi.mode === 'map' ? linksMap(site, choose) : pageTree(site, choose), side);
      side.replaceChildren(grip, ...pageDetail(site, site.byPath.get(pagesUi.selected), choose));
    };
    // Choosing a page redraws the panel, and the chosen row or dot.
    const choose = (path, redraw = true) => {
      pagesUi.selected = path;
      if (redraw) draw();
      else side.replaceChildren(grip, ...pageDetail(site, site.byPath.get(path), choose));
    };

    const seg = (mode, label, ic) => {
      const b = el('button', { type: 'button' }, icon(ic, 16), label);
      b.setAttribute('aria-pressed', String(pagesUi.mode === mode));
      b.onclick = () => {
        pagesUi.mode = mode;
        view.replaceChildren(...build());
      };
      return b;
    };
    const search = input({ type: 'search', placeholder: 'Search pages', ariaLabel: 'Search pages', value: pagesUi.search });
    search.oninput = () => {
      pagesUi.search = search.value;
      pagesUi.view = null;
      draw();
    };
    const chip = (key, label) => {
      const b = el(
        'button',
        { type: 'button', className: 'chip' },
        label,
        ' ',
        el('span', { className: 'count', textContent: String(counts[key]) }),
      );
      b.setAttribute('aria-pressed', String(pagesUi.filter === key));
      b.onclick = () => {
        pagesUi.filter = key;
        pagesUi.view = null;
        view.replaceChildren(...build());
      };
      return b;
    };
    const itemsToggle = () => {
      const box = el('input', { type: 'checkbox', checked: pagesUi.items });
      box.onchange = () => {
        pagesUi.items = box.checked;
        pagesUi.view = null;
        draw();
      };
      return el('label', { className: 'check' }, box, 'Show item pages');
    };
    const build = () => {
      const switcher = el(
        'div',
        { className: 'seg', role: 'group', ariaLabel: 'View' },
        seg('tree', 'Tree', 'tree'),
        seg('map', 'Links map', 'graph'),
      );
      const again = button(
        '',
        guard(async () => {
          view.replaceChildren(...(await pagesView(true)));
        }),
      );
      again.append(icon('refresh', 16), 'Scan again');
      draw();
      const newPage = madeIn
        ? (() => {
            const b = button(
              '',
              guard(() => openItem(madeIn, null)),
              'primary',
            );
            b.append(icon('plus', 16), 'New page');
            return b;
          })()
        : null;
      return [
        head(
          'Pages',
          `${counts.all} ${counts.all === 1 ? 'page' : 'pages'}, found by following your site’s links${scan.capped ? ' (stopped at 200)' : ''}. Read ${ago(new Date(scan.at).toISOString())}.`,
          switcher,
          again,
          newPage,
        ),
        made.length ? madePages(made, madeIn, () => pagesView().then((v) => view.replaceChildren(...v))) : null,
        el(
          'div',
          { className: 'toolbar' },
          search,
          chip('all', 'All'),
          chip('draft', 'Not published'),
          chip('orphan', 'Nothing links here'),
          chip('broken', 'Broken links'),
          pagesUi.mode === 'map' ? itemsToggle() : null,
        ),
        pagesUi.filter === 'broken' ? brokenLinks(site, choose) : body,
      ].filter(Boolean);
    };
    return build();
  }

  /** The handle on the page panel's left edge that makes it wider or narrower. The width is kept on this device. */
  function detailGrip(body, side) {
    const KEY = 'contentment:pagesPanel';
    const set = (w) => {
      const max = Math.max(320, body.getBoundingClientRect().width - 360);
      const v = Math.round(Math.min(max, Math.max(280, w)));
      body.style.setProperty('--detail-w', `${v}px`);
      grip.setAttribute('aria-valuenow', String(v));
      localStorage.setItem(KEY, String(v));
    };
    const grip = el('div', {
      className: 'detail-grip',
      role: 'separator',
      tabIndex: 0,
      ariaLabel: 'Panel width',
      title: 'Drag to resize; double-click to reset',
    });
    grip.setAttribute('aria-orientation', 'vertical');
    grip.setAttribute('aria-valuemin', '280');
    const saved = Number(localStorage.getItem(KEY));
    if (saved) body.style.setProperty('--detail-w', `${saved}px`);
    // A focusable separator needs its current value from the start: the panel's width once it is on screen.
    grip.setAttribute('aria-valuenow', String(saved || 360));
    requestAnimationFrame(() => {
      const w = Math.round(side.getBoundingClientRect().width);
      if (w) grip.setAttribute('aria-valuenow', String(w));
    });
    grip.onpointerdown = (e) => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      grip.classList.add('on');
      const right = side.getBoundingClientRect().right;
      grip.onpointermove = (m) => set(right - m.clientX);
      grip.onpointerup = () => {
        grip.classList.remove('on');
        grip.onpointermove = grip.onpointerup = null;
      };
    };
    grip.onkeydown = (e) => {
      const step = e.shiftKey ? 80 : 20;
      if (e.key === 'ArrowLeft') set(side.getBoundingClientRect().width + step);
      else if (e.key === 'ArrowRight') set(side.getBoundingClientRect().width - step);
      else return;
      e.preventDefault();
    };
    grip.ondblclick = () => {
      localStorage.removeItem(KEY);
      body.style.removeProperty('--detail-w');
    };
    return grip;
  }

  /**
   * The site's own pages (its code or files) cannot be deleted here, but publishers can hide them: visitors then get
   * "page not found" there, while signed-in editors still see the page.
   */
  function hideControls(p) {
    const note = (text) => el('p', { className: 'muted small', textContent: text });
    if (p.hidden)
      return el(
        'div',
        {},
        note('Hidden: visitors get “page not found” here and it is left out of the sitemap. You still see it because you are signed in.'),
        canHide
          ? el(
              'div',
              { className: 'actions' },
              button(
                'Show again',
                guard(async () => {
                  await api('/hidden/' + p.hidden.id, { method: 'DELETE' });
                  toast('Visitors can see this page again.');
                  await redrawPages();
                }),
              ),
            )
          : null,
      );
    if (!canHide || p.path === '/' || p.path.includes('?')) return null;
    return el(
      'div',
      {},
      el(
        'div',
        { className: 'actions' },
        button(
          'Hide from visitors',
          guard(async () => {
            const ok = await confirmBox(
              `Hide ${p.path} from visitors? They get “page not found” there until you show it again. The page itself is not changed, and links to it from other pages stay.`,
              'Hide',
            );
            if (!ok) return;
            await api('/hidden', { method: 'POST', body: { path: p.path } });
            toast('Hidden from visitors.');
            await redrawPages();
          }),
        ),
      ),
      note('This page is part of your site’s code, so it cannot be deleted here, but you can hide it.'),
    );
  }

  /**
   * Media viewer: the file at full size over the dashboard. Pictures fit the window, or show at their real size
   * (click or Z); the arrow keys step through the other files; Escape closes. PDFs are served as downloads for safety,
   * so they get their details and a download button.
   */
  function viewMedia(list, start) {
    let at = Math.max(0, list.indexOf(start));
    let actual = false;
    const d = el('dialog', { className: 'viewer', ariaLabel: 'File viewer' });
    const stage = el('div', { className: 'stage' });
    const caption = el('div', { className: 'caption' });
    const close = () => {
      d.close();
      d.remove();
    };
    const step = (by) => {
      at = (at + by + list.length) % list.length;
      actual = false;
      draw();
    };
    const tool = (label, fn, text) => {
      const b = el('button', { type: 'button', ariaLabel: label, title: label, textContent: text });
      b.onclick = fn;
      return b;
    };
    const sizeTool = tool('Fit / real size (Z)', () => ((actual = !actual), draw()), '⤢');
    const draw = () => {
      const m = list[at];
      sizeTool.hidden = !m.mime.startsWith('image/');
      stage.classList.toggle('actual', actual);
      if (m.mime.startsWith('image/')) {
        const img = el('img', { src: m.url, alt: m.alt || m.name });
        img.onclick = () => {
          actual = !actual;
          draw();
        };
        stage.replaceChildren(img);
      } else if (m.mime.startsWith('video/')) {
        stage.replaceChildren(el('video', { src: m.url, controls: true, preload: 'metadata', ariaLabel: m.name }));
      } else if (m.mime.startsWith('text/')) {
        stage.replaceChildren(el('p', { className: 'muted', textContent: 'Opening…' }));
        showText(m, stage, () => list[at] === m).catch((e) => stage.replaceChildren(el('p', { textContent: e.message })));
      } else
        stage.replaceChildren(
          el(
            'div',
            { className: 'file' },
            el('strong', { textContent: 'PDF' }),
            el('p', { textContent: 'PDFs open as a download, so nothing in them can run inside your site.' }),
            el('a', { className: 'button primary', href: m.url, download: m.name, textContent: 'Download' }),
          ),
        );
      caption.replaceChildren(
        el('strong', { textContent: m.name }),
        el('span', {
          textContent: [
            m.width && `${m.width} × ${m.height} px`,
            `${Math.max(1, Math.round(m.size / 1024))} KB`,
            list.length > 1 && `${at + 1} of ${list.length}`,
          ]
            .filter(Boolean)
            .join(' · '),
        }),
      );
    };
    d.append(
      stage,
      el(
        'div',
        { className: 'viewer-bar' },
        caption,
        el(
          'span',
          { className: 'tools' },
          list.length > 1 ? tool('Previous (←)', () => step(-1), '←') : null,
          list.length > 1 ? tool('Next (→)', () => step(1), '→') : null,
          sizeTool,
          tool('Close (Esc)', close, '✕'),
        ),
      ),
    );
    d.addEventListener('cancel', (e) => {
      e.preventDefault();
      close();
    });
    d.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else if ((e.key === 'z' || e.key === 'Z') && list[at].mime.startsWith('image/')) ((actual = !actual), draw());
      else return;
      e.preventDefault();
    });
    // A click on the dark area around the file closes it.
    d.addEventListener('click', (e) => e.target === d && close());
    draw();
    document.body.append(d);
    d.showModal();
  }

  // ---- Text files in the viewer: shown as text, a table or formatted Markdown, always built from text nodes ------
  const TEXT_LIMIT = 2 * 1024 * 1024; // characters shown; longer files say they were cut

  /** Shows a text file in the viewer. still() says whether the viewer still shows this file. */
  async function showText(m, stage, still) {
    const r = await fetch(m.url, { credentials: 'same-origin' });
    if (!r.ok) throw new Error('Could not open this file');
    let text = await r.text();
    const cut = text.length > TEXT_LIMIT;
    if (cut) text = text.slice(0, TEXT_LIMIT);
    if (!still()) return;
    const doc = el('div', { className: 'doc' });
    const note = (t) => el('p', { className: 'doc-note', textContent: t });
    if (m.mime === 'text/csv') {
      const { rows, more } = parseCsv(text, 1000);
      const width = Math.max(0, ...rows.map((r) => r.length));
      const [first = [], ...rest] = rows;
      doc.append(
        el(
          'div',
          { className: 'doc-table' },
          el(
            'table',
            {},
            el('thead', {}, el('tr', {}, ...Array.from({ length: width }, (_, i) => el('th', { textContent: first[i] ?? '' })))),
            el(
              'tbody',
              {},
              ...rest.map((r) => el('tr', {}, ...Array.from({ length: width }, (_, i) => el('td', { textContent: r[i] ?? '' })))),
            ),
          ),
        ),
      );
      if (more || cut) doc.append(note('Only the first 1,000 rows are shown. Download the file to see all of it.'));
    } else if (m.mime === 'text/markdown') {
      const formatted = el('div', { className: 'md' }, ...markdownNodes(text));
      const plain = el('pre', { textContent: text, hidden: true });
      const toggle = el('button', { type: 'button', className: 'doc-toggle', textContent: 'Show as plain text' });
      toggle.onclick = () => {
        plain.hidden = !plain.hidden;
        formatted.hidden = !plain.hidden;
        toggle.textContent = plain.hidden ? 'Show as plain text' : 'Show formatted';
      };
      doc.append(toggle, formatted, plain);
      if (cut) doc.append(note('The file is long: only its start is shown.'));
    } else {
      doc.append(el('pre', { textContent: text }));
      if (cut) doc.append(note('The file is long: only its start is shown.'));
    }
    stage.replaceChildren(doc);
  }

  /** CSV (comma, semicolon or tab separated, with "quoted" cells) as rows of cells, at most max rows. */
  function parseCsv(text, max) {
    const head = text.split('\n', 1)[0];
    const sep = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') cell += c;
        else if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else if (c === '"' && cell === '') quoted = true;
      else if (c === sep) {
        row.push(cell);
        cell = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
        if (rows.length >= max) return { rows, more: i < text.length - 1 };
      } else cell += c;
    }
    if (cell || row.length) rows.push([...row, cell]);
    return { rows, more: false };
  }

  /**
   * Markdown as page elements: headings, paragraphs, lists, quotes, code, rules, **bold**, *italic*, `code` and
   * [links](https://…). Everything is made with text nodes, so HTML in the file shows as text and never runs; links
   * are kept only for web, mail, page and #anchor addresses.
   */
  function markdownNodes(text) {
    const inline = (s) => {
      const nodes = [];
      const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(\[([^\]]+)\]\(([^)\s]+)\))/g;
      let last = 0;
      for (let m; (m = re.exec(s)); last = re.lastIndex) {
        if (m.index > last) nodes.push(document.createTextNode(s.slice(last, m.index)));
        if (m[1]) nodes.push(el('code', { textContent: m[1].slice(1, -1) }));
        else if (m[2]) nodes.push(el('strong', { textContent: m[2].slice(2, -2) }));
        else if (m[3]) nodes.push(el('em', { textContent: m[3].slice(1, -1) }));
        else if (/^(https?:|mailto:|\/(?!\/)|#)/i.test(m[6]))
          nodes.push(el('a', { textContent: m[5], href: m[6], target: '_blank', rel: 'noopener noreferrer' }));
        else nodes.push(document.createTextNode(m[0]));
      }
      if (last < s.length) nodes.push(document.createTextNode(s.slice(last)));
      return nodes;
    };
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const LIST = /^\s*(?:[-*+]|\d+[.)])\s+/;
    const BLOCK = /^(?:#{1,6}\s|```|>|\s*(?:[-*+]|\d+[.)])\s)/;
    const out = [];
    for (let i = 0; i < lines.length;) {
      const line = lines[i];
      const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
      if (/^```/.test(line)) {
        const code = [];
        for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
        i++;
        out.push(el('pre', {}, el('code', { textContent: code.join('\n') })));
      } else if (heading) {
        out.push(el(`h${Math.min(6, heading[1].length + 1)}`, {}, ...inline(heading[2])));
        i++;
      } else if (LIST.test(line)) {
        const list = el(/^\s*\d/.test(line) ? 'ol' : 'ul');
        for (; i < lines.length && LIST.test(lines[i]); i++) list.append(el('li', {}, ...inline(lines[i].replace(LIST, ''))));
        out.push(list);
      } else if (/^>/.test(line)) {
        const quote = [];
        for (; i < lines.length && /^>/.test(lines[i]); i++) quote.push(lines[i].replace(/^>\s?/, ''));
        out.push(el('blockquote', {}, ...inline(quote.join(' '))));
      } else if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
        out.push(el('hr'));
        i++;
      } else if (!line.trim()) i++;
      else {
        const para = [];
        for (; i < lines.length && lines[i].trim() && !BLOCK.test(lines[i]); i++) para.push(lines[i]);
        if (!para.length) para.push(lines[i++]);
        out.push(el('p', {}, ...inline(para.join(' '))));
      }
    }
    return out;
  }

  /** Draws the Pages screen again after a page was archived or deleted. */
  const redrawPages = async () => view.replaceChildren(...(await pagesView()));

  /** Every item of a collection (a page of 25 at a time). */
  async function allItems(c) {
    const out = [];
    for (let offset = 0; offset < 1000; offset += 25) {
      const { items, total } = await api(`/collections/${c.name}/items?offset=${offset}`);
      out.push(...items);
      if (out.length >= total || !items.length) break;
    }
    return out;
  }

  /** The pages made in the dashboard, with their status and buttons to edit, view, archive or delete each. */
  function madePages(made, c, again) {
    const row = (item) => {
      const live = item.status !== 'unpublished';
      return el(
        'li',
        {},
        el(
          'span',
          { className: 'grow' },
          el('strong', { textContent: titleOf(c, valueOf(item)) }),
          ' ',
          el('code', { className: 'muted', textContent: valueOf(item).path || '(no address)' }),
          ' ',
          live ? statusBadge(item) : badge('Not on the site', 'muted'),
          ...translationBadges(item).flatMap((b) => [' ', b]),
        ),
        button(
          'Edit',
          guard(() => openItem(c, item.id)),
        ),
        live && valueOf(item).path
          ? el('a', { className: 'button', href: valueOf(item).path, target: '_blank', rel: 'noopener' }, 'View ', icon('ext', 14))
          : null,
        canPublish && (live || item.scheduled.length)
          ? button(
              'Archive',
              guard(async () => (await archive(c, item)) && again()),
            )
          : null,
        button(
          'Delete',
          guard(async () => (await removeItem(c, item)) && again()),
          'danger',
        ),
      );
    };
    return el(
      'section',
      { className: 'card made-pages' },
      el('h2', { textContent: 'Pages made here' }),
      el('p', {
        className: 'muted',
        textContent:
          'Each one appears on the site at its own address once published. Archived pages are kept here but not shown on the site.',
      }),
      el('ul', { className: 'plain' }, ...made.sort((a, b) => (valueOf(a).path ?? '').localeCompare(valueOf(b).path ?? '')).map(row)),
    );
  }

  /** Pages from a scan, with their place in the tree, their links both ways and what waits to be published. */
  function sitePages(scan, entries) {
    const pages = scan.pages.filter((p) => p.status === 200 && !p.movedTo).sort((a, b) => a.path.localeCompare(b.path));
    const byPath = new Map(pages.map((p) => [p.path, { ...p }]));
    const from = new Map();
    for (const p of pages) for (const l of p.links) if (byPath.has(l)) from.set(l, [...(from.get(l) ?? []), p.path]);
    const shared = commonSuffix(pages.map((p) => p.title));
    const parentPath = (path) => {
      let p = path.includes('?') ? path.split('?')[0] : path.replace(/\/[^/]*$/, '') || '/';
      while (p !== '/' && !byPath.has(p)) p = p.replace(/\/[^/]*$/, '') || '/';
      // Top-level pages (/about) sit beside Home rather than under it; only /?x=1 style pages belong to Home.
      if (p === '/' && !path.startsWith('/?')) return null;
      return path === '/' || !byPath.has(p) || p === path ? null : p;
    };
    for (const p of byPath.values()) {
      const keys = [...new Set(p.parts.filter((x) => x.kind === 'area').map((x) => x.key))];
      p.name = p.path === '/' ? 'Home' : (shared && p.title.endsWith(shared) ? p.title.slice(0, -shared.length) : p.title).trim() || p.path;
      p.keys = keys;
      p.waiting = keys.filter((k) => entries.get(k)?.mine).length; // your own drafts on this page
      p.from = from.get(p.path) ?? [];
      p.to = p.links.filter((l) => byPath.has(l));
      p.orphan = p.path !== '/' && !p.from.length;
      p.parent = parentPath(p.path);
      p.children = [];
      p.lists = [...new Set(p.parts.filter((x) => x.kind === 'list' || x.kind === 'item').map((x) => x.name))];
      p.itemOf = p.parts.find((x) => x.kind === 'item')?.name ?? null;
    }
    for (const p of byPath.values()) if (p.parent) byPath.get(p.parent).children.push(p);
    // Areas on most pages (a header or footer) are shown once, folded, in each page's layout.
    const onPages = new Map();
    for (const p of byPath.values()) for (const k of p.keys) onPages.set(k, (onPages.get(k) ?? 0) + 1);
    const everywhere = new Set([...onPages].filter(([, n]) => n >= Math.max(3, byPath.size * 0.6)).map(([k]) => k));
    // Four or more pages under one address with no pages of their own are usually one per collection item: grouped.
    for (const p of byPath.values()) {
      const leaves = p.children.filter((c) => !c.children.length);
      p.group = leaves.length >= 4 ? leaves : [];
      for (const c of p.group) c.grouped = true;
    }
    const broken = scan.pages
      .filter((p) => p.status !== 200 && !p.movedTo)
      .map((b) => ({ ...b, from: from.get(b.path) ?? scan.pages.filter((p) => p.links?.includes(b.path)).map((p) => p.path) }));
    return { pages: [...byPath.values()], byPath, roots: [...byPath.values()].filter((p) => !p.parent), broken, entries, everywhere };
  }
  /** " | Hollowmere Animal Rescue": the end most page titles share, left out of their names. */
  function commonSuffix(titles) {
    const ends = new Map();
    for (const t of titles)
      for (const m of (t ?? '').matchAll(/\s[|–—·-]\s/g)) {
        const end = t.slice(m.index);
        ends.set(end, (ends.get(end) ?? 0) + 1);
      }
    // The most shared ending; between equally shared ones, the longest.
    const [best, n] = [...ends].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0] ?? [];
    return n >= 2 ? best : '';
  }
  const collectionLabel = (name) => collections.find((c) => c.name === name)?.label ?? name;

  function matches(p) {
    const q = pagesUi.search.trim().toLowerCase();
    if (q && !`${p.name} ${p.path}`.toLowerCase().includes(q)) return false;
    if (pagesUi.filter === 'draft') return p.waiting > 0;
    if (pagesUi.filter === 'orphan') return p.orphan;
    return true;
  }
  const pageBadges = (p) => [
    p.hidden ? badge('Hidden from visitors', 'warn') : null,
    p.waiting ? badge(`${p.waiting} not published`, 'warn') : null,
    p.orphan ? badge('Nothing links here', 'muted') : null,
    ...p.lists.filter((n) => !p.itemOf || n !== p.itemOf).map((n) => badge(`Lists ${collectionLabel(n)}`, 'info')),
  ];
  // Every page can be edited on the page itself; the panel beside the tree also offers editing here.
  const editLinkFor = (p) =>
    el(
      'a',
      { className: 'button icon', href: `${p.path}#cms-edit`, ariaLabel: `Edit ${p.name} on the page`, title: 'Edit on page' },
      icon('edit', 16),
    );

  /** Formatted text read from a page, reduced to plain formatting before it is shown in an editor. */
  function cleanHtml(raw) {
    const KEEP = new Set(['P', 'H2', 'H3', 'H4', 'STRONG', 'B', 'EM', 'I', 'U', 'A', 'UL', 'OL', 'LI', 'BR', 'BLOCKQUOTE']);
    const out = document.createElement('div');
    const copy = (from, to) => {
      for (const n of from.childNodes) {
        if (n.nodeType === 3) to.append(n.textContent);
        else if (n.nodeType === 1) {
          if (!KEEP.has(n.tagName)) {
            if (!['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT'].includes(n.tagName)) copy(n, to);
            continue;
          }
          const c = document.createElement(n.tagName.toLowerCase());
          const href = n.tagName === 'A' ? n.getAttribute('href') : null;
          if (href && /^(https?:|mailto:|\/(?!\/)|#)/i.test(href)) c.setAttribute('href', href);
          copy(n, c);
          to.append(c);
        }
      }
    };
    copy(new DOMParser().parseFromString(String(raw ?? ''), 'text/html').body, out);
    return out.innerHTML;
  }

  /** Edits each area of one of the site's own pages here, as a list, rather than on the page. */
  async function editPageHere(site, p) {
    const parts = [...new Map(p.parts.filter((x) => x.kind === 'area').map((x) => [x.key, x])).values()];
    let changed = false;
    await modal(`Edit ${p.name}`, (done) => {
      // The dialog is drawn outside the dashboard's stylesheet, so its rows carry their own styles.
      const list = el('div', {
        style: 'display:flex;flex-direction:column;gap:6px;max-height:60vh;overflow:auto;margin:8px 0 12px;min-width:min(560px,80vw)',
      });
      const draw = () =>
        list.replaceChildren(
          ...parts.map((part) => {
            const e = site.entries.get(part.key);
            const type = e?.type ?? part.type;
            const value = e && e.value !== null ? e.value : type === 'rich' ? cleanHtml(part.fallback) : part.fallback;
            const shown = type === 'image' ? `Picture: ${value?.alt || 'no description'}` : preview(type, value) || part.text || '(empty)';
            const action =
              value === null || value === undefined
                ? el('a', { className: 'button', href: `${p.path}#cms-edit` }, 'Edit on page')
                : button(
                    'Edit',
                    guard(async () => {
                      const next = await editValue({ key: part.key, type, value });
                      if (next === null || next === undefined) return;
                      const saved = await api(`/entries/${encodeURIComponent(part.key)}`, {
                        method: 'PUT',
                        body: { type, value: next, rev: e?.rev ?? 0 },
                      });
                      site.entries.set(part.key, saved);
                      changed = true;
                      toast('Draft saved.');
                      draw();
                    }),
                  );
            return el(
              'div',
              { style: 'display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid #e3e6eb;border-radius:8px' },
              el(
                'span',
                { style: 'flex:1;min-width:0;display:flex;flex-direction:column;gap:2px' },
                el('strong', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500', textContent: shown }),
                el('small', {
                  style: 'color:#6b7280',
                  textContent: `${TYPES[type] ?? type}${site.everywhere.has(part.key) ? ' · on most pages' : ''}`,
                }),
              ),
              e?.mine ? statusBadge(e) : null,
              action,
            );
          }),
        );
      draw();
      return [
        el('p', {
          className: 'muted',
          textContent: 'Changes are saved as your drafts. Publish them on the Text content screen or on the page.',
        }),
        parts.length ? list : el('p', { className: 'muted', textContent: 'Nothing on this page can be edited.' }),
        el(
          'div',
          { className: 'row' },
          button('Done', () => done(true), 'primary'),
        ),
      ];
    });
    if (changed) await redrawPages();
  }

  function pageTree(site, choose) {
    const box = el('section', { className: 'card page-tree', ariaLabel: 'Pages as a tree' });
    const filtered = pagesUi.search.trim() || pagesUi.filter !== 'all';
    const rows = [];
    const rowFor = (p, depth, { name = p.name, path = p.path, meta, toggle, group } = {}) => {
      const r = el('div', { className: 'pg-row' });
      r.style.setProperty('--depth', depth);
      if (!group && p.path === pagesUi.selected) r.setAttribute('aria-current', 'true');
      const pick = el(
        'button',
        { type: 'button', className: 'pg-name' },
        icon(group ? 'list' : 'pages', 16),
        el('strong', { textContent: name }),
        el('code', { textContent: path }),
        ...(group ? [] : pageBadges(p)),
      );
      pick.onclick = group ? () => toggle?.() : () => choose(p.path);
      r.append(
        toggle
          ? openButton(toggle, group ? pagesUi.open.has(`group:${p.path}`) : pagesUi.open.has(p.path), name)
          : el('span', { className: 'pg-spacer' }),
        pick,
        el('span', { className: 'pg-meta', textContent: meta ?? `${p.keys.length} editable · linked from ${p.from.length}` }),
        group ? el('span', { className: 'pg-spacer wide' }) : editLinkFor(p),
      );
      rows.push(r);
    };
    const openButton = (toggle, open, name) => {
      const b = el(
        'button',
        { type: 'button', className: 'pg-toggle', ariaLabel: `${open ? 'Close' : 'Open'} ${name}` },
        icon(open ? 'down' : 'chev', 16),
      );
      b.setAttribute('aria-expanded', String(open));
      b.onclick = toggle;
      return b;
    };
    const flip = (key) => () => {
      if (pagesUi.open.has(key)) pagesUi.open.delete(key);
      else pagesUi.open.add(key);
      box.replaceWith(pageTree(site, choose));
    };
    const walk = (p, depth) => {
      // Sections first, then single pages (item pages last), each in address order.
      const kids = [...p.children].sort((a, b) => Number(!!a.grouped) - Number(!!b.grouped) || a.path.localeCompare(b.path));
      rowFor(p, depth, { toggle: kids.length ? flip(p.path) : null });
      if (!kids.length || !pagesUi.open.has(p.path)) return;
      for (const c of kids) walk(c, depth + 1);
    };
    if (filtered) for (const p of site.pages.filter(matches)) rowFor(p, 0);
    else for (const r of site.roots) walk(r, 0);
    const all = (open) => () => {
      pagesUi.open = new Set(open ? site.pages.flatMap((p) => [p.path, `group:${p.path}`]) : []);
      box.replaceWith(pageTree(site, choose));
    };
    const linkButton = (label, fn) => {
      const b = el('button', { type: 'button', className: 'linklike', textContent: label });
      b.onclick = fn;
      return b;
    };
    box.append(
      el(
        'div',
        { className: 'pg-bar' },
        el('span', {
          textContent: filtered ? `${rows.length} matching ${rows.length === 1 ? 'page' : 'pages'}` : 'Nested by address.',
        }),
        filtered ? null : el('span', { className: 'actions' }, linkButton('Open all', all(true)), linkButton('Close all', all(false))),
      ),
      ...(rows.length ? rows : [el('p', { className: 'muted pad', textContent: 'No page matches.' })]),
    );
    return box;
  }

  /** The links map: Home in the middle, sections around it and their pages around them, lines for links. */
  function linksMap(site, choose) {
    const NS = 'http://www.w3.org/2000/svg';
    const svgEl = (tag, attrs = {}, ...kids) => {
      const n = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      n.append(...kids.filter(Boolean));
      return n;
    };
    const shown = site.pages.filter((p) => (pagesUi.items || !p.grouped) && matches(p));
    const visible = new Set(shown.map((p) => p.path));
    // Place pages: one in the middle, its children on a ring, theirs on arcs beyond.
    const pos = new Map();
    const center = site.byPath.get('/') && visible.has('/') ? site.byPath.get('/') : shown[0];
    const W = 1000;
    const H = 760;
    if (center) pos.set(center.path, { x: W / 2, y: H / 2, a: 0, level: 0 });
    const firstRing = shown.filter((p) => p !== center && (p.parent === center?.path || !p.parent || !visible.has(p.parent)));
    const weight = (p) => 1 + p.children.filter((c) => visible.has(c.path)).length * 0.35;
    const total = firstRing.reduce((n, p) => n + weight(p), 0) || 1;
    const R1 = firstRing.length > 12 ? 250 : 200;
    let at = -Math.PI / 2;
    for (const p of firstRing) {
      const span = (weight(p) / total) * Math.PI * 2;
      const a = at + span / 2;
      at += span;
      pos.set(p.path, { x: W / 2 + R1 * Math.cos(a), y: H / 2 + R1 * Math.sin(a), a, span, level: 1 });
    }
    const placeKids = (p, level) => {
      const me = pos.get(p.path);
      const kids = p.children.filter((c) => visible.has(c.path) && !pos.has(c.path));
      if (!kids.length) return;
      const spread = Math.min(Math.PI * 1.1, Math.max(0.6, (me.span ?? 1) * 0.95, kids.length * 0.2));
      const r = 70 + Math.min(60, kids.length * 4);
      kids.forEach((c, i) => {
        const t = kids.length === 1 ? 0 : -spread / 2 + (i * spread) / (kids.length - 1);
        const a = me.a + t;
        pos.set(c.path, { x: me.x + r * Math.cos(a), y: me.y + r * Math.sin(a), a, span: spread / kids.length, level });
        placeKids(c, level + 1);
      });
    };
    for (const p of firstRing) placeKids(p, 2);
    // Anything not placed yet (deeper than the tree reaches) goes on an outer ring.
    const rest = shown.filter((p) => !pos.has(p.path));
    rest.forEach((p, i) => {
      const a = (i / rest.length) * Math.PI * 2;
      pos.set(p.path, { x: W / 2 + (R1 + 230) * Math.cos(a), y: H / 2 + (R1 + 230) * Math.sin(a), a, level: 3 });
    });

    const sel = pagesUi.selected;
    const near = new Set([sel, ...(site.byPath.get(sel)?.to ?? []), ...(site.byPath.get(sel)?.from ?? [])]);
    // Menu links (to pages most pages link to) would join everything to everything: drawn only for the chosen page.
    const menu = new Set(site.pages.filter((p) => p.from.length >= Math.max(3, site.pages.length * 0.6)).map((p) => p.path));
    const size = (p) => (p === center ? 26 : pos.get(p.path).level === 1 ? 15 : 7) + Math.min(6, Math.sqrt(p.from.length));
    const lines = svgEl('g');
    const hot = svgEl('g');
    const pairs = new Map();
    for (const p of shown)
      for (const l of p.to) {
        if (!visible.has(l) || l === p.path) continue;
        const [x, y] = [p.path, l].sort();
        const pair = pairs.get(`${x}\n${y}`) ?? { x, y, xy: false, yx: false };
        if (p.path === x) pair.xy = true;
        else pair.yx = true;
        pairs.set(`${x}\n${y}`, pair);
      }
    // Other links are plain, straight and quiet. The chosen page's links are coloured by direction (out: it links
    // there; in: that page links to it) with a small chevron halfway along, so nothing piles up at the dots. A link
    // both ways is two gently curved lines, one each way, bending apart.
    const edge = (from, to, bend, cls, head) => {
      const a = pos.get(from);
      const b = pos.get(to);
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const ra = size(site.byPath.get(from)) + 3;
      const rb = size(site.byPath.get(to)) + 3;
      if (d <= ra + rb + 4) return null;
      // The curve's control point sits off the middle, to one side of the direction of travel.
      const cx = (a.x + b.x) / 2 - ((b.y - a.y) / d) * bend * d;
      const cy = (a.y + b.y) / 2 + ((b.x - a.x) / d) * bend * d;
      const toward = (p, r) => {
        const l = Math.hypot(cx - p.x, cy - p.y) || 1;
        return [p.x + ((cx - p.x) / l) * r, p.y + ((cy - p.y) / l) * r];
      };
      const [sx, sy] = toward(a, ra);
      const [ex, ey] = toward(b, rb);
      const g = svgEl('g', { class: cls });
      g.append(svgEl('path', { d: `M${sx} ${sy} Q${cx} ${cy} ${ex} ${ey}` }));
      if (head) {
        // Halfway along the curve, pointing the way it goes.
        const mx = 0.25 * sx + 0.5 * cx + 0.25 * ex;
        const my = 0.25 * sy + 0.5 * cy + 0.25 * ey;
        const deg = (Math.atan2(ey - sy, ex - sx) * 180) / Math.PI;
        g.append(svgEl('path', { class: 'head', d: 'M-4 -4 L1.5 0 L-4 4', transform: `translate(${mx} ${my}) rotate(${deg})` }));
      }
      return g;
    };
    for (const { x, y, xy, yx } of pairs.values()) {
      const lit = x === sel || y === sel;
      if (!lit && (menu.has(x) || menu.has(y)) && !(site.byPath.get(y)?.parent === x || site.byPath.get(x)?.parent === y)) continue;
      if (!lit) {
        const line = edge(x, y, 0, 'edge', false);
        if (line) lines.append(line);
        continue;
      }
      const both = xy && yx;
      for (const [from, to] of [xy && [x, y], yx && [y, x]].filter(Boolean)) {
        const line = edge(from, to, both ? 0.12 : 0.06, `edge lit ${from === sel ? 'out' : 'in'}`, true);
        if (line) hot.append(line);
      }
    }
    const dots = svgEl('g');
    const words = svgEl('g');
    for (const p of shown) {
      const { x, y, level, a } = pos.get(p.path);
      const r = size(p);
      const classes = [
        'dot',
        p === center ? 'home' : '',
        p.path === sel ? 'on' : '',
        p.orphan ? 'orphan' : '',
        near.has(p.path) ? 'near' : '',
      ];
      const g = svgEl('g', {
        class: classes.join(' '),
        tabindex: '0',
        role: 'button',
        'aria-label': `${p.name}, ${p.path}${p.waiting ? `, ${p.waiting} not published` : ''}`,
      });
      g.append(svgEl('title', {}, p.name), svgEl('circle', { cx: x, cy: y, r }));
      if (p.path === sel) g.append(svgEl('circle', { cx: x, cy: y, r: r + 7, class: 'halo' }));
      if (p.waiting) g.append(svgEl('circle', { cx: x + r * 0.72, cy: y - r * 0.72, r: 5.5, class: 'waiting' }));
      // Choosing a page draws the map again, so a second click lands on a new dot: a double click is told by its timing.
      g.onclick = () => {
        const now = Date.now();
        const again = pagesUi.lastClick?.path === p.path && now - pagesUi.lastClick.at < 450;
        pagesUi.lastClick = again ? null : { path: p.path, at: now };
        if (again) location.assign(`${p.path}#cms-edit`);
        else choose(p.path);
      };
      g.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          choose(p.path);
        }
      };
      dots.append(g);
      // Names: always for the middle and the first ring (on the side facing the middle, clear of their own pages),
      // and for the chosen page and the pages under it.
      if (level <= 1 || p.path === sel || p.parent === sel) {
        // Item pages: outwards. Sections: below when their pages fan out sideways, beside when they fan up or down.
        const c = Math.cos(a);
        let dx = 0;
        let dy = 5;
        let anchor = 'middle';
        if (level >= 2) {
          dx = c * (r + 7);
          dy = Math.sin(a) * (r + 7) + 4;
          anchor = c > 0.3 ? 'start' : c < -0.3 ? 'end' : 'middle';
        } else if (level === 1) {
          if (Math.abs(Math.sin(a)) > 0.7) {
            dx = r + 8;
            anchor = 'start';
          } else dy = r + 18;
        }
        const label = svgEl('text', {
          x: x + dx,
          y: y + dy,
          'text-anchor': anchor,
          class: p === center ? 'name home' : level <= 1 ? 'name' : 'name small',
        });
        Object.assign(label.dataset, { x, y, dx, dy });
        label.textContent = p.name.length > 28 ? `${p.name.slice(0, 27)}…` : p.name;
        words.append(label);
      }
    }
    // Pan by dragging, zoom with the wheel or the buttons; the view stays put while choosing pages.
    const fit = () => {
      const xs = [...pos.values()].map((v) => v.x);
      const ys = [...pos.values()].map((v) => v.y);
      const pad = 60;
      const x0 = Math.min(...xs) - pad - 140;
      const y0 = Math.min(...ys) - pad;
      const w = Math.max(...xs) + pad + 140 - x0;
      const h = Math.max(...ys) + pad - y0;
      // Never closer than a whole small site, so one or two pages don't fill the box.
      const W2 = Math.max(w, 700);
      const H2 = Math.max(h, 500);
      return [x0 - (W2 - w) / 2, y0 - (H2 - h) / 2, W2, H2];
    };
    pagesUi.view ??= fit();
    const svg = svgEl(
      'svg',
      { class: 'map', role: 'group', 'aria-label': 'Links between your pages', viewBox: pagesUi.view.join(' ') },
      lines,
      hot,
      dots,
      words,
    );
    // Names keep their size on screen whatever the zoom: their size and offset follow the scale.
    const rescale = () => {
      const box = svg.getBoundingClientRect();
      if (!box.width) return;
      const [, , w, h] = pagesUi.view;
      const k = Math.max(w / box.width, h / box.height);
      words.style.setProperty('--k', k);
      for (const t of words.children) {
        const grow = t.classList.contains('home') ? 1 : Math.max(1, k);
        t.setAttribute('x', Number(t.dataset.x) + Number(t.dataset.dx) * (t.getAttribute('text-anchor') === 'middle' ? 1 : grow));
        t.setAttribute('y', Number(t.dataset.y) + Number(t.dataset.dy) * (t.getAttribute('text-anchor') === 'middle' ? grow : 1));
      }
    };
    new ResizeObserver(rescale).observe(svg);
    const setView = (v) => {
      pagesUi.view = v;
      svg.setAttribute('viewBox', v.join(' '));
      rescale();
    };
    const zoom = (k, cx, cy) => {
      const [x, y, w, h] = pagesUi.view;
      const nw = Math.min(4000, Math.max(200, w * k));
      const nh = (h * nw) / w;
      const fx = cx ?? 0.5;
      const fy = cy ?? 0.5;
      setView([x + (w - nw) * fx, y + (h - nh) * fy, nw, nh]);
    };
    svg.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = svg.getBoundingClientRect();
        zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
      },
      { passive: false },
    );
    let drag = null;
    svg.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.dot')) return;
      drag = { x: e.clientX, y: e.clientY, view: pagesUi.view };
      svg.setPointerCapture(e.pointerId);
      svg.classList.add('dragging');
    });
    svg.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const r = svg.getBoundingClientRect();
      const [x, y, w, h] = drag.view;
      const k = Math.max(w / r.width, h / r.height);
      setView([x - (e.clientX - drag.x) * k, y - (e.clientY - drag.y) * k, w, h]);
    });
    const stop = () => {
      drag = null;
      svg.classList.remove('dragging');
    };
    svg.addEventListener('pointerup', stop);
    svg.addEventListener('pointercancel', stop);
    const tool = (ic, label, fn) => {
      const b = el('button', { type: 'button', ariaLabel: label, title: label }, icon(ic, 16));
      b.onclick = fn;
      return b;
    };
    const key = (cls, text) => el('span', {}, el('span', { className: `key ${cls}`, ariaHidden: 'true' }), text);
    return el(
      'section',
      { className: 'card page-map', ariaLabel: 'Links map' },
      el(
        'div',
        { className: 'pg-bar legend' },
        key('out', 'The chosen page links to'),
        key('in', 'Links to the chosen page'),
        key('edge', 'Other links (menu links only for the chosen page)'),
        key('waiting', 'Unpublished changes'),
        key('orphan', 'Nothing links here'),
      ),
      el('p', {
        className: 'muted hint',
        textContent: 'Drag to move · scroll to zoom · click a page to see its links · double-click to edit it',
      }),
      el(
        'div',
        { className: 'map-box' },
        shown.length ? svg : el('p', { className: 'muted pad', textContent: 'No page matches.' }),
        el(
          'div',
          { className: 'map-tools' },
          tool('plus', 'Zoom in', () => zoom(1 / 1.3)),
          tool('minus', 'Zoom out', () => zoom(1.3)),
          tool('fit', 'Show the whole site', () => setView(fit())),
        ),
      ),
    );
  }

  /** The chosen page: where it is, buttons, counts, its layout drawn as blocks, and its links both ways. */
  function pageDetail(site, p, choose) {
    if (!p) return [el('p', { className: 'muted', textContent: 'Choose a page.' })];
    const trail = [];
    for (let up = p.parent && site.byPath.get(p.parent); up; up = up.parent && site.byPath.get(up.parent)) trail.unshift(up);
    const crumb = (q) => {
      const b = el('button', { type: 'button', className: 'linklike', textContent: q.name });
      b.onclick = () => choose(q.path);
      return b;
    };
    const stat = (label, n) => el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: String(n) }));
    const block = (part) => {
      if (part.kind === 'heading')
        return el(
          'div',
          { className: `blk t-heading ${part.level.toLowerCase()}` },
          el('span', { className: 'what', textContent: part.text }),
          el('span', { className: 'kind', textContent: 'Heading' }),
        );
      if (part.kind === 'list' || part.kind === 'item') {
        const c = collections.find((x) => x.name === part.name);
        const go = c
          ? (() => {
              const b = el('button', { type: 'button', className: 'linklike', textContent: c.label });
              b.onclick = guard(() => open(`collection:${c.name}`));
              return b;
            })()
          : el('span', { textContent: part.name });
        const tiles =
          part.kind === 'list'
            ? el('span', { className: 'tiles' }, ...Array.from({ length: Math.min(4, part.count) }, () => el('span')))
            : null;
        return el(
          'div',
          { className: 'blk t-list' },
          el('span', { className: 'what' }, el('span', {}, part.kind === 'item' ? 'One item from ' : '', go), tiles),
          el('span', { className: 'kind', textContent: part.kind === 'item' ? 'Item' : `List of ${part.count}` }),
        );
      }
      const e = site.entries.get(part.key);
      const text = part.type === 'image' ? `Picture: ${part.alt || 'no description'}` : part.text || '(empty)';
      return el(
        'div',
        { className: `blk t-${part.type}`, title: part.key },
        el('span', { className: 'what' }, el('span', { className: 'clip', textContent: text }), e?.mine ? statusBadge(e) : null),
        el('span', { className: 'kind', textContent: TYPES[part.type] ?? part.type }),
      );
    };
    const chips = (paths) => {
      const list = el('div', { className: 'chips' });
      const show = (all) => {
        const cut = all ? paths : paths.slice(0, 6);
        list.replaceChildren(
          ...cut.map((path) => {
            const q = site.byPath.get(path);
            const b = el('button', { type: 'button', className: 'chip', textContent: q?.name ?? path, title: path });
            b.onclick = () => choose(path);
            return b;
          }),
        );
        if (!all && paths.length > 6) {
          const more = el('button', { type: 'button', className: 'linklike', textContent: `+${paths.length - 6} more` });
          more.onclick = () => show(true);
          list.append(more);
        }
        if (!paths.length) list.append(el('span', { className: 'muted', textContent: 'None' }));
      };
      show(false);
      return list;
    };
    return [
      // Top-level pages have no trail, and no empty line for one.
      trail.length
        ? el('div', { className: 'crumbs' }, ...trail.flatMap((q) => [crumb(q), el('span', { textContent: ' / ', ariaHidden: 'true' })]))
        : null,
      el('h2', { textContent: p.name }),
      el('code', { className: 'muted', textContent: p.path }),
      el(
        'div',
        { className: 'actions' },
        // Two ways for every page: on the page itself, or here (a page made here opens its editor, with its
        // address and description; the site's own pages list their editable parts).
        el('a', { className: 'button primary', href: `${p.path}#cms-edit` }, icon('edit', 16), 'Edit on page'),
        button(
          'Edit here',
          guard(() => (p.made ? openItem(site.madeIn, p.made.id) : editPageHere(site, p))),
        ),
        el('a', { className: 'button', href: p.path, target: '_blank', rel: 'noopener' }, 'View ', icon('ext', 14)),
      ),
      // Pages made in the dashboard can be archived or deleted here; the site's own pages live in its code.
      p.made
        ? el(
            'div',
            { className: 'actions' },
            canPublish
              ? button(
                  'Archive',
                  guard(async () => (await archive(site.madeIn, p.made)) && redrawPages()),
                )
              : null,
            button(
              'Delete',
              guard(async () => (await removeItem(site.madeIn, p.made)) && redrawPages()),
              'danger',
            ),
          )
        : hideControls(p),
      p.waiting
        ? el('p', {
            className: 'note warn',
            textContent: `${p.waiting} ${p.waiting === 1 ? 'change' : 'changes'} on this page not published yet.`,
          })
        : null,
      el('dl', { className: 'stats' }, stat('Editable', p.keys.length), stat('Linked from', p.from.length), stat('Links to', p.to.length)),
      el('h3', { textContent: 'Layout' }),
      p.parts.length
        ? el('div', { className: 'blocks' }, ...layoutBlocks(p.parts, site.everywhere, block))
        : el('p', {
            className: 'muted',
            textContent: 'Nothing editable was found. Pages built in the browser by scripts can show nothing here and still be editable.',
          }),
      el('h3', { textContent: `Linked from ${p.from.length}` }),
      chips(p.from),
      el('h3', { textContent: `Links to ${p.to.length}` }),
      chips(p.to),
    ].filter(Boolean);
  }

  /** The page's blocks, with each run of areas found on most pages folded into one. */
  function layoutBlocks(parts, everywhere, block) {
    const out = [];
    let run = [];
    const flush = () => {
      if (!run.length) return;
      const keys = [...new Set(run.map((x) => x.key))];
      const box = el(
        'details',
        { className: 'blk-fold' },
        el(
          'summary',
          {},
          el('span', { className: 'what', textContent: `${keys.length} ${keys.length === 1 ? 'area' : 'areas'} found on most pages` }),
          el('span', { className: 'kind', textContent: 'Site-wide' }),
        ),
        el('div', { className: 'blocks' }, ...run.map(block)),
      );
      out.push(box);
      run = [];
    };
    for (const part of parts) {
      if (part.kind === 'area' && everywhere.has(part.key)) run.push(part);
      else if (part.kind === 'heading' && run.length) run.push(part);
      else {
        flush();
        out.push(block(part));
      }
    }
    flush();
    return out;
  }

  function brokenLinks(site, choose) {
    const go = (path) => {
      const b = el('button', { type: 'button', className: 'linklike', textContent: site.byPath.get(path)?.name ?? path });
      b.onclick = () => {
        pagesUi.filter = 'all';
        choose(path, false);
        open('Pages');
      };
      return b;
    };
    return el(
      'section',
      { className: 'card' },
      el('h3', { textContent: 'Links that lead nowhere' }),
      site.broken.length
        ? el(
            'ul',
            { className: 'broken' },
            ...site.broken.map((b) =>
              el(
                'li',
                {},
                el('code', { textContent: b.path }),
                ` (${b.status > 0 ? b.status : 'did not open'}) linked from `,
                ...b.from.flatMap((p, i) => [i ? ', ' : '', go(p)]),
              ),
            ),
          )
        : el('p', { className: 'muted', textContent: 'Every link between your pages opens a page.' }),
    );
  }

  const filters = {}; // per screen: which filter button is on
  async function entryList(tab, keep, empty, before = []) {
    const entries = (await api('/entries')).filter(keep);
    const search = input({ placeholder: 'Search content', type: 'search', ariaLabel: 'Search content' });
    const list = el('div');
    // Drafts are personal: yours, the ones others shared with you, and what is live.
    const kinds = [
      ['all', 'All', () => true],
      ['draft', 'Your drafts', (e) => e.mine],
      ['shared', 'Shared with you', (e) => e.shared?.length > 0],
      ['live', 'Published', (e) => e.status === 'published'],
    ];
    filters[tab] ??= 'all';
    const seg = el('div', { className: 'seg', role: 'group', ariaLabel: 'Show' });
    const show = () => {
      const q = search.value.toLowerCase();
      const pass = kinds.find((k) => k[0] === filters[tab])[2];
      const shownValue = (e) => e.value ?? e.shared?.[0]?.value;
      const found = entries.filter((e) => pass(e) && `${label(e.key)} ${preview(e.type, shownValue(e))}`.toLowerCase().includes(q));
      seg.replaceChildren(
        ...kinds.map(([key, text, test]) => {
          const b = button(
            '',
            () => {
              filters[tab] = key;
              show();
            },
            '',
          );
          b.append(text, ' ', el('span', { className: 'count', textContent: String(entries.filter(test).length) }));
          b.setAttribute('aria-pressed', String(filters[tab] === key));
          return b;
        }),
      );
      list.replaceChildren(
        listOf(
          found.map((e) => {
            const path = '/entries/' + encodeURIComponent(e.key);
            const seo = e.type === 'seo';
            const publish = canPublish
              ? button(
                  'Publish',
                  guard(async () => {
                    if (!(await confirmBox(`Publish "${label(e.key)}" now?`, 'Publish'))) return;
                    await api(path + '/publish', { method: 'POST', body: { rev: e.rev } });
                    await open(tab);
                    toast('Published.');
                  }),
                  'primary',
                )
              : null;
            if (publish && !e.mine) {
              publish.disabled = true;
              publish.title = 'You have no draft of this to publish';
            }
            return row({
              title: seo ? label(e.key) : preview(e.type, shownValue(e)) || label(e.key),
              badges: [e.value === null ? badge('Not published', 'muted') : statusBadge(e), reviewBadge(e), ...shareBadges(e)],
              text: seo ? preview(e.type, shownValue(e)) : null,
              meta: [
                seo ? null : el('code', { textContent: e.key }),
                TYPES[e.type] ?? e.type,
                e.updatedAt ? `Changed ${ago(e.updatedAt)}` : null,
              ],
              actions: [
                button(
                  'Edit',
                  guard(async () => {
                    const value = await editValue(e);
                    if (value === null) return;
                    await api(path, { method: 'PUT', body: { type: e.type, value, rev: e.rev } });
                    await open(tab);
                    toast('Draft saved.');
                  }),
                ),
                publish,
                more(`More actions for ${label(e.key)}`, [
                  e.shared?.length
                    ? button(
                        'Shared drafts…',
                        guard(async () => {
                          if (await sharedDrafts(e, path)) await open(tab);
                        }),
                      )
                    : null,
                  e.mine
                    ? button(
                        'Share…',
                        guard(async () => {
                          if (await shareDraft(e, path)) await open(tab);
                        }),
                      )
                    : null,
                  canPublish && e.mine
                    ? button(
                        'Schedule…',
                        guard(async () => {
                          const at = await askTime();
                          if (!at) return;
                          await api(path + '/publish', { method: 'POST', body: { rev: e.rev, at } });
                          await open(tab);
                          toast('Scheduled.');
                        }),
                      )
                    : null,
                  ...reviewButtons(e, path, () => open(tab)),
                  button(
                    'History',
                    guard(async () => {
                      if (await history(e)) await open(tab);
                    }),
                  ),
                ]),
              ],
            });
          }),
          entries.length ? 'Nothing matches.' : empty,
        ),
      );
    };
    search.oninput = show;
    show();
    return [...before, el('div', { className: 'toolbar' }, search, seg), list];
  }

  const isSeo = (e) => e.type === 'seo';
  const when = (t) => new Date(t).toLocaleString();
  const askNote = (title, ok, placeholder) =>
    modal(title, (done) => {
      const text = el('textarea', { rows: 4, maxLength: 1000, placeholder });
      return [
        field('Note (optional)', text),
        el(
          'div',
          { className: 'row' },
          button('Cancel', () => done(null)),
          button(ok, () => done(text.value), 'primary'),
        ),
      ];
    });

  /** Review buttons for a page entry or item. path is its API path; again() reloads the screen. */
  /** Who sees your draft: only you, everyone who edits, or chosen people. Resolves true when changed. */
  /** Who your draft is shared with, and the drafts others shared with you. */
  const shareBadges = (e) => [
    e.share ? badge(e.share === 'all' ? 'Shared with everyone' : `Shared with ${e.share.length}`, 'muted') : null,
    e.shared?.length ? badge(e.shared.length === 1 ? `Draft from ${e.shared[0].by}` : `${e.shared.length} shared drafts`, 'warn') : null,
  ];

  async function shareDraft(e, path, title = label(e.key)) {
    const chosen = await modal(`Share your draft of "${title}"`, (done) => {
      const now = e.share === 'all' ? 'all' : Array.isArray(e.share) ? 'some' : 'none';
      const radio = (value, text) =>
        el('label', { className: 'choice' }, el('input', { type: 'radio', name: 'share', value, checked: now === value }), ` ${text}`);
      const emails = el('textarea', {
        rows: 2,
        placeholder: 'name@example.com, other@example.com',
        value: Array.isArray(e.share) ? e.share.join(', ') : '',
      });
      return [
        el('p', { className: 'muted', textContent: 'Only you see your draft until you share or publish it.' }),
        radio('none', 'Only me'),
        radio('all', 'Everyone who edits this site'),
        radio('some', 'These people:'),
        emails,
        el(
          'div',
          { className: 'row' },
          button('Cancel', () => done(null)),
          button(
            'Save',
            () => {
              const pick = emails.closest('dialog').querySelector('input[name=share]:checked')?.value;
              const list = emails.value.split(/[\s,;]+/).filter(Boolean);
              done(pick === 'all' ? 'all' : pick === 'some' && list.length ? list : 'none');
            },
            'primary',
          ),
        ),
      ];
    });
    if (!chosen) return false;
    await api(path + '/share', { method: 'POST', body: { with: chosen } });
    toast(chosen === 'none' ? 'Only you see this draft.' : chosen === 'all' ? 'Shared with everyone.' : `Shared with ${chosen.length}.`);
    return true;
  }

  /**
   * Other people's drafts shared with you: take one as your own, publish it, or send a review back.
   * For collection items, give the title, how to show a value and the body that saves a value as your draft.
   */
  async function sharedDrafts(
    e,
    path,
    { title = label(e.key), show = (v) => preview(e.type, v), body = (v) => ({ type: e.type, value: v, rev: e.rev }) } = {},
  ) {
    const picked = await modal(`Drafts of "${title}" shared with you`, (done) => [
      el(
        'div',
        { className: 'changes' },
        ...e.shared.map((d) =>
          el(
            'div',
            { className: 'item' },
            el(
              'span',
              {},
              el('strong', { textContent: show(d.value) || '(empty)' }),
              el('br'),
              el('small', { textContent: `${d.by} · ${new Date(d.at).toLocaleString()}${d.review ? ' · asked for a review' : ''}` }),
            ),
            el(
              'span',
              { className: 'row start' },
              button('Use as my draft', () => done({ use: d })),
              canPublish && d.review ? button('Send back…', () => done({ decline: d })) : null,
              canPublish ? button('Publish', () => done({ publish: d }), 'primary') : null,
            ),
          ),
        ),
      ),
      el(
        'div',
        { className: 'row' },
        button('Close', () => done(null)),
      ),
    ]);
    if (picked?.use) {
      await api(path, { method: 'PUT', body: body(picked.use.value) });
      toast(`Copied ${picked.use.by}'s draft into yours.`);
    } else if (picked?.publish) {
      const d = picked.publish;
      if (!(await confirmBox(`Publish ${d.by}'s draft of "${title}"?`, 'Publish'))) return false;
      await api(path + '/publish', { method: 'POST', body: { rev: d.rev, from: d.by } });
      toast('Published.');
    } else if (picked?.decline) {
      const note = await askNote('Send back with a note', 'Send back', 'What needs changing?');
      if (note === null) return false;
      await api(path + '/review/decline', { method: 'POST', body: { note, from: picked.decline.by } });
      toast('Sent back.');
    } else return false;
    return true;
  }

  function reviewButtons(doc, path, again) {
    const act = (label, fn, cls) =>
      button(
        label,
        guard(async () => {
          await fn();
          await again();
        }),
        cls,
      );
    const out = [];
    // Only your own draft can be sent for review.
    if (!canPublish && doc.mine) {
      out.push(
        act(doc.review?.state === 'requested' && !doc.review.stale ? 'Review requested' : 'Ask for review…', async () => {
          const note = await askNote('Ask for a review', 'Send', 'What should the reviewer look at?');
          if (note !== null) {
            await api(path + '/review', { method: 'POST', body: { rev: doc.rev, note } });
            toast('Sent for review.');
          }
        }),
      );
    }
    if (canPublish && doc.review?.state === 'requested') {
      out.push(
        act('Send back…', async () => {
          const note = await askNote('Send back with a note', 'Send back', 'What needs changing?');
          if (note !== null) await api(path + '/review/decline', { method: 'POST', body: { note } });
        }),
      );
    }
    out.push(
      button(
        `Comments${doc.comments?.length ? ` (${doc.comments.length})` : ''}`,
        guard(async () => {
          await commentsDialog(doc, path);
          await again();
        }),
      ),
    );
    return out;
  }
  const reviewBadge = (doc) =>
    doc.review?.state === 'requested'
      ? badge(doc.review.stale ? 'Review requested (edited since)' : 'Review requested')
      : doc.review?.state === 'changes'
        ? badge('Changes requested', 'danger')
        : null;

  async function commentsDialog(doc, path) {
    let current = doc;
    await modal('Comments', (done) => {
      const list = el('div');
      const text = el('textarea', { rows: 3, maxLength: 2000, placeholder: 'Write a comment' });
      const draw = () => {
        list.replaceChildren(
          ...(current.comments.length ? current.comments : [{ none: true }]).map((c) =>
            c.none
              ? el('p', { textContent: 'No comments yet.' })
              : el(
                  'div',
                  { className: 'item' },
                  el('span', {}, el('span', { textContent: c.text }), el('br'), el('small', { textContent: `${c.by} · ${when(c.at)}` })),
                  c.by === me.user.email || role === 'admin'
                    ? button(
                        'Remove',
                        guard(async () => {
                          current = await api(`${path}/comments/${c.id}`, { method: 'DELETE' });
                          draw();
                        }),
                      )
                    : null,
                ),
          ),
        );
      };
      draw();
      return [
        ...(current.review?.state === 'changes'
          ? [el('p', { textContent: `Sent back by ${current.review.decidedBy}: ${current.review.response || 'no note'}` })]
          : []),
        ...(current.review?.state === 'requested' && current.review.note
          ? [el('p', { textContent: `Review note from ${current.review.by}: ${current.review.note}` })]
          : []),
        list,
        field('New comment', text),
        el(
          'div',
          { className: 'row' },
          button('Close', () => done(true)),
          button(
            'Add comment',
            guard(async () => {
              if (!text.value.trim()) return;
              current = await api(path + '/comments', { method: 'POST', body: { text: text.value } });
              text.value = '';
              draw();
            }),
            'primary',
          ),
        ),
      ];
    });
  }

  /** Limits for a person or token: which collections, which page keys. Returns { box, read } (read gives a scope or null). */
  function scopeEditor(current, withPages = true) {
    const picks = collections.map((c) => ({
      c,
      box: el('input', { type: 'checkbox', checked: !current?.collections || current.collections.includes(c.name) }),
    }));
    const mode = el('select');
    mode.append(
      ...[
        ['all', 'All page content'],
        ['none', 'No page content'],
        ['some', 'Only keys starting with…'],
      ].map(([v, t]) => el('option', { value: v, textContent: t })),
    );
    mode.value = current?.pages === false ? 'none' : Array.isArray(current?.pages) ? 'some' : 'all';
    const prefixes = input({
      placeholder: 'blog., about (comma separated)',
      value: Array.isArray(current?.pages) ? current.pages.join(', ') : '',
    });
    const box = el(
      'div',
      { className: 'subform' },
      ...(collections.length
        ? [el('p', { textContent: 'Collections they can work in:' }), ...picks.map(({ c, box }) => el('label', {}, box, c.label))]
        : []),
      ...(withPages ? [field('Page content', mode), field('Key prefixes', prefixes)] : []),
    );
    return {
      box,
      read() {
        const scope = {};
        const chosen = picks.filter((p) => p.box.checked).map((p) => p.c.name);
        if (collections.length && chosen.length < collections.length) scope.collections = chosen;
        if (withPages && mode.value === 'none') scope.pages = false;
        if (withPages && mode.value === 'some')
          scope.pages = prefixes.value
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean);
        return Object.keys(scope).length ? scope : null;
      },
    };
  }
  const describeScope = (scope) =>
    scope
      ? [
          scope.collections && `collections: ${scope.collections.join(', ') || 'none'}`,
          scope.pages === false ? 'no page content' : Array.isArray(scope.pages) ? `pages: ${scope.pages.join(', ')}` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : '';

  // ---- Home: widgets that say what needs doing, which each person orders, sizes and hides --------------------
  const HOME_KEY = 'contentment-home';
  const WIDGET_INFO = {
    todo: ['Needs attention', 'medium'],
    drafts: ['Your drafts', 'medium'],
    scheduled: ['Coming up', 'small'],
    content: ['Your content', 'small'],
    shortcuts: ['Shortcuts', 'small'],
    health: ['Broken links', 'small'],
    activity: ['Recent activity', 'medium'],
    updates: ['Contentment', 'small'],
  };
  const widgetAllowed = (id) => (id !== 'activity' && id !== 'updates') || (role === 'admin' && !me.external);
  /** The person's layout, with widgets added since it was saved at the end, and those they cannot use left out. */
  function homeLayout() {
    let saved = me.home;
    if (me.external)
      try {
        saved = JSON.parse(localStorage.getItem(HOME_KEY));
      } catch {
        saved = null;
      }
    const list = (Array.isArray(saved) ? saved : []).filter((w) => WIDGET_INFO[w?.id]);
    for (const id of Object.keys(WIDGET_INFO))
      if (!list.some((w) => w.id === id)) list.push({ id, size: WIDGET_INFO[id][1], hidden: false });
    return list.filter((w) => widgetAllowed(w.id));
  }
  async function saveHome(widgets) {
    me.home = widgets;
    if (me.external) {
      if (widgets) localStorage.setItem(HOME_KEY, JSON.stringify(widgets));
      else localStorage.removeItem(HOME_KEY);
    } else await api('/me/home', { method: 'PUT', body: { widgets } });
  }

  async function homeView() {
    const data = await api('/overview');
    let layout = homeLayout();
    let editing = false;
    const grid = el('div', { className: 'home-grid' });
    const hiddenBox = el('div', { className: 'home-hidden' });
    const firstName = (me.user.name || me.user.email || '').split(/[\s@]/)[0];
    const customise = button('Customise', () => {
      editing = !editing;
      customise.textContent = editing ? 'Done' : 'Customise';
      customise.className = editing ? 'primary' : '';
      draw();
    });
    const reset = button(
      'Reset to default',
      guard(async () => {
        await saveHome(null);
        layout = homeLayout();
        draw();
        toast('Home page reset');
      }),
    );
    const save = async () => {
      try {
        await saveHome(layout.map(({ id, size, hidden }) => ({ id, size, hidden })));
      } catch (e) {
        notice.textContent = e.message;
      }
    };
    const openWhere = (w) =>
      guard(async () => {
        if (w.kind === 'item')
          await openItem(
            collections.find((c) => c.name === w.collection),
            w.id,
          );
        else await open('Content');
      });
    const link = (text, onclick) => el('button', { type: 'button', className: 'linklike', textContent: text, onclick });
    const more = (total, shown, label, onclick) =>
      total > shown ? el('p', { className: 'muted small' }, link(`${total - shown} more: ${label}`, onclick)) : null;
    const titled = (w) => w.title;
    const where = (w) => (w.kind === 'item' ? (collections.find((c) => c.name === w.collection)?.label ?? w.collection) : 'Page text');

    const BODIES = {
      todo() {
        const lines = [];
        const add = (n, text, kind, onclick) =>
          n && lines.push(el('li', { className: `todo ${kind}` }, el('strong', { textContent: String(n) }), link(text, onclick)));
        if (data.reviews !== null)
          add(data.reviews, data.reviews === 1 ? 'change waits for your review' : 'changes wait for your review', 'warn', () =>
            open('Review'),
          );
        for (const f of data.responses ?? [])
          add(f.unseen, `new ${f.unseen === 1 ? 'response' : 'responses'} to “${f.name}”`, 'warn', () => openForm(f.id, 'responses'));
        add(data.changes.total, data.changes.total === 1 ? 'draft of yours needs changes' : 'drafts of yours need changes', 'warn', () =>
          openWhere(data.changes.items[0])(),
        );
        add(data.shared.total, data.shared.total === 1 ? 'draft shared with you' : 'drafts shared with you', '', () =>
          openWhere(data.shared.items[0])(),
        );
        const unpublished = data.mine.items.filter((m) => !m.review).length;
        add(unpublished, unpublished === 1 ? 'draft of yours is not published yet' : 'drafts of yours are not published yet', '', () =>
          openWhere(data.mine.items.find((m) => !m.review))(),
        );
        if (data.newer)
          lines.push(
            el(
              'li',
              { className: 'todo' },
              el('strong', { textContent: '↑' }),
              el('span', { textContent: `Contentment ${data.latest} is out (you have ${data.version})` }),
            ),
          );
        return lines.length
          ? [el('ul', { className: 'todos' }, ...lines)]
          : [el('p', { className: 'muted', textContent: 'Nothing waits for you. Everything is up to date.' })];
      },
      drafts() {
        if (!data.mine.total)
          return [
            el('p', { className: 'muted', textContent: 'You have no drafts. Changes you save appear here until they are published.' }),
          ];
        return [
          el(
            'ul',
            { className: 'wlist' },
            ...data.mine.items.map((m) =>
              el(
                'li',
                {},
                link(titled(m), openWhere(m)),
                el('span', { className: 'meta', textContent: `${where(m)} · ${ago(m.at)}` }),
                m.review === 'requested' ? badge('In review') : m.review === 'changes' ? badge('Needs changes', 'warn') : null,
              ),
            ),
          ),
          more(data.mine.total, data.mine.items.length, 'see Review', () => open(canPublish ? 'Review' : 'Content')),
        ];
      },
      scheduled() {
        if (!data.scheduled.total) return [el('p', { className: 'muted', textContent: 'Nothing is scheduled to publish.' })];
        return [
          el(
            'ul',
            { className: 'wlist' },
            ...data.scheduled.items.map((s) =>
              el(
                'li',
                {},
                link(titled(s), openWhere(s)),
                el('span', { className: 'meta', textContent: `${where(s)} · ${new Date(s.at).toLocaleString()}` }),
              ),
            ),
          ),
        ];
      },
      content() {
        const rows = [
          ['Pages with text', data.texts, () => open('Content')],
          ...data.counts.map((c) => {
            const served = collections.find((x) => x.name === c.name)?.served;
            return [served ? 'Pages made here' : c.label, c.all, () => open(served ? 'Pages' : `collection:${c.name}`), c.all - c.live];
          }),
          ['Pictures and files', data.media, () => open('Media')],
        ];
        return [
          el(
            'ul',
            { className: 'counts' },
            ...rows.map(([label, n, go, unpublished]) =>
              el(
                'li',
                {},
                link(label, go),
                el('strong', { textContent: String(n) }),
                unpublished ? el('span', { className: 'meta', textContent: `${unpublished} not published` }) : null,
              ),
            ),
          ),
        ];
      },
      shortcuts() {
        const made = collections.filter((c) => !c.served && (!me.user.scope?.collections || me.user.scope.collections.includes(c.name)));
        return [
          el(
            'div',
            { className: 'shortcuts' },
            el('a', { className: 'button', href: '/', target: '_blank', rel: 'noopener', textContent: 'Open the site ↗' }),
            button('Upload pictures', () => open('Media')),
            ...made.slice(0, 6).map((c) =>
              button(
                `Add to ${c.label}`,
                guard(() => openItem(c, null)),
              ),
            ),
          ),
        ];
      },
      health() {
        let scan = null;
        try {
          scan = JSON.parse(sessionStorage.getItem(SCAN_KEY));
        } catch {
          /* none kept */
        }
        const body = el('div');
        const show = (s) => {
          const broken = s.pages.filter((p) => p.status !== 200 && !p.movedTo);
          body.replaceChildren(
            broken.length
              ? el(
                  'ul',
                  { className: 'wlist' },
                  ...broken
                    .slice(0, 6)
                    .map((b) =>
                      el(
                        'li',
                        {},
                        el('code', { textContent: b.path }),
                        el('span', { className: 'meta', textContent: `answers ${b.status}` }),
                      ),
                    ),
                )
              : el('p', { className: 'muted', textContent: 'No broken links found.' }),
            el(
              'p',
              { className: 'muted small' },
              `Checked ${ago(new Date(s.at).toISOString())}. `,
              link(
                'Check again',
                guard(async () => show(await scanSite(() => {}))),
              ),
              broken.length ? ' · ' : '',
              broken.length ? link('Fix on Pages', () => ((pagesUi.filter = 'broken'), open('Pages'))) : '',
            ),
          );
        };
        if (scan) show(scan);
        else
          body.append(
            el('p', { className: 'muted', textContent: 'Follow every link on your site to find pages that do not open.' }),
            button(
              'Check links',
              guard(async () => {
                body.replaceChildren(el('p', { className: 'muted', textContent: 'Reading your site’s pages…' }));
                show(await scanSite((n) => (body.firstChild.textContent = `Reading your site’s pages… ${n} found`)));
              }),
            ),
          );
        return [body];
      },
      activity() {
        const body = el('div', {}, el('p', { className: 'muted', textContent: 'Loading…' }));
        api('/audit?limit=6')
          .then(({ events }) =>
            body.replaceChildren(
              events.length
                ? el(
                    'ul',
                    { className: 'wlist' },
                    ...events.map((e) =>
                      el(
                        'li',
                        {},
                        el(
                          'span',
                          {},
                          el('strong', { textContent: e.by }),
                          ` ${e.action} `,
                          e.target ? el('span', { className: 'meta', textContent: e.target }) : '',
                        ),
                        el('span', { className: 'meta', textContent: ago(e.at) }),
                      ),
                    ),
                  )
                : el('p', { className: 'muted', textContent: 'Nothing has happened yet.' }),
              el(
                'p',
                { className: 'muted small' },
                link('All activity', () => open('Activity')),
              ),
            ),
          )
          .catch((e) => body.replaceChildren(el('p', { className: 'muted', textContent: e.message })));
        return [body];
      },
      updates() {
        const lines = [el('p', {}, 'You have version ', el('strong', { textContent: data.version }), '.')];
        if (!data.updateCheck)
          lines.push(
            el(
              'p',
              { className: 'muted small' },
              'To hear about new versions here, add ',
              el('code', { textContent: 'updateCheck: true' }),
              ' to the site’s Contentment options. It asks npm twice a day.',
            ),
          );
        else if (data.newer)
          lines.push(
            el('p', {}, badge(`${data.latest} is out`, 'warn')),
            el(
              'p',
              { className: 'muted small' },
              'Ask whoever looks after the site to run ',
              el('code', { textContent: 'npm install contentment@latest' }),
              ' and read the changes first.',
            ),
          );
        else
          lines.push(
            el('p', {
              className: 'muted small',
              textContent: data.latest ? 'This is the newest version.' : 'Could not find out the newest version just now.',
            }),
          );
        return lines;
      },
    };

    let dragged = null;
    const move = (i, j) => {
      if (j < 0 || j >= layout.length || i === j) return;
      const [w] = layout.splice(i, 1);
      layout.splice(j, 0, w);
      draw();
      save();
    };
    const tools = (w, i) =>
      el(
        'div',
        { className: 'wtools' },
        el('span', { className: 'grip', ariaHidden: 'true', textContent: '⠿' }),
        el('button', {
          type: 'button',
          className: 'icon',
          textContent: '↑',
          ariaLabel: `Move ${WIDGET_INFO[w.id][0]} earlier`,
          disabled: i === 0,
          onclick: () => move(i, i - 1),
        }),
        el('button', {
          type: 'button',
          className: 'icon',
          textContent: '↓',
          ariaLabel: `Move ${WIDGET_INFO[w.id][0]} later`,
          disabled: i === layout.length - 1,
          onclick: () => move(i, i + 1),
        }),
        (() => {
          const s = el('select', { ariaLabel: `Size of ${WIDGET_INFO[w.id][0]}` });
          s.append(
            ...[
              ['small', 'Small'],
              ['medium', 'Medium'],
              ['large', 'Wide'],
            ].map(([v, t]) => el('option', { value: v, textContent: t, selected: w.size === v })),
          );
          s.onchange = () => {
            w.size = s.value;
            draw();
            save();
          };
          return s;
        })(),
        el('button', {
          type: 'button',
          textContent: 'Hide',
          onclick: () => {
            w.hidden = true;
            draw();
            save();
          },
        }),
      );
    function draw() {
      grid.classList.toggle('editing', editing);
      reset.hidden = !editing;
      const shown = layout.filter((w) => !w.hidden);
      grid.replaceChildren(
        ...shown.map((w) => {
          const i = layout.indexOf(w);
          const card = el(
            'section',
            { className: `card widget w-${w.size}`, ariaLabel: WIDGET_INFO[w.id][0] },
            el('div', { className: 'whead' }, el('h2', { textContent: WIDGET_INFO[w.id][0] }), editing ? tools(w, i) : null),
            ...BODIES[w.id]().filter(Boolean),
          );
          if (editing) {
            card.draggable = true;
            card.ondragstart = (e) => {
              dragged = i;
              e.dataTransfer.effectAllowed = 'move';
              card.classList.add('dragging');
            };
            card.ondragend = () => card.classList.remove('dragging');
            card.ondragover = (e) => {
              if (dragged === null) return;
              e.preventDefault();
              card.classList.add('drop-here');
            };
            card.ondragleave = () => card.classList.remove('drop-here');
            card.ondrop = (e) => {
              e.preventDefault();
              const from = dragged;
              dragged = null;
              move(from, i);
            };
          }
          return card;
        }),
      );
      const hidden = layout.filter((w) => w.hidden);
      hiddenBox.replaceChildren(
        ...(editing && hidden.length
          ? [
              el('span', { className: 'muted', textContent: 'Hidden: ' }),
              ...hidden.map((w) =>
                button(`+ ${WIDGET_INFO[w.id][0]}`, () => {
                  w.hidden = false;
                  draw();
                  save();
                }),
              ),
            ]
          : []),
      );
      if (!shown.length && !editing)
        grid.append(el('p', { className: 'muted', textContent: 'Every widget is hidden. Choose Customise to show some.' }));
    }
    draw();
    return [
      head(firstName ? `Hello, ${firstName}` : 'Home', editing ? '' : 'What needs doing on your site.', reset, customise),
      notice,
      hiddenBox,
      grid,
    ];
  }

  // ---- Forms: built here, put on pages with data-cms-form, and their responses ---------------------------------------
  const FIELD_KINDS = {
    text: 'Short answer',
    textarea: 'Long answer',
    email: 'Email address',
    tel: 'Phone number',
    number: 'Number',
    date: 'Date',
    url: 'Web address',
    select: 'Drop-down list',
    radio: 'One choice (buttons)',
    checkboxes: 'Several choices (tick boxes)',
    checkbox: 'One tick box (e.g. consent)',
    heading: 'Heading and text (nothing to fill in)',
  };
  const WITH_CHOICES = new Set(['select', 'radio', 'checkboxes']);
  /** A field name from its label: "Your email" becomes your_email. */
  const nameFrom = (label, taken) => {
    let base =
      String(label)
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .replace(/^(\d|cms)/, 'f_$1')
        .slice(0, 36) || 'field';
    if (!/^[a-z]/.test(base)) base = `f_${base}`;
    let name = base;
    for (let i = 2; taken.has(name); i++) name = `${base}_${i}`;
    return name;
  };
  const slugFrom = (name) =>
    String(name)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
  /** What a response says, for a list: its first few answers. */
  const answerText = (f, v) =>
    v === undefined || v === null ? '' : Array.isArray(v) ? v.join(', ') : f?.type === 'checkbox' ? (v ? 'Yes' : 'No') : String(v);

  async function formsList() {
    const forms = await api('/forms');
    setCount(
      'Forms',
      forms.reduce((n, f) => n + (f.unseen ?? 0), 0),
    );
    return [
      head(
        'Forms',
        'Forms visitors fill in on your pages, such as contact, volunteering or event sign-up forms.',
        button(
          'New form',
          guard(() => openForm(null)),
          'primary',
        ),
      ),
      listOf(
        forms.map((f) =>
          row({
            title: f.name,
            badges: [f.closed ? badge('Closed', 'muted') : null, f.unseen ? badge(`${f.unseen} new`, 'warn') : null],
            meta: [
              `data-cms-form="${f.slug}"`,
              f.readable ? `${f.total} ${f.total === 1 ? 'response' : 'responses'}` : 'Responses: publishers and the people it names',
              f.updatedAt ? `Changed ${ago(f.updatedAt)}` : null,
            ],
            actions: [
              f.readable
                ? button(
                    'Responses',
                    guard(() => openForm(f.id, 'responses')),
                  )
                : null,
              button(
                'Edit',
                guard(() => openForm(f.id, 'build')),
              ),
            ],
          }),
        ),
        'No forms yet. Choose New form to build the first one.',
      ),
    ];
  }

  /** One form: its responses, or the builder (a new form, or one this person cannot read the responses of, opens there). */
  async function openForm(id, tab, { push = true } = {}) {
    if (!(await leaveOk())) return false;
    mark('Forms');
    remember(`${hashFor('Forms')}/${id ?? 'new'}`, push);
    const form = id ? await api(`/forms/${id}`) : null;
    const wanted = tab ?? (form?.readable ? 'responses' : 'build');
    view.replaceChildren(...(wanted === 'responses' && form?.readable ? await responsesView(form) : formBuilder(form)));
    scrollTo(0, 0);
    return true;
  }

  const formTabs = (form, current) =>
    form
      ? el(
          'div',
          { className: 'seg form-tabs', role: 'group', ariaLabel: 'Show' },
          ...[form.readable ? ['responses', 'Responses'] : null, ['build', 'Build the form']].filter(Boolean).map(([t, label]) => {
            const b = button(
              label,
              guard(() => openForm(form.id, t, { push: false })),
            );
            b.setAttribute('aria-pressed', String(t === current));
            return b;
          }),
        )
      : null;

  async function responsesView(form, offset = 0) {
    const got = await api(`/forms/${form.id}/responses?offset=${offset}`);
    const fields = form.fields.filter((f) => f.type !== 'heading');
    const canDelete = role !== 'editor';
    const redraw = async (o = offset) => view.replaceChildren(...(await responsesView(form, o)));
    const seen = async (body) => {
      await api(`/forms/${form.id}/responses/seen`, { method: 'POST', body, busy: false });
      api('/forms')
        .then((l) =>
          setCount(
            'Forms',
            l.reduce((n, f) => n + (f.unseen ?? 0), 0),
          ),
        )
        .catch(() => {});
    };
    const openOne = (r) =>
      guard(async () => {
        if (!r.seen) {
          await seen({ ids: [r.id] });
          r.seen = true;
        }
        const removed = await modal(`Response from ${new Date(r.at).toLocaleString()}`, (done) => [
          el(
            'dl',
            { className: 'answers' },
            ...fields.flatMap((f) => [el('dt', { textContent: f.label }), el('dd', { textContent: answerText(f, r.data[f.name]) || '—' })]),
          ),
          r.page ? el('p', { className: 'muted small', textContent: `Sent from ${r.page}` }) : null,
          el(
            'div',
            { className: 'row' },
            canDelete
              ? button(
                  'Delete',
                  async () => {
                    if (!(await confirmBox('Delete this response? It cannot be brought back.', 'Delete'))) return;
                    await api(`/forms/${form.id}/responses/${r.id}`, { method: 'DELETE' });
                    done(true);
                  },
                  'danger',
                )
              : null,
            button('Close', () => done(null), 'primary'),
          ),
        ]);
        if (removed) toast('Response deleted.');
        await redraw();
      });
    const summary = (r) =>
      fields
        .map((f) => answerText(f, r.data[f.name]))
        .filter(Boolean)
        .slice(0, 3)
        .join(' · ');
    const page = (label, o) =>
      button(
        label,
        guard(() => redraw(o)),
      );
    return [
      head(
        form.name,
        got.total
          ? `${got.total} ${got.total === 1 ? 'response' : 'responses'}${got.unseen ? `, ${got.unseen} new to you` : ''}`
          : 'No responses yet.',
        got.unseen
          ? button(
              'Mark all as seen',
              guard(async () => (await seen({ all: true }), redraw())),
            )
          : null,
        got.total
          ? el('a', {
              className: 'button',
              href: `${BASE}/api/forms/${form.id}/responses.csv`,
              textContent: 'Download spreadsheet',
              download: '',
            })
          : null,
        canDelete && got.total
          ? button(
              'Delete all…',
              guard(async () => {
                if (!(await confirmBox(`Delete all ${got.total} responses to "${form.name}"? They cannot be brought back.`, 'Delete all')))
                  return;
                await api(`/forms/${form.id}/responses`, { method: 'DELETE' });
                toast('Responses deleted.');
                await redraw(0);
              }),
              'danger',
            )
          : null,
      ),
      formTabs(form, 'responses'),
      form.retentionDays
        ? el('p', { className: 'muted small', textContent: `Responses are deleted ${form.retentionDays} days after they are sent.` })
        : null,
      listOf(
        got.items.map((r) =>
          row({
            title: summary(r) || 'Response',
            badges: [r.seen ? null : badge('New', 'warn')],
            meta: [ago(r.at), r.page],
            actions: [button('Open', openOne(r))],
          }),
        ),
        'Nothing has been sent yet. Put the form on a page (Build the form tells you how) and responses appear here.',
      ),
      got.total > got.items.length
        ? el(
            'div',
            { className: 'pager' },
            el('span', { textContent: `${offset + 1}–${offset + got.items.length} of ${got.total}` }),
            el(
              'div',
              { className: 'actions' },
              offset > 0 ? page('Previous', Math.max(0, offset - 50)) : null,
              offset + got.items.length < got.total ? page('Next', offset + 50) : null,
            ),
          )
        : null,
    ].filter(Boolean);
  }

  function formBuilder(form) {
    const manage = form ? form.manage : role !== 'editor';
    const v = form
      ? structuredClone(form)
      : {
          name: '',
          slug: '',
          fields: [
            { type: 'text', label: 'Your name', name: 'name', required: true },
            { type: 'email', label: 'Email address', name: 'email', required: true },
            { type: 'textarea', label: 'Message', name: 'message', required: true },
          ],
          submitLabel: 'Send',
          successMessage: 'Thank you. Your message has been sent.',
          closed: false,
          notify: [],
          notifyFull: false,
          viewers: [],
          retentionDays: null,
        };
    // Names typed by hand are kept; the others follow the label.
    const ownName = new WeakSet(form ? v.fields : []);
    let slugOwn = !!form;
    const first = JSON.stringify(v);
    unsavedChanges = () => JSON.stringify(v) !== first;

    const name = input({ value: v.name, required: true, maxLength: 100, placeholder: 'e.g. Contact us' });
    const slug = input({ value: v.slug, required: true, maxLength: 60, placeholder: 'contact', pattern: '[a-z0-9][a-z0-9-]*' });
    const snippet = el('code', { className: 'snippet-line' });
    const showSnippet = () => (snippet.textContent = `<form data-cms-form="${v.slug || 'short-name'}"></form>`);
    name.oninput = () => {
      v.name = name.value;
      if (!slugOwn) slug.value = v.slug = slugFrom(name.value);
      showSnippet();
    };
    slug.oninput = () => {
      slugOwn = true;
      v.slug = slug.value.trim().toLowerCase();
      showSnippet();
    };
    showSnippet();
    const submitLabel = input({ value: v.submitLabel, maxLength: 60 });
    submitLabel.oninput = () => (v.submitLabel = submitLabel.value);
    const success = el('textarea', { value: v.successMessage, rows: 2, maxLength: 1000 });
    success.oninput = () => (v.successMessage = success.value);
    const closed = input({ type: 'checkbox', checked: v.closed });
    const closedMessage = el('textarea', { value: v.closedMessage ?? '', rows: 2, maxLength: 500, placeholder: 'This form is closed.' });
    closedMessage.oninput = () => (v.closedMessage = closedMessage.value);
    const closedBox = field('Shown instead of the form', closedMessage);
    closedBox.hidden = !v.closed;
    closed.onchange = () => {
      v.closed = closed.checked;
      closedBox.hidden = !closed.checked;
    };

    // The fields, one card each.
    const box = el('div', { className: 'form-fields' });
    const draw = () => {
      box.replaceChildren(
        ...v.fields.map((f, i) => {
          const taken = () => new Set(v.fields.filter((x) => x !== f).map((x) => x.name));
          const kind = el('select', { ariaLabel: 'Kind' });
          kind.append(...Object.entries(FIELD_KINDS).map(([t, l]) => el('option', { value: t, textContent: l, selected: f.type === t })));
          kind.onchange = () => {
            f.type = kind.value;
            if (WITH_CHOICES.has(f.type) && !f.options?.length) f.options = ['First choice', 'Second choice'];
            draw();
          };
          const label = input({ value: f.label, maxLength: 200, required: true, ariaLabel: f.type === 'heading' ? 'Heading' : 'Question' });
          const fname = input({ value: f.name, maxLength: 40, className: 'mono', ariaLabel: 'Name in the spreadsheet' });
          label.oninput = () => {
            f.label = label.value;
            if (!ownName.has(f)) fname.value = f.name = nameFrom(label.value, taken());
          };
          fname.oninput = () => {
            ownName.add(f);
            f.name = fname.value.trim();
          };
          const help = el('textarea', { value: f.help ?? '', rows: f.type === 'heading' ? 3 : 1, maxLength: 500 });
          help.oninput = () => (f.help = help.value);
          const check = (prop, text) => {
            const b = input({ type: 'checkbox', checked: !!f[prop] });
            b.onchange = () => (b.checked ? (f[prop] = true) : delete f[prop]);
            return el('label', { className: 'check' }, b, text);
          };
          const half = input({ type: 'checkbox', checked: f.width === 'half' });
          half.onchange = () => (half.checked ? (f.width = 'half') : delete f.width);
          const extras = [];
          if (['text', 'textarea', 'email', 'tel', 'url', 'number'].includes(f.type)) {
            const ph = input({ value: f.placeholder ?? '', maxLength: 100 });
            ph.oninput = () => (f.placeholder = ph.value);
            extras.push(field('Example shown inside the box (optional)', ph));
          }
          if (['text', 'textarea'].includes(f.type)) {
            const max = input({
              type: 'number',
              min: 1,
              max: f.type === 'text' ? 1000 : 10000,
              value: f.maxLength ?? (f.type === 'text' ? 200 : 5000),
            });
            max.oninput = () => (f.maxLength = Number(max.value) || undefined);
            extras.push(field('Longest answer (characters)', max));
          }
          if (f.type === 'number') {
            const num = (k) => {
              const x = input({ type: 'number', step: 'any', value: f[k] ?? '' });
              x.oninput = () => (x.value === '' ? delete f[k] : (f[k] = Number(x.value)));
              return x;
            };
            extras.push(field('Smallest (optional)', num('min')), field('Largest (optional)', num('max')));
          }
          if (WITH_CHOICES.has(f.type)) {
            const opts = el('textarea', { value: (f.options ?? []).join('\n'), rows: Math.min(8, (f.options?.length ?? 2) + 1) });
            opts.oninput = () =>
              (f.options = opts.value
                .split('\n')
                .map((o) => o.trim())
                .filter(Boolean));
            extras.push(field('Choices, one per line', opts));
          }
          const move = (d) => () => {
            v.fields.splice(i + d, 0, ...v.fields.splice(i, 1));
            draw();
          };
          const up = button('↑', move(-1));
          up.disabled = i === 0;
          up.ariaLabel = `Move ${f.label || 'field'} up`;
          const down = button('↓', move(1));
          down.disabled = i === v.fields.length - 1;
          down.ariaLabel = `Move ${f.label || 'field'} down`;
          const remove = button(
            'Remove',
            () => {
              v.fields.splice(i, 1);
              draw();
            },
            'danger',
          );
          return el(
            'section',
            { className: 'card form-field' },
            el(
              'div',
              { className: 'snippet-head' },
              el('strong', { textContent: `${i + 1}.` }),
              kind,
              el('span', { className: 'row' }, up, down, remove),
            ),
            el(
              'div',
              { className: 'stack two' },
              field(f.type === 'heading' ? 'Heading' : f.type === 'checkbox' ? 'Text beside the box' : 'Question', label),
              f.type === 'heading' ? null : field('Name in the spreadsheet', fname),
            ),
            field(f.type === 'heading' ? 'Text under it (optional)' : 'Help shown under it (optional)', help),
            ...extras,
            f.type === 'heading'
              ? null
              : el(
                  'div',
                  { className: 'row' },
                  check('required', f.type === 'checkbox' ? 'Must be ticked' : 'Must be filled in'),
                  el('label', { className: 'check' }, half, 'Half width (two side by side)'),
                ),
          );
        }),
      );
    };
    draw();
    const addKind = el('select', { ariaLabel: 'Kind of field to add' });
    addKind.append(...Object.entries(FIELD_KINDS).map(([t, l]) => el('option', { value: t, textContent: l })));
    const add = button(
      'Add field',
      () => {
        const type = addKind.value;
        const label = type === 'heading' ? 'Heading' : FIELD_KINDS[type].replace(/ \(.*\)$/, '');
        const f = { type, label, name: nameFrom(label, new Set(v.fields.map((x) => x.name))) };
        if (WITH_CHOICES.has(type)) f.options = ['First choice', 'Second choice'];
        v.fields.push(f);
        draw();
        // Its question is selected, so typing replaces the placeholder text.
        const q = box.lastElementChild?.querySelector('input');
        q?.focus();
        q?.select();
      },
      'primary',
    );

    // Who hears about responses, who reads them, and how long they are kept: publishers and admins.
    const lines = (list) => (list ?? []).join('\n');
    const toList = (text) =>
      text
        .split(/[\s,;]+/)
        .map((x) => x.trim())
        .filter(Boolean);
    const notify = el('textarea', { value: lines(v.notify), rows: 2, placeholder: 'office@example.org', disabled: !manage });
    notify.oninput = () => (v.notify = toList(notify.value));
    const full = input({ type: 'checkbox', checked: v.notifyFull, disabled: !manage });
    full.onchange = () => (v.notifyFull = full.checked);
    const viewers = el('textarea', { value: lines(v.viewers), rows: 2, placeholder: 'volunteers@example.org', disabled: !manage });
    viewers.oninput = () => (v.viewers = toList(viewers.value));
    const keep = el('select', { disabled: !manage });
    const KEEP = [
      ['', 'Until someone deletes them'],
      ['30', '30 days'],
      ['90', '90 days'],
      ['180', '6 months'],
      ['365', 'A year'],
      ['730', 'Two years'],
    ];
    if (v.retentionDays && !KEEP.some(([d]) => Number(d) === v.retentionDays))
      KEEP.push([String(v.retentionDays), `${v.retentionDays} days`]);
    keep.append(...KEEP.map(([d, l]) => el('option', { value: d, textContent: l, selected: String(v.retentionDays ?? '') === d })));
    keep.onchange = () => (v.retentionDays = keep.value ? Number(keep.value) : null);
    const responsesCard = el(
      'section',
      { className: 'card' },
      el('h3', { textContent: 'Responses' }),
      manage
        ? null
        : el('p', {
            className: 'hint',
            textContent: 'Only publishers and admins can change these, as responses hold people’s personal details.',
          }),
      field('Email these addresses when someone fills it in (one per line)', notify),
      form && !form.mail ? el('p', { className: 'hint', textContent: 'This site cannot send email yet: it needs the mail option.' }) : null,
      el(
        'label',
        { className: 'check' },
        full,
        'Put the answers in the email (otherwise it only says there is a new response, with a link here: email is less private than the dashboard)',
      ),
      field('Keep responses', keep),
      field('Who else can read the responses (email addresses, one per line; publishers and admins always can)', viewers),
    );

    const save = guard(async () => {
      const body = { ...v, ...(form && { rev: v.rev }) };
      const saved = form ? await api(`/forms/${form.id}`, { method: 'PUT', body }) : await api('/forms', { method: 'POST', body });
      unsavedChanges = () => false;
      toast(form ? 'Form saved. Pages show the new version now.' : 'Form made. Put it on a page to start collecting responses.');
      await openForm(saved.id, 'build', { push: !form });
    });
    const remove =
      form && role !== 'editor'
        ? button(
            'Delete form…',
            guard(async () => {
              if (!(await confirmBox(`Delete "${form.name}" and all its responses? They cannot be brought back.`, 'Delete'))) return;
              await api(`/forms/${form.id}`, { method: 'DELETE' });
              unsavedChanges = () => false;
              toast('Form deleted.');
              await open('Forms');
            }),
            'danger',
          )
        : null;
    return [
      head(
        form ? form.name : 'New form',
        form ? 'Changes show on your pages as soon as you save.' : 'Build the form, then put it on a page.',
        remove,
        button(form ? 'Save' : 'Make the form', save, 'primary'),
      ),
      formTabs(form, 'build'),
      el(
        'section',
        { className: 'card' },
        el('h3', { textContent: 'About this form' }),
        el('div', { className: 'stack two' }, field('Name', name), field('Short name (used on pages)', slug)),
        el('div', { className: 'stack two' }, field('Button label', submitLabel), field('Thank-you message', success)),
        el('label', { className: 'check' }, closed, 'Closed: stop taking responses'),
        closedBox,
      ),
      el('h2', { className: 'section-title', textContent: 'Fields' }),
      box,
      el('div', { className: 'row add-field' }, addKind, add),
      responsesCard,
      el(
        'section',
        { className: 'card' },
        el('h3', { textContent: 'Put it on a page' }),
        el('p', {
          textContent:
            'Editors: on a page with a sections area, open it in editing mode and add a Form block. Developers: add this where the form goes (it works without JavaScript too):',
        }),
        snippet,
      ),
    ].filter(Boolean);
  }

  // ---- Code: custom CSS, and snippets that run on the site's pages (admins) ------------------------------------------
  /** Runs a change that needs a recent sign-in, asking for the password again when the sign-in is too old. */
  async function withFreshSignIn(send) {
    try {
      return await send({});
    } catch (e) {
      if (!/sign out and in/.test(e.message) || !(me.methods ?? []).includes('password')) throw e;
      const password = await modal('Confirm it is you', (done) => {
        const p = input({ type: 'password', autocomplete: 'current-password' });
        return [
          el('p', {
            className: 'muted',
            textContent: 'Code that runs on your site needs your password again, as you signed in a while ago.',
          }),
          field('Your password', p),
          el(
            'div',
            { className: 'row' },
            button('Cancel', () => done(null)),
            button('Continue', () => done(p.value), 'primary'),
          ),
        ];
      });
      if (password === null) return null;
      return send({ password });
    }
  }

  async function codeView() {
    const [{ settings }, code] = await Promise.all([api('/settings'), api('/code')]);
    const PLACE_NAMES = { head: 'In <head>', bodyStart: 'Start of <body>', bodyEnd: 'End of <body>' };

    // Custom CSS: cleaned by the server, it cannot run code.
    const css = el('textarea', {
      value: settings.css ?? '',
      rows: 12,
      spellcheck: false,
      className: 'mono',
      placeholder: '.site-header { background: #123; }\n.cms-html .note { padding: 1em; border-radius: 8px; }',
    });
    const cssCard = el(
      'section',
      { className: 'card' },
      el('h2', { className: 'sub', textContent: 'Custom CSS' }),
      el('p', {
        className: 'hint',
        textContent:
          'Added to every page, and it always wins over the site’s own styles: every rule is made !important on the page, so you do not need to. It can change how things look, not run code: @import, other sites’ url() and HTML tags are refused.',
      }),
      css,
      el(
        'div',
        { className: 'row' },
        button(
          'Save CSS',
          guard(async () => {
            await api('/settings', { method: 'PUT', body: { css: css.value }, busy: true });
            cssFirst = css.value;
            toast('CSS saved. It is on the site now.');
          }),
          'primary',
        ),
      ),
    );
    let cssFirst = css.value;

    // Snippets.
    let list = structuredClone(code.snippets);
    const snipBox = el('div', { className: 'snippets' });
    const drawSnippets = () => {
      snipBox.replaceChildren(
        ...list.map((x, i) => {
          const name = input({ value: x.name, placeholder: 'e.g. Analytics', maxLength: 80, ariaLabel: 'Name' });
          name.oninput = () => (x.name = name.value);
          const place = el('select', { ariaLabel: 'Where it goes' });
          place.append(...Object.entries(PLACE_NAMES).map(([v, t]) => el('option', { value: v, textContent: t, selected: x.place === v })));
          place.onchange = () => (x.place = place.value);
          const pages = input({ value: x.pages.join(', '), placeholder: 'Every page', ariaLabel: 'Pages' });
          pages.oninput = () => (x.pages = pages.value.split(/[\s,]+/).filter(Boolean));
          const body = el('textarea', {
            value: x.code,
            rows: 6,
            spellcheck: false,
            className: 'mono',
            ariaLabel: 'Code',
            placeholder: '<script async src="https://…"></script>',
          });
          body.oninput = () => (x.code = body.value);
          const on = input({ type: 'checkbox', checked: x.on });
          on.onchange = () => (x.on = on.checked);
          return el(
            'div',
            { className: 'snippet' },
            el(
              'div',
              { className: 'snippet-head' },
              name,
              place,
              el('label', { className: 'check' }, on, ' On'),
              button('Remove', () => {
                list.splice(i, 1);
                drawSnippets();
              }),
            ),
            el(
              'label',
              { className: 'field' },
              el('span', { className: 'label', textContent: 'Pages (leave empty for every page; /blog/* for a section)' }),
              pages,
            ),
            body,
          );
        }),
      );
      if (!list.length) snipBox.append(el('p', { className: 'muted', textContent: 'No snippets yet.' }));
    };
    drawSnippets();
    const first = JSON.stringify(list);
    unsavedChanges = () => JSON.stringify(list) !== first || css.value !== cssFirst;

    const redraw = async (msg) => {
      unsavedChanges = () => false;
      await open('Code', { push: false });
      if (msg) toast(msg);
    };
    const saveSnippets = guard(async () => {
      const sent = list.map((x) => ({ ...x, name: x.name.trim() }));
      const r = await withFreshSignIn((extra) =>
        api('/code', { method: 'PUT', body: { snippets: sent, rev: code.rev, ...extra }, busy: true }),
      );
      if (r)
        await redraw(code.approval ? 'Saved. It goes live when another admin approves it.' : 'Snippets saved. They are on the site now.');
    });

    const status = el(
      'div',
      { className: `code-status ${code.off ? 'off' : ''}` },
      el('strong', { textContent: code.off ? 'Snippets are switched off' : 'Snippets are on' }),
      el('span', {
        className: 'muted',
        textContent: code.off
          ? ` No snippet runs on the site${code.offBy ? ` (switched off by ${code.offBy})` : ''}.`
          : ' Switching off stops every snippet at once and keeps them.',
      }),
      button(
        code.off ? 'Switch on' : 'Switch off',
        guard(async () => {
          const off = !code.off;
          if (
            off &&
            !(await confirmBox('Stop every code snippet on the site now? They are kept, and you can switch them on again.', 'Switch off'))
          )
            return;
          const r = await withFreshSignIn((extra) => api('/code/off', { method: 'POST', body: { off, ...extra } }));
          if (r) await redraw(off ? 'Snippets switched off.' : 'Snippets switched on.');
        }),
        code.off ? 'primary' : 'danger',
      ),
    );

    const pending = code.pending
      ? el(
          'div',
          { className: 'card pending-code' },
          el('h2', { className: 'sub', textContent: 'A change waits for approval' }),
          el(
            'p',
            {},
            `${code.pending.by} asked to change the snippets ${ago(code.pending.at)}. `,
            'Until another admin approves it, the site keeps the snippets below.',
          ),
          el(
            'ul',
            {},
            ...code.pending.snippets.map((x) =>
              el(
                'li',
                {},
                el('strong', { textContent: x.name }),
                ` · ${PLACE_NAMES[x.place]} · ${x.pages.length ? x.pages.join(', ') : 'every page'}${x.on ? '' : ' · off'}`,
                el('pre', { className: 'mono code-preview', textContent: x.code }),
              ),
            ),
          ),
          el(
            'div',
            { className: 'row' },
            code.pending.by === me.user.email
              ? el('span', { className: 'muted', textContent: 'Another admin has to approve your change.' })
              : button(
                  'Approve and put live',
                  guard(async () => {
                    if (
                      !(await confirmBox('Put this code on every page it names? Read it first: it runs in visitors’ browsers.', 'Approve'))
                    )
                      return;
                    const r = await withFreshSignIn((extra) => api('/code/approve', { method: 'POST', body: { rev: code.rev, ...extra } }));
                    if (r) await redraw('Approved. The snippets are on the site now.');
                  }),
                  'primary',
                ),
            button(
              'Discard the change',
              guard(async () => {
                await api('/code/pending', { method: 'DELETE' });
                await redraw('Change discarded.');
              }),
            ),
          ),
        )
      : null;

    const snippetsCard = code.enabled
      ? el(
          'section',
          { className: 'card' },
          el('h2', { className: 'sub', textContent: 'Code snippets' }),
          el('p', {
            className: 'hint',
            textContent:
              'HTML added to the site’s pages as it is, scripts included: analytics, chat widgets, tracking pixels. It runs in every visitor’s browser, so only add code you trust. Every other admin is emailed when it changes.' +
              (code.approval ? ' A change goes live only when another admin approves it.' : ''),
          }),
          status,
          snipBox,
          el(
            'div',
            { className: 'row' },
            button('Add a snippet', () => {
              list.push({ id: Math.random().toString(36).slice(2, 12), name: '', place: 'bodyEnd', pages: [], code: '', on: true });
              drawSnippets();
            }),
            button(code.approval ? 'Ask for approval' : 'Save snippets', saveSnippets, 'primary'),
          ),
          code.updatedAt
            ? el('p', { className: 'hint', textContent: `Last changed by ${code.by ?? 'someone'} ${ago(code.updatedAt)}.` })
            : null,
          code.history.length
            ? el(
                'details',
                {},
                el('summary', { textContent: `Earlier versions (${code.history.length})` }),
                el(
                  'ul',
                  {},
                  ...code.history.map((h) =>
                    el('li', {
                      textContent: `${h.at ? new Date(h.at).toLocaleString() : 'At first'}${h.by ? ` · ${h.by}` : ''}: ${h.names.join(', ') || 'no snippets'}`,
                    }),
                  ),
                ),
              )
            : null,
        )
      : el(
          'section',
          { className: 'card' },
          el('h2', { className: 'sub', textContent: 'Code snippets' }),
          el('p', {
            className: 'muted',
            textContent: 'Code snippets are turned off in this site’s code (customCode: false). Ask whoever looks after the site.',
          }),
        );

    return [
      head('Code', 'Change how the site looks with CSS, and add snippets such as analytics to its pages.'),
      notice,
      el('div', { className: 'settings' }, cssCard, pending, snippetsCard),
    ];
  }

  const views = {
    async Forms() {
      return formsList();
    },
    async Code() {
      return codeView();
    },

    async Home() {
      return homeView();
    },

    async Pages() {
      return pagesView();
    },

    async Content() {
      return entryList(
        'Content',
        (e) => !isSeo(e) && e.type !== 'image',
        'Nothing yet. Text appears here once someone changes it: open a page and choose “Edit page”.',
        [
          head(
            'Text content',
            'Every piece of page text that has been changed at least once. Pictures are changed on the page itself; see Pages for everything each page holds.',
            el('a', { className: 'button', href: '/', textContent: 'Open the site ↗' }),
          ),
        ],
      );
    },

    async SEO() {
      const all = new Set((await api('/entries')).map((e) => e.key));
      const create = async (key) => {
        const value = await editSeo(undefined, `SEO: ${label(key)}`);
        if (!value) return;
        await api('/entries/' + encodeURIComponent(key), { method: 'PUT', body: { type: 'seo', value, rev: 0 } });
        await open('SEO');
        toast('Draft saved.');
      };
      const path = input({ placeholder: '/about', ariaLabel: 'Page address' });
      const add = el(
        'form',
        { className: 'card' },
        el('h2', { className: 'sub', textContent: 'Add settings for a page' }),
        el('p', { textContent: 'The title and description search engines and social apps show for one address.' }),
        el('div', { className: 'toolbar' }, path, el('button', { textContent: 'Add page' })),
      );
      path.style.cssText = 'flex:1 1 220px;width:auto;margin:0';
      add.onsubmit = guard(async () => {
        const key = path.value.startsWith('/') && seoKey(path.value);
        if (!key) throw new Error('Enter a path such as /about');
        if (all.has(key)) throw new Error('That page already has settings below');
        await create(key);
      });
      // Every page of the site, not only those with settings: the rest use the site defaults until given their own.
      const others = el(
        'section',
        { className: 'card seo-pages' },
        el('h2', { className: 'sub', textContent: 'Pages using the site defaults' }),
        el('p', { className: 'muted', textContent: 'Reading your site’s pages…' }),
      );
      (async () => {
        let scan;
        try {
          scan = JSON.parse(sessionStorage.getItem(SCAN_KEY));
        } catch {
          /* read again */
        }
        scan ??= await scanSite(() => {});
        const pages = scan.pages
          .filter((p) => p.status === 200 && !p.movedTo && !p.path.includes('?'))
          // Item pages take their settings from the item (its collection's SEO fields).
          .filter((p) => !p.parts.some((x) => x.kind === 'item'))
          .filter((p) => !all.has(seoKey(p.path)))
          .sort((a, b) => a.path.localeCompare(b.path));
        // " | Site name" at the end of every title is left out, as on the Pages screen.
        const shared = commonSuffix(scan.pages.map((p) => p.title));
        const nameOf = (p) =>
          p.path === '/' ? 'Home' : (shared && p.title?.endsWith(shared) ? p.title.slice(0, -shared.length) : p.title)?.trim() || p.path;
        const rows = pages.map((p) =>
          el(
            'div',
            { className: 'seo-row' },
            el('span', { className: 'what' }, el('strong', { textContent: nameOf(p) }), el('code', { textContent: p.path })),
            button(
              'Set up',
              guard(() => create(seoKey(p.path))),
            ),
          ),
        );
        others.replaceChildren(
          el('h2', { className: 'sub', textContent: `Pages using the site defaults (${pages.length})` }),
          el('p', {
            className: 'muted',
            textContent: pages.length
              ? 'These pages have no settings of their own: search engines see the site defaults and the page’s own title. Pages for collection items use the item’s settings.'
              : 'Every page has its own settings.',
          }),
          ...rows,
        );
      })().catch((e) => {
        others.replaceChildren(el('p', { className: 'muted', textContent: `Could not read your site’s pages: ${e.message}` }));
      });
      add.querySelector('h2').textContent = 'Another address';
      add.querySelector('p').textContent = 'For a page not listed here, such as one no other page links to.';
      return [
        ...(await entryList('SEO', isSeo, 'No page settings yet.', [
          head(
            'Search and sharing',
            'How your pages look in search results and when shared.',
            all.has('seo-default')
              ? null
              : button(
                  'Set site defaults',
                  guard(() => create('seo-default')),
                  'primary',
                ),
          ),
        ])),
        others,
        add,
      ];
    },

    async Media() {
      let items = await api('/media');
      const ui = mediaUi;
      for (const id of [...ui.selected]) if (!items.some((m) => m.id === id)) ui.selected.delete(id);
      if (ui.open && !items.some((m) => m.id === ui.open)) ui.open = null;
      const redraw = () => open('Media', { push: false });

      const file = input({
        type: 'file',
        accept:
          'image/png,image/jpeg,image/gif,image/webp,application/pdf,.txt,.csv,.md,text/plain,text/csv,text/markdown,video/mp4,video/webm',
        multiple: true,
      });
      file.onchange = guard(async () => {
        const n = file.files.length;
        let last;
        for (const f of file.files) last = await upload(f);
        if (n === 1 && last?.id) ui.open = last.id;
        await redraw();
        toast(n === 1 ? 'Uploaded.' : `Uploaded ${n} files.`);
      });
      const fromUrl = button(
        'From a web address…',
        guard(async () => {
          const got = await modal('Upload from a web address', (done) => {
            const url = input({ type: 'url', placeholder: 'https://example.com/picture.jpg', required: true });
            const name = input({ placeholder: 'Optional' });
            setTimeout(() => url.focus());
            return [
              el('p', { className: 'muted', textContent: 'The server downloads the file and checks it like any upload.' }),
              field('Address', url),
              field('Name', name),
              el(
                'div',
                { className: 'row' },
                button('Cancel', () => done(null)),
                button('Upload', () => done({ url: url.value.trim(), name: name.value.trim() || undefined }), 'primary'),
              ),
            ];
          });
          if (!got?.url) return;
          const m = await api('/media/from-url', { method: 'POST', body: got });
          ui.open = m.id;
          await redraw();
          toast('Uploaded.');
        }),
      );

      // Search, sort and the grid.
      const SORTS = {
        new: ['Newest uploads', (a, b) => b.createdAt - a.createdAt],
        old: ['Oldest uploads', (a, b) => a.createdAt - b.createdAt],
        edited: ['Recently edited', (a, b) => b.updatedAt - a.updatedAt],
        name: ['Name A–Z', (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })],
        size: ['Largest first', (a, b) => b.size - a.size],
      };
      const search = input({ type: 'search', placeholder: 'Search by name or description', value: ui.search, ariaLabel: 'Search media' });
      const sort = el(
        'select',
        { ariaLabel: 'Sort' },
        ...Object.entries(SORTS).map(([k, [label]]) => el('option', { value: k, textContent: label })),
      );
      sort.value = ui.sort;
      const kinds = el(
        'select',
        { ariaLabel: 'Type' },
        ...[
          ['all', 'All types'],
          ['image', 'Pictures'],
          ['video', 'Videos'],
          ['text', 'Text and data'],
          ['pdf', 'PDFs'],
        ].map(([v, t]) => el('option', { value: v, textContent: t })),
      );
      kinds.value = ui.kind;
      const grid = el('div', { className: 'tiles media-grid' });
      const count = el('span', { className: 'muted' });
      const selBar = el('div', { className: 'sel-bar', role: 'region', ariaLabel: 'Selected files' });
      const detail = el('aside', { className: 'card media-detail' });
      const size = (m) => (m.size >= 1048576 ? `${(m.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(m.size / 1024))} KB`);
      const dims = (m) => (m.width ? `${m.width} × ${m.height}` : null);
      const isPic = (m) => m.mime.startsWith('image/');
      const isVideo = (m) => m.mime.startsWith('video/');
      const kindOf = (m) => (isPic(m) ? 'image' : isVideo(m) ? 'video' : m.mime.startsWith('text/') ? 'text' : 'pdf');
      const typeLabel = (m) => m.file.split('.').pop().toUpperCase();
      // A tile's picture: the picture itself, a video's first frame, or the file's type.
      const thumb = (m) =>
        isPic(m)
          ? el('img', { src: `${m.url}`, alt: m.alt || m.name, loading: 'lazy' })
          : isVideo(m)
            ? el('video', { src: `${m.url}#t=0.1`, preload: 'metadata', muted: true, ariaHidden: 'true' })
            : el('span', { textContent: typeLabel(m) });
      const shown = () => {
        const q = ui.search.trim().toLowerCase();
        return items
          .filter((m) => ui.kind === 'all' || kindOf(m) === ui.kind)
          .filter((m) => !q || `${m.name} ${m.alt} ${m.path ?? ''}`.toLowerCase().includes(q))
          .sort(SORTS[ui.sort][1]);
      };
      const drawGrid = () => {
        const list = shown();
        const files = (n) => `${n} ${n === 1 ? 'file' : 'files'}`;
        count.textContent = list.length === items.length ? files(items.length) : `${list.length} of ${files(items.length)}`;
        grid.replaceChildren(
          ...list.map((m) => {
            const pick = el('input', { type: 'checkbox', checked: ui.selected.has(m.id), ariaLabel: `Select ${m.name}` });
            pick.onclick = (e) => e.stopPropagation();
            pick.onchange = () => {
              if (pick.checked) ui.selected.add(m.id);
              else ui.selected.delete(m.id);
              tile.classList.toggle('picked', pick.checked);
              drawSel();
            };
            // The name is the button that opens the details (the checkbox beside it selects); a click anywhere on the
            // tile opens them too.
            const open = el('button', {
              type: 'button',
              className: 'name',
              textContent: m.name,
              title: m.name,
              ariaLabel: `${m.name}: details`,
            });
            const tile = el(
              'div',
              { className: `tile${ui.selected.has(m.id) ? ' picked' : ''}${ui.open === m.id ? ' current' : ''}` },
              el('label', { className: 'pick' }, pick),
              el('div', { className: 'pic' }, thumb(m)),
              el(
                'div',
                { className: 'body' },
                open,
                el('div', { className: 'hint', textContent: [dims(m), size(m)].filter(Boolean).join(' · ') }),
                el('div', {
                  className: 'hint',
                  textContent: m.updatedAt > m.createdAt + 1000 ? `Edited ${ago(m.updatedAt)}` : `Uploaded ${ago(m.createdAt)}`,
                  title: `Uploaded ${when(m.createdAt)}`,
                }),
              ),
            );
            const choose = () => {
              ui.open = m.id;
              for (const t of grid.children) t.classList.toggle('current', t === tile);
              drawDetail();
            };
            tile.onclick = choose;
            return tile;
          }),
        );
        if (!list.length)
          grid.append(el('div', { className: 'list empty', textContent: items.length ? 'No files match.' : 'Nothing uploaded yet.' }));
      };
      search.oninput = () => {
        ui.search = search.value;
        drawGrid();
      };
      sort.onchange = () => {
        ui.sort = sort.value;
        drawGrid();
      };
      kinds.onchange = () => {
        ui.kind = kinds.value;
        drawGrid();
      };

      // Several files at once.
      const drawSel = () => {
        const picked = items.filter((m) => ui.selected.has(m.id));
        selBar.hidden = !picked.length;
        if (!picked.length) return selBar.replaceChildren();
        const all = shown();
        selBar.replaceChildren(
          el('strong', { textContent: `${picked.length} selected` }),
          button(all.every((m) => ui.selected.has(m.id)) ? 'Select none' : `Select all ${all.length}`, () => {
            if (all.every((m) => ui.selected.has(m.id))) ui.selected.clear();
            else for (const m of all) ui.selected.add(m.id);
            drawGrid();
            drawSel();
          }),
          button(
            'Copy addresses',
            guard(async () => {
              await navigator.clipboard.writeText(picked.map((m) => location.origin + m.url).join('\n'));
              toast(`Copied ${picked.length} addresses.`);
            }),
          ),
          button(
            'Duplicate',
            guard(async () => {
              for (const m of picked) await api(`/media/${m.id}/duplicate`, { method: 'POST' });
              ui.selected.clear();
              await redraw();
              toast(`Duplicated ${picked.length} files.`);
            }),
          ),
          canPublish
            ? button(
                'Delete',
                guard(async () => {
                  if (
                    !(await confirmBox(
                      `Delete ${picked.length} files? Pages using them will show broken files. This cannot be undone.`,
                      'Delete',
                    ))
                  )
                    return;
                  for (const m of picked) await api('/media/' + m.id, { method: 'DELETE' });
                  ui.selected.clear();
                  await redraw();
                  toast(`Deleted ${picked.length} files.`);
                }),
                'danger',
              )
            : null,
          button('Clear', () => {
            ui.selected.clear();
            drawGrid();
            drawSel();
          }),
        );
      };

      // The chosen file: its details, and what can be done to it.
      const replaceIn = (m, row) => {
        items = items.map((x) => (x.id === m.id ? row : x));
      };
      const drawDetail = () => {
        const m = items.find((x) => x.id === ui.open);
        detail.hidden = !m;
        if (!m) return detail.replaceChildren();
        const name = input({ value: m.name, maxLength: 200 });
        const alt = el('textarea', { value: m.alt ?? '', rows: 2, maxLength: 500 });
        const ext = m.url.split('?')[0].split('.').pop();
        const path = input({ value: m.path ?? '', placeholder: `e.g. animals/biscuit.${ext}`, spellcheck: false });
        const facts = el('dl', { className: 'facts' });
        const fact = (k, v) => v && facts.append(el('dt', { textContent: k }), el('dd', { textContent: v, title: v }));
        fact('Type', m.mime.split('/')[1].toUpperCase());
        fact('Size', size(m));
        fact('Dimensions', dims(m) && `${dims(m)} px`);
        fact('Uploaded', when(m.createdAt));
        if (m.updatedAt > m.createdAt + 1000) fact('Edited', when(m.updatedAt));
        const save = button(
          'Save details',
          guard(async () => {
            const row = await api(`/media/${m.id}`, {
              method: 'PATCH',
              body: { name: name.value, alt: alt.value, path: path.value.trim() || null },
            });
            replaceIn(m, row);
            drawGrid();
            drawDetail();
            toast('Saved.');
          }),
          'primary',
        );
        const replace = input({ type: 'file', accept: `${m.mime},.${m.file.split('.').pop()}`, hidden: true });
        replace.onchange = guard(async () => {
          const f = replace.files[0];
          if (!f) return;
          replaceIn(m, await apiUpload(`/media/${m.id}/file`, f, 'PUT'));
          drawGrid();
          drawDetail();
          toast('Replaced.');
        });
        // Replace with a file from this computer or from a web address; either way it must be the same type.
        const replaceFrom = async () => {
          const got = await modal(`Replace ${m.name}`, (done) => {
            const url = input({ type: 'url', placeholder: `https://example.com/picture.${ext}` });
            return [
              el('p', {
                className: 'muted',
                textContent: `Every page using it will show the new file. It must be another ${ext.toUpperCase()} file.`,
              }),
              el(
                'div',
                { className: 'row start' },
                button('Choose a file…', () => done({ file: true }), 'primary'),
              ),
              field('Or from a web address', url),
              el(
                'div',
                { className: 'row' },
                button('Cancel', () => done(null)),
                button('Replace from address', () => url.value.trim() && done({ url: url.value.trim() })),
              ),
            ];
          });
          if (!got) return;
          if (got.file) return replace.click();
          const shown = el('p', { className: 'muted', textContent: 'Downloading…' });
          detail.prepend(shown);
          try {
            replaceIn(m, await api(`/media/${m.id}/from-url`, { method: 'PUT', body: { url: got.url } }));
          } finally {
            shown.remove();
          }
          drawGrid();
          drawDetail();
          toast('Replaced.');
        };
        const resize = async () => {
          const got = await modal(`Resize ${m.name}`, (done) => {
            const width = input({ type: 'number', min: 16, max: m.width - 1, value: Math.round(m.width / 2) });
            const height = el('p', { className: 'muted' });
            const show = () =>
              (height.textContent = `New size: ${width.value} × ${Math.round((m.height * Number(width.value)) / m.width) || 0} px (now ${m.width} × ${m.height}).`);
            width.oninput = show;
            show();
            return [
              field('Width in pixels', width),
              height,
              el(
                'div',
                { className: 'row' },
                button('Cancel', () => done(null)),
                canPublish ? button('Replace this file', () => done({ width: Number(width.value), copy: false })) : null,
                button('Save as a copy', () => done({ width: Number(width.value), copy: true }), 'primary'),
              ),
            ];
          });
          if (!got) return;
          const row = await api(`/media/${m.id}/resize`, { method: 'POST', body: got });
          if (got.copy) {
            ui.open = row.id;
            await redraw();
            toast('Copy made.');
          } else {
            replaceIn(m, row);
            drawGrid();
            drawDetail();
            toast('Resized.');
          }
        };
        // Crop, turn and mirror: drawn here as the server will make it (turned, then mirrored, then cropped).
        const cropRotate = async () => {
          const pic = new Image();
          pic.src = m.url;
          await pic.decode();
          const got = await modal(`Crop and rotate ${m.name}`, (done) => {
            let rotate = 0;
            let flip = false;
            let ratio = 0; // 0: free
            let W = 0;
            let H = 0;
            let box = { x: 0, y: 0, w: 0, h: 0 };
            const canvas = el('canvas');
            const crop = el('div', { className: 'crop', tabIndex: 0, ariaLabel: 'Crop area: drag to move, or use the arrow keys' });
            const HANDLES = { nw: [0, 0], n: [50, 0], ne: [100, 0], e: [100, 50], se: [100, 100], s: [50, 100], sw: [0, 100], w: [0, 50] };
            const handles = Object.entries(HANDLES).map(([name, [x, y]]) => {
              const h = el('span', { className: 'h' });
              h.dataset.h = name;
              Object.assign(h.style, { left: `${x}%`, top: `${y}%`, cursor: `${name}-resize` });
              return h;
            });
            crop.append(...handles);
            const stage = el('div', { className: 'stage' }, canvas, crop);
            const size = el('span', { className: 'size', ariaLive: 'polite' });
            let k = 1; // screen pixels per picture pixel
            const place = () => {
              Object.assign(crop.style, {
                left: `${box.x * k}px`,
                top: `${box.y * k}px`,
                width: `${box.w * k}px`,
                height: `${box.h * k}px`,
              });
              size.textContent = `${Math.round(box.w)} × ${Math.round(box.h)} px`;
              // With a fixed shape, only the corners change the size.
              for (const h of handles) h.hidden = !!ratio && h.dataset.h.length === 1;
            };
            // The largest box of the chosen shape, in the middle.
            const fill = () => {
              let w = W;
              let h = H;
              if (ratio) {
                if (W / H > ratio) w = H * ratio;
                else h = W / ratio;
              }
              box = { x: (W - w) / 2, y: (H - h) / 2, w, h };
            };
            const draw = () => {
              const side = rotate % 180 !== 0;
              [W, H] = side ? [m.height, m.width] : [m.width, m.height];
              const maxW = Math.min(760, innerWidth * 0.96 - 36);
              const maxH = Math.max(200, Math.min(520, innerHeight * 0.94 - 210));
              k = Math.min(maxW / W, maxH / H, 1);
              const cw = Math.round(W * k);
              const ch = Math.round(H * k);
              Object.assign(stage.style, { width: `${cw}px`, height: `${ch}px` });
              const dpr = devicePixelRatio || 1;
              canvas.width = Math.round(cw * dpr);
              canvas.height = Math.round(ch * dpr);
              const c = canvas.getContext('2d');
              c.setTransform(dpr, 0, 0, dpr, 0, 0);
              c.translate(cw / 2, ch / 2);
              if (flip) c.scale(-1, 1);
              c.rotate((rotate * Math.PI) / 180);
              c.drawImage(pic, (-m.width * k) / 2, (-m.height * k) / 2, m.width * k, m.height * k);
              place();
            };
            const reset = () => {
              draw();
              fill();
              place();
            };
            // Turning a mirrored picture turns the other way underneath, so it looks right on screen.
            const turn = (deg) => {
              rotate = (rotate + (flip ? -deg : deg) + 360) % 360;
              draw();
              fill();
              place();
            };
            const MIN = 8;
            const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
            let drag = null;
            crop.addEventListener('pointerdown', (e) => {
              e.preventDefault();
              crop.focus();
              crop.setPointerCapture(e.pointerId);
              drag = { h: e.target.dataset.h ?? 'move', x: e.clientX, y: e.clientY, start: { ...box } };
            });
            crop.addEventListener('pointermove', (e) => {
              if (!drag) return;
              const dx = (e.clientX - drag.x) / k;
              const dy = (e.clientY - drag.y) / k;
              const s = drag.start;
              if (drag.h === 'move') {
                box = { ...s, x: clamp(s.x + dx, 0, W - s.w), y: clamp(s.y + dy, 0, H - s.h) };
              } else if (ratio && drag.h.length === 2) {
                // A corner with a fixed shape: the opposite corner stays put.
                const ax = drag.h.includes('w') ? s.x + s.w : s.x;
                const ay = drag.h.includes('n') ? s.y + s.h : s.y;
                const px = clamp((drag.h.includes('w') ? s.x : s.x + s.w) + dx, 0, W);
                const py = clamp((drag.h.includes('n') ? s.y : s.y + s.h) + dy, 0, H);
                let w = Math.max(Math.abs(px - ax), MIN);
                let h = Math.max(Math.abs(py - ay), MIN);
                if (w / h > ratio) w = h * ratio;
                else h = w / ratio;
                w = Math.min(w, drag.h.includes('w') ? ax : W - ax);
                h = Math.min(h, drag.h.includes('n') ? ay : H - ay);
                if (w / h > ratio) w = h * ratio;
                else h = w / ratio;
                box = { x: drag.h.includes('w') ? ax - w : ax, y: drag.h.includes('n') ? ay - h : ay, w, h };
              } else {
                let { x, y, w, h } = s;
                if (drag.h.includes('w')) {
                  x = clamp(s.x + dx, 0, s.x + s.w - MIN);
                  w = s.x + s.w - x;
                }
                if (drag.h.includes('e')) w = clamp(s.w + dx, MIN, W - s.x);
                if (drag.h.includes('n')) {
                  y = clamp(s.y + dy, 0, s.y + s.h - MIN);
                  h = s.y + s.h - y;
                }
                if (drag.h.includes('s')) h = clamp(s.h + dy, MIN, H - s.y);
                box = { x, y, w, h };
              }
              place();
            });
            const stop = () => (drag = null);
            crop.addEventListener('pointerup', stop);
            crop.addEventListener('pointercancel', stop);
            crop.addEventListener('keydown', (e) => {
              const step = e.shiftKey ? 10 : 1;
              const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
              if (!d) return;
              e.preventDefault();
              box = { ...box, x: clamp(box.x + d[0], 0, W - box.w), y: clamp(box.y + d[1], 0, H - box.h) };
              place();
            });
            const shape = el(
              'select',
              { ariaLabel: 'Shape' },
              ...[
                ['0', 'Free shape'],
                ['orig', 'Original shape'],
                ['1', 'Square'],
                ['1.3333', '4:3'],
                ['1.5', '3:2'],
                ['1.7778', '16:9'],
                ['0.8', '4:5 (tall)'],
              ].map(([value, textContent]) => el('option', { value, textContent })),
            );
            shape.onchange = () => {
              ratio = shape.value === 'orig' ? W / H : Number(shape.value);
              fill();
              place();
            };
            const result = (copy) => {
              const r = { x: Math.round(box.x), y: Math.round(box.y) };
              const crop = {
                left: r.x,
                top: r.y,
                width: Math.min(Math.round(box.w), W - r.x),
                height: Math.min(Math.round(box.h), H - r.y),
              };
              const whole = crop.width === W && crop.height === H;
              if (!rotate && !flip && whole) return toast('Nothing to change yet: crop, turn or mirror the picture first.');
              done({ rotate, flip, crop: whole ? null : crop, copy });
            };
            reset();
            return [
              el(
                'div',
                { className: 'cropper' },
                el(
                  'div',
                  { className: 'tools' },
                  button('↺ Turn left', () => turn(270)),
                  button('↻ Turn right', () => turn(90)),
                  button('⇋ Mirror', () => {
                    flip = !flip;
                    box.x = W - box.x - box.w;
                    draw();
                  }),
                  shape,
                  button('Reset', () => {
                    rotate = 0;
                    flip = false;
                    shape.value = '0';
                    ratio = 0;
                    draw();
                    reset();
                  }),
                  size,
                ),
                stage,
              ),
              el(
                'div',
                { className: 'row' },
                button('Cancel', () => done(null)),
                canPublish ? button('Replace this file', () => result(false)) : null,
                button('Save as a copy', () => result(true), 'primary'),
              ),
            ];
          });
          if (!got) return;
          const row = await api(`/media/${m.id}/edit`, { method: 'POST', body: got });
          if (got.copy) {
            ui.open = row.id;
            await redraw();
            toast('Copy made.');
          } else {
            replaceIn(m, row);
            drawGrid();
            drawDetail();
            toast('Saved.');
          }
        };
        detail.replaceChildren(
          isVideo(m)
            ? el('video', { className: 'media-video', src: m.url, controls: true, preload: 'metadata', ariaLabel: m.name })
            : (() => {
                // Pictures: the box fits the picture, and clicking it opens the viewer. Other files: a tile with their type.
                const box = el(
                  'button',
                  { type: 'button', className: `media-preview${isPic(m) ? ' pic' : ''}`, title: 'View', ariaLabel: `View ${m.name}` },
                  isPic(m) ? el('img', { src: m.url, alt: m.alt || m.name }) : el('span', { textContent: typeLabel(m) }),
                );
                box.onclick = () => viewMedia(items, m);
                return box;
              })(),
          el('h2', { textContent: m.name }),
          facts,
          field('Name', name),
          isPic(m) ? field('Description for people who cannot see it (alt text)', alt) : null,
          el(
            'label',
            {},
            'Address',
            el('div', { className: 'addr' }, el('span', { textContent: `${BASE}/media/` }), path),
            el('span', {
              className: 'hint',
              textContent: 'Optional. Earlier addresses keep working, so pages using this file never break.',
            }),
          ),
          el('div', { className: 'actions' }, save),
          el('h3', { textContent: 'More' }),
          el(
            'div',
            { className: 'actions' },
            button(
              'Copy address',
              guard(async () => {
                await navigator.clipboard.writeText(location.origin + m.url);
                toast('Address copied.');
              }),
            ),
            button('View', () => viewMedia(items, m)),
            el('a', { className: 'button', href: m.url, target: '_blank', rel: 'noopener', textContent: 'Open ↗' }),
            canPublish ? button('Replace…', guard(replaceFrom)) : null,
            replace,
            isPic(m) && m.mime !== 'image/gif' ? button('Crop and rotate…', guard(cropRotate)) : null,
            isPic(m) && m.width > 16 && m.mime !== 'image/gif' ? button('Resize…', guard(resize)) : null,
            button(
              'Duplicate',
              guard(async () => {
                const row = await api(`/media/${m.id}/duplicate`, { method: 'POST' });
                ui.open = row.id;
                await redraw();
                toast('Duplicated.');
              }),
            ),
            canPublish
              ? button(
                  'Delete',
                  guard(async () => {
                    if (!(await confirmBox(`Delete ${m.name}? Pages using it will show a broken file. This cannot be undone.`, 'Delete')))
                      return;
                    await api('/media/' + m.id, { method: 'DELETE' });
                    ui.selected.delete(m.id);
                    await redraw();
                    toast('Deleted.');
                  }),
                  'danger',
                )
              : null,
          ),
        );
      };
      drawGrid();
      drawSel();
      drawDetail();
      const uploadButton = el('label', { className: 'button primary upload-button' }, 'Upload files', file);
      return [
        head(
          'Media',
          'Pictures, videos, PDFs and text files you can use on your pages. Choose one to view, rename, replace or copy it, or give it an address.',
          uploadButton,
          fromUrl,
        ),
        el('div', { className: 'media-bar' }, search, kinds, sort, count),
        selBar,
        el('div', { className: 'media-body' }, grid, detail),
      ];
    },

    async Review() {
      const queue = await api('/reviews');
      setCount('Review', queue.length);
      return [
        head('Review', 'Changes editors have asked a publisher to check.'),
        listOf(
          queue.map((q) =>
            row({
              title: q.title,
              badges: [badge(q.kind === 'page' ? 'Page content' : q.collection, 'muted'), q.stale ? badge('Edited since', 'warn') : null],
              meta: [`Asked by ${q.by}`, when(q.at)],
              text: q.note || null,
              actions: [
                button(
                  'Open',
                  guard(async () => {
                    if (q.kind === 'item')
                      view.replaceChildren(
                        ...(await itemEditor(
                          collections.find((c) => c.name === q.collection),
                          q.id,
                        )),
                      );
                    else await open('Content');
                  }),
                  'primary',
                ),
              ],
            }),
          ),
          'Nothing is waiting for review.',
        ),
      ];
    },

    async Activity() {
      const wrap = el('div', { className: 'list' });
      const older = button(
        'Show older',
        guard(async () => load()),
      );
      let next = null;
      const load = async () => {
        const r = await api(`/audit?limit=50${next ? `&before=${next}` : ''}`);
        wrap.append(
          ...r.events.map((e) =>
            row({
              title: el(
                'span',
                {},
                el('strong', { textContent: e.by }),
                el('span', { style: 'font-weight:400', textContent: ` ${e.action}` }),
              ),
              meta: [e.target, when(e.at), e.ip],
            }),
          ),
        );
        next = r.next;
        older.hidden = !next;
        if (!wrap.children.length) wrap.append(el('div', { className: 'empty', textContent: 'Nothing recorded yet.' }));
      };
      await load();
      return [head('Activity', 'Who changed what, newest first. Content itself is never recorded here.'), wrap, older];
    },

    async Backup() {
      const users = el('input', { type: 'checkbox', checked: true });
      const link = el('a', { className: 'button primary', textContent: 'Download backup', href: `${BASE}/api/export` });
      users.onchange = () => {
        link.href = `${BASE}/api/export${users.checked ? '' : '?users=0'}`;
      };
      return [
        head('Backup', 'Keep a copy of everything, or move the site to other storage.'),
        el(
          'div',
          { className: 'card' },
          el('h2', { className: 'sub', textContent: 'Back up everything' }),
          el('p', { textContent: 'One file with all content, drafts, history, uploads, redirects and (if ticked) accounts.' }),
          el(
            'label',
            {},
            users,
            'Include accounts',
            el('br'),
            el('span', { className: 'hint', textContent: 'Password hashes and two-step secrets: keep the file private.' }),
          ),
          link,
        ),
        el(
          'div',
          { className: 'card' },
          el('h2', { className: 'sub', textContent: 'Restore or move to another storage' }),
          el('p', {}, 'Run this on the server, into an empty store: ', el('code', { textContent: 'contentment import <file>' })),
          el('p', {
            textContent:
              'The file is checked completely before anything is written. Use the same command to move between files, S3 and databases: export from the old setup, import into the new.',
          }),
        ),
      ];
    },

    async Settings() {
      const { settings: saved, code } = await api('/settings');
      const name = input({ value: saved.name ?? '', maxLength: 80, placeholder: code.branding.name || code.siteName || location.host });
      const message = el('textarea', {
        value: saved.message ?? '',
        rows: 2,
        maxLength: 300,
        placeholder: code.branding.message || 'Edit your site’s content.',
      });
      // Colour: empty means the code's colour, or the default.
      let color = saved.color ?? '';
      const colorPick = input({ type: 'color', value: color || code.branding.color || '#2456d6', ariaLabel: 'Dashboard colour' });
      const colorNote = el('span', { className: 'hint' });
      const drawColor = () => {
        colorNote.textContent = color
          ? color
          : code.branding.color
            ? `Using the colour set in code (${code.branding.color})`
            : 'Using the default colour';
        colorReset.hidden = !color;
      };
      colorPick.oninput = () => {
        color = colorPick.value;
        drawColor();
      };
      const colorReset = button('Use the default', () => {
        color = '';
        colorPick.value = code.branding.color || '#2456d6';
        drawColor();
      });
      // Pictures from the media library: the logo (any picture address) and the favicon (library only).
      const picture = (label, start, fallback, hint) => {
        let value = start ?? '';
        const box = el('div', { className: 'settings-pic' });
        const draw = () => {
          const shown = value || fallback;
          box.replaceChildren(
            shown ? el('img', { src: shown, alt: '' }) : el('span', { className: 'muted', textContent: 'None' }),
            el(
              'div',
              { className: 'row' },
              button(
                value ? 'Change…' : 'Choose…',
                guard(async () => {
                  const picked = await pickImage({ src: value, alt: '' });
                  if (picked?.src) ((value = picked.src.trim()), draw());
                }),
              ),
              value ? button('Remove', () => ((value = ''), draw())) : null,
            ),
            hint ? el('span', { className: 'hint', textContent: !value && fallback ? `${hint} Now: the one set in code.` : hint }) : null,
          );
        };
        draw();
        return { el: el('div', { className: 'field' }, el('span', { className: 'label', textContent: label }), box), get: () => value };
      };
      const logoPick = picture(
        'Logo',
        saved.logo,
        code.branding.logo,
        'Shown on the sign-in screen and in the sidebar. A square picture works best.',
      );
      const faviconPick = picture(
        'Favicon',
        saved.favicon,
        null,
        'The small picture in browser tabs and bookmarks. Choose a square PNG from the media library, 512 × 512 or larger.',
      );
      // Search engines and robots.txt.
      const engines = el(
        'select',
        { ariaLabel: 'Search engines' },
        el('option', { value: 'allow', textContent: 'Allow search engines to list the site' }),
        el('option', { value: 'block', textContent: 'Ask search engines not to list the site' }),
      );
      engines.value = saved.searchEngines === 'block' ? 'block' : 'allow';
      const robots = el('textarea', {
        value: saved.robots ?? '',
        rows: 6,
        maxLength: 5000,
        spellcheck: false,
        className: 'mono',
        placeholder: 'User-agent: *\nDisallow: /private/',
      });
      const robotsNote = el('p', { className: 'hint' });
      const drawEngines = () => {
        const block = engines.value === 'block';
        robots.disabled = block;
        robotsNote.textContent = block
          ? 'Every page is marked “noindex” and robots.txt asks all search engines to stay away. Use this for a site that is not ready yet. It is a request: it does not keep people out.'
          : `Leave it empty to use the site’s own robots.txt${code.siteUrl ? '' : ' (if it has one)'}.${code.siteUrl ? ' A line pointing to your sitemap is added for you.' : ''}`;
      };
      engines.onchange = drawEngines;
      drawColor();
      drawEngines();

      const values = () => ({
        name: name.value.trim(),
        message: message.value.trim(),
        color,
        logo: logoPick.get(),
        favicon: faviconPick.get(),
        searchEngines: engines.value,
        robots: robots.value,
      });
      const first = JSON.stringify(values());
      unsavedChanges = () => JSON.stringify(values()) !== first;
      const save = el('button', { className: 'primary', textContent: 'Save settings' });
      const form = el(
        'form',
        { className: 'settings' },
        el(
          'section',
          { className: 'card' },
          el('h2', { className: 'sub', textContent: 'Your site' }),
          field('Site name', name),
          el('p', {
            className: 'hint',
            textContent: 'Shown in the dashboard, on the sign-in screen, and after page titles where the site adds it.',
          }),
          field('Sign-in message', message),
        ),
        el(
          'section',
          { className: 'card' },
          el('h2', { className: 'sub', textContent: 'Look' }),
          el(
            'div',
            { className: 'field' },
            el('span', { className: 'label', textContent: 'Dashboard colour' }),
            el('div', { className: 'row' }, colorPick, colorNote, colorReset),
            el('span', { className: 'hint', textContent: 'People can still pick their own colour under Account.' }),
          ),
          logoPick.el,
          faviconPick.el,
        ),
        el(
          'section',
          { className: 'card' },
          el('h2', { className: 'sub', textContent: 'Search engines' }),
          field('Listing', engines),
          field('robots.txt', robots),
          robotsNote,
          el('a', { href: '/robots.txt', target: '_blank', rel: 'noopener', textContent: 'See the current robots.txt ↗' }),
        ),
        el('div', { className: 'row' }, save),
      );
      form.onsubmit = guard(async () => {
        const { inEffect } = await api('/settings', { method: 'PUT', body: values() });
        unsavedChanges = () => false;
        // The new name, colour and logo show at once.
        Object.assign(brand, { name: inEffect.name, logo: inEffect.logo, color: inEffect.color, message: inEffect.message });
        applyAccent(ownAccent() || brand.color);
        const sideBrand = document.querySelector('.side .brand');
        sideBrand?.querySelector('strong')?.replaceChildren(inEffect.name || location.host);
        sideBrand?.firstElementChild?.replaceWith(logo(inEffect.name || location.host));
        await open('Settings');
        toast('Settings saved.');
      });

      // What the code sets: shown so admins know where things come from, never changed from here.
      const yes = (v) => (v ? 'On' : 'Off');
      const facts = [
        ['Site address', code.siteUrl ?? 'Not set (seo.siteUrl): no sitemap or full links for search engines'],
        ['Public address for sign-in checks', code.origin ?? 'Not set (origin)'],
        ['Dashboard', code.dashboard],
        ['Content storage', code.storage],
        ['Uploads storage', code.mediaStorage ?? 'Same as content'],
        ['Languages', code.languages ? code.languages.join(', ') : 'One language'],
        ['Collections', code.collections.length ? code.collections.join(', ') : 'None'],
        ['Pages made in the dashboard', yes(code.pages)],
        ['Uploads allowed', `${code.uploadTypes.join(', ')}, up to ${Math.round(code.maxUploadBytes / 1048576)} MB`],
        ['Sign-in', code.signIn === 'site' ? 'Through the website’s own accounts' : 'Contentment accounts'],
        ['Single sign-on', code.singleSignOn ?? 'Off'],
        code.passwordRules ? ['New passwords need', code.passwordRules] : null,
        ['Password reset by email', yes(code.passwordResetEmail)],
        ['AI apps (hosted MCP)', yes(code.hostedMcp)],
        ['Webhooks', String(code.webhooks)],
        ['Secure cookies', yes(code.secureCookies)],
      ];
      const fromCode = el(
        'section',
        { className: 'card' },
        el('h2', { className: 'sub', textContent: 'Set in code' }),
        el('p', {
          className: 'hint',
          textContent:
            'These come from the site’s Contentment configuration (contentment.config.js). Security, storage and sign-in stay in code, where changes are reviewed, so they cannot be loosened from the dashboard. Ask your developer to change them.',
        }),
        el(
          'dl',
          { className: 'facts code-facts' },
          ...facts.filter(Boolean).flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]),
        ),
      );
      const updated = saved.updatedAt
        ? `Last changed ${new Date(saved.updatedAt).toLocaleString()}${saved.by ? ` by ${saved.by}` : ''}.`
        : '';
      return [head('Settings', `Site-wide settings. Changes apply as soon as you save. ${updated}`.trim()), form, fromCode];
    },

    async Redirects() {
      const list = await api('/redirects');
      const from = input({ required: true, placeholder: '/old-page or /old-folder/*' });
      const to = input({ required: true, placeholder: '/new-page or https://…' });
      const status = el('select');
      status.append(
        ...[
          [301, 'Permanent (301)'],
          [302, 'Temporary (302)'],
          [308, 'Permanent, keeps the method (308)'],
          [307, 'Temporary, keeps the method (307)'],
        ].map(([v, t]) => el('option', { value: v, textContent: t })),
      );
      const form = el(
        'form',
        { className: 'card' },
        el('h2', { className: 'sub', textContent: 'Add a redirect' }),
        el('p', {
          textContent:
            'When someone asks for the old address, your site sends them to the new one. Use this when you rename or remove a page.',
        }),
        el('p', {
          className: 'hint',
          textContent:
            'To move a whole folder, end both addresses with /*: /blog/* to /news/* sends /blog/2024/bread to /news/2024/bread. An exact address wins over a folder.',
        }),
        el('div', { className: 'stack two' }, field('Old address', from), field('New address', to)),
        field('Kind', status),
        el('button', { className: 'primary', textContent: 'Add redirect' }),
      );
      form.onsubmit = guard(async () => {
        await api('/redirects', { method: 'POST', body: { from: from.value.trim(), to: to.value.trim(), status: Number(status.value) } });
        await open('Redirects');
        toast('Redirect added.');
      });
      return [
        head('Redirects', 'Send visitors from old addresses to new ones.'),
        listOf(
          list.map((r) =>
            row({
              title: `${r.from} → ${r.to}`,
              meta: [`${r.status === 301 || r.status === 308 ? 'Permanent' : 'Temporary'} (${r.status})`, `added by ${r.by ?? 'unknown'}`],
              actions: [
                button(
                  'Remove',
                  guard(async () => {
                    await api('/redirects/' + r.id, { method: 'DELETE' });
                    await open('Redirects');
                    toast('Redirect removed.');
                  }),
                  'danger',
                ),
              ],
            }),
          ),
          'No redirects yet.',
        ),
        form,
      ];
    },

    async Users() {
      const users = await api('/users');
      const email = input({ type: 'email', required: true });
      const password = input({ type: 'password', autocomplete: 'new-password', required: true, minLength: pwMin });
      const newRole = roleSelect('editor');
      const form = el(
        'form',
        { className: 'card' },
        el('h2', { className: 'sub', textContent: 'Add a person' }),
        el('p', { textContent: 'Editors write drafts, publishers also publish, admins also manage people.' }),
        el('div', { className: 'stack two' }, field('Email', email), field('Role', newRole)),
        methods.has('password')
          ? field(`Temporary password (${pwHint})`, password)
          : el('p', { className: 'muted', textContent: 'They sign in with a code sent to this email address.' }),
        el('button', { className: 'primary', textContent: 'Add person' }),
      );
      form.onsubmit = guard(async () => {
        const body = { email: email.value, role: newRole.value, ...(methods.has('password') && { password: password.value }) };
        await api('/users', { method: 'POST', body });
        await open('Users');
        toast('Person added.');
      });
      const patch = async (u, body, done = 'Saved.') => {
        await api('/users/' + u.id, { method: 'PATCH', body });
        await open('Users');
        toast(done);
      };
      return [
        head('People', 'Who can sign in, and what they can do.'),
        listOf(
          users.map((u) => {
            const s = roleSelect(u.role);
            s.ariaLabel = `Role for ${u.email}`;
            s.style.cssText = 'width:auto;margin:0';
            s.onchange = guard(() => patch(u, { role: s.value }, 'Role changed.'));
            return row({
              lead: el('div', { className: 'avatar', textContent: u.email.charAt(0), ariaHidden: 'true' }),
              title: u.email,
              badges: [
                u.disabled ? badge('Switched off', 'danger') : null,
                u.sso ? badge('Single sign-on', 'muted') : null,
                u.totp ? badge('Two-step on', 'ok') : null,
              ],
              meta: u.scope ? [`Limited to ${describeScope(u.scope)}`] : [],
              actions: [
                s,
                more(`More actions for ${u.email}`, [
                  u.role !== 'admin'
                    ? button(
                        'Limits…',
                        guard(async () => {
                          const editor = scopeEditor(u.scope);
                          const ok = await modal(`Limits for ${u.email}`, (done) => [
                            el('p', { textContent: 'Choose where this person can work. Admins are never limited.' }),
                            editor.box,
                            el(
                              'div',
                              { className: 'row' },
                              button('Cancel', () => done(null)),
                              button('Save', () => done(true), 'primary'),
                            ),
                          ]);
                          if (ok) await patch(u, { scope: editor.read() });
                        }),
                      )
                    : null,
                  methods.has('password')
                    ? button(
                        'Set password…',
                        guard(async () => {
                          const pw = await modal(`New password for ${u.email}`, (done) => {
                            const p = input({ type: 'password', autocomplete: 'new-password', minLength: pwMin });
                            return [
                              field(`Password (${pwHint}). They are signed out everywhere.`, p),
                              el(
                                'div',
                                { className: 'row' },
                                button('Cancel', () => done(null)),
                                button('Set', () => done(p.value), 'primary'),
                              ),
                            ];
                          });
                          if (pw) await patch(u, { password: pw }, 'Password set.');
                        }),
                      )
                    : null,
                  u.totp
                    ? button(
                        'Reset two-step…',
                        guard(async () => {
                          if (await confirmBox(`Turn off two-step sign-in for ${u.email}?`, 'Reset')) await patch(u, { resetTotp: true });
                        }),
                      )
                    : null,
                  u.passkeys
                    ? button(
                        'Remove passkeys…',
                        guard(async () => {
                          if (
                            await confirmBox(
                              `Remove ${u.email}’s ${u.passkeys === 1 ? 'passkey' : `${u.passkeys} passkeys`}? They sign in another way and can add new ones.`,
                              'Remove',
                            )
                          )
                            await patch(u, { resetPasskeys: true }, 'Passkeys removed.');
                        }),
                      )
                    : null,
                  'line',
                  button(
                    u.disabled ? 'Switch on' : 'Switch off',
                    guard(() => patch(u, { disabled: !u.disabled })),
                    u.disabled ? '' : 'danger',
                  ),
                ]),
              ],
            });
          }),
          'No one yet.',
        ),
        form,
      ];
    },

    async Account() {
      const current = input({ type: 'password', autocomplete: 'current-password', required: true });
      const next = input({ type: 'password', autocomplete: 'new-password', required: true, minLength: pwMin });
      const form = el(
        'form',
        { className: 'card' },
        el('h2', { className: 'sub', textContent: 'Password' }),
        el('div', { className: 'stack two' }, field('Current password', current), field(`New password (${pwHint})`, next)),
        el('button', { textContent: 'Change password' }),
      );
      form.onsubmit = guard(async () => {
        await api('/password', { method: 'POST', body: { current: current.value, next: next.value } });
        form.reset();
        toast('Password changed.');
      });
      const twoFactor = el(
        'div',
        { className: 'card' },
        el('h2', { className: 'sub' }, 'Two-step sign-in ', me.totp ? badge('On', 'ok') : badge('Off', 'muted')),
      );
      if (me.totp) {
        twoFactor.append(
          el('p', { textContent: 'You need a code from your authenticator app to sign in.' }),
          button(
            'Turn off',
            guard(async () => {
              const result = await modal('Turn off two-step sign-in', (done) => {
                const password = input({ type: 'password', autocomplete: 'current-password' });
                const code = input({ autocomplete: 'one-time-code' });
                return [
                  methods.has('password') ? field('Password', password) : null,
                  field('Current code (or a recovery code)', code),
                  el(
                    'div',
                    { className: 'row' },
                    button('Cancel', () => done(null)),
                    button('Turn off', () => done({ password: password.value, code: code.value }), 'primary'),
                  ),
                ];
              });
              if (!result) return;
              await api('/2fa/disable', { method: 'POST', body: result });
              location.reload();
            }),
          ),
        );
      } else {
        twoFactor.append(
          el('p', { textContent: 'Adds a code from an app (Google Authenticator, 1Password, Authy…) to signing in.' }),
          button(
            'Set up',
            guard(async () => {
              const s = await api('/2fa/setup', { method: 'POST' });
              const codes = await modal('Set up two-step sign-in', (done) => {
                const code = input({ autocomplete: 'one-time-code', inputMode: 'numeric' });
                const msg = el('p', { className: 'error' });
                const qr = el('div', { style: 'width:200px;margin:8px auto' });
                qr.innerHTML = s.qr; // made by the server from our own data
                return [
                  el('p', { textContent: 'Scan this with your authenticator app, or type the key in.' }),
                  qr,
                  el('p', { textContent: s.secret, style: 'text-align:center;font-family:monospace;overflow-wrap:anywhere' }),
                  field('Code from the app', code),
                  msg,
                  el(
                    'div',
                    { className: 'row' },
                    button('Cancel', () => done(null)),
                    button(
                      'Turn on',
                      async () => {
                        try {
                          done(await api('/2fa/enable', { method: 'POST', body: { code: code.value } }));
                        } catch (e) {
                          msg.textContent = e.message;
                        }
                      },
                      'primary',
                    ),
                  ),
                ];
              });
              if (!codes) return;
              await modal('Save your recovery codes', (done) => [
                el('p', { textContent: 'Each works once if you lose your phone. Store them somewhere safe. They are not shown again.' }),
                el('pre', { textContent: codes.recovery.join('\n') }),
                el(
                  'div',
                  { className: 'row' },
                  button(
                    'I have saved them',
                    () => {
                      done(true);
                      location.reload();
                    },
                    'primary',
                  ),
                ),
              ]);
            }),
            'primary',
          ),
        );
      }
      const list = el('div');
      const showTokens = async () => {
        const tokens = await api('/tokens');
        list.replaceChildren(
          listOf(
            tokens.map((t) =>
              row({
                title: t.name,
                badges: [badge(t.cap, 'muted')],
                meta: [`Expires ${new Date(t.expires).toLocaleDateString()}`],
                actions: [
                  button(
                    'Revoke',
                    guard(async () => {
                      if (!(await confirmBox(`Revoke "${t.name}"? Anything using it stops working.`, 'Revoke'))) return;
                      await api('/tokens/' + t.id, { method: 'DELETE' });
                      await showTokens();
                      toast('Token revoked.');
                    }),
                    'danger',
                  ),
                ],
              }),
            ),
            'No tokens.',
          ),
        );
      };
      const name = input({ placeholder: 'e.g. Claude on my laptop', required: true, maxLength: 60 });
      const access = el('select');
      access.append(
        ...[
          ['read', 'Read only'],
          ['editor', 'Edit drafts (a person publishes)'],
          ...(canPublish ? [['publisher', 'Edit and publish']] : []),
          ...(role === 'admin' ? [['admin', 'Admin: also manage people (use sparingly)']] : []),
        ].map(([value, textContent]) => el('option', { value, textContent })),
      );
      access.value = 'editor';
      const days = input({ type: 'number', value: 90, min: 1, max: 365 });
      const made = el('div');
      const tokenScope = scopeEditor(me.user.scope);
      const create = el(
        'form',
        { className: 'card' },
        el('h2', { className: 'sub', textContent: 'API tokens for AI agents' }),
        el('p', {
          textContent:
            'A token lets an agent (through the Contentment MCP server) work as you, with at most the access you choose. Prefer “Edit drafts”.',
        }),
        field('Name', name),
        el('div', { className: 'stack two' }, field('Access', access), field('Expires after (days)', days)),
        el('details', {}, el('summary', { textContent: 'Limit what this token can reach (optional)' }), tokenScope.box),
        el('button', { textContent: 'Create token' }),
        made,
      );
      create.onsubmit = guard(async () => {
        const t = await api('/tokens', {
          method: 'POST',
          body: { name: name.value, cap: access.value, days: Number(days.value), scope: tokenScope.read() ?? undefined },
        });
        made.replaceChildren(
          el('p', { textContent: 'Copy this now. It is shown only once:', style: 'margin-top:14px' }),
          el('input', { value: t.token, readOnly: true, onfocus: (e) => e.target.select() }),
        );
        name.value = '';
        await showTokens();
      });
      if (!me.external) await showTokens();
      const top = head('Account', `${me.user.email} · ${role}`);
      // Accent colour, just for this person. Changes show at once; Save keeps them.
      const fallback = brand.color || getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#2456d6';
      const picker = input({ type: 'color', value: ownAccent() || (/^#[0-9a-f]{6}$/i.test(fallback) ? fallback : '#2456d6') });
      picker.oninput = () => applyAccent(picker.value);
      const keepAccent = async (color) => {
        if (me.external) {
          if (color) localStorage.setItem(ACCENT_KEY, color);
          else localStorage.removeItem(ACCENT_KEY);
        } else await api('/me/accent', { method: 'PUT', body: { color } });
        me.accent = me.external ? undefined : (color ?? undefined);
        applyAccent(color || brand.color);
      };
      const accent = el(
        'div',
        { className: 'card' },
        el('h2', { className: 'sub', textContent: 'Accent colour' }),
        el('p', {
          className: 'muted',
          textContent: `The colour of buttons and highlights in the dashboard, just for you. ${brand.color ? 'Without one you see the site’s colour.' : ''}`,
        }),
        el(
          'div',
          { className: 'row start' },
          field('Colour', picker),
          button(
            'Save',
            guard(async () => {
              await keepAccent(picker.value);
              toast('Accent colour saved.');
            }),
            'primary',
          ),
          button(
            brand.color ? 'Use the site’s colour' : 'Use the default',
            guard(async () => {
              await keepAccent(null);
              picker.value = /^#[0-9a-f]{6}$/i.test(fallback) ? fallback : '#2456d6';
              toast('Accent colour reset.');
            }),
          ),
        ),
      );
      // Passkeys: sign in with a fingerprint, face or device PIN instead of typing anything.
      const keys = el('div', { className: 'card' }, el('h2', { className: 'sub', textContent: 'Passkeys' }));
      const drawKeys = async (rows) => {
        rows ??= await api('/passkeys');
        const add = button(
          'Add a passkey',
          guard(async () => {
            if (!passkey.supported) throw new Error('This browser cannot make passkeys');
            let options;
            try {
              options = await api('/passkeys/options', { method: 'POST', body: {} });
            } catch (e) {
              // Signed in a while ago: the password again will do, where the site uses passwords.
              if (!methods.has('password') || !/sign out and in/.test(e.message)) throw e;
              const password = await modal('Confirm it is you', (done) => {
                const p = input({ type: 'password', autocomplete: 'current-password' });
                return [
                  field('Your password', p),
                  el(
                    'div',
                    { className: 'row' },
                    button('Cancel', () => done(null)),
                    button('Continue', () => done(p.value), 'primary'),
                  ),
                ];
              });
              if (password === null) return;
              options = await api('/passkeys/options', { method: 'POST', body: { password } });
            }
            let response;
            try {
              response = await passkey.create(options);
            } catch (e) {
              if (e.name === 'NotAllowedError' || e.name === 'AbortError') return;
              if (e.name === 'InvalidStateError') throw new Error('This device already has a passkey for your account', { cause: e });
              throw e;
            }
            const guess = /Mac|iPhone|iPad/.test(navigator.userAgent)
              ? 'Apple device'
              : /Android/.test(navigator.userAgent)
                ? 'Android device'
                : /Windows/.test(navigator.userAgent)
                  ? 'Windows device'
                  : 'Passkey';
            const name = await modal('Name this passkey', (done) => {
              const n = input({ value: guess, maxLength: 60 });
              return [
                el('p', { className: 'muted', textContent: 'So you can tell your passkeys apart, for example “Work laptop”.' }),
                field('Name', n),
                el(
                  'div',
                  { className: 'row' },
                  button('Save', () => done(n.value), 'primary'),
                ),
              ];
            });
            await drawKeys(await api('/passkeys', { method: 'POST', body: { response, name: name ?? guess } }));
            toast('Passkey added.');
          }),
          rows.length ? '' : 'primary',
        );
        keys.replaceChildren(
          ...[
            el('h2', { className: 'sub' }, 'Passkeys ', rows.length ? badge(String(rows.length), 'ok') : badge('None', 'muted')),
            el('p', {
              className: 'muted',
              textContent:
                'Sign in with your fingerprint, face or device PIN instead of typing anything. Passkeys cannot be guessed or phished, and they skip the two-step code.',
            }),
            rows.length
              ? listOf(
                  rows.map((k) =>
                    row({
                      title: k.name,
                      meta: [
                        `Added ${new Date(k.createdAt).toLocaleDateString()}`,
                        k.lastUsed ? `last used ${ago(k.lastUsed)}` : 'not used yet',
                      ],
                      actions: [
                        button(
                          'Remove',
                          guard(async () => {
                            if (!(await confirmBox(`Remove the passkey “${k.name}”? It stops working for this site.`, 'Remove'))) return;
                            await drawKeys(await api(`/passkeys/${k.id}`, { method: 'DELETE' }));
                            toast('Passkey removed.');
                          }),
                          'danger',
                        ),
                      ],
                    }),
                  ),
                  '',
                )
              : null,
            passkey.supported ? add : el('p', { className: 'muted', textContent: 'This browser cannot make passkeys.' }),
          ].filter(Boolean),
        );
      };
      if (!me.external && methods.has('passkey')) await drawKeys();
      // Host-site logins: passwords and two-step sign-in belong to the site, not here.
      if (me.external) return [top, accent];
      return [
        top,
        methods.has('password') ? form : null,
        methods.has('passkey') ? keys : null,
        twoFactor,
        accent,
        create,
        el('h2', { textContent: 'Your tokens' }),
        list,
      ].filter(Boolean);
    },
  };

  // ---- Collections ------------------------------------------------------------
  const collections = await api('/collections');
  const titleOf = (c, value) => String(value?.[c.titleField] ?? '') || '(untitled)';

  /** A form for every field. Returns the element and a function reading its values. */
  let activeRich = null; // the rich-text box that last had the cursor
  const optionsCache = new Map();
  const optionsFor = (name) => {
    if (!optionsCache.has(name)) optionsCache.set(name, api(`/collections/${name}/options`));
    return optionsCache.get(name);
  };

  // Pickers and list buttons change values without typing; this tells the editor something changed.
  const changed = (node) => node.dispatchEvent(new Event('change', { bubbles: true }));

  /** One control per field. Lists hold a small form per entry. Returns { box, read }. */
  function fieldsForm(fields, value, inner = false) {
    const readers = {};
    const box = el('div', inner ? { className: 'subform' } : {});
    for (const f of fields) {
      const v = value?.[f.name];
      const label = f.required ? `${f.label} *` : f.label;
      let control;
      if (f.type === 'rich') {
        const area = el('div', { className: 'rich', contentEditable: 'true', innerHTML: v ?? '' });
        area.setAttribute('role', 'textbox');
        area.ariaLabel = f.label;
        area.addEventListener('focus', () => {
          activeRich = area;
        });
        const tools = richTools(() => activeRich ?? area, {
          embeds: !!me.embeds,
          say: (t) => {
            notice.textContent = t;
          },
        });
        box.append(el('div', { className: 'field-block' }, el('span', { className: 'fieldset-label', textContent: label }), tools, area));
        readers[f.name] = () => area.innerHTML;
        continue;
      }
      if (f.type === 'sections') {
        let current = Array.isArray(v) ? v : [];
        const summary = el('span', { className: 'value' });
        const show = () => {
          const kinds = current.map((b) => SECTION_NAMES[b.type] ?? b.type);
          summary.textContent = current.length
            ? `${current.length} ${current.length === 1 ? 'block' : 'blocks'}: ${[...new Set(kinds)].join(', ')}`
            : 'Empty';
        };
        const choose = button(
          'Edit content',
          guard(async () => {
            const next = await editSections(current, { embeds: !!me.embeds, ok: 'Done' });
            if (next) {
              current = next;
              show();
              changed(summary);
            }
          }),
        );
        choose.ariaLabel = `Edit ${f.label}`;
        show();
        box.append(
          el(
            'div',
            { className: 'field-block' },
            el('span', { className: 'fieldset-label', textContent: label }),
            el('div', { className: 'picker' }, summary, choose),
          ),
        );
        readers[f.name] = () => current;
        continue;
      }
      if (f.type === 'image' || f.type === 'link') {
        let current = v ?? (f.type === 'image' ? { src: '', alt: '' } : { href: '', text: '' });
        const summary = el('span', { className: 'value' });
        const thumb = f.type === 'image' ? el('img', { className: 'thumb', alt: '' }) : null;
        const show = () => {
          summary.textContent =
            current.src || current.href
              ? f.type === 'image'
                ? current.alt || current.src
                : `${current.text || current.href} → ${current.href}`
              : 'None chosen';
          summary.title = summary.textContent;
          if (thumb) {
            thumb.hidden = !current.src;
            if (current.src) thumb.src = current.src;
            thumb.style.objectPosition = current.focus ? `${current.focus.x}% ${current.focus.y}%` : '';
          }
        };
        const choose = button(
          f.type === 'image' ? 'Choose image' : 'Edit link',
          guard(async () => {
            const next = await (f.type === 'image' ? pickImage(current, { focus: true }) : editLink(current));
            if (next) {
              current = next;
              show();
              changed(summary);
            }
          }),
        );
        choose.ariaLabel = `${f.type === 'image' ? 'Choose' : 'Edit'} ${f.label}`;
        show();
        box.append(
          el(
            'div',
            { className: 'field-block' },
            el('span', { className: 'fieldset-label', textContent: label }),
            el('div', { className: 'picker' }, thumb, summary, choose),
          ),
        );
        readers[f.name] = () => current;
        continue;
      }
      if (f.type === 'relation') {
        control = el('select', f.many ? { multiple: true, size: 6 } : {});
        if (!f.many) control.append(el('option', { value: '', textContent: '—' }));
        const chosen = new Set(f.many ? (v ?? []) : v ? [v] : []);
        let loaded = false;
        optionsFor(f.collection)
          .then((list) => {
            loaded = true;
            control.append(...list.map((o) => el('option', { value: o.id, textContent: o.title, selected: chosen.has(o.id) })));
            // Anything chosen earlier that no longer exists stays visible so it is not dropped silently.
            for (const id of chosen)
              if (!list.some((o) => o.id === id))
                control.append(el('option', { value: id, textContent: `(missing) ${id}`, selected: true }));
          })
          .catch((e) => {
            notice.textContent = e.message;
          });
        // Until the choices arrive the stored value stands, so a quick save never clears it.
        // A list keeps its stored order while the same items stay chosen.
        readers[f.name] = () => {
          if (!loaded) return f.many ? [...chosen] : (v ?? null);
          if (!f.many) return control.value || null;
          const picked = [...control.selectedOptions].map((o) => o.value);
          return picked.length === chosen.size && picked.every((id) => chosen.has(id)) ? [...chosen] : picked;
        };
        box.append(field(f.many ? `${label} (hold Ctrl or ⌘ to choose several)` : label, control));
        continue;
      }
      if (f.type === 'list') {
        const rows = el('div');
        const entries = [];
        const addButton = button(`+ Add ${f.label.toLowerCase()}`, () => add({}));
        const refresh = () => {
          addButton.hidden = entries.length >= f.max;
        };
        function add(data) {
          const form = fieldsForm(f.fields, data, true);
          const entry = { form };
          const move = (by) => () => {
            const at = entries.indexOf(entry),
              to = at + by;
            if (to < 0 || to >= entries.length) return;
            entries.splice(at, 1);
            entries.splice(to, 0, entry);
            rows.replaceChildren(...entries.map((x) => x.node));
            changed(rows);
          };
          const up = button('↑', move(-1));
          up.ariaLabel = 'Move up';
          const down = button('↓', move(1));
          down.ariaLabel = 'Move down';
          entry.node = el(
            'div',
            { className: 'card block' },
            form.box,
            el(
              'div',
              { className: 'actions' },
              up,
              down,
              button(
                'Remove',
                () => {
                  entries.splice(entries.indexOf(entry), 1);
                  entry.node.remove();
                  refresh();
                  changed(rows);
                },
                'danger',
              ),
            ),
          );
          entries.push(entry);
          rows.append(entry.node);
          refresh();
          changed(rows);
        }
        for (const row of v ?? []) add(row);
        box.append(
          el('div', { className: 'field-block' }, el('span', { className: 'fieldset-label', textContent: label }), rows, addButton),
        );
        readers[f.name] = () => entries.map((e) => e.form.read());
        continue;
      }
      if (f.type === 'boolean') {
        control = input({ type: 'checkbox', checked: !!v });
        readers[f.name] = () => control.checked;
        box.append(el('label', {}, control, label));
        continue;
      }
      if (f.type === 'select') {
        control = el('select');
        control.append(...['', ...f.options].map((o) => el('option', { value: o, textContent: o || '—' })));
      } else control = input({ type: f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text', step: 'any' });
      control.value = v ?? '';
      if (f.path) control.placeholder = '/about or /about/our-team';
      readers[f.name] = () => control.value;
      box.append(field(label, control));
    }
    return { box, read: () => Object.fromEntries(Object.entries(readers).map(([k, read]) => [k, read()])) };
  }

  /** Makes a link anyone can open to see drafts for a while, and shows it for copying. */
  async function previewLink(base) {
    const hours = await modal('Preview link', (done) => {
      const pick = el('select');
      pick.append(
        ...[
          [24, '1 day'],
          [72, '3 days'],
          [168, '7 days'],
        ].map(([h, t]) => el('option', { value: h, textContent: t })),
      );
      return [
        el('p', { textContent: 'Anyone with the link can see your unpublished changes until it expires.' }),
        field('Lasts for', pick),
        el(
          'div',
          { className: 'row' },
          button('Cancel', () => done(null)),
          button('Create link', () => done(Number(pick.value)), 'primary'),
        ),
      ];
    });
    if (!hours) return;
    const { token } = await api('/previews', { method: 'POST', body: { hours } });
    const address = new URL(base, location.origin);
    address.searchParams.set('cms-preview', token);
    await modal('Preview link', (done) => {
      const box = el('input', { value: address.href, readOnly: true });
      box.onfocus = () => box.select();
      return [
        field('Copy this link', box),
        el(
          'div',
          { className: 'row' },
          button('Close', () => done(true)),
        ),
      ];
    });
  }

  const state = {}; // per collection: search text and page
  // The item being edited says whether it has changes that are not saved yet.
  let unsavedChanges = () => false;
  addEventListener('beforeunload', (e) => {
    if (unsavedChanges()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  /** Takes an item off the website and keeps it (for site pages: archiving). True when done. */
  async function archive(c, item) {
    const ask = c.served
      ? `Archive "${titleOf(c, valueOf(item))}"? It comes off the website at ${valueOf(item).path} and is kept here, so you can publish it again.`
      : 'Remove this from the website? The draft is kept.';
    if (!(await confirmBox(ask, c.served ? 'Archive' : 'Unpublish'))) return false;
    await api(`/collections/${c.name}/items/${item.id}/unpublish`, { method: 'POST', body: { rev: item.rev } });
    if (c.served) sessionStorage.removeItem(SCAN_KEY); // the site's pages changed: read them again
    toast(c.served ? 'Archived.' : 'Unpublished.');
    return true;
  }
  /** Deletes an item and its history for good. True when done. */
  async function removeItem(c, item) {
    const others = item.shared?.length || item.otherDrafts ? ' Everyone’s drafts of it go too.' : '';
    if (!(await confirmBox(`Delete "${titleOf(c, valueOf(item))}" and its history?${others} This cannot be undone.`, 'Delete')))
      return false;
    await api(`/collections/${c.name}/items/${item.id}`, { method: 'DELETE', body: { rev: item.rev } });
    if (c.served) sessionStorage.removeItem(SCAN_KEY);
    toast('Deleted.');
    return true;
  }

  /**
   * A nested collection's arrangement: drag items to reorder them, or drop one on the right half of another to put it
   * inside. The buttons do the same from the keyboard. Publishers save it, and the site changes at once.
   */
  async function arrangeView(c) {
    const data = await api(`/collections/${c.name}/tree`);
    const byId = new Map(data.items.map((it) => [it.id, it]));
    // Flat, in display order: [{ id, depth }], each item followed by everything inside it.
    const place = new Map(data.nodes.map(([id, parent], i) => [id, { parent, i }]));
    const kids = new Map();
    const order = (a, b) => (place.get(a.id)?.i ?? Infinity) - (place.get(b.id)?.i ?? Infinity) || a.createdAt - b.createdAt;
    const known = (id) => byId.has(id);
    for (const it of [...data.items].sort(order)) {
      let parent = place.get(it.id)?.parent ?? null;
      if (parent !== null && !known(parent)) parent = null;
      if (!kids.has(parent)) kids.set(parent, []);
      kids.get(parent).push(it.id);
    }
    let flat = [];
    const seen = new Set();
    const walk = (parent, depth) => {
      for (const id of kids.get(parent) ?? []) {
        if (seen.has(id)) continue; // a loop in an old arrangement
        seen.add(id);
        flat.push({ id, depth: Math.min(depth, data.maxDepth - 1) });
        walk(id, depth + 1);
      }
    };
    walk(null, 0);
    for (const it of data.items) if (!seen.has(it.id)) flat.push({ id: it.id, depth: 0 });
    const original = JSON.stringify(flat);
    let rev = data.rev;

    const end = (i) => {
      let j = i + 1;
      while (j < flat.length && flat[j].depth > flat[i].depth) j++;
      return j; // one past the item's last descendant
    };
    const deepest = (i) => Math.max(...flat.slice(i, end(i)).map((n) => n.depth)) - flat[i].depth;
    const prevSibling = (i) => {
      for (let k = i - 1; k >= 0 && flat[k].depth >= flat[i].depth; k--) if (flat[k].depth === flat[i].depth) return k;
      return -1;
    };
    const nextSibling = (i) => {
      const j = end(i);
      return j < flat.length && flat[j].depth === flat[i].depth ? j : -1;
    };
    /** Moves item i (with what is inside it) to index `to` of the list without it, at a new depth. */
    const move = (i, to, depth) => {
      if (depth < 0 || depth + deepest(i) > data.maxDepth - 1) {
        toast(`Items can be at most ${data.maxDepth} level${data.maxDepth === 1 ? '' : 's'} deep.`);
        return false;
      }
      const part = flat.splice(i, end(i) - i);
      const shift = depth - part[0].depth;
      flat.splice(to, 0, ...part.map((n) => ({ ...n, depth: n.depth + shift })));
      return true;
    };
    const ops = {
      up(i) {
        const k = prevSibling(i);
        if (k >= 0) move(i, k, flat[i].depth);
      },
      down(i) {
        const k = nextSibling(i);
        if (k < 0) return;
        const after = end(k) - (end(i) - i);
        move(i, after, flat[i].depth);
      },
      in(i) {
        if (prevSibling(i) >= 0) move(i, i, flat[i].depth + 1);
      },
      out(i) {
        if (!flat[i].depth) return;
        let p = i - 1;
        while (flat[p].depth >= flat[i].depth) p--;
        const size = end(i) - i;
        const after = end(p) - size;
        move(i, after, flat[i].depth - 1);
      },
    };

    const box = el('div', { className: 'card arrange' });
    const status = el('span', { className: 'muted', ariaLive: 'polite' });
    const save = canPublish
      ? button(
          'Save arrangement',
          guard(async () => {
            const nodes = flat.map((n, i) => {
              let p = i - 1;
              while (p >= 0 && flat[p].depth >= n.depth) p--;
              return { id: n.id, parent: n.depth && p >= 0 ? flat[p].id : null };
            });
            const saved = await api(`/collections/${c.name}/tree`, { method: 'PUT', body: { nodes, rev }, busy: 'Saving' });
            rev = saved.rev;
            savedAs = JSON.stringify(flat);
            draw();
            toast('Arrangement saved. The site shows it now.');
          }),
          'primary',
        )
      : null;
    let savedAs = original;
    let dragging = -1;
    const draw = (focus) => {
      const changed = JSON.stringify(flat) !== savedAs;
      unsavedChanges = () => JSON.stringify(flat) !== savedAs;
      if (save) save.disabled = !changed;
      status.textContent = changed ? 'Not saved yet' : '';
      const rows = flat.map((n, i) => {
        const it = byId.get(n.id);
        const tool = (label, ic, fn, enabled) => {
          const b = el(
            'button',
            { type: 'button', className: 'tool', ariaLabel: `${label}: ${it.title}`, title: label, disabled: !enabled },
            ic,
          );
          b.onclick = () => {
            fn(i);
            const at = flat.findIndex((x) => x.id === n.id);
            draw([at, label]);
          };
          return b;
        };
        const r = el(
          'div',
          { className: 'arr-row', draggable: canPublish },
          canPublish ? el('span', { className: 'grip', ariaHidden: 'true', textContent: '⋮⋮' }) : null,
          el('span', { className: 'arr-title' }, el('strong', { textContent: it.title }), it.live ? null : badge('Not published', 'muted')),
          canPublish
            ? el(
                'span',
                { className: 'arr-tools' },
                tool('Move up', '↑', ops.up, prevSibling(i) >= 0),
                tool('Move down', '↓', ops.down, nextSibling(i) >= 0),
                tool('Out a level', '←', ops.out, n.depth > 0),
                tool('Inside the one above', '→', ops.in, prevSibling(i) >= 0 && n.depth + 1 + deepest(i) <= data.maxDepth - 1),
              )
            : null,
          button(
            'Edit',
            guard(() => openItem(c, n.id)),
          ),
        );
        r.style.setProperty('--depth', n.depth);
        r.dataset.i = i;
        r.ondragstart = (e) => {
          dragging = i;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', it.title);
          r.classList.add('dragging');
        };
        r.ondragend = () => {
          dragging = -1;
          draw();
        };
        // Where a drop lands: above or below this row, or inside it when over the right half.
        const where = (e) => {
          const b = r.getBoundingClientRect();
          if (e.clientY < b.top + b.height / 2) return 'before';
          return e.clientX > b.left + b.width / 2 ? 'inside' : 'after';
        };
        r.ondragover = (e) => {
          if (dragging < 0 || (i >= dragging && i < end(dragging))) return; // never into itself
          e.preventDefault();
          r.dataset.drop = where(e);
        };
        r.ondragleave = () => delete r.dataset.drop;
        r.ondrop = (e) => {
          e.preventDefault();
          if (dragging < 0 || (i >= dragging && i < end(dragging))) return;
          const mode = where(e);
          const size = end(dragging) - dragging;
          const target = flat[i];
          // Index in the list once the dragged part is taken out.
          const fix = (k) => (k > dragging ? k - size : k);
          if (mode === 'before') move(dragging, fix(i), target.depth);
          else if (mode === 'inside') move(dragging, fix(i) + 1, target.depth + 1);
          else move(dragging, fix(end(i)), target.depth);
          dragging = -1;
          draw();
        };
        return r;
      });
      box.replaceChildren(
        el('p', {
          className: 'muted',
          textContent: canPublish
            ? 'Drag to reorder. Drop on the right half of an item to put it inside. Items inside one that is not published stay hidden too.'
            : 'How these sit inside each other on the site. Publishers can change it.',
        }),
        rows.length
          ? el('div', { className: 'arr-list' }, ...rows)
          : el('p', { textContent: 'Nothing here yet. Choose New to add the first one.' }),
        canPublish
          ? el(
              'div',
              { className: 'row start' },
              save,
              button('Undo changes', () => {
                flat = JSON.parse(savedAs);
                draw();
              }),
              status,
            )
          : null,
      );
      // Keep the keyboard where it was after a move.
      if (focus) box.querySelectorAll('.arr-row')[focus[0]]?.querySelector(`[title="${focus[1]}"]`)?.focus();
    };
    draw();
    return box;
  }

  /** Publish now or at a set time. Resolves to undefined (now), a time, or null (cancelled). */
  function askPublish(title) {
    return modal(`Publish ${title}`, (done) => {
      const later = input({ type: 'checkbox' });
      const when = input({ type: 'datetime-local', ariaLabel: 'Publish at (your local time)', disabled: true });
      const go = el('button', { type: 'button', className: 'primary', textContent: 'Publish now' });
      const sync = () => {
        when.disabled = !later.checked;
        go.textContent = later.checked ? 'Schedule' : 'Publish now';
        go.disabled = later.checked && !(new Date(when.value).getTime() > Date.now());
      };
      later.onchange = sync;
      when.oninput = sync;
      go.onclick = () => done(later.checked ? new Date(when.value).getTime() : undefined);
      return [
        el('p', { className: 'muted', textContent: 'Visitors see it as soon as it is published.' }),
        el('div', { className: 'when' }, el('label', { className: 'choice' }, later, ' Publish later, at'), when),
        el(
          'div',
          { className: 'row' },
          button('Cancel', () => done(null)),
          go,
        ),
      ];
    });
  }

  /** A language's name in the person's own language ("French"), or its code if the browser does not know it. */
  const langName = (code) => {
    try {
      return new Intl.DisplayNames([navigator.language, 'en'], { type: 'language' }).of(code) ?? code;
    } catch {
      return code;
    }
  };
  const TRANSLATION_STATUS = { published: 'Published', changed: 'Draft', unpublished: 'Draft' };
  /** A short, readable form of a stored value, to show the original beside its translation. Never as HTML. */
  function plainValue(f, v) {
    if (v === null || v === undefined || v === '') return '';
    if (f.type === 'rich') return new DOMParser().parseFromString(String(v), 'text/html').body.textContent.trim();
    if (f.type === 'sections') return Array.isArray(v) && v.length ? `${v.length} ${v.length === 1 ? 'block' : 'blocks'}` : '';
    if (f.type === 'link') return v.href ? `${v.text || v.href} → ${v.href}` : '';
    if (f.type === 'image') return v.src ? v.alt || v.src : '';
    if (f.type === 'list') return Array.isArray(v) && v.length ? `${v.length} ${v.length === 1 ? 'entry' : 'entries'}` : '';
    return String(v);
  }

  /**
   * One item, or (lang) its translation into another language: the same drafts, review, sharing, history and publishing,
   * on the fields that are translated, with the default language's values shown beside them as a guide.
   */
  async function itemEditor(c, id, lang = null) {
    const path = `/collections/${c.name}/items`;
    const LANGS = me.languages;
    const translatable = c.fields.filter((f) => f.translate);
    const languagesShown = !!(LANGS && id && translatable.length);
    if (!languagesShown || lang === LANGS.default || !LANGS.all.includes(lang)) lang = null;
    let item = id ? await api(`${path}/${id}`) : null;
    // Where this item (or translation) is: a new item has its address once it is first saved.
    let docPath = lang ? `${path}/${id}/translations/${lang}` : `${path}/${id}`;
    let doc = lang ? await api(docPath) : item;
    // Drafts are personal: you edit your own, or what is live, or else start from a draft someone shared with you.
    const original = item && valueOf(item);
    const shown = lang ? (doc.value ?? doc.shared?.[0]?.value ?? null) : original;
    // A translation's own title, or the original's while it has none.
    const title = item ? titleOf(c, lang && shown?.[c.titleField] ? shown : original) : null;
    // In a translation nothing is required: a field left empty shows the default language's value.
    const fields = lang ? translatable.map((f) => ({ ...f, required: false })) : c.fields;
    const form = fieldsForm(fields, shown ?? {});
    if (lang) {
      // Under each field, what it says in the default language. Each field is one element of the form, in order.
      const parts = [...form.box.children];
      fields.forEach((f, i) => {
        const text = plainValue(f, original[f.name]);
        parts[i]?.after(
          el(
            'p',
            { className: 'original' },
            el('span', { textContent: `${langName(LANGS.default)}: ` }),
            text ? text.slice(0, 300) + (text.length > 300 ? '…' : '') : el('em', { textContent: 'empty' }),
          ),
        );
      });
    }
    // A translation's address is chosen the first time it is saved (from its title, or as written here), then kept.
    const slugInput =
      lang && !doc.slug && !c.served
        ? input({ placeholder: 'Made from the title', maxLength: 80, ariaLabel: `Address in ${langName(lang)}` })
        : null;
    // Compare with what was last saved, so changes from pickers count too.
    const snapshot = () => {
      try {
        return JSON.stringify([form.read(), slugInput?.value ?? '']);
      } catch {
        return null;
      }
    };
    let saved = snapshot();
    unsavedChanges = () => snapshot() !== saved;
    const save = async () => {
      if (lang)
        doc = await api(docPath, { method: 'PUT', body: { value: form.read(), rev: doc.rev, slug: slugInput?.value || undefined } });
      else {
        item = item
          ? await api(`${path}/${item.id}`, { method: 'PUT', body: { value: form.read(), rev: item.rev } })
          : await api(path, { method: 'POST', body: { value: form.read() } });
        if (!id) remember(hashFor(`collection:${c.name}`, item.id), false);
        id = item.id;
        doc = item;
        docPath = `${path}/${id}`;
      }
      saved = snapshot();
    };
    const back = () => open(c.served ? 'Pages' : `collection:${c.name}`);
    const redraw = async () => view.replaceChildren(...(await itemEditor(c, id, lang)));
    const act = (label, fn, cls) => button(label, guard(fn), cls);
    const here = lang ? ` (${langName(lang)})` : '';
    const publish = async (at) => {
      await save();
      await api(`${docPath}/publish`, { method: 'POST', body: { rev: doc.rev, at } });
      if (c.served) sessionStorage.removeItem(SCAN_KEY);
      await redraw();
      toast(at ? 'Scheduled.' : 'Published.');
    };
    const live = doc && doc.status !== 'unpublished';
    const backLink = el('a', {
      className: 'back',
      href: c.served ? hashFor('Pages') : hashFor(`collection:${c.name}`),
      textContent: `← ${c.served ? 'Pages' : c.label}`,
    });
    backLink.onclick = guard(back);
    // Where it is on the site in this language: a page keeps its address under the language's prefix.
    const prefix = lang ? `/${lang}` : '';
    const slug = lang ? (doc.slug ?? item.slug) : item?.slug;
    const facts = el('dl', { className: 'facts' });
    const fact = (k, v) => v && facts.append(el('dt', { textContent: k }), el('dd', { textContent: v, title: v }));
    const started = !lang || doc.value !== null || doc.shared.length || doc.status !== 'unpublished';
    fact('Status', !item ? 'New, not saved' : started ? (STATUS[doc.status]?.[0] ?? doc.status) : 'Not translated yet');
    if (doc?.scheduled.length) fact('Scheduled', new Date(doc.scheduled[0].at).toLocaleString());
    if (c.served) fact('Address', original?.path ? prefix + original.path : null);
    else if (!slugInput) fact('Address', lang && !doc.slug ? `${slug} (as in ${langName(LANGS.default)})` : slug);
    if (doc) fact('Your draft', doc.mine ? 'Yes' : 'None yet');
    if (doc?.updatedAt) fact('Saved', ago(doc.updatedAt));
    // Publish… asks once: now, or later at a chosen time (as on the page's own editing bar).
    const publishButton = canPublish
      ? act(
          'Publish…',
          async () => {
            const at = await askPublish(item ? `${title}${here}` : 'this new item');
            if (at !== null) await publish(at);
          },
          'primary',
        )
      : null;
    // Nothing to publish when the saved version is already live and nothing has been typed since.
    const syncPublish = () => {
      // Publish acts on your own draft (saving first); drafts others shared are published from Shared drafts.
      if (publishButton) publishButton.disabled = !!doc && !doc.mine && !unsavedChanges();
    };
    syncPublish();
    form.box.addEventListener('input', syncPublish);
    form.box.addEventListener('change', syncPublish);
    slugInput?.addEventListener('input', syncPublish);
    const named = `${title}${here}`;
    const side = [
      // A translation nobody has started has nothing to comment on or review yet.
      doc && started ? reviewButtons(doc, docPath, redraw) : [],
      doc?.shared.length
        ? act(`Shared drafts (${doc.shared.length})…`, async () => {
            const body = (value) => ({ value, rev: doc.rev });
            if (await sharedDrafts(doc, docPath, { title: named, show: (v) => titleOf(c, v), body })) await redraw();
          })
        : null,
      doc?.mine
        ? act(doc.share ? 'Sharing…' : 'Share…', async () => {
            if (await shareDraft(doc, docPath, named)) await redraw();
          })
        : null,
      item && (c.url || c.served)
        ? act('Preview link', async () => {
            await previewLink(prefix + (c.served ? original.path : c.url.replace('{slug}', slug)));
          })
        : null,
      c.served && item?.status !== 'unpublished' ? act('View page', () => window.open(prefix + original.path, '_blank', 'noopener')) : null,
      doc && started
        ? act('History', async () => {
            if (await history(doc, docPath, named, (v) => titleOf(c, v))) await redraw();
          })
        : null,
      // Throwing away your draft goes back to what is live (an item nobody else has drafts of is deleted instead).
      doc?.mine && (lang || live || doc.shared.length || doc.otherDrafts)
        ? act('Discard my draft', async () => {
            if (!(await confirmBox('Throw away your draft? Others’ drafts and what is published stay as they are.', 'Discard'))) return;
            await api(`${docPath}/discard`, { method: 'POST', body: { rev: doc.rev } });
            unsavedChanges = () => false;
            await redraw();
            toast('Draft discarded.');
          })
        : null,
    ]
      .flat()
      .filter(Boolean);
    const danger = [
      canPublish && lang && (live || doc.scheduled.length)
        ? act('Unpublish translation', async () => {
            const ask = `Take the ${langName(lang)} translation off the website? Visitors see the ${langName(LANGS.default)} text instead. The draft is kept.`;
            if (!(await confirmBox(ask, 'Unpublish'))) return;
            await api(`${docPath}/unpublish`, { method: 'POST', body: { rev: doc.rev } });
            await redraw();
          })
        : null,
      canPublish && !lang && (live || item?.scheduled.length)
        ? act(c.served ? 'Archive' : 'Unpublish', async () => {
            if (!(await archive(c, item))) return;
            await redraw();
          })
        : null,
      item && !lang
        ? act(
            'Delete',
            async () => {
              if (!(await removeItem(c, item))) return;
              unsavedChanges = () => false;
              await back();
            },
            'danger',
          )
        : null,
    ].filter(Boolean);
    // One button per language, each with how far its translation has got.
    let switcher = null;
    if (languagesShown) {
      const others = await Promise.all(
        LANGS.all.map(async (l) =>
          l === LANGS.default ? item : l === lang ? doc : api(`${path}/${id}/translations/${l}`).catch(() => null),
        ),
      );
      switcher = el(
        'div',
        { className: 'seg languages', role: 'group', ariaLabel: 'Language' },
        ...LANGS.all.map((l, i) => {
          const d = others[i];
          const state =
            l === LANGS.default
              ? STATUS[item.status]?.[0]
              : !d || (d.value === null && !d.shared?.length && d.status === 'unpublished')
                ? 'Not translated'
                : (TRANSLATION_STATUS[d.status] ?? d.status);
          const b = el('button', { type: 'button' }, langName(l), el('span', { className: 'count', textContent: state ?? '' }));
          b.setAttribute('aria-pressed', String((lang ?? LANGS.default) === l));
          b.onclick = guard(() => openItem(c, id, { lang: l === LANGS.default ? null : l }));
          return b;
        }),
      );
    }
    return [
      backLink,
      el(
        'div',
        { className: 'head' },
        el(
          'div',
          {},
          el(
            'h1',
            {},
            item ? title : c.served ? 'New page' : `New ${c.label.toLowerCase()} item`,
            ' ',
            ...(doc ? [started ? statusBadge(doc) : badge('Not translated yet', 'muted'), reviewBadge(doc), ...shareBadges(doc)] : []),
          ),
        ),
      ),
      switcher,
      lang
        ? el('p', {
            className: 'muted',
            textContent: `Fields left empty show the ${langName(LANGS.default)} text. ${
              translatable.length < c.fields.length
                ? `Other fields are the same in every language: change them in ${langName(LANGS.default)}.`
                : ''
            }`,
          })
        : null,
      el(
        'div',
        { className: 'editor' },
        el('div', { className: 'card' }, form.box),
        el(
          'aside',
          {},
          el(
            'section',
            { className: 'card' },
            el('h2', { textContent: 'Publishing' }),
            facts,
            slugInput ? field(`Address in ${langName(lang)} (optional)`, slugInput) : null,
            el(
              'div',
              { className: 'stack' },
              publishButton,
              act('Save draft', async () => {
                await save();
                await redraw();
                toast('Draft saved.');
              }),
            ),
          ),
          side.length || danger.length
            ? el('section', { className: 'card side-actions' }, ...side, side.length && danger.length ? el('hr') : null, ...danger)
            : null,
        ),
      ),
    ].filter(Boolean);
  }

  /** In lists, how far each translation has got: "FR" (published), "FR draft", or "FR missing". */
  const translationBadges = (item) =>
    Object.entries(item.translations ?? {}).map(([l, status]) => {
      const text = `${l.toUpperCase()}${status === 'published' ? '' : status ? ' draft' : ' missing'}`;
      const b = badge(text, status === 'published' ? 'ok' : status ? 'warn' : 'muted');
      b.title = `${langName(l)}: ${status === 'published' ? 'published' : status ? 'draft, not published' : 'not translated'}`;
      return b;
    });

  // Collections get their own keys, so one named "media" or "users" never replaces a built-in screen.
  const NAMES = { Content: 'Text content', SEO: 'SEO', Users: 'People' };
  const labels = Object.fromEntries(Object.keys(views).map((k) => [k, NAMES[k] ?? k]));
  for (const c of collections) {
    const key = `collection:${c.name}`;
    labels[key] = Object.values(labels).includes(c.label) ? `${c.label} (collection)` : c.label;
    views[key] = async () => {
      const at = (state[c.name] ??= { search: '', offset: 0, arrange: false });
      // Nested collections switch between the list and the arrangement (what sits inside what).
      const switcher = c.nested
        ? el(
            'div',
            { className: 'seg', role: 'group', ariaLabel: 'View' },
            ...[
              [false, 'List', 'collection'],
              [true, 'Arrange', 'tree'],
            ].map(([mode, text, ic]) => {
              const b = el('button', { type: 'button' }, icon(ic, 16), text);
              b.setAttribute('aria-pressed', String(at.arrange === mode));
              b.onclick = guard(async () => {
                at.arrange = mode;
                await open(key);
              });
              return b;
            }),
          )
        : null;
      if (c.nested && at.arrange)
        return [
          head(
            labels[key],
            null,
            button(
              'New',
              guard(() => openItem(c, null)),
              'primary',
            ),
          ),
          el('div', { className: 'toolbar' }, switcher),
          await arrangeView(c),
        ];
      const { items, total } = await api(`/collections/${c.name}/items?search=${encodeURIComponent(at.search)}&offset=${at.offset}`);
      const edit = (id) => guard(() => openItem(c, id));
      const search = input({ type: 'search', placeholder: 'Search, then press Enter', value: at.search, ariaLabel: `Search ${c.label}` });
      search.onchange = guard(async () => {
        Object.assign(at, { search: search.value, offset: 0 });
        await open(`collection:${c.name}`);
      });
      const page = (label, offset) =>
        button(
          label,
          guard(async () => {
            at.offset = offset;
            await open(`collection:${c.name}`);
          }),
        );
      return [
        head(labels[key], total ? `${total} ${total === 1 ? 'item' : 'items'}` : null, button('New', edit(null), 'primary')),
        el('div', { className: 'toolbar' }, switcher, search),
        listOf(
          items.map((item) =>
            row({
              title: titleOf(c, valueOf(item)),
              badges: [statusBadge(item), reviewBadge(item), ...shareBadges(item), ...translationBadges(item)],
              meta: [item.slug, item.updatedAt ? `Changed ${ago(item.updatedAt)}` : null],
              actions: [button('Edit', edit(item.id))],
            }),
          ),
          at.search ? 'Nothing matches.' : 'Nothing here yet. Choose New to add the first one.',
        ),
        total > items.length
          ? el(
              'div',
              { className: 'pager' },
              el('span', { textContent: `${at.offset + 1}–${at.offset + items.length} of ${total}` }),
              el(
                'div',
                { className: 'actions' },
                at.offset > 0 ? page('Previous', Math.max(0, at.offset - 25)) : null,
                at.offset + items.length < total ? page('Next', at.offset + 25) : null,
              ),
            )
          : null,
      ].filter(Boolean);
    };
  }

  const allowed = (t) =>
    me.external
      ? !['Users', 'Account'].includes(t) && (t !== 'Code' || role === 'admin')
      : (!['Users', 'Activity', 'Backup', 'Settings', 'Code'].includes(t) || role === 'admin') &&
        (t !== 'Redirects' || canPublish) &&
        (t !== 'Review' || canPublish);
  const GROUPS = [
    ['', ['Home']],
    // Pages made in the dashboard are managed on the Pages screen, not as a collection of their own.
    ['Content', ['Pages', 'Content', ...collections.filter((c) => !c.served).map((c) => `collection:${c.name}`), 'Forms', 'Media', 'SEO']],
    ['Publishing', ['Review', 'Redirects']],
    ['Site', ['Users', 'Activity', 'Backup', 'Settings', 'Code']],
  ];
  const ICON_OF = {
    Home: 'home',
    Pages: 'pages',
    Content: 'text',
    Media: 'media',
    SEO: 'seo',
    Review: 'review',
    Redirects: 'redirects',
    Users: 'people',
    Activity: 'activity',
    Backup: 'backup',
    Settings: 'settings',
    Code: 'code',
    Forms: 'forms',
    Account: 'account',
  };
  const tabs = new Map();
  // Collections: their own icon (the `icon` option), so they stand apart from Text content.
  const collectionIcon = (t) => {
    const name = collections.find((c) => `collection:${c.name}` === t)?.icon;
    return ICONS[name] ? name : 'collection';
  };
  const tab = (t) => {
    const b = el(
      'button',
      { type: 'button', className: 'tab' },
      icon(ICON_OF[t] ?? collectionIcon(t)),
      el('span', { className: 'label', textContent: labels[t] }),
      el('span', { className: 'count' }),
    );
    b.onclick = guard(() => open(t));
    tabs.set(t, b);
    return b;
  };
  const accountButton = () => {
    const b = button(
      'Account',
      guard(() => open('Account')),
    );
    tabs.set('Account', b);
    return b;
  };
  function setCount(t, n) {
    const c = tabs.get(t)?.querySelector('.count');
    if (c) c.textContent = n ? String(n) : '';
  }
  const side = el(
    'nav',
    { className: 'side', ariaLabel: 'Dashboard' },
    el('div', { className: 'brand' }, logo(), el('div', {}, el('strong', { textContent: siteName }))),
    el(
      'div',
      { className: 'groups' },
      ...GROUPS.map(([title, names]) => names.filter(allowed)).map((names, i) =>
        names.length
          ? el(
              'div',
              { className: 'group' },
              GROUPS[i][0] ? el('div', { className: 'group-title', textContent: GROUPS[i][0] }) : null,
              ...names.map(tab),
            )
          : null,
      ),
    ),
    el(
      'div',
      { className: 'me' },
      el(
        'div',
        { className: 'who' },
        el('div', { className: 'avatar', textContent: me.user.email.charAt(0), ariaHidden: 'true' }),
        el('div', {}, el('strong', { textContent: me.user.email, title: me.user.email }), el('span', { textContent: role })),
      ),
      el(
        'div',
        { className: 'actions' },
        allowed('Account') ? accountButton() : null,
        el('a', { className: 'button', href: '/', textContent: 'View site ↗' }),
        signOutButton(me, guard) ?? '',
      ),
    ),
  );

  // Each screen has its own address under the dashboard's (/cms/admin/pages, /media, /news, /news/<id>), so the
  // browser's back and forward buttons move between screens and addresses can be shared. Built-in screens give way to
  // a collection of the same name, which keeps its plain name (the screen gets a leading _). Older #pages style
  // addresses still work and are turned into these.
  const SLUGS = {
    Home: 'home',
    Pages: 'pages',
    Content: 'text',
    SEO: 'seo',
    Media: 'media',
    Review: 'review',
    Redirects: 'redirects',
    Users: 'people',
    Activity: 'activity',
    Backup: 'backup',
    Settings: 'settings',
    Code: 'code',
    Forms: 'forms',
    Account: 'account',
  };
  const taken = new Set(collections.map((c) => c.name));
  const ADMIN_URL = me.admin || `${BASE}/admin`;
  const hashFor = (name, id) => {
    if (name.startsWith('collection:')) return `${ADMIN_URL}/${name.slice(11)}${id ? `/${id}` : ''}`;
    const slug = SLUGS[name] ?? name.toLowerCase();
    return `${ADMIN_URL}/${taken.has(slug) ? `_${slug}` : slug}`;
  };
  // What the address names: the part after the dashboard's own address ("news/123"), or an old-style #news/123.
  const screenOf = () => {
    const old = /^#(_?[a-z][a-z0-9_-]*(?:\/[\w-]+)?)$/.exec(location.hash)?.[1];
    if (old && location.pathname.replace(/\/$/, '') === ADMIN_URL) return old;
    return location.pathname.startsWith(`${ADMIN_URL}/`) ? location.pathname.slice(ADMIN_URL.length + 1).replace(/\/$/, '') : '';
  };
  let shown = location.pathname;
  const remember = (path, push) => {
    shown = path;
    if (location.pathname + location.search === path && !location.hash) return;
    if (push) window.history.pushState(null, '', path);
    else window.history.replaceState(null, '', path);
  };
  const leaveOk = async () => {
    if (unsavedChanges() && !(await confirmBox('You have changes that are not saved. Leave without saving them?', 'Leave'))) return false;
    unsavedChanges = () => false;
    return true;
  };
  const mark = (name) => {
    for (const [t, b] of tabs) {
      if (t === name) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
  };
  /** Shows a screen. Opening the one already shown redraws it without a new history entry. */
  async function open(name, { push = true } = {}) {
    if (!(await leaveOk())) return false;
    mark(name);
    remember(hashFor(name), push);
    view.replaceChildren(...(await views[name]()));
    scrollTo(0, 0);
    return true;
  }
  /** Shows one collection item (id null: a new one). */
  async function openItem(c, id, { push = true, lang = null } = {}) {
    if (!(await leaveOk())) return false;
    mark(c.served ? 'Pages' : `collection:${c.name}`);
    // A translation is the item's address with ?lang=fr.
    remember(hashFor(`collection:${c.name}`, id ?? 'new') + (lang && id ? `?lang=${encodeURIComponent(lang)}` : ''), push);
    view.replaceChildren(...(await itemEditor(c, id, lang)));
    scrollTo(0, 0);
    return true;
  }
  /** Shows what the address names: on start-up, and after back or forward. */
  async function route({ push = false } = {}) {
    const [, name, id] = /^(_?[a-z][a-z0-9_-]*)(?:\/([\w-]+))?$/.exec(screenOf()) ?? [];
    const c = collections.find((x) => x.name === name);
    const lang = new URLSearchParams(location.search).get('lang');
    if (c) return id ? openItem(c, id === 'new' ? null : id, { push, lang }) : open(c.served ? 'Pages' : `collection:${c.name}`, { push });
    const builtIn = Object.keys(SLUGS).find((k) => name === SLUGS[k] || name === `_${SLUGS[k]}`);
    // One form: forms/<id>, or forms/new.
    if (builtIn === 'Forms' && id) return openForm(id === 'new' ? null : id, undefined, { push });
    return open(builtIn && allowed(builtIn) ? builtIn : 'Home', { push });
  }
  // Links to other screens change the screen without loading the dashboard again.
  addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return;
    const to = new URL(a.href, location.href);
    if (to.origin !== location.origin || !to.pathname.startsWith(`${ADMIN_URL}/`) || to.hash) return;
    e.preventDefault();
    (async () => {
      const from = shown;
      window.history.pushState(null, '', to.pathname);
      let ok = false;
      try {
        ok = await route();
      } catch (err) {
        notice.textContent = err.message;
      }
      // Staying put after "Leave without saving?" was answered No: put the address back.
      if (ok === false) window.history.replaceState(null, '', from);
    })();
  });
  addEventListener('popstate', async () => {
    let ok = false;
    try {
      ok = await route();
    } catch (e) {
      notice.textContent = e.message;
    }
    // Staying put after "Leave without saving?" was answered No: put the address back.
    if (ok === false) window.history.pushState(null, '', shown);
  });
  app.className = 'shell';
  app.replaceChildren(side, el('div', { className: 'content' }, el('div', { className: 'inner' }, notice, view)));
  api('/forms')
    .then((l) =>
      setCount(
        'Forms',
        l.reduce((n, f) => n + (f.unseen ?? 0), 0),
      ),
    )
    .catch(() => {});
  if (canPublish && allowed('Review'))
    api('/reviews')
      .then((q) => setCount('Review', q.length))
      .catch(() => {});
  await guard(() => route())();
})();
