/*
 * Personal drafts for page content and collection items. Each person's unpublished edits are their own: others keep seeing what is
 * published until the draft is published or its owner shares it (with everyone, or with chosen people). Asking for a
 * review shares the draft with publishers.
 *
 * A row keeps `drafts: { [email]: { value, rev, at, share?, review? } }`. Rows written before personal drafts have a
 * single `draft` everyone shared; it is read as a draft by whoever last saved it, shared with everyone, and converted
 * the next time the row is written.
 */
import { HttpError, liveOf } from './shared.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const RANK = { editor: 1, publisher: 2, admin: 3 };
const canPublish = (user) => (RANK[user.role] ?? 0) >= RANK.publisher;
/** Whose drafts a request works on: the person's, also when they act through an API token. */
export const ownerOf = (user) => String(user.account ?? user.email).toLowerCase();

/** The row's personal drafts, converting an old shared draft on the fly. */
export function draftsOf(row) {
  if (row.drafts) return row.drafts;
  const live = liveOf(row);
  if (row.draft === undefined || row.draft === null || (live && same(live.value, row.draft))) return {};
  const review = row.review && { ...row.review };
  return {
    [row.updatedBy ?? 'unknown']: { value: row.draft, rev: row.rev, at: row.updatedAt ?? 0, share: 'all', ...(review && { review }) },
  };
}

/** The same row in the new shape, ready to change (only inside records.update). */
export function personal(row) {
  const drafts = draftsOf(row);
  const { draft: _d, review: _r, ...rest } = row;
  return { ...rest, drafts: structuredClone(drafts) };
}

/** Whether `user` may see the draft `owner` keeps: shared with them, or waiting for review and they publish. */
export function canSee(d, owner, user) {
  const me = ownerOf(user);
  if (owner === me) return true;
  if (d.share === 'all' || (Array.isArray(d.share) && d.share.includes(me))) return true;
  return d.review?.state === 'requested' && canPublish(user);
}

/** Checks the revision a person last saw of their own draft (or of the row, when they have none yet). */
export function checkOwnRev(row, owner, rev) {
  // Without a draft of their own there is nothing of theirs to overwrite, so any revision is fine.
  const d = row.drafts[owner];
  if (d && rev !== d.rev) throw new HttpError(409, 'This was changed meanwhile. Reload to see the latest version');
}

/** Saves `value` as `user`'s draft. A draft that is the same as what is live is dropped: nothing is waiting. */
export function setOwnDraft(row, value, user) {
  const live = liveOf(row);
  const me = ownerOf(user);
  const old = row.drafts[me];
  row.rev += 1;
  row.updatedAt = Date.now();
  row.updatedBy = user.email;
  if (live && same(live.value, value)) delete row.drafts[me];
  // Sharing and a review request stay with the draft (the request then shows it changed since it was asked).
  else
    row.drafts[me] = {
      value,
      rev: row.rev,
      at: row.updatedAt,
      by: user.email,
      ...(old?.share && { share: old.share }),
      ...(old?.review && { review: old.review }),
    };
  return row;
}

/** Whether nothing is left of the row: nothing live, scheduled or drafted. */
export const empty = (row) => !row.releases.length && !Object.keys(row.drafts).length;

