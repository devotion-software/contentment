// The search and sharing settings of a page.
import { pickImage } from './pickers.js';
import { button, el, field, modal } from './ui.js';

export const emptySeo = () => ({ title: '', description: '', image: { src: '', alt: '' }, noindex: false });
export function editSeo(current, heading) {
  const v = { ...emptySeo(), ...current };
  let image = v.image;
  return modal(heading, (done) => {
    const counted = (input, ideal) => {
      const count = el('small');
      const show = () => {
        count.textContent = `${input.value.length} characters (aim for under ${ideal})`;
      };
      input.addEventListener('input', show);
      show();
      return el('div', {}, input, count);
    };
    const title = el('input', { value: v.title, maxLength: 200 });
    const description = el('textarea', { value: v.description, rows: 3, maxLength: 500 });
    const noindex = el('input', { type: 'checkbox', checked: v.noindex, style: 'display:inline;width:auto;margin-right:6px' });
    const chosen = el('small', { textContent: ' ' + (image.src || 'none') });
    const choose = button('Choose social image', async () => {
      const next = await pickImage(image);
      if (next) {
        image = next;
        chosen.textContent = ' ' + (next.src || 'none');
      }
    });
    return [
      field('Page title', counted(title, 60)),
      field('Description', counted(description, 160)),
      el('div', {}, choose, chosen),
      el('label', {}, noindex, 'Hide this page from search engines'),
      el(
        'div',
        { className: 'row' },
        button('Cancel', () => done(null)),
        button(
          'Save draft',
          () => done({ title: title.value, description: description.value, image, noindex: noindex.checked }),
          'primary',
        ),
      ),
    ];
  });
}
/** Mirrors the server's rule for which paths can hold settings. */
export function seoKey(path) {
  const p = path.length > 1 ? path.replace(/\/+$/, '') || '/' : path;
  const key = `seo:${p.slice(1).replaceAll('/', ':')}`;
  return /^\/[a-zA-Z0-9._/-]*$/.test(p) && key.length <= 128 ? key : null;
}
