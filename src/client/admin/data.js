// The site's collections, as the signed-in person may see them.
import { api } from '../shared/api.js';

// ---- Collections ------------------------------------------------------------
export const collections = await api('/collections');
