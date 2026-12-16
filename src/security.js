import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { isIP } from 'node:net';
import sanitizeHtml from 'sanitize-html';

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
  if (typeof k !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}(@[a-z]{2,3})?$/.test(k)) fail('Invalid content key');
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

const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : fail('Value is missing or too long'));

export function cleanValue(type, value, opts) {
  switch (type) {
    case 'text':
      return str(value, 20000);
    case 'rich':
      return cleanHtml(str(value, 200000), opts);
    case 'image':
      return { src: safeUrl(value?.src), alt: str(value?.alt ?? '', 500) };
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
      };
    default:
      return fail('Unknown content type');
  }
}

/** One block of a sections value. Unknown keys are dropped; every type keeps only what it needs. */
function cleanSection(b, opts) {
  switch (b?.type) {
    case 'text':
      return { type: 'text', html: cleanHtml(str(b.html ?? '', 100000), opts) };
    case 'image':
      return { type: 'image', src: safeUrl(b.src ?? ''), alt: str(b.alt ?? '', 500), caption: str(b.caption ?? '', 500) };
    case 'columns':
      if (!Array.isArray(b.columns) || b.columns.length < 2 || b.columns.length > 4) fail('Columns need 2 to 4 columns');
      return { type: 'columns', columns: b.columns.map((c) => cleanHtml(str(c ?? '', 50000), opts)) };
    case 'button':
      return { type: 'button', text: str(b.text ?? '', 200), href: safeUrl(b.href ?? '', { links: true }) };
    case 'quote':
      return { type: 'quote', text: str(b.text ?? '', 5000), cite: str(b.cite ?? '', 300) };
    case 'divider':
      return { type: 'divider' };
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
      if (hits.size > 10000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
      let h = hits.get(key);
      if (!h || h.reset < now) hits.set(key, (h = { n: 0, reset: now + windowMs }));
      if (++h.n > max) fail('Too many attempts. Try again later.', 429);
    },
    clear(key) {
      hits.delete(key);
    },
  };
}
