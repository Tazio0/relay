import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { PreferencesProvider, Text } from '../features/preferences/Preferences.tsx';
import './globals.css';
import './repository.css';
import './workspace.css';
import './team.css';
import './relay.css';

// Set only known cosmetic attributes before the first paint, including on a cold load.
const init = `try{const p=JSON.parse(localStorage.getItem('relay.appearance.v1')||'{}'),d=document.documentElement;
d.dataset.theme=['Light','System'].includes(p.theme)?p.theme:'OLED';for(const k of ['compact','reduce'])if(typeof p[k]==='string'||typeof p[k]==='boolean')d.dataset[k]=p[k];
if(['en','af','es'].includes(p.lang))d.lang=p.lang}catch{}`;

export const metadata: Metadata = {
  title: { default: 'relay. What changed after we marked it done?', template: '%s | relay.' },
  description:
    'Relay tells a software team which completed work needs checking again after a change, why it matters, who can help, and what evidence would make the release ready again.',
  applicationName: 'relay.',
  openGraph: {
    title: 'relay. What changed after we marked it done?',
    description: "Completion doesn't mean consistency. Relay shows what to check again after a change.",
    type: 'website',
  },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#000000' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: init }} /></head>
      <body>
        <PreferencesProvider>
        <a className="skip-link" href="#main"><Text>Skip to the content</Text></a>
        {children}
        </PreferencesProvider>
      </body>
    </html>
  );
}
