import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createStorage } from './storage.js';
import { defineSso, createSsoClient } from './sso.js';
import { createSamlClient } from './saml.js';
import { createRecords, defineInvalidation } from './records.js';
import * as s from './security.js';
import { defineLanguages, defineSeo } from './seo.js';
import { createImages } from './images.js';
import { createHooks, defineWebhooks } from './webhooks.js';
import { allowsPage, allowsCollection, allowsItem, limitsItems, allowsNewItem, allowsUpload, allowsMedia } from './access.js';
import { ownerOf } from './core/drafts.js';
import { sharedLimiter, defineLimitStore } from './limits.js';
import { defineCollections, PAGES_COLLECTION } from './collections.js';
import { HttpError, RANK, BASE_HEADERS, json, itemPath, checkable } from './core/shared.js';
import { setupUsers } from './core/users.js';
import { setupSessions } from './core/sessions.js';
import { setupDocuments } from './core/documents.js';
import { setupItems } from './core/items.js';
import { setupSeo } from './core/seo.js';
import { setupMedia } from './core/media.js';
import { setupBundle } from './core/bundle.js';
import { setupHosted } from './core/hosted.js';
import { setupPages, PAGES } from './core/pages.js';
import { setupHidden } from './core/hidden.js';
import { setupSettings } from './core/settings.js';
import { setupSignIn } from './core/signin.js';
import { setupOverview } from './core/overview.js';
import { setupCode, defineCustomCode } from './core/code.js';
import { createAssets } from './core/assets.js';
import { setupForms } from './core/forms.js';
import { setupBin } from './core/bin.js';
import { setupArchives } from './core/archives.js';
import { setupWordPress } from './core/wordpress.js';
import { setupSiteSearch, defineSearch } from './core/sitesearch.js';
import { setupSynced } from './core/synced.js';
import { setupComments, defineComments } from './core/comments.js';
import { setupNotFound } from './core/notfound.js';
import { setupStarters } from './core/starters.js';
import { defineBreakpoints } from './sizes.js';
import { defineMail } from './mail.js';

/** The bin option: how many days deleted things are kept (1 to 365), or null when deleting erases at once (bin: false). */
function defineBin(option) {
  if (option === false || option === null) return null;
  const days = option === true || option === undefined ? 30 : option?.days;
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new TypeError('bin.days must be a whole number of days from 1 to 365');
  return days;
}
/** The uploadTypes option: a non-empty list of upload families (images, pdf, text, video). */
function checkUploadTypes(list) {
  if (!Array.isArray(list) || !list.length || list.some((t) => !s.UPLOAD_GROUPS.includes(t)))
    throw new TypeError(`uploadTypes must list some of: ${s.UPLOAD_GROUPS.join(', ')}`);
  return new Set(list);
}

/**
 * The signIn option: which ways in built-in logins offer. Passkeys need an account to be added to, so a password or
 * email codes must be on as well; email codes need mail; passkeys need origin (they are tied to the site's address).
 */
const SIGN_IN = ['password', 'email', 'passkey'];
function defineSignIn(option, { mail, origin }) {
  if (option != null && (typeof option !== 'object' || Array.isArray(option))) throw new TypeError('signIn must be an object');
  const methods = option?.methods ?? (origin ? ['password', 'passkey'] : ['password']);
  if (!Array.isArray(methods) || !methods.length || methods.some((m) => !SIGN_IN.includes(m)))
    throw new TypeError(`signIn.methods must list some of: ${SIGN_IN.join(', ')}`);
  if (!methods.includes('password') && !methods.includes('email'))
    throw new TypeError('signIn.methods needs password or email too, so people can sign in before they add a passkey');
  if (methods.includes('email') && !mail) throw new TypeError('Email sign-in codes need the mail option');
  if (methods.includes('passkey') && !origin) throw new TypeError('Passkeys need the origin option (your public address)');
  return new Set(methods);
}

/** The dashboard's own screens, as their addresses name them (admin/app.js SLUGS). */
const SCREENS = new Set([
  'home',
  'code',
  'forms',
  'pages',
  'text',
  'blocks',
  'comments',
  'seo',
  'media',
  'review',
  'redirects',
  'bin',
  'people',
  'activity',
  'backup',
  'settings',
  'account',
]);

