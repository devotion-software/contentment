// Types for the public API of contentment. The code is plain JavaScript; these describe what it accepts and returns.
import type { IncomingMessage, ServerResponse } from 'node:http';

export type Role = 'editor' | 'publisher' | 'admin';

// ---------------------------------------------------------------------------------------------------------------------
// Storage

export interface FileStorage {
  type: 'file';
  /** Folder for everything. Default './cms-data'. Keep it out of any publicly served folder. */
  dir?: string;
  /**
   * Keep each folder's listing and reuse it while the folder itself is unchanged (one stat instead of one per file).
   * Default true. Turn off on network file systems that cache folder times (NFS).
   */
  listCache?: boolean;
}

export interface S3Storage {
  type: 's3';
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  /** Default 'auto' (right for Cloudflare R2). */
  region?: string;
  /** For R2, MinIO and other S3-compatible services. */
  endpoint?: string;
  /** Put every key under this prefix. */
  prefix?: string;
}

interface DatabaseCommon {
  /** Table name. Default 'contentment'. */
  table?: string;
}

export interface MariaDbStorage extends DatabaseCommon {
  type: 'mariadb' | 'mysql';
  /** A mariadb:// or mysql:// address. Or give the connection options instead, or your own pool. */
  url?: string;
  pool?: unknown;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  [option: string]: unknown;
}

export interface PostgresStorage extends DatabaseCommon {
  type: 'postgres';
  /** A postgres:// address. Or give the pg.Pool options instead, or your own pool. */
  url?: string;
  pool?: unknown;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  [option: string]: unknown;
}

export interface SqliteStorage extends DatabaseCommon {
  type: 'sqlite';
  /** Default './cms-data/contentment.db'. Uses node:sqlite, so nothing to install. */
  file?: string;
}

export type MainStorage = FileStorage | S3Storage | MariaDbStorage | PostgresStorage | SqliteStorage;

/** Where content, accounts and sessions go; `media` optionally keeps uploads somewhere else (files or a bucket). */
export type StorageConfig = MainStorage & { media?: FileStorage | S3Storage };

/** Storage settings from CONTENTMENT_* environment variables (run `npx contentment` to list them). */
export function storageFromEnv(env?: Record<string, string | undefined>): StorageConfig;

/** One block of a sections area. html values were sanitised by the server when saved. */
export type Section = SectionBlock & {
  /** The screen sizes it shows on; left out when it shows on all of them. */
  show?: Array<'phone' | 'tablet' | 'desktop'>;
};
type SectionBlock =
  | { type: 'text'; html: string }
  | { type: 'image'; src: string; alt: string; caption: string; focus?: Focus }
  | { type: 'columns'; columns: string[] }
  | { type: 'button'; text: string; href: string }
  | { type: 'quote'; text: string; cite: string }
  | { type: 'divider' }
  /** Hand-written HTML, cleaned on save: layout, classes, styles and some embeds, never scripts or forms. */
  | { type: 'html'; html: string }
  /** A form built on the dashboard's Forms screen, by its short name. */
  | { type: 'form'; form: string }
  /** A synced block: the sections saved as the page key block:<name>, the same everywhere it is placed. */
  | { type: 'synced'; block: string };
/** HTML for a sections value (classes cms-block, cms-text, cms-columns cms-cols-2…; default styles at basePath + '/sections.css'). */
/** synced: cms.syncedBlocks(), to draw synced blocks; without it they are placeholders that renderPage and the page script fill. */
export function sectionsHtml(sections: Section[], options?: { synced?: Record<string, Section[]> }): string;
/** CSS for a picture's focal point ("object-position: 30% 20%"), or '' without one. For frameworks drawing pictures with object-fit: cover. */
export function focusCss(focus: Focus | undefined): string;

/** Carries short text messages between servers. subscribe may return a function that stops listening. */
export interface Invalidation {
  publish(message: string): void | Promise<void>;
  subscribe(onMessage: (message: string) => void): void | (() => void) | Promise<void | (() => void)>;
}

