import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { accountDestination, safeNext, tokenFromHash } from '../../src/live/nav.ts';

describe('where to go after signing in', () => {
  it('keeps a same-site path, query and fragment', () => {
    assert.equal(safeNext('/app/abc?x=1'), '/app/abc?x=1');
    assert.equal(safeNext('/join#t=abc'), '/join#t=abc');
  });

  it('only sends known return routes and navigation fields to an account provider', () => {
    const id = '8f14e45f-ceea-4c7a-9a5b-2b1c1c2d3e4f';
    const workspace = '/app/' + id;
    for (const route of ['/app', '/app#join', '/join', '/app/settings', '/app/settings?workspace=' + id,
      workspace, workspace + '?tab=repositories', workspace + '#security']) {
      assert.equal(accountDestination(route), route);
    }
    assert.equal(accountDestination('/join#t=private-invite'), '/join');
    assert.equal(accountDestination(workspace + '?tab=reviews&code=private#t=private'), workspace + '?tab=reviews');
    assert.equal(accountDestination(workspace + '?tab=unknown'), workspace);
    assert.equal(accountDestination('/app/settings?workspace=' + id + '&workspace=other'), '/app/settings');
    for (const route of ['//outside.example', '/api/sync', '/app?token=private', '/app/other', '/sign-in?token=private']) {
      assert.equal(accountDestination(route), '/app');
    }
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
