import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { URL } from 'node:url';
import pkg from '../package.json' with { type: 'json' };

it('keeps the application, lockfile, release notes and version tags aligned', () => {
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  const notes = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  assert.equal(notes.match(/^## (.+)$/m)?.[1], pkg.version);
  const ref = process.env.GITHUB_REF;
  if (ref?.startsWith('refs/tags/v')) assert.equal(ref, 'refs/tags/v' + pkg.version);
});
