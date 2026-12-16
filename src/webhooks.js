/*
 * Tells other systems when content goes live or is removed: a signed POST to each address in the
 * `webhooks` option, and/or a call to the `onPublish` function (for example to refresh a framework's cache).
 * The first attempt is awaited (up to 5 seconds) so serverless hosts do not stop it; failed ones are retried
 * in the background twice.
 */
import { createHmac } from 'node:crypto';

export const EVENTS = ['published', 'unpublished', 'deleted', 'review_requested', 'changes_requested'];
const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

export function defineWebhooks(list = []) {
  if (!Array.isArray(list)) throw new TypeError('webhooks must be a list');
  return list.map((w, i) => {
    let u;
    try {
      u = new URL(w?.url);
    } catch {
      throw new TypeError(`webhooks[${i}].url is not an address`);
    }
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOCAL.includes(u.hostname)))
      throw new TypeError(`webhooks[${i}].url must be https (http only for localhost)`);
    if (u.username || u.password) throw new TypeError(`webhooks[${i}].url must not contain a password; use secret`);
    if (typeof w.secret !== 'string' || w.secret.length < 16) throw new TypeError(`webhooks[${i}].secret must be at least 16 characters`);
    const events = w.events ?? EVENTS;
    if (!Array.isArray(events) || events.some((e) => !EVENTS.includes(e)))
      throw new TypeError(`webhooks[${i}].events can contain: ${EVENTS.join(', ')}`);
    return { url: u.href, secret: w.secret, events, host: u.host };
  });
}

/** The value of the x-contentment-signature header, so receivers can check it (see README). */
export const sign = (secret, timestamp, body) => `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;

export function createHooks({ webhooks, onPublish, log = console.error }) {
  const pending = new Set();
  const track = (p) => {
    pending.add(p);
    p.finally(() => pending.delete(p));
    return p;
  };

  async function deliver(hook, event, body) {
    const timestamp = Math.floor(Date.now() / 1000);
    const res = await fetch(hook.url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
      body,
      headers: {
        'content-type': 'application/json',
        'x-contentment-event': event.event,
        'x-contentment-timestamp': String(timestamp),
        'x-contentment-signature': sign(hook.secret, timestamp, body),
      },
    });
    if (res.status < 200 || res.status >= 300) throw new Error(`answered ${res.status}`);
  }

  async function send(hook, event, body) {
    try {
      await deliver(hook, event, body);
      return;
    } catch (first) {
      // Only the host is logged: the address may contain a token.
      log(`[contentment] webhook to ${hook.host} failed (${first.message}); will retry`);
    }
    track(
      (async () => {
        for (const wait of [1000, 4000]) {
          await new Promise((r) => setTimeout(r, wait));
          try {
            await deliver(hook, event, body);
            return;
          } catch {
            /* try again */
          }
        }
        log(`[contentment] webhook to ${hook.host} gave up`);
      })(),
    );
  }

  return {
    /** Resolves when the first attempts are done. Never rejects. */
    emit(event) {
      const full = { ...event, at: Date.now() };
      const body = JSON.stringify(full);
      const jobs = webhooks.filter((h) => h.events.includes(full.event)).map((h) => send(h, full, body));
      if (onPublish)
        jobs.push(
          (async () => {
            try {
              await onPublish(full);
            } catch (e) {
              log('[contentment] onPublish failed:', e.message);
            }
          })(),
        );
      return track(Promise.all(jobs).then(() => {}));
    },
    /** Waits for everything in flight, including retries. */
    async settle() {
      while (pending.size) await Promise.allSettled([...pending]);
    },
  };
}