/** A cache shared by several instances (for example backed by Redis). Only ever used together with stored etags. */
export interface SharedCache {
  get(key: string): Promise<{ data: unknown; etag?: string; at: number } | undefined | null>;
  set(key: string, entry: { data: unknown; etag?: string; at: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

// ---------------------------------------------------------------------------------------------------------------------
// Collections

export type SimpleFieldType = 'text' | 'rich' | 'image' | 'link' | 'number' | 'boolean' | 'date' | 'select';
export type FieldType = SimpleFieldType | 'sections' | 'relation' | 'list';

interface FieldCommon {
  label?: string;
  required?: boolean;
  /**
   * With `languages`: whether each language has its own value. Default true for text, rich, sections, link, image
   * (and lists holding them), false for numbers, dates, yes/no, choices and relations. Ignored inside a list.
   */
  translate?: boolean;
}
export type SimpleFieldSpec =
  | Exclude<SimpleFieldType, 'select'>
  | (FieldCommon & { type: Exclude<SimpleFieldType, 'select'> })
  | (FieldCommon & { type: 'select'; options: string[] });
export type FieldSpec =
  | SimpleFieldSpec
  /** Blocks editors add and reorder (text, pictures, columns, buttons, quotes, dividers). Show with data-field-type="sections". */
  | 'sections'
  | (FieldCommon & { type: 'sections' })
  /** Holds item ids from another collection: one id, or a list with `many`. */
  | (FieldCommon & { type: 'relation'; collection: string; many?: boolean })
  /** A list of objects with these sub-fields (no relations or lists inside). Up to `max` entries (50, at most 200). */
  | (FieldCommon & { type: 'list'; fields: Record<string, SimpleFieldSpec>; max?: number });

export interface CollectionConfig {
  label?: string;
  /** Icon in the dashboard menu. Default: 'collection' (a stack of cards). */
  icon?:
    | 'collection'
    | 'article'
    | 'calendar'
    | 'heart'
    | 'paw'
    | 'tag'
    | 'box'
    | 'star'
    | 'user'
    | 'folder'
    | 'image'
    | 'megaphone'
    | 'map'
    | 'book';
  /** Field names: a letter, then letters, digits or _. Not id, slug, createdAt or publishedAt. */
  fields: Record<string, FieldSpec>;
  /** The field used as the item's title. Default: the first text field. */
  titleField?: string;
  /** Default order, e.g. '-createdAt' (newest first) or 'title'. */
  sort?: string;
  /** Address of an item's page, for previews from the dashboard, e.g. '/blog/{slug}'. */
  previewUrl?: string;
  /**
   * Items can sit inside other items (menus with drop-downs, a handbook's chapters). Publishers arrange them on the
   * dashboard's Arrange view; read them with cms.tree(). maxDepth: 1 to 32 levels, default 32.
   */
  nested?: boolean | { maxDepth?: number };
  /** excerpt and readingTime worked out from rich/sections fields on read (default on when there is one). */
  derived?: false | { excerptWords?: number; excerptField?: string; wordsPerMinute?: number };
  /**
   * RSS and Atom feeds of the newest published items (needs seo.url here and the seo option's siteUrl). Served at path
   * (default '/feed/<name>.xml') and the same address ending .atom, with a language prefix for each language; every
   * page links to them. limit: 1 to 100, default 20. Summaries are plain text.
   */
  feed?: boolean | { path?: string; title?: string; description?: string; limit?: number };
  /**
   * Makes this collection a taxonomy (categories, tags): each published item gets an archive page at seo.url listing the
   * items of `of` whose relation `field` points to it, perPage at a time (1 to 100, default 10). serve: false leaves the
   * page to the site (cms.archive). template: HTML with a data-cms-archive element, a path or file URL, or a function.
   */
  archive?: {
    of: string;
    field: string;
    perPage?: number;
    sort?: string;
    serve?: boolean;
    template?: string | URL | ((term: Record<string, unknown>) => string | Promise<string>);
  };
  seo?: {
    /** Item page address, with {slug} once, e.g. '/blog/{slug}'. Puts items in the sitemap. */
    url: string;
    title?: string;
    description?: string;
    image?: string;
    author?: string;
    schemaType?: 'Article' | 'BlogPosting' | 'NewsArticle' | 'WebPage' | 'Product' | 'Event';
    /** Product: a number field holding the price, with `currency` (e.g. 'GBP'). */
    price?: string;
    currency?: string;
    /** Product: a yes/no field (in stock) or a select whose options are schema.org names such as 'InStock', 'PreOrder'. */
    availability?: string;
    sku?: string;
    /** Product: a text field, or a relation to a collection with a title field. */
    brand?: string;
    /** Event: date fields (startDate is required for events). */
    startDate?: string;
    endDate?: string;
    /** Event: a text field, or a relation to a collection with a title field. */
    location?: string;
    /** Questions and answers from a list field (sub-fields `question` and `answer` unless named), as FAQPage data. */
    faq?: string | { field: string; question?: string; answer?: string };
  };
}

/** A picture's focal point, in percent across (x) and down (y), kept in view when it is cropped to fit. */
export interface Focus {
  x: number;
  y: number;
}
export interface ImageValue {
  src: string;
  alt: string;
  /** Set by editors when the picture is chosen; use it as object-position (see focusCss). */
  focus?: Focus;
}
export interface LinkValue {
  text: string;
  href: string;
}

/** A published item: its fields plus these. Field values: text, rich (sanitised HTML), number, boolean, date (YYYY-MM-DD), ImageValue, LinkValue. */
export interface Item {
  id: string;
  slug: string;
  createdAt: number;
  publishedAt?: number;
  [field: string]: unknown;
}

/** A shared counter for attempt limits. Keys are already hashed. */
export interface RateLimitStore {
  hit(key: string, windowMs: number): number | Promise<number>;
  clear(key: string): void | Promise<void>;
}

export type WhereValue = string | number | boolean;

export interface FindOptions {
  /**
   * Exact matches on text, number, boolean, date, select or relation fields. A list matches any of its values; on a
   * relation to several items (`many`), an item matches when it points to any of the ids given.
   */
  where?: Record<string, WhereValue | WhereValue[]>;
  /** Words to look for in the item's text. */
  search?: string;
  /** A field name, '-' in front for descending. */
  sort?: string;
  limit?: number;
  offset?: number;
  /** Relation fields to fill in with the related items. */
  expand?: string | string[];
  /** With `languages`: the language to read the items in. Untranslated fields show the default language. */
  lang?: string;
}

export interface FindResult<T = Item> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

// ---------------------------------------------------------------------------------------------------------------------
// SEO

export interface SeoConfig {
  /** Your public https address (http only for localhost). */
  siteUrl: string;
  siteName?: string;
  description?: string;
  /** Default share picture. */
  image?: string;
  /** Pages listed in the sitemap. Default ['/']. */
  pages?: string[];
  /** Addresses per sitemap (100 to 50000, default 50000). Past it, /sitemap.xml is an index of /sitemap-<group>-<n>.xml. */
  sitemapSize?: number;
  /** Default 'en-GB'. */
  locale?: string;
  organization?: { name: string; logo?: string; sameAs?: string[] };
  [option: string]: unknown;
}

export interface PageMetadata {
  title: string;
  description: string;
  image?: string;
  /** True for drafts, missing items, pages marked noindex, and every page while Settings hides the site from search engines. */
  noindex: boolean;
  /** The site name from the dashboard's Settings screen, else seo.siteName. */
  siteName?: string;
  /** The favicon chosen on the Settings screen (a media library address), for a <link rel="icon">. */
  icon?: string;
  type: 'article' | 'website';
  /** 404 when an item page's item does not exist. */
  status: 200 | 404;
  canonical?: string;
  alternates?: { lang: string; href: string }[];
  jsonld?: Record<string, unknown>[];
}

export interface MetadataFallback {
  title?: string;
  description?: string;
  image?: string;
  lang?: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// Options

export interface HostUser {
  id: string | number;
  email?: string;
  role: Role;
  /** Limit the person to some collections and page-key prefixes. */
  scope?: Scope;
}

/**
 * Where a person (or token) may work. items: per collection, chosen item ids, 'own' (items they add), or both.
 * media: 'own' (change only their own uploads) or false (no uploading or changing).
 */
export interface Scope {
  collections?: string[];
  pages?: boolean | string[];
  items?: Record<string, 'own' | string[] | { ids?: string[]; own?: boolean }>;
  media?: boolean | 'own';
}

export interface AuthOption {
  /**
   * Who is signed in on your own site. Return null when unsure. Read cookies and headers only: the request has no body.
   * `context` is what you passed to handle() (with toNode: `{ req, res }`).
   */
  getUser(request: Request, context?: unknown): HostUser | null | Promise<HostUser | null>;
  loginUrl?: string;
  logoutUrl?: string;
}

/**
 * Sends sign-in codes and password reset emails. Needs the origin option too. One of: your own send function,
 * Resend's API, or any SMTP server (install nodemailer). Keep keys and passwords in environment variables.
 */
export type MailOption =
  | { send(message: { to: string; subject: string; text: string }): unknown }
  | { from: string; resend: { apiKey: string } }
  | { from: string; smtp: string | { host: string; port?: number; secure?: boolean; user?: string; pass?: string } };
/** The mail option from CONTENTMENT_MAIL_FROM with CONTENTMENT_RESEND_API_KEY or CONTENTMENT_SMTP_URL. */
export function mailFromEnv(env?: Record<string, string | undefined>): MailOption | undefined;

export type HookEventName = 'published' | 'unpublished' | 'deleted' | 'review_requested' | 'changes_requested';

export type HookEvent = {
  event: HookEventName;
  by?: string;
  at: number;
} & ({ kind: 'page'; key: string } | { kind: 'item'; collection: string; id: string; slug: string; url?: string });

export interface WebhookConfig {
  /** https (http only for localhost), with no password in it. */
  url: string;
  /** At least 16 characters; signs each delivery. Keep it in an environment variable. */
  secret: string;
  events?: HookEventName[];
}

export interface SamlOption {
  /** The provider's sign-in (SSO) address. */
  entryPoint: string;
  /** The provider's entity ID; answers from any other issuer are refused. */
  idpIssuer: string;
  /** The provider's signing certificate (PEM), or several while it rotates. */
  idpCert: string | string[];
  /** This site's entity ID (the audience). Default: <origin><basePath>/api/sso/metadata. */
  entityId?: string;
  /** The NameID format to ask for. Default: email address. null asks for none. Never transient. */
  nameIdFormat?: string | null;
  /** The attribute holding the email, when the NameID is not one. Default: email, mail and the usual Microsoft and LDAP names. */
  emailAttribute?: string;
}

/** Single sign-on: OpenID Connect (issuer, clientId, clientSecret) or SAML 2.0 (saml; needs @node-saml/node-saml). */
export interface SsoOption {
  /** The provider's issuer address (https). OpenID Connect only. */
  issuer?: string;
  clientId?: string;
  clientSecret?: string;
  /** SAML 2.0 instead of OpenID Connect. */
  saml?: SamlOption;
  label?: string;
  scopes?: string;
  /** Role for new people from allowedDomains/allowedEmails. Never admin. Without it, only existing accounts come in. */
  defaultRole?: 'editor' | 'publisher' | null;
  allowedDomains?: string[];
  allowedEmails?: string[];
  /** Accept emails the provider does not mark verified (single-company Microsoft tenants). */
  trustEmail?: boolean;
  /** Switch off password sign-in. */
  onlySso?: boolean;
  /** false: admins sign in with their password and two-step code only, never through the provider. Default true. */
  admins?: boolean;
}

export interface McpOption {
  /** Return hosts of the AI apps allowed to connect, e.g. ['claude.ai']. localhost is always allowed. */
  redirectHosts?: string[];
  /** Extra browser origins allowed to call the MCP endpoint. */
  allowedOrigins?: string[];
  /** How often a streamed answer reports progress while a tool runs, in milliseconds (default 10000). */
  heartbeatMs?: number;
}

export interface CMSOptions {
  storage?: StorageConfig;
  /** How stale visitors' content may be, in ms. Default 5000 on S3, 0 otherwise. */
  cacheMs?: number;
  cache?: SharedCache;
  /**
   * A message channel every server shares (Redis pub/sub, Postgres LISTEN/NOTIFY...). Each change is announced by key
   * (never its content), so the other servers forget their copy at once instead of after cacheMs.
   */
  invalidation?: Invalidation;
  /** Default '/cms'. */
  basePath?: string;
  /** How the sign-in screen and dashboard look (admins can change these on the Settings screen, over these values). name defaults to seo.siteName; logo is an https:// address or a site path; color is a hex colour like '#2f5bea' (dark enough for white text); message is a line under the sign-in heading. */
  branding?: { name?: string; logo?: string; color?: string; message?: string };
  /** The dashboard's address. Default basePath + '/admin'; any other path such as '/editor' works, and the old one answers 404. */
  adminPath?: string;
  /** Your public address, e.g. 'https://example.com'. Set it behind a proxy. */
  origin?: string;
  /** Leave on outside local http. Default true. */
  secureCookies?: boolean;
  /** Default 10 MB. */
  maxUploadBytes?: number;
  /** Keep the list of addresses not found (Redirects screen): path and count only. Default true. */
  notFoundLog?: boolean;
  /** Maintenance and coming-soon mode (turned on in Settings): the page visitors get, with a data-cms-maintenance element. */
  maintenance?: { template?: string | URL | (() => string | Promise<string>) };
  /** Visitor comments (default off): true for every collection with seo.url. moderation (default true): publishers approve each one. */
  comments?: boolean | { collections?: string[]; moderation?: boolean; notify?: boolean; maxLength?: number };
  /**
   * A search page for visitors (default off). true: /search over the Pages screen's pages and every collection with
   * seo.url. collections must have seo.url; perPage 1 to 50 (default 10); template has a data-cms-search element.
   */
  search?:
    | boolean
    | {
        path?: string;
        collections?: string[];
        perPage?: number;
        serve?: boolean;
        template?: string | URL | ((data: { query: string }) => string | Promise<string>);
      };
  /**
   * Deleted items, pages and files wait in the bin for this many days (1 to 365, default 30) and can be restored;
   * then they are erased. false: deleting erases at once.
   */
  bin?: { days?: number } | boolean;
  /**
   * Which kinds of file can be uploaded (default: all). images: PNG, JPEG, GIF, WebP; pdf; text: .txt, .csv and .md
   * (clean UTF-8 only, always served as plain text); video: MP4 and WebM.
   */
  uploadTypes?: Array<'images' | 'pdf' | 'text' | 'video'>;
  /**
   * What every new password needs (built-in logins). minLength: 8 to 128, default 12. The character rules are off
   * by default; each one, when true, asks for at least one such character.
   */
  /** Admins see on the dashboard's home page when a newer Contentment is published (asks npm twice a day). Default false. */
  updateCheck?: boolean;
  /**
   * Code snippets (scripts and HTML admins add to pages on the dashboard's Code screen). On by default; false turns
   * them off; { approval: true } makes each change wait for a second admin.
   */
  customCode?: boolean | { approval?: boolean };
  /**
   * Where screen sizes begin, in pixels: narrower than `phone` is a phone, narrower than `tablet` a tablet, the rest
   * desktop. Default { phone: 640, tablet: 1024 }. Editors give content its own phone or tablet version ("key@phone").
   */
  breakpoints?: { phone?: number; tablet?: number };
  passwords?: { minLength?: number; lowercase?: boolean; uppercase?: boolean; numbers?: boolean; symbols?: boolean };
  /** Number of proxies in front of the site (0 to 10), for visitor addresses. Default 0. */
  trustProxy?: number;
  /**
   * Where attempt limits (sign-in, forms, the hosted MCP endpoint) are counted. By default they are kept in storage, so
   * they already hold across several servers; a store (for instance Redis) saves those writes. `hit` adds one to the
   * key's count, starting a window of `windowMs` when the key is new or its window is over, and returns the count.
   */
  rateLimits?: { store: RateLimitStore };
  /** Let your own site sign people in instead of the built-in logins. */
  auth?: AuthOption;
  mail?: MailOption;
  /**
   * Ways in for built-in logins. Default: password and passkey (password alone without origin). email sends a
   * one-time code (needs mail); passkey needs origin. Passkeys cannot be the only way in.
   */
  signIn?: { methods?: Array<'password' | 'email' | 'passkey'> };
  collections?: Record<string, CollectionConfig>;
  seo?: SeoConfig;
  /** embeds: let editors add YouTube and Vimeo videos. */
  richText?: { embeds?: boolean };
  /** false turns picture handling (checks, smaller sizes) off. */
  images?: boolean;
  /** At least two language codes, the first is the default: ['en', 'fr']. */
  languages?: string[] | { default: string; others?: string[] };
  webhooks?: WebhookConfig[];
  /** Called after publishing and the other events, e.g. to refresh a framework's cache. */
  onPublish?: (event: HookEvent) => unknown;
  /** false turns the activity log off. Default: kept for 365 days. */
  /**
   * The activity log. `key`: a secret (32+ characters, from an environment variable) that signs each entry, so
   * someone who can write to storage cannot change or remove entries without verifyAudit() noticing.
   */
  audit?: false | { retainDays?: number; ip?: boolean; key?: string };
  sso?: SsoOption;
  /**
   * Pages editors create, archive and delete on the dashboard's Pages screen (title, address, description, sections).
   * On by default; false turns them off. Contentment serves them at their own address inside `template` (HTML, a path
   * or file URL of an HTML file, or a function; it needs an element with `data-cms-page`), unless `serve: false`, for
   * frameworks that draw them in their own layout with `findPage`. Uses the collection name "site-pages".
   */
  pages?:
    | boolean
    | {
        serve?: boolean;
        /** Layouts New page offers, in place of the built-in ones (false: none). body is section blocks. */
        starters?: false | { name: string; description?: string; body: unknown[] }[];
        template?:
          | string
          | URL
          | ((page: { title: string; path: string; description: string; slug: string; id: string }) => string | Promise<string>);
      };
  /** true offers the hosted MCP address with OAuth sign-in (needs origin and built-in logins). */
  mcp?: boolean | McpOption;
}

// ---------------------------------------------------------------------------------------------------------------------
// The CMS

export type ContentEntry =
  | { type: 'text'; value: string }
  | { type: 'rich'; value: string }
  | { type: 'image'; value: ImageValue }
  | { type: 'link'; value: LinkValue }
  /** Sections editors add to a page area marked data-cms-type="sections". Turn them into HTML with sectionsHtml(). */
  | { type: 'sections'; value: Section[] }
  /** SEO settings made in the dashboard (keys 'seo-default' and 'seo:<path>'). */
  | { type: 'seo'; value: Record<string, unknown> };

export interface CMS {
  /** Answers Contentment's own addresses (under basePath, /sitemap.xml, /robots.txt...), or null for everything else. */
  handle(request: Request, options?: { ip?: string; context?: unknown }): Promise<Response | null>;
  /** Published page content by key (all of it without keys). With languages, a translation of x is x@fr. */
  getContent(keys?: string[], options?: { draft?: false | { by: string } }): Promise<Record<string, ContentEntry>>;
  /**
   * A page editors made on the Pages screen, by address ("/about", "/fr/about"), or null. `html` is its sections as
   * safe HTML. Pass the result of previewOk as draft to show a preview link's drafts.
   */
  findPage(
    path: string,
    options?: { draft?: false | { by: string } },
  ): Promise<{
    id: string;
    slug: string;
    title: string;
    path: string;
    description: string;
    body: unknown[];
    html: string;
    publishedAt: number | null;
    modifiedAt: number | null;
  } | null>;
  /**
   * Whether publishers hid this address from the dashboard's Pages screen. `handle` already answers "not found" for
   * hidden pages (except to signed-in editors); use this only where your routes run before it.
   */
  isHidden(path: string): Promise<boolean>;
  /** Published items of a collection. */
  find<T = Item>(collection: string, options?: FindOptions, mode?: { draft?: false | { by: string } }): Promise<FindResult<T>>;
  findBySlug<T = Item>(
    collection: string,
    slug: string,
    options?: Pick<FindOptions, 'expand' | 'lang'>,
    mode?: { draft?: false | { by: string } },
  ): Promise<T | null>;
  /** A nested collection's published items as a tree, in the order publishers arranged them. */
  tree<T = Item>(
    collection: string,
    options?: Pick<FindOptions, 'expand' | 'lang'>,
    mode?: { draft?: false | { by: string } },
  ): Promise<Array<T & { children: Array<T & { children: unknown[] }> }>>;
  /** Rebuilds the database search index (databases only; it also rebuilds itself when fields change). */
  reindex(): Promise<void>;
  /** Fills data-cms markup and the SEO head tags. Use `status` as the response code. */
  /** nonce: the page's CSP nonce, given to code snippets' <script> and <style> tags. */
  renderPage(html: string, options?: { url?: string; nonce?: string }): Promise<{ html: string; status: number }>;
  /** SEO values for an address, for frameworks that build the head themselves. */
  metadata(url: string, fallback?: MetadataFallback): Promise<PageMetadata>;
  /** The same as HTML tags for the head. */
  headTags(url: string, fallback?: MetadataFallback, options?: { nonce?: string }): Promise<string>;
  /**
   * Custom CSS and code snippets for an address, for pages that do not go through renderPage: put head in <head>
   * (headTags() already includes it), bodyStart after <body> and bodyEnd before </body>.
   */
  siteCode(url: string, options?: { nonce?: string }): Promise<{ head: string; bodyStart: string; bodyEnd: string }>;
  /**
   * A form built on the dashboard's Forms screen, as HTML for pages that do not use renderPage ('' when there is no
   * form with that short name). Every value in it is escaped, so it may be inserted as HTML.
   */
  formHtml(slug: string): Promise<string>;
  /** Switches every code snippet off at once; they are kept for an admin to switch on again. */
  disableCode(): Promise<void>;
  /** /sitemap.xml, or with part ('posts-2') one of the sitemaps its index lists (null when there is no such one). */
  sitemap(part?: string | null): Promise<string | null>;
  /** A collection's feed at a site address ('/feed/posts.xml', '/fr/feed/posts.atom'): its XML and content type, or null. */
  feed(path: string): Promise<{ body: string; type: string } | null>;
  /** A taxonomy's archive page at an address ('/category/news'), or null (no such term, or past the last page). */
  archive(
    path: string,
    options?: { page?: number; draft?: unknown },
  ): Promise<{
    collection: string;
    of: string;
    term: Item & { count: number; url: string };
    items: Item[];
    total: number;
    page: number;
    pages: number;
    perPage: number;
    url: string;
    prev: string | null;
    next: string | null;
  } | null>;
  /** Notes that a visitor asked for an address that does not exist (the 404 log). toNode and renderPage do it themselves. */
  notFound(url: string | URL): void;
  /** Maintenance or coming-soon mode: the 503 page for this request, or null when the site is open to it (or the person is signed in). */
  maintenanceResponse(request: Request, options?: { ip?: string; context?: unknown }): Promise<Response | null>;
  /** Visitor comments: an item's approved comments and the comment form, as HTML (every value escaped). '' when there is no such published item. */
  commentsHtml(collection: string, slug: string, options?: { back?: string }): Promise<string>;
  /** The published synced blocks (page keys block:<name>) by name, for sectionsHtml(value, { synced }). */
  syncedBlocks(options?: { lang?: string }): Promise<Record<string, Section[]>>;
  /** Visitor search: published pages and items matching every word of q, best first. Show title and snippet as text. */
  searchSite(
    q: string,
    options?: { page?: number; lang?: string },
  ): Promise<{
    query: string;
    results: { title: string; url: string; snippet: string; collection: string }[];
    total: number;
    page: number;
    pages: number;
    perPage: number;
    prev: string | null;
    next: string | null;
  }>;
  /** A taxonomy's published terms, each with its archive's url and count (published items). */
  terms(name: string, options?: { lang?: string }): Promise<(Item & { count: number; url: string })[]>;
  /** Where an old address should go, if a redirect was set up in the dashboard. */
  redirect(url: string): Promise<{ to: string; status: 301 | 302 | 307 | 308 } | null>;
  /** Returns the new person's id. */
  createUser(email: string, password: string, role?: Role): Promise<string>;
  setPassword(email: string, password: string): Promise<void>;
  /** Checks the activity log has not been changed: every entry's hash, and that each follows the one before. */
  verifyAudit(): Promise<{
    ok: boolean;
    signed: boolean;
    entries: number;
    unchained: number;
    head: { seq: number; hash: string } | null;
    problems: string[];
  }>;
  resetTotp(email: string): Promise<void>;
  resetPasskeys(email: string): Promise<number>;
  /** What new passwords need, in words (the passwords option). */
  passwordHint: string;
  signInMethods: Array<'password' | 'email' | 'passkey'>;
  /** Checks storage can be reached and supports conditional writes. Throws if not. */
  checkStorage(): Promise<void>;
  /** Every entry, drafts included. */
  /** Every page content entry with what is live and everyone's drafts ({ by, value, at, share, review }). */
  entries(): Promise<unknown[]>;
  userCount(): Promise<number>;
  exportBundle(options?: { users?: boolean }): AsyncIterable<string>;
  importBundle(lines: () => AsyncIterable<string>, options?: { force?: boolean }): Promise<unknown>;
  /** Brings in a WordPress site from its export file ({ xml }) or public REST API ({ url }). Drafts unless publish. */
  importWordPress(
    source: { xml: string } | { url: string },
    options: {
      /** Who is importing: a publisher or admin's email. */
      as: string;
      collection?: string;
      /** Which field takes which part of a post (null: none). */
      fields?: Partial<Record<'title' | 'body' | 'excerpt' | 'date' | 'image' | 'category' | 'tags' | 'author', string | null>>;
      publish?: boolean;
      dryRun?: boolean;
      /** A copy of wp-content/uploads, read instead of downloading files. */
      uploads?: string;
      media?: boolean;
      redirects?: boolean;
    },
  ): Promise<{
    dryRun: boolean;
    posts: number;
    pages: number;
    terms: number;
    authors: number;
    files: number;
    redirects: number;
    existing: number;
    skipped: { kind: string; title: string; reason: string }[];
  }>;
  /** For a valid preview link, whose drafts it shows ({ by }); otherwise false. Pass it on as `draft`. */
  previewOk(token: string): Promise<false | { by: string }>;
  imagesEnabled(): Promise<boolean>;
  /** Waits for webhook deliveries in flight (useful before a serverless function returns). */
  settleWebhooks(): Promise<void>;
  /**
   * Sends what is due: `published` events for scheduled publications that have gone live, and webhook retries.
   * Servers do this every 30 seconds by themselves; serverless hosts call it from a scheduled job.
   * Resolves to how many scheduled publications were announced.
   */
  sendDue(): Promise<number>;
  /** The configured languages, or null. */
  languages: { default: string; all: string[]; others: string[] } | null;
  /** Where phone, tablet and desktop begin, in pixels (the breakpoints option). */
  breakpoints: { phone: number; tablet: number };
  basePath: string;
  /** Where the dashboard is, e.g. '/cms/admin'. */
  adminPath: string;
  close(): Promise<void>;
}

export function createCMS(options?: CMSOptions): CMS;

export interface ToNodeOptions {
  /** Told about server-side failures (for Sentry or your logger). The visitor still gets a 500. */
  onError?: (error: unknown, req: IncomingMessage) => void;
}

/** Adapter for node:http, Express, Connect and Fastify (raw). Mount it before any body parser. */
export function toNode(
  cms: Pick<CMS, 'handle'>,
  options?: ToNodeOptions,
): (req: IncomingMessage, res: ServerResponse, next?: (error?: unknown) => void) => Promise<void>;
