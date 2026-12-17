/*
 * Tells other systems when content goes live or is removed: a signed POST to each address in the
 * `webhooks` option, and/or a call to the `onPublish` function (for example to refresh a framework's cache).
 *
 * The first attempt is awaited (up to 5 seconds) so serverless hosts do not stop it. A failed delivery is kept in
 * storage (webhooks/retry/) and tried again later, so a restart does not lose it. Scheduled publications are kept
 * there too (webhooks/due/) until their time comes. Any server that checks (every 30 seconds, on requests, or when
 * sendDue() is called) can send them; a short claim on the record makes sure only one does.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto';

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

const DUE = 'webhooks/due/';
const RETRY = 'webhooks/retry/';
/** Waits before each try after the first. Retries that come soon are also run in this process. */
export const RETRY_WAITS = [1000, 10_000, 60_000, 10 * 60_000, 60 * 60_000];
const SOON = 15_000;
/** How long a server may hold a record it is sending before another may take it over. */
const CLAIM_MS = 60_000;
const hookId = (url) => createHash('sha256').update(url).digest('hex').slice(0, 16);

/**
 * store: the records store (read, list, keys, update, create, remove).
 * scheduledEvent(due) → the event fields for a scheduled publication that has gone live, or null if it was
 * cancelled or replaced before then (set by the caller once content is set up).
 */
export function createHooks({ webhooks, onPublish, store, log = console.error }) {
  const pending = new Set();
  const timers = new Map(); // timer -> what finishes its tracked promise
  const active = webhooks.length > 0 || !!onPublish;
  const track = (p) => {
    pending.add(p);
    p.finally(() => pending.delete(p));
    return p;
  };
  let scheduledEvent = async () => null;

  async function deliver(hook, event, body) {
    const timestamp = Math.floor(Date.now() / 1000);
    const res = await fetch(hook.url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
      body,
      headers: {
        'content-type': 'application/json',
        'x-contentment-event': event,
        'x-contentment-timestamp': String(timestamp),
        'x-contentment-signature': sign(hook.secret, timestamp, body),
      },
    });
    if (res.status < 200 || res.status >= 300) throw new Error(`answered ${res.status}`);
  }

  /** Takes a record for this server for a while, if it is ready. Resolves to the record, or null if another server has it. */
  const claim = (key, ready = () => true) =>
    store.update(key, (r) =>
      !r || (r.claimedUntil ?? 0) > Date.now() || !ready(r) ? null : { ...r, claimedUntil: Date.now() + CLAIM_MS },
    );

  /** Tries a kept delivery again soon in this process too, so a short outage is over quickly without waiting for the next check. */
  function soon(key, at) {
    const wait = Math.max(0, at - Date.now());
    if (wait > SOON) return;
    track(
      new Promise((resolve) => {
        const t = setTimeout(() => {
          timers.delete(t);
          retry(key).then(resolve, (e) => {
            log(`[contentment] could not retry a webhook (${e.message})`);
            resolve();
          });
        }, wait);
        timers.set(t, resolve);
      }),
    );
  }

  async function keep(hook, event, body, attempt) {
    const next = Date.now() + RETRY_WAITS[attempt - 1];
    const key = `${RETRY}${next.toString(36).padStart(10, '0')}-${randomBytes(4).toString('hex')}.json`;
    // The secret is not stored: the hook is found again by its address when the time comes.
    await store.create(key, { hook: hookId(hook.url), host: hook.host, event, body, attempt, next });
    soon(key, next);
  }

  async function send(hook, event, body) {
    try {
      await deliver(hook, event, body);
    } catch (e) {
      // Only the host is logged: the address may contain a token.
      log(`[contentment] webhook to ${hook.host} failed (${e.message}); will retry`);
      try {
        await keep(hook, event, body, 1);
      } catch (e2) {
        log(`[contentment] could not keep a webhook to ${hook.host} for retrying (${e2.message})`);
      }
    }
  }

  /** One kept delivery, if it is due and no other server has it. */
  async function retry(key) {
    // A timer can fire a moment early; anything within 50 ms counts as due.
    const r = await claim(key, (x) => x.next <= Date.now() + 50);
    if (!r) return;
    const hook = webhooks.find((h) => hookId(h.url) === r.hook);
    if (!hook) return store.remove(key); // no longer configured
    try {
      await deliver(hook, r.event, r.body);
      await store.remove(key);
    } catch (e) {
      if (r.attempt >= RETRY_WAITS.length) {
        log(`[contentment] webhook to ${hook.host} gave up (${e.message})`);
        return store.remove(key);
      }
      log(`[contentment] webhook to ${hook.host} failed again (${e.message}); will retry`);
      const next = Date.now() + RETRY_WAITS[r.attempt];
      await store.update(key, (x) => x && { ...x, attempt: r.attempt + 1, next, claimedUntil: 0 });
      soon(key, next);
    }
  }

  function emit(event) {
    const full = { ...event, at: Date.now() };
    const body = JSON.stringify(full);
    const jobs = webhooks.filter((h) => h.events.includes(full.event)).map((h) => send(h, full.event, body));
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
  }

  /** A scheduled publication whose time has come: sent once, unless it was cancelled meanwhile. */
  async function publishDue(key) {
    const due = await claim(key);
    if (!due) return 0;
    const event = await scheduledEvent(due);
    if (event) await emit({ event: 'published', ...event, by: due.by, scheduled: true });
    await store.remove(key);
    return event ? 1 : 0;
  }

  let running = null;
  let lastCheck = 0;
  /** Sends what is due: scheduled publications that went live, and kept deliveries to try again. */
  function sendDue() {
    if (!active) return Promise.resolve(0);
    running ??= track(
      (async () => {
        lastCheck = Date.now();
        let sent = 0;
        const now = Date.now();
        for (const { key } of await store.keys(DUE)) {
          // The name starts with the time it goes live, so nothing has to be read for the ones still to come.
          const at = parseInt(key.slice(DUE.length).split('-')[0], 36);
          if (at <= now) sent += await publishDue(key);
        }
        for (const { key } of await store.keys(RETRY)) {
          if (parseInt(key.slice(RETRY.length).split('-')[0], 36) <= now) await retry(key);
        }
        return sent;
      })().finally(() => {
        running = null;
      }),
    );
    return running;
  }

  return {
    active,
    emit,
    sendDue,
    /** Notes a publication scheduled for `at`, so an event is sent when it goes live. */
    async schedule({ at, release, target, by }) {
      if (!active) return;
      await store.create(`${DUE}${at.toString(36).padStart(10, '0')}-${release}.json`, { at, release, target, by });
    },
    /** Checks for due work at most every 30 seconds, without holding up whoever asked. */
    nudge() {
      if (active && Date.now() - lastCheck > 30_000) sendDue().catch((e) => log('[contentment] could not check webhooks:', e.message));
    },
    setScheduledEvent(fn) {
      scheduledEvent = fn;
    },
    /** Waits for everything in flight, including retries this process will make soon. */
    async settle() {
      while (pending.size) await Promise.allSettled([...pending]);
    },
    /** Stops this process's own timers (kept deliveries stay in storage for the next check). */
    stop() {
      for (const [t, resolve] of timers) {
        clearTimeout(t);
        resolve();
      }
      timers.clear();
    },
  };
}
