import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { isIP } from 'node:net';
import sanitizeHtml from 'sanitize-html';
import postcss from 'postcss';
import { embedFor, EMBED_PROVIDERS } from './embeds.js';

const kdf = promisify(scrypt);
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

/**
 * The visitor's address, used for sign-in limits and the activity log.
 * hops: how many proxies you run in front of the site that add to X-Forwarded-For. With 0 the header is ignored,
 * because a visitor can send any value in it. IPv6 addresses are counted per /64, the block one household or server gets.
 */
export function clientAddress(headers, socketIp, hops = 0) {
  let ip = socketIp;
  if (hops > 0) {
    const chain = (headers.get('x-forwarded-for') ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    if (socketIp) chain.push(socketIp);
    // The last `hops` addresses are your proxies; the one before them is the visitor as your outermost proxy saw it.
    ip = chain[chain.length - 1 - hops] ?? chain[0];
  }
  ip = String(ip ?? '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) === 6) return `${expand6(ip).slice(0, 4).join(':')}::/64`;
  return 'unknown';
}
function expand6(ip) {
  const [head, tail = ''] = ip.split('%')[0].toLowerCase().split('::');
  const a = head ? head.split(':') : [],
    b = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...a, ...Array(8 - a.length - b.length).fill('0'), ...b] : a;
  return groups.map((g) => g.replace(/^0+(?=.)/, ''));
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (m, s = 400) => {
  throw new HttpError(s, m);
};

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await kdf(password, salt, 32, COST);
  return `${salt.toString('base64')}:${key.toString('base64')}`;
}
export async function verifyPassword(password, stored) {
  // A damaged stored hash is a wrong password, not a server error.
  const [salt, key, extra] = String(stored ?? '')
    .split(':')
    .map((s) => Buffer.from(s, 'base64'));
  if (!salt?.length || key?.length !== 32 || extra) return false;
  return timingSafeEqual(await kdf(password, salt, 32, COST), key);
}
export const token = () => randomBytes(32).toString('base64url');
/** Compares two secrets in constant time (hashing first so differing lengths reveal nothing either). */
export function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}
export const sha256 = (s) => createHash('sha256').update(s).digest('hex');

/**
 * The passwords option: what every new password must have. Length counts characters as people see them; it never
 * goes below 8. Character rules are off by default (length does more for strength than required symbols do).
 */
const CHAR_RULES = {
  lowercase: [/\p{Ll}/u, 'a lowercase letter'],
  uppercase: [/\p{Lu}/u, 'an uppercase letter'],
  numbers: [/\p{N}/u, 'a number'],
  symbols: [/[^\p{L}\p{N}\s]/u, 'a symbol'],
};
export function passwordRules(o = {}) {
  if (o === null || typeof o !== 'object' || Array.isArray(o)) throw new TypeError('passwords must be an object');
  const { minLength = 12, ...flags } = o;
  if (!Number.isInteger(minLength) || minLength < 8 || minLength > 128)
    throw new TypeError('passwords.minLength must be a whole number from 8 to 128');
  for (const [k, v] of Object.entries(flags)) {
    if (!Object.hasOwn(CHAR_RULES, k)) throw new TypeError(`Unknown passwords option: ${k}`);
    if (typeof v !== 'boolean') throw new TypeError(`passwords.${k} must be true or false`);
  }
  const needs = Object.keys(CHAR_RULES).filter((k) => flags[k]);
  const words = needs.map((k) => CHAR_RULES[k][1]);
  const list = words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0];
  // The hint shown beside password boxes, such as "12+ characters, with an uppercase letter and a number".
  const hint = `${minLength}+ characters${list ? `, with ${list}` : ''}`;
  return Object.freeze({ minLength, needs: Object.freeze(needs), hint });
}
const DEFAULT_RULES = passwordRules();
export function checkPassword(p, rules = DEFAULT_RULES) {
  if (typeof p !== 'string' || p.length > 200) fail('Password must be at most 200 characters');
  const short = [...p].length < rules.minLength;
  const missing = rules.needs.filter((k) => !CHAR_RULES[k][0].test(p));
  if (short || missing.length) fail(`Password needs ${rules.hint}`);
}
export function checkEmail(e) {
  if (typeof e !== 'string' || e.length > 200 || !/^[^\s@]+@[^\s@]+$/.test(e)) fail('Enter a valid email');
  return e.trim().toLowerCase();
}
export function checkKey(k) {
  // A language (@fr) and a screen size (@phone, @tablet) may follow, in that order.
  if (typeof k !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}(@[a-z]{2,3})?(@(phone|tablet))?$/.test(k)) fail('Invalid content key');
  return k;
}

