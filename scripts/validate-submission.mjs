import { existsSync, readFileSync } from 'node:fs';
import { URL } from 'node:url';

const read = file => existsSync(file) ? readFileSync(file, 'utf8') : '';
const names = ['project', 'article', 'costs', 'demo-script', 'video-description', 'checklist'];
const docs = Object.fromEntries(names.map(name => [name, read('submission/' + name + '.md')]));
const words = s => s.trim().split(/\s+/).filter(Boolean).length;
const body = docs.article.split('<!-- END BODY -->')[0].replace(/<!--[^]*?-->/g, '').replace(/^#.*$/gm, '');
const narration = docs['demo-script'].split('\n').filter(line => line.startsWith('> ')).map(line => line.slice(2)).join(' ');
const categories = s => s.match(/#(?:workplace-efficiency|daily-life-enhancement|commercial-potential|social-good|personal-expression)\b/g) ?? [];
const check = (name, ok) => {
  console.log((ok ? 'PASS  ' : 'OPEN  ') + name);
  if (!ok) process.exitCode = 1;
};
check('Required files, MIT licence and README', names.every(name => docs[name].trim().length > 0) &&
  read('LICENSE').startsWith('MIT License') && read('README.md').includes('npm ci') && existsSync('amplify.jsonc'));
check('Article body of at least 500 words (' + words(body) + ')', words(body) >= 500);
check('One workplace-efficiency category', [docs.article, docs.project, docs['video-description']].every(s => categories(s).join('') === '#workplace-efficiency'));
check('First video description token', /^#AWSAmplifyCompetition\s/.test(docs['video-description']));
check('Entrant and competition named in script (' + words(narration) + ' spoken words)',
  narration.includes("I'm Tazio Petersen") && narration.includes('AWS Amplify Your Ideas Competition'));
check('Monthly estimate and pricing source', docs.costs.includes('https://aws.amazon.com/amplify/pricing/') && /USD \d/.test(docs.costs));
check('Unresolved publishing fields removed', !Object.values(docs).some(text => /\{\{[A-Z_]+\}\}|<!-- DRAFT:|\bTODO\b/.test(text)));
const links = [
  ['Try Relay', url => url.protocol === 'https:' && url.pathname === '/' && !url.search && !url.hash && !url.hostname.endsWith('.example')],
  ['Read the source', url => url.origin === 'https://github.com' && /^\/Tazio0\/relay\/?$/i.test(url.pathname)],
  ['Watch the demo', url => /^(?:www\.)?(?:youtube\.com|youtu\.be|vimeo\.com)$/.test(url.hostname) && url.pathname !== '/'],
];
for (const [label, valid] of links) {
  const link = docs.article.split('[' + label + '](')[1]?.split(')')[0];
  let url;
  try { url = new URL(link); } catch { /* unfinished article */ }
  const consistent = url && url.protocol === 'https:' && !url.username && !url.password && valid(url) &&
    docs.project.includes(link) && (label === 'Watch the demo' || docs['video-description'].includes(link));
  check(label + ' URL present and consistent', consistent);
  if (!consistent) continue;
  try {
    const response = await globalThis.fetch(url, { signal: globalThis.AbortSignal.timeout(12000) });
    const html = await response.text();
    const visible = label === 'Try Relay' ? html.includes('What changed after we marked it done?') && html.includes('/demo') :
      label === 'Read the source' ? html.includes('README.md') && html.includes('LICENSE') && html.includes('/src') :
      !/video unavailable|private video|this video is private/i.test(html);
    check(label + ' responds anonymously', response.ok && visible);
  } catch { check(label + ' anonymous link check', false); }
}
const pending = (docs.checklist.match(/^- \[ \]/gm) ?? []).length;
check('Human review and release checklist (' + pending + ' open)', pending === 0 && /^- \[x\]/m.test(docs.checklist));
console.log('Check the recording, rights, eligibility and signed-out access manually before submitting.');
