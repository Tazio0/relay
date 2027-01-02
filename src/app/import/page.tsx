import './walkthrough.css';
import parcelroom from '../../../tests/fixtures/manifests/parcelroom.relay.json';
import { ManifestImport } from '../../features/import/ManifestImport.tsx';
import { Wordmark } from '../../features/ui/primitives.tsx';

export const metadata = { title: 'Check a manifest', description: 'Check your dependency manifest and changed paths locally in your browser.' };

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ example?: string }> }) {
  const example = (await searchParams).example === 'parcelroom'
    ? JSON.stringify(parcelroom, null, 2) : '';
  return (
    <div className="shell">
      <header className="site-header"><Wordmark /><nav aria-label="Main"><a className="btn btn-small btn-quiet" href="/app">My workspaces</a></nav></header>
      <main id="main" tabIndex={-1}><ManifestImport key={example ? 'parcelroom' : 'empty'} example={example} /></main>
    </div>
  );
}
