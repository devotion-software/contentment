// The Code screen (admins): custom CSS, and snippets that run on the site's pages.
import { open } from './app.js';
import { ago, guard, head, input, notice, toast } from './base.js';
import { setUnsavedChanges } from './items.js';
import { me } from './session.js';
import { api } from '../shared/api.js';
import { button, confirmBox, el, field, modal } from '../shared/ui.js';

// ---- Code: custom CSS, and snippets that run on the site's pages (admins) ------------------------------------------
/** Runs a change that needs a recent sign-in, asking for the password again when the sign-in is too old. */
export async function withFreshSignIn(send) {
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

export async function codeView() {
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
  setUnsavedChanges(() => JSON.stringify(list) !== first || css.value !== cssFirst);

  const redraw = async (msg) => {
    setUnsavedChanges(() => false);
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
                  if (!(await confirmBox('Put this code on every page it names? Read it first: it runs in visitors’ browsers.', 'Approve')))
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
