/*
 * Reading a WordPress site for import: a WXR export file (Tools → Export) or a live site's public REST API, both
 * turned into one plain shape, and WordPress post HTML turned into HTML Contentment keeps (then cleaned as usual).
 * Nothing here writes; src/core/wordpress.js does the importing.
 *
 * The shape: { site, authors: [{ login, email, name }], categories: [{ slug, name, description }], tags: [...],
 * attachments: [{ id, url, title, alt }], posts: [{ type: 'post' | 'page', id, title, slug, status, date, link,
 * content, excerpt, author, categories: [slug], tags: [slug], thumbnail }] }.
 */
import { parseDocument } from 'htmlparser2';
import { findAll, textContent } from 'domutils';

const child = (n, name) => n.children?.find((c) => c.name === name);
const text = (n, name) => {
  const c = child(n, name);
  return c ? textContent(c).trim() : '';
};
const time = (gmt, local) => {
  const t = Date.parse(gmt && !gmt.startsWith('0000') ? `${gmt.replace(' ', 'T')}Z` : local ? local.replace(' ', 'T') : '');
  return Number.isFinite(t) ? t : null;
};
/** Text from a piece of HTML (entities decoded, tags dropped). */
export const plainText = (html) =>
  textContent(parseDocument(String(html ?? '')))
    .replace(/\s+/g, ' ')
    .trim();

