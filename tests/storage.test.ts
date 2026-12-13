import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearProgress, initialUi, loadProgress, memoryStorage, saveProgress, STORAGE_KEY } from './fixtures/scenario/storage.ts';
import { applyAction, initialState } from './fixtures/scenario/state.ts';

const ctx = { now: () => '2026-12-12T10:00:00Z' };
const progressed = () => applyAction(initialState(), { type: 'apply-event', event: 'migration' }, ctx).state;

test('save then load restores the exact state and the guide position', () => {
  const store = memoryStorage();
  const state = progressed();
  assert.deepEqual(saveProgress(store, state, { guideStep: 3, guideDismissed: false }, '2026-12-12T10:00:00Z'), { persisted: true });
  const loaded = loadProgress(store);
  assert.equal(loaded.source, 'restored');
  assert.deepEqual(loaded.state, state);
  assert.deepEqual(loaded.ui, { guideStep: 3, guideDismissed: false });
});

test('nothing saved, or no storage at all, starts fresh without complaint', () => {
  assert.equal(loadProgress(memoryStorage()).source, 'fresh');
  const none = loadProgress(null);
  assert.equal(none.source, 'fresh');
  assert.deepEqual(none.state, initialState());
  assert.equal(saveProgress(null, initialState(), initialUi(), 'x').persisted, false);
});

test('broken, foreign or tampered progress is discarded with a reason, and removed', () => {
  const bad: Record<string, string> = {
    'not json': '{oops',
    'wrong envelope version': JSON.stringify({ v: 99, state: initialState(), ui: initialUi() }),
    'wrong state version': JSON.stringify({ v: 1, state: { ...initialState(), v: 2 }, ui: initialUi() }),
    'missing arrays': JSON.stringify({ v: 1, state: { v: 1, seq: 0 }, ui: initialUi() }),
    'unknown change': JSON.stringify({ v: 1, state: { ...initialState(), changes: [{ id: 'chg-evil' }] }, ui: initialUi() }),
    'unknown edge': JSON.stringify({ v: 1, state: { ...initialState(), decisions: [{ edgeId: 'x>y:z' }] }, ui: initialUi() }),
    'array root': '[]',
    'huge': 'x'.repeat(600 * 1024),
  };
  for (const [name, raw] of Object.entries(bad)) {
    const store = memoryStorage();
    store.setItem(STORAGE_KEY, raw);
    const loaded = loadProgress(store);
    assert.equal(loaded.source, 'discarded', name);
    assert.ok(loaded.reason, name);
    assert.deepEqual(loaded.state, initialState(), name);
    assert.equal(store.getItem(STORAGE_KEY), null, `${name} should be removed`);
  }
});

test('a storage that throws never breaks the demo', () => {
  const hostile = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('denied'); },
  };
  assert.equal(loadProgress(hostile).source, 'fresh');
  const saved = saveProgress(hostile, initialState(), initialUi(), 'x');
  assert.equal(saved.persisted, false);
  assert.match(saved.reason!, /until you leave this page/);
  assert.equal(clearProgress(hostile), false);
});

test('reset clears saved progress', () => {
  const store = memoryStorage();
  saveProgress(store, progressed(), initialUi(), 'x');
  assert.equal(clearProgress(store), true);
  assert.equal(loadProgress(store).source, 'fresh');
});

test('guide position is clamped', () => {
  const store = memoryStorage();
  store.setItem(STORAGE_KEY, JSON.stringify({ v: 1, state: initialState(), ui: { guideStep: 999, guideDismissed: true } }));
  assert.deepEqual(loadProgress(store).ui, { guideStep: 6, guideDismissed: true });
});
