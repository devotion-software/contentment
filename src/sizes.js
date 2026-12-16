/*
 * Screen sizes: phone, tablet and desktop. Desktop is what a key holds; "key@phone" and "key@tablet" hold what those
 * sizes show instead (after the language: "key@fr@phone"). A size without its own value shows the desktop one.
 * Section blocks can also be shown on some sizes only.
 */

export const SIZES = ['phone', 'tablet', 'desktop'];
/** The sizes a key can have a value of its own for (desktop is the key itself). */
export const VARIANT_SIZES = ['phone', 'tablet'];

/** breakpoints: { phone, tablet }: below `phone` pixels wide is a phone, below `tablet` a tablet, the rest desktop. */
export function defineBreakpoints(option) {
  const bp = { phone: 640, tablet: 1024, ...(option ?? {}) };
  const ok = (n) => Number.isInteger(n) && n >= 200 && n <= 4000;
  if (!ok(bp.phone) || !ok(bp.tablet) || bp.phone >= bp.tablet || Object.keys(bp).length !== 2)
    throw new TypeError('breakpoints is { phone, tablet } in pixels (200 to 4000), phone smaller than tablet');
  return bp;
}

/** Media queries for each size. */
export const mediaOf = (bp) => ({
  phone: `(max-width: ${bp.phone - 0.02}px)`,
  tablet: `(min-width: ${bp.phone}px) and (max-width: ${bp.tablet - 0.02}px)`,
  desktop: `(min-width: ${bp.tablet}px)`,
});

/** "hero@fr@phone" -> { base: "hero", lang: "fr", size: "phone" }. Unknown suffixes are left in base. */
export function splitKey(key) {
  const parts = key.split('@');
  let size = null;
  let lang = null;
  if (parts.length > 1 && VARIANT_SIZES.includes(parts.at(-1))) size = parts.pop();
  if (parts.length > 1 && /^[a-z]{2,3}$/.test(parts.at(-1))) lang = parts.pop();
  return { base: parts.join('@'), lang, size };
}

/**
 * The rules that show each size's own content and hide the rest. Pages get them with the custom CSS (siteCode):
 * .cms-size wrappers take no room of their own (display: contents); .cms-on-<size> says where one shows.
 */
export function sizesCss(bp) {
  const m = mediaOf(bp);
  return [
    '.cms-size{display:contents}',
    ...SIZES.map((s) => `@media ${m[s]}{.cms-size:not(.cms-on-${s}),.cms-block.cms-show:not(.cms-on-${s}){display:none!important}}`),
  ].join('\n');
}

/** Classes for something shown on some sizes only: "cms-on-phone cms-on-tablet". */
export const onClasses = (sizes) => sizes.map((s) => `cms-on-${s}`).join(' ');
