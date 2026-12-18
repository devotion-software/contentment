// Click-to-edit for collection items: the fields (data-field) of the items a page shows, in lists, cards or item
// pages, are edited where they are, as the person's own draft of each item, and published or sent for review with
// the rest of the page. Related items (author.name) and repeatable blocks stay in the dashboard.
import { fill } from './collections.js';
import { here, sectionNodes, sectionsStyle } from './content.js';
import { api } from '../shared/api.js';
import { afterPause, stashSoon, stashed, unstash } from '../shared/autosave.js';
import { editLink, editSections, pickImage } from '../shared/pickers.js';
import { button, el, field, modal } from '../shared/ui.js';

/** Field types edited on the page. */
const EDITABLE = new Set(['text', 'rich', 'number', 'date', 'select', 'boolean', 'image', 'link', 'sections']);
/** An item on the page: lists mark each copy with data-cms-of, item pages with data-cms-item; both carry data-cms-id. */
export const ITEM_NODE = '[data-cms-id][data-cms-of], [data-cms-id][data-cms-item]';
const ID = /^[\w-]{1,64}$/;
const empty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

/**
 * say(text, error): the bar's message. changed(): something to show in the bar changed. embeds: rich text may embed videos.
 * Returns what the editor needs: the editable field elements, starting and finishing edits, and each item's change.
 */
