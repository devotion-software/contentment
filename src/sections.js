/*
 * Page sections: a list of blocks (text, picture, columns, button, quote, divider, hand-written HTML) that editors add, reorder and
 * remove on the page. Values are cleaned by cleanValue('sections') before they are stored; this turns them into HTML.
 * Class names start with cms- so sites can style them; /cms/sections.css gives a plain default.
 */
import { EMBED_SANDBOX } from './embeds.js';
import { escapeHtml } from './seo.js';
import { onClasses } from './sizes.js';
import { cleanFocus } from './security.js';

/** The CSS that keeps a picture's focal point in view when it is cropped to fit, or '' without one. Numbers only. */
export function focusCss(focus) {
  const f = cleanFocus(focus);
  return f ? `object-position: ${f.x}% ${f.y}%` : '';
}

/** A file's size for people: 1.4 MB, 320 KB. */
export const fileSize = (n) =>
  typeof n !== 'number' ? '' : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

export const SECTION_TYPES = [
  'text',
  'image',
  'columns',
  'button',
  'quote',
  'divider',
  'html',
  'form',
  'gallery',
  'table',
  'accordion',
  'file',
  'embed',
  'synced',
];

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
    case 'gallery': {
      const pics = b.images
        .filter((i) => i.src)
        .map(
          (i) =>
            `<figure><img src="${escapeHtml(i.src)}" alt="${escapeHtml(i.alt)}"${focusCss(i.focus) ? ` style="${focusCss(i.focus)}"` : ''} loading="lazy">${
              i.caption ? `<figcaption>${escapeHtml(i.caption)}</figcaption>` : ''
            }</figure>`,
        )
        .join('');
      if (!pics) return '';
      // A slider scrolls sideways (no script): it takes keyboard focus so it can be scrolled with the arrow keys.
      return b.layout === 'slider'
        ? `<div class="cms-block cms-gallery cms-gallery-slider" role="group" aria-label="Pictures" tabindex="0">${pics}</div>`
        : `<div class="cms-block cms-gallery cms-gallery-grid cms-gallery-cols-${b.columns}">${pics}</div>`;
    }
    case 'table': {
      const [first, ...rest] = b.rows;
      const cells = (r, tag) =>
        `<tr>${r.map((c) => `<${tag}${tag === 'th' ? ' scope="col"' : ''}>${escapeHtml(c)}</${tag}>`).join('')}</tr>`;
      const head = b.header ? `<thead>${cells(first, 'th')}</thead>` : '';
      const body = (b.header ? rest : b.rows).map((r) => cells(r, 'td')).join('');
      return `<div class="cms-block cms-table"><table>${b.caption ? `<caption>${escapeHtml(b.caption)}</caption>` : ''}${head}<tbody>${body}</tbody></table></div>`;
    }
    case 'accordion':
      return `<div class="cms-block cms-accordion"${b.faq ? ' data-cms-faq' : ''}>${b.items
        .map((x) => `<details><summary>${escapeHtml(x.question)}</summary><div class="cms-answer">${x.answer}</div></details>`)
        .join('')}</div>`;
    case 'file': {
      const about = [b.kind, fileSize(b.size)].filter(Boolean).join(', ');
      return `<p class="cms-block cms-file"><a class="cms-file-link" href="${escapeHtml(b.href)}" download>${escapeHtml(b.label || b.href.split('/').pop())}</a>${
        about ? ` <span class="cms-file-about">(${escapeHtml(about)})</span>` : ''
      }</p>`;
    }
    case 'embed': {
      const shape = b.height ? `height: ${Number(b.height)}px` : `aspect-ratio: ${b.ratio === '4 / 3' ? '4 / 3' : '16 / 9'}`;
      return `<div class="cms-block cms-embed cms-embed-${escapeHtml(b.provider)}" style="${shape}"><iframe src="${escapeHtml(b.src)}" title="${escapeHtml(
        b.title || 'Embedded content',
      )}" loading="lazy" allow="fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" sandbox="${EMBED_SANDBOX}"></iframe></div>`;
    }
    default:
      return '';
  }
}
