import type { Metadata } from 'next';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ManifestImport } from '../../features/import/ManifestImport.tsx';
import { Wordmark } from '../../features/ui/primitives.tsx';

export const metadata: Metadata = { title: 'Try a manifest', description: 'Check a .relay.json manifest and see what a list of changed files would affect. Runs in your browser; nothing is uploaded.' };
export const dynamic = 'force-static';

export default function ImportPage() {
  const read = (name: string) => readFileSync(join(process.cwd(), 'examples', name), 'utf8');
  const examples = [
    { id: 'parcelroom', label: 'Parcelroom (the demo project)', text: read('parcelroom.relay.json'), paths: 'db/migrations/0007_rename_order_total.sql' },
    { id: 'web-app', label: 'Northwind storefront', text: read('web-app.relay.json'), paths: 'packages/pricing/round.ts\ndocs/pricing.md' },
  ];
  return (
    <div className="shell">
      <header className="site-header"><Wordmark /><nav aria-label="Main"><a className="btn btn-small btn-quiet" href="/demo">Try the demo</a></nav></header>
      <main id="main" tabIndex={-1}><ManifestImport examples={examples} /></main>
    </div>
  );
}
