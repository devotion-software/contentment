// Forms built on the dashboard's Forms screen: <form data-cms-form="contact">.
import { sectionsStyle } from './content.js';
import { BASE } from '../shared/env.js';
import { el } from '../shared/ui.js';

// ---- Forms built on the dashboard's Forms screen: <form data-cms-form="contact"> ----------------------------------
export const formsDone = new WeakSet();
export async function showForms() {
  for (const box of document.querySelectorAll('[data-cms-form]')) {
    if (formsDone.has(box)) continue;
    formsDone.add(box);
    const slug = box.dataset.cmsForm;
    if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(slug ?? '')) continue;
    let form = box.matches('form.cms-form') ? box : box.querySelector(':scope > form.cms-form');
    if (form) formsDone.add(form);
    // A fresh start time for the spam check (the page may have been cached), and the form itself if the server did not draw it.
    const got = await fetch(`${BASE}/api/form/${slug}`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!got) continue;
    sectionsStyle();
    if (!form) {
      // Built by the server's formHtml, which escapes every value: the same HTML the server puts in pages.
      const t = document.createElement('template');
      t.innerHTML = got.html;
      form = t.content.firstElementChild;
      if (!form) continue;
      formsDone.add(form);
      if (box.tagName === 'FORM') {
        for (const a of ['id', 'aria-label', 'aria-labelledby']) if (box.hasAttribute(a)) form.setAttribute(a, box.getAttribute(a));
        box.replaceWith(form);
      } else box.replaceChildren(form);
    }
    const started = form.querySelector('input[name="cms_t"]');
    if (started) started.value = got.started;
    form.addEventListener('submit', (e) => sendForm(e, form, slug));
  }
}
export async function sendForm(e, form, slug) {
  e.preventDefault();
  const submit = form.querySelector('.cms-form-submit');
  const status = form.querySelector('.cms-form-status');
  if (submit?.disabled) return;
  const body = {};
  for (const [k, v] of new FormData(form)) body[k] = Object.hasOwn(body, k) ? [].concat(body[k], v) : v;
  body.cms_page = location.pathname + location.search;
  for (const p of form.querySelectorAll('.cms-error')) {
    p.hidden = true;
    p.textContent = '';
  }
  for (const x of form.querySelectorAll('[aria-invalid]')) x.removeAttribute('aria-invalid');
  if (submit) submit.disabled = true;
  if (status) status.textContent = 'Sending…';
  try {
    const r = await fetch(form.getAttribute('action'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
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
