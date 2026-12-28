// Incremental refresh for an open workspace: poll the dynamic tables, back off when the server is not
// answering, stop while the tab is hidden, and say how fresh the screen is. No timers or DOM here:
// they are injected, so the behaviour is tested without waiting.

export type PollerState = { status: 'idle' | 'loading' | 'waiting' | 'paused'; failures: number; nextInMs: number | null; lastOkAt: number | null };

export type PollerDeps = {
  /** Resolves true when the refresh worked. Must not throw; a throw counts as a failure. */
  load: (manual: boolean) => Promise<boolean>;
  visible: () => boolean;
  now: () => number;
  schedule: (fn: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  random?: () => number;
  baseMs?: number;
  capMs?: number;
  onState?: (s: PollerState) => void;
};

export const BASE_POLL_MS = 15_000;
export const MAX_POLL_MS = 120_000;

/** 15 s, then 30, 60, 120 and no more; ±10 % so many tabs do not call in step. */
export function nextDelay(failures: number, base = BASE_POLL_MS, cap = MAX_POLL_MS, random: () => number = Math.random): number {
  const raw = Math.min(cap, base * 2 ** Math.max(0, failures));
  return Math.min(cap, Math.round(raw * (0.9 + 0.2 * random())));
}

export function createPoller(d: PollerDeps) {
  const base = d.baseMs ?? BASE_POLL_MS;
  const cap = d.capMs ?? MAX_POLL_MS;
  const state: PollerState = { status: 'idle', failures: 0, nextInMs: null, lastOkAt: null };
  let timer: unknown = null;
  let running = false;
  let loading = false;
  let epoch = 0;
  let queued: 'manual' | 'auto' | null = null;
  const emit = () => d.onState?.({ ...state });
  const clear = () => {
    if (timer !== null) d.cancel(timer);
    timer = null;
  };

  const arm = () => {
    clear();
    if (!running) return;
    if (!d.visible()) {
      queued = null;
      state.status = 'paused';
      state.nextInMs = null;
      emit();
      return;
    }
    const ms = nextDelay(state.failures, base, cap, d.random);
    state.status = 'waiting';
    state.nextInMs = ms;
    timer = d.schedule(() => void tick(), ms);
    emit();
  };

  const tick = async (manual = false): Promise<void> => {
    clear();
    if (!running) return;
    if (!d.visible()) return arm();
    if (loading) {
      // One follow-up read, preserving a request for a complete snapshot.
      if (manual || !queued) queued = manual ? 'manual' : 'auto';
      return;
    }
    const started = epoch;
    loading = true;
    state.status = 'loading';
    state.nextInMs = null;
    emit();
    let okay = false;
    try {
      okay = await d.load(manual);
    } catch {
      okay = false;
    }
    loading = false;
    if (!running) return;
    if (started === epoch) {
      if (okay) {
        state.failures = 0;
        state.lastOkAt = d.now();
      } else state.failures += 1;
    }
    if (queued) {
      const full = queued === 'manual';
      queued = null;
      return tick(full);
    }
    // A restart already set up its own timer.
    if (started === epoch) arm();
  };

  return {
    start() {
      if (running) return;
      running = true;
      arm();
    },
    stop() {
      running = false;
      epoch += 1;
      queued = null;
      clear();
      state.status = 'idle';
      state.nextInMs = null;
      emit();
    },
    /** The Refresh button, and returning to the tab. Runs now, once, even if a refresh is in flight. */
    refreshNow: () => tick(true),
    visibilityChanged() {
      if (!running) return;
      if (d.visible()) {
        // Coming back: refresh at once when the screen is older than one interval.
        if (state.lastOkAt === null || d.now() - state.lastOkAt >= base) void tick();
        else arm();
      } else arm();
    },
    state: () => ({ ...state }),
  };
}

/** "Updated 12 s ago": the freshness label. Rounded so a screen reader is not spammed. */
export function freshnessLabel(nowMs: number, fetchedAt: string | null): string {
  if (!fetchedAt) return 'Not loaded yet';
  const s = Math.max(0, Math.round((nowMs - Date.parse(fetchedAt)) / 1000));
  if (s < 10) return 'Updated just now';
  if (s < 60) return `Updated ${Math.floor(s / 10) * 10} seconds ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `Updated ${m} ${m === 1 ? 'minute' : 'minutes'} ago`;
  return 'Updated over an hour ago';
}
