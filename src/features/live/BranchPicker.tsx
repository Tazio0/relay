'use client';
import { useEffect, useRef, useState } from 'react';
import { isBranch } from '../../domain/branch.ts';
import type { RepoRow } from '../../live/types.ts';
import { providerRequest } from './RepoPicker.tsx';
import { useText } from '../preferences/Preferences.tsx';

type Props = { workspace: string; repo: RepoRow; branch: string; choose: (name: string) => void };
export function BranchPicker(props: Props) {
  const t = useText();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!wrapper.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    wrapper.current?.querySelector('input')?.focus();
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  return (
    <div ref={wrapper} className="ref-picker">
      <button
        ref={trigger}
        type="button"
        className="ref-toggle"
        aria-label={t('Switch branch') + ' · ' + props.branch}
        title={props.branch}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          aria-hidden="true"
        >
          <circle cx="4" cy="3" r="1.7" />
          <circle cx="4" cy="13" r="1.7" />
          <circle cx="12" cy="4" r="1.7" />
          <path d="M4 5v6m0 0c0-4 8 0 8-5" />
        </svg>
        <span>{props.branch || t('Branch')}</span>⌄
      </button>
      {open && (
        <Choices
          {...props}
          choose={(name) => {
            setOpen(false);
            trigger.current?.focus();
            props.choose(name);
          }}
        />
      )}
    </div>
  );
}

function Choices({ workspace, repo, branch, choose }: Props) {
  const t = useText();
  const [term, setTerm] = useState(''),
    [page, setPage] = useState(1);
  const [items, setItems] = useState(() => [branch, repo.default_branch].filter(isBranch));
  const [status, setStatus] = useState<'busy' | 'error' | 'more' | 'done'>('busy');
  const [attempt, retry] = useState(0);
  const { id, provider } = repo;
  useEffect(() => {
    const controller = new AbortController();
    setStatus('busy');
    void providerRequest(
      provider ?? 'github',
      { action: 'explore', workspace, repository: id, section: 'branches', page, branch },
      controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        const names: string[] = result.items.map((i: { title: string }) => i.title).filter(isBranch);
        setItems((old) => [...new Set([...old, ...names])]);
        setStatus(result.more ? 'more' : 'done');
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('error');
      });
    return () => controller.abort();
  }, [workspace, provider, id, page, branch, attempt]);
  const visible = [...new Set(items)].filter((name) => name.toLowerCase().includes(term.trim().toLowerCase()));
  return (
    <div className="ref-menu">
      <input
        type="search"
        aria-label={t('Filter branches')}
        placeholder={t('Filter branches')}
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && visible.length === 1) choose(visible[0]!);
        }}
      />
      {visible.map((name) => (
        <button type="button" key={name} aria-pressed={branch === name} onClick={() => choose(name)}>
          {name}
        </button>
      ))}
      {!visible.length && status === 'done' && <p>{t('No matches')}</p>}
      {status === 'busy' && <p role="status">{t('Loading branches…')}</p>}
      {status === 'error' && (
        <>
          <p role="status">{t('Could not read branches. Check repository access.')}</p>
          <button type="button" onClick={() => retry((n) => n + 1)}>
            {t('Try again')}
          </button>
        </>
      )}
      {status === 'more' && (
        <button type="button" onClick={() => setPage((n) => n + 1)}>
          {t('More branches…')}
        </button>
      )}
    </div>
  );
}
