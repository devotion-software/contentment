import { cms } from '#lib/server/cms.js';

/** Published page content for every page. The editable components read it from page.data.content. */
export async function load({ cookies }) {
  return {
    content: await cms.getContent(),
    // Where phone, tablet and desktop begin: Picture needs them for its phone and tablet versions.
    breakpoints: cms.breakpoints,
    // The main menu, as publishers arranged it on the dashboard (Menu → Arrange). Empty until it is filled in.
    menu: await cms.tree('menu'),
    // Contentment sets this hint cookie for signed-in editors (built-in logins).
    editor: cookies.get('contentment_editor') === '1',
  };
}
