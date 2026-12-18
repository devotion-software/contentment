// Editing one collection item, or its translation into another language.
import { canPublish, view } from './access.js';
import { hashFor, open, openItem, remember } from './app.js';
import { STATUS, ago, badge, guard, input, itemValue, statusBadge, toast } from './base.js';
import { reviewBadge, reviewButtons, shareBadges, shareDraft, sharedDrafts } from './drafts.js';
import { fieldsForm, titleOf } from './fields.js';
import {
  TRANSLATION_STATUS,
  archive,
  askPublish,
  langName,
  plainValue,
  previewLink,
  removeItem,
  setUnsavedChanges,
  unsavedChanges,
} from './items.js';
import { SCAN_KEY } from './pages.js';
import { saveAsTemplate } from './starters.js';
import { me } from './session.js';
import { api } from '../shared/api.js';
import { afterPause, stash, stashed, unstash } from '../shared/autosave.js';
import { history } from '../shared/history.js';
import { button, confirmBox, el, field } from '../shared/ui.js';

/**
 * One item, or (lang) its translation into another language: the same drafts, review, sharing, history and publishing,
 * on the fields that are translated, with the default language's values shown beside them as a guide.
 */
export async function itemEditor(c, id, lang = null, { restore = null } = {}) {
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
  const original = item && itemValue(item);
  const shown = lang ? (doc.value ?? doc.shared?.[0]?.value ?? null) : original;
  // A translation's own title, or the original's while it has none.
  const title = item ? titleOf(c, lang && shown?.[c.titleField] ? shown : original) : null;
  // In a translation nothing is required: a field left empty shows the default language's value.
  const fields = lang ? translatable.map((f) => ({ ...f, required: false })) : c.fields;
  // Typing is kept in this browser under this name until it is saved (see shared/autosave.js).
  const stashName = (at) => `item:${c.name}:${at ?? 'new'}${lang ? `@${lang}` : ''}`;
  const form = fieldsForm(fields, restore?.value ?? shown ?? {});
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
  if (slugInput && restore?.slug) slugInput.value = restore.slug;
  // Compare with what was last saved, so changes from pickers count too.
  const snapshot = () => {
    try {
      return JSON.stringify([form.read(), slugInput?.value ?? '']);
    } catch {
      return null;
    }
  };
  // Restored typing is not saved yet: what is saved is what the item held.
  let saved = restore ? null : snapshot();
  // Asked before leaving the screen too: typing not yet kept in the browser is kept first.
  setUnsavedChanges(() => {
    if (keepTimer) keep();
    return snapshot() !== saved;
  });
  // Typed since the form was last compared with what is saved: a keystroke only sets this, and the comparison (a read
  // of the whole form) waits for a short pause.
  let dirty = !!restore;
  let chain = Promise.resolve(); // the Save button and saving after a pause never send at once
  const save = () => {
    const run = chain.then(saveNow);
    chain = run.catch(() => {});
    return run;
  };
  const saveNow = async () => {
    const was = id;
    if (lang) doc = await api(docPath, { method: 'PUT', body: { value: form.read(), rev: doc.rev, slug: slugInput?.value || undefined } });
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
    dirty = false;
    unstash(stashName(was));
    if (!was) unstash(stashName(id));
  };
  // Kept in the browser at every change; an item that already exists is also saved as a draft once typing pauses.
  const autoStatus = el('p', { className: 'muted small', ariaLive: 'polite' });
  const pauseSave = afterPause(async () => {
    if (!form.box.isConnected || !item || !unsavedChanges()) return;
    try {
      form.read(); // a required field left empty: wait for the person rather than complain
    } catch {
      return;
    }
    try {
      await save();
      autoStatus.textContent = `Draft saved automatically at ${new Date().toLocaleTimeString()}.`;
      syncPublish();
    } catch (e) {
      autoStatus.textContent = `Not saved yet (${e.message}). Your typing is kept in this browser.`;
    }
  }, 3000);
  // Kept in this browser shortly after typing stops, and at once if the page is closed first.
  let keepTimer = 0;
  const keep = () => {
    clearTimeout(keepTimer);
    keepTimer = 0;
    dirty = unsavedChanges();
    if (dirty) {
      let value;
      try {
        value = form.read();
      } catch {
        value = null;
      }
      if (value) stash(stashName(id), { value, slug: slugInput?.value ?? '' });
    }
    syncPublish();
  };
  const onHide = () => {
    if (keepTimer) keep();
    if (!form.box.isConnected) removeEventListener('pagehide', onHide);
  };
  addEventListener('pagehide', onHide);
  const typed = () => {
    dirty = true;
    clearTimeout(keepTimer);
    keepTimer = setTimeout(keep, 400);
    syncPublish();
    pauseSave();
  };
  form.box.addEventListener('input', typed);
  form.box.addEventListener('change', typed);
  slugInput?.addEventListener('input', typed);
  if (restore) pauseSave();
  // Typing from an earlier visit that never saved (a closed tab, a crash): offered back.
  const kept = !restore && stashed(stashName(id));
  let keptNotice = null;
  if (kept) {
    let now = null;
    try {
      now = form.read();
    } catch {
      /* compare with nothing */
    }
    if (JSON.stringify(kept.value.value) === JSON.stringify(now)) unstash(stashName(id));
    else
      keptNotice = el(
        'div',
        { className: 'note warn' },
        el('p', { textContent: `This browser kept typing from ${new Date(kept.at).toLocaleString()} that was never saved.` }),
        el(
          'div',
          { className: 'actions' },
          button(
            'Restore it',
            guard(async () => view.replaceChildren(...(await itemEditor(c, id, lang, { restore: kept.value })))),
            'primary',
          ),
          button(
            'Discard',
            guard(() => {
              unstash(stashName(id));
              keptNotice.remove();
            }),
          ),
        ),
      );
  }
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
    if (publishButton) publishButton.disabled = !!doc && !doc.mine && !(dirty || unsavedChanges());
  };
  syncPublish();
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
    c.served && canPublish && !lang ? act('Save as template…', () => saveAsTemplate(form.readField('body') ?? [])) : null,
    c.served && item && item.status !== 'unpublished'
      ? act('View page', () => window.open(prefix + original.path, '_blank', 'noopener'))
      : null,
    doc && started
      ? act('History', async () => {
          if (await history(doc, docPath, named, (v) => titleOf(c, v), { kind: 'item', fields: c.fields })) await redraw();
        })
      : null,
    // Throwing away your draft goes back to what is live (an item nobody else has drafts of is deleted instead).
    doc?.mine && (lang || live || doc.shared.length || doc.otherDrafts)
      ? act('Discard my draft', async () => {
          if (!(await confirmBox('Throw away your draft? Others’ drafts and what is published stay as they are.', 'Discard'))) return;
          pauseSave.cancel();
          unstash(stashName(id));
          await api(`${docPath}/discard`, { method: 'POST', body: { rev: doc.rev } });
          setUnsavedChanges(() => false);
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
            setUnsavedChanges(() => false);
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
    keptNotice,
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
      el('div', { className: 'card' }, form.box, autoStatus),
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
export const translationBadges = (item) =>
  Object.entries(item.translations ?? {}).map(([l, status]) => {
    const text = `${l.toUpperCase()}${status === 'published' ? '' : status ? ' draft' : ' missing'}`;
    const b = badge(text, status === 'published' ? 'ok' : status ? 'warn' : 'muted');
    b.title = `${langName(l)}: ${status === 'published' ? 'published' : status ? 'draft, not published' : 'not translated'}`;
    return b;
  });
