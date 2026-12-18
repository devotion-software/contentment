import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ORIGIN } from './helpers.js';
import { cleanForm, checkAnswers, formHtml, fillForms, responsesCsv } from '../src/forms.js';
import { scanHtml } from '../src/scan.js';
import { PNG } from './fixtures.js';

const CONTACT = {
  name: 'Contact us',
  slug: 'contact',
  fields: [
    { type: 'text', name: 'name', label: 'Your name', required: true },
    { type: 'email', name: 'email', label: 'Email', required: true },
    { type: 'select', name: 'topic', label: 'About', options: ['Adopting', 'Volunteering'] },
    { type: 'checkboxes', name: 'days', label: 'Days', options: ['Mon', 'Sat'] },
    { type: 'checkbox', name: 'ok', label: 'You may contact me', required: true },
    { type: 'textarea', name: 'message', label: 'Message' },
  ],
};
const real = Date.now;
/** Moves the clock on, as a person filling the form in would. */
const later = (t, ms = 5000) => t.mock.method(Date, 'now', () => real() + ms);

/** Sends the form as a visitor's page script would: fetch it (for the start time), then post the answers. */
async function send(cms, slug, answers, { wait = true, t, ip = '203.0.113.9', form = false } = {}) {
  const got = await (await cms.handle(new Request(`${ORIGIN}/cms/api/form/${slug}`))).json();
  if (wait) later(t);
  const body = { cms_t: got.started, ...answers };
  const res = await cms.handle(
    new Request(`${ORIGIN}/cms/api/form/${slug}`, {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        referer: `${ORIGIN}/contact`,
        'x-forwarded-for': ip,
        'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json',
      },
      body: form ? new URLSearchParams(Object.entries(body).flatMap(([k, v]) => [].concat(v).map((x) => [k, x]))) : JSON.stringify(body),
    }),
    { ip },
  );
  if (wait) t.mock.restoreAll();
  return { status: res.status, type: res.headers.get('content-type'), body: await res.text() };
}

test('form definitions are checked', () => {
  const ok = cleanForm(CONTACT);
  assert.equal(ok.submitLabel, 'Send');
  assert.deepEqual(ok.notify, []);
  assert.throws(() => cleanForm({ ...CONTACT, slug: 'Not OK!' }), /short name/);
  assert.throws(() => cleanForm({ ...CONTACT, fields: [{ type: 'text', name: 'cms_hp', label: 'x' }] }), /cannot be a field name/);
  assert.throws(() => cleanForm({ ...CONTACT, fields: [{ type: 'heading', name: 'h', label: 'Hi' }] }), /at least one field/);
  assert.throws(() => cleanForm({ ...CONTACT, fields: [{ type: 'select', name: 's', label: 'S', options: [] }] }), /at least one choice/);
  assert.throws(() => cleanForm({ ...CONTACT, fields: [...CONTACT.fields, CONTACT.fields[0]] }), /Two fields/);
  // Who is told and who reads responses: only when the person saving may set them.
  const set = { ...CONTACT, notify: ['A@x.test'], viewers: ['v@x.test'], retentionDays: 30, notifyFull: true };
  assert.deepEqual(cleanForm(set, { manage: true }).notify, ['a@x.test']);
  assert.deepEqual(cleanForm(set, { manage: false }).notify, []);
  assert.deepEqual(cleanForm(set, { manage: false, old: { notify: ['o@x.test'] } }).notify, ['o@x.test']);
  assert.throws(() => cleanForm({ ...set, notify: ['nope'] }, { manage: true }), /not an email/);
});