// A plain path (not a URL object), so bundlers such as Next.js can still find the browser files.
const HERE = dirname(fileURLToPath(import.meta.url));
// Spelled out one by one so bundlers can find and include these files.
const STATIC = {
  '/client.js': [join(HERE, 'client/cms.js'), 'text/javascript'],
  '/admin.css': [join(HERE, 'client/admin.css'), 'text/css'],
  '/sections.css': [join(HERE, 'client/sections.css'), 'text/css'],
  '/oauth.js': [join(HERE, 'client/oauth.js'), 'text/javascript'],
  // The modules client.js and the dashboard load (served as they are; there is no build step).
  '/client/config.js': [join(HERE, 'client/config.js'), 'text/javascript'],
  '/client/admin/access.js': [join(HERE, 'client/admin/access.js'), 'text/javascript'],
  '/client/admin/app.js': [join(HERE, 'client/admin/app.js'), 'text/javascript'],
  '/client/admin/bin.js': [join(HERE, 'client/admin/bin.js'), 'text/javascript'],
  '/client/admin/blocks.js': [join(HERE, 'client/admin/blocks.js'), 'text/javascript'],
  '/client/admin/comments.js': [join(HERE, 'client/admin/comments.js'), 'text/javascript'],
  '/client/admin/starters.js': [join(HERE, 'client/admin/starters.js'), 'text/javascript'],
  '/client/admin/base.js': [join(HERE, 'client/admin/base.js'), 'text/javascript'],
  '/client/admin/code.js': [join(HERE, 'client/admin/code.js'), 'text/javascript'],
  '/client/admin/content-views.js': [join(HERE, 'client/admin/content-views.js'), 'text/javascript'],
  '/client/admin/data.js': [join(HERE, 'client/admin/data.js'), 'text/javascript'],
  '/client/admin/drafts.js': [join(HERE, 'client/admin/drafts.js'), 'text/javascript'],
  '/client/admin/entries.js': [join(HERE, 'client/admin/entries.js'), 'text/javascript'],
  '/client/admin/fields.js': [join(HERE, 'client/admin/fields.js'), 'text/javascript'],
  '/client/admin/forms.js': [join(HERE, 'client/admin/forms.js'), 'text/javascript'],
  '/client/admin/home.js': [join(HERE, 'client/admin/home.js'), 'text/javascript'],
  '/client/admin/item-editor.js': [join(HERE, 'client/admin/item-editor.js'), 'text/javascript'],
  '/client/admin/items.js': [join(HERE, 'client/admin/items.js'), 'text/javascript'],
  '/client/admin/links-map.js': [join(HERE, 'client/admin/links-map.js'), 'text/javascript'],
  '/client/admin/main.js': [join(HERE, 'client/admin/main.js'), 'text/javascript'],
  '/client/admin/media.js': [join(HERE, 'client/admin/media.js'), 'text/javascript'],
  '/client/admin/page-detail.js': [join(HERE, 'client/admin/page-detail.js'), 'text/javascript'],
  '/client/admin/page-list.js': [join(HERE, 'client/admin/page-list.js'), 'text/javascript'],
  '/client/admin/pages.js': [join(HERE, 'client/admin/pages.js'), 'text/javascript'],
  '/client/admin/passkeys.js': [join(HERE, 'client/admin/passkeys.js'), 'text/javascript'],
  '/client/admin/people.js': [join(HERE, 'client/admin/people.js'), 'text/javascript'],
  '/client/admin/review-views.js': [join(HERE, 'client/admin/review-views.js'), 'text/javascript'],
  '/client/admin/session.js': [join(HERE, 'client/admin/session.js'), 'text/javascript'],
  '/client/admin/settings.js': [join(HERE, 'client/admin/settings.js'), 'text/javascript'],
  '/client/admin/signin.js': [join(HERE, 'client/admin/signin.js'), 'text/javascript'],
  '/client/admin/viewer.js': [join(HERE, 'client/admin/viewer.js'), 'text/javascript'],
  '/client/admin/views.js': [join(HERE, 'client/admin/views.js'), 'text/javascript'],
  '/client/page/collections.js': [join(HERE, 'client/page/collections.js'), 'text/javascript'],
  '/client/page/search.js': [join(HERE, 'client/page/search.js'), 'text/javascript'],
  '/client/page/comments.js': [join(HERE, 'client/page/comments.js'), 'text/javascript'],
  '/client/shared/seocheck.js': [join(HERE, 'client/shared/seocheck.js'), 'text/javascript'],
  '/client/shared/health.js': [join(HERE, 'client/shared/health.js'), 'text/javascript'],
  '/client/page/content.js': [join(HERE, 'client/page/content.js'), 'text/javascript'],
  '/client/page/editor.js': [join(HERE, 'client/page/editor.js'), 'text/javascript'],
  '/client/page/forms.js': [join(HERE, 'client/page/forms.js'), 'text/javascript'],
  '/client/page/items.js': [join(HERE, 'client/page/items.js'), 'text/javascript'],
  '/client/page/main.js': [join(HERE, 'client/page/main.js'), 'text/javascript'],
  '/client/shared/api.js': [join(HERE, 'client/shared/api.js'), 'text/javascript'],
  '/client/shared/dom.js': [join(HERE, 'client/shared/dom.js'), 'text/javascript'],
  '/client/shared/env.js': [join(HERE, 'client/shared/env.js'), 'text/javascript'],
  '/client/shared/diff.js': [join(HERE, 'client/shared/diff.js'), 'text/javascript'],
  '/client/shared/history.js': [join(HERE, 'client/shared/history.js'), 'text/javascript'],
  '/client/shared/autosave.js': [join(HERE, 'client/shared/autosave.js'), 'text/javascript'],
  '/client/shared/pickers.js': [join(HERE, 'client/shared/pickers.js'), 'text/javascript'],
  '/client/shared/rich.js': [join(HERE, 'client/shared/rich.js'), 'text/javascript'],
  '/client/shared/seo.js': [join(HERE, 'client/shared/seo.js'), 'text/javascript'],
  '/client/shared/ui.js': [join(HERE, 'client/shared/ui.js'), 'text/javascript'],
  '/client/shared/upload.js': [join(HERE, 'client/shared/upload.js'), 'text/javascript'],
};
const ADMIN_HTML = join(HERE, 'client/admin.html');

