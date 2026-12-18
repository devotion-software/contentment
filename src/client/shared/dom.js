// Building elements: all that the visitor code needs, without the editor's styles and dialogs (shared/ui.js).

export const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null));
  return n;
};
export const button = (label, onclick, cls = '') => el('button', { type: 'button', textContent: label, onclick, className: cls });
