// The Forms screen: forms built here (put on pages with data-cms-form) and their responses.
import { role, view } from './access.js';
import { hashFor, leaveOk, mark, open, remember, setCount } from './app.js';
import { ago, badge, guard, head, input, listOf, row, toast } from './base.js';
import { setUnsavedChanges } from './items.js';
import { api } from '../shared/api.js';
import { BASE } from '../shared/env.js';
import { button, confirmBox, el, field, modal } from '../shared/ui.js';

// ---- Forms: built here, put on pages with data-cms-form, and their responses ---------------------------------------
export const FIELD_KINDS = {
  text: 'Short answer',
  textarea: 'Long answer',
  email: 'Email address',
  tel: 'Phone number',
  number: 'Number',
  date: 'Date',
  url: 'Web address',
  select: 'Drop-down list',
  radio: 'One choice (buttons)',
  checkboxes: 'Several choices (tick boxes)',
  checkbox: 'One tick box (e.g. consent)',
  file: 'File (picture, PDF or text)',
  heading: 'Heading and text (nothing to fill in)',
};
export const WITH_CHOICES = new Set(['select', 'radio', 'checkboxes']);
/** A field name from its label: "Your email" becomes your_email. */
export const nameFrom = (label, taken) => {
  let base =
    String(label)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^(\d|cms)/, 'f_$1')
      .slice(0, 36) || 'field';
  if (!/^[a-z]/.test(base)) base = `f_${base}`;
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}_${i}`;
  return name;
};
export const slugFrom = (name) =>
  String(name)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
/** What a response says, for a list: its first few answers. */
export const answerText = (f, v) =>
  v === undefined || v === null
    ? ''
    : v.file
      ? `${v.name} (${Math.max(1, Math.round(v.size / 1024))} KB)`
      : Array.isArray(v)
        ? v.join(', ')
        : f?.type === 'checkbox'
          ? v
            ? 'Yes'
            : 'No'
          : String(v);
const FILE_KINDS = { images: 'Pictures (PNG, JPEG, GIF, WebP)', pdf: 'PDFs', text: 'Text files (.txt, .csv, .md)' };
/** Kinds of field another one can be shown or hidden by. */
const CONTROLS = new Set(['select', 'radio', 'checkboxes', 'checkbox']);

export async function formsList() {
  const forms = await api('/forms');
  setCount(
    'Forms',
    forms.reduce((n, f) => n + (f.unseen ?? 0), 0),
  );
  return [
    head(
      'Forms',
      'Forms visitors fill in on your pages, such as contact, volunteering or event sign-up forms.',
      button(
        'New form',
        guard(() => openForm(null)),
        'primary',
      ),
    ),
    listOf(
      forms.map((f) =>
        row({
          title: f.name,
          badges: [f.closed ? badge('Closed', 'muted') : null, f.unseen ? badge(`${f.unseen} new`, 'warn') : null],
          meta: [
            `data-cms-form="${f.slug}"`,
            f.readable ? `${f.total} ${f.total === 1 ? 'response' : 'responses'}` : 'Responses: publishers and the people it names',
            f.updatedAt ? `Changed ${ago(f.updatedAt)}` : null,
          ],
          actions: [
            f.readable
              ? button(
                  'Responses',
                  guard(() => openForm(f.id, 'responses')),
                )
              : null,
            button(
              'Edit',
              guard(() => openForm(f.id, 'build')),
            ),
          ],
        }),
      ),
      'No forms yet. Choose New form to build the first one.',
    ),
  ];
}

/** One form: its responses, or the builder (a new form, or one this person cannot read the responses of, opens there). */
export async function openForm(id, tab, { push = true } = {}) {
  if (!(await leaveOk())) return false;
  mark('Forms');
  remember(`${hashFor('Forms')}/${id ?? 'new'}`, push);
  const form = id ? await api(`/forms/${id}`) : null;
  const wanted = tab ?? (form?.readable ? 'responses' : 'build');
  view.replaceChildren(...(wanted === 'responses' && form?.readable ? await responsesView(form) : formBuilder(form)));
  scrollTo(0, 0);
  return true;
}

export const formTabs = (form, current) =>
  form
    ? el(
        'div',
        { className: 'seg form-tabs', role: 'group', ariaLabel: 'Show' },
        ...[form.readable ? ['responses', 'Responses'] : null, ['build', 'Build the form']].filter(Boolean).map(([t, label]) => {
          const b = button(
            label,
            guard(() => openForm(form.id, t, { push: false })),
          );
          b.setAttribute('aria-pressed', String(t === current));
          return b;
        }),
      )
    : null;

export async function responsesView(form, offset = 0) {
  const got = await api(`/forms/${form.id}/responses?offset=${offset}`);
  const fields = form.fields.filter((f) => f.type !== 'heading');
  const canDelete = role !== 'editor';
  const redraw = async (o = offset) => view.replaceChildren(...(await responsesView(form, o)));
  const seen = async (body) => {
    await api(`/forms/${form.id}/responses/seen`, { method: 'POST', body, busy: false });
    api('/forms')
      .then((l) =>
        setCount(
          'Forms',
          l.reduce((n, f) => n + (f.unseen ?? 0), 0),
        ),
      )
      .catch(() => {});
  };
  const openOne = (r) =>
    guard(async () => {
      if (!r.seen) {
        await seen({ ids: [r.id] });
        r.seen = true;
      }
      const removed = await modal(`Response from ${new Date(r.at).toLocaleString()}`, (done) => [
        el(
          'dl',
          { className: 'answers' },
          ...fields.flatMap((f) => {
            const v = r.data[f.name];
            // A file is downloaded, never opened in the dashboard.
            const shown = v?.file
              ? el('a', {
                  href: `${BASE}/api/forms/${form.id}/responses/${r.id}/files/${f.name}`,
                  download: v.name,
                  textContent: answerText(f, v),
                })
              : answerText(f, v) || '—';
            return [el('dt', { textContent: f.label }), el('dd', {}, shown)];
          }),
        ),
        r.page ? el('p', { className: 'muted small', textContent: `Sent from ${r.page}` }) : null,
        el(
          'div',
          { className: 'row' },
          canDelete
            ? button(
                'Delete',
                async () => {
                  if (!(await confirmBox('Delete this response? It cannot be brought back.', 'Delete'))) return;
                  await api(`/forms/${form.id}/responses/${r.id}`, { method: 'DELETE' });
                  done(true);
                },
                'danger',
              )
            : null,
          button('Close', () => done(null), 'primary'),
        ),
      ]);
      if (removed) toast('Response deleted.');
      await redraw();
    });
  const summary = (r) =>
    fields
      .map((f) => answerText(f, r.data[f.name]))
      .filter(Boolean)
      .slice(0, 3)
      .join(' · ');
  const page = (label, o) =>
    button(
      label,
      guard(() => redraw(o)),
    );
  return [
    head(
      form.name,
      got.total
        ? `${got.total} ${got.total === 1 ? 'response' : 'responses'}${got.unseen ? `, ${got.unseen} new to you` : ''}`
        : 'No responses yet.',
      got.unseen
        ? button(
            'Mark all as seen',
            guard(async () => (await seen({ all: true }), redraw())),
          )
        : null,
      got.total
        ? el('a', {
            className: 'button',
            href: `${BASE}/api/forms/${form.id}/responses.csv`,
            textContent: 'Download spreadsheet',
            download: '',
          })
        : null,
      canDelete && got.total
        ? button(
            'Delete all…',
            guard(async () => {
              if (!(await confirmBox(`Delete all ${got.total} responses to "${form.name}"? They cannot be brought back.`, 'Delete all')))
                return;
              await api(`/forms/${form.id}/responses`, { method: 'DELETE' });
              toast('Responses deleted.');
              await redraw(0);
            }),
            'danger',
          )
        : null,
    ),
    formTabs(form, 'responses'),
    form.retentionDays
      ? el('p', { className: 'muted small', textContent: `Responses are deleted ${form.retentionDays} days after they are sent.` })
      : null,
    listOf(
      got.items.map((r) =>
        row({
          title: summary(r) || 'Response',
          badges: [r.seen ? null : badge('New', 'warn')],
          meta: [ago(r.at), r.page],
          actions: [button('Open', openOne(r))],
        }),
      ),
      'Nothing has been sent yet. Put the form on a page (Build the form tells you how) and responses appear here.',
    ),
    got.total > got.items.length
      ? el(
          'div',
          { className: 'pager' },
          el('span', { textContent: `${offset + 1}–${offset + got.items.length} of ${got.total}` }),
          el(
            'div',
            { className: 'actions' },
            offset > 0 ? page('Previous', Math.max(0, offset - 50)) : null,
            offset + got.items.length < got.total ? page('Next', offset + 50) : null,
          ),
        )
      : null,
  ].filter(Boolean);
}

export function formBuilder(form) {
  const manage = form ? form.manage : role !== 'editor';
  const v = form
    ? structuredClone(form)
    : {
        name: '',
        slug: '',
        fields: [
          { type: 'text', label: 'Your name', name: 'name', required: true },
          { type: 'email', label: 'Email address', name: 'email', required: true },
          { type: 'textarea', label: 'Message', name: 'message', required: true },
        ],
        submitLabel: 'Send',
        successMessage: 'Thank you. Your message has been sent.',
        closed: false,
        notify: [],
        notifyFull: false,
        viewers: [],
        retentionDays: null,
      };
  // Names typed by hand are kept; the others follow the label.
  const ownName = new WeakSet(form ? v.fields : []);
  let slugOwn = !!form;
  const first = JSON.stringify(v);
  setUnsavedChanges(() => JSON.stringify(v) !== first);

  const name = input({ value: v.name, required: true, maxLength: 100, placeholder: 'e.g. Contact us' });
  const slug = input({ value: v.slug, required: true, maxLength: 60, placeholder: 'contact', pattern: '[a-z0-9][a-z0-9-]*' });
  const snippet = el('code', { className: 'snippet-line' });
  const showSnippet = () => (snippet.textContent = `<form data-cms-form="${v.slug || 'short-name'}"></form>`);
  name.oninput = () => {
    v.name = name.value;
    if (!slugOwn) slug.value = v.slug = slugFrom(name.value);
    showSnippet();
  };
  slug.oninput = () => {
    slugOwn = true;
    v.slug = slug.value.trim().toLowerCase();
    showSnippet();
  };
  showSnippet();
  const submitLabel = input({ value: v.submitLabel, maxLength: 60 });
  submitLabel.oninput = () => (v.submitLabel = submitLabel.value);
  const success = el('textarea', { value: v.successMessage, rows: 2, maxLength: 1000 });
  success.oninput = () => (v.successMessage = success.value);
  const closed = input({ type: 'checkbox', checked: v.closed });
  const closedMessage = el('textarea', { value: v.closedMessage ?? '', rows: 2, maxLength: 500, placeholder: 'This form is closed.' });
  closedMessage.oninput = () => (v.closedMessage = closedMessage.value);
  const closedBox = field('Shown instead of the form', closedMessage);
  closedBox.hidden = !v.closed;
  closed.onchange = () => {
    v.closed = closed.checked;
    closedBox.hidden = !closed.checked;
  };

  // The fields, one card each.
  const box = el('div', { className: 'form-fields' });
  const draw = () => {
    box.replaceChildren(
      ...v.fields.map((f, i) => {
        const taken = () => new Set(v.fields.filter((x) => x !== f).map((x) => x.name));
        const kind = el('select', { ariaLabel: 'Kind' });
        kind.append(...Object.entries(FIELD_KINDS).map(([t, l]) => el('option', { value: t, textContent: l, selected: f.type === t })));
        kind.onchange = () => {
          f.type = kind.value;
          if (WITH_CHOICES.has(f.type) && !f.options?.length) f.options = ['First choice', 'Second choice'];
          draw();
        };
        const label = input({ value: f.label, maxLength: 200, required: true, ariaLabel: f.type === 'heading' ? 'Heading' : 'Question' });
        const fname = input({ value: f.name, maxLength: 40, className: 'mono', ariaLabel: 'Name in the spreadsheet' });
        label.oninput = () => {
          f.label = label.value;
          if (!ownName.has(f)) fname.value = f.name = nameFrom(label.value, taken());
        };
        fname.oninput = () => {
          ownName.add(f);
          f.name = fname.value.trim();
        };
        const help = el('textarea', { value: f.help ?? '', rows: f.type === 'heading' ? 3 : 1, maxLength: 500 });
        help.oninput = () => (f.help = help.value);
        const check = (prop, text) => {
          const b = input({ type: 'checkbox', checked: !!f[prop] });
          b.onchange = () => (b.checked ? (f[prop] = true) : delete f[prop]);
          return el('label', { className: 'check' }, b, text);
        };
        const half = input({ type: 'checkbox', checked: f.width === 'half' });
        half.onchange = () => (half.checked ? (f.width = 'half') : delete f.width);
        const extras = [];
        if (['text', 'textarea', 'email', 'tel', 'url', 'number'].includes(f.type)) {
          const ph = input({ value: f.placeholder ?? '', maxLength: 100 });
          ph.oninput = () => (f.placeholder = ph.value);
          extras.push(field('Example shown inside the box (optional)', ph));
        }
        if (['text', 'textarea'].includes(f.type)) {
          const max = input({
            type: 'number',
            min: 1,
            max: f.type === 'text' ? 1000 : 10000,
            value: f.maxLength ?? (f.type === 'text' ? 200 : 5000),
          });
          max.oninput = () => (f.maxLength = Number(max.value) || undefined);
          extras.push(field('Longest answer (characters)', max));
        }
        if (f.type === 'number') {
          const num = (k) => {
            const x = input({ type: 'number', step: 'any', value: f[k] ?? '' });
            x.oninput = () => (x.value === '' ? delete f[k] : (f[k] = Number(x.value)));
            return x;
          };
          extras.push(field('Smallest (optional)', num('min')), field('Largest (optional)', num('max')));
        }
        if (f.type === 'file') {
          f.accept ??= ['images', 'pdf'];
          f.maxMb ??= 5;
          const kinds = Object.entries(FILE_KINDS).map(([g, l]) => {
            const b = input({ type: 'checkbox', checked: f.accept.includes(g) });
            b.onchange = () => (f.accept = Object.keys(FILE_KINDS).filter((k) => (k === g ? b.checked : f.accept.includes(k))));
            return el('label', { className: 'check' }, b, l);
          });
          const mb = input({ type: 'number', min: 1, max: 100, value: f.maxMb });
          mb.oninput = () => (f.maxMb = Number(mb.value) || undefined);
          extras.push(
            el('fieldset', { className: 'plain' }, el('legend', { textContent: 'Files it takes' }), ...kinds),
            field('Largest file (MB)', mb),
          );
        }
        // Shown only after some answer to a choice or tick box above it.
        const controls = v.fields.slice(0, i).filter((x) => CONTROLS.has(x.type));
        if (controls.length || f.showIf) {
          const on = el('select', { ariaLabel: 'Show this field' });
          on.append(
            el('option', { value: '', textContent: 'Always' }),
            ...controls.map((x) =>
              el('option', { value: x.name, textContent: `Only when "${x.label}" is…`, selected: f.showIf?.field === x.name }),
            ),
          );
          const answers = el('div', { className: 'row wrap' });
          const drawAnswers = () => {
            const c = controls.find((x) => x.name === f.showIf?.field);
            answers.hidden = !c;
            if (!c) return answers.replaceChildren();
            const choices =
              c.type === 'checkbox'
                ? [
                    ['yes', 'Ticked'],
                    ['no', 'Not ticked'],
                  ]
                : (c.options ?? []).map((o) => [o, o]);
            answers.replaceChildren(
              ...choices.map(([value, text]) => {
                const b = input({ type: 'checkbox', checked: f.showIf.values.includes(value) });
                b.onchange = () =>
                  (f.showIf.values = choices.map(([x]) => x).filter((x) => (x === value ? b.checked : f.showIf.values.includes(x))));
                return el('label', { className: 'check' }, b, text);
              }),
            );
          };
          on.onchange = () => {
            if (!on.value) delete f.showIf;
            else f.showIf = { field: on.value, values: [] };
            drawAnswers();
          };
          drawAnswers();
          extras.push(field('Show this field', on), answers);
        }
        if (WITH_CHOICES.has(f.type)) {
          const opts = el('textarea', { value: (f.options ?? []).join('\n'), rows: Math.min(8, (f.options?.length ?? 2) + 1) });
          opts.oninput = () =>
            (f.options = opts.value
              .split('\n')
              .map((o) => o.trim())
              .filter(Boolean));
          extras.push(field('Choices, one per line', opts));
        }
        const move = (d) => () => {
          v.fields.splice(i + d, 0, ...v.fields.splice(i, 1));
          draw();
        };
        const up = button('↑', move(-1));
        up.disabled = i === 0;
        up.ariaLabel = `Move ${f.label || 'field'} up`;
        const down = button('↓', move(1));
        down.disabled = i === v.fields.length - 1;
        down.ariaLabel = `Move ${f.label || 'field'} down`;
        const remove = button(
          'Remove',
          () => {
            v.fields.splice(i, 1);
            draw();
          },
          'danger',
        );
        return el(
          'section',
          { className: 'card form-field' },
          el(
            'div',
            { className: 'snippet-head' },
            el('strong', { textContent: `${i + 1}.` }),
            kind,
            el('span', { className: 'row' }, up, down, remove),
          ),
          el(
            'div',
            { className: 'stack two' },
            field(f.type === 'heading' ? 'Heading' : f.type === 'checkbox' ? 'Text beside the box' : 'Question', label),
            f.type === 'heading' ? null : field('Name in the spreadsheet', fname),
          ),
          field(f.type === 'heading' ? 'Text under it (optional)' : 'Help shown under it (optional)', help),
          ...extras,
          f.type === 'heading'
            ? null
            : el(
                'div',
                { className: 'row' },
                check('required', f.type === 'checkbox' ? 'Must be ticked' : 'Must be filled in'),
                el('label', { className: 'check' }, half, 'Half width (two side by side)'),
              ),
        );
      }),
    );
  };
  draw();
  const addKind = el('select', { ariaLabel: 'Kind of field to add' });
  addKind.append(...Object.entries(FIELD_KINDS).map(([t, l]) => el('option', { value: t, textContent: l })));
  const add = button(
    'Add field',
    () => {
      const type = addKind.value;
      const label = type === 'heading' ? 'Heading' : FIELD_KINDS[type].replace(/ \(.*\)$/, '');
      const f = { type, label, name: nameFrom(label, new Set(v.fields.map((x) => x.name))) };
      if (WITH_CHOICES.has(type)) f.options = ['First choice', 'Second choice'];
      v.fields.push(f);
      draw();
      // Its question is selected, so typing replaces the placeholder text.
      const q = box.lastElementChild?.querySelector('input');
      q?.focus();
      q?.select();
    },
    'primary',
  );

  // Who hears about responses, who reads them, and how long they are kept: publishers and admins.
  const lines = (list) => (list ?? []).join('\n');
  const toList = (text) =>
    text
      .split(/[\s,;]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  const notify = el('textarea', { value: lines(v.notify), rows: 2, placeholder: 'office@example.org', disabled: !manage });
  notify.oninput = () => (v.notify = toList(notify.value));
  const full = input({ type: 'checkbox', checked: v.notifyFull, disabled: !manage });
  full.onchange = () => (v.notifyFull = full.checked);
  const viewers = el('textarea', { value: lines(v.viewers), rows: 2, placeholder: 'volunteers@example.org', disabled: !manage });
  viewers.oninput = () => (v.viewers = toList(viewers.value));
  const keep = el('select', { disabled: !manage });
  const KEEP = [
    ['', 'Until someone deletes them'],
    ['30', '30 days'],
    ['90', '90 days'],
    ['180', '6 months'],
    ['365', 'A year'],
    ['730', 'Two years'],
  ];
  if (v.retentionDays && !KEEP.some(([d]) => Number(d) === v.retentionDays))
    KEEP.push([String(v.retentionDays), `${v.retentionDays} days`]);
  keep.append(...KEEP.map(([d, l]) => el('option', { value: d, textContent: l, selected: String(v.retentionDays ?? '') === d })));
  keep.onchange = () => (v.retentionDays = keep.value ? Number(keep.value) : null);
  const responsesCard = el(
    'section',
    { className: 'card' },
    el('h3', { textContent: 'Responses' }),
    manage
      ? null
      : el('p', {
          className: 'hint',
          textContent: 'Only publishers and admins can change these, as responses hold people’s personal details.',
        }),
    field('Email these addresses when someone fills it in (one per line)', notify),
    form && !form.mail ? el('p', { className: 'hint', textContent: 'This site cannot send email yet: it needs the mail option.' }) : null,
    el(
      'label',
      { className: 'check' },
      full,
      'Put the answers in the email (otherwise it only says there is a new response, with a link here: email is less private than the dashboard)',
    ),
    field('Keep responses', keep),
    field('Who else can read the responses (email addresses, one per line; publishers and admins always can)', viewers),
  );

  const save = guard(async () => {
    const body = { ...v, ...(form && { rev: v.rev }) };
    const saved = form ? await api(`/forms/${form.id}`, { method: 'PUT', body }) : await api('/forms', { method: 'POST', body });
    setUnsavedChanges(() => false);
    toast(form ? 'Form saved. Pages show the new version now.' : 'Form made. Put it on a page to start collecting responses.');
    await openForm(saved.id, 'build', { push: !form });
  });
  const remove =
    form && role !== 'editor'
      ? button(
          'Delete form…',
          guard(async () => {
            if (!(await confirmBox(`Delete "${form.name}" and all its responses? They cannot be brought back.`, 'Delete'))) return;
            await api(`/forms/${form.id}`, { method: 'DELETE' });
            setUnsavedChanges(() => false);
            toast('Form deleted.');
            await open('Forms');
          }),
          'danger',
        )
      : null;
  return [
    head(
      form ? form.name : 'New form',
      form ? 'Changes show on your pages as soon as you save.' : 'Build the form, then put it on a page.',
      remove,
      button(form ? 'Save' : 'Make the form', save, 'primary'),
    ),
    formTabs(form, 'build'),
    el(
      'section',
      { className: 'card' },
      el('h3', { textContent: 'About this form' }),
      el('div', { className: 'stack two' }, field('Name', name), field('Short name (used on pages)', slug)),
      el('div', { className: 'stack two' }, field('Button label', submitLabel), field('Thank-you message', success)),
      el('label', { className: 'check' }, closed, 'Closed: stop taking responses'),
      closedBox,
    ),
    el('h2', { className: 'section-title', textContent: 'Fields' }),
    box,
    el('div', { className: 'row add-field' }, addKind, add),
    responsesCard,
    el(
      'section',
      { className: 'card' },
      el('h3', { textContent: 'Put it on a page' }),
      el('p', {
        textContent:
          'Editors: on a page with a sections area, open it in editing mode and add a Form block. Developers: add this where the form goes (it works without JavaScript too):',
      }),
      snippet,
    ),
  ].filter(Boolean);
}
