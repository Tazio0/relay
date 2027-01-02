import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fail, friendlyError } from '../../src/live/errors.ts';
import { createPoller, freshnessLabel, nextDelay, type PollerState } from '../../src/live/refresh.ts';

/** A clock and timer the test drives by hand, so no test waits for real time. */
function world(opts: { visible?: boolean } = {}) {
  let t = 1_000_000;
  let visible = opts.visible ?? true;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let nextId = 1;
  const loads: number[] = [];
  const states: PollerState[] = [];
  let results: boolean[] = [];
  const poller = createPoller({
    load: async () => {
      loads.push(t);
      const r = results.shift() ?? true;
      return r;
    },
    visible: () => visible, now: () => t, random: () => 0.5, // 0.5 → exactly the base delay
    schedule: (fn, ms) => { const id = nextId++; timers.set(id, { at: t + ms, fn }); return id; },
    cancel: (h) => { timers.delete(h as number); },
    onState: (s) => states.push(s),
  });
  const advance = async (ms: number) => {
    t += ms;
    for (const [id, tm] of [...timers]) if (tm.at <= t) { timers.delete(id); tm.fn(); }
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
  };
  return { poller, advance, loads, states, timers, setVisible: (v: boolean) => { visible = v; }, setResults: (r: boolean[]) => { results = r; }, now: () => t };
}

describe('refresh scheduling', () => {
  it('backs off 15 s → 30 → 60 → 120 and stays at 120, with jitter inside ±10 %', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 9].map((n) => nextDelay(n, 15_000, 120_000, () => 0.5)), [15_000, 30_000, 60_000, 120_000, 120_000, 120_000]);
    assert.equal(nextDelay(0, 15_000, 120_000, () => 0), 13_500);
    assert.equal(nextDelay(0, 15_000, 120_000, () => 1), 16_500);
  });

  it('polls on a timer, goes back to the base interval after a success, and backs off after failures', async () => {
    const w = world();
    w.setResults([false, false, true, true]);
    w.poller.start();
    assert.equal(w.poller.state().nextInMs, 15_000);
    await w.advance(15_000); // load 1 fails → next in 30 s
    assert.equal(w.loads.length, 1);
    assert.equal(w.poller.state().failures, 1);
    assert.equal(w.poller.state().nextInMs, 30_000);
    await w.advance(29_000);
    assert.equal(w.loads.length, 1, 'not yet');
    await w.advance(1_000); // load 2 fails → next in 60 s
    assert.equal(w.loads.length, 2);
    assert.equal(w.poller.state().nextInMs, 60_000);
    await w.advance(60_000); // load 3 works → back to 15 s
    assert.equal(w.poller.state().failures, 0);
    assert.equal(w.poller.state().nextInMs, 15_000);
    assert.equal(w.poller.state().lastOkAt, w.now());
    w.poller.stop();
    await w.advance(120_000);
    assert.equal(w.loads.length, 3, 'a stopped poller never loads again');
    assert.equal(w.timers.size, 0);
  });

  it('pauses while the tab is hidden and refreshes at once on return when the screen is old', async () => {
    const w = world();
    w.poller.start();
    await w.advance(15_000);
    assert.equal(w.loads.length, 1);
    w.setVisible(false);
    w.poller.visibilityChanged();
    assert.equal(w.poller.state().status, 'paused');
    assert.equal(w.timers.size, 0, 'no timer runs in a hidden tab');
    await w.advance(10 * 60_000);
    assert.equal(w.loads.length, 1);
    w.setVisible(true);
    w.poller.visibilityChanged();
    await w.advance(0);
    assert.equal(w.loads.length, 2, 'it refreshed on return');
  });

  it('does not refresh on return when the screen is fresh, and never overlaps two loads', async () => {
    const w = world();
    w.poller.start();
    await w.advance(15_000);
    w.setVisible(false);
    w.poller.visibilityChanged();
    await w.advance(3_000);
    w.setVisible(true);
    w.poller.visibilityChanged();
    await w.advance(0);
    assert.equal(w.loads.length, 1, 'only 3 s old: no extra call');
    assert.equal(w.poller.state().status, 'waiting');
    await Promise.all([w.poller.refreshNow(), w.poller.refreshNow(), w.poller.refreshNow()]);
    assert.ok(w.loads.length <= 3, `manual refresh coalesces (${w.loads.length} loads)`);
  });

  it('treats a load that throws as a failed refresh', async () => {
    let n = 0;
    const p = createPoller({ load: async () => { n += 1; throw new Error('network'); }, visible: () => true, now: () => 0, schedule: () => 1, cancel: () => undefined });
    p.start();
    await p.refreshNow();
    assert.equal(n, 1);
    assert.equal(p.state().failures, 1);
  });
});

