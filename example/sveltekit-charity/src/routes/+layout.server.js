import { cms } from '#lib/server/cms.js';

/** Published page content for every page. The editable components read it from page.data.content. */
export async function load({ cookies }) {
  return {
    content: await cms.getContent(),
    // Contentment sets this hint cookie for signed-in editors (built-in logins).
    editor: cookies.get('contentment_editor') === '1',
  };
}
