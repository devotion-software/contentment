import { headFor } from '#lib/server/cms.js';

export const load = async ({ url }) => ({ head: await headFor(url, { title: 'Donate and get involved | Hollowmere Animal Rescue' }) });