export async function itemEditing({ say, changed, embeds, collectionsReady = api('/collections').catch(() => []) }) {
  // The collections this person may work in, with their fields (others are not edited here).
  const collections = new Map((await collectionsReady).map((c) => [c.name, c]));
  const docs = new Map(); // "name/id" -> { name, id, coll, base, path, item, baseValue, ready }
  const fieldOf = new WeakMap(); // field element -> { doc, def }
  const before = new WeakMap(); // field element -> what it held when its edit began
  const unsaved = new Set(); // field elements whose text did not save: kept as typed
  let queue = Promise.resolve(); // saves run one at a time, so revisions stay in step
  let saving = 0;
  let failed = false;

  const valueOf = (doc) => doc.item?.value ?? {};
  /** What a field shows: in another language, the default language's value until the translation has its own. */
  const shownValue = (doc, name) => {
    const own = valueOf(doc)[name];
    return empty(own) && doc.path !== doc.base ? doc.baseValue[name] : own;
  };

  /** Loads items (and, on a page in another language, their translations) a collection at a time, up to 100 a request. */
  async function loadMany(list) {
    const groups = new Map();
    for (const doc of list) groups.set(doc.name, [...(groups.get(doc.name) ?? []), doc]);
    const parts = [];
    for (const [name, group] of groups) for (let i = 0; i < group.length; i += 100) parts.push([name, group.slice(i, i + 100)]);
    await Promise.all(
      parts.map(async ([name, group]) => {
        const query = `ids=${group.map((d) => encodeURIComponent(d.id)).join(',')}${here.lang ? `&lang=${encodeURIComponent(here.lang)}` : ''}`;
        let found = {};
        try {
          found = (await api(`/collections/${encodeURIComponent(name)}/items-by-id?${query}`)).items ?? {};
        } catch {
          // not theirs to edit (limited access): the page stays as it is
        }
        for (const doc of group) {
          const got = found[doc.id];
          if (!got) {
            doc.item = null; // not theirs to edit (limited access, or gone)
            continue;
          }
          if (doc.path !== doc.base) {
            doc.item = got.translation ?? null;
            doc.baseValue = got.item.value ?? got.item.shared?.[0]?.value ?? {};
          } else {
            // Never published and no draft of their own (only someone else's, shared with them): edited in the dashboard.
            doc.item = got.item.value === null ? null : got.item;
          }
        }
      }),
    );
  }
  // Items found in one look over the page are loaded together.
  let waiting = null;
  function load(doc) {
    if (!waiting) {
      const list = [];
      waiting = {
        list,
        done: Promise.resolve().then(() => {
          waiting = null;
          return loadMany(list);
        }),
      };
    }
    waiting.list.push(doc);
    return waiting.done;
  }
  function docFor(node) {
    const name = node.dataset.cmsOf || node.dataset.cmsItem;
    const id = node.dataset.cmsId;
    const coll = collections.get(name);
    if (!coll || !ID.test(id)) return null;
    const key = `${name}/${id}`;
    if (!docs.has(key)) {
      const base = `/collections/${encodeURIComponent(name)}/items/${encodeURIComponent(id)}`;
      // On a page in another language, edits go to that language's translation of the item.
      const doc = { key, name, id, coll, base, path: here.lang ? `${base}/translations/${here.lang}` : base, item: null, baseValue: {} };
      doc.ready = load(doc);
      docs.set(key, doc);
    }
    return docs.get(key);
  }
  /** The item's own fields under an item element: not a related item's (author.name), a block's, or a nested item's. */
  function fieldsUnder(node, doc) {
    const out = [];
    for (const n of node.querySelectorAll('[data-field]')) {
      if (n.closest(ITEM_NODE) !== node || n.parentElement.closest('[data-field]')?.closest(ITEM_NODE) === node) continue;
      if (n.closest('template')) continue;
      const def = doc.coll.fields.find((f) => f.name === n.dataset.field);
      // In another language only translated fields belong to the translation; the rest are edited in the default one.
      if (!def || !EDITABLE.has(def.type) || (doc.path !== doc.base && def.translate === false)) continue;
      out.push([n, def]);
    }
    return out;
  }
  const fieldNodes = () => [...document.querySelectorAll('[data-contentment-field]')].filter((n) => fieldOf.has(n));

  /** Draws a field's value the way the page itself does (only rich text and sections as HTML, cleaned by the server). */
  function paintField(n, def, value) {
    if (unsaved.has(n)) return; // keep what they typed
    if (def.type === 'sections') {
      if (!Array.isArray(value)) return;
      sectionsStyle();
      n.replaceChildren(...sectionNodes(value));
      return;
    }
    fill(n, { [def.name]: value }, new Set(def.type === 'rich' ? [def.name] : []));
  }
  /** Shows the person's own draft of an item wherever it appears (the page already shows what is live). */
  function show(doc) {
    if (!doc.item?.mine && doc.path === doc.base) return;
    for (const n of fieldNodes()) {
      const f = fieldOf.get(n);
      if (f.doc === doc && !n.isContentEditable) paintField(n, f.def, shownValue(doc, f.def.name));
    }
  }

  /** Finds the items on the page and marks the fields that can be edited. Runs again as the page changes. */
  async function scan() {
    const found = [];
    for (const node of document.querySelectorAll(ITEM_NODE)) {
      const doc = docFor(node);
      if (doc) found.push([node, doc]);
    }
    await Promise.all(found.map(([, doc]) => doc.ready));
    const fresh = new Set();
    for (const [node, doc] of found) {
      if (!doc.item) continue;
      for (const [n, def] of fieldsUnder(node, doc)) {
        if (fieldOf.has(n)) continue;
        fieldOf.set(n, { doc, def });
        n.setAttribute('data-contentment-field', def.type);
        fresh.add(doc);
      }
    }
    for (const doc of fresh) show(doc);
    if (fresh.size) changed();
  }

  function save(doc, name, value) {
    saving++;
    const done = queue
      .then(async () => {
        if (JSON.stringify(valueOf(doc)[name]) === JSON.stringify(value)) return true;
        say('Saving…');
        try {
          doc.item = await api(doc.path, { method: 'PUT', body: { value: { ...valueOf(doc), [name]: value }, rev: doc.item.rev } });
          show(doc);
          say('Draft saved');
          return true;
        } catch (e) {
          failed = true;
          say(
            e.status === 409
              ? 'Someone else changed this item meanwhile. Your text is kept on the page: copy it, then reload.'
              : `${e.message}. Your text is kept on the page: click it to try again.`,
            true,
          );
          return false;
        }
      })
      .finally(() => {
        saving--;
        changed();
      });
    queue = done.then(() => {});
    return done;
  }

  /** Asks for a number, date, choice or yes/no in a small dialog. Resolves to { value } or null. */
  const ask = (def, current) =>
    modal(def.label, (done) => {
      let input;
      if (def.type === 'select') {
        input = el('select');
        input.append(
          el('option', { value: '', textContent: '(none)' }),
          ...def.options.map((o) => el('option', { value: o, textContent: o })),
        );
        input.value = current ?? '';
      } else if (def.type === 'boolean') input = el('input', { type: 'checkbox', checked: !!current });
      else input = el('input', { type: def.type === 'number' ? 'number' : 'date', step: 'any', value: current ?? '' });
      const read = () =>
        def.type === 'boolean'
          ? input.checked
          : def.type === 'number'
            ? input.value === ''
              ? null
              : Number(input.value)
            : input.value || null;
      return [
        field(def.label, input),
        el(
          'div',
          { className: 'row' },
          button('Cancel', () => done(null)),
          button('Save draft', () => done({ value: read() }), 'primary'),
        ),
      ];
    });

  /** Starts editing a field: text in place, everything else in a dialog. */
  async function activate(n) {
    const { doc, def } = fieldOf.get(n);
    const current = shownValue(doc, def.name);
    if (def.type === 'text' || def.type === 'rich') {
      if (n.isContentEditable) return;
      before.set(n, def.type === 'rich' ? n.innerHTML : n.textContent);
      n.setAttribute('contenteditable', def.type === 'rich' ? 'true' : 'plaintext-only');
      n.focus();
      changed();
      return;
    }
    let value;
    if (def.type === 'image') value = await pickImage(current, { focus: true });
    else if (def.type === 'link') value = await editLink(current);
    else if (def.type === 'sections') value = await editSections(current ?? [], { embeds });
    else value = (await ask(def, current))?.value;
    if (value === undefined || (value === null && ['image', 'link', 'sections'].includes(def.type))) return;
    if (def.required && empty(value)) return say(`${def.label} is required`, true);
    await save(doc, def.name, value);
  }
  const typedValue = (n, def) => (def.type === 'rich' ? n.innerHTML : n.textContent.replace(/\s+/g, ' ').trim());
  // Typing is kept in the browser as it happens, and saved as a draft once it pauses (see shared/autosave.js).
  const stashName = (doc, name) => `field:${doc.path}:${name}`;
  const pauseSave = afterPause(async (n) => {
    const f = fieldOf.get(n);
    if (!f || !n.isContentEditable) return;
    const value = typedValue(n, f.def);
    if (f.def.required && !value.replace(/<[^>]*>/g, '').trim()) return;
    if (await save(f.doc, f.def.name, value)) unstash(stashName(f.doc, f.def.name));
  }, 3000);
  /** Something was typed into a field being edited. */
  function typed(n) {
    const f = fieldOf.get(n);
    if (!f || !n.isContentEditable) return;
    stashSoon(stashName(f.doc, f.def.name), () => typedValue(n, f.def));
    pauseSave(n);
  }
  /** Typing kept from an earlier visit that was never saved: [{ label, at, restore, discard }]. */
  function kept() {
    const out = [];
    const seen = new Set();
    for (const n of fieldNodes()) {
      const { doc, def } = fieldOf.get(n);
      const name = stashName(doc, def.name);
      if (seen.has(name) || !doc.item) continue;
      seen.add(name);
      const got = stashed(name);
      if (!got) continue;
      if (JSON.stringify(got.value) === JSON.stringify(valueOf(doc)[def.name])) {
        unstash(name); // it was saved after all
        continue;
      }
      out.push({
        label: `${def.label} of ${String(valueOf(doc)[doc.coll.titleField] || doc.item.slug || 'an item')}`,
        at: got.at,
        restore: async () => (await save(doc, def.name, got.value)) && unstash(name),
        discard: () => unstash(name),
      });
    }
    return out;
  }
  /** Ends a text edit and saves it. */
  async function finish(n) {
    if (!n.isContentEditable) return;
    const { doc, def } = fieldOf.get(n);
    n.removeAttribute('contenteditable');
    pauseSave.cancel();
    const value = typedValue(n, def);
    const was = before.get(n);
    if (!unsaved.has(n) && (def.type === 'rich' ? value === was : value === was?.replace(/\s+/g, ' ').trim())) {
      unstash(stashName(doc, def.name));
      return changed();
    }
    if (def.required && !value.replace(/<[^>]*>/g, '').trim()) {
      if (def.type === 'rich') n.innerHTML = was ?? '';
      else n.textContent = was ?? '';
      return say(`${def.label} is required`, true);
    }
    unsaved.delete(n);
    if (await save(doc, def.name, value)) {
      n.removeAttribute('data-contentment-unsaved');
      unstash(stashName(doc, def.name));
    } else {
      unsaved.add(n);
      n.setAttribute('data-contentment-unsaved', '');
    }
  }
  /** Escape: back to what it held before. */
  function revert(n) {
    if (!before.has(n)) return;
    pauseSave.cancel();
    unstash(stashName(fieldOf.get(n).doc, fieldOf.get(n).def.name));
    if (fieldOf.get(n).def.type === 'rich') n.innerHTML = before.get(n);
    else n.textContent = before.get(n);
  }

  /** Each item with a draft of the person's own, as one line in the publish and review lists. */
  const ownChanges = () =>
    [...docs.values()]
      .filter((d) => d.item?.mine)
      .map((doc) => ({
        item: true,
        doc,
        key: doc.key,
        value: doc.item.value ?? {},
        live: doc.item.live ?? null,
        status: doc.item.status,
        rev: doc.item.rev,
        scheduled: doc.item.scheduled,
      }));
  /** The items on the page as the API describes them (for the page status). */
  const described = () => [...docs.values()].map((d) => d.item).filter(Boolean);
  /** A change's title: the item's title field, as it is in the change or else live. */
  const titleOf = (e) => {
    const t = e.doc.coll.titleField;
    return String(e.value?.[t] || e.live?.[t] || e.doc.item?.slug || 'item');
  };

  async function act(e, what, body, busy) {
    return api(`${e.doc.path}/${what}`, { method: 'POST', body, busy });
  }
  /**
   * Loads items again: those of the changes given (after publishing them or sending them for review), or every item
   * on the page (after the page's changes were all undone or restored).
   */
  async function reload(touched = null) {
    const list = touched ? [...new Set(touched.filter((e) => e.item).map((e) => e.doc))] : [...docs.values()];
    if (list.length) await loadMany(list);
    list.forEach(show);
    changed();
  }
  /** Waits for every save; throws if one failed. */
  async function settle() {
    for (const n of fieldNodes()) if (n.isContentEditable) await finish(n);
    await queue;
    if (failed) {
      failed = false;
      throw new Error('A change did not save. Reload and check before going on.');
    }
  }

  return {
    collections,
    scan,
    fieldNodes,
    field: (n) => fieldOf.get(n) ?? null,
    activate,
    finish,
    revert,
    typed,
    kept,
    ownChanges,
    described,
    titleOf,
    act,
    reload,
    settle,
    finishAll: async () => {
      for (const n of fieldNodes()) if (n.isContentEditable) await finish(n);
    },
    pending: () => saving > 0 || unsaved.size > 0 || fieldNodes().some((n) => n.isContentEditable),
    unsavedCount: () => unsaved.size,
    /** Whether an item element is edited right here (so it needs no "Edit in dashboard" button over it). */
    edits: (node) => {
      const doc = docs.get(`${node.dataset.cmsOf || node.dataset.cmsItem}/${node.dataset.cmsId}`);
      return !!doc?.item && doc.name === 'site-pages';
    },
  };
}
