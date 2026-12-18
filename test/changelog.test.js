import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fullNotes, releaseNotes } from '../scripts/release-notes.js';

const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const upgrading = readFileSync(new URL('../docs/upgrading.md', import.meta.url), 'utf8');
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('the changelog has a section for unreleased changes, and notes for every version from 1.0.0', () => {
  assert.match(changelog, /^## \[Unreleased\]$/m);
  // Versions before 1.0.0 were never published, so they have no notes.
  if (!version.startsWith('0.')) {
    assert.ok(releaseNotes(changelog, version), `CHANGELOG.md needs a "## [${version}]" section with notes`);
  }
});

test('every version from 1.0.0 has upgrade notes, which go into its release notes', () => {
  assert.match(upgrading, /^## \[Unreleased\]$/m);
  if (!version.startsWith('0.')) {
    assert.ok(releaseNotes(upgrading, version), `docs/upgrading.md needs a "## [${version}]" section (it may say "Nothing to do.")`);
    assert.match(fullNotes(changelog, upgrading, version), /## Upgrading/);
  }
  assert.equal(fullNotes('## [1.0.0]\n- One', '## [1.0.0]\nNothing to do.', '1.0.0'), '- One\n\n## Upgrading\n\nNothing to do.');
  assert.equal(fullNotes('## [1.0.0]\n- One', '', '1.0.0'), '- One');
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
