import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { safeNext, tokenFromHash } from '../../src/live/nav.ts';

describe('where to go after signing in', () => {
  it('keeps a same-site path, query and fragment', () => {
    assert.equal(safeNext('/app/abc?x=1'), '/app/abc?x=1');
    assert.equal(safeNext('/join#t=abc'), '/join#t=abc');
  });

  it('never follows an address that could leave the site', () => {
    for (const bad of ['https://evil.example/', '//evil.example', '/\\evil.example', 'javascript:alert(1)', 'app', '', '/app\nSet-Cookie: x=1', '/app\u0000', 'x'.repeat(301)]) {
      assert.equal(safeNext(bad), '/app', JSON.stringify(bad.slice(0, 30)));
    }
    assert.equal(safeNext(null), '/app');
    assert.equal(safeNext(undefined, '/x'), '/x');
  });
});

describe('the join token in the address fragment', () => {
  it('reads a well-formed token', () => {
    assert.equal(tokenFromHash('#t=AbCdEfGhIjKlMnOp-_123'), 'AbCdEfGhIjKlMnOp-_123');
  });

  it('refuses anything else, including a short token and extra parameters', () => {
    for (const bad of ['', '#', '#t=', '#t=short', '#x=AbCdEfGhIjKlMnOp-_123', '#t=AbCdEfGhIjKlMnOp-_123&y=1', '#t=AbCdEfGhIjKlMnOp 123', `#t=${'a'.repeat(201)}`]) {
      assert.equal(tokenFromHash(bad), null, JSON.stringify(bad.slice(0, 30)));
    }
  });
});
