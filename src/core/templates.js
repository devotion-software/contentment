// Page templates for pages Contentment builds itself (archives, search): HTML, a file, or a function, with one
// element marked by a slot attribute where its content goes.
import { readFileSync } from 'node:fs';

const defaultTemplate = (base, slot) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title></title>
<style>
  body { margin: 0; font: 17px/1.6 system-ui, sans-serif; color: #1d232b; background: #fff; }
  main { max-width: 760px; margin: 0 auto; padding: 48px 20px 80px; }
  h1 { font-size: clamp(30px, 5vw, 44px); line-height: 1.15; margin: 0 0 24px; }
  .cms-archive, .cms-search-results { list-style: none; padding: 0; } .cms-archive li, .cms-search-results li { margin: 0 0 18px; }
  .cms-search-results p { margin: 4px 0 0; color: #4a5361; }
  .cms-search-form { display: flex; gap: 8px; margin: 0 0 24px; } .cms-search-form input { flex: 1; font: inherit; padding: 8px 10px; }
  .cms-pager { display: flex; gap: 16px; align-items: center; margin-top: 32px; }
</style>
<script src="${base}/client.js" defer></script>
</head>
<body>
<main ${slot}></main>
</body>
</html>`;

/** A function giving the template's HTML. what names the option in errors ('archive.template'). */
export function loadTemplate(t, base, slot, what) {
  if (t === undefined) return () => defaultTemplate(base, slot);
  if (typeof t === 'function') return t;
  if (typeof t !== 'string' && !(t instanceof URL))
    throw new TypeError(`${what} must be HTML, a path or file URL of an HTML file, or a function`);
  const html = typeof t === 'string' && t.includes('<') ? t : readFileSync(t, 'utf8');
  if (!html.includes(slot)) throw new TypeError(`${what} needs an element with ${slot}`);
  return () => html;
}
