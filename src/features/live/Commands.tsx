'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { repositoryAlerts } from '../../live/notifications.ts';
import { usePreferences } from '../preferences/Preferences.tsx';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { SECTIONS, type Ctx, type Section } from './common.tsx';
import { Dialog } from './Dialog.tsx';
import { Inbox } from './Inbox.tsx';

type Panel = 'palette' | 'shortcuts' | 'inbox' | 'manage' | null;
type Command = { id: string; title: string; icon: IconName; keys?: string; run: () => void };
type Props = { controls?: ReturnType<typeof useCommandPanel>; c?: Ctx; spaces?: {id: string; name: string}[] | null; settings?: boolean };
const codes: Partial<Record<Section,string>> = {overview:'O',repositories:'R',graph:'D',impact:'I',recovery:'P',workboard:'W',chat:'C',releases:'L',members:'M'};
const navigate = (url: string) => window.location.assign(url);

export function useCommandPanel(query?: URLSearchParams) {
  const [panel,setPanel] = useState<Panel>(()=>query?.get('inbox')==='settings'?'manage':null);
  return {panel,setPanel};
}

export function Commands({c,spaces,settings,controls}: Props) {
  const {t,values} = usePreferences();
  const ownControls = useCommandPanel();
  const {panel,setPanel} = controls ?? ownControls;
  const [mod,setMod] = useState('Ctrl');
  const prefix = useRef(0);
  const events = c ? repositoryAlerts(c.snap) : [];
  const unread = events.filter(e=>!e.read).length;
  const close = () => setPanel(null);
  const commands: Command[] = [];
  if (c) {
    for (const s of SECTIONS) commands.push({id:s.id,title:t(s.label),icon:s.id==='repositories'?'repo':s.id==='impact'?'signal':'arrow',
      keys:codes[s.id]?'G '+codes[s.id]:undefined,run:()=>c.go(s.id)});
    commands.push({id:'inbox',title:t('Notifications'),icon:'bell',keys:'N',run:()=>setPanel('inbox')},
      {id:'manage',title:t('Notification settings'),icon:'tune',run:()=>setPanel('manage')},
      {id:'refresh',title:t('Refresh'),icon:'refresh',run:()=>void c.refresh()});
  }
  if (spaces) for (const w of spaces) commands.push({id:w.id,title:w.name,icon:'space',run:()=>navigate('/app/'+w.id)});
  if (settings || c) commands.push({id:'spaces',title:t('All workspaces'),icon:'grid',keys:'G A',run:()=>navigate('/app')});
  if (!settings) commands.push({id:'settings',title:t('Settings'),icon:'tune',keys:'G S',run:()=>navigate('/app/settings'+(c?'?workspace='+c.snap.workspace.id:''))});
  commands.push({id:'help',title:t('Keyboard shortcuts'),icon:'keys',keys:'?',run:()=>setPanel('shortcuts')});
  if (c) for (const r of c.snap.repositories) commands.push({id:r.id,title:r.full_name,icon:'repo',run:()=>{
    c.go('repositories');
    requestAnimationFrame(()=>document.getElementById('repo-'+r.id)?.focus());
  }});
  function execute(action: Command) {
    close();
    action.run();
  }
  useEffect(()=>{ if (/Mac|iPhone|iPad/.test(navigator.platform)) setMod('⌘'); },[]);
  useEffect(()=>{
    function keydown(e: globalThis.KeyboardEvent) {
      if (e.isComposing || e.defaultPrevented || e.repeat || e.altKey) return;
      const key = e.key.toUpperCase();
      if ((e.ctrlKey || e.metaKey) && key==='K' && !e.shiftKey && (panel || !document.querySelector('dialog[open]'))) {
        e.preventDefault(); prefix.current=0;
        setPanel(panel==='palette'?null:'palette'); return;
      }
      if (panel || e.ctrlKey || e.metaKey || !values.shortcuts || document.querySelector('dialog[open]') ||
        (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable],[role="textbox"],[role="combobox"]'))) {
        prefix.current=0; return;
      }
      const pair = prefix.current>0 && Date.now()-prefix.current<1200;
      prefix.current=key==='G'?Date.now():0;
      const match=commands.find(cmd=>cmd.keys===(pair?'G ':'')+key);
      if (match) { e.preventDefault(); execute(match); }
    }
    document.addEventListener('keydown',keydown);
    return ()=>document.removeEventListener('keydown',keydown);
  });
  return <>
    <button className="cmd-trigger" type="button" aria-label={t('Jump to…')+' '+mod+' K · '+t('Command palette')} title={t('Command palette')}
      aria-keyshortcuts="Control+k Meta+k" aria-haspopup="dialog" onClick={()=>setPanel('palette')}>
      <Icon name="search"/><span>{t('Jump to…')}</span><kbd>{mod} K</kbd>
    </button>
    {c && <button className="mini-icon bell-trigger" title={t('Notifications')} aria-label={t('Notifications')+(unread?' · '+unread+' '+t('unread'):'')}
      type="button" aria-haspopup="dialog" onClick={()=>setPanel('inbox')}>
      <Icon name="bell" size={18}/>{unread>0 && <small aria-hidden="true">{unread}</small>}
    </button>}
    {panel==='palette' && <Palette commands={commands} enabled={values.shortcuts} execute={execute} close={close}/>}
    {panel==='shortcuts' && <Dialog title={t('Keyboard shortcuts')} kind="shortcuts" close={close}>
      <section className="key-list">
        <div>{t('Command palette')}<Keys keys={mod+' K'}/></div>
        {commands.filter(a=>a.keys).map(a=><div key={a.id}>{a.title}<Keys keys={a.keys!}/></div>)}
        <div>{t('Close')}<kbd>Esc</kbd></div>
      </section>
      <footer className="muted">{t(values.shortcuts?'Shortcuts pause while you type. Change them in Settings.':'Single-key shortcuts are off. Enable them in Settings.')}</footer>
    </Dialog>}
    {c && (panel==='inbox'||panel==='manage') && <Inbox c={c} events={events} close={close} manage={panel==='manage'}/>}
  </>;
}

