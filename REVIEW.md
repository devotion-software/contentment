# Contentment code review (16 Dec 2026)

**Scope:** the whole library (`src/`, `bin/`, the client scripts, docs and packaging).

**How it was checked:**
- The review covered four areas: the server core, OAuth/SSO/MCP, storage and rendering, and the client, CLI and docs.
- The main findings were reproduced with scripts or confirmed by reading the code.
- The test suite passes: 68 tests pass and 1 is skipped (sharp not built).

**Labels:** `[repro]` means a script reproduced it; `[read]` means it was confirmed by reading the code; `[likely]` means it is plausible but not proven.

## Fix first

### 1. An admin API token can create new admin accounts. Critical, [repro]
- **Where:** `src/core.js:1267` (`POST /users`).
- **What's wrong:** `PATCH /users` refuses tokens that try to grant admin or set passwords, but `POST /users` has no `user.tokenId` check.
- **Impact:** An admin-level token, including an AI app approved at "admin" level over OAuth, can create an admin with a password it chooses. That admin survives revoking the token.
- **Related problem:** a token can also re-enable a disabled admin with `PATCH {disabled:false}`, and can disable or demote every other admin.
- **Fix:** refuse tokens in `POST /users`. Refuse token PATCHes whose target is, or would become, an admin.
- **Longer-term fix:** replace the regex block-list at `core.js:1510` with a per-route `tokens: false` flag, plus a test.

### 2. `contentment reset-2fa` creates an admin instead of resetting 2FA. Critical, [repro]
- **Where:** `bin/cli.js:146`.
- **What's wrong:** there is no `reset-2fa` branch, so the command falls through to `createUser(email, password, 'admin')`.
- **Impact:** a mistyped email silently creates a new admin. For a real email, the command errors and 2FA is never reset.
- **Fix:** add a real `reset-2fa` branch, make `create-user` an explicit branch, and reject unknown commands.

### 3. SSO sign-in skips 2FA and links accounts by email alone. High, [read]
- **Where:** `src/core.js:597-610`.
- **What's wrong:** the account is found by email and a session starts at once, with no TOTP check. The provider's `{iss, sub}` is never stored on the account.
- **Impact:** with `trustEmail: true` (which the README suggests for Entra), anyone who controls an identity-provider account with an admin's email can sign in as that admin. This is the known "nOAuth" account-takeover pattern.
- **Fix:**
  - Bind `{iss, sub}` on first sign-in and require it to match afterwards.
  - Require TOTP for users who have set it up, or clearly document that the provider's 2FA replaces it.
  - Consider an option to stop admins signing in through SSO.

### 4. Preview links bypass scopes. Medium, [repro]
- **Where:** `src/core.js:698`.
- **What's wrong:** any editor can create a preview link, including scoped editors and editor tokens, and the link shows every draft on the site.
- **Fix:** store the creator's scope on the preview and filter by it, or let only unscoped users create previews.

### 5. Preview links stop working after about 2 hours. Medium, [read]
- **Where:** `src/core.js:842`.
- **What's wrong:** `sweepSessions` deletes `previews/` records older than 2 hours, but links are allowed to last up to 168 hours.
- **Fix:** sweep previews by their stored `expires`.

### 6. Lost updates in `records.update`. High, [repro]
- **Where:** `src/records.js:62-63`.
- **What's wrong:** the data and the etag come from two separate cache reads. If another writer lands between them, the compare-and-swap passes and that writer's change is lost.
- **When it happens:** mostly with the shared (Redis) cache, or when the CLI writes while the server is running.
- **Fix:** have `read` return `{data, etag}` from the same response.

### 7. Text values can be rendered as raw HTML. Medium, [read] + [repro]
- **`src/render.js:66`:** whether a value is inserted as HTML depends only on `data-field-type="rich"` in the template, not on the field's real type. If a template marks a `text` field as rich, an editor can store `<img onerror>` there, and the server renders it live. That is stored XSS that runs for publishers and admins. Fix: pass the collection's field types into `fill()`.
- **`src/render.js:10` (`UNSAFE`):** the list holds only `script` and `style`. Text inside `iframe`, `xmp`, `noembed`, `noframes` and `plaintext` is serialised without escaping. Fix: add these tags to the list and have `scan` flag them.

