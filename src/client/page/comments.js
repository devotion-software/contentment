// Visitor comments on a page: drawn here where the server did not (data-cms-comments without data-cms-rendered), and
// sent without leaving the page. Everything shown is text, never HTML.
import { api } from '../shared/api.js';
import { el } from '../shared/dom.js';

const done = new WeakSet();

/** The item's slug: data-cms-slug, ?slug=, or the last part of the address. */
const slugOf = (box) =>
  box.dataset.cmsSlug || new URLSearchParams(location.search).get('slug') || location.pathname.replace(/\/+$/, '').split('/').pop();

function draw(box, got) {
  const list = got.comments.map((c) =>
    el(
      'li',
      { className: 'cms-comment', id: `comment-${c.id}` },
      el(
        'p',
        { className: 'cms-comment-meta' },
        el('strong', { className: 'cms-comment-name', textContent: c.name }),
        ' ',
        el('time', { dateTime: new Date(c.at).toISOString(), textContent: new Date(c.at).toISOString().slice(0, 10) }),
      ),
      el('p', { className: 'cms-comment-text', textContent: c.text }),
    ),
  );
  const field = (label, input) => el('p', { className: 'cms-field' }, el('label', {}, label, input));
  const hp = el(
    'div',
    { className: 'cms-hp', ariaHidden: 'true' },
    el('label', {}, 'Leave this empty ', el('input', { type: 'text', name: 'cms_hp', tabIndex: -1, autocomplete: 'off' })),
  );
  hp.style.cssText = 'position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden';
  const form = el(
    'form',
    { className: 'cms-comment-form', method: 'post', action: got.action },
    field('Name ', el('input', { name: 'name', required: true, maxLength: 80, autocomplete: 'name' })),
    field('Email (not shown) ', el('input', { name: 'email', type: 'email', required: true, maxLength: 200, autocomplete: 'email' })),
    field('Comment ', el('textarea', { name: 'text', required: true, rows: 5 })),
    hp,
    el('input', { type: 'hidden', name: 'cms_t', value: got.started }),
    el('p', {}, el('button', { type: 'submit', className: 'cms-form-submit', textContent: 'Post comment' })),
    el('p', { className: 'cms-form-status', role: 'status' }),
    got.moderation ? el('p', { className: 'cms-help', textContent: 'Comments appear once they have been approved.' }) : null,
  );
  box.replaceChildren(
    el('p', { className: 'cms-comments-count', textContent: list.length === 1 ? '1 comment' : `${list.length} comments` }),
    list.length ? el('ol', { className: 'cms-comments' }, ...list) : '',
    form,
  );
}

/** Sends a comment form with the page script, so the visitor stays on the page. */
function wire(form) {
  if (done.has(form)) return;
  done.add(form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = form.querySelector('.cms-form-status');
    const send = form.querySelector('button[type=submit]');
    const body = Object.fromEntries(new FormData(form));
    // The page to come back to, without a preview link's secret.
    const here = new URL(location.href);
    here.searchParams.delete('cms-preview');
    body.cms_page = here.pathname + here.search;
    send.disabled = true;
    try {
      const r = await fetch(form.action, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
      });
      const got = await r.json().catch(() => ({}));
      status.textContent = got.message || got.error || 'Something went wrong. Please try again.';
      if (r.ok) form.querySelector('textarea[name=text]').value = '';
    } catch {
      status.textContent = 'The comment could not be sent. Check your connection and try again.';
    } finally {
      send.disabled = false;
    }
  });
}

export async function showComments() {
  for (const box of document.querySelectorAll('[data-cms-comments]')) {
    if (!done.has(box) && !box.hasAttribute('data-cms-rendered')) {
      done.add(box);
      const name = box.dataset.cmsComments;
      const slug = slugOf(box);
      if (!/^[a-z][a-z0-9_-]*$/.test(name) || !/^[a-z0-9-]+$/.test(slug ?? '')) continue;
      try {
        draw(box, await api(`/comments/${name}/${slug}`));
      } catch {
        continue; // comments are off here, or there is no such item
      }
    }
    for (const form of box.querySelectorAll('form.cms-comment-form')) wire(form);
  }
}
