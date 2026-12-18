# Upgrading Contentment

Contentment is a library inside your site, so it cannot update itself the way WordPress does. This page says what to do
when a new version comes out. The dashboard's version widget links here when `updateCheck: true` finds one.

## Every upgrade

1. **Read the notes** for each version between yours and the new one, below and in [CHANGELOG.md](../CHANGELOG.md).
   Versions follow [Semantic Versioning](https://semver.org/): a new major version (2.0.0) may need changes to your
   code or config; minor (1.1.0) and patch (1.0.1) versions do not.
2. **Back up** first: `npx contentment export backup.jsonl --config contentment.config.js` (it holds password hashes:
   keep it private).
3. **Install** it: `npm install contentment@latest` (or the version you chose).
4. **Check** it: `npx contentment doctor --config contentment.config.js` and
   `npx contentment scan <your HTML> --config contentment.config.js`, then run your own tests.
5. **Deploy**, then sign in to the dashboard and open a page in the editor to see that all is well.

Stored content never needs converting by hand: Contentment reads what older versions wrote, and updates it as it is
saved. Never edit `cms-data/` or the `contentment*` tables yourself.

If something goes wrong, install the version you had before (`npm install contentment@<old version>`); restore the
backup only if the notes for the new version say older versions cannot read what it writes.

## Notes for each version

Each version from 1.0.0 has a section here, newest first, in this shape (sections with nothing to say keep the heading
and say "Nothing to do."). It is added to that version's release notes on GitHub.

```md
## [X.Y.Z]

**Who needs to act:** everyone / sites using <feature> / nobody.

### Breaking changes
- What changed, what breaks, and what to write instead (before and after code).

### Config changes
- Options added, renamed or with a new default, and whether to set them.

### Steps
1. Anything to run once (a CLI command), in order.
```

## [Unreleased]

Changes since 0.13 that someone upgrading from a 0.x build should know about. When 1.0.0 is released this becomes its
section.

**Who needs to act:** sites that relied on deleting being final.

### Config changes

- **The bin** (`bin`, default `{ days: 30 }`): deleting an item, a page or a file now moves it to the bin, where it can be
  restored, and it is erased after 30 days. Set `bin: false` to keep deleting final.
- **Taxonomies** (`archive` on a collection) and **feeds** (`feed`) are new and off unless set.

### Steps

Nothing to run.
