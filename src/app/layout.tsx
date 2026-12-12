import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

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

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#f7f6f2' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">Skip to the content</a>
        {children}
      </body>
    </html>
  );
}
