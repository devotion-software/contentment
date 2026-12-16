import { headFor } from '#lib/server/cms.js';

export const load = async ({ url }) => ({ head: await headFor(url, { title: 'About us | Hollowmere Animal Rescue' }) });
