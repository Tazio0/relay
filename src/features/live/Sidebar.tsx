'use client';

import { useEffect, useState } from 'react';
import { useText } from '../preferences/Preferences.tsx';
import { SECTIONS, type Section } from './common.tsx';
import { Icon } from '../ui/Icon.tsx';

export const isSection = (value: unknown): value is Section => SECTIONS.some((s) => s.id === value);
export const focusPages: Partial<Record<Section, string>> = {
  changes: 'commits',
  reviews: 'requests',
  issues: 'issues',
  contributors: 'contributors',
  diagrams: 'packages',
  pipelines: 'pipelines',
  security: 'security',
  documentation: 'documentation',
  suggestions: 'suggestions',
  integrations: 'integrations',
};
const groups: [string, Section[]][] = [
  ['Workspace', ['overview', 'workboard', 'chat', 'repositories', 'members']],
  ['Code', ['changes', 'reviews', 'issues', 'contributors', 'graph', 'diagrams', 'documentation']],
  ['Quality', ['security', 'suggestions', 'integrations']],
  ['Release', ['pipelines', 'impact', 'releases', 'recovery']],
];
type Layout = { pinned: Section[]; hidden: Section[]; start: Section; remember: boolean; expanded: boolean };
const defaults: Layout = {
  pinned: ['pipelines', 'workboard', 'chat'],
  hidden: [],
  start: 'overview',
  remember: true,
  expanded: true,
};
function readLayout(key: string): Layout {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    if (!value) return defaults;
    const pages = (items: unknown, fallback: Section[]) =>
      Array.isArray(items) ? [...new Set(items.filter(isSection))] : fallback;
    const pinned = pages(value.pinned, defaults.pinned);
    return {
      pinned,
      hidden: pages(value.hidden, []).filter((s) => !pinned.includes(s)),
      start: isSection(value.start) ? value.start : defaults.start,
      remember: value.remember !== false,
      expanded: value.remember === false || value.expanded !== false,
    };
  } catch {
    return defaults;
  }
}

export function useSidebar(user: string, workspace: string) {
  const key = 'relay.sidebar.v1.' + user + '.' + workspace;
  const [layout, setLayout] = useState(defaults);
  const [mobile, setMobile] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [editing, setEditing] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 880px)');
    const resize = () => {
      setMobile(media.matches);
      setDrawer(false);
    };
    resize();
    media.addEventListener('change', resize);
    setLayout(readLayout(key));
    setReady(true);
    return () => media.removeEventListener('change', resize);
  }, [key]);
  useEffect(() => {
    if (ready)
      try {
        localStorage.setItem(key, JSON.stringify(layout));
      } catch {
        /* Local storage may be disabled. */
      }
  }, [ready, key, layout]);
  const change = (patch: Partial<Layout>) => setLayout((current) => ({ ...current, ...patch }));
  const expanded = mobile ? drawer : layout.expanded;
  useEffect(() => {
    if (!drawer && !editing) return;
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      if (editing) setEditing(false);
      else {
        setDrawer(false);
        document.getElementById('sidebar-toggle')?.focus();
      }
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [drawer, editing]);
  function toggle() {
    if (expanded) setEditing(false);
    if (mobile) setDrawer(!drawer);
    else change({ expanded: !expanded });
  }
  return { layout, change, editing, setEditing, expanded, drawer, setDrawer, toggle, ready };
}

