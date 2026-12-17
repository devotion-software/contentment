// What the signed-in person may do, and the element each screen is drawn in.
import { me } from './session.js';
import { el } from '../shared/ui.js';

// ---- Signed in ------------------------------------------------------------------------------------
export const role = me.user.role;
export const canPublish = role !== 'editor';
// Hiding a whole page reaches beyond any one person's limits, so people limited to some content cannot.
export const canHide = canPublish && (role === 'admin' || !me.user.scope);
export const view = el('div');
