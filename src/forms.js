/*
 * Forms editors build in the dashboard: their definitions, the checks on what visitors send, and the HTML a form is
 * drawn with. Everything a visitor sends is data: it is checked against the form's fields, never trusted, and always
 * escaped when shown.
 */
import { parseDocument } from 'htmlparser2';
import { escapeHtml } from './seo.js';

export const FIELD_TYPES = [
  'text',
  'textarea',
  'email',
  'tel',
  'number',
  'date',
  'url',
  'select',
  'radio',
  'checkboxes',
  'checkbox',
  'heading',
];
const WITH_OPTIONS = new Set(['select', 'radio', 'checkboxes']);
// The hidden fields every form carries: a box people never see (bots fill it in) and when the form was shown.
export const HONEYPOT = 'cms_hp';
export const STARTED = 'cms_t';
const SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;
const NAME = /^[a-z][a-z0-9_]{0,39}$/;
const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/;
const DEFAULTS = { submitLabel: 'Send', successMessage: 'Thank you. Your message has been sent.' };

class FormError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}
const fail = (m) => {
  throw new FormError(m);
};
// Text with control characters removed (line breaks kept only where asked), trimmed and cut to a length.
const clean = (v, max, lines = false) =>
  String(v ?? '')
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(lines ? /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/g : /[\0-\x1f\x7f]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .slice(0, max);
const text = (v, max, what, { required = false, lines = false } = {}) => {
  if (v !== undefined && v !== null && typeof v !== 'string') fail(`${what} must be text`);
  const out = clean(v, max, lines);
  if (required && !out) fail(`${what} is missing`);
  return out;
};
const emails = (list, max, what) => {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list) || list.length > max) fail(`${what}: a list of at most ${max} email addresses`);
  const out = [...new Set(list.map((e) => text(e, 254, what).toLowerCase()))].filter(Boolean);
  for (const e of out) if (!EMAIL.test(e)) fail(`${what}: "${e}" is not an email address`);
  return out;
};

/** One field of a form, checked. */
function cleanField(f, i) {
  if (!f || typeof f !== 'object') fail(`Field ${i + 1} is not valid`);
  if (!FIELD_TYPES.includes(f.type)) fail(`Field ${i + 1} has an unknown kind`);
  const label = text(f.label, 200, `Field ${i + 1}'s label`, { required: true });
  const name = text(f.name, 40, `Field ${i + 1}'s name`, { required: true });
  if (!NAME.test(name) || name.startsWith('cms'))
    fail(`"${name}" cannot be a field name: use lower-case letters, digits and _, starting with a letter (not "cms")`);
  const out = { name, type: f.type, label };
  const help = text(f.help, 500, `${label}: help`, { lines: f.type === 'heading' });
  if (help) out.help = help;
  if (f.type === 'heading') return out;
  if (f.required === true) out.required = true;
  if (f.width === 'half') out.width = 'half';
  if (['text', 'textarea', 'email', 'tel', 'url', 'number'].includes(f.type)) {
    const p = text(f.placeholder, 100, `${label}: placeholder`);
    if (p) out.placeholder = p;
  }
  if (['text', 'textarea'].includes(f.type)) {
    const top = f.type === 'text' ? 1000 : 10000;
    const n = f.maxLength ?? (f.type === 'text' ? 200 : 5000);
    if (!Number.isInteger(n) || n < 1 || n > top) fail(`${label}: the longest answer is 1 to ${top} characters`);
    out.maxLength = n;
  }
  if (f.type === 'number') {
    for (const k of ['min', 'max'])
      if (f[k] !== undefined && f[k] !== null && f[k] !== '') {
        if (typeof f[k] !== 'number' || !Number.isFinite(f[k])) fail(`${label}: ${k === 'min' ? 'smallest' : 'largest'} must be a number`);
        out[k] = f[k];
      }
    if (out.min !== undefined && out.max !== undefined && out.min > out.max) fail(`${label}: the smallest number is above the largest`);
  }
  if (WITH_OPTIONS.has(f.type)) {
    if (!Array.isArray(f.options) || f.options.length > 100) fail(`${label}: give up to 100 choices`);
    const options = [...new Set(f.options.map((o) => text(o, 200, `${label}: choice`)))].filter(Boolean);
    if (!options.length) fail(`${label}: add at least one choice`);
    out.options = options;
  }
  return out;
}