/** An entry as one person sees it: their own draft, or what is live, and the drafts shared with them. */
export function describeFor(row, user) {
  const drafts = draftsOf(row);
  const me = ownerOf(user);
  const mine = drafts[me];
  const live = liveOf(row);
  const coming = row.releases.filter((v) => v.publishAt > Date.now()).sort((a, b) => a.publishAt - b.publishAt);
  const scheduled = coming.map((v) => ({ id: v.id, at: v.publishAt }));
  const others = Object.entries(drafts).filter(([owner]) => owner !== me);
  return {
    ...(row.id ? { id: row.id, slug: row.slug, createdAt: row.createdAt } : { key: row.key, type: row.type }),
    // Nothing live yet and no draft of your own: what is scheduled to go live first.
    value: mine ? mine.value : (live?.value ?? coming[0]?.value ?? null),
    // With a draft of your own, what visitors see now (null before the first publish), to compare the two.
    ...(mine && { live: live?.value ?? null }),
    rev: mine ? mine.rev : row.rev,
    mine: !!mine,
    share: mine?.share ?? null,
    updatedAt: mine?.at ?? row.updatedAt,
    updatedBy: mine ? (mine.by ?? me) : row.updatedBy,
    status: !live ? 'unpublished' : mine ? 'changed' : 'published',
    scheduled,
    review: mine?.review && { ...mine.review, stale: mine.review.rev !== mine.rev },
    comments: (row.comments ?? []).slice(-50),
    // Other people's drafts this person may see, and how many more there are (never whose or what).
    shared: others
      .filter(([owner, d]) => canSee(d, owner, user))
      .map(([by, d]) => ({ by, value: d.value, rev: d.rev, at: d.at, review: d.review?.state === 'requested' ? d.review : undefined })),
    otherDrafts: others.filter(([owner, d]) => !canSee(d, owner, user)).length,
  };
}

// Records are never changed in place once read (the record cache hands out the same object until the record
// changes), so what is worked out from one can be kept with it.
const requestedOf = new WeakMap();
/** The drafts of a row that wait for review, as [owner, draft] pairs (kept per row). */
export function requestedReviews(row) {
  let found = requestedOf.get(row);
  if (!found) requestedOf.set(row, (found = Object.entries(draftsOf(row)).filter(([, d]) => d.review?.state === 'requested')));
  return found;
}
const described = new WeakMap();
/** describeFor, kept per row and person until the row's next scheduled version comes due (for the dashboard's lists). */
export function describeKept(row, user) {
  const who = `${ownerOf(user)}\n${user.role}\n${JSON.stringify(user.scope ?? null)}`;
  let byUser = described.get(row);
  if (!byUser) described.set(row, (byUser = new Map()));
  const kept = byUser.get(who);
  const now = Date.now();
  if (kept && now < kept.until) return kept.e;
  const e = describeFor(row, user);
  byUser.set(who, { e, until: Math.min(...row.releases.map((v) => v.publishAt).filter((at) => at > now), Infinity) });
  return e;
}

/** Whether `user` can see anything of the row: what is live or scheduled, their own draft or one shared with them. */
export function visibleTo(row, user) {
  // Live or scheduled: visitors see it now or will, so everyone who edits can see it too (and cancel the schedule).
  if (row.releases?.length) return true;
  return Object.entries(draftsOf(row)).some(([owner, d]) => canSee(d, owner, user));
}

/** The value a preview link shows: the draft of whoever made the link, or else what is live. */
export const previewValue = (row, preview) => (preview && draftsOf(row)[preview.by]?.value) ?? liveOf(row)?.value;

/** Checks the revision a person last saw: of their own draft if they have one, otherwise of the row. */
export function checkSeenRev(row, owner, rev) {
  const d = draftsOf(row)[owner];
  if (rev !== (d ? d.rev : row.rev)) throw new HttpError(409, 'This was changed meanwhile. Reload to see the latest version');
}

/** Every draft of an entry, for scripts and the command line (`contentment list`). */
export function describeAll(row) {
  const live = liveOf(row);
  const drafts = draftsOf(row);
  return {
    key: row.key,
    type: row.type,
    value: live?.value ?? null,
    rev: row.rev,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    status: !live ? 'unpublished' : Object.keys(drafts).length ? 'changed' : 'published',
    drafts: Object.entries(drafts).map(([by, d]) => ({
      by,
      value: d.value,
      at: d.at,
      share: d.share ?? null,
      review: d.review?.state ?? null,
    })),
  };
}

/** Who a draft is shared with: 'all', a list of email addresses, or nobody (null). */
export function parseShare(v) {
  if (v === null || v === undefined || v === 'none' || (Array.isArray(v) && !v.length)) return null;
  if (v === 'all') return 'all';
  if (!Array.isArray(v) || v.length > 50) throw new HttpError(400, 'Share with "all" or a list of up to 50 email addresses');
  const out = [...new Set(v.map((e) => String(e).trim().toLowerCase()))];
  if (out.some((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 200)) throw new HttpError(400, 'That is not an email address');
  return out;
}
