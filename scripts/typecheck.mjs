import { rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';

// Next retains route validators for removed pages in old build directories.
// Only discard generated type metadata, not the running application's bundles.
for (const dir of ['.next/types', '.next-live/types']) {
  rmSync(fileURLToPath(new URL('../' + dir, import.meta.url)), { recursive: true, force: true });
}
for (const [path, args] of [['next/dist/bin/next', ['typegen']], ['typescript/bin/tsc', ['--noEmit']]]) {
  const bin = fileURLToPath(new URL('../node_modules/' + path, import.meta.url));
  const result = spawnSync(process.execPath, [bin, ...args], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