export function safeUrl(u, { links = false } = {}) {
  if (typeof u !== 'string' || u.length > 2000) fail('Invalid URL');
  const s = u.trim();
  // Control characters and backslashes are normalised by browsers into other URLs.
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  if (/[\u0000-\u001f\u007f\\]/.test(s)) fail('Invalid URL');
  if (s === '' || s.startsWith('//')) {
    if (s === '') return s;
    fail('Protocol-relative URLs are not allowed');
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(s)?.[1].toLowerCase();
  const allowed = links ? ['http', 'https', 'mailto', 'tel'] : ['http', 'https'];
  if (scheme && !allowed.includes(scheme)) fail(`URL scheme "${scheme}" is not allowed`);
  return s;
}

const COMMON_TAGS = [
  'p',
  'br',
  'div',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'a',
  'ul',
  'ol',
  'li',
  'h2',
  'h3',
  'h4',
  'blockquote',
  'code',
  'pre',
  'img',
  'hr',
  'sup',
  'sub',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'caption',
  'figure',
  'figcaption',
];
const EMBED_HOSTS = ['www.youtube-nocookie.com', 'www.youtube.com', 'player.vimeo.com'];
const cleaner = (embeds) => ({
  allowedTags: embeds ? [...COMMON_TAGS, 'iframe'] : COMMON_TAGS,
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height', 'srcset', 'sizes'],
    th: ['colspan', 'rowspan', 'scope'],
    td: ['colspan', 'rowspan'],
    '*': ['style'],
    ...(embeds && { iframe: ['src', 'width', 'height', 'title', 'allowfullscreen', 'loading', 'referrerpolicy', 'sandbox'] }),
  },
  // Only text alignment can be set with style.
  allowedStyles: { '*': { 'text-align': [/^(left|center|right|justify)$/] } },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  allowProtocolRelative: false,
  ...(embeds && { allowedIframeHostnames: EMBED_HOSTS, allowIframeRelativeUrls: false }),
  // An iframe whose address was refused is removed altogether.
  ...(embeds && { exclusiveFilter: (frame) => frame.tag === 'iframe' && !frame.attribs.src }),
  transformTags: {
    a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, rel: 'noopener noreferrer' } }),
    ...(embeds && {
      iframe: (tagName, attribs) => ({
        tagName,
        attribs: {
          ...attribs,
          sandbox: 'allow-scripts allow-same-origin allow-presentation allow-popups',
          referrerpolicy: 'strict-origin-when-cross-origin',
          loading: 'lazy',
        },
      }),
    }),
  },
});
const CLEANERS = [cleaner(false), cleaner(true)];
/** options.embeds allows YouTube and Vimeo players, and nothing else. */
export const cleanHtml = (html, { embeds = false } = {}) => sanitizeHtml(html, CLEANERS[embeds ? 1 : 0]);

/*
 * The "HTML" section block: hand-written HTML that editors paste or type. Wider than rich text (layout tags, classes,
 * more styles, more embeds) but still no scripts, event handlers, forms, objects or positioning: it can change how a
 * part of the page looks, never run code or draw over the rest of the page.
 */
