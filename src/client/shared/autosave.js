// Typing kept in the browser until it is saved: a closed tab, a crash or a lost connection does not lose it, and
// the editor offers it back next time. Kept per person (a shared browser never shows one person's typing to the
// next), for a week at most, and cleared on signing out.
const PREFIX = 'contentment-autosave:';
const WEEK = 7 * 86400000;
let who = null;

const store = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage switched off: nothing is kept, editing still works
  }
};
const keys = () => {
  const s = store();
  if (!s) return [];
  return Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k) => k?.startsWith(PREFIX));
};

/** Starts keeping typing for this person, and drops anyone else's (and anything older than a week). */
export function startAutosave(person) {
  who = encodeURIComponent(String(person ?? '').toLowerCase());
  const s = store();
  if (!s || !who) return;
  for (const k of keys()) {
    let old = true;
    try {
      old = !k.startsWith(`${PREFIX}${who}:`) || Date.now() - JSON.parse(s.getItem(k)).at > WEEK;
    } catch {
      /* unreadable: dropped */
    }
    if (old) s.removeItem(k);
  }
}
const keyOf = (name) => `${PREFIX}${who}:${name}`;

/** Keeps what is being typed under a name ("entry:home.title", "item:posts:<id>"). */
export function stash(name, value) {
  if (!who) return;
  try {
    store()?.setItem(keyOf(name), JSON.stringify({ value, at: Date.now() }));
  } catch {
    /* full or switched off: the typing is still on the page */
  }
}
/*
 * Typing is kept a moment after it happens rather than on every key: reading the field and writing it to storage
 * is the slow part of a keystroke. Whatever is waiting is written at once when the page is hidden or closed and when
 * a field loses focus, so nothing typed is lost.
 */
const waiting = new Map(); // name -> () => value, read when written
let soon = null;
export function flushStash() {
  clearTimeout(soon);
  soon = null;
  for (const [name, get] of waiting) stash(name, get());
  waiting.clear();
}
/** Keeps what get() gives under a name, within half a second (the latest typing wins). */
export function stashSoon(name, get) {
  waiting.set(name, get);
  soon ??= setTimeout(flushStash, 500);
}
globalThis.addEventListener?.('pagehide', flushStash);
globalThis.addEventListener?.('focusout', flushStash, true);
globalThis.document?.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushStash());

/** What was kept under a name: { value, at }, or null. */
export function stashed(name) {
  if (!who) return null;
  try {
    const got = JSON.parse(store()?.getItem(keyOf(name)) ?? 'null');
    return got && Date.now() - got.at <= WEEK ? got : null;
  } catch {
    return null;
  }
}
/** Every name kept that starts with a prefix ("entry:"). */
export const stashedNames = (prefix) =>
  keys()
    .filter((k) => k.startsWith(keyOf(prefix)))
    .map((k) => k.slice(keyOf('').length));
/** Saved, or thrown away: no longer kept. */
export function unstash(name) {
  waiting.delete(name); // a write still waiting would keep it again
  if (who) store()?.removeItem(keyOf(name));
}
/** Signing out: forget everyone's kept typing in this browser. */
export function clearAutosave() {
  clearTimeout(soon);
  soon = null;
  waiting.clear();
  for (const k of keys()) store()?.removeItem(k);
}

/** Runs fn once typing has paused for ms. .cancel() stops a pending run. */
export function afterPause(fn, ms) {
  let timer = null;
  const run = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, ms);
  };
  run.cancel = () => {
    clearTimeout(timer);
    timer = null;
  };
  return run;
}
