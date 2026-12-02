// TestSnapper LinkedIn carousel, personal-brand edition: 10 slides at 1080×1350
// with the author bar, signature footer and watermark on every slide.
// usage: node source/build.cjs [outDir]   (default: the folder above source/)
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');

const DIR = __dirname;
const OUT = path.resolve(process.argv[2] || path.join(DIR, '..'));
const ICONS = path.resolve(DIR, '../../../../src/assets/icons');
const TOTAL = 10;

// Brand tokens: add a photo path and every slide shows it
const BRAND = { name: 'Nataraaj Shanmugam', role: 'SDET Architect', handle: 'in/nataraajshanmugam-sdet', initials: 'NS', photo: null };
const iconBig = fs.readFileSync(path.join(ICONS, 'icon.svg'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');

const SRC = {
  pdf1: { file: 'shots/pdf-page-1.png', w: 1700, h: 2404 },
  pdf2: { file: 'shots/pdf-page-2.png', w: 1700, h: 2404 },
  // The rest come from `node source/capture.cjs` (2× captures; layout.json has the element boxes)
  review: { file: 'shots/review-full.png', w: 1200, h: 1871 },
  viewer: { file: 'shots/review-screenshot-viewer.png', w: 1200, h: 900 },
  page: { file: 'shots/page-checkout-recording.png', w: 1200, h: 750 },
  popupRec: { file: 'shots/popup-recording.png', w: 380, h: 900 },
  popupIdle: { file: 'shots/popup-idle.png', w: 380, h: 640 }
};
function shot(key, [x, y, w, h], width, extra = '', tag = '', tagPos = '') {
  const src = SRC[key]; const s = width / w;
  return `<div class="shot" style="width:${width}px;height:${Math.round(h * s)}px;${extra}">
    <img src="${src.file}" alt="" style="width:${(src.w * s).toFixed(1)}px;left:${(-x * s).toFixed(1)}px;top:${(-y * s).toFixed(1)}px">
    ${tag ? `<span class="tag ${tagPos}">${tag}</span>` : ''}</div>`;
}
const avatar = (size) => BRAND.photo
  ? `<img class="avatar" src="${BRAND.photo}" style="width:${size}px;height:${size}px" alt="">`
  : `<span class="avatar initials" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.38)}px">${BRAND.initials}</span>`;
const inGlyph = `<svg class="in" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="5"/><path d="M6.9 9.6h2.6V18H6.9zM8.2 5.6a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM11.1 9.6h2.5v1.2c.4-.7 1.3-1.4 2.6-1.4 2.7 0 3.2 1.8 3.2 4.1V18h-2.6v-4c0-1 0-2.2-1.3-2.2s-1.6 1-1.6 2.1V18h-2.6z" fill="var(--in-ink)"/></svg>`;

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
  // 1. Cover
  frame(1, `
    <p class="kicker">For QA testers</p>
    <h1 class="hook">The browser writes my test steps now</h1>
    <p class="body" data-body>No more retyping every click into a test case after the session.</p>
    <div class="visual">${shot('pdf1', [80, 688, 845, 540], 880, '', 'Real export', 'tr')}</div>`, { tone: 'brand' }),

  // 2. The problem
  frame(2, `
    <p class="kicker">The problem</p>
    <h1>Writing steps by hand is the slow part</h1>
    <div class="visual problems"><ol class="numbered" data-body>
      <li><span>01</span>Run the test, then retype every click</li>
      <li><span>02</span>Capture, crop and paste each screenshot</li>
      <li><span>03</span>Every tester words the same step differently</li>
    </ol></div>`),

  // 3. Meet TestSnapper (Chrome Web Store data, Dec 2025 – Nov 2026)
  frame(3, `
    <p class="kicker">Meet TestSnapper</p>
    <h1>A year on the Chrome Web Store</h1>
    <p class="body" data-body>A free, open-source Chrome extension for testers.</p>
    <div class="visual column meet">
      <div class="meet-top">
        <div class="product-card"><span class="big-icon">${iconBig}</span><b>TestSnapper</b><span class="pill">Chrome extension</span></div>
        ${shot('popupRec', [4, 108, 372, 245], 500)}
      </div>
      <div class="stats" data-body>
        <div class="stat"><b>Dec 2025</b><span>Live since</span></div>
        <div class="stat"><b>14</b><span>Countries</span></div>
        <div class="stat"><b>4.7★</b><span>Rating</span></div>
      </div>
      <p class="source">Source: Chrome Web Store, Nov 2026</p>
    </div>`),

  // 4. How it works
  frame(4, `
    <p class="kicker">How it works</p>
    <h1 class="oneline">Record <i>→</i> Review <i>→</i> Export</h1>
    <p class="body" data-body>Start recording and test as usual. Every click, entry and page change appears under Live steps as it happens.</p>
    <div class="visual stack">
      ${shot('page', [36, 0, 724, 640], 700, 'position:absolute;left:0;top:0', 'Real screen', 'br')}
      ${shot('popupRec', [4, 347, 372, 258], 500, 'position:absolute;right:0;top:120px')}
    </div>`),

  // 5. Field names
  frame(5, `
    <p class="kicker">Readable steps</p>
    <h1>Field names a human would write</h1>
    <p class="body" data-body>Names come from labels, ARIA, placeholders and nearby text. Buttons use their own words. It asks only when it finds none.</p>
    <div class="visual pairs">
      <div class="pair"><code>div &gt; span:nth-child(3)</code><i>↓</i><strong>Click "Place order"</strong></div>
      <div class="pair"><code>form &gt; input:nth-of-type(2)</code><i>↓</i><strong>Type "***@***.com" in Email</strong></div>
    </div>`),

  // 6. Privacy
  frame(6, `
    <p class="kicker">Privacy by default</p>
    <h1>Sensitive values never get stored</h1>
    <ul class="points" data-body>
      <li>Masks passwords, card numbers, SSNs and tokens</li>
      <li>Blacks out card and password fields in screenshots</li>
      <li>No server, no analytics, no telemetry</li>
    </ul>
    <div class="visual middle">${shot('viewer', [232, 438, 468, 202], 760, '', 'Real screenshot', 'br')}</div>
    <p class="callout" data-body>Nothing leaves your machine.</p>`),

  // 7. Review
  frame(7, `
    <p class="kicker">Review</p>
    <h1>Tidy it up before you share</h1>
    <ul class="points" data-body>
      <li>Rename, edit, reorder and undo</li>
      <li>Mark each step Pass or Fail</li>
      <li>Hide an area on any screenshot</li>
      <li>Privacy Audit lists what was masked</li>
    </ul>
    <div class="visual stack">
      ${shot('review', [703, 406, 272, 56], 430, 'position:absolute;right:0;top:20px')}
      ${shot('review', [150, 612, 720, 258], 920, 'position:absolute;left:0;top:130px')}
    </div>`),

  // 8. Exports
  frame(8, `
    <p class="kicker">Export</p>
    <h1>One recording, five formats</h1>
    <p class="body" data-body>Word and PDF with screenshots for sign-off. CSV and JSON for your tools. Markdown or Copy steps for tickets.</p>
    <div class="visual">${shot('pdf2', [90, 60, 1520, 1120], 760, '', 'Real PDF export', 'tr')}</div>`),

  // 9. Install
  frame(9, `
    <p class="kicker">Try it</p>
    <h1>Free on the Chrome Web Store</h1>
    <p class="body" data-body>No account. Open source on GitHub.</p>
    <div class="visual start">
      <div class="start-left">
        <ol class="steps" data-body>
          <li><span>1</span>Add to Chrome</li>
          <li><span>2</span>Pin TestSnapper</li>
          <li><span>3</span>Start recording</li>
        </ol>
        <p class="note" data-body>Link in the post</p>
      </div>
      ${shot('popupIdle', [0, 0, 380, 353], 440)}
    </div>
    <p class="repost" data-body><span class="emo">♻️</span>Repost to help a tester</p>`),

  // 10. Over to you
  frame(10, `
    <p class="kicker">Over to you</p>
    <h1>Tried it? Help me make it better</h1>
    <ul class="actions" data-body>
      <li><span class="emo">⭐</span>Rate it on the Web Store</li>
      <li><span class="emo">🐞</span><span>Raise issues or ideas on GitHub<small>github.com/Nataraaj-Shanmugam/TestSnapper</small></span></li>
      <li><span class="emo">🤝</span>Happy to connect</li>
    </ul>
    <p class="question" data-body>What's the most tedious part of your test documentation?</p>`, { tone: 'brand' })
];

const css = `
@page { size: 1080px 1350px; margin: 0; }
:root { --bg:#F6F8FC; --surface:#fff; --ink:#0E1830; --ink-soft:#4A5570; --rule:#DFE5EF; --accent:#2F5FC4; --accent-wash:#E8EEFA; --accent-ink:#1E4496; }
* { box-sizing: border-box; } html, body { margin: 0; padding: 0; background: var(--bg); }
.slide { --fg: var(--ink); --fg-soft: var(--ink-soft); --line: var(--rule); --in-bg: var(--accent); --in-ink: #fff; --wm: rgba(47,95,196,.045);
  width: 1080px; height: 1350px; position: relative; overflow: hidden; display: flex; flex-direction: column; break-after: page;
  padding: 56px 80px 0; background: var(--bg); color: var(--fg); font-family: "Segoe UI Variable Text", "Segoe UI", sans-serif; }
.slide:last-child { break-after: auto; }
.slide.brand { --fg: #fff; --fg-soft: rgba(255,255,255,.84); --line: rgba(255,255,255,.24); --in-bg: #fff; --in-ink: var(--accent); --wm: rgba(255,255,255,.07);
  background: radial-gradient(120% 80% at 100% 0%, #3B6FD6 0%, #2F5FC4 45%, #2552AE 100%); }
.watermark { position: absolute; right: -60px; bottom: 40px; font: 800 520px/1 "Segoe UI Variable Display", "Segoe UI", sans-serif;
  letter-spacing: -.06em; color: var(--wm); pointer-events: none; user-select: none; z-index: 0; }
.slide > :not(.watermark) { position: relative; z-index: 1; }
.author { display: flex; align-items: center; gap: 18px; padding-bottom: 26px; border-bottom: 1px solid var(--line); }
.avatar { flex: none; border-radius: 50%; object-fit: cover; box-shadow: 0 0 0 4px var(--surface), 0 8px 20px -8px rgba(14,24,48,.35); }
.slide.brand .avatar { box-shadow: 0 0 0 4px rgba(255,255,255,.9), 0 8px 20px -8px rgba(0,0,0,.4); }
.initials { display: grid; place-items: center; background: linear-gradient(135deg, #3B6FD6, #1E4496); color: #fff;
  font-family: "Segoe UI Variable Display", "Segoe UI", sans-serif; font-weight: 700; letter-spacing: .02em; }
.slide.brand .initials { background: #fff; color: var(--accent); }
.who { display: flex; flex-direction: column; gap: 4px; } .who b { font-size: 31px; line-height: 1.1; } .who span { font-size: 24px; color: var(--fg-soft); }
.progress { margin-left: auto; display: flex; flex-direction: column; align-items: flex-end; gap: 10px; }
.bars { display: flex; gap: 6px; } .bars i { width: 20px; height: 7px; border-radius: 4px; background: var(--line); }
.bars i.on { background: var(--accent); } .slide.brand .bars i.on { background: #fff; }
.count { font-size: 23px; font-weight: 600; color: var(--fg-soft); font-variant-numeric: tabular-nums; }
.content { flex: 1; min-height: 0; display: flex; flex-direction: column; padding-top: 44px; }
.kicker { margin: 0 0 20px; font: 700 26px/1 "Segoe UI Variable Display", "Segoe UI", sans-serif; letter-spacing: .12em; text-transform: uppercase; color: var(--accent); }
.slide.brand .kicker { color: rgba(255,255,255,.86); }
h1 { margin: 0; font: 700 76px/1.06 "Segoe UI Variable Display", "Segoe UI", sans-serif; letter-spacing: -.025em; text-wrap: balance; }
h1.hook { font-size: 96px; line-height: 1.02; } h1.oneline { font-size: 70px; white-space: nowrap; } h1 i { font-style: normal; color: var(--accent); }
.body { margin: 26px 0 0; font-size: 34px; line-height: 1.42; color: var(--fg-soft); } .slide.brand .body { font-size: 37px; }
.visual { flex: 1; min-height: 0; margin-top: 36px; position: relative; display: flex; justify-content: center; align-items: flex-start; }
.visual.middle { align-items: center; }
.visual.column { flex-direction: column; align-items: center; justify-content: flex-start; gap: 22px; }
.shot { position: relative; overflow: hidden; flex: none; border-radius: 18px; background: #fff; border: 1px solid var(--rule);
  box-shadow: 0 2px 4px rgba(14,24,48,.05), 0 26px 60px -20px rgba(14,24,48,.32); }
.slide.brand .shot { border-color: rgba(255,255,255,.6); box-shadow: 0 30px 70px -24px rgba(0,0,0,.5); }
.shot img { position: absolute; display: block; max-width: none; }
.tag.tr { left: auto; right: 16px; top: 16px; bottom: auto; }
.tag.br { left: auto; right: 16px; }
.tag { position: absolute; left: 16px; bottom: 16px; padding: 7px 14px; border-radius: 999px; background: rgba(14,24,48,.82); color: #fff;
  font: 600 19px/1 "Segoe UI", sans-serif; letter-spacing: .02em; }
/* 2 */
.visual.problems { align-items: center; justify-content: flex-start; margin-top: 0; }
.numbered { list-style: none; margin: 0 0 30px; padding: 0; display: grid; gap: 56px; }
.numbered li { display: grid; grid-template-columns: 128px 1fr; align-items: baseline; font-size: 48px; line-height: 1.22; font-weight: 600; text-wrap: balance; }
.numbered li span { font: 700 70px/1 "Segoe UI Variable Display", "Segoe UI", sans-serif; color: var(--accent); }
/* 3 */
.visual.column.meet { gap: 32px; align-items: stretch; justify-content: center; }
.meet-top { display: flex; gap: 26px; align-items: stretch; }
.product-card { flex: 1; display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 14px; padding: 28px 32px;
  background: var(--surface); border: 1px solid var(--rule); border-radius: 22px; box-shadow: 0 2px 4px rgba(14,24,48,.05), 0 20px 50px -24px rgba(14,24,48,.25); }
.big-icon svg { width: 100px; height: 100px; display: block; border-radius: 26px; box-shadow: 0 16px 34px -14px rgba(47,95,196,.6); }
.product-card b { font: 700 44px/1.1 "Segoe UI Variable Display", "Segoe UI", sans-serif; }
.pill { padding: 8px 18px; border-radius: 999px; background: var(--accent-wash); color: var(--accent-ink); font: 600 24px/1.2 "Segoe UI", sans-serif; }
.stats { display: grid; grid-template-columns: 1.3fr 1fr 1fr; gap: 16px; }
.stat { display: flex; flex-direction: column; gap: 10px; padding: 30px 26px; border-radius: 20px; background: var(--surface); border: 1px solid var(--rule); }
.stat b { font: 700 64px/1 "Segoe UI Variable Display", "Segoe UI", sans-serif; color: var(--accent); white-space: nowrap; }
.stat span { font-size: 29px; color: var(--ink-soft); white-space: nowrap; }
.source { margin: 0; font-size: 26px; color: var(--ink-soft); text-align: center; }
/* 5 */
.pairs { flex-direction: column; justify-content: flex-start; align-items: stretch; gap: 30px; }
.pair { background: var(--surface); border: 1px solid var(--rule); border-radius: 24px; padding: 38px 44px; display: grid; gap: 12px;
  box-shadow: 0 2px 4px rgba(14,24,48,.05), 0 20px 50px -24px rgba(14,24,48,.25); }
.pair code { font: 33px/1.3 Consolas, monospace; color: #8A93A8; text-decoration: line-through; text-decoration-thickness: 2px; }
.pair i { font-style: normal; font-size: 40px; line-height: 1; color: var(--accent); }
.pair strong { font: 700 50px/1.18 "Segoe UI Variable Display", "Segoe UI", sans-serif; color: var(--ink); }
/* 6, 7 */
.points { list-style: none; margin: 32px 0 0; padding: 0; display: grid; gap: 16px; }
.points li { position: relative; padding-left: 52px; font-size: 34px; line-height: 1.3; }
.points li::before { content: ""; position: absolute; left: 4px; top: .3em; width: 24px; height: 24px; border-radius: 7px; background: var(--accent); }
.callout { margin: 26px 0 0; padding: 24px 34px; border-radius: 20px; background: var(--accent-wash); color: var(--accent-ink);
  font: 700 44px/1.15 "Segoe UI Variable Display", "Segoe UI", sans-serif; text-align: center; }
/* 9 */
.visual.start { justify-content: space-between; align-items: center; gap: 40px; }
.start-left { display: flex; flex-direction: column; align-items: flex-start; gap: 40px; }
.steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 30px; }
.steps li { display: flex; align-items: center; gap: 24px; font-size: 42px; font-weight: 600; line-height: 1.2; }
.steps li span { flex: none; width: 68px; height: 68px; display: grid; place-items: center; border-radius: 50%; background: var(--accent); color: #fff;
  font: 700 34px/1 "Segoe UI Variable Display", "Segoe UI", sans-serif; }
.note { margin: 0; padding: 14px 26px; border-radius: 999px; background: var(--accent-wash); color: var(--accent-ink); font-size: 30px; font-weight: 600; }
.repost { display: flex; align-items: center; gap: 20px; margin: 30px 0 0; font-size: 36px; font-weight: 600; }
.repost .emo { background: var(--accent-wash); }
/* 10 */
.actions { list-style: none; margin: 48px 0 0; padding: 0; display: grid; gap: 30px; }
.actions li { display: flex; align-items: center; gap: 24px; font-size: 40px; font-weight: 600; }
.actions small { display: block; margin-top: 6px; font: 400 28px/1.2 Consolas, monospace; opacity: .85; }
.emo { width: 76px; height: 76px; flex: none; display: grid; place-items: center; border-radius: 20px; background: rgba(255,255,255,.16); font-size: 40px; }
.actions .emo { width: 84px; height: 84px; font-size: 44px; }
.question { margin: auto 0 40px; padding: 36px 42px; border-radius: 24px; background: #fff; color: var(--ink);
  font: 700 48px/1.18 "Segoe UI Variable Display", "Segoe UI", sans-serif; box-shadow: 0 30px 70px -28px rgba(0,0,0,.5); }
/* footer */
.sig { flex: none; height: 104px; margin-top: 30px; display: flex; align-items: center; justify-content: space-between; border-top: 1px solid var(--line);
  font-size: 25px; color: var(--fg-soft); }
.handle { display: flex; align-items: center; gap: 12px; font-weight: 600; }
.in { width: 34px; height: 34px; } .in rect { fill: var(--in-bg); }
.swipe { display: inline-flex; align-items: center; gap: 12px; padding: 12px 26px; border-radius: 999px; background: var(--accent); color: #fff; font-weight: 700; }
.swipe i { font-style: normal; font-size: 30px; line-height: 1; } .slide.brand .swipe { background: #fff; color: var(--accent); }
.product { font-weight: 700; color: var(--fg); }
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
    const over = [...s.querySelectorAll('.content > *, .visual > *, .visual > *:not(.shot) > *')].some((e) => e.getBoundingClientRect().bottom > c.bottom + 1);
    const minFont = Math.min(...[...s.querySelectorAll('.content *')].filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
      .filter((e) => !e.closest('.shot, svg')).map((e) => parseFloat(getComputedStyle(e).fontSize)));
    return { slide: i + 1, words, bullets: s.querySelectorAll('.points li, .numbered li, .actions li').length, h1: parseFloat(getComputedStyle(s.querySelector('h1')).fontSize), minFont, overflow: over };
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
