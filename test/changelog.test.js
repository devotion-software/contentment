import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { releaseNotes } from '../scripts/release-notes.js';

const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('the changelog has a section for unreleased changes, and notes for every version from 1.0.0', () => {
  assert.match(changelog, /^## \[Unreleased\]$/m);
  // Versions before 1.0.0 were never published, so they have no notes.
  if (!version.startsWith('0.')) {
    assert.ok(releaseNotes(changelog, version), `CHANGELOG.md needs a "## [${version}]" section with notes`);
  }
});

test('release notes: one section, without the next one or the link list', () => {
  const sample = [
    '# Changelog',
    '## [Unreleased]',
    '## [1.1.0] - 2027-01-02',
    '### Added',
    '- Two',
    '## [1.0.0]',
    '- One',
    '',
    '[1.1.0]: https://example.test/1.1.0',
  ].join('\n');
  assert.equal(releaseNotes(sample, '1.1.0'), '### Added\n- Two');
  assert.equal(releaseNotes(sample, '1.0.0'), '- One');
  assert.equal(releaseNotes(sample, 'Unreleased'), null, 'an empty section has no notes');
  assert.equal(releaseNotes(sample, '2.0.0'), null);
  assert.equal(releaseNotes(sample, '1.1'), null, 'a version is matched whole');
});