test('answers are checked against the form', () => {
  const form = cleanForm(CONTACT);
  const { data, errors } = checkAnswers(form, {
    name: '  Sam\u0000 ',
    email: 'sam@example.org',
    topic: 'Adopting',
    days: ['Sat', 'Mon'],
    ok: 'on',
    message: 'Hello\r\nthere',
    extra: 'ignored',
  });
  assert.deepEqual(errors, {});
  assert.deepEqual(data, {
    name: 'Sam',
    email: 'sam@example.org',
    topic: 'Adopting',
    days: ['Mon', 'Sat'],
    ok: true,
    message: 'Hello\nthere',
  });
  const bad = checkAnswers(form, { email: 'nope', topic: 'Other', days: ['Sun'] }).errors;
  assert.deepEqual(Object.keys(bad).sort(), ['days', 'email', 'name', 'ok', 'topic']);
  const n = cleanForm({
    ...CONTACT,
    fields: [
      { type: 'number', name: 'n', label: 'N', min: 1, max: 5 },
      { type: 'date', name: 'd', label: 'D' },
    ],
  });
  assert.ok(checkAnswers(n, { n: '9', d: '2026-02-30' }).errors.n);
  assert.ok(checkAnswers(n, { n: '9', d: '2026-02-30' }).errors.d);
  assert.deepEqual(checkAnswers(n, { n: '2.5', d: '2026-02-28' }).data, { n: 2.5, d: '2026-02-28' });
});