### 8. Imported backups are not validated. Medium, [read]
- **Where:** `src/backup.js:61-128`.
- **What's wrong:** import only checks the shape of each record and never runs `cleanValue` / `cleanItem`.
- **Impact:** a crafted bundle can carry `<script>` inside a rich entry, or a `javascript:` link. `admins.json` is also accepted when the bundle header says `users:false`.
- **Related, `src/backup.js:41`:** exports contain TOTP secrets in plain text. A TOTP secret is a working second factor, which is worse than a password hash. Leave it out, or make users re-enrol after import.

### 9. Uploads to S3/R2 media from the dashboard never work. High, [read]
- **Where:** the CSP at `src/core.js:1458`.
- **What's wrong:** the dashboard CSP is `default-src 'self'` with no `connect-src`. With S3 media, the browser PUTs straight to the bucket's presigned URL, and the CSP blocks it.
- **Impact:** the user sees a misleading "CORS settings" error.
- **Fix:** add the bucket origin to `connect-src`, or fall back to a proxied upload.

### 10. Direct-upload "finish" loads the whole file into memory. Medium, [read]
- **Where:** `src/core.js:1212-1215` and `src/storage.js:121`.
- **What's wrong:** the presigned PUT does not limit the file size, and `/finish` reads the whole object into memory before checking its size.
- **Impact:** an editor can upload gigabytes and run the server out of memory.
- **Fix:** check the size with a HEAD request first, or use a presigned POST with `content-length-range`.

## Security hardening

- **Rate limits and client IPs** (`src/index.js:20`, `src/core.js:729`, docs):
  - There is no trusted-proxy option. Behind nginx or Vercel every visitor shares one IP bucket, so 50 failed logins in 15 minutes lock everyone out.
  - `handle()` defaults the IP to `'unknown'`, which has the same effect.
  - The Hono and Next examples in `docs/frameworks.md` trust a raw `x-forwarded-for` header, which clients can forge.
  - The per-email limit lets anyone keep a known admin locked out.
  - Fix: add a `trustProxy` / `getIp` option, bucket IPv6 addresses by /64, and soften the per-email lockout.
- **Refresh tokens** (`src/core.js:1400`): reusing an old refresh token is not detected. Keep used records and revoke the whole family on reuse, as OAuth 2.1 recommends.
- **Consent page** (`src/client/oauth.js:63`): anyone can register an app with any name, such as "Claude", pointing at any domain. Show the destination host prominently, label the app "unverified", and warn before granting admin level to dynamically registered apps.
- **`GET /collections/:name/options`** (`src/core.js:1071`): there is no scope check, so a scoped editor can list draft titles in other collections.
- **Non-constant-time comparisons:** the CSRF token (`core.js:1511`) and the 2FA ticket HMAC (`core.js:748`) are compared with `!==`. Use `timingSafeEqual`.
- **Storage growth** (`core.js:1325`, `:574`):
  - Expired OAuth access tokens are never deleted, at roughly 24 a day per connected app.
  - Removing a connection leaves its child tokens behind.
  - Abandoned `sso/` start records are never deleted.
  - `GET /tokens` reads every token record, so it gets slower over time.
- **Preview token in the address bar** (`src/client/cms.js:8`): `?cms-preview=` stays in the URL and can leak through Referer. Strip it with `history.replaceState`.
- **Stdio MCP crash** (`src/mcp.js:214`): a `null` JSON-RPC message crashes the server. MCP arguments `offset` and `limit` go into query strings without encoding (`mcp.js:96`, `:197`).

## Correctness and UX

- **Failed saves throw away typing** (`src/client/cms.js:463-470`): when a click-to-edit save fails (conflict, expired session, offline), the element is repainted with the old value, so the editor's typing is lost. There is also no `beforeunload` guard in either the page editor or the dashboard.
- **Collection names can replace dashboard tabs** (`src/client/admin.js:578`): a collection called `content`, `media`, `users`, `account` or `review` overwrites that built-in screen.
- **Rendering edge cases in `src/render.js`:**
  - `:129` finds `</head>` in a lowercased copy of the page. Characters such as `İ` change length when lowercased, so the insert position can be wrong and break the head.
  - `:113` mishandles implicitly closed tags such as `<p>a<p>b`, and drops content.
  - A `<title data-cms>` in the head gets two overlapping replacements.
  - An existing JSON-LD script is duplicated rather than replaced, because of the random id.
