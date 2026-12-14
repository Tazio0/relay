'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from '../ui/Icon.tsx';
import { useText } from '../preferences/Preferences.tsx';

export function Dialog({title, close, children, kind}: {
  title: string; close: () => void; children: ReactNode; kind: string;
}) {
  const tr = useText();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>('[data-start]')?.focus();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({preventScroll:true});
    };
  }, []);
  return <dialog ref={ref} className={'tool-dialog ' + kind} aria-label={title}
    onCancel={e=>{ e.preventDefault(); close(); }}
    onPointerDown={e=>{ if (e.target===e.currentTarget) close(); }}>
    <div className="dialog-body">
      <header className="dialog-head"><h2>{title}</h2>
        <button type="button" className="mini-icon" aria-label={tr('Close')} onClick={close}><Icon name="close"/></button>
      </header>
      {children}
    </div>
  </dialog>;
}