test('form HTML escapes everything, and fills pages', async () => {
  const form = { ...cleanForm({ ...CONTACT, name: '<b>', submitLabel: '"><script>' }), id: 'x' };
  form.fields[0].label = '<img src=x onerror=alert(1)>';
  const html = formHtml(form, { action: '/cms/api/form/contact', started: 'abc' });
  assert.doesNotMatch(html, /<script>|<img/);
  assert.match(html, /name="cms_hp"/);
  assert.match(html, /<input type="hidden" name="cms_t" value="abc">/);
  const page =
    '<main><form data-cms-form="contact" id="f" method="get" action="/x"></form><div data-cms-form="nope"><p>Fallback</p></div><div data-cms-form="contact" title="a>b"><p>Old</p></div></main>';
  const filled = await fillForms(page, async (slug, attrs) => (slug === 'contact' ? `<form id="${attrs.id ?? ''}">NEW</form>` : ''));
  assert.equal(
    filled,
    '<main><form id="f">NEW</form><div data-cms-form="nope"><p>Fallback</p></div><div data-cms-form="contact" title="a>b"><form id="">NEW</form></div></main>',
  );
  // Spreadsheet cells that could run as formulas are made plain text.
  const csv = responsesCsv(form, [{ at: 0, page: '/', data: { name: '=HYPERLINK("x")', days: ['Mon', 'Sat'] } }]);
  assert.match(csv, /'=HYPERLINK\(""x""\)/);
  assert.match(csv, /Mon, Sat/);
});

test('building forms: editors build, publishers decide who hears about responses and reads them', async (t) => {
  const { api, as } = await setup(t);
  const editor = await as('editor');
  const made = await editor('POST', '/forms', { ...CONTACT, notify: ['me@x.test'], viewers: ['editor@x.test'] });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  assert.deepEqual(made.data.notify, []); // editors cannot set these
  assert.equal(made.data.readable, false);
  assert.equal((await editor('POST', '/forms', CONTACT)).status, 409); // short names are unique
  const id = made.data.id;
  const pub = await api('PUT', `/forms/${id}`, { ...made.data, notify: ['office@x.test'], viewers: ['editor@x.test'], retentionDays: 30 });
  assert.equal(pub.status, 200, JSON.stringify(pub.data));
  // An editor's save keeps what the publisher set, and an editor never sees it.
  const seen = await editor('GET', `/forms/${id}`);
  assert.deepEqual(seen.data.notify, []);
  const again = await editor('PUT', `/forms/${id}`, { ...seen.data, name: 'Get in touch' });
  assert.equal(again.status, 200);
  const stored = await api('GET', `/forms/${id}`);
  assert.equal(stored.data.name, 'Get in touch');
  assert.deepEqual(stored.data.notify, ['office@x.test']);
  assert.equal(stored.data.retentionDays, 30);
  assert.equal((await editor('PUT', `/forms/${id}`, { ...seen.data })).status, 409); // stale rev
  assert.equal((await editor('DELETE', `/forms/${id}`)).status, 403);
});

test('visitors send forms: spam checks, answers checked, emails, unseen per person', async (t) => {
  const sent = [];
  const { cms, api, as } = await setup(t, { origin: ORIGIN, mail: { send: async (m) => sent.push(m) } });
  const made = await api('POST', '/forms', { ...CONTACT, notify: ['office@x.test'] });
  const id = made.data.id;
  const good = { name: 'Sam', email: 'sam@example.org', ok: 'on', days: ['Sat'] };

  // Too quick, or the hidden box filled in: told it worked, nothing kept.
  assert.equal((await send(cms, 'contact', good, { wait: false })).status, 200);
  assert.equal((await send(cms, 'contact', { ...good, cms_hp: 'http://spam' }, { t })).status, 200);
  assert.equal((await send(cms, 'contact', { ...good, cms_t: 'made.up' }, { t, wait: true })).status, 200);
  assert.equal((await api('GET', `/forms/${id}/responses`)).data.total, 0);
  assert.equal(sent.length, 0);

  // Wrong answers come back with what is wrong.
  const bad = await send(cms, 'contact', { ...good, email: 'nope' }, { t });
  assert.equal(bad.status, 400);
  assert.ok(JSON.parse(bad.body).errors.email);

  const ok = await send(cms, 'contact', good, { t });
  assert.equal(ok.status, 200, ok.body);
  assert.match(JSON.parse(ok.body).message, /Thank you/);
  // Without JavaScript: an ordinary form post gets a plain page back.
  const plain = await send(cms, 'contact', { ...good, name: 'Alex' }, { t, form: true });
  assert.equal(plain.status, 200);
  assert.match(plain.type, /text\/html/);
  assert.match(plain.body, /Back to the page/);

  const list = await api('GET', `/forms/${id}/responses`);
  assert.equal(list.data.total, 2);
  assert.equal(list.data.unseen, 2);
  assert.equal(list.data.items[1].data.name, 'Sam');
  assert.equal(list.data.items[0].page, '/contact');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sent.length, 2);
  assert.equal(sent[0].to, 'office@x.test');
  assert.doesNotMatch(sent[0].text, /sam@example\.org/); // answers stay out of email unless the form says so
  assert.match(sent[0].text, new RegExp(`/cms/admin/forms/${id}`));

  // Seen is per person.
  await api('POST', `/forms/${id}/responses/seen`, { ids: [list.data.items[0].id] });
  assert.equal((await api('GET', `/forms/${id}/responses`)).data.unseen, 1);
  const other = await as({ id: 'p2', email: 'p2@x.test', role: 'publisher' });
  assert.equal((await other('GET', `/forms/${id}/responses`)).data.unseen, 2);
  assert.deepEqual(
    (await api('GET', '/overview')).data.responses.map((r) => r.unseen),
    [1],
  );
  // Editors read responses only when the form names them.
  const editor = await as('editor');
  assert.equal((await editor('GET', `/forms/${id}/responses`)).status, 403);
  await api('PUT', `/forms/${id}`, { ...made.data, viewers: ['editor@x.test'] });
  assert.equal((await editor('GET', `/forms/${id}/responses`)).status, 200);
  assert.equal((await editor('DELETE', `/forms/${id}/responses`)).status, 403);

  const csv = await cms.handle(new Request(`${ORIGIN}/cms/api/forms/${id}/responses.csv`));
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(await csv.text(), /Sam/);

  // Closed forms take nothing.
  const current = (await api('GET', `/forms/${id}`)).data;
  await api('PUT', `/forms/${id}`, { ...current, closed: true, closedMessage: 'Back in spring.' });
  const closed = await send(cms, 'contact', good, { t });
  assert.equal(closed.status, 403);
  assert.match(closed.body, /Back in spring/);

  assert.equal((await api('DELETE', `/forms/${id}/responses`)).data.removed, 2);
  assert.equal((await api('DELETE', `/forms/${id}`)).status, 200);
  assert.equal((await api('GET', `/forms/${id}`)).status, 404);
});

