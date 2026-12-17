// Calls to the CMS's API, with the session's CSRF token.
import { BASE } from './env.js';
import { working } from './ui.js';

export let csrf = null;
/**
 * Calls the API. Changes (anything but GET, or a GET given busy) show the busy indicator while they run; busy names
 * what is happening ("Publishing…"), else it says "Saving…".
 */
export async function api(path, { method = 'GET', body, raw, withHeaders, busy } = {}) {
  const headers = {};
  if (csrf) headers['x-csrf-token'] = csrf;
  if (body !== undefined && !raw) headers['content-type'] = 'application/json';
  const stop = method !== 'GET' || busy ? working(busy ?? (method === 'DELETE' ? 'Deleting…' : 'Saving…')) : null;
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
