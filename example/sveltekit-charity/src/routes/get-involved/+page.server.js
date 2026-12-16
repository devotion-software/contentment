import { cms, headFor } from '#lib/server/cms.js';

export const load = async ({ url }) => ({
  head: await headFor(url, { title: 'Donate and get involved | Hollowmere Animal Rescue' }),
  // The volunteer form, made on the dashboard's Forms screen (npm run seed makes one).
  forms: { volunteer: await cms.formHtml('volunteer') },
});
