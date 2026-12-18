/*
 * Contentment browser client (/cms/client.js), the one script a site includes. It loads the modules that show
 * published content to visitors and, only for people signed in who can edit, click-to-edit (client/page/main.js).
 */
(() => {
  'use strict';
  // The dashboard loads its own modules.
  if (document.documentElement.hasAttribute('data-cms-admin')) return;
  // Where the CMS lives. currentScript is missing when loaded as a module or added by another script: then a
  // data-cms-base attribute on <html> or the script tag says it, else the default /cms.
  const BASE = (() => {
    const tag = document.currentScript ?? document.querySelector('script[src$="/client.js"], script[src*="/client.js?"]');
    const given = document.documentElement.dataset.cmsBase ?? tag?.dataset.cmsBase;
    if (given) return given.replace(/\/$/, '');
    return tag?.src ? new URL('.', tag.src).pathname.replace(/\/$/, '') : '/cms';
  })();
  // The modules main.js imports (filled in by the server): asked for together instead of one level at a time.
  const PRELOAD = [];
  for (const path of PRELOAD) {
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = BASE + path;
    document.head.append(link);
  }
  import(`${BASE}/client/page/main.js`).catch((e) => console.warn('[contentment]', e.message));
})();