test('one address can send only so many responses an hour', async (t) => {
  const { cms, api } = await setup(t);
  await api('POST', '/forms', CONTACT);
  const good = { name: 'Sam', email: 'sam@example.org', ok: 'on' };
  for (let i = 0; i < 10; i++) assert.equal((await send(cms, 'contact', good, { t, ip: '198.51.100.7' })).status, 200);
  assert.equal((await send(cms, 'contact', good, { t, ip: '198.51.100.7' })).status, 429);
  assert.equal((await send(cms, 'contact', good, { t, ip: '198.51.100.8' })).status, 200);
});

test('responses older than the form keeps them are removed', async (t) => {
  const { cms, api } = await setup(t);
  const made = await api('POST', '/forms', { ...CONTACT, retentionDays: 1 });
  await send(cms, 'contact', { name: 'Sam', email: 'sam@example.org', ok: 'on' }, { t });
  assert.equal((await api('GET', `/forms/${made.data.id}/responses`)).data.total, 1);
  t.mock.method(Date, 'now', () => real() + 2 * 86400000);
  assert.equal((await api('GET', `/forms/${made.data.id}/responses`)).data.total, 0);
});

test('pages: renderPage fills forms, sections carry a form block, the scanner checks the markup', async (t) => {
  const { cms, api } = await setup(t);
  await api('POST', '/forms', CONTACT);
  const { html } = await cms.renderPage(
    '<html><head><title>T</title></head><body><form data-cms-form="contact" class="mine"></form></body></html>',
  );
  assert.match(html, /<form class="cms-form mine" method="post" action="\/cms\/api\/form\/contact" data-cms-form="contact">/);
  assert.match(html, /name="cms_t" value="[0-9a-z]+\.[\w-]+"/);
  assert.match(await cms.formHtml('contact'), /cms-form-submit/);
  assert.equal(await cms.formHtml('nope'), '');

  const saved = await api('PUT', '/entries/about.more', { type: 'sections', value: [{ type: 'form', form: 'contact' }], rev: 0 });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal((await api('PUT', '/entries/about.x', { type: 'sections', value: [{ type: 'form', form: '' }], rev: 0 })).status, 400);
  await api('POST', '/entries/about.more/publish', { rev: saved.data.rev });
  const out = (
    await cms.renderPage(
      '<html><head><title>T</title></head><body><div data-cms="about.more" data-cms-type="sections"></div></body></html>',
    )
  ).html;
  assert.match(out, /<div class="cms-block cms-form-block" data-cms-form="contact"><form class="cms-form"/);

  const { problems } = scanHtml([
    { file: 'a.html', html: '<form data-cms-form="Bad Name"></form><p data-cms="x" data-cms-form="contact"></p>' },
  ]);
  assert.equal(problems.filter((p) => p.level === 'error').length, 2);
});

test('backups keep forms and their responses', async (t) => {
  const { cms, api } = await setup(t);
  const made = await api('POST', '/forms', { ...CONTACT, notify: ['office@x.test'] });
  await send(cms, 'contact', { name: 'Sam', email: 'sam@example.org', ok: 'on' }, { t });
  const lines = [];
  for await (const l of cms.exportBundle()) lines.push(l);
  const { cms: other, api: otherApi } = await setup(t);
  await other.importBundle(() => lines);
  const form = await otherApi('GET', `/forms/${made.data.id}`);
  assert.equal(form.data.name, 'Contact us');
  assert.deepEqual(form.data.notify, ['office@x.test']);
  const list = await otherApi('GET', `/forms/${made.data.id}/responses`);
  assert.equal(list.data.items[0].data.name, 'Sam');
});