/**
 * A form definition, checked. manage: whether the person saving may set who is told about responses, who can read them
 * and how long they are kept (publishers and admins); otherwise those come from old (or stay empty for a new form).
 */
export function cleanForm(input, { manage = false, old = null } = {}) {
  if (!input || typeof input !== 'object') fail('A form is an object');
  const slug = text(input.slug, 60, 'The form’s short name', { required: true }).toLowerCase();
  if (!SLUG.test(slug)) fail('The short name may use lower-case letters, digits and -');
  if (!Array.isArray(input.fields) || input.fields.length > 60) fail('A form has up to 60 fields');
  const fields = input.fields.map(cleanField);
  if (!fields.some((f) => f.type !== 'heading')) fail('Add at least one field to fill in');
  const names = new Set();
  for (const f of fields) {
    if (names.has(f.name)) fail(`Two fields are both called "${f.name}"`);
    names.add(f.name);
  }
  const form = {
    name: text(input.name, 100, 'The form’s name', { required: true }),
    slug,
    fields,
    submitLabel: text(input.submitLabel, 60, 'The button’s label') || DEFAULTS.submitLabel,
    successMessage: text(input.successMessage, 1000, 'The thank-you message', { lines: true }) || DEFAULTS.successMessage,
    closed: input.closed === true,
  };
  const closedMessage = text(input.closedMessage, 500, 'The closed message', { lines: true });
  if (closedMessage) form.closedMessage = closedMessage;
  const src = manage ? input : (old ?? {});
  form.notify = emails(src.notify, 10, 'Notify');
  form.notifyFull = src.notifyFull === true;
  form.viewers = emails(src.viewers, 50, 'Who can read responses');
  const days = src.retentionDays;
  if (days === undefined || days === null || days === '') form.retentionDays = null;
  else if (!Number.isInteger(days) || days < 1 || days > 3650) fail('Responses are kept for 1 to 3650 days, or until deleted');
  else form.retentionDays = days;
  return form;
}

/** What visitors may see of a form: never who is told, who reads responses, or how long they are kept. */
export const publicForm = ({ id, name, slug, fields, submitLabel, successMessage, closed, closedMessage }) => ({
  id,
  name,
  slug,
  fields,
  submitLabel,
  successMessage,
  closed,
  ...(closedMessage && { closedMessage }),
});

/**
 * Checks what a visitor sent against the form: { data, errors }. raw maps field names to a string or a list of them
 * (several ticked boxes). Unknown names are ignored; errors maps a field's name to what is wrong, in words.
 */
