// Screens: Settings and Redirects.
import { open } from './app.js';
import { ago, guard, head, input, listOf, row, toast } from './base.js';
import { setUnsavedChanges } from './items.js';
import { applyAccent, brand, logo, ownAccent } from './session.js';
import { api } from '../shared/api.js';
import { pickImage } from '../shared/pickers.js';
import { button, confirmBox, el, field } from '../shared/ui.js';

export const settingsViews = {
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
    // Maintenance and coming-soon mode: visitors get a short page, signed-in people see the site.
    const m = saved.maintenance ?? {};
    const mode = el(
      'select',
      { ariaLabel: 'Visitors see' },
      el('option', { value: 'off', textContent: 'The site, as usual' }),
      el('option', { value: 'maintenance', textContent: 'A “back soon” page (maintenance)' }),
      el('option', { value: 'soon', textContent: 'A “coming soon” page' }),
    );
    mode.value = m.mode ?? 'off';
    const closedTitle = input({ value: m.title ?? '', maxLength: 120, ariaLabel: 'Title' });
    const closedMessage = el('textarea', { value: m.message ?? '', rows: 3, maxLength: 1000, ariaLabel: 'Message' });
    const closedFields = el('div', {}, field('Title', closedTitle), field('Message', closedMessage));
    const modeNote = el('p', { className: 'hint' });
    const drawMode = () => {
      const on = mode.value !== 'off';
      closedFields.hidden = !on;
      closedTitle.placeholder = mode.value === 'soon' ? 'Coming soon' : 'Back soon';
      closedMessage.placeholder =
        mode.value === 'soon'
          ? 'This site is not open yet. Please come back soon.'
          : 'We are working on the site. Please come back in a little while.';
      modeNote.textContent = on
        ? 'Visitors get this page instead of the site (with the “service unavailable” code search engines understand). Everyone signed in to the dashboard still sees the site as usual. Pictures, files and the dashboard keep working.'
        : 'Turn this on while you work on the site, or before it opens.';
    };
    mode.onchange = drawMode;
    drawMode();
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
      maintenance: { mode: mode.value, title: closedTitle.value.trim(), message: closedMessage.value.trim() },
    });
    const first = JSON.stringify(values());
    setUnsavedChanges(() => JSON.stringify(values()) !== first);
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
        el('h2', { className: 'sub', textContent: 'Visitors' }),
        field('Visitors see', mode),
        modeNote,
        closedFields,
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
      setUnsavedChanges(() => false);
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
    const [list, missing] = await Promise.all([api('/redirects'), api('/not-found').catch(() => null)]);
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
    // Addresses visitors asked for that do not exist, with the pages they most look like.
    const redirect = (from, target) =>
      guard(async () => {
        await api('/redirects', { method: 'POST', body: { from, to: target, status: 301 } });
        await open('Redirects');
        toast(`Redirect added: ${from} → ${target}`);
      });
    const notFound = missing?.enabled
      ? el(
          'section',
          { className: 'card not-found' },
          el(
            'div',
            { className: 'row spread' },
            el('h2', { className: 'sub', textContent: `Not found (${missing.total})` }),
            missing.total
              ? button(
                  'Clear the list',
                  guard(async () => {
                    if (!(await confirmBox('Clear the list of addresses not found? It fills up again as visitors ask for them.', 'Clear')))
                      return;
                    await api('/not-found', { method: 'DELETE' });
                    await open('Redirects');
                    toast('List cleared.');
                  }),
                )
              : null,
          ),
          el('p', {
            className: 'hint',
            textContent: `Addresses visitors asked for that your site does not have, most asked for first. Only the address and how often are kept, never who asked. Addresses not asked for in ${missing.keepDays} days drop off.`,
          }),
          missing.addresses.length
            ? listOf(
                missing.addresses.map((m) =>
                  row({
                    title: m.path,
                    meta: [`${m.count} ${m.count === 1 ? 'time' : 'times'}`, `last ${ago(new Date(m.last).toISOString())}`],
                    text: m.suggestions.length ? undefined : 'No page with a similar address: give one yourself.',
                    actions: [
                      ...m.suggestions.map((x) => button(`Redirect to ${x.path}`, redirect(m.path, x.path), 'primary')),
                      button('Other address…', () => {
                        from.value = m.path;
                        to.focus();
                        to.scrollIntoView({ block: 'center' });
                      }),
                      button(
                        'Dismiss',
                        guard(async () => {
                          await api(`/not-found/${m.id}`, { method: 'DELETE' });
                          await open('Redirects');
                        }),
                      ),
                    ],
                  }),
                ),
                '',
              )
            : el('p', { className: 'muted', textContent: 'Nothing yet: every address visitors asked for was found.' }),
        )
      : null;
    return [
      head('Redirects', 'Send visitors from old addresses to new ones.'),
      notFound,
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
};
