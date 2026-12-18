// The form for an item's fields, and helpers for collections.
import { guard, input, notice } from './base.js';
import { SECTION_NAMES } from './pages.js';
import { me } from './session.js';
import { api } from '../shared/api.js';
import { editLink, editSections, pickImage } from '../shared/pickers.js';
import { richTools } from '../shared/rich.js';
import { button, el, field } from '../shared/ui.js';

export const titleOf = (c, value) => String(value?.[c.titleField] ?? '') || '(untitled)';

/** A form for every field. Returns the element and a function reading its values. */
export let activeRich = null; // the rich-text box that last had the cursor
export const optionsCache = new Map();
export const optionsFor = (name) => {
  if (!optionsCache.has(name)) optionsCache.set(name, api(`/collections/${name}/options`));
  return optionsCache.get(name);
};

// Pickers and list buttons change values without typing; this tells the editor something changed.
export const changed = (node) => node.dispatchEvent(new Event('change', { bubbles: true }));

/** One control per field. Lists hold a small form per entry. Returns { box, read }. */
export function fieldsForm(fields, value, inner = false) {
  const readers = {};
  const box = el('div', inner ? { className: 'subform' } : {});
  for (const f of fields) {
    const v = value?.[f.name];
    const label = f.required ? `${f.label} *` : f.label;
    let control;
    if (f.type === 'rich') {
      const area = el('div', { className: 'rich', contentEditable: 'true', innerHTML: v ?? '' });
      area.setAttribute('role', 'textbox');
      area.ariaLabel = f.label;
      area.addEventListener('focus', () => {
        activeRich = area;
      });
      const tools = richTools(() => activeRich ?? area, {
        embeds: !!me.embeds,
        say: (t) => {
          notice.textContent = t;
        },
      });
      box.append(el('div', { className: 'field-block' }, el('span', { className: 'fieldset-label', textContent: label }), tools, area));
      readers[f.name] = () => area.innerHTML;
      continue;
    }
    if (f.type === 'sections') {
      let current = Array.isArray(v) ? v : [];
      const summary = el('span', { className: 'value' });
      const show = () => {
        const kinds = current.map((b) => SECTION_NAMES[b.type] ?? b.type);
        summary.textContent = current.length
          ? `${current.length} ${current.length === 1 ? 'block' : 'blocks'}: ${[...new Set(kinds)].join(', ')}`
          : 'Empty';
      };
      const choose = button(
        'Edit content',
        guard(async () => {
          const next = await editSections(current, { embeds: !!me.embeds, ok: 'Done' });
          if (next) {
            current = next;
            show();
            changed(summary);
          }
        }),
      );
      choose.ariaLabel = `Edit ${f.label}`;
      show();
      box.append(
        el(
          'div',
          { className: 'field-block' },
          el('span', { className: 'fieldset-label', textContent: label }),
          el('div', { className: 'picker' }, summary, choose),
        ),
      );
      readers[f.name] = () => current;
      continue;
    }
    if (f.type === 'image' || f.type === 'link') {
      let current = v ?? (f.type === 'image' ? { src: '', alt: '' } : { href: '', text: '' });
      const summary = el('span', { className: 'value' });
      const thumb = f.type === 'image' ? el('img', { className: 'thumb', alt: '' }) : null;
      const show = () => {
        summary.textContent =
          current.src || current.href
            ? f.type === 'image'
              ? current.alt || current.src
              : `${current.text || current.href} → ${current.href}`
            : 'None chosen';
        summary.title = summary.textContent;
        if (thumb) {
          thumb.hidden = !current.src;
          if (current.src) thumb.src = current.src;
          thumb.style.objectPosition = current.focus ? `${current.focus.x}% ${current.focus.y}%` : '';
        }
      };
      const choose = button(
        f.type === 'image' ? 'Choose image' : 'Edit link',
        guard(async () => {
          const next = await (f.type === 'image' ? pickImage(current, { focus: true }) : editLink(current));
          if (next) {
            current = next;
            show();
            changed(summary);
          }
        }),
      );
      choose.ariaLabel = `${f.type === 'image' ? 'Choose' : 'Edit'} ${f.label}`;
      show();
      box.append(
        el(
          'div',
          { className: 'field-block' },
          el('span', { className: 'fieldset-label', textContent: label }),
          el('div', { className: 'picker' }, thumb, summary, choose),
        ),
      );
      readers[f.name] = () => current;
      continue;
    }
    if (f.type === 'relation') {
      control = el('select', f.many ? { multiple: true, size: 6 } : {});
      if (!f.many) control.append(el('option', { value: '', textContent: '—' }));
      const chosen = new Set(f.many ? (v ?? []) : v ? [v] : []);
      let loaded = false;
      optionsFor(f.collection)
        .then((list) => {
          loaded = true;
          control.append(...list.map((o) => el('option', { value: o.id, textContent: o.title, selected: chosen.has(o.id) })));
          // Anything chosen earlier that no longer exists stays visible so it is not dropped silently.
          for (const id of chosen)
            if (!list.some((o) => o.id === id)) control.append(el('option', { value: id, textContent: `(missing) ${id}`, selected: true }));
        })
        .catch((e) => {
          notice.textContent = e.message;
        });
      // Until the choices arrive the stored value stands, so a quick save never clears it.
      // A list keeps its stored order while the same items stay chosen.
      readers[f.name] = () => {
        if (!loaded) return f.many ? [...chosen] : (v ?? null);
        if (!f.many) return control.value || null;
        const picked = [...control.selectedOptions].map((o) => o.value);
        return picked.length === chosen.size && picked.every((id) => chosen.has(id)) ? [...chosen] : picked;
      };
      box.append(field(f.many ? `${label} (hold Ctrl or ⌘ to choose several)` : label, control));
      continue;
    }
    if (f.type === 'list') {
      const rows = el('div');
      const entries = [];
      const addButton = button(`+ Add ${f.label.toLowerCase()}`, () => add({}));
      const refresh = () => {
        addButton.hidden = entries.length >= f.max;
      };
      function add(data) {
        const form = fieldsForm(f.fields, data, true);
        const entry = { form };
        const move = (by) => () => {
          const at = entries.indexOf(entry),
            to = at + by;
          if (to < 0 || to >= entries.length) return;
          entries.splice(at, 1);
          entries.splice(to, 0, entry);
          rows.replaceChildren(...entries.map((x) => x.node));
          changed(rows);
        };
        const up = button('↑', move(-1));
        up.ariaLabel = 'Move up';
        const down = button('↓', move(1));
        down.ariaLabel = 'Move down';
        entry.node = el(
          'div',
          { className: 'card block' },
          form.box,
          el(
            'div',
            { className: 'actions' },
            up,
            down,
            button(
              'Remove',
              () => {
                entries.splice(entries.indexOf(entry), 1);
                entry.node.remove();
                refresh();
                changed(rows);
              },
              'danger',
            ),
          ),
        );
        entries.push(entry);
        rows.append(entry.node);
        refresh();
        changed(rows);
      }
      for (const row of v ?? []) add(row);
      box.append(el('div', { className: 'field-block' }, el('span', { className: 'fieldset-label', textContent: label }), rows, addButton));
      readers[f.name] = () => entries.map((e) => e.form.read());
      continue;
    }
    if (f.type === 'boolean') {
      control = input({ type: 'checkbox', checked: !!v });
      readers[f.name] = () => control.checked;
      box.append(el('label', {}, control, label));
      continue;
    }
    if (f.type === 'select') {
      control = el('select');
      control.append(...['', ...f.options].map((o) => el('option', { value: o, textContent: o || '—' })));
    } else control = input({ type: f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text', step: 'any' });
    control.value = v ?? '';
    if (f.path) control.placeholder = '/about or /about/our-team';
    readers[f.name] = () => control.value;
    box.append(field(label, control));
  }
  return {
    box,
    read: () => Object.fromEntries(Object.entries(readers).map(([k, read]) => [k, read()])),
    /** One field's value, whatever the others hold. */
    readField: (name) => readers[name]?.(),
  };
}
