// Click-to-edit: the editing bar, saving drafts, the changes list, publishing and review, and screen sizes. Loaded
// only for people signed in who can edit.
import { BREAKPOINTS } from '../config.js';
import {
  asked,
  baseKey,
  chosenSize,
  content,
  fieldKey,
  here,
  load,
  nodes,
  pageOwn,
  paint,
  paintAll,
  painted,
  putContent,
  read,
  setChosenSize,
  shownSize,
  sizeQueries,
  sizedKey,
  storeKey,
  translated,
  typeOf,
  unsaved,
  watch,
  windowSize,
} from './content.js';
import { api, inTurns } from '../shared/api.js';
import { BASE, framed, topWindow } from '../shared/env.js';
import { history, preview, signOutButton } from '../shared/history.js';
import { editLink, editSections, pickImage } from '../shared/pickers.js';
import { richTools } from '../shared/rich.js';
import { editSeo, seoKey } from '../shared/seo.js';
import { itemEditing } from './items.js';
import { afterPause, stashSoon, stashed, stashedNames, startAutosave, unstash } from '../shared/autosave.js';
import { button, confirmBox, dock, el, field, modal, root, toast } from '../shared/ui.js';

export async function startEditor(me) {
  const user = me.user;
  startAutosave(user.email); // typing kept in this browser is this person's only
  const ADMIN = me.admin || `${BASE}/admin`; // the dashboard's address (adminPath)
  const entries = new Map();
  let syncPublish = () => {}; // set once the bar exists
  let syncField = () => {}; // likewise: shows what the selected field can do
  // The collections this person works in, asked for while the page's entries load.
  const collectionsReady = api('/collections').catch(() => []);
  // Item pages take their SEO from the item, so page settings are offered elsewhere only.
  const pageSeo = document.querySelector('[data-cms-item]')
    ? null
    : (() => {
        const k = seoKey(here.path);
        return k && storeKey(k);
      })();
  const loadEntries = async () => {
    // The page's SEO settings come with its first entries.
    await load(
      '/entries',
      (list) => {
        for (const e of list) {
          entries.set(e.key, e);
          // Nothing live and no draft of your own (only someone else's, shared with you): the page keeps its HTML.
          if (e.value !== null && e.key !== pageSeo) putContent(e.key, { type: e.type, value: e.value });
        }
      },
      pageSeo ? [pageSeo] : [],
    );
    paintAll();
    syncPublish();
  };
  await loadEntries();
  watch(loadEntries);

  document.head.append(
    el('style', {
      textContent: `
      .contentment-editing [data-cms] { outline: 2px dashed #2456d6 !important; outline-offset: 2px; cursor: pointer; }
      .contentment-editing [data-cms][contenteditable] { outline-style: solid !important; cursor: text; }
      .contentment-editing [data-cms-id][data-cms-of], .contentment-editing [data-cms-id][data-cms-item]:not([data-cms-item="site-pages"]) { outline: 2px dashed #0f766e !important; outline-offset: 3px; }
      .contentment-editing [data-contentment-field] { outline: 2px dashed #2456d6 !important; outline-offset: 2px; cursor: pointer; }
      .contentment-editing [data-contentment-field][contenteditable] { outline-style: solid !important; cursor: text; }
      [data-cms][data-contentment-unsaved], [data-contentment-field][data-contentment-unsaved] { outline: 2px solid #c62828 !important; outline-offset: 2px; }
      .contentment-editing [data-cms][data-cms-sized] { outline-color: #9333ea !important; }`,
    }),
  );

  let editing = false;
  let current = null;
  let queue = Promise.resolve(); // saves run one at a time, so revisions stay in step
  let failed = false;
  const bar = el('div', { className: 'bar' });
  const msg = el('span', { className: 'msg', role: 'status' });
  msg.setAttribute('aria-live', 'polite');
  const say = (text, error = false) => {
    msg.textContent = text;
    msg.classList.toggle('error', error);
  };
  const guard = (fn) => async () => {
    try {
      await fn();
    } catch (e) {
      say(e.message, true);
    }
  };

  const refresh = (e) => {
    entries.set(e.key, e);
    if (e.value !== null) putContent(e.key, { type: e.type, value: e.value });
    paintAll();
    syncPublish();
  };

  let saving = 0;
  /** Resolves to true once saved (or unchanged), false if the save failed. */
  function save(key, type, value) {
    saving++;
    const done = queue
      .then(async () => {
        const known = entries.get(key);
        if (known && JSON.stringify(known.value) === JSON.stringify(value)) return true;
        say('Saving…');
        try {
          refresh(await api('/entries/' + encodeURIComponent(key), { method: 'PUT', body: { type, value, rev: known?.rev ?? 0 } }));
          say('Draft saved');
          return true;
        } catch (e) {
          failed = true;
          say(
            e.status === 409
              ? 'Someone else changed this meanwhile. Your text is kept on the page: copy it, then reload.'
              : `${e.message}. Your text is kept on the page: click it to try again.`,
            true,
          );
          return false;
        }
      })
      .finally(() => {
        saving--;
        syncPublish();
      });
    queue = done.then(() => {});
    return done;
  }

  // Leaving the page with unsaved or still-saving text asks first.
  const pendingEdits = () => {
    if (unsaved.size || saving || items.pending()) return true;
    if (!current?.isContentEditable) return false;
    const stored = entries.get(fieldKey(current.dataset.cms));
    // Text never saved before is compared with what the page showed when editing started.
    return stored ? JSON.stringify(read(current)) !== JSON.stringify(stored.value) : current.innerHTML !== before.get(current);
  };
  addEventListener('beforeunload', (e) => {
    if (pendingEdits()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  // Sites that change pages without reloading (SvelteKit, Next, Astro view transitions) never fire
  // beforeunload, so a link followed with unsaved text asks first here.
  addEventListener(
    'click',
    (e) => {
      const a = e.target.closest?.('a[href]');
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if ((a.target && a.target !== '_self') || a.hasAttribute('download') || a.closest('[data-cms]')) return;
      const to = new URL(a.href, location.href);
      if (to.origin === location.origin && to.pathname === location.pathname && to.search === location.search) return; // same page
      if (!pendingEdits()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // Clicking away usually finishes the edit and saves it: wait for that, and ask only if something is still not saved.
      (async () => {
        await new Promise((r) => setTimeout(r, 0));
        await queue.catch(() => {});
        if (!pendingEdits() || (await confirmBox('You have changes that are not saved. Leave this page without saving them?', 'Leave')))
          location.href = to.href;
      })();
    },
    true,
  );

  const loadSeo = async () => {
    if (pageSeo) for (const e of await api(`/entries?keys=${encodeURIComponent(pageSeo)}`)) entries.set(e.key, e);
  };

  // Collection items on the page (lists, cards, item pages and pages made on the Pages screen): their fields are edited
  // here too, as the person's own draft of each item, and published with the rest of the page.
  const items = await itemEditing({ say, changed: () => syncPublish(), embeds: !!me.embeds, collectionsReady });
  // Set further down, once the "Edit in dashboard" buttons exist: which items get one may change after a scan.
  let itemsScanned = () => {};
  await items.scan();
  let rescan = 0;
  // Lists drawn after load (by the page or by the site's own code) are picked up as they appear.
  new MutationObserver(() => {
    rescan ||= setTimeout(() => {
      rescan = 0;
      guard(async () => {
        await items.scan();
        itemsScanned();
        if (editing) focusable(true);
      })();
    }, 50);
  }).observe(document.body, { childList: true, subtree: true });
  /** Starts editing an item's field (any data-cms field being edited is let go first). */
  async function activateItemField(n) {
    if (current) await finish(current);
    current = null;
    syncField();
    rich.hidden = items.field(n).def.type !== 'rich';
    await items.activate(n);
    syncPublish();
  }
  // Every stored key of this page's fields (each size's version) and its SEO settings.
  const pageKeys = () => [
    ...new Set([
      ...nodes().flatMap((n) => {
        const k = storeKey(n.dataset.cms);
        return [k, `${k}@phone`, `${k}@tablet`];
      }),
      ...(pageSeo ? [pageSeo] : []),
    ]),
  ];

  async function finish(n) {
    if (!n.isContentEditable) return;
    n.removeAttribute('contenteditable');
    pauseSave.cancel();
    rich.hidden = true;
    const value = read(n);
    painted.delete(n);
    // Left as it was (or put back with Escape): nothing to save. Without this, a field that was never saved would
    // save the page's own text as a draft. A field whose last save failed is saved again.
    if (!unsaved.has(n) && started.get(n) === JSON.stringify(value)) {
      unstash(`entry:${fieldKey(n.dataset.cms)}`);
      paint(n);
      syncPublish();
      return;
    }
    if (await save(fieldKey(n.dataset.cms), typeOf(n), value)) {
      unstash(`entry:${fieldKey(n.dataset.cms)}`);
      unsaved.delete(n);
      n.removeAttribute('data-contentment-unsaved');
      paint(n);
    } else {
      // Keep what they typed, and show it has not been saved.
      unsaved.add(n);
      n.setAttribute('data-contentment-unsaved', '');
    }
    syncPublish();
  }

  // Typing is kept in this browser as it happens (a closed tab or a crash loses nothing), and saved as a draft once
  // it pauses for a few seconds; finishing the edit saves at once as before.
  const pauseSave = afterPause(async (n) => {
    if (n !== current || !n.isContentEditable) return;
    const key = fieldKey(n.dataset.cms);
    if (await save(key, typeOf(n), read(n))) unstash(`entry:${key}`);
  }, 3000);
  addEventListener(
    'input',
    (e) => {
      if (!editing) return;
      const f = e.target.closest?.('[data-contentment-field][contenteditable]');
      if (f && items.field(f)) return items.typed(f);
      const n = e.target.closest?.('[data-cms][contenteditable]');
      if (!n) return;
      stashSoon(`entry:${fieldKey(n.dataset.cms)}`, () => ({ type: typeOf(n), value: read(n) }));
      pauseSave(n);
    },
    true,
  );
  /** Typing kept from an earlier visit that never saved (the tab closed, the browser crashed): offered back. */
  async function offerKept() {
    const onPage = new Map(nodes().map((n) => [fieldKey(n.dataset.cms), n]));
    const list = [];
    for (const name of stashedNames('entry:')) {
      const key = name.slice('entry:'.length);
      const got = stashed(name);
      if (!got || !onPage.has(key)) continue;
      if (JSON.stringify(entries.get(key)?.value) === JSON.stringify(got.value.value)) {
        unstash(name); // it was saved after all
        continue;
      }
      list.push({
        label: key,
        at: got.at,
        restore: async () => (await save(key, got.value.type, got.value.value)) && unstash(name),
        discard: () => unstash(name),
      });
    }
    list.push(...items.kept());
    if (!list.length) return;
    const when = new Date(Math.max(...list.map((k) => k.at))).toLocaleString();
    const choice = await modal('Unsaved typing', (done) => [
      el('p', {
        textContent: `This browser kept typing from ${when} that was never saved (the page was closed or the connection was lost):`,
      }),
      el('ul', {}, ...list.map((k) => el('li', { textContent: k.label }))),
      el('p', { className: 'muted', textContent: 'Restore saves it as your draft; nobody else sees it until it is published.' }),
      el(
        'div',
        { className: 'actions' },
        button('Later', () => done(null)),
        button('Discard', () => done('discard')),
        button('Restore', () => done('restore'), 'primary'),
      ),
    ]);
    if (!choice) return;
    for (const k of list) await (choice === 'restore' ? k.restore() : k.discard());
    if (choice === 'restore') toast('Your typing is back, saved as a draft.');
  }

  /** Finishes the edit under way and waits for every save, so what is listed is what was typed. */
  async function settle() {
    if (current) await finish(current);
    await items.settle();
    await queue;
    if (failed) {
      failed = false;
      throw new Error('A change did not save. Reload and check before going on.');
    }
  }
  /** Your own drafts on this page: the page's own title and content first, then each field. */
  const ownChanges = () => {
    const list = pageKeys()
      .map((k) => entries.get(k))
      .filter((e) => e?.mine); // your own drafts; drafts shared with you are handled from the field
    list.unshift(...items.ownChanges());
    return list;
  };

  const KINDS = { text: 'Text', rich: 'Formatted text', image: 'Picture', link: 'Link', seo: 'Search and sharing', sections: 'Sections' };
  const changes = (n) => (n === 1 ? '1 change' : `${n} changes`);
  const labelOf = (e) =>
    e.item
      ? e.doc.name === 'site-pages'
        ? 'This page’s title and content'
        : `${e.doc.coll.label}: ${items.titleOf(e)}`
      : e.type === 'seo'
        ? 'Search and sharing'
        : e.key.replace(/(@[\w-]+)+$/, '');
  const aboutOf = (e) => {
    const lang = e.key?.match(/@([a-z]{2,3})(@(phone|tablet))?$/)?.[1];
    const size = e.key?.match(/@(phone|tablet)$/)?.[1];
    return [
      e.item ? null : (KINDS[e.type] ?? e.type),
      (lang || (e.item && here.lang)) && `language: ${lang || here.lang}`,
      size && `${size} version`,
      e.status === 'unpublished' ? 'new' : null,
    ]
      .filter(Boolean)
      .join(' · ');
  };
  /** A field's value in a few words of text (never as HTML). */
  const fieldText = (f, v) => {
    if (v === undefined || v === null || v === '') return '(empty)';
    if (['text', 'rich', 'sections', 'image', 'link'].includes(f.type)) return preview(f.type, v) || '(empty)';
    if (f.type === 'boolean') return v ? 'yes' : 'no';
    if (Array.isArray(v)) return `${v.length} ${v.length === 1 ? 'entry' : 'entries'}`;
    return String(typeof v === 'object' ? JSON.stringify(v) : v).slice(0, 120);
  };
  /** One side of a change, as visitors would see it (always as text or a picture, never as HTML). */
  const sideOf = (e, v) => {
    if (v === null || v === undefined) return el('em', { className: 'muted', textContent: 'Not published yet' });
    if (e.item) {
      // The fields that differ between what is live and the change, each shown briefly as text.
      const other = v === e.value ? e.live : e.value;
      const lines = e.doc.coll.fields
        .filter((f) => f.name !== e.doc.coll.titleField && JSON.stringify(v[f.name] ?? null) !== JSON.stringify(other?.[f.name] ?? null))
        .map((f) => el('small', { textContent: `${f.label}: ${fieldText(f, v[f.name])}` }));
      const title = v[e.doc.coll.titleField];
      return el('span', {}, el('strong', { textContent: title || '(no title)' }), ...lines.flatMap((l) => [el('br'), l]));
    }
    if (e.type === 'image')
      return v.src
        ? el(
            'span',
            {},
            el('img', { src: v.src, alt: v.alt ?? '', className: 'thumb' }),
            v.alt ? el('small', { textContent: v.alt }) : null,
          )
        : el('em', { className: 'muted', textContent: 'No picture' });
    return el('span', { textContent: preview(e.type, v) || '(empty)' });
  };

  /**
   * The changes on this page, before and after. Pick which go, publish them now or at a set time (publishers) or
   * send them for review (editors), or undo one. Opened from the Publish button and from the page status.
   */
  async function openChanges() {
    await settle();
    let todo = ownChanges();
    if (!todo.length) return say(canPublish ? 'Everything on this page is published' : 'Nothing to send for review');
    for (;;) {
      const picked = await modal('Changes on this page', (done) => {
        const picks = new Map();
        const go = el('button', { type: 'button', className: 'primary' });
        const later = canPublish ? el('input', { type: 'checkbox' }) : null;
        const when = canPublish ? el('input', { type: 'datetime-local', ariaLabel: 'Publish at (your local time)' }) : null;
        const note = canPublish ? null : el('textarea', { rows: 3, maxLength: 1000, placeholder: 'What should the reviewer look at?' });
        const chosen = () => todo.filter((e) => picks.get(e).checked);
        const sync = () => {
          const n = chosen().length;
          if (when) when.disabled = !later.checked;
          go.disabled = !n || !!(later?.checked && !(new Date(when.value).getTime() > Date.now()));
          go.textContent = canPublish ? `${later.checked ? 'Schedule' : 'Publish'} ${changes(n)}` : `Ask for review (${changes(n)})`;
        };
        const rows = todo.map((e) => {
          const pick = el('input', { type: 'checkbox', checked: true, ariaLabel: `Include ${labelOf(e)}` });
          pick.onchange = sync;
          picks.set(e, pick);
          // Undoing throws your draft away: the second click does it, so one slip changes nothing.
          const undo = button('Undo change', null, 'small danger');
          let armed = 0;
          undo.onclick = () => {
            if (armed) return done({ undo: e });
            undo.textContent = 'Click again to undo';
            armed = setTimeout(() => {
              armed = 0;
              undo.textContent = 'Undo change';
            }, 4000);
          };
          const scheduledAt = e.scheduled?.length ? e.scheduled[0].at : null;
          return el(
            'div',
            { className: 'change' },
            el('label', { className: 'pick' }, pick),
            el(
              'div',
              { className: 'body' },
              el(
                'div',
                { className: 'title' },
                el('strong', { textContent: labelOf(e) }),
                el('small', {
                  textContent: [aboutOf(e), scheduledAt && `already scheduled ${new Date(scheduledAt).toLocaleString()}`]
                    .filter(Boolean)
                    .join(' · '),
                }),
              ),
              el(
                'div',
                { className: 'diff' },
                el(
                  'div',
                  { className: 'side before' },
                  el('small', { textContent: 'Live now' }),
                  // Never published: visitors see the page's own text.
                  e.live === null && !e.item && pageOwn.has(baseKey(e.key)) ? sideOf(e, pageOwn.get(baseKey(e.key))) : sideOf(e, e.live),
                ),
                el('div', { className: 'side after' }, el('small', { textContent: 'Your change' }), sideOf(e, e.value)),
              ),
            ),
            undo,
          );
        });
        if (later) later.onchange = sync;
        if (when) when.oninput = sync;
        go.onclick = () => {
          const list = chosen();
          if (!list.length) return;
          if (!canPublish) return done({ review: list, note: note.value });
          done({ publish: list, at: later.checked ? new Date(when.value).getTime() : undefined });
        };
        sync();
        return [
          el('p', {
            className: 'muted',
            textContent: canPublish
              ? 'Untick anything that should stay a draft. Only you see your drafts until you publish or share them.'
              : 'Untick anything that is not ready. A publisher will look at the rest.',
          }),
          el('div', { className: 'changes' }, ...rows),
          canPublish
            ? el('div', { className: 'when' }, el('label', { className: 'choice' }, later, ' Publish later, at'), when)
            : field('Note for the reviewer (optional)', note),
          el(
            'div',
            { className: 'row' },
            button('Close', () => done(null)),
            go,
          ),
        ];
      });
      if (!picked) return;
      if (picked.undo) {
        await undoChange(picked.undo);
        todo = ownChanges();
        if (!todo.length) return;
        continue;
      }
      if (picked.review) return sendForReview(picked.review, picked.note);
      return publishChanges(picked.publish, picked.at);
    }
  }

  async function undoChange(e) {
    if (e.item) {
      await items.act(e, 'discard', { rev: e.rev }, 'Undoing…');
      // The page shows your draft: back to what is live.
      location.reload();
      return;
    }
    const r = await api(`/entries/${encodeURIComponent(e.key)}/discard`, { method: 'POST', body: { rev: e.rev }, busy: 'Undoing…' });
    if (r.removed) return location.reload(); // never published: the page's own HTML is what is left
    refresh(r);
    say('');
    toast('Change undone');
  }

  // Changes are sent a few at a time; what went through is shown, then the first failure (if any) is reported.
  const firstFailure = (out) => {
    const failed = out.find((r) => !r.ok);
    if (failed) throw failed.error;
  };
  async function sendForReview(todo, note) {
    const out = await inTurns(todo, async (e) =>
      e.item
        ? items.act(e, 'review', { rev: e.rev, note }, 'Sending…')
        : refresh(
            await api(`/entries/${encodeURIComponent(e.key)}/review`, { method: 'POST', body: { rev: e.rev, note }, busy: 'Sending…' }),
          ),
    );
    await items.reload(todo); // only the items just sent
    syncPublish();
    firstFailure(out);
    say('');
    toast(`Sent ${changes(todo.length)} for review`);
  }

  async function publishChanges(todo, at) {
    const busy = at ? 'Scheduling…' : 'Publishing…';
    const out = await inTurns(todo, async (e) =>
      e.item
        ? items.act(e, 'publish', { rev: e.rev, at }, busy)
        : refresh(await api(`/entries/${encodeURIComponent(e.key)}/publish`, { method: 'POST', body: { rev: e.rev, at }, busy })),
    );
    await items.reload(todo); // only the items just published
    syncPublish();
    firstFailure(out);
    say('');
    // Done: back to viewing the page as visitors will.
    await setEditing(false);
    toast(at ? `Scheduled ${changes(todo.length)} for ${new Date(at).toLocaleString()}` : `Published ${changes(todo.length)}`);
  }

  // The formatting bar works on the field being edited: page content, or an item's rich text field.
  const editedRich = () =>
    current?.isContentEditable
      ? current
      : (items.fieldNodes().find((n) => n.isContentEditable && items.field(n).def.type === 'rich') ?? null);
  const rich = richTools(editedRich, { embeds: !!me.embeds, say });
  rich.hidden = true;

  async function activate(n) {
    current = n;
    syncField();
    const key = fieldKey(n.dataset.cms);
    // A phone or tablet version is the same kind of content as the desktop one.
    const type = entries.get(key)?.type ?? entries.get(storeKey(n.dataset.cms))?.type ?? entries.get(n.dataset.cms)?.type ?? typeOf(n);
    if (type === 'image' || type === 'link') {
      const value = await (type === 'image' ? pickImage(read(n), { focus: true }) : editLink(read(n)));
      if (value) await save(key, type, value);
      return;
    }
    if (type === 'sections') {
      const value = await editSections(read(n), { embeds: !!me.embeds });
      if (value) await save(key, type, value);
      return;
    }
    if (n.isContentEditable) return;
    before.set(n, n.innerHTML);
    started.set(n, JSON.stringify(read(n)));
    n.setAttribute('contenteditable', type === 'text' ? 'plaintext-only' : 'true');
    rich.hidden = type !== 'rich';
    n.focus();
    syncPublish();
  }

  addEventListener(
    'click',
    (e) => {
      if (!editing) return;
      const f = e.target.closest?.('[data-contentment-field]');
      if (f && items.field(f)) {
        if (f.isContentEditable) return;
        e.preventDefault();
        e.stopPropagation();
        guard(() => activateItemField(f))();
        return;
      }
      const n = e.target.closest?.('[data-cms]');
      if (!n) {
        // A click on the page away from any field (not on the bar or a dialog) lets go of the selected one.
        if (current && !current.isContentEditable && e.target.id !== 'contentment-root') {
          current = null;
          syncField();
        }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      guard(() => activate(n))();
    },
    true,
  );
  // Keyboard: Tab reaches each editable part, Enter or Space starts editing it. While editing, Escape puts the
  // text back as it was and Enter ends a one-line text (Shift+Enter is a new line in formatted text).
  const before = new WeakMap();
  const started = new WeakMap(); // what a field held when its edit began
  addEventListener(
    'keydown',
    (e) => {
      if (!editing) return;
      const f = e.target.closest?.('[data-contentment-field]');
      if (f && items.field(f)) {
        if (!f.isContentEditable && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          guard(() => activateItemField(f))();
        } else if (f.isContentEditable && e.key === 'Escape') {
          e.preventDefault();
          items.revert(f);
          f.blur();
        } else if (f.isContentEditable && e.key === 'Enter' && items.field(f).def.type === 'text') {
          e.preventDefault();
          f.blur();
        }
        return;
      }
      const n = e.target.closest?.('[data-cms]');
      if (!n) return;
      if (!n.isContentEditable) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          guard(() => activate(n))();
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        pauseSave.cancel();
        unstash(`entry:${fieldKey(n.dataset.cms)}`);
        if (before.has(n)) n.innerHTML = before.get(n);
        n.blur();
      } else if (e.key === 'Enter' && typeOf(n) === 'text' && n.getAttribute('contenteditable') === 'plaintext-only') {
        e.preventDefault();
        n.blur();
      }
    },
    true,
  );
  const focusable = (on) => {
    for (const n of [...nodes(), ...items.fieldNodes()]) {
      if (on && !n.hasAttribute('tabindex')) {
        n.tabIndex = 0;
        n.dataset.contentmentTab = '';
      }
      if (!on && n.hasAttribute('data-contentment-tab')) {
        n.removeAttribute('tabindex');
        n.removeAttribute('data-contentment-tab');
      }
    }
  };
  addEventListener('focusout', (e) => {
    const f = e.target.closest?.('[data-contentment-field][contenteditable]');
    // Focus moving into the formatting bar or a dialog is still the same edit.
    if (f && !f.contains(e.relatedTarget) && e.relatedTarget?.id !== 'contentment-root')
      guard(async () => {
        await items.finish(f);
        if (!current?.isContentEditable) rich.hidden = true;
      })();
    const n = e.target.closest?.('[data-cms][contenteditable]');
    // Focus moving into the toolbar or a dialog is still the same edit.
    if (n && !n.contains(e.relatedTarget) && e.relatedTarget?.id !== 'contentment-root') guard(() => finish(n))();
  });

  // Edit or View: editing outlines what can be changed; viewing shows the page as visitors will see it.
  const viewMode = button(
    'View',
    guard(() => setEditing(false)),
    'seg',
  );
  const editMode = button(
    'Edit',
    guard(() => setEditing(true)),
    'seg',
  );
  const modes = el('span', { className: 'modes', role: 'group', ariaLabel: 'Mode' }, viewMode, editMode);
  // Which screen size's version to see and edit. Desktop is what every size shows until a size has a version of its
  // own. The sizes have a bar of their own beside the main one, shown or hidden with the main bar's Screen sizes button.
  const SIZE_NAMES = { desktop: 'Desktop', tablet: 'Tablet', phone: 'Phone' };
  const sizeButtons = Object.entries(SIZE_NAMES).map(([size, label]) => {
    const b = button(
      label,
      guard(async () => {
        if (current) await finish(current);
        if (size !== 'desktop') return openDevice(size);
        if (device) return closeDevice();
        chooseSize(deskSize());
        if (editing) say('Editing what every size shows, unless a size has its own version');
      }),
      'seg',
    );
    b.dataset.size = size;
    b.title = size === 'desktop' ? 'What every screen size shows' : `See and edit the page as on a ${label.toLowerCase()}`;
    return b;
  });
  const widthInput = el('input', { type: 'number', step: 1, ariaLabel: 'Width in pixels' });
  widthInput.onchange = () => device && setWidth(Number(widthInput.value) || widths[device.size]);
  const widthBox = el('label', { title: 'Or drag the handles beside the page', hidden: true }, 'Width', widthInput, 'px');
  const rangeNote = el('span', { className: 'muted', hidden: true });
  const sizeBar = el(
    'div',
    { className: 'bar sizebar', role: 'group', ariaLabel: 'Screen size', hidden: true },
    el('span', { className: 'modes' }, ...sizeButtons),
    widthBox,
    rangeNote,
  );
  sizeBar.onmousedown = (e) => {
    if (e.target !== widthInput) e.preventDefault(); // keeps an edit under way going
  };
  // The main bar's button for the size bar. In a preview frame it closes the preview (the frame's bar is docked
  // beside the size bar outside, in the main bar's place).
  const sizesToggle = button('Screen sizes', () => (framed ? outside()?.off() : guard(() => showSizes(sizeBar.hidden))()), 'ghost');
  sizesToggle.title = 'Show or hide the Desktop, Tablet and Phone bar';
  sizesToggle.setAttribute('aria-pressed', String(framed));
  let hiddenSize = null; // the preview showing when the size bar was hidden, reopened when it is shown again
  async function showSizes(on) {
    if (!on && device) {
      const size = device.size;
      await closeDevice();
      if (device) return; // still open: the person chose to keep unsaved changes
      hiddenSize = size;
    }
    sizeBar.hidden = !on;
    sizesToggle.setAttribute('aria-pressed', String(on));
    try {
      localStorage.setItem('contentment-sizes', on ? '1' : '0');
    } catch {
      // storage refused: only this visit remembers it
    }
    if (!on) chooseSize(editing ? windowSize() : null);
    else if (hiddenSize) {
      const size = hiddenSize;
      hiddenSize = null;
      await openDevice(size); // at the width it had
    }
  }
  // Desktop: in View on a desktop window, simply the window's own size; otherwise the desktop version, chosen.
  const deskSize = () => (editing || windowSize() !== 'desktop' ? 'desktop' : null);
  function chooseSize(size) {
    setChosenSize(size);
    markSize(size ?? windowSize());
    paintAll();
    syncField();
  }
  function markSize(size) {
    for (const b of sizeButtons) b.setAttribute('aria-pressed', String(b.dataset.size === size));
  }

  // Tablet and Phone show the page in a frame of that width, so the site's own layout for that size applies. Its width
  // can be dragged, or typed, within the size's range. The editor runs inside the frame, and its bar is docked here.
  const RANGES = { phone: [320, BREAKPOINTS.phone - 1], tablet: [BREAKPOINTS.phone, BREAKPOINTS.tablet - 1] };
  const widths = { phone: 390, tablet: 820 }; // what each size starts at (kept while the page is open)
  let device = null; // { size, box, overlay, frame, handles, docked }
  const clampTo = (size, w) => Math.round(Math.min(RANGES[size][1], Math.max(RANGES[size][0], w)));
  function setWidth(w) {
    if (!device) return;
    const width = (widths[device.size] = clampTo(device.size, w));
    device.box.style.width = `${width}px`;
    widthInput.value = String(width);
    for (const h of device.handles) h.setAttribute('aria-valuenow', String(width));
  }
  // What the frame's editor calls to put its bar here, beside the size bar (same site, so it may).
  const DOCK = Symbol.for('contentment.dock');
  if (!framed)
    window[DOCK] = {
      take(childBar) {
        if (!device) return false;
        device.docked?.remove();
        device.docked = document.adoptNode(childBar);
        dock().insertBefore(device.docked, sizeBar);
        // Only now, so the bars never move: this page's bar stays until the frame's is there to replace it.
        bar.hidden = true;
        return true;
      },
      off: () => guard(() => showSizes(false))(),
    };
  const outside = () => {
    try {
      return window.parent[DOCK] ?? null;
    } catch {
      return null;
    }
  };
  async function openDevice(size) {
    const label = SIZE_NAMES[size];
    if (!device) {
      const frame = el('iframe', {
        // The frame opens in the same mode (View or Edit) as this page.
        name: `contentment-frame:${size}:${editing ? 'edit' : 'view'}`,
        src: location.href.split('#')[0],
        title: `${label} preview of this page`,
      });
      const handle = (side) => {
        const h = el('div', {
          className: `device-handle ${side}`,
          tabIndex: 0,
          role: 'slider',
          ariaLabel: 'Width',
          title: 'Drag to change the width',
        });
        h.setAttribute('aria-orientation', 'horizontal');
        let start = null;
        h.addEventListener('pointerdown', (e) => {
          h.setPointerCapture(e.pointerId);
          h.classList.add('dragging');
          frame.style.pointerEvents = 'none';
          start = { x: e.clientX, w: widths[device.size] };
        });
        h.addEventListener('pointermove', (e) => {
          // The page stays centred, so each side moves by half the change.
          if (start) setWidth(start.w + (e.clientX - start.x) * 2 * (side === 'left' ? -1 : 1));
        });
        const stop = () => {
          start = null;
          h.classList.remove('dragging');
          frame.style.pointerEvents = '';
        };
        h.addEventListener('pointerup', stop);
        h.addEventListener('pointercancel', stop);
        h.addEventListener('keydown', (e) => {
          const step = e.shiftKey ? 10 : 1;
          const by = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step }[e.key];
          if (e.key === 'Home' || e.key === 'End') setWidth(RANGES[device.size][e.key === 'Home' ? 0 : 1]);
          else if (by) setWidth(widths[device.size] + by);
          else return;
          e.preventDefault();
        });
        return h;
      };
      const handles = [handle('left'), handle('right')];
      const box = el('div', { className: 'device-box' }, handles[0], frame, handles[1]);
      const stage = el('div', { className: 'device-stage' }, box);
      const overlay = el('div', { className: 'device', role: 'dialog', ariaLabel: 'Screen size preview' }, stage);
      // A page that refuses to be shown in a frame (its own X-Frame-Options or frame-ancestors) cannot be previewed this way.
      frame.addEventListener('load', () => {
        let ok;
        try {
          ok = frame.contentWindow.location.href !== 'about:blank';
        } catch {
          ok = false;
        }
        if (!ok) {
          stage.replaceChildren(
            el('p', {
              className: 'device-note',
              textContent:
                'This page cannot be shown in a frame (the site’s own security headers refuse it). Make the browser window narrower instead: the editor follows its width.',
            }),
          );
          bar.hidden = false;
        }
      });
      overlay.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') guard(closeDevice)();
      });
      device = { size, box, overlay, frame, handles, docked: null };
      document.documentElement.style.setProperty('overflow', 'hidden');
      root().append(overlay);
    }
    // Showing one already: only the width changes (the page in the frame follows it).
    device.size = size;
    widthInput.min = String(RANGES[size][0]);
    widthInput.max = String(RANGES[size][1]);
    // Short, so the size bar fits beside the editing bar; the tooltip says it in full.
    rangeNote.textContent = `${RANGES[size][0]}–${RANGES[size][1]} px`;
    rangeNote.title = `${label}s: ${RANGES[size][0]} to ${RANGES[size][1]} pixels wide`;
    widthBox.hidden = rangeNote.hidden = false;
    for (const h of device.handles) {
      h.setAttribute('aria-valuemin', String(RANGES[size][0]));
      h.setAttribute('aria-valuemax', String(RANGES[size][1]));
    }
    markSize(size);
    setWidth(widths[size]);
  }
  /** Back to the page itself: the frame finishes its edit first, then this page shows what was saved there. */
  async function closeDevice() {
    if (!device) return;
    const child = device.frame.contentWindow;
    const answer = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ pending: false }), 4000);
      const listen = (e) => {
        if (e.source !== child || e.origin !== location.origin || e.data?.contentment !== 'finished') return;
        clearTimeout(timer);
        removeEventListener('message', listen);
        resolve(e.data);
      };
      addEventListener('message', listen);
      try {
        child.postMessage({ contentment: 'finish' }, location.origin);
      } catch {
        clearTimeout(timer);
        resolve({ pending: false });
      }
    });
    if (answer.pending && !(await confirmBox('Some changes in the preview are not saved. Leave it without saving them?', 'Leave'))) return;
    device.docked?.remove();
    device.overlay.remove();
    device = null;
    bar.hidden = false;
    widthBox.hidden = rangeNote.hidden = true;
    document.documentElement.style.removeProperty('overflow');
    await reload();
    // Carry on in the mode the preview was left in.
    if (typeof answer.editing === 'boolean') await setEditing(answer.editing);
    chooseSize(deskSize());
    say(editing ? 'Back to desktop: what every size shows, unless a size has its own version' : '');
  }
  async function setEditing(on) {
    if (on === editing) return;
    if (!on) {
      if (current) await finish(current);
      await items.finishAll();
      current = null;
    }
    editing = on;
    viewMode.setAttribute('aria-pressed', String(!on));
    editMode.setAttribute('aria-pressed', String(on));
    document.documentElement.classList.toggle('contentment-editing', editing);
    // In a preview frame the size is the frame's own, and follows its width. Here: editing keeps to one size (the one
    // chosen, else the window's) even if the window is resized; viewing follows the window unless Desktop was chosen
    // on a narrower one.
    if (framed) {
      chooseSize(null);
      // Remembered across pages opened inside the frame.
      window.name = window.name.replace(/:(edit|view)$/, '') + (on ? ':edit' : ':view');
    } else chooseSize(on ? (chosenSize ?? windowSize()) : windowSize() === 'desktop' ? null : chosenSize);
    placeItemButtons();
    focusable(editing);
    syncField();
    say(editing ? 'Click anything outlined, or Tab to it and press Enter' : '');
  }
  viewMode.setAttribute('aria-pressed', 'true');
  editMode.setAttribute('aria-pressed', 'false');
  const selected = () => {
    const e = current && entries.get(fieldKey(current.dataset.cms));
    if (!e) say('Click an edited item first', true);
    return e;
  };
  const reload = async () => {
    // Discarding or restoring replaces the page's text on purpose, including text that had not saved.
    for (const n of unsaved) {
      n.removeAttribute('data-contentment-unsaved');
      painted.delete(n);
    }
    unsaved.clear();
    asked.clear();
    await loadEntries();
    await loadSeo();
    await items.reload();
    [...entries.values()].forEach(refresh);
  };
  const canPublish = user.role !== 'editor';
  const mainButton = button(canPublish ? 'Publish…' : 'Ask for review…', guard(openChanges), 'primary');
  // Nothing to publish (or send for review) when everything on this page is live and no edit is under way.
  // A short status for the whole page: what is live, what is waiting, what is scheduled.
  // Clicking the status lists the changes, to compare, undo or publish them.
  const state = el('button', { type: 'button', className: 'state' });
  state.setAttribute('aria-haspopup', 'dialog');
  state.onclick = guard(openChanges);
  syncPublish = () => {
    const pending = current?.isContentEditable || items.pending() || saving > 0 || unsaved.size > 0;
    const notSaved = unsaved.size + items.unsavedCount();
    const docs = [
      ...pageKeys()
        .map((k) => entries.get(k))
        .filter(Boolean),
      ...items.described(),
    ];
    const waiting = docs.filter((e) => e.mine);
    const sharedHere = docs.filter((e) => e.shared?.length).length;
    mainButton.disabled = !pending && !waiting.length;
    state.disabled = !pending && !waiting.length;
    mainButton.title = mainButton.disabled ? 'Everything on this page is already published' : '';
    const times = docs.flatMap((e) => e.scheduled ?? []).map((v) => v.at);
    const reviews = docs.filter((e) => e.review?.state === 'requested').length;
    const parts = [
      notSaved ? `${notSaved} not saved` : null,
      waiting.length ? `${waiting.length === 1 ? '1 unpublished change' : `${waiting.length} unpublished changes`}` : null,
      times.length ? `scheduled ${new Date(Math.min(...times)).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : null,
      reviews ? `${reviews} awaiting review` : null,
      sharedHere ? `${sharedHere} shared with you` : null,
    ].filter(Boolean);
    state.textContent = parts.length ? parts.join(' · ') : 'All published';
    state.className = `state ${notSaved ? 'bad' : waiting.length || times.length ? 'draft' : 'live'}`;
    state.title = waiting.length
      ? 'Your drafts are saved, and only you see them until you share or publish them. Click to see them.'
      : sharedHere
        ? 'Other people shared drafts with you: select a field to see them.'
        : '';
    syncField();
  };
  syncPublish();

  // The bar, in groups: page status | editing mode | what the selected field can do (only while one is selected)
  // | publishing | other tools | leaving. Buttons a role does not get are null and left out.
  const group = (cls, ...kids) => el('span', { className: `group ${cls}` }, ...kids.filter((k) => k != null));
  const sep = () => el('span', { className: 'sep', ariaHidden: 'true' });
  const what = el('span', { className: 'what' });
  const historyButton = button(
    'History',
    guard(async () => {
      if (current) await finish(current);
      const e = selected();
      if (e && (await history(e))) {
        await reload();
        say('Updated');
      }
    }),
  );
  // Drafts are personal: share yours with everyone or with chosen people, or keep it to yourself.
  const shareButton = button(
    'Share…',
    guard(async () => {
      if (current) await finish(current);
      const e = selected();
      if (!e?.mine) return;
      const chosen = await modal(`Share your draft of "${e.key}"`, (done) => {
        const now = e.share === 'all' ? 'all' : Array.isArray(e.share) ? 'some' : 'none';
        const radio = (value, label) =>
          el('label', { className: 'choice' }, el('input', { type: 'radio', name: 'share', value, checked: now === value }), ` ${label}`);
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
      if (!chosen) return;
      refresh(await api(`/entries/${encodeURIComponent(e.key)}/share`, { method: 'POST', body: { with: chosen } }));
      toast(chosen === 'none' ? 'Only you see this draft' : chosen === 'all' ? 'Shared with everyone' : `Shared with ${chosen.length}`);
    }),
  );
  // Other people's drafts shared with you: look at them, take one as your own draft, or (publishers) publish it.
  const sharedButton = button(
    'Shared drafts',
    guard(async () => {
      if (current) await finish(current);
      const e = selected();
      if (!e?.shared?.length) return;
      const picked = await modal(`Drafts of "${e.key}" shared with you`, (done) => [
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
                e.type === 'image' && d.value?.src
                  ? el('img', { src: d.value.src, alt: d.value.alt ?? '', className: 'thumb' })
                  : el('strong', { textContent: preview(e.type, d.value) || '(empty)' }),
                el('br'),
                el('small', { textContent: `${d.by} · ${new Date(d.at).toLocaleString()}${d.review ? ' · asked for a review' : ''}` }),
              ),
              el(
                'span',
                { className: 'row start' },
                button('Use as my draft', () => done({ use: d })),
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
        await save(e.key, e.type, picked.use.value);
        await reload();
        toast(`Copied ${picked.use.by}'s draft into yours`);
      } else if (picked?.publish) {
        const d = picked.publish;
        if (!(await confirmBox(`Publish ${d.by}'s draft of "${e.key}"?`, 'Publish'))) return;
        await api(`/entries/${encodeURIComponent(e.key)}/publish`, { method: 'POST', body: { rev: d.rev, from: d.by } });
        await reload();
        toast('Published');
      }
    }),
  );
  const discardButton = button(
    'Discard draft',
    guard(async () => {
      if (current) await finish(current);
      const e = selected();
      if (!e?.mine || !(await confirmBox(`Discard your draft of "${e.key}"?`, 'Discard'))) return;
      const r = await api(`/entries/${encodeURIComponent(e.key)}/discard`, { method: 'POST', body: { rev: e.rev } });
      if (r.removed) return location.reload();
      refresh(r);
      say('');
      toast('Draft discarded');
    }),
    'danger',
  );
  // Takes a phone or tablet version away: that size shows the desktop one again (live at once, so publishers only).
  const sameButton = button(
    'Use the desktop version',
    guard(async () => {
      if (current) await finish(current);
      const e = selected();
      if (!e) return;
      const size = SIZE_NAMES[shownSize()].toLowerCase();
      if (
        !(await confirmBox(
          `Remove the ${size} version of "${labelOf(e)}"? ${size[0].toUpperCase() + size.slice(1)}s will show the desktop version again, at once.`,
          'Remove',
        ))
      )
        return;
      await api(`/entries/${encodeURIComponent(e.key)}`, { method: 'DELETE' });
      entries.delete(e.key);
      content.delete(sizedKey(current.dataset.cms));
      translated.delete(sizedKey(current.dataset.cms));
      painted.delete(current);
      paint(current);
      syncField();
      syncPublish();
      toast(`The ${size} version was removed`);
    }),
  );
  const fieldTools = group('field', what, historyButton, sharedButton, shareButton, sameButton, discardButton);
  fieldTools.setAttribute('role', 'group');
  fieldTools.setAttribute('aria-label', 'Selected field');
  rich.classList.add('group', 'field');
  syncField = () => {
    const e = current && entries.get(fieldKey(current.dataset.cms));
    // These only mean something for a field with saved content.
    fieldTools.hidden = !(editing && current && current.isConnected && e);
    what.textContent = current ? current.dataset.cms + (shownSize() === 'desktop' ? '' : ` · ${shownSize()}`) : '';
    sameButton.hidden = !e || shownSize() === 'desktop' || user.role === 'editor' || e.status === 'unpublished';
    what.title = what.textContent;
    historyButton.hidden = !e || (e.value === null && !e.mine);
    shareButton.hidden = !e?.mine;
    shareButton.textContent = e?.share ? (e.share === 'all' ? 'Shared with everyone' : `Shared with ${e.share.length}`) : 'Share…';
    sharedButton.hidden = !e?.shared?.length;
    sharedButton.textContent =
      e?.shared?.length === 1 ? `${e.shared[0].by.split('@')[0]}'s draft` : `${e?.shared?.length ?? 0} shared drafts`;
    discardButton.hidden = !e?.mine;
  };
  mainButton.classList.add('primary');
  const ghost = (b) => {
    b?.classList.add('ghost');
    return b;
  };
  const signOut = signOutButton(me, guard);
  signOut?.classList.add('ghost', 'quiet');
  const tools = group(
    'tools',
    pageSeo
      ? ghost(
          button(
            'SEO',
            guard(async () => {
              if (current) await finish(current);
              const value = await editSeo(entries.get(pageSeo)?.value, 'SEO for this page', { path: location.pathname });
              if (value) await save(pageSeo, 'seo', value);
            }),
          ),
        )
      : null,
  );
  const leave = group(
    'leave',
    ghost(
      button('Dashboard', () => {
        topWindow().location.href = ADMIN;
      }),
    ),
    signOut,
  );
  // Screen sizes sits at the right-hand end, next to the size bar it shows.
  bar.append(state, sep(), modes, fieldTools, rich, sep(), group('publish', mainButton), tools, sep(), leave, sep(), sizesToggle, msg);
  syncField();
  chooseSize(chosenSize); // marks the size shown, before editing starts
  const names = new Set(
    [...document.querySelectorAll('[data-cms-collection], [data-cms-item]')].map((n) => n.dataset.cmsCollection || n.dataset.cmsItem),
  );
  for (const name of names)
    tools.append(
      ghost(
        // Pages made in the dashboard live on its Pages screen.
        name === 'site-pages'
          ? button('Manage pages', () => {
              topWindow().location.href = `${ADMIN}/pages`;
            })
          : button(`Manage ${name}`, () => {
              topWindow().location.href = `${ADMIN}/${encodeURIComponent(name)}`;
            }),
      ),
    );
  // On an item page, editors can open that very item in the dashboard.
  const itemLink = el('span', { hidden: true, className: 'group' });
  tools.append(itemLink);
  const showHere = () => {
    const n = document.querySelector('[data-cms-item][data-cms-id]');
    itemLink.replaceChildren(
      ...(n
        ? [
            ghost(
              button(n.dataset.cmsItem === 'site-pages' ? 'Page settings' : 'Edit this item', () => {
                location.href = `${ADMIN}/${encodeURIComponent(n.dataset.cmsItem)}/${encodeURIComponent(n.dataset.cmsId)}`;
              }),
            ),
          ]
        : []),
    );
    itemLink.hidden = !n;
  };
  new MutationObserver(showHere).observe(document.body, { attributes: true, attributeFilter: ['data-cms-id'], subtree: true });
  showHere();

  // Collection items (in lists, cards or item pages) are edited in the dashboard. In editing mode each one on the page
  // gets a button that opens it there. Sites mark their own markup with data-cms-of="name" (or data-cms-item) and data-cms-id.
  const itemButtons = el('div');
  root().append(itemButtons);
  let placed = [];
  let frame = 0;
  // The items are looked for again only after the page changes (or editing starts or stops); scrolling only moves
  // the buttons.
  let itemNodes = null;
  let nodesFor = null; // the editing state they were found for
  const placeItemButtons = () => {
    frame = 0;
    if (!itemNodes || nodesFor !== editing)
      itemNodes = editing
        ? [...document.querySelectorAll('[data-cms-id][data-cms-of], [data-cms-id][data-cms-item]')].filter(
            (n) => /^[\w-]+$/.test(n.dataset.cmsId) && !items.edits(n), // pages made on the Pages screen: edited right here
          )
        : [];
    nodesFor = editing;
    if (itemNodes.length !== placed.length || itemNodes.some((n, i) => placed[i].node !== n)) {
      placed = itemNodes.map((node) => {
        const name = node.dataset.cmsOf || node.dataset.cmsItem;
        const b = button(
          'Edit in dashboard',
          () => {
            location.href = `${ADMIN}/${encodeURIComponent(name)}/${encodeURIComponent(node.dataset.cmsId)}`;
          },
          'item-link',
        );
        // The name starts with the words on the button (for voice control) and says which item it opens.
        const title = node.querySelector('[data-field="title"]')?.textContent.trim();
        b.ariaLabel = `Edit in dashboard: ${title ? title.slice(0, 80) : `${name} item`}`;
        return { node, b };
      });
      itemButtons.replaceChildren(...placed.map((p) => p.b));
    }
    // Every position is read before any button moves, so the browser lays the page out once, not once per item.
    const rects = placed.map(({ node }) => node.getBoundingClientRect());
    for (const [i, { b }] of placed.entries()) {
      const r = rects[i];
      b.hidden = !r.width || r.bottom < 70 || r.top > innerHeight - 30;
      b.style.top = `${Math.max(6, r.top + 8)}px`;
      b.style.left = `${Math.max(140, Math.min(innerWidth - 8, r.right - 8))}px`;
    }
  };
  const placeSoon = () => {
    if (editing && !frame) frame = requestAnimationFrame(placeItemButtons);
  };
  const lookAgain = () => {
    itemNodes = null;
    placeSoon();
  };
  itemsScanned = lookAgain;
  addEventListener('scroll', placeSoon, { passive: true });
  addEventListener('resize', placeSoon);
  // Typing in a field changes the page too, but adds or removes no items.
  new MutationObserver((records) => {
    const typing = document.activeElement?.isContentEditable ? document.activeElement : null;
    if (!typing || records.some((r) => !typing.contains(r.target))) lookAgain();
  }).observe(document.body, { childList: true, subtree: true });
  bar.onmousedown = (e) => e.preventDefault();
  if (!(framed && outside()?.take(bar))) dock().append(bar);
  if (!framed) {
    dock().append(sizeBar);
    let wanted = false;
    try {
      wanted = localStorage.getItem('contentment-sizes') === '1';
    } catch {
      // storage refused
    }
    if (wanted) await showSizes(true);
  }
  if (framed) {
    // The bar outside asks for the edit under way to be finished before it closes this preview.
    addEventListener('message', async (e) => {
      if (e.source !== window.parent || e.origin !== location.origin || e.data?.contentment !== 'finish') return;
      if (current?.isContentEditable) await finish(current);
      await items.finishAll();
      await queue.catch(() => {});
      e.source.postMessage({ contentment: 'finished', pending: pendingEdits(), editing }, location.origin);
    });
    if (window.name.endsWith(':edit')) await setEditing(true);
    // The size follows the frame's width (Tablet and Phone outside change it).
    const sayWhich = () => {
      const size = windowSize();
      if (editing)
        say(size === 'desktop' ? 'Editing what every size shows' : `Editing the ${size} version: what you change shows on ${size}s only`);
      syncField();
    };
    sayWhich();
    for (const q of Object.values(sizeQueries)) q.addEventListener('change', sayWhich);
  }
  // Typing a crash or a closed tab left behind is offered back (once, in the page itself rather than a preview frame).
  if (!framed) guard(offerKept)();
  // The dashboard's Pages screen links here with #cms-edit to start editing straight away.
  if (location.hash === '#cms-edit') {
    window.history.replaceState(window.history.state, '', location.pathname + location.search);
    guard(() => setEditing(true))();
  }
}
