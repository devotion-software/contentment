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
    pickImage,
    editLink,
    askTime,
    history,
    preview,
    setCsrf,
    signOutButton,
    editSeo,
    seoKey,
  } = window.Contentment;
  const app = document.getElementById('app');
  const notice = el('p', { className: 'error', role: 'status' });
  const guard = (fn) => async (event) => {
    event?.preventDefault?.();
    notice.textContent = '';
    try {
      await fn();
    } catch (e) {
      notice.textContent = e.message;
    }
  };
  const input = (props) => el('input', props);
  const roleSelect = (value) => {
    const s = el('select');
    s.append(...['editor', 'publisher', 'admin'].map((r) => el('option', { value: r, textContent: r })));
    s.value = value;
    return s;
  };

  const me = await api('/me');
  setCsrf(me.csrf);
  if (!me.user && me.external) {
    app.replaceChildren(
      el('h1', { textContent: 'Sign in required' }),
      el('p', { textContent: 'Sign in to the website with an account that can edit content.' }),
      ...(me.loginUrl ? [el('a', { href: me.loginUrl, textContent: 'Go to sign in' })] : []),
    );
    return;
  }
  const resetToken = /^#reset=([\w-]+)$/.exec(location.hash)?.[1];
  if (!me.user && resetToken) {
    const next = input({ type: 'password', autocomplete: 'new-password', required: true, minLength: 12 });
    const form = el(
      'form',
      { className: 'card' },
      field('New password (12+ characters)', next),
      el('button', { className: 'primary', textContent: 'Set password' }),
      notice,
    );
    form.onsubmit = guard(async () => {
      await api('/password/reset', { method: 'POST', body: { token: resetToken, password: next.value } });
      location.hash = '';
      location.reload();
    });
    app.replaceChildren(el('h1', { textContent: 'Choose a new password' }), form);
    return;
  }
  if (!me.user) {
    const email = input({ type: 'email', autocomplete: 'username', required: true });
    const password = input({ type: 'password', autocomplete: 'current-password', required: true });
    const form = el(
      'form',
      { className: 'card' },
      field('Email', email),
      field('Password', password),
      el('button', { className: 'primary', textContent: 'Sign in' }),
      notice,
    );
    const twoStep = (ticket) => {
      const code = input({ autocomplete: 'one-time-code', inputMode: 'numeric', required: true, maxLength: 40 });
      const second = el(
        'form',
        { className: 'card' },
        el('p', { textContent: 'Enter the 6-digit code from your authenticator app, or a recovery code.' }),
        field('Code', code),
        el('button', { className: 'primary', textContent: 'Continue' }),
        notice,
      );
      second.onsubmit = guard(async () => {
        await api('/login/2fa', { method: 'POST', body: { ticket, code: code.value } });
        location.reload();
      });
      app.replaceChildren(el('h1', { textContent: 'Two-step check' }), second);
      code.focus();
    };
    form.onsubmit = guard(async () => {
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
    const extra = [];
    if (me.canReset) {
      extra.push(
        button(
          'Forgot password?',
          guard(async () => {
            if (!email.value) throw new Error('Type your email above first');
            await api('/password/forgot', { method: 'POST', body: { email: email.value } });
            notice.textContent = 'If that address has an account, an email is on its way.';
          }),
        ),
      );
    }
    if (me.sso)
      extra.unshift(
        el('p', {}, el('a', { className: 'button primary', href: `${BASE}/api/sso/start`, textContent: `Sign in with ${me.sso.label}` })),
      );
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
    app.replaceChildren(el('h1', { textContent: 'Sign in' }), form, ...extra);
    return;
  }

  const role = me.user.role;
  const canPublish = role !== 'editor';
  const view = el('div');

  function editValue(entry) {
    if (entry.type === 'seo') return editSeo(entry.value, `SEO: ${entry.key}`);
    if (entry.type === 'image') return pickImage(entry.value);
    if (entry.type === 'link') return editLink(entry.value);
    return modal(`Edit ${entry.key}`, (done) => {
      // Rich HTML from the API is already sanitised by the server.
      const box =
        entry.type === 'rich'
          ? el('div', {
              contentEditable: 'true',
              innerHTML: entry.value,
              style: 'border:1px solid #c8ced8;border-radius:7px;padding:8px;max-height:45vh;overflow:auto',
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

  async function entryList(tab, keep, empty, before = []) {
    const entries = (await api('/entries')).filter(keep);
    const search = input({ placeholder: 'Search content…', type: 'search' });
    const list = el('div');
    const show = () => {
      const q = search.value.toLowerCase();
      const found = entries.filter((e) => `${label(e.key)} ${preview(e.type, e.value)}`.toLowerCase().includes(q));
      list.replaceChildren(
        ...found.map((e) => {
          const path = '/entries/' + encodeURIComponent(e.key);
          const badge = e.scheduled.length ? `scheduled ${new Date(e.scheduled[0].at).toLocaleString()}` : e.status;
          return el(
            'div',
            { className: 'card' },
            el('h3', {}, label(e.key), el('span', { className: 'badge', textContent: badge }), reviewBadge(e)),
            el('p', { textContent: preview(e.type, e.value) }),
            el(
              'div',
              { className: 'actions' },
              button(
                'Edit',
                guard(async () => {
                  const value = await editValue(e);
                  if (value === null) return;
                  await api(path, { method: 'PUT', body: { type: e.type, value, rev: e.rev } });
                  await open(tab);
                }),
              ),
              canPublish
                ? button(
                    'Publish',
                    guard(async () => {
                      if (!(await confirmBox(`Publish "${label(e.key)}" now?`, 'Publish'))) return;
                      await api(path + '/publish', { method: 'POST', body: { rev: e.rev } });
                      await open(tab);
                    }),
                    'primary',
                  )
                : null,
              canPublish
                ? button(
                    'Schedule',
                    guard(async () => {
                      const at = await askTime();
                      if (!at) return;
                      await api(path + '/publish', { method: 'POST', body: { rev: e.rev, at } });
                      await open(tab);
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
            ),
          );
        }),
      );
      if (!found.length) list.append(el('p', { textContent: entries.length ? 'No matches.' : empty }));
    };
    search.oninput = show;
    show();
    return [...before, search, el('br'), list];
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
    if (!canPublish && doc.status !== 'published') {
      out.push(
        act(doc.review?.state === 'requested' && !doc.review.stale ? 'Review requested' : 'Ask for review', async () => {
          const note = await askNote('Ask for a review', 'Send', 'What should the reviewer look at?');
          if (note !== null) await api(path + '/review', { method: 'POST', body: { rev: doc.rev, note } });
        }),
      );
    }
    if (canPublish && doc.review?.state === 'requested') {
      out.push(
        act('Send back', async () => {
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
      ? el('span', { className: 'badge', textContent: doc.review.stale ? 'review requested (edited since)' : 'review requested' })
      : doc.review?.state === 'changes'
        ? el('span', { className: 'badge', textContent: 'changes requested' })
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
                  { className: 'card' },
                  el('p', { textContent: c.text }),
                  el('small', { textContent: `${c.by} · ${when(c.at)} ` }),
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
      box: el('input', { type: 'checkbox', checked: !current?.collections || current.collections.includes(c.name), style: 'width:auto' }),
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
        ? [el('p', { textContent: 'Collections they can work in:' }), ...picks.map(({ c, box }) => el('label', {}, box, ` ${c.label}`))]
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

  const views = {
    Content: () => entryList('Content', (e) => !isSeo(e), 'Nothing yet. Open your site and use “Edit page”.'),

    async SEO() {
      const all = new Set((await api('/entries')).map((e) => e.key));
      const create = async (key) => {
        const value = await editSeo(undefined, `SEO: ${label(key)}`);
        if (!value) return;
        await api('/entries/' + encodeURIComponent(key), { method: 'PUT', body: { type: 'seo', value, rev: 0 } });
        await open('SEO');
      };
      const path = input({ placeholder: 'Page address, e.g. /about' });
      const add = el('form', { className: 'card' }, field('Add settings for a page', path), el('button', { textContent: 'Add page' }));
      add.onsubmit = guard(async () => {
        const key = path.value.startsWith('/') && seoKey(path.value);
        if (!key) throw new Error('Enter a path such as /about');
        if (all.has(key)) throw new Error('That page already has settings below');
        await create(key);
      });
      const defaults = all.has('seo-default')
        ? []
        : [
            el(
              'div',
              { className: 'actions' },
              button(
                'Set site defaults',
                guard(() => create('seo-default')),
              ),
            ),
          ];
      return entryList('SEO', isSeo, 'No page settings yet.', [add, ...defaults, el('br')]);
    },

    async Media() {
      const items = await api('/media');
      const file = input({ type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp,application/pdf', multiple: true });
      file.onchange = guard(async () => {
        for (const f of file.files) await upload(f);
        await open('Media');
      });
      return [
        field('Upload images or PDFs', file),
        ...items.map((m) =>
          el(
            'div',
            { className: 'card' },
            m.mime.startsWith('image/') ? el('img', { src: m.url, alt: m.alt || m.name, loading: 'lazy' }) : null,
            el('h3', { textContent: m.name }),
            el('p', { textContent: `${Math.ceil(m.size / 1024)} KB · ${m.url}` }),
            el(
              'div',
              { className: 'actions' },
              button(
                'Copy address',
                guard(() => navigator.clipboard.writeText(location.origin + m.url)),
              ),
              canPublish
                ? button(
                    'Delete',
                    guard(async () => {
                      if (!(await confirmBox(`Delete ${m.name}? Pages using it will show a broken file.`, 'Delete'))) return;
                      await api('/media/' + m.id, { method: 'DELETE' });
                      await open('Media');
                    }),
                  )
                : null,
            ),
          ),
        ),
      ];
    },

    async Review() {
      const queue = await api('/reviews');
      return queue.length
        ? queue.map((q) =>
            el(
              'div',
              { className: 'card' },
              el(
                'h3',
                {},
                q.title,
                el('span', { className: 'badge', textContent: q.kind === 'page' ? 'page content' : q.collection }),
                q.stale ? el('span', { className: 'badge', textContent: 'edited since' }) : null,
              ),
              el('p', { textContent: `Asked by ${q.by} · ${when(q.at)}${q.note ? ` — ${q.note}` : ''}` }),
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
            ),
          )
        : [el('p', { textContent: 'Nothing is waiting for review.' })];
    },

    async Activity() {
      const wrap = el('div');
      const more = button(
        'Show older',
        guard(async () => load()),
      );
      let next = null;
      const load = async () => {
        const r = await api(`/audit?limit=50${next ? `&before=${next}` : ''}`);
        wrap.append(
          ...r.events.map((e) =>
            el(
              'div',
              { className: 'card' },
              el('p', {}, el('strong', { textContent: e.by }), ` ${e.action}${e.target ? ` · ${e.target}` : ''}`),
              el('small', { textContent: `${when(e.at)}${e.ip ? ` · ${e.ip}` : ''}` }),
            ),
          ),
        );
        next = r.next;
        more.hidden = !next;
        if (!wrap.children.length) wrap.append(el('p', { textContent: 'Nothing recorded yet.' }));
      };
      await load();
      return [el('p', { textContent: 'Who changed what, newest first. Content itself is never recorded here.' }), wrap, more];
    },

    async Backup() {
      const users = el('input', { type: 'checkbox', checked: true, style: 'width:auto' });
      const link = el('a', { className: 'button primary', textContent: 'Download backup', href: `${BASE}/api/export` });
      users.onchange = () => {
        link.href = `${BASE}/api/export${users.checked ? '' : '?users=0'}`;
      };
      return [
        el(
          'div',
          { className: 'card' },
          el('h3', { textContent: 'Back up everything' }),
          el('p', { textContent: 'One file with all content, drafts, history, uploads, redirects and (if ticked) accounts.' }),
          el('label', {}, users, ' Include accounts (password hashes and two-step secrets: keep the file private)'),
          el('br'),
          link,
        ),
        el(
          'div',
          { className: 'card' },
          el('h3', { textContent: 'Restore or move to another storage' }),
          el('p', {
            textContent:
              'Run on the server: contentment import <file> (into an empty store). The file is checked completely before anything is written. Use the same command to move between files, S3 and databases: export from the old setup, import into the new.',
          }),
        ),
      ];
    },

    async Redirects() {
      const list = await api('/redirects');
      const from = input({ required: true, placeholder: '/old-page' });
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
        el('h3', { textContent: 'Send visitors somewhere else' }),
        el('p', {
          textContent:
            'When someone asks for the old address, your site sends them to the new one. Use this when you rename or remove a page.',
        }),
        field('Old address', from),
        field('New address', to),
        field('Kind', status),
        el('button', { className: 'primary', textContent: 'Add redirect' }),
      );
      form.onsubmit = guard(async () => {
        await api('/redirects', { method: 'POST', body: { from: from.value.trim(), to: to.value.trim(), status: Number(status.value) } });
        await open('Redirects');
      });
      return [
        form,
        ...(list.length ? list : [{ none: true }]).map((r) =>
          r.none
            ? el('p', { textContent: 'No redirects yet.' })
            : el(
                'div',
                { className: 'card' },
                el('h3', { textContent: `${r.from} → ${r.to}` }),
                el('p', {
                  textContent: `${r.status === 301 || r.status === 308 ? 'Permanent' : 'Temporary'} (${r.status}) · added by ${r.by ?? 'unknown'}`,
                }),
                button(
                  'Remove',
                  guard(async () => {
                    await api('/redirects/' + r.id, { method: 'DELETE' });
                    await open('Redirects');
                  }),
                ),
              ),
        ),
      ];
    },
    async Users() {
      const users = await api('/users');
      const email = input({ type: 'email', required: true });
      const password = input({ type: 'password', autocomplete: 'new-password', required: true, minLength: 12 });
      const newRole = roleSelect('editor');
      const form = el(
        'form',
        { className: 'card' },
        el('h3', { textContent: 'Add a person' }),
        field('Email', email),
        field('Temporary password (12+ characters)', password),
        field('Role', newRole),
        el('button', { className: 'primary', textContent: 'Add' }),
      );
      form.onsubmit = guard(async () => {
        await api('/users', { method: 'POST', body: { email: email.value, password: password.value, role: newRole.value } });
        await open('Users');
      });
      const patch = async (u, body) => {
        await api('/users/' + u.id, { method: 'PATCH', body });
        await open('Users');
      };
      return [
        ...users.map((u) => {
          const s = roleSelect(u.role);
          s.ariaLabel = `Role for ${u.email}`;
          s.onchange = guard(() => patch(u, { role: s.value }));
          return el(
            'div',
            { className: 'card' },
            el(
              'h3',
              {},
              u.email,
              u.disabled ? el('span', { className: 'badge', textContent: 'disabled' }) : null,
              u.sso ? el('span', { className: 'badge', textContent: 'single sign-on' }) : null,
            ),
            s,
            el('br'),
            u.scope ? el('p', { textContent: `Limited to ${describeScope(u.scope)}` }) : null,
            u.role !== 'admin'
              ? button(
                  'Limits',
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
            button(
              u.disabled ? 'Enable' : 'Disable',
              guard(() => patch(u, { disabled: !u.disabled })),
            ),
            u.totp
              ? button(
                  'Reset two-step',
                  guard(async () => {
                    if (await confirmBox(`Turn off two-step sign-in for ${u.email}?`, 'Reset')) await patch(u, { resetTotp: true });
                  }),
                )
              : null,
            button(
              'Set password',
              guard(async () => {
                const pw = await modal(`New password for ${u.email}`, (done) => {
                  const p = input({ type: 'password', autocomplete: 'new-password', minLength: 12 });
                  return [
                    field('Password (12+ characters). They are signed out everywhere.', p),
                    el(
                      'div',
                      { className: 'row' },
                      button('Cancel', () => done(null)),
                      button('Set', () => done(p.value), 'primary'),
                    ),
                  ];
                });
                if (pw) await patch(u, { password: pw });
              }),
            ),
          );
        }),
        form,
      ];
    },

    async Account() {
      const current = input({ type: 'password', autocomplete: 'current-password', required: true });
      const next = input({ type: 'password', autocomplete: 'new-password', required: true, minLength: 12 });
      const form = el(
        'form',
        { className: 'card' },
        el('p', { textContent: `${me.user.email} · ${role}` }),
        field('Current password', current),
        field('New password (12+ characters)', next),
        el('button', { textContent: 'Change password' }),
      );
      form.onsubmit = guard(async () => {
        await api('/password', { method: 'POST', body: { current: current.value, next: next.value } });
        form.reset();
        notice.textContent = 'Password changed.';
      });
      const twoFactor = el('div', { className: 'card' }, el('h3', { textContent: 'Two-step sign-in' }));
      if (me.totp) {
        twoFactor.append(
          el('p', { textContent: 'On. You need a code from your authenticator app to sign in.' }),
          button(
            'Turn off',
            guard(async () => {
              const result = await modal('Turn off two-step sign-in', (done) => {
                const password = input({ type: 'password', autocomplete: 'current-password' });
                const code = input({ autocomplete: 'one-time-code' });
                return [
                  field('Password', password),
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
          el('p', { textContent: 'Off. Adds a code from an app (Google Authenticator, 1Password, Authy…) to signing in.' }),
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
          ),
        );
      }
      const list = el('div');
      const showTokens = async () => {
        const tokens = await api('/tokens');
        list.replaceChildren(
          ...tokens.map((t) =>
            el(
              'div',
              { className: 'card' },
              el('h3', {}, t.name, el('span', { className: 'badge', textContent: t.cap })),
              el('p', { textContent: `Expires ${new Date(t.expires).toLocaleDateString()}` }),
              button(
                'Revoke',
                guard(async () => {
                  if (!(await confirmBox(`Revoke "${t.name}"? Anything using it stops working.`, 'Revoke'))) return;
                  await api('/tokens/' + t.id, { method: 'DELETE' });
                  await showTokens();
                }),
              ),
            ),
          ),
          ...(tokens.length ? [] : [el('p', { textContent: 'No tokens.' })]),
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
        el('h3', { textContent: 'API tokens for AI agents' }),
        el('p', {
          textContent:
            'A token lets an agent (through the Contentment MCP server) work as you, with at most the access you choose. Prefer “Edit drafts”.',
        }),
        field('Name', name),
        field('Access', access),
        field('Expires after (days)', days),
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
          el('p', { textContent: 'Copy this now. It is shown only once:' }),
          el('input', { value: t.token, readOnly: true, onfocus: (e) => e.target.select() }),
        );
        name.value = '';
        await showTokens();
      });
      if (!me.external) await showTokens();
      return me.external ? [form] : [form, twoFactor, create, list];
    },
  };

  // ---- Collections ------------------------------------------------------------
  const collections = await api('/collections');
  const titleOf = (c, value) => String(value[c.titleField] ?? '') || '(untitled)';

  /** A form for every field. Returns the element and a function reading its values. */
  let activeRich = null; // the rich-text box that last had the cursor
  const optionsCache = new Map();
  const optionsFor = (name) => {
    if (!optionsCache.has(name)) optionsCache.set(name, api(`/collections/${name}/options`));
    return optionsCache.get(name);
  };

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
        box.append(el('div', {}, el('p', { textContent: label }), el('div', { className: 'actions' }, tools), area));
        readers[f.name] = () => area.innerHTML;
        continue;
      }
      if (f.type === 'image' || f.type === 'link') {
        let current = v ?? (f.type === 'image' ? { src: '', alt: '' } : { href: '', text: '' });
        const summary = el('span');
        const show = () => {
          summary.textContent = ' ' + (current.src || current.href || 'none');
        };
        const choose = button(
          `Choose ${f.label}`,
          guard(async () => {
            const next = await (f.type === 'image' ? pickImage : editLink)(current);
            if (next) {
              current = next;
              show();
            }
          }),
        );
        show();
        box.append(el('p', {}, el('span', { textContent: label + ' ' }), choose, summary));
        readers[f.name] = () => current;
        continue;
      }
      if (f.type === 'relation') {
        control = el('select', f.many ? { multiple: true, size: 6 } : {});
        if (!f.many) control.append(el('option', { value: '', textContent: '—' }));
        const chosen = new Set(f.many ? (v ?? []) : v ? [v] : []);
        optionsFor(f.collection)
          .then((list) => {
            control.append(...list.map((o) => el('option', { value: o.id, textContent: o.title, selected: chosen.has(o.id) })));
            // Anything chosen earlier that no longer exists stays visible so it is not dropped silently.
            for (const id of chosen)
              if (!list.some((o) => o.id === id))
                control.append(el('option', { value: id, textContent: `(missing) ${id}`, selected: true }));
          })
          .catch((e) => {
            notice.textContent = e.message;
          });
        readers[f.name] = () => (f.many ? [...control.selectedOptions].map((o) => o.value) : control.value || null);
        box.append(field(f.many ? `${label} (hold Ctrl or ⌘ to choose several)` : label, control));
        continue;
      }
      if (f.type === 'list') {
        const rows = el('div');
        const entries = [];
        const addButton = button(`Add ${f.label.toLowerCase()}`, () => add({}));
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
          };
          entry.node = el(
            'div',
            { className: 'card block' },
            form.box,
            el(
              'div',
              { className: 'actions' },
              button('↑', move(-1)),
              button('↓', move(1)),
              button('Remove', () => {
                entries.splice(entries.indexOf(entry), 1);
                entry.node.remove();
                refresh();
              }),
            ),
          );
          entries.push(entry);
          rows.append(entry.node);
          refresh();
        }
        for (const row of v ?? []) add(row);
        box.append(el('div', {}, el('p', { textContent: label }), rows, addButton));
        readers[f.name] = () => entries.map((e) => e.form.read());
        continue;
      }
      if (f.type === 'boolean') {
        control = input({ type: 'checkbox', checked: !!v, style: 'width:auto' });
        readers[f.name] = () => control.checked;
      } else {
        if (f.type === 'select') {
          control = el('select');
          control.append(...['', ...f.options].map((o) => el('option', { value: o, textContent: o || '—' })));
        } else control = input({ type: f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text', step: 'any' });
        control.value = v ?? '';
        readers[f.name] = () => control.value;
      }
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
  async function itemEditor(c, id) {
    const path = `/collections/${c.name}/items`;
    let item = id ? await api(`${path}/${id}`) : null;
    const form = fieldsForm(c.fields, item?.value ?? {});
    const status = el('p');
    // Compare with what was last saved, so changes from pickers count too.
    const snapshot = () => {
      try {
        return JSON.stringify(form.read());
      } catch {
        return null;
      }
    };
    let saved = snapshot();
    unsavedChanges = () => snapshot() !== saved;
    const save = async () => {
      item = item
        ? await api(`${path}/${item.id}`, { method: 'PUT', body: { value: form.read(), rev: item.rev } })
        : await api(path, { method: 'POST', body: { value: form.read() } });
      id = item.id;
      saved = snapshot();
    };
    const back = () => open(`collection:${c.name}`);
    const redraw = async () => view.replaceChildren(...(await itemEditor(c, id)));
    const act = (label, fn, cls) => button(label, guard(fn), cls);
    const publish = async (at) => {
      await save();
      await api(`${path}/${id}/publish`, { method: 'POST', body: { rev: item.rev, at } });
      await redraw();
      notice.textContent = at ? 'Scheduled.' : 'Published.';
    };
    const live = item && item.status !== 'unpublished';
    if (item)
      status.textContent =
        `${item.status} · address: ${item.slug}` +
        (item.scheduled.length ? ` · scheduled ${new Date(item.scheduled[0].at).toLocaleString()}` : '');
    return [
      el('h2', { textContent: item ? titleOf(c, item.value) : `New: ${c.label}` }),
      status,
      ...(item ? [reviewBadge(item)] : []),
      el('div', { className: 'card' }, form.box),
      el(
        'div',
        { className: 'actions' },
        act('← Back', back),
        act('Save draft', async () => {
          await save();
          await redraw();
          notice.textContent = 'Draft saved.';
        }),
        canPublish ? act('Publish', () => publish(), 'primary') : null,
        canPublish
          ? act('Schedule', async () => {
              const at = await askTime();
              if (at) await publish(at);
            })
          : null,
        ...(item ? reviewButtons(item, `${path}/${id}`, redraw) : []),
        item && c.url
          ? act('Preview link', async () => {
              await previewLink(c.url.replace('{slug}', item.slug));
            })
          : null,
        item
          ? act('History', async () => {
              if (await history(item, `${path}/${id}`, titleOf(c, item.value), (v) => titleOf(c, v))) await redraw();
            })
          : null,
        canPublish && (live || item?.scheduled.length)
          ? act('Unpublish', async () => {
              if (!(await confirmBox('Remove this from the website? The draft is kept.', 'Unpublish'))) return;
              await api(`${path}/${id}/unpublish`, { method: 'POST', body: { rev: item.rev } });
              await redraw();
            })
          : null,
        item
          ? act('Delete', async () => {
              if (!(await confirmBox(`Delete "${titleOf(c, item.value)}" and its history? This cannot be undone.`, 'Delete'))) return;
              await api(`${path}/${id}`, { method: 'DELETE', body: { rev: item.rev } });
              unsavedChanges = () => false;
              await back();
            })
          : null,
      ),
    ];
  }

  // Collections get their own keys, so one named "media" or "users" never replaces a built-in screen.
  const labels = Object.fromEntries(Object.keys(views).map((k) => [k, k]));
  for (const c of collections) {
    const key = `collection:${c.name}`;
    labels[key] = Object.hasOwn(views, c.label) ? `${c.label} (collection)` : c.label;
    views[key] = async () => {
      const at = (state[c.name] ??= { search: '', offset: 0 });
      const { items, total } = await api(`/collections/${c.name}/items?search=${encodeURIComponent(at.search)}&offset=${at.offset}`);
      const edit = (id) => guard(async () => view.replaceChildren(...(await itemEditor(c, id))));
      const search = input({ type: 'search', placeholder: 'Search, then press Enter', value: at.search });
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
        el('div', { className: 'actions' }, button('New', edit(null), 'primary')),
        el('br'),
        search,
        el('br'),
        ...items.map((item) =>
          el(
            'div',
            { className: 'card' },
            el(
              'h3',
              {},
              titleOf(c, item.value),
              el('span', { className: 'badge', textContent: item.scheduled.length ? 'scheduled' : item.status }),
            ),
            el('div', { className: 'actions' }, button('Edit', edit(item.id))),
          ),
        ),
        el('p', { textContent: total ? `${at.offset + 1}–${at.offset + items.length} of ${total}` : 'Nothing here yet.' }),
        el(
          'div',
          { className: 'actions' },
          at.offset > 0 ? page('Previous', Math.max(0, at.offset - 25)) : null,
          at.offset + items.length < total ? page('Next', at.offset + 25) : null,
        ),
      ];
    };
  }

  const tabs = Object.keys(views).filter((t) =>
    me.external
      ? !['Users', 'Account'].includes(t)
      : (!['Users', 'Activity', 'Backup'].includes(t) || role === 'admin') &&
        (t !== 'Redirects' || canPublish) &&
        (t !== 'Review' || canPublish),
  );
  const nav = el('nav');
  async function open(name) {
    if (unsavedChanges() && !(await confirmBox('You have changes that are not saved. Leave without saving them?', 'Leave'))) return;
    unsavedChanges = () => false;
    for (const b of nav.children) b.classList.toggle('on', b.dataset.tab === name);
    view.replaceChildren(...(await views[name]()));
  }
  nav.append(
    ...tabs.map((t) => {
      const b = button(
        labels[t],
        guard(() => open(t)),
      );
      b.dataset.tab = t;
      return b;
    }),
    button('View site', () => {
      location.href = '/';
    }),
    signOutButton(me, guard) ?? '',
  );
  app.replaceChildren(el('h1', { textContent: 'Content dashboard' }), nav, notice, view);
  const [, hashName, hashId] = /^#([a-z][a-z0-9_-]*)(?:\/([\w-]+))?$/.exec(location.hash) ?? [];
  const wanted = collections.find((c) => c.name === hashName);
  await guard(async () => {
    await open(wanted ? `collection:${wanted.name}` : 'Content');
    if (wanted && hashId) view.replaceChildren(...(await itemEditor(wanted, hashId)));
  })();
})();
