// Phone and tablet versions of page content. Editors give a text, link or picture its own version for phones or
// tablets in editing mode (the Desktop / Tablet / Phone switch); content["key@phone"] holds it. These helpers draw every
// version, like Contentment's own server rendering, and the rules Contentment adds to <head> (headTags) show the right
// one on each screen. Without versions, components render as before.

const SIZES = ['phone', 'tablet'];

/** [{ classes, value }] for each version of a key, or null when it has none. The desktop one shows on sizes without their own. */
export function versions(content, key, type, fallback) {
  const own = SIZES.filter((s) => content?.[`${key}@${s}`]?.type === type);
  if (!own.length) return null;
  const desktop = content?.[key]?.type === type ? content[key].value : fallback;
  const on = (sizes) => sizes.map((s) => `cms-on-${s}`).join(' ');
  return [
    { classes: on(['desktop', ...SIZES.filter((s) => !own.includes(s))]), value: desktop },
    ...own.map((s) => ({ classes: on([s]), value: content[`${key}@${s}`].value })),
  ];
}

/** <source> entries for a picture's phone and tablet versions: [{ media, srcset }]. */
export function pictureSources(content, key, breakpoints) {
  const media = {
    phone: `(max-width: ${breakpoints.phone - 0.02}px)`,
    tablet: `(min-width: ${breakpoints.phone}px) and (max-width: ${breakpoints.tablet - 0.02}px)`,
  };
  return SIZES.filter((s) => content?.[`${key}@${s}`]?.type === 'image' && content[`${key}@${s}`].value.src).map((s) => ({
    media: media[s],
    srcset: content[`${key}@${s}`].value.src,
  }));
}