export function checkAnswers(form, raw) {
  const data = {};
  const errors = {};
  for (const f of form.fields) {
    if (f.type === 'heading') continue;
    let v = raw[f.name];
    if (f.type === 'checkboxes') {
      const list = (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]).map((x) => clean(x, 200));
      const picked = f.options.filter((o) => list.includes(o));
      if (picked.length !== new Set(list.filter(Boolean)).size) errors[f.name] = 'Choose from the list';
      else if (f.required && !picked.length) errors[f.name] = 'Tick at least one';
      else data[f.name] = picked;
      continue;
    }
    if (Array.isArray(v)) v = v[0];
    if (f.type === 'checkbox') {
      const on = v === true || ['on', 'true', 'yes', '1'].includes(String(v ?? '').toLowerCase());
      if (f.required && !on) errors[f.name] = 'Please tick this box';
      else data[f.name] = on;
      continue;
    }
    if (v !== undefined && v !== null && typeof v !== 'string' && typeof v !== 'number') {
      errors[f.name] = 'This answer is not valid';
      continue;
    }
    const s = clean(v, f.type === 'textarea' ? 10000 : 1000, f.type === 'textarea');
    if (!s) {
      if (f.required) errors[f.name] = 'Please fill this in';
      continue;
    }
    let bad = null;
    let value = s;
    switch (f.type) {
      case 'text':
      case 'textarea':
        if (s.length > f.maxLength) bad = `Use at most ${f.maxLength} characters`;
        break;
      case 'email':
        if (s.length > 254 || !EMAIL.test(s)) bad = 'Enter an email address, such as name@example.com';
        break;
      case 'tel':
        if (!/^\+?[0-9()\-.\s]{3,30}$/.test(s)) bad = 'Enter a phone number';
        break;
      case 'url':
        try {
          const u = new URL(s);
          if (!['http:', 'https:'].includes(u.protocol) || s.length > 1000) throw new Error();
        } catch {
          bad = 'Enter a web address starting with https://';
        }
        break;
      case 'number': {
        value = Number(s);
        if (!/^-?\d+(\.\d+)?$/.test(s) || !Number.isFinite(value)) bad = 'Enter a number';
        else if (f.min !== undefined && value < f.min) bad = `Enter ${f.min} or more`;
        else if (f.max !== undefined && value > f.max) bad = `Enter ${f.max} or less`;
        break;
      }
      case 'date': {
        const d = new Date(`${s}T12:00:00Z`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== s) bad = 'Enter a date';
        break;
      }
      case 'select':
      case 'radio':
        if (!f.options.includes(s)) bad = 'Choose from the list';
        break;
    }
    if (bad) errors[f.name] = bad;
    else data[f.name] = value;
  }
  return { data, errors };
}

/** An answer as words, for lists, emails and spreadsheets. */
export function answerText(f, v) {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) return v.join(', ');
  if (f?.type === 'checkbox') return v ? 'Yes' : 'No';
  return String(v);
}

/**
 * The HTML of a form, ready for visitors. Every value is escaped. action is where it is sent; started is the signed
 * time it was shown (the spam check), refreshed by the page script.
 */
export function formHtml(form, { action, started = '', attrs = {} }) {
  const e = escapeHtml;
  const id = (f) => `cms-${form.slug}-${f.name}`;
  const fields = form.fields.map((f) => {
    const cls = `cms-field cms-field-${f.type}${f.width === 'half' ? ' cms-half' : ''}`;
    const help = f.help ? `<p class="cms-help" id="${id(f)}-help">${e(f.help).replace(/\n/g, '<br>')}</p>` : '';
    const described = f.help ? ` aria-describedby="${id(f)}-help"` : '';
    const req = f.required ? ' required' : '';
    const star = f.required ? ' <span class="cms-required" aria-hidden="true">*</span>' : '';
    const label = `<label for="${id(f)}">${e(f.label)}${star}</label>`;
    const ph = f.placeholder ? ` placeholder="${e(f.placeholder)}"` : '';
    const error = `<p class="cms-error" id="${id(f)}-error" hidden></p>`;
    switch (f.type) {
      case 'heading':
        return `<div class="${cls}"><h3>${e(f.label)}</h3>${help}</div>`;
      case 'textarea':
        return `<div class="${cls}">${label}<textarea id="${id(f)}" name="${f.name}" rows="5" maxlength="${f.maxLength}"${ph}${req}${described}></textarea>${help}${error}</div>`;
      case 'select':
        return `<div class="${cls}">${label}<select id="${id(f)}" name="${f.name}"${req}${described}><option value="">Choose…</option>${f.options
          .map((o) => `<option>${e(o)}</option>`)
          .join('')}</select>${help}${error}</div>`;
      case 'radio':
      case 'checkboxes': {
        const kind = f.type === 'radio' ? 'radio' : 'checkbox';
        return `<fieldset class="${cls}"${described}><legend>${e(f.label)}${star}</legend>${f.options
          .map(
            (o, i) =>
              `<label class="cms-choice"><input type="${kind}" name="${f.name}" value="${e(o)}"${kind === 'radio' && f.required && i === 0 ? ' required' : ''}> ${e(o)}</label>`,
          )
          .join('')}${help}${error}</fieldset>`;
      }
      case 'checkbox':
        return `<div class="${cls}"><label class="cms-choice"><input type="checkbox" id="${id(f)}" name="${f.name}" value="on"${req}${described}> ${e(f.label)}${star}</label>${help}${error}</div>`;
      default: {
        const extra =
          f.type === 'number'
            ? `${f.min !== undefined ? ` min="${f.min}"` : ''}${f.max !== undefined ? ` max="${f.max}"` : ''} step="any"`
            : f.type === 'text'
              ? ` maxlength="${f.maxLength}"`
              : '';
        const auto = { email: ' autocomplete="email"', tel: ' autocomplete="tel"' }[f.type] ?? '';
        return `<div class="${cls}">${label}<input type="${f.type}" id="${id(f)}" name="${f.name}"${extra}${auto}${ph}${req}${described}>${help}${error}</div>`;
      }
    }
  });
  const extra = Object.entries(attrs)
    .filter(([k]) => !['method', 'action', 'class', 'data-cms-form', 'novalidate'].includes(k))
    .map(([k, v]) => ` ${k}="${e(v)}"`)
    .join('');
  const cls = ['cms-form', attrs.class].filter(Boolean).join(' ');
  const open = `<form class="${e(cls)}" method="post" action="${e(action)}" data-cms-form="${form.slug}"${extra}>`;
  if (form.closed)
    return `${open}<p class="cms-form-closed">${e(form.closedMessage || 'This form is closed.').replace(/\n/g, '<br>')}</p></form>`;
  return (
    open +
    fields.join('') +
    // People never see this box (bots fill it in); it is off screen rather than hidden, which bots skip.
    `<div class="cms-hp" aria-hidden="true" style="position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden"><label>Leave this empty <input type="text" name="${HONEYPOT}" tabindex="-1" autocomplete="off"></label></div>` +
    `<input type="hidden" name="${STARTED}" value="${e(started)}">` +
    `<p class="cms-form-actions"><button type="submit" class="cms-form-submit">${e(form.submitLabel)}</button></p>` +
    '<p class="cms-form-status" role="status" aria-live="polite"></p></form>'
  );
}

