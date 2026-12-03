// TestSnapper LinkedIn carousel: 10 slides at 1080×1350 in the project site's words and look
// (Inter, white cards, the site's own components), with the author bar, signature footer and
// watermark on every slide.
// usage: node source/capture-site.cjs   (once, or after the site changes: shots/site-*.png)
//        node source/build.cjs [outDir]  (default: the folder above source/)
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');

const DIR = __dirname;
const OUT = path.resolve(process.argv[2] || path.join(DIR, '..'));
const FONTS = 'file:///' + path.resolve(DIR, '../../../../docs/fonts').replace(/\\/g, '/');
const SITE = JSON.parse(fs.readFileSync(path.join(DIR, 'shots/site-layout.json'), 'utf8'));
const TOTAL = 10;

// Brand tokens: add a photo path and every slide shows it
const BRAND = { name: 'Nataraaj Shanmugam', role: 'SDET Architect', handle: 'in/nataraajshanmugam-sdet', initials: 'NS', photo: null };
const GITHUB = 'github.com/Nataraaj-Shanmugam/TestSnapper';

// A whole site capture at the given width; corners clipped to the element's own radius
// tags: [text, x, y] in the capture's CSS px
function img(key, width, extra = '', tags = []) {
  const s = SITE[key]; const k = width / s.w;
  return `<div class="cap" style="width:${width}px;height:${Math.round(s.h * k)}px;border-radius:${(s.radius * k).toFixed(1)}px;${extra}">
    <img src="${s.file}" alt="">${tags.map(([t, x, y]) => `<span class="tag" style="left:${Math.round(x * k)}px;top:${Math.round(y * k)}px">${t}</span>`).join('')}</div>`;
}
const avatar = (size) => BRAND.photo
  ? `<img class="avatar" src="${BRAND.photo}" style="width:${size}px;height:${size}px" alt="">`
  : `<span class="avatar initials" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px">${BRAND.initials}</span>`;
const inGlyph = `<svg class="in" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="5"/><path d="M6.9 9.6h2.6V18H6.9zM8.2 5.6a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM11.1 9.6h2.5v1.2c.4-.7 1.3-1.4 2.6-1.4 2.7 0 3.2 1.8 3.2 4.1V18h-2.6v-4c0-1 0-2.2-1.3-2.2s-1.6 1-1.6 2.1V18h-2.6z" fill="var(--in-ink)"/></svg>`;
const lock = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;

