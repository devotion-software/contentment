// Calls to the CMS's API, with the session's CSRF token.
import { BASE } from './env.js';

export let csrf = null;
/**
 * Calls the API. Changes (anything but GET, or a GET given busy) show the busy indicator while they run; busy names
 * what is happening ("Publishing…"), else it says "Saving…".
 */
export async function api(path, { method = 'GET', body, raw, withHeaders, busy } = {}) {
  const headers = {};
  if (csrf) headers['x-csrf-token'] = csrf;
  if (body !== undefined && !raw) headers['content-type'] = 'application/json';
  // The indicator comes with the editor's interface, loaded only when something is sent (visitors rarely do).
  const stop =
    method !== 'GET' || busy
      ? await import('./ui.js').then(
          (ui) => ui.working(busy ?? (method === 'DELETE' ? 'Deleting…' : 'Saving…')),
          () => null,
        )
      : null;
  try {
    const res = await fetch(BASE + '/api' + path, {
      method,
      headers,
      body: raw ? body : body && JSON.stringify(body),
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status });
    return withHeaders ? { data, headers: res.headers } : data;
  } finally {
    stop?.();
  }
}

/** Sets the CSRF token sent with changes (from /me). */
export function setCsrf(token) {
  csrf = token;
}

/**
 * Runs fn over every item of a list, a few requests at a time (each still checked on its own by the server).
 * Resolves, in the list's order, to { item, ok, value } or { item, ok: false, error }.
 */
export async function inTurns(list, fn, size = 5) {
  const out = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      try {
        out[i] = { item: list[i], ok: true, value: await fn(list[i]) };
      } catch (error) {
        out[i] = { item: list[i], ok: false, error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, worker));
  return out;
}
