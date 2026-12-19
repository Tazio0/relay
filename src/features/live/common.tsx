'use client';

import type { ReactNode } from 'react';
import type { Analysis } from '../../domain/analysis.ts';
import type { LiveApi } from '../../live/api.ts';
import type { DomainModel } from '../../live/derive.ts';
import type { Res } from '../../live/errors.ts';
import type { ChangeRow, Snapshot } from '../../live/types.ts';

export type Section =
  | 'overview'
  | 'repositories'
  | 'graph'
  | 'impact'
  | 'recovery'
  | 'workboard'
  | 'chat'
  | 'releases'
  | 'members'
  | 'changes'
  | 'reviews'
  | 'issues'
  | 'contributors'
  | 'diagrams'
  | 'pipelines'
  | 'security'
  | 'documentation'
  | 'suggestions'
  | 'integrations';

export const SECTIONS: { id: Section; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'repositories', label: 'Repositories' },
  { id: 'graph', label: 'Dependency graph' },
  { id: 'impact', label: 'Impact' },
  { id: 'recovery', label: 'Recovery' },
  { id: 'workboard', label: 'Workboard' },
  { id: 'chat', label: 'Team chat' },
  { id: 'releases', label: 'Releases' },
  { id: 'members', label: 'Members' },
  { id: 'changes', label: 'Changes' },
  { id: 'reviews', label: 'Reviews' },
  { id: 'issues', label: 'Issues' },
  { id: 'contributors', label: 'Contributors' },
  { id: 'diagrams', label: 'Diagrams' },
  { id: 'pipelines', label: 'Pipelines' },
  { id: 'security', label: 'Security' },
  { id: 'documentation', label: 'Documentation' },
  { id: 'suggestions', label: 'Suggestions' },
  { id: 'integrations', label: 'Integrations' },
];

export type Ctx = {
  selectedBranch:string; selectedId?:string; browse:(id:string,branch?:string)=>void;
  snap: Snapshot;
  api: LiveApi;
  now: Date;
  /** The impact of the changes from the last 14 days: the same rule everywhere, so screens agree. */
  analysis: Analysis;
  model: DomainModel;
  openChanges: ChangeRow[];
  /** Runs a write, announces the outcome, and refreshes what changed. */
  /** `onWritten` runs the moment the write has succeeded, before the screen reloads, so input cleared there cannot swallow what a person types while the reload is in flight. */
  act: <T>(okText: string | ((d: T) => string), p: Promise<Res<T>>, onWritten?: (data: T) => void) => Promise<Res<T>>;
  refresh: () => Promise<void>;
  go: (s: Section) => void;
  drafts: Record<string, string>;
  setDraft: (key: string, value: string) => void;
  /** Forgets a draft, so the saved value shows again. */
  clearDraft: (key: string) => void;
  busy: boolean;
  /** Where the screen came back from GitHub, if it did. */
  query: URLSearchParams;
};

/** A labelled control. Every input has a visible label (no placeholder-only fields). */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label style={{ display: 'block' }}>
      <span>{label}</span>
      {hint ? <span className="muted small"> {hint}</span> : null}
      <br />
      {children}
    </label>
  );
}

export const when = (iso: string | null): string => {
  if (!iso) return 'never';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'unknown' : d.toISOString().replace('T', ' ').replace(/:\d{2}\.\d{3}Z$/, ' UTC').replace(/:\d{2}Z$/, ' UTC');
};

export const short = (sha: string | null) => (sha ? sha.slice(0, 7) : '');

export function RoleNote({ children }: { children: ReactNode }) {
  return <p className="muted small" style={{ margin: 0 }}>{children}</p>;
}

/** Copies text to the clipboard. Falls back for browsers that refuse; returns false if nothing worked. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const done = document.execCommand('copy');
      document.body.removeChild(ta);
      return done;
    } catch {
      return false;
    }
  }
}