export function Sidebar({
  sidebar,
  section,
  go,
  workspace,
  shortcuts,
}: {
  sidebar: ReturnType<typeof useSidebar>;
  section: Section;
  go: (id: Section) => void;
  workspace: string;
  shortcuts: () => void;
}) {
  const t = useText();
  const { layout, change, editing, setEditing } = sidebar;
  const { pinned, hidden } = layout;
  function pin(id: Section) {
    change({
      pinned: pinned.includes(id) ? pinned.filter((s) => s !== id) : [...pinned, id],
      hidden: hidden.filter((s) => s !== id),
    });
  }
  function move(i: number, delta: number) {
    const next = [...pinned];
    next.splice(i + delta, 0, ...next.splice(i, 1));
    change({ pinned: next });
  }
  const lists: [string, Section[]][] = [['Pinned', pinned], ...groups];
  return (
    <aside className={'sidebar' + (editing ? ' sb-editing' : '')}>
      <nav id="workspace-sections" aria-label={t('Sections')} className="sb-inner">
        {lists.map(([title, items]) => {
          const visible =
            title === 'Pinned'
              ? items
              : items.filter((id) => !pinned.includes(id) && (editing || !hidden.includes(id)));
          if (!visible.length) return null;
          return (
            <div key={title}>
              <div className="sb-group-label">{t(title)}</div>
              {visible.map((id) => {
                const label = t(SECTIONS.find((s) => s.id === id)!.label);
                const index = pinned.indexOf(id),
                  isPinned = index >= 0,
                  isHidden = hidden.includes(id);
                const pinLabel = t(isPinned ? 'Unpin' : 'Pin') + ' ' + label;
                return (
                  <div className={'sb-item' + (section === id ? ' active' : '')} key={id}>
                    <button
                      className="sb-label"
                      type="button"
                      title={label}
                      aria-current={section === id ? 'page' : undefined}
                      onClick={() => {
                        setEditing(false);
                        go(id);
                      }}
                    >
                      <SectionIcon section={id} />
                      <span>{label}</span>
                    </button>
                    <span className="sb-act">
                      {editing && isPinned && (
                        <>
                          <button
                            type="button"
                            className="sb-act-btn"
                            aria-label={'Move ' + label + ' up'}
                            disabled={index === 0}
                            onClick={() => move(index, -1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="sb-act-btn"
                            aria-label={'Move ' + label + ' down'}
                            disabled={index === pinned.length - 1}
                            onClick={() => move(index, 1)}
                          >
                            ↓
                          </button>
                        </>
                      )}
                      {editing && !isPinned && (
                        <button
                          type="button"
                          className="visibility-toggle"
                          aria-label={t(isHidden ? 'Show' : 'Hide') + ' ' + label}
                          onClick={() =>
                            change({ hidden: isHidden ? hidden.filter((s) => s !== id) : [...hidden, id] })
                          }
                        >
                          {t(isHidden ? 'Show' : 'Hide')}
                        </button>
                      )}
                      <button
                        type="button"
                        className="sb-act-btn"
                        aria-label={pinLabel}
                        title={pinLabel}
                        onClick={() => pin(id)}
                      >
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 16 16"
                          fill="none"
                          stroke="currentColor"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path
                            d="M9 2l5 5-2 .4-3 3-.4 2.5L3 7.4 5.5 7l3-3z"
                            fill={isPinned ? 'currentColor' : 'none'}
                          />
                          <path d="M6 10l-4 4" />
                        </svg>
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
          );
        })}
        {editing && (
          <div className="sb-edit-meta">
            <label>
              {t('Start on')}
              <select
                value={layout.start}
                onChange={(e) => {
                  if (isSection(e.target.value)) change({ start: e.target.value });
                }}
              >
                {SECTIONS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {t(s.label)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={layout.remember}
                onChange={(e) => change({ remember: e.target.checked })}
              />{' '}
              {t('Remember sidebar state')}
            </label>
            <button type="button" className="rowbtn" onClick={() => change(defaults)}>
              {t('Restore defaults')}
            </button>
          </div>
        )}
      </nav>
      <div className="sb-foot">
        <button className="sb-label" type="button" aria-pressed={editing} onClick={() => setEditing(!editing)}>
          <Icon name="tune" />
          {t(editing ? 'Done' : 'Customize sidebar')}
        </button>
        {!editing && (
          <>
            <button className="sb-label" type="button" onClick={shortcuts}>
              <Icon name="keys" />
              {t('Keyboard shortcuts')}
            </button>
            <a className="sb-label" href={'/app/settings?workspace=' + workspace}>
              <Icon name="grid" />
              {t('Settings')}
            </a>
          </>
        )}
      </div>
    </aside>
  );
}
const sectionPaths: Record<Section, string> = {
  changes: 'M4 2v12M4 9l8-5M10 2h4v4h-4z',
  reviews: 'M2 3h12v10H2zM5 8l2 2 4-5',
  issues: 'M8 2a6 6 0 1 0 .01 0M8 6v4',
  contributors: 'M8 8a3 3 0 1 0 .01 0M3 14a5 5 0 0 1 10 0',
  diagrams: 'M2 2h5v5H2zM9 9h5v5H9zM4 7v5h5',
  pipelines: 'M2 6h4v4H2zM10 6h4v4h-4zM6 8h4',
  overview: 'M3 3h10v10H3zM3 7h10M7 7v6',
  repositories: 'M3 2h10v12H3zM5 2v12M7 5h4M7 8h4',
  graph: 'M4 4h8M4 4l4 8m4-8-4 8M2 2h4v4H2zM10 2h4v4h-4zM6 10h4v4H6z',
  impact: 'M8 2 2 13h12L8 2zM8 6v3m0 2v.1',
  recovery: 'M3 8a5 5 0 1 1 2 4M3 8V3m0 5h5',
  chat: 'M2 2h12v9H7l-4 3v-3H2zM5 5h6M5 8h4',
  workboard: 'M2 3h12v10H2zM6 3v10m4-10v10',
  releases: 'M2 3h6l6 6-5 5-7-7V3zM5 6h.1',
  members: 'M6 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-5 6v-1a5 5 0 0 1 10 0v1M11 3a3 3 0 0 1 0 5m1 2a4 4 0 0 1 3 4',
  security: 'M8 2l5 2v3c0 3-2 5-5 7-3-2-5-4-5-7V4l5-2zm-2 6l2 2 4-4',
  documentation: 'M3 2h10v12H3zM5 5h6M5 8h6M5 11h4',
  suggestions: 'M8 2a4 4 0 0 1 4 4c0 2-1 3-2 4v2H6v-2c-1-1-2-2-2-4a4 4 0 0 1 4-4zM6 14h4',
  integrations: 'M3 5h4v4H3zM9 7h4v4H9zM7 7h2',
};
function SectionIcon({ section }: { section: Section }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={sectionPaths[section]} />
    </svg>
  );
}
