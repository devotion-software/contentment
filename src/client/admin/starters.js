// Starting a new page from a layout: the built-in ones (or the site's own, from code) and templates publishers saved
// from their pages. A layout only fills the new page's sections; nothing is saved until the person saves.
import { canPublish } from './access.js';
import { openItem } from './app.js';
import { guard, input, toast } from './base.js';
import { api } from '../shared/api.js';
import { button, confirmBox, el, field, modal } from '../shared/ui.js';

const BLOCK_NAMES = {
  text: 'Text',
  image: 'Picture',
  columns: 'Columns',
  button: 'Button',
  quote: 'Quote',
  divider: 'Divider',
  html: 'HTML',
  form: 'Form',
  gallery: 'Gallery',
  table: 'Table',
  accordion: 'Questions',
  file: 'File',
  embed: 'Embed',
  synced: 'Synced block',
};
/** "Text · Picture · Columns": what a layout holds. */
const summary = (body) => (body.length ? body.map((b) => BLOCK_NAMES[b.type] ?? b.type).join(' · ') : 'Nothing yet');

/** Asks which layout to start from, then opens the new page's editor with it. */
export async function startNewPage(c) {
  for (;;) {
    const got = await api('/page-starters').catch(() => ({ starters: [], saved: [] }));
    if (!got.starters.length && !got.saved.length) return openItem(c, null);
    const card = (st, done) =>
      el(
        'div',
        { className: 'starter' },
        el(
          'button',
          { type: 'button', className: 'starter-pick', onclick: () => done({ use: st }) },
          el('strong', { textContent: st.name }),
          st.description ? el('span', { textContent: st.description }) : null,
          el('small', { className: 'muted', textContent: summary(st.body) }),
        ),
        st.kind === 'saved' && canPublish ? button(`Delete template ${st.name}`, () => done({ remove: st }), 'linklike') : null,
      );
    const picked = await modal('Start a new page', (done) => [
      el('p', { className: 'muted', textContent: 'Choose what the page starts with. You can change everything afterwards.' }),
      el(
        'div',
        { className: 'starters' },
        card({ name: 'Blank page', description: 'Start from nothing.', body: [] }, done),
        ...got.starters.map((st) => card(st, done)),
      ),
      got.saved.length ? el('h3', { textContent: 'Saved templates' }) : null,
      got.saved.length ? el('div', { className: 'starters' }, ...got.saved.map((st) => card(st, done))) : null,
      el(
        'div',
        { className: 'row' },
        button('Cancel', () => done(null)),
      ),
    ]);
    if (!picked) return false;
    if (picked.remove) {
      if (await confirmBox(`Delete the template “${picked.remove.name}”? Pages made from it are not changed.`, 'Delete')) {
        await api(`/page-starters/${picked.remove.id}`, { method: 'DELETE' });
        toast('Template deleted.');
      }
      continue;
    }
    return openItem(c, null, { start: picked.use.body.length ? { body: picked.use.body } : null });
  }
}

/** Saves a page's sections as a template others can start new pages from. */
export const saveAsTemplate = async (body) => {
  if (!body.length) return toast('Add some sections to the page first.');
  const name = input({ maxLength: 80, required: true });
  const description = input({ maxLength: 300, placeholder: 'What it is for (optional)' });
  const ok = await modal('Save as template', (done) => {
    const form = el(
      'form',
      {},
      el('p', { className: 'muted', textContent: `Its sections (${summary(body)}) become a starting point under New page, for everyone.` }),
      field('Name', name),
      field('Description', description),
      el(
        'div',
        { className: 'row' },
        button('Cancel', () => done(null)),
        el('button', { className: 'primary', textContent: 'Save template' }),
      ),
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      done(true);
    };
    return [form];
  });
  if (!ok) return;
  await guard(async () => {
    await api('/page-starters', { method: 'POST', body: { name: name.value.trim(), description: description.value.trim(), body } });
    toast('Template saved: it is offered under New page.');
  })();
};