const BLOCK_TAGS = [
  ...COMMON_TAGS,
  'span',
  'section',
  'article',
  'aside',
  'header',
  'footer',
  'nav',
  'main',
  'h5',
  'h6',
  'small',
  'mark',
  'abbr',
  'cite',
  'q',
  'kbd',
  'time',
  'del',
  'ins',
  'details',
  'summary',
  'dl',
  'dt',
  'dd',
  'tfoot',
  'colgroup',
  'col',
  'picture',
  'source',
  'video',
  'audio',
  'track',
  'iframe',
];
const BLOCK_EMBED_HOSTS = [
  ...EMBED_HOSTS,
  'www.google.com', // maps: only /maps/embed, checked below
  'open.spotify.com',
  'docs.google.com', // forms and slides: /forms/ and /presentation/ only
  'calendar.google.com',
];
const BLOCK_EMBED_PATH = {
  'www.google.com': /^\/maps\/embed/,
  'docs.google.com': /^\/(forms|presentation)\//,
  'calendar.google.com': /^\/calendar\/embed/,
  'open.spotify.com': /^\/embed\//,
};
// A style value: plain words, numbers, units, colours and rgb()/hsl(). Never url(), var(), expression() or anything
// that could load or run something.
const STYLE_VALUE = /^(?!.*(url|expression|image|var|attr|env)\s*\()(?!.*(\\|\/\*|javascript:|@))[#\w\s.,%()+-]{1,200}$/i;
const BLOCK_STYLES = Object.fromEntries(
  [
    'color',
    'background-color',
    'text-align',
    'font-weight',
    'font-style',
    'font-size',
    'line-height',
    'letter-spacing',
    'text-decoration',
    'text-transform',
    'margin',
    'margin-top',
    'margin-bottom',
    'margin-left',
    'margin-right',
    'padding',
    'padding-top',
    'padding-bottom',
    'padding-left',
    'padding-right',
    'border',
    'border-top',
    'border-bottom',
    'border-left',
    'border-right',
    'border-color',
    'border-width',
    'border-style',
    'border-radius',
    'width',
    'max-width',
    'min-width',
    'height',
    'max-height',
    'min-height',
    'display',
    'gap',
    'flex',
    'flex-direction',
    'flex-wrap',
    'align-items',
    'justify-content',
    'grid-template-columns',
    'vertical-align',
    'list-style',
    'aspect-ratio',
    'object-fit',
  ].map((p) => [p, [STYLE_VALUE]]),
);
// Ids could clash with the site's own scripts and globals: plain names only, never ones the CMS uses.
const BLOCK_ID = /^(?!contentment|cms)[a-z][\w-]{0,60}$/i;
const BLOCK_CLEANER = {
  allowedTags: BLOCK_TAGS,
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height', 'srcset', 'sizes', 'loading'],
    source: ['src', 'srcset', 'type', 'media', 'sizes'],
    video: ['src', 'controls', 'width', 'height', 'poster', 'muted', 'loop', 'playsinline', 'preload'],
    audio: ['src', 'controls', 'loop', 'preload'],
    track: ['src', 'kind', 'srclang', 'label', 'default'],
    th: ['colspan', 'rowspan', 'scope'],
    td: ['colspan', 'rowspan'],
    col: ['span'],
    colgroup: ['span'],
    time: ['datetime'],
    details: ['open'],
    abbr: ['title'],
    iframe: ['src', 'width', 'height', 'title', 'allowfullscreen', 'loading', 'referrerpolicy', 'sandbox', 'allow'],
    '*': ['style', 'class', 'id', 'title', 'lang', 'dir', 'role', 'aria-label', 'aria-hidden'],
  },
  allowedStyles: { '*': BLOCK_STYLES },
  allowedClasses: { '*': [/^[a-z_-][\w-]{0,60}$/i] },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: {
    img: ['http', 'https'],
    source: ['http', 'https'],
    video: ['http', 'https'],
    audio: ['http', 'https'],
    track: ['http', 'https'],
  },
  allowProtocolRelative: false,
  allowedIframeHostnames: BLOCK_EMBED_HOSTS,
  allowIframeRelativeUrls: false,
  exclusiveFilter: (frame) => {
    if (frame.tag !== 'iframe') return false;
    try {
      const u = new URL(frame.attribs.src);
      const path = BLOCK_EMBED_PATH[u.hostname];
      return u.protocol !== 'https:' || (path && !path.test(u.pathname));
    } catch {
      return true;
    }
  },
  transformTags: {
    a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, rel: 'noopener noreferrer' } }),
    '*': (tagName, attribs) => {
      if (attribs.id && !BLOCK_ID.test(attribs.id)) {
        const { id: _, ...rest } = attribs;
        return { tagName, attribs: rest };
      }
      return { tagName, attribs };
    },
    iframe: (tagName, { id: _, ...attribs }) => ({
      tagName,
      attribs: {
        ...attribs,
        allow: 'fullscreen; encrypted-media; picture-in-picture',
        sandbox: 'allow-scripts allow-same-origin allow-presentation allow-popups allow-forms',
        referrerpolicy: 'strict-origin-when-cross-origin',
        loading: 'lazy',
      },
    }),
  },
};
/** Hand-written HTML for an HTML section block: layout and look, no scripts. */
export const cleanBlockHtml = (html) => sanitizeHtml(html, BLOCK_CLEANER);

