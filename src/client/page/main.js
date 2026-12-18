// What /cms/client.js loads on the site's pages: published content for visitors, and the editor for people who can
// edit (loaded only for them).
import { ALWAYS_CHECK } from '../config.js';
import { renderCollections } from './collections.js';
import { fillSynced, load, paintAll, putContent, watch } from './content.js';
import { showForms } from './forms.js';
import { showSearch } from './search.js';
import { showComments } from './comments.js';
import { api, setCsrf } from '../shared/api.js';

export async function init() {
  let me = {};
  if (ALWAYS_CHECK || /(?:^|; )contentment_editor=1/.test(document.cookie)) {
    me = await api('/me').catch(() => ({}));
    setCsrf(me.csrf ?? null);
  }
  const showCollections = () => renderCollections().catch((e) => console.warn('[contentment]', e.message));
  const forms = () => showForms().catch((e) => console.warn('[contentment]', e.message));
  await showCollections();
  forms();
  const search = () => showSearch().catch((e) => console.warn('[contentment]', e.message));
  search();
  const synced = () => fillSynced().catch((e) => console.warn('[contentment]', e.message));
  synced();
  const comments = () => showComments().catch((e) => console.warn('[contentment]', e.message));
  comments();
  // Lists, and forms in sections, that are drawn after load.
  new MutationObserver(() => (showCollections(), forms(), search(), synced(), comments())).observe(document.body, {
    childList: true,
    subtree: true,
  });
  if (me.user) return (await import('./editor.js')).startEditor(me);
  const visit = async () => {
    await load('/content', (found) => {
      for (const [k, v] of Object.entries(found)) putContent(k, v);
    });
    paintAll();
  };
  await visit();
  // Catch elements that frameworks render after load.
  watch(visit);
}
export const start = () => init().catch((e) => console.warn('[contentment]', e.message));
if (document.readyState === 'loading') addEventListener('DOMContentLoaded', start);
else start();