/**
 * Fills each element marked data-cms-form="<short name>" in a page with that form. A <form> element is replaced; any
 * other element gets the form inside it. Forms that do not exist are left as written (the page's own fallback).
 */
export async function fillForms(html, render) {
  if (!html.includes('data-cms-form')) return html;
  const doc = parseDocument(html, { withStartIndices: true, withEndIndices: true });
  const edits = [];
  (function walk(nodes) {
    for (const n of nodes) {
      if (n.type !== 'tag') continue;
      if (Object.hasOwn(n.attribs, 'data-cms-form')) edits.push(n);
      else if (n.children && n.name !== 'template') walk(n.children);
    }
  })(doc.children);
  let out = html;
  for (const n of edits.reverse()) {
    const isForm = n.name === 'form';
    const made = await render(n.attribs['data-cms-form'], isForm ? n.attribs : {});
    if (!made) continue;
    if (isForm) out = out.slice(0, n.startIndex) + made + out.slice(n.endIndex + 1);
    else {
      const raw = out.slice(n.startIndex, n.endIndex + 1);
      const closing = new RegExp(`</${n.name}\\s*>$`, 'i').exec(raw);
      if (!closing) continue; // no end tag of its own: leave it
      const close = n.endIndex + 1 - closing[0].length;
      // Where its content starts (a '>' inside an attribute value cannot fool this).
      const openEnd = n.children.length ? n.children[0].startIndex : close;
      out = out.slice(0, openEnd) + made + out.slice(close);
    }
  }
  return out;
}

/** A spreadsheet (CSV) of responses. Cells that a spreadsheet could take for a formula are made plain text. */
export function responsesCsv(form, list) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const fields = form.fields.filter((f) => f.type !== 'heading');
  const head = ['Sent', 'Page', ...fields.map((f) => f.label)];
  const rows = list.map((r) => [new Date(r.at).toISOString(), r.page ?? '', ...fields.map((f) => answerText(f, r.data[f.name]))]);
  return '﻿' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
