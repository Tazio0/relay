import { existsSync, readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { URL } from 'node:url';

const draft = process.argv.includes('--draft');
const read = file => existsSync(file) ? readFileSync(file, 'utf8') : '';
const names = ['project', 'article', 'costs', 'video-description', 'checklist', 'the-green-check'];
const docs = Object.fromEntries(names.map(name => [name, read('submission/' + name + '.md')]));
const description = docs['video-description'];
const script = docs['the-green-check'];
const captions = read('submission/the-green-check.srt');
const check = (name, ok) => {
  console.log((ok ? 'PASS  ' : 'OPEN  ') + name);
  if (!ok) process.exitCode = 1;
};

const body = docs.article.split('<!-- END BODY -->')[0]
  .replace(/<!--[^]*?-->/g, ' ').replace(/^#.*$/gm, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
const words = (body.match(/[\p{L}\d]+(?:[’'-][\p{L}\d]+)*/gu) ?? []).length;
const categories = s => s.match(/#(?:workplace-efficiency|daily-life-enhancement|commercial-potential|social-good|personal-expression)\b/g) ?? [];
check('Required files, MIT licence and README', names.every(name => docs[name].trim()) &&
  read('LICENSE').startsWith('MIT License') && read('README.md').includes('npm ci') && existsSync('amplify.jsonc'));
check('Article body of at least 500 words (' + words + ')', words >= 500);
check('One workplace-efficiency category', [docs.article, docs.project, description].every(s => categories(s).join('') === '#workplace-efficiency'));
check('First video description token', /^#AWSAmplifyCompetition\s/.test(description));
check('Monthly estimate and pricing source', [docs.costs, body].every(s => /USD \d/.test(s)) &&
  [...docs.costs.matchAll(/\]\(([^)\s]+)\)/g)].some(([,url]) => url === 'https://aws.amazon.com/amplify/pricing/'));
check('Test data disclosed', [script, description].every(s => /simulated/i.test(s) && /fictional/i.test(s)));

function milliseconds(time) {
  if (!/^00:[0-5]\d:[0-5]\d,\d{3}$/.test(time)) return NaN;
  const [, minutes, seconds, millis] = time.split(/[:,]/).map(Number);
  return minutes * 60000 + seconds * 1000 + millis;
}
let end = 0;
const cues = captions.trim().split(/\r?\n\r?\n/);
const validTrack = cues.every((cue, index) => {
  const [number, range, ...lines] = cue.split(/\r?\n/);
  const times = range?.split(' --> ') ?? [];
  const [start, stop] = times.map(milliseconds);
  if (number !== String(index + 1) || times.length !== 2 || !(start >= end && stop > start) ||
      !lines.length || lines.length > 2 || lines.some(line => !line.trim() || line.length > 42)) return false;
  end = stop;
  return true;
});
check('Ordered captions under three minutes (' + end / 1000 + ' seconds)', validTrack && end < 180000);
const spoken = cues.map(cue => cue.split(/\r?\n/).slice(2).join(' ')).join(' ').replace(/\[[^\]]*\]/g, '');
check('Spoken competition disclosure in script and captions', [script, spoken].every(s =>
  /AWS Amplify your Ideas Competition/i.test(s)));

const fields = Object.values(docs).join('\n');
const unresolved = draft ? fields.replace(/\{\{(?:APP|VIDEO)_URL\}\}/g, '').replace(/<!-- DRAFT:[^]*?-->/g, '') : fields;
check(draft ? 'Only expected draft fields' : 'Unresolved publishing fields removed', !/\{\{|<!-- DRAFT:|\bTODO\b/.test(unresolved));
const destinations = [
  ['Try Relay', '{{APP_URL}}', url => url.pathname === '/' && !url.search && !url.hash && url.hostname.includes('.') &&
    !isIP(url.hostname.replace(/^\[|\]$/g, '')) && !/(^|\.)(localhost|local|example|example\.(com|net|org)|test|invalid)$/.test(url.hostname)],
  ['Read the source', null, url => url.origin === 'https://github.com' && /^\/Tazio0\/relay\/?$/i.test(url.pathname) && !url.search && !url.hash],
  ['Watch the demo', '{{VIDEO_URL}}', url => {
    const host = url.hostname.replace(/^www\./, '');
    if (host === 'vimeo.com') return /^\/\d+\/?$/.test(url.pathname);
    const id = host === 'youtube.com' && url.pathname === '/watch' ? url.searchParams.get('v') :
      host === 'youtu.be' ? url.pathname.slice(1) : '';
    return /^[\w-]{11}$/.test(id ?? '');
  }],
];
const urls = [];
const link = (s, label) => s.split('[' + label + '](')[1]?.split(')')[0];
for (const [label, placeholder, valid] of destinations) {
  const href = link(docs.article, label);
  let url;
  try { url = new URL(href); } catch { /* draft or malformed link */ }
  const waiting = draft && placeholder && href === placeholder;
  const consistent = href && link(docs.project, label) === href &&
    (label === 'Watch the demo' || description.split(/\s+/).includes(href));
  const ok = consistent && (waiting || (url?.protocol === 'https:' && !url.port && !url.username && !url.password && valid(url)));
  check(label + (waiting ? ' placeholder consistent' : ' URL present and consistent'), ok);
  if (ok && url) urls.push([label, url]);
}

const pending = (docs.checklist.match(/^\s*[-*] \[ \]/gm) ?? []).length;
if (draft) {
  console.log('Offline draft only. ' + pending + ' review items open. No public links checked.');
} else {
  check('Human review and release checklist (' + pending + ' open)', pending === 0 && /^- \[x\]/m.test(docs.checklist));
  if (urls.length === destinations.length) {
    for (const [label, url] of urls) {
      try {
        const target = url.hostname.replace(/^www\./, '') === 'youtu.be' ?
          new URL('https://www.youtube.com/watch?v=' + url.pathname.slice(1)) : url;
        const response = await globalThis.fetch(target, { signal: globalThis.AbortSignal.timeout(12000), redirect: 'error' });
        const html = await response.text();
        const visible = label === 'Try Relay' ? html.includes('What changed after we marked it done?') && html.includes('/sign-in') && html.includes('/import') :
          label === 'Read the source' ? html.includes('README.md') && html.includes('LICENSE') && html.includes('/src') :
            /og:video|video:duration|videoDetails/.test(html) && !/video unavailable|private video|this video is private/i.test(html);
        check(label + ' responds anonymously', response.ok && visible);
      } catch { check(label + ' anonymous link check', false); }
    }
  } else console.log('Public probes deferred until all three links are complete.');
  console.log('Check the recording, rights, eligibility and signed-out access manually before submitting.');
}
