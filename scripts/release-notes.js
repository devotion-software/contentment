#!/usr/bin/env node
// Prints one version's section of CHANGELOG.md, for its GitHub release notes.
// Usage: node scripts/release-notes.js 0.14.0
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

if (import.meta.url === `file://${process.argv[1]}`) {
  const version = process.argv[2];
  if (!version) {
    console.error('Usage: node scripts/release-notes.js <version>');
    process.exit(2);
  }
  const notes = releaseNotes(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'), version);
  if (!notes) {
    console.error(`CHANGELOG.md has no notes for ${version}`);
    process.exit(1);
  }
  console.log(notes);
}
