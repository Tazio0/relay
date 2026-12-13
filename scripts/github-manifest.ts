// Print settings only. Registration and installation happen separately on GitHub.
import { buildAppManifest } from '../src/integrations/github/manifest.ts';

const args = process.argv.slice(2);
const external = args.includes('--public');
const urls = args.filter((arg) => arg !== '--public');
if ((external && urls.length !== 1) || urls.length > 1 || urls.some(url => url.startsWith('-'))) {
  throw new Error('Usage: node scripts/github-manifest.ts [--public] https://your-host');
}
const base = urls[0] ?? 'https://your-app.example';
process.stdout.write(JSON.stringify(buildAppManifest(base, undefined, external), null, 2) + '\n');
