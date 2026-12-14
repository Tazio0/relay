'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { translate } from './translations.ts';

const themes = ['Midnight', 'Graphite', 'OLED', 'Light', 'System'] as const;
const accents = ['Orange', 'Blue', 'Mint', 'Violet', 'Pink', 'Gold'] as const;
const languages = { en: 'English', af: 'Afrikaans', es: 'Español' };
type Preferences = { theme: typeof themes[number]; accent: typeof accents[number]; lang: keyof typeof languages; compact: boolean; reduce: boolean; shortcuts: boolean };
const defaults: Preferences = { theme: 'Midnight', accent: 'Orange', lang: 'en', compact: false, reduce: false, shortcuts: true };
const key = 'relay.appearance.v1';
const Context = createContext({ values: defaults, change: (_patch: Partial<Preferences>) => {}, t: (s: string) => s });
export const usePreferences = () => useContext(Context);
export const useText = () => usePreferences().t;
export function Text({ children }: { children: string }) { return useText()(children); }

// Keep status codes stable for icons, styles and accessibility. Some labels
// differ from verbs with the same spelling (for example, an open finding).
export function StatusText({ children }: { children: string }) {
  const { values, t } = usePreferences();
  if (children === 'Open') return values.lang === 'af' ? 'Oop' : values.lang === 'es' ? 'Abierto' : children;
  if (children === 'Changed' && values.lang === 'es') return 'Modificado';
  return t(children);
}

function read(): Preferences {
  try {
    const p = JSON.parse(localStorage.getItem(key) || '{}');
    return {
      theme: themes.includes(p.theme) ? p.theme : defaults.theme,
      accent: accents.includes(p.accent) ? p.accent : defaults.accent,
      lang: Object.hasOwn(languages, p.lang) ? p.lang : defaults.lang,
      compact: p.compact === true, reduce: p.reduce === true, shortcuts: p.shortcuts !== false,
    };
  } catch { return defaults; }
}
function apply(p: Preferences) {
  const doc = document.documentElement;
  Object.assign(doc.dataset, { theme: p.theme, accent: p.accent, compact: String(p.compact), reduce: String(p.reduce) });
  doc.lang = p.lang;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(doc).getPropertyValue('--paper').trim());
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [values, setValues] = useState(defaults);
  const [volatile, setVolatile] = useState(false);
  useEffect(() => {
    const restore = () => { const next = read(); apply(next); setValues(next); };
    restore();
    const onStorage = (event: StorageEvent) => { if (!event.key || event.key === key) restore(); };
    const scheme = window.matchMedia('(prefers-color-scheme: light)');
    window.addEventListener('storage', onStorage);
    scheme.addEventListener('change', restore);
    return () => { window.removeEventListener('storage', onStorage); scheme.removeEventListener('change', restore); };
  }, []);
  function change(patch: Partial<Preferences>) {
    const next = { ...values, ...patch };
    apply(next);
    setValues(next);
    try { localStorage.setItem(key, JSON.stringify(next)); setVolatile(false); }
    catch { setVolatile(true); }
  }
  return <Context.Provider value={{ values, change, t: s => translate(values.lang, s) }}>
    {children}
    {volatile && <p role="status" className="notice warn">Browser storage is blocked. Changes only apply to this page.</p>}
  </Context.Provider>;
}

export function Appearance() {
  const { values, change, t } = usePreferences();
  return <section className="appearance stack" aria-labelledby="look">
    <div className="row between"><h2 id="look">{t('Appearance')}</h2><button type="button" className="rowbtn" onClick={() => change(defaults)}>{t('Restore defaults')}</button></div>
    <fieldset><legend>{t('Theme')}</legend>
      <div className="swatches">{themes.map(theme => <button type="button" key={theme} aria-pressed={values.theme === theme} onClick={() => change({ theme })}>
        <span aria-hidden="true" className="swatch" data-preview={theme}><i/><i/><i/></span>{t(theme)}
      </button>)}</div>
    </fieldset>
    <fieldset><legend>{t('Accent colour')}</legend>
      <div className="colours">{accents.map(accent => <button key={accent} type="button" title={t(accent)} aria-label={t(accent)} aria-pressed={values.accent === accent} data-accent={accent} onClick={() => change({ accent })}>
        <span aria-hidden="true">{values.accent === accent ? '✓' : ''}</span>
      </button>)}</div>
    </fieldset>
    <label className="row between"><b>{t('Language')}</b>
      <select aria-label={t('Language')} value={values.lang} onChange={e => change({ lang: e.target.value as Preferences['lang'] })}>
        {Object.entries(languages).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
      </select>
    </label>
    <label className="row"><input type="checkbox" checked={values.compact} onChange={e => change({ compact: e.target.checked })} />{t('Compact layout')}</label>
    <label className="row"><input type="checkbox" checked={values.reduce} onChange={e => change({ reduce: e.target.checked })} />{t('Reduce motion')}</label>
    <label className="row"><input type="checkbox" checked={values.shortcuts} onChange={e => change({ shortcuts: e.target.checked })} />{t('Single-key shortcuts')}</label>
    <p className="small muted">{t('Saved in this browser. Applies to every workspace on this device.')}</p>
  </section>;
}

export function QuickPreferences() {
  const [open, setOpen] = useState(false);
  const t = useText();
  return <>
    <button type="button" className="btn btn-small btn-quiet quick-theme" aria-label={t('Appearance and language')} aria-haspopup="dialog" title={t('Appearance and language')} onClick={() => setOpen(true)}>
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" fill="none" strokeWidth="1.7"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/></svg>
    </button>
    {open && <LookDialog close={() => setOpen(false)} />}
  </>;
}
function LookDialog({ close }: { close: () => void }) {
  const t = useText();
  useEffect(() => {
    const dialog = document.querySelector<HTMLDialogElement>('#appearance-dialog');
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog id="appearance-dialog" aria-label={t('Appearance and language')} onCancel={close}>
    <Appearance />
    <button className="btn btn-primary" type="button" onClick={close}>{t('Done')}</button>
  </dialog>;
}
