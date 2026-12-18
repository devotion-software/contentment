/*
 * Synced blocks: sections saved once as the page entry block:<name> and placed on many pages with a
 * { type: 'synced', block: '<name>' } section. They are drafted, reviewed, published and versioned like any page text;
 * publishing one changes every page that shows it. Pages show a placeholder that renderPage (here) and the page script
 * fill with the published block.
 */
import { parseDocument } from 'htmlparser2';
import { findAll, appendChild } from 'domutils';
import render from 'dom-serializer';
import { sectionsHtml } from '../sections.js';
import { fillInner } from '../render.js';
import { resolveLanguage } from '../seo.js';
import { SYNCED_NAME } from '../security.js';
import { exists, json, forTokens, liveOf } from './shared.js';
import { describeFor, draftsOf, visibleTo } from './drafts.js';
import { allowsPage } from '../access.js';

export const blockKey = (name) => `block:${name}`;
const PREFIX = 'block:';

/** The names of the synced blocks a list of sections places. */
const placed = (blocks, out = new Set()) => {
  if (Array.isArray(blocks)) for (const b of blocks) if (b?.type === 'synced' && SYNCED_NAME.test(b.block ?? '')) out.add(b.block);
  return out;
};

export function setupSynced(ctx) {
  const { route, records, collections, languages } = ctx;

  // The keys of every synced block (each language and size too), so that a page reads only those entries rather than
  // all of them. Known again after a write here or one another server announces, and at least every FRESH_MS.
  const FRESH_MS = 2000;
  let blockKeys = null;
  const forgetKeys = () => (blockKeys = null);
  records.watch(/^entries\//, forgetKeys);
  records.onForget(/^entries\//, forgetKeys);
  async function syncedKeys() {
    const now = Date.now();
    if (!blockKeys || now - blockKeys.at >= Math.max(ctx.publicAge, FRESH_MS)) {
      const known = (async () => (await records.list('entries/', ctx.publicAge)).map((r) => r?.key).filter((k) => k?.startsWith(PREFIX)))();
      blockKeys = { at: now, keys: known };
      known.catch(() => {
        if (blockKeys?.keys === known) blockKeys = null;
      });
    }
    return blockKeys.keys;
  }

  /** The published synced blocks, by name, in a language (frameworks pass this to sectionsHtml). */
  async function syncedBlocks({ lang, draft = false } = {}) {
    const keys = await syncedKeys();
    const all = keys.length ? await ctx.getContent(keys, { draft }) : {};
    const named = Object.fromEntries(Object.entries(all).filter(([k, v]) => k.startsWith(PREFIX) && v.type === 'sections'));
    const content = resolveLanguage(languages, named, lang);
    const out = {};
    for (const [k, v] of Object.entries(content)) if (k.startsWith(PREFIX) && !k.includes('@')) out[k.slice(PREFIX.length)] = v.value;
    return out;
  }

  /** Fills the empty synced-block placeholders in a rendered page. */
  async function fillSynced(html, { lang, draft = false } = {}) {
    if (!html.includes('data-cms-synced=')) return html;
    const doc = parseDocument(html, { withStartIndices: true, withEndIndices: true });
    const spots = findAll((n) => n.attribs && Object.hasOwn(n.attribs, 'data-cms-synced') && !n.children.length, doc.children);
    const names = [...new Set(spots.map((n) => n.attribs['data-cms-synced']).filter((n) => SYNCED_NAME.test(n)))];
    if (!names.length) return html;
    const keys = names.flatMap((n) => [blockKey(n), ...(lang ? [`${blockKey(n)}@${lang}`] : [])]);
    const content = resolveLanguage(languages, await ctx.getContent(keys, { draft }), lang);
    const edits = [];
    for (const node of spots) {
      const v = content[blockKey(node.attribs['data-cms-synced'])];
      if (v?.type === 'sections') edits.push({ node, inner: sectionsHtml(v.value, { inSynced: true }) });
    }
    // Spliced into the page as written; a placeholder without its own end tag means filling the parsed page.
    const spliced = fillInner(html, edits);
    if (spliced !== null) return spliced;
    for (const { node, inner } of edits) for (const c of [...parseDocument(inner).children]) appendChild(node, c);
    return render(doc, { encodeEntities: 'utf8' });
  }

  /** Where each synced block is placed: page text and collection items, live or in someone's draft. */
  async function usage() {
    const used = new Map();
    const note = (name, where) => {
      if (!used.has(name)) used.set(name, []);
      const list = used.get(name);
      if (!list.some((w) => w.label === where.label)) list.push(where);
    };
    const values = (row) => [liveOf(row)?.value, ...Object.values(draftsOf(row)).map((d) => d.value)].filter(Boolean);
    for (const row of (await records.list('entries/')).filter(exists))
      if (row.type === 'sections' && !row.key.startsWith(PREFIX))
        for (const v of values(row)) for (const name of placed(v)) note(name, { kind: 'page', key: row.key, label: row.key });
    for (const c of collections.values()) {
      const fields = [...c.fields.values()].filter((f) => f.type === 'sections');
      if (!fields.length) continue;
      for (const row of (await records.list(`items/${c.name}/`)).filter(exists))
        for (const v of values(row))
          for (const f of fields)
            for (const name of placed(v[f.name]))
              note(name, {
                kind: 'item',
                collection: c.name,
                id: row.id,
                label: `${c.label}: ${v[c.titleField] || v.path || row.slug}`,
              });
    }
    return used;
  }

  // Every synced block this person can see, with where it is used.
  route('GET', '/synced-blocks', forTokens('editor'), async ({ user }) => {
    const used = await usage();
    const rows = (await records.list('entries/'))
      .filter((r) => exists(r) && r.key.startsWith(PREFIX) && !r.key.slice(PREFIX.length).includes('@') && r.type === 'sections')
      .filter((r) => visibleTo(r, user) && (user.role === 'admin' || allowsPage(user.scope, r.key)));
    return json(
      rows
        .map((r) => {
          const name = r.key.slice(PREFIX.length);
          return { name, ...describeFor(r, user), usedIn: used.get(name) ?? [] };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  });

  return { syncedBlocks, fillSynced };
}
