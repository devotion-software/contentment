/*
 * RSS 2.0 and Atom feeds of a collection's published items. Every value is escaped; summaries are plain text, so
 * nothing in a feed reader can run.
 */
import { escapeHtml } from './seo.js';

const PATH = /^\/[a-z0-9][a-z0-9._/-]{0,199}\.xml$/;

/** The feed option of a collection, checked: { path, atom, title, description, limit } or null. */
export function defineFeed(name, option) {
  if (option === undefined || option === false || option === null) return null;
  const o = option === true ? {} : option;
  if (typeof o !== 'object' || Array.isArray(o)) throw new TypeError(`Collection "${name}": feed must be true or an object`);
  const path = o.path ?? `/feed/${name}.xml`;
  if (typeof path !== 'string' || !PATH.test(path) || path.includes('//') || path.includes('..'))
    throw new TypeError(`Collection "${name}": feed.path must be a path ending in .xml, such as /blog/feed.xml`);
  const limit = o.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError(`Collection "${name}": feed.limit must be 1 to 100`);
  for (const k of ['title', 'description'])
    if (o[k] !== undefined && (typeof o[k] !== 'string' || o[k].length > 300))
      throw new TypeError(`Collection "${name}": feed.${k} must be text of up to 300 characters`);
  return { path, atom: path.replace(/\.xml$/, '.atom'), title: o.title, description: o.description, limit };
}

const e = escapeHtml;
const date = (t) => (Number.isFinite(t) ? new Date(t) : null);

/**
 * feed: { title, description, link (the site), self (the feed's own address), lang, updated }
 * entries: [{ title, link, summary, author, published, updated }]
 */
export function rssXml(feed, entries) {
  const items = entries.map((x) =>
    [
      '<item>',
      `<title>${e(x.title)}</title>`,
      `<link>${e(x.link)}</link>`,
      `<guid isPermaLink="true">${e(x.link)}</guid>`,
      date(x.published) ? `<pubDate>${date(x.published).toUTCString()}</pubDate>` : '',
      x.summary ? `<description>${e(x.summary)}</description>` : '',
      x.author ? `<dc:creator>${e(x.author)}</dc:creator>` : '',
      '</item>',
    ].join(''),
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    '<channel>',
    `<title>${e(feed.title)}</title>`,
    `<link>${e(feed.link)}</link>`,
    `<description>${e(feed.description || feed.title)}</description>`,
    `<atom:link href="${e(feed.self)}" rel="self" type="application/rss+xml"/>`,
    feed.lang ? `<language>${e(feed.lang)}</language>` : '',
    date(feed.updated) ? `<lastBuildDate>${date(feed.updated).toUTCString()}</lastBuildDate>` : '',
    ...items,
    '</channel>',
    '</rss>',
    '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function atomXml(feed, entries) {
  const iso = (t) => (date(t) ?? new Date(0)).toISOString();
  const items = entries.map((x) =>
    [
      '<entry>',
      `<title>${e(x.title)}</title>`,
      `<link href="${e(x.link)}"/>`,
      `<id>${e(x.link)}</id>`,
      `<published>${iso(x.published)}</published>`,
      `<updated>${iso(x.updated ?? x.published)}</updated>`,
      x.summary ? `<summary>${e(x.summary)}</summary>` : '',
      x.author ? `<author><name>${e(x.author)}</name></author>` : '',
      '</entry>',
    ].join(''),
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<feed xmlns="http://www.w3.org/2005/Atom"${feed.lang ? ` xml:lang="${e(feed.lang)}"` : ''}>`,
    `<title>${e(feed.title)}</title>`,
    feed.description ? `<subtitle>${e(feed.description)}</subtitle>` : '',
    `<link href="${e(feed.link)}"/>`,
    `<link rel="self" type="application/atom+xml" href="${e(feed.atomSelf)}"/>`,
    `<id>${e(feed.atomSelf)}</id>`,
    `<updated>${iso(feed.updated)}</updated>`,
    ...items,
    '</feed>',
    '',
  ]
    .filter(Boolean)
    .join('\n');
}
