/* Static check of HTML files against the library's markup rules. No storage needed. */
import { UNSAFE } from './render.js';
import { parseDocument } from 'htmlparser2';
import { findAll } from 'domutils';

const KEY = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const TYPES = ['text', 'rich', 'image', 'link', 'sections'];
const attr = (n, a) => n.attribs?.[a];
const has = (n, a) => Object.hasOwn(n.attribs ?? {}, a);
const tags = (root) => findAll((n) => n.type === 'tag' || n.type === 'script' || n.type === 'style', root.children ?? []);
const inferred = (n) => (n.name === 'img' ? 'image' : n.name === 'a' ? 'link' : 'text');
const line = (html, n) => (n.startIndex == null ? undefined : html.slice(0, n.startIndex).split('\n').length);

/** files: [{ file, html }]. collections: Map from defineCollections, or null to skip those checks. */
export function scanHtml(files, collections = null) {
  const problems = [];
  const keys = new Map(); // key -> {type, files:Set}
  const used = { collections: new Set(), items: new Set() };
  const report = (level, file, html, node, message, fix) =>
    problems.push({ level, file, line: node && line(html, node), message, ...(fix && { fix }) });

  for (const { file, html } of files) {
    const doc = parseDocument(html, { withStartIndices: true });
    const all = tags(doc);
    const scripts = all.filter((n) => n.name === 'script' && /(^|\/)client\.js(\?|$)/.test(attr(n, 'src') ?? ''));
    const uses = all.some((n) => ['data-cms', 'data-cms-collection', 'data-cms-item', 'data-cms-form'].some((a) => has(n, a)));
    if (uses && !scripts.length)
      report(
        'warning',
        file,
        html,
        null,
        'No <script src=".../client.js"> found, so editing and client-side filling will not work',
        'Add <script src="/cms/client.js" defer></script> before </body>',
      );

    for (const n of all) {
      // A form built on the dashboard's Forms screen, by its short name.
      if (has(n, 'data-cms-form')) {
        if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(attr(n, 'data-cms-form') ?? ''))
          report(
            'error',
            file,
            html,
            n,
            `Invalid form short name "${attr(n, 'data-cms-form')}"`,
            'Use the short name shown on the dashboard’s Forms screen',
          );
        if (has(n, 'data-cms'))
          report('error', file, html, n, 'data-cms-form and data-cms cannot be on the same element', 'Put the form in its own element');
        if (UNSAFE.has(n.name) || ['input', 'textarea', 'select', 'img'].includes(n.name))
          report('error', file, html, n, `A form cannot go in <${n.name}>`, 'Use <form data-cms-form="…"></form> or a <div>');
      }
      if (has(n, 'data-cms')) {
        const key = attr(n, 'data-cms');
        const declared = attr(n, 'data-cms-type');
        if (!KEY.test(key))
          report(
            'error',
            file,
            html,
            n,
            `Invalid data-cms key "${key}"`,
            'Use letters, digits and . _ : - only, starting with a letter or digit, max 128',
          );
        else if (key === 'seo-default' || key.startsWith('seo:'))
          report('error', file, html, n, `Key "${key}" is reserved for SEO settings`, 'Pick a key that does not start with "seo"');
        if (declared && !TYPES.includes(declared))
          report('error', file, html, n, `Unknown data-cms-type "${declared}"`, `Use one of: ${TYPES.join(', ')}`);
        const type = TYPES.includes(declared) ? declared : inferred(n);
        if (UNSAFE.has(n.name))
          report(
            'error',
            file,
            html,
            n,
            `data-cms on <${n.name}> is ignored: text in it is not escaped`,
            'Put data-cms on an ordinary element such as <p> or <span>',
          );
        if (type === 'image' && n.name !== 'img') report('error', file, html, n, 'Type image needs an <img> element');
        if (type === 'link' && n.name !== 'a') report('error', file, html, n, 'Type link needs an <a> element');
        if (type === 'text' && n.children.some((c) => c.type === 'tag'))
          report(
            'warning',
            file,
            html,
            n,
            `"${key}" is plain text but contains markup, which editing would flatten`,
            'Add data-cms-type="rich" or move the markup outside',
          );
        if (findAll((c) => c !== n && has(c, 'data-cms'), n.children).length)
          report('error', file, html, n, `"${key}" contains another data-cms element`, 'Keep content elements separate, not nested');
        if (KEY.test(key)) {
          const seen = keys.get(key);
          if (seen && seen.type !== type)
            report(
              'error',
              file,
              html,
              n,
              `Key "${key}" is used as ${type} here but ${seen.type} in ${[...seen.files][0]}`,
              'A key keeps one type; use different keys',
            );
          if (seen) seen.files.add(file);
          else keys.set(key, { type, files: new Set([file]) });
        }
      }

      // Checks data-field names against a collection. "author.name" needs data-cms-expand="author";
      // a list field holds a <template> whose fields belong to the blocks.
      const fieldsOf = (c, scopeNode = n, expand = (attr(n, 'data-cms-expand') ?? '').split(',').filter(Boolean)) => {
        if (!collections) return;
        const check = (nodes, fields, owner) => {
          for (const f of nodes) {
            const path = attr(f, 'data-field').split('.');
            const [head, ...rest] = path;
            const def = fields.get(head);
            const builtIn =
              !owner &&
              (['slug', 'id', 'createdAt', 'publishedAt', 'modifiedAt'].includes(head) ||
                (!!c.derived && ['excerpt', 'readingTime'].includes(head)));
            if (!def && !builtIn) {
              report(
                'error',
                file,
                html,
                f,
                `${owner ? `List "${owner}"` : `Collection "${c.name}"`} has no field "${head}"`,
                `Fields: ${[...fields.keys()].join(', ')}`,
              );
              continue;
            }
            if (UNSAFE.has(f.name))
              report(
                'error',
                file,
                html,
                f,
                `data-field on <${f.name}> is ignored: text in it is not escaped`,
                'Use an ordinary element such as <p> or <span>',
              );
            if (!rest.length) {
              if (attr(f, 'data-field-type') === 'rich' && def && def.type !== 'rich')
                report(
                  'warning',
                  file,
                  html,
                  f,
                  `"${head}" is a ${def.type} field, so it is shown as text even though the template says rich`,
                  'Make the field rich in the collection, or drop data-field-type="rich"',
                );
              const wantsSections = attr(f, 'data-field-type') === 'sections';
              if (def && wantsSections !== (def.type === 'sections'))
                report(
                  'warning',
                  file,
                  html,
                  f,
                  wantsSections
                    ? `"${head}" is a ${def.type} field, not sections, so data-field-type="sections" is ignored`
                    : `"${head}" is a sections field: add data-field-type="sections" to show its blocks`,
                  wantsSections ? 'Drop data-field-type="sections"' : 'Add data-field-type="sections"',
                );
              continue;
            }
            if (def?.type !== 'relation')
              report('error', file, html, f, `"${path.join('.')}" reaches into "${head}", which is not a relation`);
            else if (!expand.includes(head))
              report('error', file, html, f, `"${path.join('.')}" needs data-cms-expand="${head}" on the list or item`);
            else if (!collections.get(def.collection)?.fields.has(rest[0]) && !['slug', 'id'].includes(rest[0]))
              report('error', file, html, f, `"${def.collection}" has no field "${rest[0]}"`);
          }
        };
        // Fields inside a list's own <template> are checked against the list's sub-fields, not the item's.
        const lists = findAll(
          (x) =>
            has(x, 'data-field') && x.children.some((k) => k.name === 'template') && c.fields.get(attr(x, 'data-field'))?.type === 'list',
          scopeNode.children,
        );
        const nested = new Set();
        for (const l of lists) {
          const tpl = l.children.find((k) => k.name === 'template');
          findAll(() => true, tpl.children).forEach((x) => nested.add(x));
          check(
            findAll((x) => has(x, 'data-field'), tpl.children),
            c.fields.get(attr(l, 'data-field')).fields,
            attr(l, 'data-field'),
          );
        }
        const outer = findAll((x) => has(x, 'data-field') && !nested.has(x), scopeNode.children);
        check(outer, c.fields, null);
      };

      if (has(n, 'data-cms-collection')) {
        const name = attr(n, 'data-cms-collection');
        used.collections.add(name);
        const template = n.children.find((c) => c.name === 'template');
        if (!template)
          report(
            'error',
            file,
            html,
            n,
            `Collection list "${name}" has no <template> child`,
            'Put one <template> inside it holding the markup for a single item',
          );
        const c = collections?.get(name);
        if (collections && !c)
          report('error', file, html, n, `Unknown collection "${name}"`, `Declared: ${[...collections.keys()].join(', ') || 'none'}`);
        if (c) {
          for (const [k] of new URLSearchParams(attr(n, 'data-cms-where') ?? '')) {
            if (!['text', 'number', 'boolean', 'date', 'select', 'relation'].includes(c.fields.get(k)?.type))
              report(
                'error',
                file,
                html,
                n,
                `Cannot filter "${name}" by "${k}"`,
                'Only text, number, boolean, date, select and relation fields can be filtered',
              );
          }
          const sort = (attr(n, 'data-cms-sort') ?? '').replace(/^-/, '');
          if (
            sort &&
            !['createdAt', 'publishedAt'].includes(sort) &&
            !['text', 'number', 'boolean', 'date', 'select'].includes(c.fields.get(sort)?.type)
          )
            report('error', file, html, n, `Cannot sort "${name}" by "${sort}"`);
          // Template content is parsed as children of <template> by htmlparser2.
          if (template) {
            const saved = n.children;
            n.children = template.children;
            fieldsOf(c);
            n.children = saved;
          }
        }
        for (const t of findAll((x) => has(x, 'data-cms-href'), template?.children ?? [])) {
          for (const [, k] of attr(t, 'data-cms-href').matchAll(/\{(\w+)\}/g)) {
            if (collections && c && !c.fields.has(k) && !['slug', 'id'].includes(k))
              report('error', file, html, t, `data-cms-href uses {${k}}, which is not a field of "${name}"`);
          }
        }
      }
      if (has(n, 'data-cms-item')) {
        const name = attr(n, 'data-cms-item');
        used.items.add(name);
        const c = collections?.get(name);
        if (collections && !c) report('error', file, html, n, `Unknown collection "${name}"`);
        else if (c) fieldsOf(c);
      }
    }
  }
  return {
    ok: !problems.some((p) => p.level === 'error'),
    keys: [...keys].map(([key, v]) => ({ key, type: v.type, files: [...v.files] })).sort((a, b) => a.key.localeCompare(b.key)),
    collections: [...used.collections],
    items: [...used.items],
    problems,
  };
}
