// Versioned local progress for the demo. The state machine never depends on storage: if
// localStorage is missing, full, blocked or holds something unreadable, the demo keeps
// working in memory and says so.

import { deriveModel } from './model.ts';
import { DEPENDENCIES, SAMPLE_EVENTS } from './parcelroom.ts';
import { initialState, STATE_VERSION } from './state.ts';
import type { DemoState } from './state.ts';

export const STORAGE_KEY = 'relay.demo.progress';
export const STORAGE_VERSION = 1;

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type UiProgress = { guideStep: number; guideDismissed: boolean };
export const initialUi = (): UiProgress => ({ guideStep: 0, guideDismissed: false });

export type Loaded = {
  state: DemoState;
  ui: UiProgress;
  source: 'fresh' | 'restored' | 'discarded';
  /** Plain-language reason when saved progress was ignored. */
  reason?: string;
};

const KNOWN_CHANGE_IDS = new Set(Object.values(SAMPLE_EVENTS).map((e) => e.change.id));
const KNOWN_EDGE_IDS = new Set(DEPENDENCIES.map((e) => e.id));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Throws a short reason if the saved state cannot be trusted. */
function check(state: unknown): asserts state is DemoState {
  if (!isRecord(state)) throw new Error('not an object');
  if (state.v !== STATE_VERSION) throw new Error(`state version ${String(state.v)} is not ${STATE_VERSION}`);
  for (const key of ['changes', 'decisions', 'evidence', 'findingReviews', 'planHistory', 'tasks', 'followUp']) {
    if (!Array.isArray(state[key])) throw new Error(`${key} is missing`);
  }
  if (!Number.isSafeInteger(state.seq) || (state.seq as number) < 0) throw new Error('seq is invalid');
  if (!isRecord(state.constraints) || typeof state.constraints.keepMigration !== 'boolean' || typeof state.constraints.keepContract !== 'boolean') throw new Error('constraints are invalid');
  if (!isRecord(state.estimates)) throw new Error('estimates are invalid');
  for (const c of state.changes as { id?: unknown }[]) if (!isRecord(c) || typeof c.id !== 'string' || !KNOWN_CHANGE_IDS.has(c.id)) throw new Error('unknown change');
  for (const d of state.decisions as { edgeId?: unknown }[]) if (!isRecord(d) || typeof d.edgeId !== 'string' || !KNOWN_EDGE_IDS.has(d.edgeId)) throw new Error('unknown edge decision');
  if ((state.evidence as unknown[]).length > 500 || (state.tasks as unknown[]).length > 500) throw new Error('too much data');
  // Last line of defence: everything the screens show must be derivable from it.
  deriveModel(state as DemoState);
}

export function loadProgress(storage: StorageLike | null): Loaded {
  const fresh = (source: Loaded['source'], reason?: string): Loaded => ({ state: initialState(), ui: initialUi(), source, ...(reason ? { reason } : {}) });
  if (!storage) return fresh('fresh');
  let raw: string | null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return fresh('fresh');
  }
  if (raw === null) return fresh('fresh');
  try {
    if (raw.length > 512 * 1024) throw new Error('saved progress is too large');
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) throw new Error('not an object');
    if (parsed.v !== STORAGE_VERSION) throw new Error(`saved by a different version (${String(parsed.v)})`);
    check(parsed.state);
    const ui = isRecord(parsed.ui) && Number.isInteger(parsed.ui.guideStep) && typeof parsed.ui.guideDismissed === 'boolean'
      ? { guideStep: Math.min(Math.max(parsed.ui.guideStep as number, 0), 6), guideDismissed: parsed.ui.guideDismissed }
      : initialUi();
    return { state: parsed.state, ui, source: 'restored' };
  } catch (e) {
    try {
      storage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    return fresh('discarded', `Saved progress could not be used (${e instanceof Error ? e.message : 'unreadable'}), so the demo started again.`);
  }
}

export type SaveOutcome = { persisted: boolean; reason?: string };

export function saveProgress(storage: StorageLike | null, state: DemoState, ui: UiProgress, savedAt: string): SaveOutcome {
  if (!storage) return { persisted: false, reason: 'This browser does not allow saving here, so progress lasts until you leave this page.' };
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ v: STORAGE_VERSION, savedAt, state, ui }));
    return { persisted: true };
  } catch {
    return { persisted: false, reason: 'This browser would not save progress (storage is full or blocked), so it lasts until you leave this page.' };
  }
}

export function clearProgress(storage: StorageLike | null): boolean {
  if (!storage) return true;
  try {
    storage.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** The browser's localStorage if it genuinely works, otherwise null. */
export function browserStorage(): StorageLike | null {
  try {
    const s = globalThis.localStorage;
    if (!s) return null;
    const probe = `${STORAGE_KEY}.probe`;
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

export function memoryStorage(): StorageLike & { dump(): Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}