/** A WXR export file's contents. Throws when it is not one. */
export function parseWxr(xml) {
  const doc = parseDocument(String(xml), { xmlMode: true });
  const channel = findAll((n) => n.name === 'channel', doc.children)[0];
  if (!channel || !/wordpress\.org\/export\//.test(String(xml).slice(0, 5000)))
    throw new Error('That is not a WordPress export file (WXR): export one from Tools → Export in WordPress');
  const all = (name) => channel.children.filter((n) => n.name === name);
  const out = {
    site: text(channel, 'wp:base_site_url') || text(channel, 'link'),
    authors: all('wp:author').map((a) => ({
      login: text(a, 'wp:author_login'),
      email: text(a, 'wp:author_email').toLowerCase(),
      name: plainText(text(a, 'wp:author_display_name')) || text(a, 'wp:author_login'),
    })),
    categories: all('wp:category').map((c) => ({
      slug: text(c, 'wp:category_nicename'),
      // WordPress keeps names with their HTML entities ("News &amp; notes").
      name: plainText(text(c, 'wp:cat_name')),
      description: plainText(text(c, 'wp:category_description')),
    })),
    tags: all('wp:tag').map((t) => ({
      slug: text(t, 'wp:tag_slug'),
      name: plainText(text(t, 'wp:tag_name')),
      description: plainText(text(t, 'wp:tag_description')),
    })),
    attachments: [],
    posts: [],
  };
  for (const item of all('item')) {
    const type = text(item, 'wp:post_type');
    const meta = Object.fromEntries(
      item.children.filter((n) => n.name === 'wp:postmeta').map((m) => [text(m, 'wp:meta_key'), text(m, 'wp:meta_value')]),
    );
    if (type === 'attachment') {
      out.attachments.push({
        id: text(item, 'wp:post_id'),
        url: text(item, 'wp:attachment_url'),
        title: plainText(text(item, 'title')),
        alt: meta._wp_attachment_image_alt ?? '',
      });
      continue;
    }
    if (type !== 'post' && type !== 'page') continue;
    const terms = (domain) =>
      item.children.filter((n) => n.name === 'category' && n.attribs?.domain === domain).map((n) => n.attribs.nicename);
    out.posts.push({
      type,
      id: text(item, 'wp:post_id'),
      title: plainText(text(item, 'title')),
      slug: text(item, 'wp:post_name'),
      status: text(item, 'wp:status'),
      date: time(text(item, 'wp:post_date_gmt'), text(item, 'wp:post_date')),
      link: text(item, 'link'),
      content: text(item, 'content:encoded'),
      excerpt: plainText(text(item, 'excerpt:encoded')),
      author: text(item, 'dc:creator'),
      categories: terms('category'),
      tags: terms('post_tag'),
      thumbnail: meta._thumbnail_id || null,
    });
  }
  return out;
}

/**
 * A live site's published content through its REST API (/wp-json/wp/v2). getJson(url) fetches one address and
 * returns its JSON; it must refuse private addresses (fetchPublic does). Only what the public may read comes back.
 */
export async function readRestApi(siteUrl, getJson) {
  const root = new URL(siteUrl);
  if (root.protocol !== 'https:' && root.protocol !== 'http:') throw new Error('The WordPress address must start with https://');
  const api = new URL('wp-json/wp/v2/', root.href.endsWith('/') ? root.href : `${root.href}/`);
  const every = async (kind, optional = false) => {
    const out = [];
    for (let page = 1; page <= 100; page++) {
      const got = await getJson(new URL(`${kind}?per_page=100&page=${page}`, api).href).catch((e) => {
        // Past the last page WordPress answers 400; the list of people may be closed to the public.
        if (page > 1 || optional) return null;
        throw e;
      });
      if (!Array.isArray(got) || !got.length) break;
      out.push(...got);
      if (got.length < 100) break;
    }
    return out;
  };
  const [categories, tags, users, media, posts, pages] = [
    await every('categories'),
    await every('tags'),
    await every('users', true),
    await every('media'),
    await every('posts'),
    await every('pages'),
  ];
  const slugOf = (list) => new Map(list.map((t) => [t.id, t.slug]));
  const cats = slugOf(categories);
  const tagSlugs = slugOf(tags);
  const people = new Map(users.map((u) => [u.id, u.slug]));
  return {
    site: root.origin,
    authors: users.map((u) => ({ login: u.slug, email: '', name: plainText(u.name) || u.slug })),
    categories: categories.map((c) => ({ slug: c.slug, name: plainText(c.name), description: plainText(c.description) })),
    tags: tags.map((t) => ({ slug: t.slug, name: plainText(t.name), description: plainText(t.description) })),
    attachments: media.map((m) => ({ id: String(m.id), url: m.source_url, title: plainText(m.title?.rendered), alt: m.alt_text ?? '' })),
    posts: [...posts.map((p) => ({ ...p, type: 'post' })), ...pages.map((p) => ({ ...p, type: 'page' }))].map((p) => ({
      type: p.type,
      id: String(p.id),
      title: plainText(p.title?.rendered),
      slug: p.slug,
      status: p.status ?? 'publish',
      date: time(p.date_gmt, p.date),
      link: p.link,
      content: p.content?.rendered ?? '',
      excerpt: plainText(p.excerpt?.rendered),
      author: people.get(p.author) ?? '',
      categories: (p.categories ?? []).map((id) => cats.get(id)).filter(Boolean),
      tags: (p.tags ?? []).map((id) => tagSlugs.get(id)).filter(Boolean),
      thumbnail: p.featured_media ? String(p.featured_media) : null,
    })),
  };
}

// Shortcodes whose content is worth keeping, and those dropped with their content.
const KEEP = ['caption', 'wp_caption', 'embed'];
const DROP = ['gallery', 'audio', 'video', 'playlist', 'contact-form-7', 'contact-form'];
const BLOCKS = /<(p|div|h[1-6]|ul|ol|li|blockquote|pre|table|figure|hr|section)\b/i;

/** Old WordPress picture addresses lose their size ("bread-300x200.jpg" is "bread.jpg") and query. */
export const baseUploadUrl = (u) => {
  try {
    const url = new URL(u);
    return `${url.host}${url.pathname.replace(/-\d+x\d+(\.\w+)$/, '$1')}`.toLowerCase();
  } catch {
    return null;
  }
};

/**
 * Post HTML as Contentment keeps it: block comments and shortcodes gone, classic paragraphs made <p>, pictures and
 * links to the old site pointed at their new addresses. `media` maps baseUploadUrl(old) to the new URL; `links` maps
 * old addresses (host and path) to new paths. The result is still cleaned like any rich text when saved.
 */
export function convertHtml(html, { media = new Map(), links = new Map() } = {}) {
  let out = String(html ?? '').replace(/<!--[\s\S]*?-->/g, '');
  for (const name of KEEP) out = out.replace(new RegExp(`\\[${name}\\b[^\\]]*\\]([\\s\\S]*?)\\[\\/${name}\\]`, 'g'), '$1');
  for (const name of DROP) {
    out = out.replace(new RegExp(`\\[${name}\\b[^\\]]*\\][\\s\\S]*?\\[\\/${name}\\]`, 'g'), '');
    out = out.replace(new RegExp(`\\[${name}\\b[^\\]]*\\/?\\]`, 'g'), '');
  }
  out = out.trim();
  // Classic posts keep paragraphs as blank lines (WordPress adds the <p> when showing them).
  if (out && !BLOCKS.test(out))
    out = out
      .split(/\n\s*\n/)
      .map((p) => `<p>${p.trim().replace(/\n/g, '<br>')}</p>`)
      .join('\n');
  // Responsive copies point at the old site.
  out = out.replace(/\s(srcset|sizes)="[^"]*"/gi, '');
  return out.replace(/\s(src|href)="([^"]+)"/gi, (whole, attr, raw) => {
    const url = raw.replace(/&amp;/g, '&');
    const moved = media.get(baseUploadUrl(url));
    if (moved) return ` ${attr}="${moved}"`;
    try {
      const u = new URL(url);
      const to = links.get(`${u.host}${u.pathname.replace(/\/+$/, '') || '/'}`.toLowerCase());
      if (to) return ` ${attr}="${to}${u.hash}"`;
    } catch {
      /* a relative address: left as it is */
    }
    return whole;
  });
}

/** A permalink's path, without the trailing slash WordPress adds ("/2023/05/rye/" is "/2023/05/rye"). */
export const pathOf = (link) => {
  try {
    const p = new URL(link).pathname.replace(/\/+$/, '');
    return p || '/';
  } catch {
    return null;
  }
};
