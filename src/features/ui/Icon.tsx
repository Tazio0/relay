const paths = {
  agent: 'M6 6h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H9l-5 3v-4a3 3 0 0 1-1-2V9a3 3 0 0 1 3-3ZM12 6V2M9 11v3m6-3v3',
  search: 'M15 15l5 5 M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Z',
  bell: 'M5 10a7 7 0 1 1 14 0c0 5 2 5 2 7H3c0-2 2-2 2-7ZM10 20a2.5 2.5 0 0 0 4 0',
  close: 'm6 6 12 12M18 6 6 18',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  back: 'M20 12H4m6 6-6-6 6-6',
  plus: 'M5 12h14M12 5v14',
  enter: 'M20 5v10H4m5-5-5 5 5 5',
  tick: 'm4 12 5 5L20 6',
  refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  exit: 'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5',
  tune: 'M3 7h5m4 0h9M3 17h10m4 0h4M8 4h4v6H8zM13 14h4v6h-4z',
  keys: 'M3 5h18v14H3zM6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M9 15h6',
  repo: 'M5 5a2 2 0 0 1 2-2h12v14H7a2 2 0 0 0 0 4h12v-4M5 5v14m4-12h6',
  branch: 'M6 4v12m0 0c0-6 12-1 12-9m-9 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm12-15a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  link: 'M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2',
  space: 'M3 5h7l2 3h9v11H3z',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  shield: 'M4 5l8-3 8 3v6q0 7-8 11-8-4-8-11zM8 12l3 3 5-6',
  file: 'M6 3h8l5 5v13H6ZM14 3v6h5M10 13h5m-5 4h4',
  signal: 'M2 12h5l3-9 4 18 3-9h5',
};
export type IconName = keyof typeof paths;
export function Icon({name,size=17}: {name: IconName; size?:number}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}