const APPLY = {
  name: 'Volunteer',
  slug: 'volunteer',
  fields: [
    { type: 'text', name: 'name', label: 'Your name', required: true },
    { type: 'radio', name: 'role', label: 'Role', options: ['Walker', 'Driver'], required: true },
    {
      type: 'file',
      name: 'licence',
      label: 'Driving licence',
      accept: ['images', 'pdf'],
      maxMb: 1,
      required: true,
      showIf: { field: 'role', values: ['Driver'] },
    },
    { type: 'checkbox', name: 'cv_now', label: 'Send a CV now' },
    { type: 'file', name: 'cv', label: 'CV', accept: ['pdf', 'text'], showIf: { field: 'cv_now', values: ['yes'] } },
  ],
};

test('file fields and fields shown after an answer are checked when a form is saved', () => {
  const ok = cleanForm(APPLY);
  assert.deepEqual(ok.fields[2].accept, ['images', 'pdf']);
  assert.deepEqual(ok.fields[2].showIf, { field: 'role', values: ['Driver'] });
  const swap = (i, change) => ({ ...APPLY, fields: APPLY.fields.map((f, j) => (j === i ? { ...f, ...change } : f)) });
  assert.throws(() => cleanForm(swap(2, { accept: ['video'] })), /kinds of file/);
  assert.throws(() => cleanForm(swap(2, { maxMb: 500 })), /1 to 100 MB/);
  assert.throws(() => cleanForm(swap(2, { showIf: { field: 'role', values: ['Pilot'] } })), /not an answer/);
  assert.throws(() => cleanForm(swap(2, { showIf: { field: 'name', values: ['x'] } })), /choice or tick box above/);
  // Only a field above it: never itself or one further down.
  assert.throws(() => cleanForm(swap(1, { showIf: { field: 'cv_now', values: ['yes'] } })), /choice or tick box above/);
  const many = Array.from({ length: 6 }, (_, i) => ({ type: 'file', name: `f${i}`, label: `F${i}` }));
  assert.throws(() => cleanForm({ ...APPLY, fields: many }), /up to 5 files/);
  // The HTML: multipart, never "required" on a field that may be hidden, and the condition for the page script.
  const html = formHtml(ok, { action: '/x' });
  assert.match(html, /enctype="multipart\/form-data"/);
  assert.match(
    html,
    /<input type="file" id="cms-volunteer-licence" name="licence" accept="image\/png,image\/jpeg,image\/gif,image\/webp,application\/pdf" data-cms-max-mb="1" data-cms-required>/,
  );
  assert.match(html, /data-cms-show-if="\{&#34;field&#34;:&#34;role&#34;/);
});

test('answers to hidden fields are dropped, and files are known by their bytes', () => {
  const form = cleanForm(APPLY);
  // A walker need not send a licence, and one sent anyway is not kept.
  const walker = checkAnswers(form, { name: 'Sam', role: 'Walker', licence: { name: 'l.png', bytes: PNG } });
  assert.deepEqual(walker.errors, {});
  assert.equal(walker.data.licence, undefined);
  // A driver must.
  assert.deepEqual(checkAnswers(form, { name: 'Sam', role: 'Driver' }).errors, { licence: 'Please choose a file' });
  const driver = checkAnswers(form, { name: 'Sam', role: 'Driver', licence: { name: 'C:\\photos\\me.png', bytes: PNG } });
  assert.deepEqual(driver.errors, {});
  assert.equal(driver.data.licence.name, 'me.png');
  assert.equal(driver.data.licence.mime, 'image/png');
  // A page or script named like a picture is refused, as is a kind the field does not take, or a file too large.
  const html = Buffer.from('<script>alert(1)</script>');
  assert.match(
    checkAnswers(form, { name: 'S', role: 'Driver', licence: { name: 'me.png', bytes: html } }).errors.licence,
    /^Choose a picture/,
  );
  assert.ok(
    checkAnswers(form, {
      name: 'S',
      role: 'Driver',
      cv_now: 'on',
      licence: { name: 'a.png', bytes: PNG },
      cv: { name: 'cv.png', bytes: PNG },
    }).errors.cv,
  );
  const big = Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]);
  assert.match(checkAnswers(form, { name: 'S', role: 'Driver', licence: { name: 'a.png', bytes: big } }).errors.licence, /at most 1 MB/);
  // The site's own upload settings apply too: a site that takes no PDFs takes none in forms.
  const pdf = Buffer.from('%PDF-1.4\n%%EOF');
  assert.ok(
    checkAnswers(form, { name: 'S', role: 'Driver', licence: { name: 'l.pdf', bytes: pdf } }, { uploadTypes: new Set(['images']) }).errors
      .licence,
  );
});

