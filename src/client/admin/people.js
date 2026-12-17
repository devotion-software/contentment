// Screens: People and Account.
import { canPublish, role } from './access.js';
import { open } from './app.js';
import { ago, badge, guard, head, input, listOf, more, roleSelect, row, toast } from './base.js';
import { describeScope, scopeEditor } from './drafts.js';
import { passkey } from './passkeys.js';
import { ACCENT_KEY, applyAccent, brand, me, methods, ownAccent, pwHint, pwMin } from './session.js';
import { api } from '../shared/api.js';
import { button, confirmBox, el, field, modal } from '../shared/ui.js';

export const peopleViews = {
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