/*
 * createCMS reads the options, builds one context object and hands it to each part in ./core/. Each part registers its
 * routes on the context and returns the functions other parts (and the public API) need, which are merged back into it.
 * Parts call each other through the context (ctx.audit, ctx.findBySlug...) at request time, so setup order does not
 * matter, except that the hosted MCP part checks its options last, as before. Access rules are enforced only in serve().
 */
export function createCMS({
  storage: storageConfig = { type: 'file' },
  cacheMs,
  cache,
  invalidation: invalidationOption,
  mcp: mcpOption,
  basePath = '/cms',
  adminPath,
  branding: brandingOption,
  origin,
  secureCookies = true,
  maxUploadBytes = 10 * 1024 * 1024,
  uploadTypes = s.UPLOAD_GROUPS,
  bin: binOption = { days: 30 },
  search: searchOption = false,
  comments: commentsOption = false,
  maintenance: maintenanceOption,
  notFoundLog: notFoundLogOption = true,
  passwords,
  updateCheck = false,
  customCode: customCodeOption,
  breakpoints: breakpointsOption,
  trustProxy = 0,
  rateLimits: rateLimitOption,
  auth,
  mail: mailOption,
  signIn: signInOption,
  collections: collectionConfig,
  seo: seoConfig,
  richText,
  images: imageOption,
  webhooks: webhookConfig,
  onPublish,
  languages: languageOption,
  audit: auditOption,
  sso: ssoOption,
  pages: pagesWanted,
} = {}) {
  if (!Number.isInteger(trustProxy) || trustProxy < 0 || trustProxy > 10)
    throw new TypeError('trustProxy is the number of proxies in front of the site (0 to 10)');
  // Pages Contentment serves itself are items of a built-in collection.
  // Pages editors create in the dashboard are built in (pages: false turns them off). They are items of a built-in
  // collection; a site that already has a collection of that name keeps it, and goes without, unless it asked for pages.
  const nameTaken = !!collectionConfig && Object.hasOwn(collectionConfig, PAGES);
  if (nameTaken && pagesWanted !== undefined && pagesWanted !== false)
    throw new TypeError(`The pages option uses the collection name "${PAGES}": rename your own collection`);
  const pagesOption = pagesWanted === undefined ? !nameTaken : pagesWanted;
  const collections = defineCollections(pagesOption ? { ...collectionConfig, [PAGES]: PAGES_COLLECTION } : collectionConfig);
  const seo = defineSeo(seoConfig, collections);
  for (const c of collections.values())
    if (c.feed && [c.feed.path, c.feed.atom].some((p) => p.startsWith(`${basePath.replace(/\/+$/, '')}/`)))
      throw new TypeError(`Collection "${c.name}": its feed cannot be under ${basePath}`);
  const ssoConfig = defineSso(ssoOption, { auth, origin, base: basePath.replace(/\/+$/, ''), roles: ['editor', 'publisher', 'admin'] });
  const languages = defineLanguages(languageOption);
  const richOpts = { embeds: !!richText?.embeds };
  // Optional: the host site signs people in and we only ask who they are.
  if (auth) {
    if (typeof auth.getUser !== 'function') throw new TypeError('auth.getUser must be a function');
    for (const u of [auth.loginUrl, auth.logoutUrl]) if (u !== undefined) s.safeUrl(u);
  }
  const mail = defineMail(mailOption, origin);
  const breakpoints = defineBreakpoints(breakpointsOption);
  const signIn = auth ? new Set() : defineSignIn(signInOption, { mail, origin });
  const storage = createStorage(storageConfig);
  const records = createRecords(storage, cache, defineInvalidation(invalidationOption));
  const sso = ssoConfig && (ssoConfig.saml ? createSamlClient(ssoConfig.saml, { records }) : createSsoClient(ssoConfig));
  const hooks = createHooks({ webhooks: defineWebhooks(webhookConfig), onPublish, store: records });
  const imagesReady = createImages(imageOption);
  const limitStore = defineLimitStore(rateLimitOption);
  const limits = sharedLimiter(records, s.rateLimiter(), undefined, limitStore);
  // How stale visitors' content may be. Editors always read the latest.
  const publicAge = cacheMs ?? ([storageConfig, storageConfig.media].some((c) => c?.type === 's3') ? 5000 : 0);
  const base = basePath.replace(/\/+$/, '');
  const adminUrl = defineAdminPath(adminPath, base);
  const branding = defineBranding(brandingOption, seo);

  const routes = [];
  /*
   * access is a role (or null for public routes), or { role, tokens, scope, quiet }:
   * - tokens: true lets API tokens use the route. Routes are closed to tokens unless they say so.
   * - scope: { page: i } or { collection: i } names the URL parameter that a scoped person must have access to;
   *   { collection: i, item: j } an item of that collection, { collection: i, create: true } adding one to it;
   *   { upload: true } adding a file, { media: i } changing or removing the file with that id.
   */
  const route = (method, pattern, access, fn) => {
    const {
      role = null,
      tokens = false,
      scope,
      quiet,
      crossSite = false,
    } = access !== null && typeof access === 'object' ? access : { role: access };
    // crossSite: another site's page posts here (the SAML answer). Such a route never sees a session.
    if (crossSite && role) throw new TypeError('A route other sites post to cannot need a session');
    routes.push({ method, pattern, re: new RegExp(`^/api${pattern}$`), role, tokens, scope, quiet, crossSite, fn });
  };
  // Accounts, passwords and sessions exist only with built-in logins.
  const builtIn = (...args) => {
    if (!auth) route(...args);
  };

  const ctx = {
    limitStore,
    route,
    builtIn,
    storage,
    records,
    limits,
    hooks,
    collections,
    seo,
    languages,
    sso,
    ssoConfig,
    auth,
    mail,
    signIn,
    origin,
    base,
    adminUrl,
    branding,
    secureCookies,
    maxUploadBytes,
    binDays: defineBin(binOption),
    searchOption: defineSearch(searchOption, collections),
    commentsOption: defineComments(commentsOption, collections),
    maintenanceOption,
    notFoundLogOption,
    uploadTypes: checkUploadTypes(uploadTypes),
    passwordRules: s.passwordRules(passwords),
    updateCheck: !!updateCheck,
    customCode: defineCustomCode(customCodeOption),
    breakpoints,
    publicAge,
    imagesReady,
    richText,
    richOpts,
    mcpOption,
    auditOption,
    pagesOption,
    // What the code sets, shown (never changed) on the Settings screen. No secrets: only kinds, names and on/off.
    codeSettings: {
      siteUrl: seo?.siteUrl ?? null,
      siteName: seo?.siteName ?? null,
      origin: origin ?? null,
      basePath: base,
      dashboard: adminUrl,
      storage: storageConfig.type ?? 'file',
      mediaStorage: storageConfig.media?.type ?? null,
      languages: languages ? languages.all : null,
      collections: [...collections.values()].filter((c) => c.name !== PAGES).map((c) => c.label ?? c.name),
      pages: !!pagesOption,
      uploadTypes: [...uploadTypes],
      maxUploadBytes,
      signIn: auth ? 'site' : 'built-in',
      singleSignOn: ssoConfig?.label ?? null,
      passwordRules: auth ? null : s.passwordRules(passwords).hint,
      signInMethods: [...signIn],
      mail: mail?.kind ?? null,
      passwordResetEmail: !!mail && signIn.has('password'),
      hostedMcp: !!mcpOption,
      breakpoints,
      customCode: customCodeOption === false ? 'off' : customCodeOption?.approval ? 'needs approval' : 'on',
      webhooks: Array.isArray(webhookConfig) ? webhookConfig.length : 0,
      secureCookies,
      trustProxy,
      branding: {
        name: branding.name ?? null,
        color: branding.color ?? null,
        logo: branding.logo ?? null,
        message: branding.message ?? null,
      },
    },
  };
  for (const setup of [
    setupBundle,
    setupSessions,
    setupSignIn,
    setupSeo,
    setupDocuments,
    setupUsers,
    setupItems,
    setupMedia,
    setupHosted,
    setupHidden,
    setupPages,
    setupSettings,
    setupOverview,
    setupCode,
    setupForms,
    setupBin,
    setupArchives,
    setupWordPress,
    setupSiteSearch,
    setupSynced,
    setupComments,
    setupNotFound,
    setupStarters,
  ])
    Object.assign(ctx, setup(ctx));
  ctx.handle = handle;

  // The browser files, read once. config.js carries this site's settings. Built-in logins set a hint cookie; with
  // host logins the browser has to ask.
  const assets = createAssets(STATIC, {
    async prepare(path, body) {
      if (path !== '/client/config.js') return body;
      if (auth) body = body.replace('const ALWAYS_CHECK = false;', 'const ALWAYS_CHECK = true;');
      if (languages)
        body = body.replace(
          'const LANGUAGES = null;',
          `const LANGUAGES = ${JSON.stringify({ default: languages.default, all: languages.all })};`,
        );
      return body
        .replace('const WIDTHS = [];', `const WIDTHS = ${JSON.stringify((await imagesReady)?.widths ?? [])};`)
        .replace('const BREAKPOINTS = { phone: 640, tablet: 1024 };', `const BREAKPOINTS = ${JSON.stringify(ctx.breakpoints)};`);
    },
  });

  ctx.assetVersion = () => assets.version();

  async function serve(req, url, ip, context) {
    const path = url.pathname.slice(base.length);
    const hosted = await ctx.serveHosted(req, url, ip, path);
    if (hosted) return hosted;
    if (req.method === 'GET' && assets.has(path)) return assets.serve(req, url, path);
    const media = await ctx.serveMedia(req, url, path);
    if (media) return media;
    for (const r of routes) {
      const match = r.method === req.method && r.re.exec(path);
      if (!match) continue;
      // CSRF: every state change must come from this origin, and signed-in ones need the token.
      const mutating = req.method !== 'GET';
      if (mutating && !r.crossSite && req.headers.get('origin') !== (origin ?? url.origin))
        throw new HttpError(403, 'Cross-origin request refused');
      // Public content needs no session lookup.
      const user =
        r.crossSite || path === '/api/content' || path.startsWith('/api/public/') || path.startsWith('/api/form/')
          ? null
          : auth
            ? await ctx.externalSession(req, context)
            : await ctx.session(req, ip);
      if (r.role) {
        if (!user) throw new HttpError(401, 'Please sign in');
        if (RANK[user.role] < RANK[r.role]) throw new HttpError(403, `Your role (${user.role}) cannot do this`);
        if (user.cap === 'read' && mutating) throw new HttpError(403, 'This token is read-only');
        // Tokens only reach routes that allow them (never sign-out, passwords, tokens, 2FA, export, adding people...).
        if (user.tokenId && !r.tokens) throw new HttpError(403, 'Not available to API tokens');
        const sent = req.headers.get('x-csrf-token');
        if (mutating && !s.sameSecret(sent, user.csrf) && !s.sameSecret(sent, user.csrfPrevious))
          throw new HttpError(403, 'Session check failed. Reload the page.');
      }
      let params;
      try {
        params = match.slice(1).map(decodeURIComponent);
      } catch {
        throw new HttpError(400, 'Bad URL');
      }
      if (r.scope && user?.scope && user.role !== 'admin') {
        if (r.scope.page !== undefined && !allowsPage(user.scope, params[r.scope.page]))
          throw new HttpError(403, 'You do not have access to this page content');
        if (r.scope.collection !== undefined && !allowsCollection(user.scope, params[r.scope.collection]))
          throw new HttpError(403, 'You do not have access to this collection');
        const name = params[r.scope.collection];
        if (r.scope.item !== undefined && limitsItems(user.scope, name)) {
          const id = params[r.scope.item];
          // Only well-formed ids name an item; anything else is not one of theirs either.
          const row = /^[a-f0-9]{24}$/.test(id) ? await records.read(itemPath(name, id)) : null;
          if (!allowsItem(user.scope, name, id, row, ownerOf(user))) throw new HttpError(403, 'You do not have access to this item');
        }
        if (r.scope.create && !allowsNewItem(user.scope, name))
          throw new HttpError(403, 'Your access is limited to some items here, so you cannot add new ones');
        if (r.scope.upload && !allowsUpload(user.scope)) throw new HttpError(403, 'Your access does not include uploading files');
        if (r.scope.media !== undefined) {
          const id = params[r.scope.media];
          const meta = /^[\w-]+$/.test(id) ? await records.read(`meta/${id}.json`) : null;
          if (!allowsMedia(user.scope, meta, user.id)) throw new HttpError(403, 'You can only change files you uploaded');
        }
      }
      const response = await r.fn({ req, url, user, ip, params });
      if (mutating && user && response.status < 400 && !r.quiet) await ctx.audit(user, ip, `${req.method} ${r.pattern}`, params);
      return response;
    }
    throw new HttpError(404, 'Not found');
  }

  /** The dashboard page, at adminUrl. */
  let adminHtml;
  async function adminPage() {
    // Uploads to an S3-compatible bucket go straight from the browser to the bucket.
    const connect = storage.presignOrigin ? `connect-src 'self' ${storage.presignOrigin}; ` : '';
    const headers = {
      ...BASE_HEADERS,
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': `default-src 'self'; ${connect}img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; ${richText?.embeds ? 'frame-src https://www.youtube-nocookie.com https://player.vimeo.com; ' : ''}object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
    };
    adminHtml ??= Promise.all([
      readFile(ADMIN_HTML, 'utf8'),
      assets.version(),
      assets.graph('/client/admin/main.js'),
      assets.graph('/client/admin/app.js'),
    ]).then(([html, v, start, app]) =>
      html
        .replaceAll('__BASE__', base)
        .replace('/admin.css"', `/admin.css?v=${v}"`)
        .replace('/client/admin/main.js"', `/client/admin/main.js?v=${v}"`)
        // The dashboard's modules, asked for at once (the app's are only imported after the session check).
        .replace(
          '</head>',
          `${[...new Set([...start, ...app])].map((p) => `<link rel="modulepreload" href="${base}${p}">`).join('\n')}\n</head>`,
        ),
    );
    const html = await adminHtml.catch((e) => {
      adminHtml = undefined;
      throw e;
    });
    return new Response(html, { headers });
  }

  /** Web-standard handler. Returns null for URLs outside basePath. */
  let warnedIp = false;
  async function handle(req, { ip, context } = {}) {
    const url = new URL(req.url);
    hooks.nudge();
    ctx.purgeSoon();
    ip = s.clientAddress(req.headers, ip, trustProxy);
    if (ip === 'unknown' && !warnedIp && req.method === 'POST' && /\/(api\/(login|password|sso)|oauth\/)/.test(url.pathname)) {
      warnedIp = true;
      console.warn(
        '[contentment] No visitor address: all visitors share one sign-in limit. Pass { ip } to handle(), or set trustProxy behind a proxy.',
      );
    }
    // /sitemap.xml, and the sitemaps it lists when the site has more addresses than one may hold (/sitemap-posts-2.xml).
    const sitemapPart = /^\/sitemap-([a-z][a-z0-9_-]{0,39}-\d{1,5})\.xml$/.exec(url.pathname)?.[1];
    const wantsSitemap = seo && req.method === 'GET' && (url.pathname === '/sitemap.xml' || !!sitemapPart);
    // A collection's RSS or Atom feed (the feed option).
    if (seo && req.method === 'GET' && /\.(xml|atom)$/.test(url.pathname) && !url.pathname.startsWith(`${base}/`)) {
      try {
        const feed = await ctx.feedAt(url.pathname);
        if (feed) {
          // Only the ETag decides a 304: an item taken off the feed changes it without making anything newer.
          const headers = {
            ...BASE_HEADERS,
            'content-type': feed.type,
            'cache-control': 'public, max-age=600',
            'last-modified': new Date(feed.updated).toUTCString(),
          };
          return checkable(req, feed.body, { headers });
        }
      } catch (e) {
        console.error('[contentment] could not build a feed:', e);
        return json({ error: 'Something went wrong' }, 500);
      }
    }
    const discovery = ctx.wellKnown(req, url);
    if (discovery) return discovery;
    // The dashboard answers at adminUrl and at each of its screens below it (/cms/admin/media, /cms/admin/news/<id>):
    // only the screens' own names, so a site's other addresses under a custom adminPath stay the site's.
    const screen =
      url.pathname.startsWith(`${adminUrl}/`) && /^\/(_?[a-z][a-z0-9_-]*)(\/[\w-]+)?\/?$/.exec(url.pathname.slice(adminUrl.length));
    const wantsAdmin =
      req.method === 'GET' &&
      (url.pathname === adminUrl || (!!screen && (SCREENS.has(screen[1].replace(/^_/, '')) || collections.has(screen[1]))));
    if (!wantsSitemap && !wantsAdmin && !url.pathname.startsWith(base + '/')) {
      // Any other address may be one of the site's pages hidden from the dashboard, or one Contentment serves itself
      // (the pages option); otherwise the site answers.
      try {
        const file = await ctx.siteFile(req, url);
        if (file) return file;
        const signedIn = async () => (auth ? await ctx.externalSession(req, context) : await ctx.session(req, ip));
        const closed = await ctx.maintenanceResponse(req, url, signedIn);
        if (closed) return closed;
        const hidden = await ctx.hiddenResponse(req, url, signedIn);
        if (hidden) return hidden;
        return (await ctx.servePage(req, url)) ?? (await ctx.serveArchive(req, url)) ?? (await ctx.serveSearch(req, url, ip));
      } catch (e) {
        console.error('[contentment] could not show a page:', e);
        return null;
      }
    }
    try {
      if (wantsAdmin) return await adminPage();
      if (wantsSitemap) {
        const xml = await ctx.sitemap(sitemapPart ?? null);
        // A numbered sitemap the site does not have (yet) is the site's own address.
        if (xml === null) return null;
        return new Response(xml, {
          headers: { ...BASE_HEADERS, 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' },
        });
      }
      return await serve(req, url, ip, context);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error('[contentment]', e);
      return json({ error: 'Something went wrong' }, 500);
    }
  }

  const checkStorage = async () => {
    await storage.verify();
    await storage.list('users/');
  };
  // Releases database connections, for scripts and graceful shutdown.
  // Scheduled publications and kept webhook retries are checked every 30 seconds while the process runs (the timer
  // does not keep it alive), on requests, and whenever the host calls sendDue() (for serverless hosts, from a cron job).
  const ticker = hooks.active ? setInterval(() => hooks.nudge(), 30_000) : null;
  ticker?.unref?.();
  const close = async () => {
    if (ticker) clearInterval(ticker);
    hooks.stop();
    await hooks.settle();
    await ctx.settleSweep();
    await ctx.settleBin();
    await ctx.flushNotFound();
    await records.close();
    await storage.close?.();
  };
  return {
    handle,
    getContent: ctx.getContent,
    findPage: ctx.findPage,
    isHidden: ctx.isHidden,
    find: ctx.find,
    findBySlug: ctx.findBySlug,
    /** A nested collection's published items as a tree: [{ ...item, children }]. */
    tree: (name, options, mode) => ctx.tree(name, options, mode),
    reindex: ctx.reindexAll,
    renderPage: ctx.renderPage,
    metadata: ctx.metadata,
    headTags: ctx.headTags,
    /** Custom CSS and code snippets for an address: { head, bodyStart, bodyEnd }, for pages that do not use renderPage. */
    siteCode: (url, options) => ctx.siteCode(url, options),
    /** A form's HTML for pages that do not use renderPage ('' when there is no such form). Every value in it is escaped. */
    formHtml: (slug) => ctx.formMarkup(slug),
    /** Switches every code snippet off at once (they are kept). */
    disableCode: () => ctx.disableCode(),
    sitemap: ctx.sitemap,
    /** A collection's feed at a site address ('/feed/posts.xml', '/fr/feed/posts.atom'): { body, type } or null. */
    feed: (path) => ctx.feedAt(path),
    /** A taxonomy's archive page at an address ('/category/news', page 2): { term, items, total, page, pages, prev, next } or null. */
    archive: (path, options) => ctx.archive(path, options),
    /** A taxonomy's published terms, each with url and count (its published items). */
    terms: (name, options) => ctx.terms(name, options),
    /** Visitor search (the search option): published pages and items matching every word, best first. */
    searchSite: (q, options) => ctx.searchSite(q, options),
    /** The published synced blocks by name, for sectionsHtml(value, { synced }). */
    syncedBlocks: (options) => ctx.syncedBlocks(options),
    /** Notes that a visitor asked for an address that does not exist (for the 404 log on the Redirects screen). */
    notFound: (url) => ctx.noteNotFound(url),
    /** Maintenance or coming-soon mode: the 503 page for this request, or null when the site is open to it. */
    maintenanceResponse: (request, { ip, context } = {}) =>
      ctx.maintenanceResponse(request, new URL(request.url), async () =>
        auth ? await ctx.externalSession(request, context) : await ctx.session(request, s.clientAddress(request.headers, ip, trustProxy)),
      ),
    /** Visitor comments: the approved comments and the comment form for an item, as HTML (every value escaped). */
    commentsHtml: (collection, slug, options) => ctx.commentsHtml(collection, slug, options),
    createUser: ctx.createUser,
    checkStorage,
    exportBundle: ctx.exportBundle,
    importBundle: ctx.importBundle,
    /** Imports a WordPress site: importWordPress({ xml } | { url }, { as, collection, fields, publish, dryRun, uploads }). */
    importWordPress: (source, options) => ctx.importWordPress(source, options),
    entries: ctx.entries,
    userCount: ctx.userCount,
    redirect: ctx.redirectFor,
    languages,
    /** Where phone, tablet and desktop begin, in pixels (the breakpoints option). */
    breakpoints: ctx.breakpoints,
    settleWebhooks: () => hooks.settle(),
    /** Sends what is due now: events for scheduled publications that have gone live, and webhook retries. Resolves to how many publications were announced. */
    sendDue: () => hooks.sendDue(),
    previewOk: ctx.previewOk,
    imagesEnabled: async () => !!(await imagesReady),
    setPassword: ctx.setPassword,
    /** Checks the activity log's chain: { ok, signed, entries, unchained, head, problems }. */
    verifyAudit: () => ctx.verifyAudit(),
    /** What new passwords need, in words (the passwords option). */
    passwordHint: ctx.passwordRules.hint,
    /** The ways in built-in logins offer (the signIn option): password, email, passkey. */
    signInMethods: [...signIn],
    resetTotp: ctx.resetTotp,
    /** Removes every passkey of an account (when someone loses their devices). Resolves to how many there were. */
    resetPasskeys: (email) => ctx.resetPasskeys(email),
    close,
    basePath: base,
    adminPath: adminUrl,
  };
}

/**
 * Where the dashboard lives: basePath + /admin unless adminPath names another address. Any path on the site will do,
 * as long as it is not one Contentment already answers.
 */
function defineAdminPath(adminPath, base) {
  if (adminPath === undefined) return `${base}/admin`;
  const p = typeof adminPath === 'string' ? adminPath.replace(/\/+$/, '') : '';
  const taken = ['/api', '/media', '/oauth', '/mcp', ...Object.keys(STATIC)].some((x) => p === base + x || p.startsWith(`${base + x}/`));
  if (
    !/^(\/[\w.~-]+)+$/.test(p) ||
    p.length > 200 ||
    taken ||
    p === base ||
    ['/sitemap.xml', '/robots.txt'].includes(p) ||
    p.startsWith('/.well-known')
  )
    throw new TypeError(`adminPath must be an address such as /editor or ${base}/team that Contentment does not already use`);
  return p;
}

/** How the sign-in screen and dashboard look: the site's name, a logo, an accent colour and a short message. */
function defineBranding(option, seo) {
  if (option !== undefined && (option === null || typeof option !== 'object'))
    throw new TypeError('branding is an object: { name, logo, color, message }');
  const { name, logo, color, message } = option ?? {};
  const text = (v, max, what) => {
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || v.length > max) throw new TypeError(`branding.${what} must be text of at most ${max} characters`);
    return v.trim() || undefined;
  };
  const safe = (u) => {
    try {
      return typeof u === 'string' && !!u.trim() && s.safeUrl(u) === u.trim();
    } catch {
      return false;
    }
  };
  if (logo !== undefined && !safe(logo))
    throw new TypeError('branding.logo must be an https:// address or a path on this site, such as /logo.svg');
  if (color !== undefined && !/^#[0-9a-f]{6}$/i.test(color)) throw new TypeError('branding.color must be a colour like #2f5bea');
  return {
    name: text(name, 80, 'name') ?? (typeof seo?.siteName === 'string' ? seo.siteName.slice(0, 80) : undefined),
    logo: logo?.trim(),
    color: color?.toLowerCase(),
    message: text(message, 300, 'message'),
  };
}
