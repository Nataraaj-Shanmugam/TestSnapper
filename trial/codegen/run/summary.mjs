// node summary.mjs playwright <results.json> <label> | node summary.mjs selenium <surefire dir> <label>
import { readdirSync, readFileSync } from 'node:fs';
const [tool, at, label] = process.argv.slice(2);
const strip = (s) => String(s || '').replace(/\u001b\[[0-9;]*m/g, '');
const line = (id, ok, secs, err) => {
  console.log(`RESULT ${tool} ${label} ${id} ${ok ? 'GREEN' : 'RED'} ${secs}s`);
  if (!ok) console.log(strip(err).split('\n').filter((l) => l.trim()).slice(0, 14).map((l) => `   | ${l.slice(0, 260)}`).join('\n'));
};
if (tool === 'playwright') {
  const r = JSON.parse(readFileSync(at, 'utf8'));
  for (const e of r.errors || []) console.log(`ERROR ${strip(e.message).slice(0, 500)}`);
  const walk = (s) => { for (const x of s.suites || []) walk(x);
    for (const t of s.specs || []) { const q = t.tests[0].results.at(-1); line(t.file.replace(/.*\/|\.spec\.ts/g, ''), t.ok, (q.duration / 1000).toFixed(1), (q.errors || []).map((e) => `${e.message}\n   at line ${e.location?.line}`).join('\n')); } };
  r.suites.forEach(walk);
} else {
  for (const f of readdirSync(at).filter((x) => x.endsWith('.xml'))) {
    const x = readFileSync(`${at}/${f}`, 'utf8');
    const un = (s) => s.replace(/&#10;/g, '\n').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    const bad = x.match(/<(?:failure|error)[^>]*?message="([^"]*)"[^>]*>([\s\S]*?)<\/(?:failure|error)>/);
    const at2 = bad && un(bad[2]).split('\n').filter((l) => /at trial\.\w+Test\./.test(l)).slice(0, 2).join('\n');
    line(f.replace(/.*\.(\w+)Test\.xml/, '$1'), !bad, x.match(/time="([\d.,]+)"/)?.[1], bad && `${un(bad[1])}\n${at2}`);
  }
}