/*
 * Custom CSS from the Settings screen (admins). It changes how the site looks and nothing else: it cannot close its
 * <style> tag, import other sheets, or load anything from another site (url() only to this site's own files).
 */
export const CSS_MAX = 100000;
export function cleanCss(css) {
  if (css === undefined || css === null) return '';
  if (typeof css !== 'string' || css.length > CSS_MAX) fail(`Custom CSS must be text of at most ${CSS_MAX} characters`);
  const v = css.replace(/\r\n?/g, '\n');
  // eslint-disable-next-line no-control-regex -- control characters are refused
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(v)) fail('Custom CSS must be plain text');
  if (/<\/?\s*style|<!--|-->|<\/|<script/i.test(v)) fail('Custom CSS cannot contain HTML tags');
  if (/@import/i.test(v)) fail('Custom CSS cannot use @import: paste the rules in instead');
  if (/expression\s*\(|behavior\s*:|-moz-binding|javascript:/i.test(v)) fail('Custom CSS cannot run scripts');
  // Escapes could spell any of the above in disguise.
  if (/\\[0-9a-f]{1,6}/i.test(v.replace(/content\s*:\s*(['"])[^'"]*\1/gi, '')))
    fail('Custom CSS cannot use \\ escapes outside content: "…"');
  for (const m of v.matchAll(/url\s*\(\s*(['"]?)([^'")]*)\1\s*\)/gi)) {
    const u = m[2].trim();
    if (!/^\/(?!\/)[\w./%-]*$/.test(u)) fail('Custom CSS can only use url() with files on this site, like url(/cms/media/…)');
  }
  if (/url\s*\(/i.test(v.replace(/url\s*\(\s*(['"]?)\/(?!\/)[\w./%-]*\1\s*\)/gi, '')))
    fail('Custom CSS can only use url() with files on this site');
  try {
    postcss.parse(v);
  } catch (e) {
    fail(`Custom CSS could not be read${e.line ? ` (line ${e.line})` : ''}: ${e.reason ?? 'check the brackets and semicolons'}`);
  }
  return v.trim();
}

// At-rules whose declarations are not style rules: !important is not allowed in them (a keyframe with it is dropped).
const NOT_STYLES = /^(-\w+-)?(keyframes|font-face|page|property|counter-style|font-palette-values|font-feature-values)$/i;
let lastImportant = ['', ''];
/**
 * The custom CSS as pages get it: every declaration marked !important, so it wins over the site's own styles and inline
 * style attributes whatever their selectors. What admins wrote is stored as it is; this is done when it is sent.
 */
export function importantCss(css) {
  if (!css) return '';
  if (lastImportant[0] === css) return lastImportant[1];
  const root = postcss.parse(css);
  root.walkDecls((d) => {
    for (let p = d.parent; p && p.type !== 'root'; p = p.parent) if (p.type === 'atrule' && NOT_STYLES.test(p.name)) return;
    d.important = true;
  });
  lastImportant = [css, root.toString()];
  return lastImportant[1];
}

/**
 * A picture's focal point: { x, y }, each 0 to 100 (percent across and down), kept in view when the picture is cropped
 * to fit (object-fit: cover). Anything else is dropped. Rounded to a tenth.
 */
export function cleanFocus(f) {
  const ok = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
  return f && typeof f === 'object' && ok(f.x) && ok(f.y) ? { x: Math.round(f.x * 10) / 10, y: Math.round(f.y * 10) / 10 } : undefined;
}

const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : fail('Value is missing or too long'));

export function cleanValue(type, value, opts) {
  switch (type) {
    case 'text':
      return str(value, 20000);
    case 'rich':
      return cleanHtml(str(value, 200000), opts);
    case 'image':
      return {
        src: safeUrl(value?.src),
        alt: str(value?.alt ?? '', 500),
        ...(cleanFocus(value?.focus) && { focus: cleanFocus(value.focus) }),
      };
    case 'link':
      return { href: safeUrl(value?.href, { links: true }), text: str(value?.text ?? '', 500) };
    case 'sections':
      if (!Array.isArray(value) || value.length > 60) fail('Sections must be a list of at most 60');
      return value.map((b) => cleanSection(b, opts));
    case 'seo':
      return {
        title: str(value?.title ?? '', 200),
        description: str(value?.description ?? '', 500),
        image: { src: safeUrl(value?.image?.src ?? ''), alt: str(value?.image?.alt ?? '', 500) },
        noindex: value?.noindex === true,
        // The phrase the page should be found by, for the dashboard's SEO checklist only.
        ...(value?.keyword ? { keyword: str(value.keyword, 100) } : {}),
      };
    default:
      return fail('Unknown content type');
  }
}

const SHOW_SIZES = ['phone', 'tablet', 'desktop'];
/** Which screen sizes a block shows on: left out when it is all of them. */
function cleanShow(show) {
  if (show === undefined || show === null) return undefined;
  if (!Array.isArray(show) || !show.every((x) => SHOW_SIZES.includes(x))) fail('show is a list of phone, tablet and desktop');
  const sizes = SHOW_SIZES.filter((x) => show.includes(x));
  if (!sizes.length) fail('Show a block on at least one screen size');
  return sizes.length === SHOW_SIZES.length ? undefined : sizes;
}

/** One block of a sections value. Unknown keys are dropped; every type keeps only what it needs. */
/** A synced block's name: its content is the page key block:<name>. */
export const SYNCED_NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;
function cleanSection(b, opts) {
  const block = cleanBlock(b, opts);
  const show = cleanShow(b.show);
  return show ? { ...block, show } : block;
}
function cleanBlock(b, opts) {
  switch (b?.type) {
    case 'text':
      return { type: 'text', html: cleanHtml(str(b.html ?? '', 100000), opts) };
    case 'image':
      return {
        type: 'image',
        src: safeUrl(b.src ?? ''),
        alt: str(b.alt ?? '', 500),
        caption: str(b.caption ?? '', 500),
        ...(cleanFocus(b.focus) && { focus: cleanFocus(b.focus) }),
      };
    case 'columns':
      if (!Array.isArray(b.columns) || b.columns.length < 2 || b.columns.length > 4) fail('Columns need 2 to 4 columns');
      return { type: 'columns', columns: b.columns.map((c) => cleanHtml(str(c ?? '', 50000), opts)) };
    case 'button':
      return { type: 'button', text: str(b.text ?? '', 200), href: safeUrl(b.href ?? '', { links: true }) };
    case 'quote':
      return { type: 'quote', text: str(b.text ?? '', 5000), cite: str(b.cite ?? '', 300) };
    case 'divider':
      return { type: 'divider' };
    case 'html':
      return { type: 'html', html: cleanBlockHtml(str(b.html ?? '', 100000)) };
    case 'form':
      // A form built on the dashboard's Forms screen, by its short name.
      if (typeof b.form !== 'string' || !/^[a-z0-9][a-z0-9-]{0,59}$/.test(b.form)) fail('Choose a form');
      return { type: 'form', form: b.form };
    case 'gallery': {
      if (!Array.isArray(b.images) || !b.images.length || b.images.length > 40) fail('A gallery has 1 to 40 pictures');
      const columns = b.columns ?? 3;
      if (!Number.isInteger(columns) || columns < 2 || columns > 5) fail('A gallery has 2 to 5 columns');
      return {
        type: 'gallery',
        layout: b.layout === 'slider' ? 'slider' : 'grid',
        columns,
        images: b.images.map((i) => ({
          src: safeUrl(i?.src ?? ''),
          alt: str(i?.alt ?? '', 500),
          caption: str(i?.caption ?? '', 500),
          ...(cleanFocus(i?.focus) && { focus: cleanFocus(i.focus) }),
        })),
      };
    }
    case 'table': {
      const rows = b.rows;
      if (!Array.isArray(rows) || !rows.length || rows.length > 100) fail('A table has 1 to 100 rows');
      const width = Math.max(...rows.map((r) => (Array.isArray(r) ? r.length : 0)));
      if (width < 1 || width > 12) fail('A table has 1 to 12 columns');
      return {
        type: 'table',
        header: b.header !== false,
        caption: str(b.caption ?? '', 300),
        // Every row as wide as the widest: cells are plain text.
        rows: rows.map((r) => Array.from({ length: width }, (_, i) => str(String((Array.isArray(r) ? r[i] : '') ?? ''), 2000))),
      };
    }
    case 'accordion': {
      if (!Array.isArray(b.items) || !b.items.length || b.items.length > 50) fail('An accordion has 1 to 50 entries');
      return {
        type: 'accordion',
        faq: b.faq === true,
        items: b.items.map((x) => ({ question: str(x?.question ?? '', 500), answer: cleanHtml(str(x?.answer ?? '', 20000), opts) })),
      };
    }
    case 'file': {
      const href = safeUrl(b.href ?? '', { links: true });
      if (!href) fail('Choose a file');
      const kind = typeof b.kind === 'string' && /^[A-Za-z0-9]{1,10}$/.test(b.kind) ? b.kind.toUpperCase() : '';
      const size = Number.isInteger(b.size) && b.size >= 0 && b.size < 2 ** 40 ? b.size : null;
      return { type: 'file', href, label: str(b.label ?? '', 200), kind, ...(size !== null && { size }) };
    }
    case 'embed': {
      const url = str(b.url ?? '', 2000).trim();
      const found = embedFor(url);
      if (!found) fail(`Embeds come from ${EMBED_PROVIDERS.join(', ')}: paste the page's address`);
      return { type: 'embed', url, title: str(b.title ?? '', 200), ...found };
    }
    case 'synced':
      // A reusable block: the sections saved once under the page key block:<name>, shown wherever it is placed.
      if (typeof b.block !== 'string' || !SYNCED_NAME.test(b.block)) fail('Choose a synced block');
      return { type: 'synced', block: b.block };
    default:
      return fail('Unknown section type');
  }
}

/** Identify uploads by their bytes, never by the name or header the browser sent. */
/**
 * What an upload really is, from its bytes: { ext, mime, group } or null when it is not an allowed kind.
 * Binary kinds are known by their signature only (a file's name or announced type is never trusted). Text has no
 * signature, so .txt, .csv and .md files are accepted only when the name says so AND the bytes are clean UTF-8 text:
 * no NUL or other control bytes, and nothing at the start that a browser could take for HTML, SVG or script.
 * group is the kind's family, for the uploadTypes option: images, pdf, text or video.
 */
export function sniff(buf, name = '') {
  const at = (s, o = 0) => buf.length >= o + s.length && buf.subarray(o, o + s.length).equals(Buffer.from(s, 'latin1'));
  if (at('\x89PNG\r\n\x1a\n')) return { ext: 'png', mime: 'image/png', group: 'images' };
  if (at('\xff\xd8\xff')) return { ext: 'jpg', mime: 'image/jpeg', group: 'images' };
  if (at('GIF87a') || at('GIF89a')) return { ext: 'gif', mime: 'image/gif', group: 'images' };
  if (at('RIFF') && at('WEBP', 8)) return { ext: 'webp', mime: 'image/webp', group: 'images' };
  if (at('%PDF-')) return { ext: 'pdf', mime: 'application/pdf', group: 'pdf' };
  // MP4: an "ftyp" box first, with an MP4 brand (not QuickTime or other ISO formats).
  if (at('ftyp', 4) && MP4_BRANDS.has(buf.subarray(8, 12).toString('latin1')) && buf.readUInt32BE(0) >= 16)
    return { ext: 'mp4', mime: 'video/mp4', group: 'video' };
  // WebM: an EBML header whose document type is "webm" (not other Matroska files).
  if (at('\x1a\x45\xdf\xa3') && /\x42\x82[\x84-\x88]webm/.test(buf.subarray(0, 64).toString('latin1')))
    return { ext: 'webm', mime: 'video/webm', group: 'video' };
  const ext = TEXT_EXT[/\.([a-z]{2,8})$/i.exec(String(name))?.[1]?.toLowerCase()];
  if (ext && cleanText(buf)) return { ext, mime: TEXT_KINDS[ext], group: 'text' };
  return null;
}
const MP4_BRANDS = new Set(['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'dash']);
/** The text kinds, by the extension they are kept under. */
export const TEXT_KINDS = { txt: 'text/plain', csv: 'text/csv', md: 'text/markdown' };
const TEXT_EXT = { txt: 'txt', text: 'txt', csv: 'csv', md: 'md', markdown: 'md' };
/** Valid UTF-8 with only ordinary whitespace for control bytes, not starting like markup a browser might render. */
function cleanText(buf) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return false;
  }
  // eslint-disable-next-line no-control-regex -- finding control bytes is the point
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(text)) return false;
  return !/^\ufeff?\s*<(?:!doctype|html|head|body|script|svg|\?xml|iframe|object|embed|meta|link|style)\b/i.test(text);
}

/** The families of upload Contentment knows (the uploadTypes option picks from these). */
export const UPLOAD_GROUPS = ['images', 'pdf', 'text', 'video'];

/** Fixed-window counter. Per process: use a shared store if you run several instances. */
export function rateLimiter(windowMs = 15 * 60 * 1000) {
  const hits = new Map();
  return {
    hit(key, max) {
      const now = Date.now();
      // Counters are kept in the order they run out (each new window goes to the end), so dropping the finished ones
      // stops at the first still running: a flood of fresh keys costs nothing extra per attempt.
      for (const [k, v] of hits) {
        if (v.reset >= now) break;
        hits.delete(k);
      }
      let h = hits.get(key);
      if (!h || h.reset < now) {
        hits.delete(key);
        hits.set(key, (h = { n: 0, reset: now + windowMs }));
      }
      if (++h.n > max) fail('Too many attempts. Try again later.', 429);
    },
    clear(key) {
      hits.delete(key);
    },
  };
}
