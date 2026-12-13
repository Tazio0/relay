import { ManifestImport } from '../../features/import/ManifestImport.tsx';
import { Wordmark } from '../../features/ui/primitives.tsx';

export const metadata = { title: 'Check a manifest', description: 'Check your dependency manifest and changed paths locally in your browser.' };

export default function ImportPage() {
  return (
    <div className="shell">
      <header className="site-header"><Wordmark /><nav aria-label="Main"><a className="btn btn-small btn-quiet" href="/app">My workspaces</a></nav></header>
      <main id="main" tabIndex={-1}><ManifestImport /></main>
    </div>
  );
}