describe('freshness label and friendly errors', () => {
  const at = (s: number) => new Date(1_000_000_000_000 - s * 1000).toISOString();
  const now = 1_000_000_000_000;
  it('says how old the screen is in rounded plain words', () => {
    assert.equal(freshnessLabel(now, null), 'Not loaded yet');
    assert.equal(freshnessLabel(now, at(3)), 'Updated just now');
    assert.equal(freshnessLabel(now, at(27)), 'Updated 20 seconds ago');
    assert.equal(freshnessLabel(now, at(60)), 'Updated 1 minute ago');
    assert.equal(freshnessLabel(now, at(190)), 'Updated 3 minutes ago');
    assert.equal(freshnessLabel(now, at(7200)), 'Updated over an hour ago');
  });
  it('turns database wording into a sentence that says what to do, and keeps deliberate messages', () => {
    assert.match(friendlyError({ code: '28000', message: 'sign in required' }).message, /Sign in again/);
    assert.match(friendlyError({ code: '42501', message: 'new row violates row-level security policy for table "x"' }).message, /role/);
    assert.equal(friendlyError({ code: '42501', message: 'only an owner can create join links' }).message, 'Only an owner can create join links.');
    assert.match(friendlyError({ code: '40001', message: 'stale_version: reload' }).message, /Someone changed this/);
    assert.equal(friendlyError({ code: 'P0001', message: 'This join link is not valid' }).message, 'This join link is not valid');
    assert.match(friendlyError({ message: 'TypeError: Failed to fetch' }).message, /Could not reach the server/);
    const generic = friendlyError({ code: 'XX000', message: 'relation "private.secret_table" does not exist at character 14' });
    assert.ok(!generic.message.includes('secret_table'), 'internals never reach the screen');
    assert.equal(fail('x').ok, false);
  });
});

describe('poller recovery', () => {
  it('caps the final delay even with positive jitter', () => {
    assert.equal(nextDelay(3, 15000, 120000, () => 0.99), 120000);
  });

  it('does not start requests while hidden, even with a retry queued', async () => {
    const w = world({visible:false});
    w.poller.start();
    await w.poller.refreshNow();
    assert.equal(w.loads.length, 0);
    w.setVisible(true);
    w.poller.visibilityChanged();
    const pending = w.poller.refreshNow();
    w.setVisible(false);
    w.poller.visibilityChanged();
    await pending;
    await w.advance(0);
    assert.equal(w.loads.length, 1);
    assert.equal(w.poller.state().status, 'paused');
    assert.equal(w.timers.size, 0);
  });

  it('ignores old results and queued work after a restart', async () => {
    const w = world();
    w.setResults([false, true]);
    w.poller.start();
    const pending = w.poller.refreshNow();
    void w.poller.refreshNow();
    w.poller.stop();
    w.poller.start();
    await pending;
    assert.equal(w.loads.length, 1);
    assert.deepEqual(w.poller.state(), {status:'waiting',failures:0,nextInMs:15000,lastOkAt:null});
    assert.equal(w.timers.size, 1);
    await w.advance(15000);
    assert.equal(w.loads.length, 2);
  });
});

it('unexpected short database errors stay private even on application error codes', () => {
  for (const code of ['42501', 'P0001', 'XX000']) {
    const failure = friendlyError({ code, message: 'private.workspace: contact person@example.invalid' });
    assert.doesNotMatch(failure.message, /workspace:|example|private/);
    assert.equal(failure.code,code);
  }
});
