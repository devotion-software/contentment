/*
 * Starting points for new pages on the Pages screen: built-in layouts (or the site's own, from pages.starters in code)
 * and templates publishers save from a page they made. A starter is only a set of section blocks: choosing one fills
 * a new page's sections, which are then edited and saved like any page. Everything is cleaned like page content.
 */
import { randomBytes } from 'node:crypto';
import * as s from '../security.js';
import { HttpError, RANK, exists, json, readJson, forTokens } from './shared.js';

const MAX_SAVED = 100;
const ID = /^[0-9a-f]{16}$/;
const p = (text) => `<p>${text}</p>`;

/** The built-in layouts: plain words the person replaces. */
export const BUILT_IN = [
  {
    id: 'text',
    name: 'Text page',
    description: 'An introduction and a few sections of text.',
    body: [
      { type: 'text', html: p('Start with a sentence or two that say what this page is about.') },
      { type: 'text', html: `<h2>A first heading</h2>${p('Write what people need to know here.')}` },
      { type: 'text', html: `<h2>A second heading</h2>${p('Add as many sections as you need.')}` },
    ],
  },
  {
    id: 'about',
    name: 'About',
    description: 'Who you are, a picture, and what you do in three columns.',
    body: [
      { type: 'text', html: p('Say who you are and why you do what you do.') },
      { type: 'image', src: '', alt: '', caption: '' },
      {
        type: 'columns',
        columns: [
          `<h3>What we do</h3>${p('A short paragraph.')}`,
          `<h3>Who we help</h3>${p('A short paragraph.')}`,
          `<h3>Where we are</h3>${p('A short paragraph.')}`,
        ],
      },
      { type: 'quote', text: 'Something a customer, volunteer or friend said about you.', cite: 'Their name' },
    ],
  },
  {
    id: 'landing',
    name: 'Landing page',
    description: 'A strong opening, three reasons and a button to act.',
    body: [
      { type: 'text', html: `<h2>Say what you offer in a few words</h2>${p('One or two sentences on why it matters.')}` },
      { type: 'button', text: 'Get in touch', href: '/contact' },
      { type: 'divider' },
      {
        type: 'columns',
        columns: [
          `<h3>First reason</h3>${p('Why people choose you.')}`,
          `<h3>Second reason</h3>${p('Why people choose you.')}`,
          `<h3>Third reason</h3>${p('Why people choose you.')}`,
        ],
      },
      { type: 'quote', text: 'What someone said about you.', cite: 'Their name' },
      { type: 'button', text: 'Get in touch', href: '/contact' },
    ],
  },
  {
    id: 'faq',
    name: 'Questions and answers',
    description: 'An introduction and a list of questions that open to show their answers.',
    body: [
      { type: 'text', html: p('The questions people ask us most.') },
      {
        type: 'accordion',
        faq: true,
        items: [
          { question: 'A question people ask', answer: p('The answer.') },
          { question: 'Another question', answer: p('The answer.') },
          { question: 'One more question', answer: p('The answer.') },
        ],
      },
    ],
  },
];

/** Checks pages.starters from code: false (none) or [{ name, description, body }] in place of the built-in ones. */
export function defineStarters(option, richOpts) {
  if (option === undefined) return BUILT_IN;
  if (option === false) return [];
  if (!Array.isArray(option) || option.length > 50)
    throw new TypeError('pages.starters must be false or a list of up to 50 { name, description, body }');
  return option.map((st, i) => {
    const say = (m) => {
      throw new TypeError(`pages.starters[${i}]: ${m}`);
    };
    if (!st || typeof st !== 'object') say('must be { name, description, body }');
    if (typeof st.name !== 'string' || !st.name.trim() || st.name.length > 80) say('needs a name of at most 80 characters');
    if (st.description !== undefined && (typeof st.description !== 'string' || st.description.length > 300))
      say('description must be text of at most 300 characters');
    let body;
    try {
      body = s.cleanValue('sections', st.body, richOpts);
    } catch (e) {
      say(`body: ${e.message}`);
    }
    if (!body.length) say('body needs at least one block');
    return { id: `code-${i}`, name: st.name.trim(), description: st.description ?? '', body };
  });
}

export function setupStarters(ctx) {
  const { route, records, pagesOption, richOpts } = ctx;
  if (!pagesOption) return {};
  const fromCode = defineStarters(pagesOption === true ? undefined : pagesOption.starters, richOpts);
  const keyOf = (id) => `starters/${id}.json`;
  const publisher = (user) => {
    if (RANK[user.role] < RANK.publisher) throw new HttpError(403, 'Only publishers and admins save page templates');
  };

  route('GET', '/page-starters', forTokens('editor'), async () => {
    const saved = (await records.list('starters/')).filter(exists).sort((a, b) => a.name.localeCompare(b.name));
    return json({
      starters: fromCode.map((st) => ({ ...st, kind: 'layout' })),
      saved: saved.map((r) => ({ id: r.id, name: r.name, description: r.description, body: r.body, by: r.by, at: r.at, kind: 'saved' })),
    });
  });

  route('POST', '/page-starters', forTokens('publisher'), async ({ req, user }) => {
    publisher(user);
    const b = await readJson(req);
    const name = typeof b?.name === 'string' ? b.name.trim() : '';
    if (!name || name.length > 80) throw new HttpError(400, 'Give the template a name of at most 80 characters');
    const description = b.description ?? '';
    if (typeof description !== 'string' || description.length > 300)
      throw new HttpError(400, 'The description must be at most 300 characters');
    const body = s.cleanValue('sections', b.body, richOpts);
    if (!body.length) throw new HttpError(400, 'A template needs at least one block');
    if ((await records.list('starters/')).filter(exists).length >= MAX_SAVED)
      throw new HttpError(400, `At most ${MAX_SAVED} saved templates`);
    const id = randomBytes(8).toString('hex');
    const row = { id, name, description: description.trim(), body, by: user.email ?? null, at: Date.now() };
    await records.create(keyOf(id), row);
    return json(row, 201);
  });

  route('DELETE', '/page-starters/([0-9a-f]{16})', forTokens('publisher'), async ({ user, params: [id] }) => {
    publisher(user);
    if (!exists(await records.read(keyOf(id)))) throw new HttpError(404, 'There is no such template');
    await records.remove(keyOf(id));
    return json({ ok: true });
  });

  return {};
}

/** A saved template from an export, checked like one saved from the dashboard. */
export function cleanStarterRecord(row, richOpts) {
  if (!row || !ID.test(row.id ?? '') || typeof row.name !== 'string' || !row.name.trim() || row.name.length > 80)
    throw new Error('bad template');
  if (typeof (row.description ?? '') !== 'string' || (row.description ?? '').length > 300) throw new Error('bad template description');
  return {
    id: row.id,
    name: row.name.trim(),
    description: row.description ?? '',
    body: s.cleanValue('sections', row.body, richOpts),
    by: typeof row.by === 'string' ? row.by.slice(0, 254) : null,
    at: Number.isFinite(row.at) ? row.at : Date.now(),
  };
}