- **Errors are reported as 400** (`src/index.js:21-24`): `toNode` turns every error, including storage outages, into 400 "Bad request". It should pass the error to `next(err)` or return a 500. It also buffers the whole response in memory before sending it.
- **Database index updates** (`src/database.js:127`): `sync` runs DELETE then INSERT without a transaction, so a query in between can briefly miss the item.
- **Sitemap** (`src/seo.js:130`): one invalid `lastmod` date makes the whole sitemap throw.
- **Number filters** (`src/collections.js:178`): an empty `where` value on a number field matches 0.
- **File locks** (`src/storage.js:28-41`): stale-lock removal can race between two processes, and files are not fsynced before the rename.
- **Keyboard access to editing** (`src/client/cms.js:519`): editing starts only on a mouse click. There are no focus or Escape/Enter handlers, the status message has no `aria-live`, and the symbol-only buttons have no labels.
- **CLI:** `--help` exits 1, and `--config` with no value crashes.
- **Script loading** (`src/client/cms.js:4`): `document.currentScript.src` is null when the script is loaded as a module or injected dynamically, and the whole client fails.
- **Redirects form** (dashboard): it offers only 301 and 302, though the server supports 307 and 308.

## Performance and maintainability

- **Every request reads everything:** with file or S3 storage, each `renderPage` reads every entry, and each `find` reads every item in the collection (`records.js:7-11`, `:35`). The memory cache clears itself completely once it passes 20,000 records, so a large site keeps re-reading everything. Switch to an LRU and read only the keys a page uses.
- **`src/core.js` is a 93 KB single closure:** it holds auth, sessions, OAuth, media, collections, SEO and export. Findings 1 and 4 and the options-scope gap all come from permission checks done by regex on the URL path in `serve()`. Better: declare per-route metadata (`{ role, tokens, scope }`) that is enforced in one place, and split the file into modules.
- **Very long lines:** many lines are several hundred characters long, which makes review and diffs hard. Add a formatter (Prettier) and a linter.
- **Tests:** 69 tests is thin for this much surface. Every finding above should get a regression test, especially the token, scope and CLI ones.

## Packaging and docs

- **Dead links in the npm package:** `"files"` leaves out `docs/` and `example/`, but README and `llms.txt` link to them.
- **Licence:** `"license": "UNLICENSED"` means proprietary, which is odd for a drop-in library. Pick a licence.
- **Missing metadata:** add `repository`, `keywords`, `homepage` and types (or JSDoc `.d.ts`).
- **Node version:** `engines` says `>=22`, but SQLite needs 22.13 or later.
- **Not a git repository:** the project has no git history yet. Initialise one before making fixes, so changes can be reviewed.

## Checked and found sound

- **Passwords:** hashed with scrypt (N=2^15).
- **Sessions:** `__Host-` cookies with SameSite=Strict, rotated at login, revoked through the epoch counter.
- **Password reset:** tokens work once and expire after 1 hour, and links use the configured origin.
- **TOTP:** codes cannot be replayed.
- **OAuth:** PKCE S256 enforced, exact redirect_uri matching, single-use codes spent by compare-and-swap.
- **Consent page:** strict CSP and `frame-ancestors 'none'`.
- **SQL:** queries are parameterised and identifiers are validated.
- **File storage:** keys are validated, so path traversal is blocked.
- **Uploads:** identified by magic bytes and served sandboxed with nosniff.
- **Webhooks:** not open to SSRF, because their addresses come from config only.
- **Client scripts:** no DOM XSS found. Text uses `textContent`, and links pass through `safeUrl`.
- **Editor UI:** lives in a shadow root and does not leak into the host page.
- **Example app:** runs, and the README API calls match the real exports.