test('files sent with a form are kept privately, downloaded by those who read responses, and go with backups', async (t) => {
  const { cms, api, as } = await setup(t);
  const made = await api('POST', '/forms', APPLY);
  assert.equal(made.status, 201, JSON.stringify(made.data));
  const id = made.data.id;
  const post = async (fields, files = {}, { js = true } = {}) => {
    const got = await (await cms.handle(new Request(`${ORIGIN}/cms/api/form/volunteer`))).json();
    later(t);
    const fd = new FormData();
    fd.set('cms_t', got.started);
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    for (const [k, [name, bytes]] of Object.entries(files)) fd.set(k, new Blob([bytes]), name);
    const res = await cms.handle(
      new Request(`${ORIGIN}/cms/api/form/volunteer`, {
        method: 'POST',
        headers: { origin: ORIGIN, ...(js && { accept: 'application/json' }) },
        body: fd,
      }),
      { ip: '203.0.113.20' },
    );
    t.mock.restoreAll();
    return { status: res.status, type: res.headers.get('content-type'), body: await res.text() };
  };
  const bad = await post({ name: 'Sam', role: 'Driver' }, { licence: ['me.png', Buffer.from('MZ not a picture')] });
  assert.equal(bad.status, 400);
  assert.ok(JSON.parse(bad.body).errors.licence);
  const ok = await post({ name: 'Sam', role: 'Driver' }, { licence: ['me.png', PNG] });
  assert.equal(ok.status, 200, ok.body);
  // Without the page script, the visitor gets a page.
  const plain = await post({ name: 'Ali', role: 'Walker' }, {}, { js: false });
  assert.equal(plain.status, 200);
  assert.match(plain.type, /text\/html/);

  const list = await api('GET', `/forms/${id}/responses`);
  const r = list.data.items.find((x) => x.data.name === 'Sam');
  assert.equal(r.data.licence.mime, 'image/png');
  assert.equal(r.data.licence.bytes, undefined);
  // Never in the media library, and never served to visitors.
  assert.equal((await api('GET', '/media')).data.length, 0);
  const url = `/forms/${id}/responses/${r.id}/files/licence`;
  const file = await cms.handle(new Request(`${ORIGIN}/cms/api${url}`, { headers: { origin: ORIGIN } }));
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-disposition'), /^attachment; filename="me.png"/);
  assert.match(file.headers.get('content-security-policy'), /sandbox/);
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(
    Buffer.from(await file.arrayBuffer())
      .subarray(0, 8)
      .equals(PNG.subarray(0, 8)),
  );
  // Editors the form does not name cannot read it.
  assert.equal((await (await as('editor'))('GET', url)).status, 403);
  assert.equal((await api('GET', `/forms/${id}/responses/${r.id}/files/name`)).status, 404);

  // Backups carry the file with its response.
  const lines = [];
  for await (const l of cms.exportBundle()) lines.push(l);
  assert.ok(lines.some((l) => l.includes('"k":"formfiles/')));
  const { cms: other, api: otherApi } = await setup(t);
  await other.importBundle(() => lines);
  const copy = await other.handle(new Request(`${ORIGIN}/cms/api${url}`, { headers: { origin: ORIGIN } }));
  assert.equal(copy.status, 200);
  assert.equal((await otherApi('GET', `/forms/${id}/responses`)).data.total, 2);

  // Deleting the response deletes its file.
  assert.equal((await api('DELETE', `/forms/${id}/responses/${r.id}`)).status, 200);
  assert.equal((await api('GET', url)).status, 404);
  const left = await cms.handle(new Request(`${ORIGIN}/cms/api/form/volunteer`));
  assert.equal(left.status, 200);
});