function Keys({keys}: {keys:string}) {
  return <span className="key-chord">{keys.split(' ').map(key=><kbd key={key}>{key}</kbd>)}</span>;
}
function Palette({commands,enabled,execute,close}:{commands:Command[];enabled:boolean;execute:(a:Command)=>void;close:()=>void}) {
  const {t}=usePreferences();
  const [search,setSearch]=useState('');
  const [index,setIndex]=useState(0);
  const list=useId();
  const matches=commands.filter(c => c.title.toLowerCase().includes(search.trim().toLowerCase()));
  const active=Math.min(index,matches.length-1);
  useEffect(()=>{document.getElementById(list+'-'+active)?.scrollIntoView({block:'nearest'});},[active,list]);
  function move(e: KeyboardEvent<HTMLInputElement>) {
    if (!matches.length || e.nativeEvent.isComposing) return;
    if (e.key==='Enter' && matches[active]) {e.preventDefault();execute(matches[active]);}
    if (e.key==='ArrowDown' || e.key==='ArrowUp') {
      e.preventDefault();setIndex((active+(e.key==='ArrowDown'?1:-1)+matches.length)%matches.length);
    }
  }
  return <Dialog title={t('Command palette')} kind="palette" close={close}>
    <div className="cmd-input"><Icon name="search" size={19}/>
      <input data-start="" role="combobox" aria-controls={list} aria-expanded="true" aria-autocomplete="list"
        aria-activedescendant={matches.length?list+'-'+active:undefined} autoComplete="off" spellCheck={false}
        aria-label={t('Find a command')} placeholder={t('Search commands and destinations…')}
        value={search} onChange={e=>{setSearch(e.target.value);setIndex(0);}} onKeyDown={move}/>
    </div>
    <ul role="listbox" id={list} aria-label={t('Commands')} className="cmd-list">
      {matches.map((a,i)=><li role="option" key={a.id} id={list+'-'+i} aria-selected={i===active}
        onMouseMove={()=>setIndex(i)} onClick={()=>execute(a)} onKeyDown={e=>{if(e.key==='Enter')execute(a);}}>
        <Icon name={a.icon}/><span>{a.title}</span>{enabled && a.keys && <Keys keys={a.keys}/>}
      </li>)}
    </ul>
    {!matches.length && <p role="status" className="muted">{t('No matching commands')}</p>}
    <footer><kbd>↑</kbd><kbd>↓</kbd> {t('Navigate')}<kbd>↵</kbd> {t('Open')}<kbd>Esc</kbd> {t('Close')}</footer>
  </Dialog>;
}
