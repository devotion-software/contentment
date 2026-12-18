/*
 * Page sections: a list of blocks (text, picture, columns, button, quote, divider, hand-written HTML) that editors add, reorder and
 * remove on the page. Values are cleaned by cleanValue('sections') before they are stored; this turns them into HTML.
 * Class names start with cms- so sites can style them; /cms/sections.css gives a plain default.
 */
import { escapeHtml } from './seo.js';
import { onClasses } from './sizes.js';
import { cleanFocus } from './security.js';

/** The CSS that keeps a picture's focal point in view when it is cropped to fit, or '' without one. Numbers only. */
export function focusCss(focus) {
  const f = cleanFocus(focus);
  return f ? `object-position: ${f.x}% ${f.y}%` : '';
}

export const SECTION_TYPES = ['text', 'image', 'columns', 'button', 'quote', 'divider', 'html', 'form', 'synced'];

/**
 * HTML for a stored (already cleaned) list of sections. Rich text in it was sanitised when it was saved.
 * synced: the published synced blocks by name ({ footer-cta: [...] }, from cms.syncedBlocks()); a synced block not in
 * it is left as an empty placeholder that renderPage and the page script fill. Synced blocks never hold others.
 */
export function sectionsHtml(blocks, { synced, inSynced = false } = {}) {
  if (!Array.isArray(blocks)) return '';
  return blocks
    .map((b) => {
      const html =
        b?.type === 'synced'
          ? inSynced
            ? ''
            : `<div class="cms-block cms-synced" data-cms-synced="${escapeHtml(b.block)}">${
                synced && Object.hasOwn(synced, b.block) ? sectionsHtml(synced[b.block], { inSynced: true }) : ''
              }</div>`
          : blockHtml(b);
      // A block for some screen sizes only: cms-show cms-on-phone… (the size rules hide it elsewhere).
      return html && Array.isArray(b.show) ? html.replace(/^<(\w+) class="/, `<$1 class="cms-show ${onClasses(b.show)} `) : html;
    })
    .join('\n');
}

function blockHtml(b) {
  switch (b?.type) {
    case 'text':
      return `<div class="cms-block cms-text">${b.html}</div>`;
    case 'image':
      if (!b.src) return '';
      return `<figure class="cms-block cms-image"><img src="${escapeHtml(b.src)}" alt="${escapeHtml(b.alt)}"${
        focusCss(b.focus) ? ` style="${focusCss(b.focus)}"` : ''
      } loading="lazy">${b.caption ? `<figcaption>${escapeHtml(b.caption)}</figcaption>` : ''}</figure>`;
    case 'columns':
      return `<div class="cms-block cms-columns cms-cols-${b.columns.length}">${b.columns
        .map((c) => `<div class="cms-column">${c}</div>`)
        .join('')}</div>`;
    case 'button':
      return b.href
        ? `<p class="cms-block cms-button"><a class="cms-button-link" href="${escapeHtml(b.href)}">${escapeHtml(b.text || b.href)}</a></p>`
        : '';
    case 'quote':
      return `<blockquote class="cms-block cms-quote"><p>${escapeHtml(b.text)}</p>${b.cite ? `<footer>${escapeHtml(b.cite)}</footer>` : ''}</blockquote>`;
    case 'divider':
      return '<hr class="cms-block cms-divider">';
    case 'html':
      return `<div class="cms-block cms-html">${b.html}</div>`;
    case 'form':
      // Filled with the form by renderPage (or cms.formHtml), and by the page script.
      return `<div class="cms-block cms-form-block" data-cms-form="${escapeHtml(b.form)}"></div>`;
    default:
      return '';
  }
}
