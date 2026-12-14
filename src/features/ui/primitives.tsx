import { StatusText } from '../preferences/Preferences.tsx';
import type { CSSProperties, ReactNode } from 'react';

export type ShapeKind = 'circle' | 'diamond' | 'square' | 'triangle' | 'ring';

/** Small inline shapes so status never depends on colour alone. */
export function Shape({ kind, size = 12 }: { kind: ShapeKind; size?: number }) {
  const s = size;
  const common = { width: s, height: s, viewBox: '0 0 12 12', 'aria-hidden': true as const, focusable: false as const };
  switch (kind) {
    case 'circle':
      return <svg {...common}><circle cx="6" cy="6" r="5" fill="currentColor" /></svg>;
    case 'diamond':
      return <svg {...common}><path d="M6 0.5 11.5 6 6 11.5 0.5 6Z" fill="currentColor" /></svg>;
    case 'square':
      return <svg {...common}><rect x="1" y="1" width="10" height="10" rx="1.5" fill="currentColor" /></svg>;
    case 'triangle':
      return <svg {...common}><path d="M6 0.8 11.6 11H0.4Z" fill="currentColor" /></svg>;
    case 'ring':
      return <svg {...common}><circle cx="6" cy="6" r="4.3" fill="none" stroke="currentColor" strokeWidth="2" /></svg>;
  }
}

const SHAPE: Record<string, ShapeKind> = {
  ready: 'circle', current: 'circle', confirmed: 'circle', done: 'circle',
  'needs-verification': 'diamond', pending: 'diamond', stale: 'diamond', waiting: 'diamond', inferred: 'diamond', doing: 'diamond', open: 'diamond',
  incomplete: 'square', missing: 'square', todo: 'square', 'not-satisfied': 'square',
  blocked: 'triangle', failed: 'triangle', changed: 'triangle',
  unconfigured: 'ring', cancelled: 'ring', reviewed: 'ring', excluded: 'ring', hypothetical: 'ring',
};

export const STATE_LABEL: Record<string, string> = {
  ready: 'Ready', current: 'Current', confirmed: 'Confirmed', done: 'Done',
  'needs-verification': 'Needs verification', pending: 'Running', stale: 'Stale', waiting: 'Waiting', inferred: 'Inferred', doing: 'In progress', open: 'Open',
  incomplete: 'Incomplete', missing: 'Missing', todo: 'To do', 'not-satisfied': 'Not satisfied',
  blocked: 'Blocked', failed: 'Failed', changed: 'Changed',
  unconfigured: 'Unconfigured', cancelled: 'Cancelled', reviewed: 'Reviewed', excluded: 'Excluded', hypothetical: 'Hypothetical',
};

export function StatePill({ state, label }: { state: string; label?: string }) {
  return (
    <span className={`pill pill-${state}`} data-state={state}>
      <Shape kind={SHAPE[state] ?? 'ring'} />
      <span><StatusText>{label ?? STATE_LABEL[state] ?? state}</StatusText></span>
    </span>
  );
}

export function Wordmark({ href = '/', sub }: { href?: string; sub?: ReactNode }) {
  return (
    <a className="wordmark" href={href}>
      <svg className="brand-icon" width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="6" cy="6" r="3"/><circle cx="22" cy="6" r="3"/><circle cx="6" cy="22" r="3"/>
        <path d="M6 9v10M6 19c0-8 16-2 16-10"/>
      </svg>
      relay<span className="dot">.</span>
      {sub ? <span className="wordmark-sub">{sub}</span> : null}
    </a>
  );
}

export function Notice({ tone = 'info', children, role }: { tone?: 'info' | 'warn' | 'err' | 'ok'; children: ReactNode; role?: 'status' | 'alert' }) {
  return (
    <div className={`notice ${tone === 'info' ? '' : tone}`} {...(role ? { role } : {})}>
      {children}
    </div>
  );
}

export function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  return (
    <span className="progress" role="img" aria-label={`${label}: ${done} of ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <i key={i} className={i < done ? 'on' : ''} />
      ))}
    </span>
  );
}

/**
 * A table that may be wider than the screen. The wrapper scrolls sideways, so it must be reachable
 * and operable by keyboard (a scrollable region needs focus) and have a name.
 */
export function TableWrap({ label, children, style }: { label: string; children: ReactNode; style?: CSSProperties }) {
  return (
    // A scrollable region has to be focusable so keyboard users can scroll it (WCAG 2.1.1).
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="table-wrap" role="region" aria-label={label} tabIndex={0} {...(style ? { style } : {})}>
      {children}
    </div>
  );
}
