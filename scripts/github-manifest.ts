// Prints the GitHub App settings Relay needs for a given app URL.
// Usage: node scripts/github-manifest.ts https://your-app.example > docs/github-app.manifest.json
import { buildAppManifest } from '../src/integrations/github/manifest.ts';

const base = process.argv[2] ?? 'https://your-app.example';
process.stdout.write(`${JSON.stringify(buildAppManifest(base), null, 2)}\n`);
