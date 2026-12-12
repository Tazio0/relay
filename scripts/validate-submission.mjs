import { readFileSync } from 'node:fs';
const names = ['project','article','costs','demo-script','video-description','checklist'];
const docs = Object.fromEntries(names.map(name => [name, readFileSync('submission/' + name + '.md', 'utf8')]));
const checks = [
  ['Article at least 500 words', docs.article.trim().split(/\s+/).length >= 500],
  ['Video description hashtag', docs['video-description'].startsWith('#AWSAmplifyCompetition\n')],
  ['Narration identifies entrant', docs['demo-script'].includes("I'm Tazio Petersen")],
  ['All release checklist items complete', !docs.checklist.includes('- [ ]')],
];
for (const [name, ok] of checks) console.log((ok ? 'PASS ' : 'OPEN ') + name);
process.exitCode = checks.every(([,ok]) => ok) ? 0 : 1;
