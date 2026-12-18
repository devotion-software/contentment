// Forms built on the dashboard's Forms screen: <form data-cms-form="contact">.
import { sectionsStyle } from './content.js';
import { BASE } from '../shared/env.js';
import { el } from '../shared/dom.js';

// ---- Forms built on the dashboard's Forms screen: <form data-cms-form="contact"> ----------------------------------
export const formsDone = new WeakSet();
// A start time the server drew less than this long ago is used as it is (it stays valid for 30 days).
const FRESH_MS = 24 * 60 * 60 * 1000;
const freshStart = (input) => {
  const at = parseInt(String(input?.value ?? '').split('.')[0], 36);
  return Number.isFinite(at) && Date.now() - at < FRESH_MS;
};

export async function showForms() {
  const boxes = [...document.querySelectorAll('[data-cms-form]')].filter((box) => !formsDone.has(box));
  for (const box of boxes) formsDone.add(box);
  // Every form on the page at once.
  await Promise.all(boxes.map((box) => showForm(box)));
}

async function showForm(box) {
  const slug = box.dataset.cmsForm;
  if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(slug ?? '')) return;
  let form = box.matches('form.cms-form') ? box : box.querySelector(':scope > form.cms-form');
  if (form) formsDone.add(form);
  // The form itself if the server did not draw it, and a fresh start time for the spam check if the one it drew
  // is old (the page may have been cached). A form the server drew just now needs nothing.
  const got =
    form && freshStart(form.querySelector('input[name="cms_t"]'))
      ? {}
      : await fetch(`${BASE}/api/form/${slug}`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
  if (!got) return;
  sectionsStyle();
  if (!form) {
    // Built by the server's formHtml, which escapes every value: the same HTML the server puts in pages.
    const t = document.createElement('template');
    t.innerHTML = got.html;
    form = t.content.firstElementChild;
    if (!form) return;
    formsDone.add(form);
    if (box.tagName === 'FORM') {
      for (const a of ['id', 'aria-label', 'aria-labelledby']) if (box.hasAttribute(a)) form.setAttribute(a, box.getAttribute(a));
      box.replaceWith(form);
    } else box.replaceChildren(form);
  }
  const started = form.querySelector('input[name="cms_t"]');
  if (started && got.started) started.value = got.started;
  form.addEventListener('submit', (e) => sendForm(e, form, slug));
  // Fields shown only after some answer follow the answers as they change.
  const follow = () => applyConditions(form);
  form.addEventListener('change', follow);
  form.addEventListener('input', follow);
  follow();
}

/** The answer a field holds now, as the server compares it: choices as written, a single tick box as "yes" or "no". */
function answerOf(form, name) {
  const inputs = [...form.elements].filter((x) => x.name === name && !x.disabled);
  if (!inputs.length) return [];
  if (inputs.length === 1 && inputs[0].type === 'checkbox' && inputs[0].value === 'on') return [inputs[0].checked ? 'yes' : 'no'];
  if (inputs[0].tagName === 'SELECT') return inputs[0].value ? [inputs[0].value] : [];
  return inputs.filter((x) => x.checked).map((x) => x.value);
}
/**
 * Shows the fields whose condition is met and hides the rest, in order (a field that depends on a hidden one is hidden).
 * Hidden fields are disabled, so they are neither checked by the browser nor sent.
 */
export function applyConditions(form) {
  for (const box of form.querySelectorAll('[data-cms-show-if]')) {
    let cond;
    try {
      cond = JSON.parse(box.dataset.cmsShowIf);
    } catch {
      continue;
    }
    const on = answerOf(form, cond.field).some((v) => cond.values.includes(v));
    box.hidden = !on;
    box.style.display = on ? '' : 'none'; // even where the site's own styles set display on fields
    for (const x of box.querySelectorAll('input, select, textarea')) {
      x.disabled = !on;
      if (x.hasAttribute('data-cms-required')) x.required = on;
    }
  }
}
export async function sendForm(e, form, slug) {
  e.preventDefault();
  const submit = form.querySelector('.cms-form-submit');
  const status = form.querySelector('.cms-form-status');
  if (submit?.disabled) return;
  // Files too large are caught here, before a long upload; the server checks every file again.
  for (const x of form.querySelectorAll('input[type="file"]:not(:disabled)')) {
    const max = Number(x.dataset.cmsMaxMb) * 1024 * 1024;
    const big = [...(x.files ?? [])].find((f) => max && f.size > max);
    const p = document.getElementById(`cms-${slug}-${x.name}-error`);
    if (big && p) {
      p.textContent = `Choose a file of at most ${x.dataset.cmsMaxMb} MB`;
      p.hidden = false;
      x.setAttribute('aria-invalid', 'true');
      x.focus();
      return;
    }
  }
  // A form with files is sent as it is (multipart); the rest as JSON.
  const withFiles = !!form.querySelector('input[type="file"]');
  const fd = new FormData(form);
  fd.set('cms_page', location.pathname + location.search);
  const body = {};
  for (const [k, v] of fd) body[k] = Object.hasOwn(body, k) ? [].concat(body[k], v) : v;
  for (const p of form.querySelectorAll('.cms-error')) {
    p.hidden = true;
    p.textContent = '';
  }
  for (const x of form.querySelectorAll('[aria-invalid]')) x.removeAttribute('aria-invalid');
  if (submit) submit.disabled = true;
  if (status) status.textContent = 'Sending…';
  try {
    const r = await fetch(
      form.getAttribute('action'),
      withFiles
        ? { method: 'POST', headers: { accept: 'application/json' }, body: fd }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    );
    const out = await r.json().catch(() => ({}));
    if (r.ok) {
      const done = el('p', { className: 'cms-form-done', textContent: out.message ?? 'Thank you.' });
      done.tabIndex = -1;
      form.classList.add('cms-form-sent');
      form.replaceChildren(done);
      done.focus();
      return;
    }
    let firstBad = null;
    for (const [name, message] of Object.entries(out.errors ?? {})) {
      const p = document.getElementById(`cms-${slug}-${name}-error`);
      if (p) {
        p.textContent = message;
        p.hidden = false;
      }
      for (const x of form.querySelectorAll(`[name="${CSS.escape(name)}"]`)) {
        x.setAttribute('aria-invalid', 'true');
        if (p) x.setAttribute('aria-errormessage', p.id);
        firstBad ??= x;
      }
    }
    if (status) status.textContent = out.error ?? 'It could not be sent. Please try again.';
    firstBad?.focus();
  } catch {
    if (status) status.textContent = 'It could not be sent. Check your connection and try again.';
  } finally {
    if (submit) submit.disabled = false;
  }
}