function frame(n, inner, { tone = 'light' } = {}) {
  const last = n === TOTAL;
  const bars = Array.from({ length: TOTAL }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('');
  return `<section class="slide ${tone}">
    <span class="watermark" aria-hidden="true">${BRAND.initials}</span>
    <header class="author">${avatar(72)}<span class="who"><b>${BRAND.name}</b><span>${BRAND.role}</span></span>
      <span class="progress"><span class="bars">${bars}</span><span class="count">${n}/${TOTAL}</span></span></header>
    <div class="content">${inner}</div>
    <footer class="sig"><span class="handle">${inGlyph}${BRAND.handle}</span>
      ${last ? '<span class="product">TestSnapper</span>' : '<span class="swipe">Swipe <i>→</i></span>'}</footer>
  </section>`;
}

const slides = [
  // 1. Hook: the site's hero
  frame(1, `
    <p class="eyebrow"><b>Free</b>Open-source Chrome extension for testers</p>
    <h1 class="hook">Stop writing test steps <em>by hand.</em></h1>
    <p class="body" data-body>Press Start, test the way you always do, press Stop. The steps are written for you.</p>
    <div class="visual">${img('ticket', 840)}</div>`, { tone: 'dark' }),

  // 2. The problem
  frame(2, `
    <h1>Writing steps by hand is the slow part.</h1>
    <div class="visual problems"><ol class="numbered" data-body>
      <li><span>01</span>Run the test, then retype every click</li>
      <li><span>02</span>Capture, crop and paste each screenshot</li>
      <li><span>03</span>Every tester words the same step differently</li>
    </ol></div>`),

  // 3. Proof (Chrome Web Store, Dec 2025 – Nov 2026)
  frame(3, `
    <h1>A year on the Chrome Web Store.</h1>
    <p class="body" data-body>Free and open source. Live since December 2025.</p>
    <div class="visual column">${img('proof', 860)}
      <p class="source">Source: Chrome Web Store, Nov 2026</p></div>`),

  // 4. How it works
  frame(4, `
    <h1>You click. It writes the step.</h1>
    <p class="body" data-body>Every click and entry becomes a numbered step named after the field you used. Take screenshots where you need them, then Stop and export.</p>
    <div class="visual">${img('panel', 760)}</div>`),

  // 5. Masking
  frame(5, `
    <h1>Card numbers never get stored.</h1>
    <ul class="points" data-body>
      <li>Passwords, card numbers and tokens are masked before they're saved</li>
      <li>Card and password fields are blacked out in screenshots</li>
    </ul>
    <div class="visual middle">${img('browser-cap', 920, '', [['On the page', 232, 254], ['In the screenshot', 602, 252]])}</div>
    <p class="callout" data-body><span class="ic">${lock}</span>Nothing leaves your computer. No account, no server, no analytics.</p>`),

  // 6. Features
  frame(6, `
    <h1>From the first click to the ticket.</h1>
    <ol class="feats" data-body>
      <li><span>01</span><b>Ready for the ticket</b><p>Add the test case ID, build, environment and ticket once. Copy steps pastes a clean, numbered list.</p></li>
      <li><span>02</span><b>Pause, resume, recover</b><p>Stop for a meeting and pick up later, even after a browser restart.</p></li>
      <li><span>03</span><b>Screenshots your way</b><p>On demand with <kbd>Ctrl+Shift+S</kbd>, on a timer, or before every page change.</p></li>
      <li><span>04</span><b>Fix it afterwards</b><p>Rename, reorder, add or delete steps, with undo.</p></li>
      <li><span>05</span><b>API calls, if you want them</b><p>Log method, URL and status next to the step behind them.</p></li>
    </ol>`),

  // 7. Who it's for
  frame(7, `
    <h1>One recording. Three people who need it.</h1>
    <div class="visual roles" data-body>
      <div class="role"><small>Manual testers</small><b>Run the test once. Keep it.</b><p>The run becomes a reusable test case, with the screenshots you took along the way.</p><span class="gets">Gets <code>test-case.docx</code></span></div>
      <div class="role"><small>QA leads</small><b>One format from everyone.</b><p>Every run carries its test case ID, build and environment.</p><span class="gets">Gets <code>.docx</code><code>.pdf</code><code>.csv</code></span></div>
      <div class="role"><small>Developers</small><b>Bug reports they can reproduce.</b><p>Exact steps, the failing result and the API call behind it. Secrets masked.</p><span class="gets">Gets <code>QA-1412</code><code class="fail">POST 500</code></span></div>
    </div>`),

  // 8. Formats
  frame(8, `
    <h1>One recording, five formats.</h1>
    <p class="body" data-body>The same report, with screenshots or without.</p>
    <div class="visual formats" data-body>
      <div class="fmt"><code>.pdf</code><b>PDF</b><p>With screenshots, for sign-off</p></div>
      <div class="fmt"><code>.docx</code><b>Word</b><p>With screenshots, ready to edit</p></div>
      <div class="fmt"><code>.csv</code><b>CSV</b><p>For spreadsheets and test tools</p></div>
      <div class="fmt"><code>.json</code><b>JSON</b><p>For your own scripts</p></div>
      <div class="fmt"><code>.md</code><b>Markdown</b><p>For wikis and pull requests</p></div>
      <div class="fmt"><code>⧉</code><b>Copy steps</b><p>A numbered list for any tracker</p></div>
    </div>`),

  // 9. About me: the site's About section
  frame(9, `
    <div class="me">${avatar(132)}<span><h1 class="name">${BRAND.name}</h1><span class="role-line">${BRAND.role} · 11+ years in the industry</span></span></div>
    <div class="bio" data-body>
      <p>I've been writing test automation since 2015. These days I design the systems that write it.</p>
      <p>My focus is AI-assisted testing built on the Claude ecosystem, end to end: from understanding a requirement, to generating the tests, to healing them automatically when the UI shifts.</p>
      <p>A renamed button shouldn't cost anyone an afternoon.</p>
    </div>
    <p class="connect" data-body>Working on something similar, or curious where it's heading? <b>Let's connect.</b></p>`),

  // 10. CTA: the site's close
  frame(10, `
    <h1>Your next test case writes itself.</h1>
    <p class="body" data-body>Free on the Chrome Web Store. No account, and it makes no network requests.</p>
    <ol class="steps" data-body>
      <li><span>1</span>Add to Chrome <small>link in the post</small></li>
      <li><span>2</span>Pin TestSnapper</li>
      <li><span>3</span>Press Start</li>
    </ol>
    <p class="gh" data-body>Bugs and ideas: <code>${GITHUB}</code></p>
    <p class="question" data-body>After a test run, how many minutes does writing it up take you?</p>
    <p class="repost" data-body>Repost if a tester you know still writes steps by hand.</p>`, { tone: 'dark' })
];

const css = `
@font-face { font-family: Inter; font-weight: 400; src: url("${FONTS}/inter-latin-400-normal.woff2") format("woff2"); }
@font-face { font-family: Inter; font-weight: 500; src: url("${FONTS}/inter-latin-500-normal.woff2") format("woff2"); }
@font-face { font-family: Inter; font-weight: 600; src: url("${FONTS}/inter-latin-600-normal.woff2") format("woff2"); }
@font-face { font-family: "JetBrains Mono"; font-weight: 400; src: url("${FONTS}/jetbrains-mono-latin-400-normal.woff2") format("woff2"); }
@page { size: 1080px 1350px; margin: 0; }
* { box-sizing: border-box; } html, body { margin: 0; padding: 0; background: #fff; }
.slide { --bg: #FFFFFF; --bg-2: #F6F7F9; --card: #FFFFFF; --fg: #0B0D12; --fg-2: #4E5464; --fg-3: #858B99; --line: rgb(11 13 18 / .08); --line-2: rgb(11 13 18 / .14);
  --accent: #2F5FC4; --accent-wash: #EAF0FC; --fail: #C2352B; --in-bg: #0A66C2; --in-ink: #fff; --wm: rgb(47 95 196 / .04);
  --shadow: 0 1px 2px rgb(11 13 18 / .04), 0 24px 56px -24px rgb(11 13 18 / .22);
  width: 1080px; height: 1350px; position: relative; overflow: hidden; display: flex; flex-direction: column; break-after: page;
  padding: 56px 80px 0; background: radial-gradient(70% 45% at 100% 0%, var(--accent-wash), transparent 70%), var(--bg); color: var(--fg);
  font-family: Inter, sans-serif; -webkit-font-smoothing: antialiased; }
.slide:last-child { break-after: auto; }
.slide.dark { --bg: #08090B; --bg-2: #0D0F13; --card: #14171D; --fg: #F3F4F6; --fg-2: #A3A8B5; --fg-3: #6C7282; --line: rgb(255 255 255 / .09); --line-2: rgb(255 255 255 / .16);
  --accent: #8EAEF0; --accent-wash: rgb(47 95 196 / .22); --in-bg: #fff; --in-ink: #0B0D12; --wm: rgb(142 174 240 / .05);
  --shadow: 0 30px 70px -24px rgb(0 0 0 / .7); }
.watermark { position: absolute; right: -60px; bottom: 40px; font: 600 520px/1 Inter, sans-serif; letter-spacing: -.07em; color: var(--wm); pointer-events: none; z-index: 0; }
.slide > :not(.watermark) { position: relative; z-index: 1; }
.author { display: flex; align-items: center; gap: 18px; padding-bottom: 26px; border-bottom: 1px solid var(--line); }
.avatar { flex: none; border-radius: 50%; object-fit: cover; }
.initials { display: grid; place-items: center; background: linear-gradient(135deg, #3B6FD6, #23489A); color: #fff; font-weight: 600; letter-spacing: .01em;
  box-shadow: 0 0 0 4px var(--bg), 0 0 0 5px var(--line-2); }
.who { display: flex; flex-direction: column; gap: 4px; } .who b { font-size: 31px; line-height: 1.1; font-weight: 600; letter-spacing: -.01em; } .who span { font-size: 24px; color: var(--fg-2); }
.progress { margin-left: auto; display: flex; flex-direction: column; align-items: flex-end; gap: 10px; }
.bars { display: flex; gap: 6px; } .bars i { width: 20px; height: 7px; border-radius: 4px; background: var(--line-2); } .bars i.on { background: var(--accent); }
.count { font-size: 23px; font-weight: 500; color: var(--fg-2); font-variant-numeric: tabular-nums; }
.content { flex: 1; min-height: 0; display: flex; flex-direction: column; padding-top: 48px; }
h1 { margin: 0; font: 600 74px/1.04 Inter, sans-serif; letter-spacing: -.045em; text-wrap: balance; }
h1.hook { font-size: 100px; line-height: 1.0; } h1 em { font-style: normal; color: var(--accent); }
.body { margin: 26px 0 0; font-size: 34px; line-height: 1.42; color: var(--fg-2); text-wrap: pretty; }
.eyebrow { align-self: flex-start; display: inline-flex; align-items: center; gap: 16px; margin: 0 0 30px; padding: 8px 26px 8px 8px; border-radius: 999px;
  border: 1px solid var(--line-2); background: var(--card); font-size: 26px; font-weight: 500; box-shadow: 0 10px 30px -12px rgb(47 95 196 / .6); }
.eyebrow b { padding: 10px 18px; border-radius: 999px; background: #2F5FC4; color: #fff; font-size: 20px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; }
.visual { flex: 1; min-height: 0; margin-top: 40px; position: relative; display: flex; justify-content: center; align-items: flex-start; }
.visual.middle { align-items: center; }
.visual.column { flex-direction: column; align-items: center; justify-content: center; gap: 18px; margin-top: 0; }
.cap { position: relative; overflow: hidden; flex: none; box-shadow: var(--shadow); }
.cap img { display: block; width: 100%; height: 100%; }
.tag { position: absolute; padding: 7px 14px; border-radius: 999px; background: #0B0D12; color: #fff; font-size: 22px; font-weight: 500; line-height: 1; }
.visual.column .cap { box-shadow: none; }
code, kbd { font-family: "JetBrains Mono", monospace; }
/* 2 */
.visual.problems { align-items: center; justify-content: flex-start; margin-top: 0; }
.numbered { list-style: none; margin: 0 0 30px; padding: 0; display: grid; gap: 56px; }
.numbered li { display: grid; grid-template-columns: 128px 1fr; align-items: baseline; font-size: 48px; line-height: 1.22; font-weight: 500; letter-spacing: -.02em; text-wrap: balance; }
.numbered li span { font: 400 54px/1 "JetBrains Mono", monospace; color: var(--accent); }
/* 3 */
.source { margin: 0; font-size: 25px; color: var(--fg-3); }
/* 5 */
.points { list-style: none; margin: 30px 0 0; padding: 0; display: grid; gap: 16px; }
.points li { position: relative; padding-left: 50px; font-size: 33px; line-height: 1.3; color: var(--fg-2); }
.points li::before { content: ""; position: absolute; left: 4px; top: .34em; width: 22px; height: 22px; border-radius: 7px; background: var(--accent); }
.callout { display: flex; align-items: center; gap: 22px; margin: 28px 0 0; padding: 24px 30px; border-radius: 20px; border: 1px solid var(--line-2); background: var(--card);
  font-size: 30px; line-height: 1.3; font-weight: 500; box-shadow: var(--shadow); }
.ic { flex: none; width: 64px; height: 64px; display: grid; place-items: center; border-radius: 16px; background: var(--accent-wash); color: var(--accent); }
.ic svg { width: 32px; height: 32px; }
/* 6 */
.feats { list-style: none; margin: 34px 0 0; padding: 0; display: grid; border-top: 1px solid var(--line-2); }
.feats li { display: grid; grid-template-columns: 92px 1fr; column-gap: 10px; row-gap: 8px; padding: 20px 0; border-bottom: 1px solid var(--line-2); }
.feats span { grid-row: span 2; font: 400 30px/1.3 "JetBrains Mono", monospace; color: var(--accent); }
.feats b { font-size: 36px; line-height: 1.15; font-weight: 600; letter-spacing: -.02em; }
.feats p { margin: 0; font-size: 27px; line-height: 1.34; color: var(--fg-2); }
kbd { padding: 1px 10px; border: 1px solid var(--line-2); border-bottom-width: 3px; border-radius: 8px; font-size: 24px; color: var(--fg); background: var(--bg-2); }
/* 7 */
.visual.roles { flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 18px; margin-top: 34px; }
.role { display: grid; gap: 8px; padding: 24px 34px; border: 1px solid var(--line-2); border-radius: 22px; background: var(--card); box-shadow: var(--shadow); }
.role small { font-size: 25px; font-weight: 500; color: var(--accent); }
.role b { font-size: 38px; line-height: 1.12; font-weight: 600; letter-spacing: -.025em; }
.role p { margin: 0; font-size: 27px; line-height: 1.34; color: var(--fg-2); }
.gets { display: flex; align-items: center; gap: 12px; margin-top: 4px; font-size: 24px; color: var(--fg-3); }
.gets code { padding: 4px 14px; border-radius: 10px; background: var(--bg-2); border: 1px solid var(--line); font-size: 24px; color: var(--fg); }
.gets code.fail { color: var(--fail); }
/* 8 */
.visual.formats { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; align-content: start; margin-top: 34px; }
.fmt { display: grid; gap: 6px; padding: 24px 30px; border: 1px solid var(--line-2); border-radius: 22px; background: var(--card); box-shadow: var(--shadow); }
.fmt code { justify-self: start; margin-bottom: 8px; padding: 6px 16px; border-radius: 12px; background: var(--accent-wash); color: #23489A; font-size: 30px; }
.fmt b { font-size: 38px; font-weight: 600; letter-spacing: -.02em; }
.fmt p { margin: 0; font-size: 27px; line-height: 1.35; color: var(--fg-2); }
/* 9 */
.me { display: flex; align-items: center; gap: 34px; padding-bottom: 40px; border-bottom: 1px solid var(--line); }
.me > span { display: grid; gap: 12px; }
h1.name { font-size: 64px; }
.role-line { font-size: 32px; color: var(--fg-2); }
.bio { margin-top: 40px; display: grid; gap: 28px; }
.bio p { margin: 0; font-size: 37px; line-height: 1.42; letter-spacing: -.01em; text-wrap: pretty; }
.bio p:last-child { color: var(--fg-2); }
.connect { margin: auto 0 40px; padding: 30px 36px; border-radius: 22px; background: var(--accent-wash); font-size: 31px; line-height: 1.38; color: var(--fg); }
.connect b { color: #23489A; font-weight: 600; }
/* 10 */
.steps { list-style: none; margin: 44px 0 0; padding: 0; display: grid; gap: 24px; }
.steps li { display: flex; align-items: center; gap: 24px; font-size: 40px; font-weight: 500; letter-spacing: -.015em; }
.steps li span { flex: none; width: 64px; height: 64px; display: grid; place-items: center; border-radius: 50%; border: 1px solid var(--line-2); background: var(--card);
  color: var(--accent); font: 400 30px/1 "JetBrains Mono", monospace; }
.steps small { font-size: 26px; font-weight: 400; color: var(--fg-3); }
.gh { margin: 36px 0 0; font-size: 27px; color: var(--fg-2); } .gh code { font-size: 25px; color: var(--fg); }
.question { margin: auto 0 0; padding: 34px 40px; border-radius: 24px; background: #fff; color: #0B0D12; font-size: 46px; line-height: 1.16; font-weight: 600; letter-spacing: -.025em;
  box-shadow: 0 30px 70px -28px rgb(0 0 0 / .6); }
.repost { margin: 26px 0 10px; font-size: 28px; color: var(--fg-2); }
/* footer */
.sig { flex: none; height: 104px; margin-top: 30px; display: flex; align-items: center; justify-content: space-between; border-top: 1px solid var(--line);
  font-size: 25px; color: var(--fg-2); }
.handle { display: flex; align-items: center; gap: 12px; font-weight: 500; }
.in { width: 34px; height: 34px; } .in rect { fill: var(--in-bg); }
.swipe { display: inline-flex; align-items: center; gap: 12px; padding: 13px 28px; border-radius: 999px; background: var(--fg); color: var(--bg); font-weight: 500; }
.swipe i { font-style: normal; font-size: 30px; line-height: 1; }
.product { font-weight: 600; color: var(--fg); }
`;

// Chromium snaps a PDF page's height to its own grid (1012.5pt comes out as ~1013.04pt) and leaves the extra
// sliver unpainted: a white hairline along the bottom of every page. Append an incremental update (the
// original bytes stay as they are) that gives each page an exact zero-origin box and moves its content down
// into it. Returns the number of pages changed.
function exactPageSize(pdfPath, width, height) {
  const src = fs.readFileSync(pdfPath, 'latin1');
  const trailer = src.slice(src.lastIndexOf('trailer'));
  const size = Number(trailer.match(/\/Size (\d+)/)[1]);
  const root = trailer.match(/\/Root (\d+ \d+ R)/)[1];
  const info = trailer.match(/\/Info (\d+ \d+ R)/);
  const prev = Number(src.slice(src.lastIndexOf('startxref')).match(/startxref\s+(\d+)/)[1]);
  let next = size;
  const prefixFor = new Map(); // shift → content-stream object number
  const objs = [];
  for (const m of src.matchAll(/(\d+) 0 obj\s*(<<\/Type \/Page\s[\s\S]*?)\s*endobj/g)) {
    const mb = m[2].match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
    if (!mb || Math.abs(Number(mb[1]) - width) > 0.01) continue;
    const dy = (Number(mb[2]) - height).toFixed(5);
    if (Math.abs(Number(dy)) < 0.00001) continue;
    if (!prefixFor.has(dy)) {
      const ops = `1 0 0 1 0 ${-Number(dy)} cm\n`;
      prefixFor.set(dy, next);
      objs.push([next++, `<</Length ${ops.length}>>\nstream\n${ops}endstream`]);
    }
    const ref = `${prefixFor.get(dy)} 0 R`;
    let dict = m[2].replace(mb[0], `/MediaBox [0 0 ${width} ${height}]`);
    dict = dict.includes('/Contents [') ? dict.replace('/Contents [', `/Contents [${ref} `)
      : dict.replace(/\/Contents (\d+ \d+ R)/, `/Contents [${ref} $1]`);
    objs.push([Number(m[1]), dict]);
  }
  if (!objs.length) return 0;
  let out = src.endsWith('\n') ? src : `${src}\n`;
  const at = new Map();
  for (const [num, body] of objs) { at.set(num, out.length); out += `${num} 0 obj\n${body}\nendobj\n`; }
  const xrefAt = out.length;
  out += 'xref\n' + [...at.keys()].sort((a, b) => a - b).map((n) => `${n} 1\n${String(at.get(n)).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<</Size ${Math.max(size, next)}\n/Root ${root}${info ? `\n/Info ${info[1]}` : ''}\n/Prev ${prev}>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  fs.writeFileSync(pdfPath, out, 'latin1');
  return objs.length - prefixFor.size;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const htmlPath = path.join(DIR, 'carousel.html');
  fs.writeFileSync(htmlPath, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>TestSnapper carousel</title><style>${css}</style></head><body>${slides.join('\n')}</body></html>`);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1080, height: 1350 } });
  await p.goto('file:///' + htmlPath.replace(/\\/g, '/'));
  await p.waitForLoadState('load');
  await p.evaluate(() => document.fonts.ready);
  const report = await p.evaluate(() => [...document.querySelectorAll('.slide')].map((s, i) => {
    const words = [...s.querySelectorAll('[data-body]')].map((e) => e.innerText).join(' ').split(/\s+/).filter((w) => /[A-Za-z]/.test(w)).length;
    const c = s.querySelector('.content').getBoundingClientRect();
    const over = [...s.querySelectorAll('.content *')].some((e) => e.getBoundingClientRect().bottom > c.bottom + 1 || e.getBoundingClientRect().right > c.right + 1);
    const minFont = Math.min(...[...s.querySelectorAll('.content *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
      .filter((e) => !e.closest('.cap, svg')).map((e) => parseFloat(getComputedStyle(e).fontSize)));
    const inter = document.fonts.check('600 40px Inter');
    return { slide: i + 1, words, h1: parseFloat(getComputedStyle(s.querySelector('h1')).fontSize), minFont, overflow: over, inter };
  }));
  console.table(report);
  const els = await p.locator('.slide').all();
  for (let i = 0; i < els.length; i++) await els[i].screenshot({ path: path.join(OUT, `slide-${i + 1}.png`) });
  const pdfPath = path.join(OUT, 'TestSnapper-carousel.pdf');
  await p.pdf({ path: pdfPath, width: '1080px', height: '1350px', printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } });
  console.log(`PDF: ${exactPageSize(pdfPath, 810, 1012.5)} pages set to exactly 810x1012.5pt`);
  // Overview sheet, 5 per row
  const imgs = els.map((_, i) => 'data:image/png;base64,' + fs.readFileSync(path.join(OUT, `slide-${i + 1}.png`)).toString('base64'));
  const sheet = await b.newPage({ viewport: { width: 2200, height: 1000 } });
  await sheet.setContent(`<body style="margin:0;background:#d6dce6;display:grid;grid-template-columns:repeat(5,416px);gap:20px;padding:20px">${imgs.map((s) => `<img src="${s}" style="width:416px;display:block;border-radius:8px">`).join('')}</body>`);
  await sheet.waitForTimeout(300);
  await sheet.screenshot({ path: path.join(DIR, 'overview.png'), fullPage: true });
  await b.close();
  console.log(`wrote ${els.length} slides, the PDF to ${OUT} (overview.png in source/)`);
})().catch((e) => { console.error(e); process.exit(1); });
