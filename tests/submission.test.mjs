import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const validator = resolve('scripts/validate-submission.mjs');
const check = (cwd, draft = true) => spawnSync(process.execPath, [validator, ...(draft ? ['--draft'] : [])], {
  cwd, encoding: 'utf8', timeout: 10000,
});

function fixture(t, name, transform) {
  const cwd = mkdtempSync(join(tmpdir(), 'relay-submission-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const file of ['submission', 'LICENSE', 'README.md', 'amplify.jsonc']) cpSync(file, join(cwd, file), { recursive: true });
  const path = join(cwd, 'submission', name);
  const original = readFileSync(path, 'utf8');
  const changed = transform(original);
  assert.notEqual(changed, original);
  writeFileSync(path, changed);
  return cwd;
}

test('the competition materials pass offline without public probes', () => {
  const result = check(process.cwd());
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /No public links checked/);
});

test('an incomplete article cannot pass a final check or trigger public probes', t => {
  const cwd = fixture(t, 'article.md', s => s.replace('[Try Relay](', '[Try Relay]({{MISSING}}'));
  const result = check(cwd, false);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /OPEN +Unresolved publishing fields/);
  assert.match(result.stdout, /Public probes deferred/);
});

test('draft mode rejects a different source in the project copy', t => {
  const cwd = fixture(t, 'project.md', s => s.replace('github.com/Tazio0/relay', 'github.com/Tazio0/another-project'));
  const result = check(cwd);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /OPEN +Read the source URL/);
});

test('captions must be chronological and shorter than three minutes', t => {
  for (const mutate of [
    s => s.replace(/(\r?\n2\r?\n)\d\d:\d\d:\d\d,\d{3}/, (_, lead) => lead + '00:00:00,000'),
    s => s.trimEnd().replace(/--> \d\d:\d\d:\d\d,\d{3}(?=\r?\n(?:[^\n]+\r?\n)?[^\n]+$)/, '--> 00:03:00,000'),
  ]) {
    const result = check(fixture(t, 'the-green-check.srt', mutate));
    assert.equal(result.status, 1);
    assert.match(result.stdout, /OPEN +Ordered captions/);
  }
});

test('the disclosure must be spoken as well as included in the description', t => {
  const result = check(fixture(t, 'the-green-check.srt', s => s.replace(/AWS Amplify your Ideas Competition/i, 'the project')));
  assert.equal(result.status, 1);
  assert.match(result.stdout, /OPEN +Spoken competition disclosure/);
  const tag = check(fixture(t, 'video-description.md', s => 'Intro\n' + s));
  assert.equal(tag.status, 1);
  assert.match(tag.stdout, /OPEN +First video description token/);
});
