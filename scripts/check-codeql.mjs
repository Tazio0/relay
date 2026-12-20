import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
let runs = 0;
let count = 0;
for (const file of readdirSync(dir, { recursive: true }).filter(name => name.endsWith('.sarif'))) {
  for (const run of JSON.parse(readFileSync(join(dir, file), 'utf8')).runs) {
    const rules = new Map([run.tool.driver, ...(run.tool.extensions ?? [])]
      .flatMap(tool => tool.rules ?? []).map(rule => [rule.id, rule.properties?.['security-severity']]));
    if (!rules.size || !Array.isArray(run.results)) throw Error('Incomplete CodeQL analysis.');
    runs++;
    for (const result of run.results) {
      const score = Number(rules.get(result.ruleId));
      if (score >= 7 || (!Number.isFinite(score) && result.level === 'error')) {
        const where = result.locations?.[0]?.physicalLocation;
        const file = where?.artifactLocation?.uri ?? '';
        console.error('Review CodeQL rule', result.ruleId, /^[\w./-]+$/.test(file) ? file : 'file', where?.region?.startLine);
        count++;
      }
    }
  }
}
if (!runs || count) throw Error('CodeQL did not pass.');
console.log('CodeQL security checks passed.');
