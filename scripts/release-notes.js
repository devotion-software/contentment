#!/usr/bin/env node
// Prints one version's GitHub release notes: its section of CHANGELOG.md, then its upgrade notes from
// docs/upgrading.md.
// Usage: node scripts/release-notes.js 1.1.0
import { readFileSync } from 'node:fs';

/** The body of the "## [version]" section of a changelog, or null when there is none or it is empty. */
export function releaseNotes(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start === -1) return null;
  let end = lines.findIndex((l, i) => i > start && /^## \[/.test(l));
  if (end === -1) end = lines.length;
  // Link definitions at the end of the file belong to the whole changelog, not the last section.
  const body = lines
    .slice(start + 1, end)
    .filter((l) => !/^\[[^\]]+\]: /.test(l))
    .join('\n')
    .trim();
  return body || null;
}

/** The release notes: what changed, then how to upgrade (when docs/upgrading.md has a section for the version). */
export function fullNotes(changelog, upgrading, version) {
  const changes = releaseNotes(changelog, version);
  if (!changes) return null;
  const upgrade = releaseNotes(upgrading, version);
  return upgrade ? `${changes}\n\n## Upgrading\n\n${upgrade}` : changes;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const version = process.argv[2];
  if (!version) {
    console.error('Usage: node scripts/release-notes.js <version>');
    process.exit(2);
  }
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const notes = fullNotes(read('../CHANGELOG.md'), read('../docs/upgrading.md'), version);
  if (!notes) {
    console.error(`CHANGELOG.md has no notes for ${version}`);
    process.exit(1);
  }
  console.log(notes);
}
