import { Text } from '../preferences/Preferences.tsx';

/** An explanatory diagram of a change, its affected paths and the checks that converge on a release. */
export function Trace() {
  return <svg className="trace" viewBox="0 0 504 336" fill="none" aria-hidden="true">
    <defs>
      <pattern id="dots" x="0" y="0" width="16" height="16" patternUnits="userSpaceOnUse">
        <circle cx="8" cy="8" r="1" fill="var(--ink-3)" opacity=".42"/>
      </pattern>
      <g id="cross" stroke="var(--ink-3)" opacity=".7"><path d="M-4 0H4M0-4V4"/></g>
      <g id="joint" stroke="var(--ink-3)" strokeWidth="2" fill="var(--paper)"><circle r="5"/></g>
      <g id="active" stroke="var(--accent)" strokeWidth="2.5" fill="var(--paper)"><circle r="6"/></g>
    </defs>
    <rect x="8" y="8" width="480" height="320" fill="url(#dots)"/>
    <use href="#cross" x="8" y="8"/><use href="#cross" x="488" y="8"/>
    <use href="#cross" x="8" y="328"/><use href="#cross" x="488" y="328"/>
    <g stroke="var(--line-strong)" strokeWidth="2">
      <path d="M8 168H488M72 168c52 0 40-96 96-96h104c56 0 52 96 112 96"/>
      <path d="M72 168c52 0 40 96 96 96h104c56 0 52-96 112-96"/>
      <path strokeDasharray="4 5" d="M168 72c40 0 24 48 72 48h88c64 0 44-64 104-64h56M200 264c36 0 44 32 80 32h144"/>
    </g>
    <use href="#joint" x="168" y="72"/><use href="#joint" x="200" y="168"/><use href="#joint" x="264" y="72"/>
    <use href="#joint" x="296" y="120"/><use href="#joint" x="408" y="296"/><use href="#joint" x="440" y="56"/>
    <use href="#joint" x="296" y="168"/>
    <path d="M8 168H72c52 0 40 96 96 96h104c56 0 52-96 112-96h104" stroke="var(--accent)" strokeWidth="3"/>
    <use href="#active" x="168" y="264"/><use href="#active" x="264" y="264"/>
    <g fill="var(--paper)" stroke="var(--accent)" strokeWidth="2">
      <circle cx="72" cy="168" r="15"/><circle cx="384" cy="168" r="15"/>
      <path d="M64 168h16"/><circle cx="72" cy="168" r="4"/>
      <path d="m377 168 5 5 9-11" strokeLinecap="round" strokeLinejoin="round"/>
    </g>
    <g className="trace-label" textAnchor="middle" fill="var(--ink-2)">
      <text x="72" y="135"><Text>Commit</Text></text>
      <text x="216" y="48"><Text>Dependencies</Text></text>
      <text x="216" y="242" fill="var(--accent)"><Text>Review</Text></text>
      <text x="392" y="210"><Text>Release</Text></text>
    </g>
  </svg>;
}
