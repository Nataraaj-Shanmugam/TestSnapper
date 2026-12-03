// Exploded layers: TestSnapper as thin stacked panes along one diagonal axis.
// Back to front: the web page, the capture layer, the mask layer, the step list, the export panes.
// Renders on demand only (scroll target moving, intro playing, pointer easing, a texture arriving),
// pauses off screen, and disposes everything on teardown. All text is canvas drawn at 2x.
import * as THREE from 'three';

const IMG = '../../img/';
const SAMPLES = '../../samples/';
const S = 1 / 200;            // world units per design px
const DPR = 2;                // texture px per design px
const FONT = '"Inter", system-ui, sans-serif';
const DISPLAY = '"Inter Tight", "Inter", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';
const LIGHT_DOC = { surface: '#FFFFFF', ink: '#142247', soft: '#4A5677', rule: '#DCE3F0', brand: '#2F5FC4', wash: '#EAF0FC' };

/* ---------- timeline (story progress 0..1) ---------- */
const T = {
  open: [0.05, 0.14],
  nav: [0.14, 0.18],
  user: [0.185, 0.255],
  pass: [0.265, 0.355],
  click: [0.365, 0.405],
  after: [0.41, 0.455],
  front: [0.47, 0.535],
  rename: [0.545, 0.6],
  drag: [0.605, 0.655],
  verdict: [0.66, 0.72],
  split: [0.75, 0.84],
  sweep: [0.85, 0.985],
};

/* ---------- math ---------- */
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const seg = (p, [a, b]) => clamp((p - a) / (b - a));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
const q2 = (v, n = 20) => Math.round(v * n) / n;

/* ---------- palette from the page's CSS tokens ---------- */
function palette() {
  const cs = getComputedStyle(document.documentElement);
  const g = (n) => cs.getPropertyValue('--' + n).trim();
  return {
    ink: g('ink'), soft: g('ink-soft'), brand: g('brand'), brandStrong: g('brand-strong'), wash: g('brand-wash'),
    paper: g('paper'), surface: g('surface'), rule: g('rule'), record: g('record'), ok: g('ok'),
    mask: g('mask'), maskWash: g('mask-wash'), onBrand: g('on-brand'),
    dark: cs.colorScheme === 'dark' || g('paper').toUpperCase() === '#0D1530',
  };
}

/* ---------- images, loaded per beat ---------- */
const imgCache = new Map();
function loadImg(src) {
  if (!imgCache.has(src)) {
    const rec = { img: null, p: null };
    rec.p = new Promise((res) => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => { rec.img = im; res(im); };
      im.onerror = () => res(null);
      im.src = src;
    });
    imgCache.set(src, rec);
  }
  return imgCache.get(src);
}

/* ---------- canvas helpers ---------- */
function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function pill(ctx, x, y, text, bg, fg, { font = `600 13px ${FONT}`, h = 22, pad = 9, stroke = null, dot = null } = {}) {
  ctx.font = font;
  const tw = ctx.measureText(text).width;
  const w = tw + pad * 2 + (dot ? 13 : 0);
  ctx.fillStyle = bg; rr(ctx, x, y, w, h, h / 2); ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  let tx = x + pad;
  if (dot) { ctx.fillStyle = dot; ctx.beginPath(); ctx.arc(tx + 4, y + h / 2, 4, 0, Math.PI * 2); ctx.fill(); tx += 13; }
  ctx.fillStyle = fg; ctx.textBaseline = 'middle'; ctx.fillText(text, tx, y + h / 2 + 0.5);
  ctx.textBaseline = 'alphabetic';
  return w;
}
function wrap(ctx, text, maxW) {
  const tokens = text.split(/(?<=[\s/.])/);
  const lines = [];
  let line = '';
  for (const tok of tokens) {
    const t = line + tok;
    if (line && ctx.measureText(t.trimEnd()).width > maxW) { lines.push(line.trimEnd()); line = tok.trimStart(); } else line = t;
  }
  if (line) lines.push(line.trimEnd());
  return lines;
}
function clip(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}
let hatchCache = null;
function hatch(ctx, P) {
  const key = P.mask + P.maskWash;
  if (!hatchCache || hatchCache.key !== key) {
    const c = document.createElement('canvas'); c.width = c.height = 16;
    const x = c.getContext('2d');
    x.fillStyle = P.maskWash; x.fillRect(0, 0, 16, 16);
    x.strokeStyle = P.mask; x.globalAlpha = 0.45; x.lineWidth = 2;
    x.beginPath(); x.moveTo(-4, 20); x.lineTo(20, -4); x.moveTo(-4, 4); x.lineTo(4, -4); x.moveTo(12, 20); x.lineTo(20, 12); x.stroke();
    hatchCache = { key, c };
  }
  return ctx.createPattern(hatchCache.c, 'repeat');
}

/* ---------- a pane: face (canvas texture), a thickness plate and a soft shadow ---------- */
let shadowTex = null;
function getShadowTex() {
  if (shadowTex) return shadowTex;
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d');
  x.filter = 'blur(22px)'; x.fillStyle = '#000';
  rr(x, 48, 48, 160, 160, 12); x.fill();
  shadowTex = new THREE.CanvasTexture(c);
  return shadowTex;
}

class Pane {
  constructor(scene, name, wPx, hPx, maxAniso, order) {
    this.name = name; this.wPx = wPx; this.hPx = hPx;
    this.w = wPx * S; this.h = hPx * S;
    this.canvas = document.createElement('canvas');
    this.canvas.width = wPx * DPR; this.canvas.height = hPx * DPR;
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = maxAniso;
    this.tex.minFilter = THREE.LinearMipmapLinearFilter;
    this.key = null;
    this.group = new THREE.Group();
    const geo = new THREE.PlaneGeometry(this.w, this.h);
    this.face = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false }));
    this.plate = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false }));
    this.plate.position.set(0.012, -0.018, -0.03);
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(this.w * 1.6, this.h * 1.6), new THREE.MeshBasicMaterial({ map: getShadowTex(), transparent: true, depthWrite: false, opacity: 0.2 }));
    this.shadow.position.set(0.1, -0.16, -0.08);
    this.group.add(this.shadow, this.plate, this.face);
    this.setOrder(order);
    this.face.userData.pane = this;
    this.opacity = 1; this.shadowK = 1; this.plateK = 1; this.reveal = 1;
    scene.add(this.group);
  }
  setOrder(o) { this.shadow.renderOrder = o * 10; this.plate.renderOrder = o * 10 + 1; this.face.renderOrder = o * 10 + 2; }
  draw(key, fn) {
    if (key === this.key) return false;
    this.key = key;
    const c = this.ctx;
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    c.clearRect(0, 0, this.wPx, this.hPx);
    fn(c, this.wPx, this.hPx);
    this.tex.needsUpdate = true;
    return true;
  }
  setPlate(color) { this.plate.material.color.set(color); }
  // show only the top fraction of the pane (the step list grows as steps print)
  setReveal(f) {
    if (f === this.reveal) return;
    this.reveal = f;
    this.plate.scale.y = f; this.plate.position.y = -0.018 + this.h * (1 - f) / 2;
    this.shadow.scale.y = f; this.shadow.position.y = -0.16 + this.h * (1 - f) / 2;
  }
  apply(pos, quat, scale, op, shadowOp) {
    this.group.position.copy(pos);
    this.group.quaternion.copy(quat);
    this.group.scale.setScalar(scale);
    this.group.visible = op > 0.004;
    this.face.material.opacity = op;
    this.plate.material.opacity = op * this.plateK;
    this.shadow.material.opacity = (this.shadowBase ?? 0.2) * shadowOp * op * this.shadowK;
  }
  corners(local = false) {
    const w = this.w / 2, h = this.h / 2, b = h - this.h * this.reveal;
    const pts = [new THREE.Vector3(-w, h, 0), new THREE.Vector3(w, h, 0), new THREE.Vector3(w, b, 0), new THREE.Vector3(-w, b, 0)];
    if (!local) { this.group.updateMatrixWorld(); pts.forEach((p) => p.applyMatrix4(this.group.matrixWorld)); }
    return pts;
  }
  point(px, py) { // design px on this pane -> world
    this.group.updateMatrixWorld();
    return new THREE.Vector3((px - this.wPx / 2) * S, (this.hPx / 2 - py) * S, 0.001).applyMatrix4(this.group.matrixWorld);
  }
  dispose() {
    this.face.geometry.dispose(); this.shadow.geometry.dispose();
    this.face.material.dispose(); this.plate.material.dispose(); this.shadow.material.dispose();
    this.tex.dispose();
  }
}

/* ---------- the content ---------- */
const PAGE = { w: 660, h: 504, crop: [270, 0, 660, 470], bar: 34 };
const FIELDS = {
  nav: { r: [64, 7, 532, 20], call: 'Navigate · Page Navigation', at: 'below' },
  user: { r: [150, 260, 360, 38], call: 'Type · Username', at: 'above' },
  pass: { r: [150, 338, 360, 38], call: 'Type · Field 3 (no label found)', at: 'above' },
  click: { r: [150, 396, 360, 40], call: 'Click · Sign in', at: 'below' },
};
const USER_FRAMES = ['walk-02-type-01', 'walk-02-type-02', 'walk-02-type-03', 'walk-02-type-04', 'walk-02-type-05', 'walk-02-type-06', 'walk-03-typed'];
const PASS_FRAMES = ['walk-03-type-02', 'walk-03-type-04', 'walk-03-type-06', 'walk-03-type-08', 'walk-03-type-10', 'walk-03-type-12', 'walk-04-password'];

// Steps as in docs/samples/sign-in-smoke-test.md; the password step arrives unnamed and is renamed in Review.
const STEPS = [
  { id: 1, tag: 'Navigate', title: 'Navigate to https://staging.example.com/sign-in', sub: 'staging.example.com' },
  { id: 2, tag: 'Type', title: 'Type "qa_lead" in Username', sub: 'Username' },
  { id: 3, tag: 'Type', title: 'Type "••••••••" in ', field: true, redacted: true },
  { id: 4, tag: 'Click', title: 'Click "Sign in"', sub: 'Sign in' },
  { id: 5, tag: 'Navigate', title: 'Navigate to https://staging.example.com/dashboard', sub: 'staging.example.com' },
  { id: 6, tag: 'Screenshot', title: 'Manual screenshot', sub: 'Saved right after step 5', thumb: true },
];
const STEP_W = 460, STEP_H = 712;
const CARD_X = 16, CARD_W = STEP_W - 32, HEAD_H = 96;

const EXPORTS = [
  { key: 'word', name: 'Word', ext: '.docx', file: 'sign-in-smoke-test.docx', download: true },
  { key: 'pdf', name: 'PDF', ext: '.pdf', file: 'sign-in-smoke-test.pdf' },
  { key: 'csv', name: 'CSV', ext: '.csv', file: 'sign-in-smoke-test.csv' },
  { key: 'json', name: 'JSON', ext: '.json', file: 'sign-in-smoke-test.json' },
  { key: 'md', name: 'Markdown', ext: '.md', file: 'sign-in-smoke-test.md' },
];
const EXP_W = 340, EXP_H = 460;

/* ---------- drawing ---------- */
function drawPage(ctx, P, st) {
  const { w, h, bar } = PAGE;
  ctx.save();
  rr(ctx, 0.75, 0.75, w - 1.5, h - 1.5, 10); ctx.fillStyle = P.surface; ctx.fill(); ctx.clip();
  // browser bar
  [16, 30, 44].forEach((x) => { ctx.fillStyle = P.rule; ctx.beginPath(); ctx.arc(x, 17, 4.5, 0, Math.PI * 2); ctx.fill(); });
  rr(ctx, 64, 6, 532, 22, 11); ctx.fillStyle = P.paper; ctx.fill();
  ctx.font = `400 13px ${MONO}`; ctx.fillStyle = P.soft; ctx.textBaseline = 'middle';
  ctx.fillText(st.url, 78, 17.5); ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = P.rule; ctx.fillRect(0, bar - 1, w, 1);
  // the recorded screenshot, cropped to the part that matters
  ctx.fillStyle = '#F4F6FB'; ctx.fillRect(0, bar, w, h - bar);
  if (st.img) {
    const [sx, sy, sw, sh] = PAGE.crop;
    if (st.desat) ctx.filter = 'saturate(0)';
    ctx.drawImage(st.img, sx, sy, sw, sh, 0, bar, w, h - bar);
    ctx.filter = 'none';
  }
  // the screenshot's covered field
  if (st.cover > 0) {
    ctx.globalAlpha = st.cover;
    const [x, y, fw, fh] = FIELDS.pass.r;
    rr(ctx, x - 2, y - 2, fw + 4, fh + 4, 6); ctx.fillStyle = '#142247'; ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  rr(ctx, 0.75, 0.75, w - 1.5, h - 1.5, 10); ctx.strokeStyle = P.rule; ctx.lineWidth = 1.5; ctx.stroke();
}

function sheetFrame(ctx, w, h, P, color, label, tint, right = false, showLabel = true) {
  rr(ctx, 0.75, 0.75, w - 1.5, h - 1.5, 10);
  ctx.fillStyle = tint; ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash([6, 5]); ctx.stroke(); ctx.setLineDash([]);
  // corner ticks
  ctx.strokeStyle = color; ctx.lineWidth = 2;
  [[0, 0, 1, 1], [w, 0, -1, 1], [w, h, -1, -1], [0, h, 1, -1]].forEach(([x, y, sx, sy]) => {
    ctx.beginPath(); ctx.moveTo(x + sx * 3, y + sy * 20); ctx.lineTo(x + sx * 3, y + sy * 3); ctx.lineTo(x + sx * 20, y + sy * 3); ctx.stroke();
  });
  // set large: these layers are seen further back than the step pane
  if (!showLabel) return;
  const font = `600 18px ${FONT}`;
  ctx.font = font;
  const lw = ctx.measureText(label).width + 24;
  pill(ctx, right ? w - 14 - lw : 14, h - 44, label, P.surface, color, { stroke: color, font, h: 30, pad: 12 });
}

function drawCapture(ctx, P, st) {
  const { w, h } = PAGE;
  sheetFrame(ctx, w, h, P, P.brand, 'Capture layer', P.dark ? 'rgba(20,32,70,0.05)' : 'rgba(255,255,255,0.04)', false, st.labels);
  for (const k of Object.keys(FIELDS)) {
    const a = st[k];
    if (!a) continue;
    const f = FIELDS[k];
    const [x, y, fw, fh] = f.r;
    ctx.globalAlpha = a;
    rr(ctx, x - 5, y - 5, fw + 10, fh + 10, 9);
    ctx.strokeStyle = P.brand; ctx.lineWidth = 2.5; ctx.stroke();
    const font = `600 19px ${FONT}`;
    ctx.font = font;
    const tw = ctx.measureText(f.call).width + 24;
    const cx = x + fw + 5 - tw;
    const cy = f.at === 'above' ? y - 42 : y + fh + 9;
    pill(ctx, cx, cy, f.call, P.brand, P.onBrand, { h: 31, pad: 12, font });
    ctx.globalAlpha = 1;
  }
}

function drawMask(ctx, P, st) {
  const { w, h } = PAGE;
  sheetFrame(ctx, w, h, P, P.mask, 'Mask layer', P.dark ? 'rgba(58,45,18,0.05)' : 'rgba(252,241,220,0.05)', true, st.labels);
  if (st.box > 0) {
    const [x, y, fw, fh] = FIELDS.pass.r;
    ctx.globalAlpha = st.box;
    rr(ctx, x - 4, y - 4, fw + 8, fh + 8, 7);
    ctx.fillStyle = hatch(ctx, P); ctx.fill();
    ctx.strokeStyle = P.mask; ctx.lineWidth = 2; ctx.stroke();
    const font = `600 19px ${FONT}`;
    ctx.font = font;
    const t = 'Masked before saving';
    const tw = ctx.measureText(t).width + 24;
    pill(ctx, x + fw / 2 - tw / 2, y + fh / 2 - 15, t, P.maskWash, P.mask, { stroke: P.mask, font, h: 30, pad: 12 });
    ctx.globalAlpha = 1;
  }
}

function drawPopup(ctx, P, icon) {
  const w = 300, h = 420;
  rr(ctx, 0.75, 0.75, w - 1.5, h - 1.5, 14); ctx.fillStyle = P.surface; ctx.fill();
  ctx.save(); ctx.clip();
  ctx.fillStyle = P.wash; ctx.fillRect(0, 0, w, 62);
  ctx.restore();
  if (icon) ctx.drawImage(icon, 16, 16, 30, 30);
  ctx.font = `800 18px ${DISPLAY}`; ctx.fillStyle = P.ink; ctx.fillText('TestSnapper', 56, 38);
  // status row: the live Recording pill is the only green on the page
  pill(ctx, 16, 78, 'Recording', P.wash, P.ink, { dot: P.ok, h: 26 });
  ctx.font = `400 13px ${FONT}`; ctx.fillStyle = P.soft; ctx.textAlign = 'right';
  ctx.fillText('2 steps', w - 18, 96); ctx.textAlign = 'left';
  ctx.font = `800 46px ${DISPLAY}`; ctx.fillStyle = P.ink; ctx.textAlign = 'center';
  ctx.fillText('0:04', w / 2, 162);
  ctx.font = `400 13px ${FONT}`; ctx.fillStyle = P.soft; ctx.fillText('Duration', w / 2, 182);
  // controls: neutral, no red
  const btns = [['Pause', 70], ['Stop', 150], ['Screenshot', 230]];
  btns.forEach(([label, x], i) => {
    ctx.beginPath(); ctx.arc(x, 224, 22, 0, Math.PI * 2);
    ctx.fillStyle = i === 1 ? P.brand : P.wash; ctx.fill();
    ctx.fillStyle = i === 1 ? P.onBrand : P.brandStrong;
    if (i === 0) { ctx.fillRect(x - 6, 216, 4, 16); ctx.fillRect(x + 2, 216, 4, 16); }
    if (i === 1) ctx.fillRect(x - 7, 217, 14, 14);
    if (i === 2) { rr(ctx, x - 9, 217, 18, 13, 3); ctx.fill(); ctx.beginPath(); ctx.arc(x, 223.5, 4, 0, Math.PI * 2); ctx.fillStyle = P.wash; ctx.fill(); }
    ctx.font = `600 13px ${FONT}`; ctx.fillStyle = P.ink; ctx.fillText(label, x, 266);
  });
  ctx.textAlign = 'left';
  ctx.fillStyle = P.rule; ctx.fillRect(16, 290, w - 32, 1);
  ctx.font = `600 14px ${FONT}`; ctx.fillStyle = P.ink; ctx.fillText('Live steps', 16, 318);
  const items = [['Navigate to https://staging.example.com/sign-in', 'staging.example.com'], ['Type "qa_lead" in Username', 'Username']];
  items.forEach(([t, s], i) => {
    const y = 336 + i * 40;
    rr(ctx, 16, y, 26, 26, 7); ctx.fillStyle = P.wash; ctx.fill();
    ctx.font = `600 13px ${FONT}`; ctx.fillStyle = P.brandStrong; ctx.textAlign = 'center'; ctx.fillText(String(i + 1), 29, y + 18); ctx.textAlign = 'left';
    ctx.font = `400 13px ${FONT}`; ctx.fillStyle = P.ink; ctx.fillText(clip(ctx, t, w - 70), 52, y + 12);
    ctx.fillStyle = P.soft; ctx.fillText(s, 52, y + 29);
  });
  rr(ctx, 0.75, 0.75, w - 1.5, h - 1.5, 14); ctx.strokeStyle = P.rule; ctx.lineWidth = 1.5; ctx.stroke();
}

// Card layout for the step pane. Returns per-card heights and title lines.
function layoutCards(ctx, st) {
  ctx.font = `400 16px ${FONT}`;
  return STEPS.map((s) => {
    const title = s.field ? s.title + st.fieldName : s.title;
    const lines = wrap(ctx, title, CARD_W - 56 - 78);
    let hh = 12 + lines.length * 21 + 8 + 23 + 12;
    if (s.id === 5) hh += 58 * st.failOpen;
    if (s.thumb) hh = Math.max(hh, 72);
    return { s, title, lines, h: hh };
  });
}

function drawSteps(ctx, P, st, thumb) {
  const w = STEP_W, h = st.reveal;
  rr(ctx, 0.75, 0.75, w - 1.5, h - 1.5, 14); ctx.fillStyle = P.surface; ctx.fill();
  ctx.strokeStyle = P.rule; ctx.lineWidth = 1.5; ctx.stroke();
  // header
  ctx.font = `800 21px ${DISPLAY}`; ctx.fillStyle = P.ink; ctx.fillText('Sign-in smoke test', 18, 38);
  if (st.mode === 'record') {
    pill(ctx, 18, 54, 'Recording', P.wash, P.ink, { dot: P.ok, h: 24 });
    ctx.font = `400 13px ${FONT}`; ctx.fillStyle = P.soft;
    ctx.fillText(st.count + (st.count === 1 ? ' step' : ' steps'), 132, 70);
  } else {
    let x = 18;
    x += pill(ctx, x, 54, 'Review & Refine', P.wash, P.brandStrong, { h: 24 }) + 8;
    if (st.verdicts > 0) {
      x += pill(ctx, x, 54, st.passN + ' passed', P.surface, P.ink, { h: 24, stroke: P.rule, dot: P.brand }) + 6;
      if (st.failN) pill(ctx, x, 54, '1 failed', P.surface, P.ink, { h: 24, stroke: P.rule, dot: P.record });
    }
  }
  ctx.fillStyle = P.rule; ctx.fillRect(0, HEAD_H - 6, w, 1);

  const L = layoutCards(ctx, st);
  // order: drag lifts the renamed password card above Username
  const order = st.dragged ? [0, 2, 1, 3, 4, 5] : [0, 1, 2, 3, 4, 5];
  const ys = [];
  let y = HEAD_H + 6;
  order.forEach((i) => { ys[i] = y; y += L[i].h + 8; });
  // drag animation: interpolate the two moving cards between their slots
  let liftX = 0;
  if (st.drag > 0 && st.drag < 1) {
    const a = HEAD_H + 6 + L[0].h + 8; // slot of card 2
    // the dragged card travels up; Username makes way once it is half past
    ys[2] = lerp(a + L[1].h + 8, a, smooth(clamp((st.drag - 0.25) / 0.55)));
    ys[1] = lerp(a, a + L[2].h + 8, smooth(clamp((st.drag - 0.45) / 0.25)));
    liftX = 14 * smooth(clamp(st.drag / 0.25)) * (1 - smooth(clamp((st.drag - 0.8) / 0.2)));
  }
  const drawOrder = [0, 1, 3, 4, 5, 2];
  for (const i of drawOrder) {
    const c = L[i];
    const a = st.appear[i];
    if (a <= 0) continue;
    const s = c.s;
    const cy = ys[i] + (1 - a) * 10;
    const lifted = i === 2 && st.drag > 0 && st.drag < 1;
    ctx.save();
    if (lifted) ctx.translate(liftX, -liftX * 0.3);
    ctx.globalAlpha = a;
    if (lifted) { ctx.save(); ctx.shadowColor = 'rgba(20,34,71,0.28)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 8; }
    rr(ctx, CARD_X, cy, CARD_W, c.h, 10); ctx.fillStyle = P.surface; ctx.fill();
    if (lifted) ctx.restore();
    const failed = s.id === 5 && st.fail > 0;
    ctx.strokeStyle = failed ? P.record : lifted || (i === 2 && st.editing) ? P.brand : P.rule;
    ctx.lineWidth = lifted || failed ? 1.75 : 1; ctx.stroke();
    // number (current position)
    const num = st.dragged || (st.drag > 0.5) ? [1, 3, 2, 4, 5, 6][i] : s.id;
    ctx.beginPath(); ctx.arc(CARD_X + 22, cy + 24, 13, 0, Math.PI * 2); ctx.fillStyle = P.wash; ctx.fill();
    ctx.font = `600 13px ${FONT}`; ctx.fillStyle = P.brandStrong; ctx.textAlign = 'center'; ctx.fillText(String(num), CARD_X + 22, cy + 28.5); ctx.textAlign = 'left';
    if (lifted || (i === 2 && st.drag > 0)) {
      ctx.fillStyle = P.soft;
      for (let k = 0; k < 3; k++) for (let j = 0; j < 2; j++) { ctx.beginPath(); ctx.arc(CARD_X + 17 + j * 6, cy + 46 + k * 6, 1.6, 0, Math.PI * 2); ctx.fill(); }
    }
    // title
    const tx = CARD_X + 46;
    ctx.font = `400 16px ${FONT}`; ctx.fillStyle = P.ink;
    c.lines.forEach((ln, k) => ctx.fillText(ln, tx, cy + 12 + 16 + k * 21));
    if (s.field && st.editing) {
      // the field name is being edited in place
      const last = c.lines[c.lines.length - 1];
      const fw = ctx.measureText(st.fieldName).width;
      const fx = tx + ctx.measureText(last).width - fw;
      const fy = cy + 12 + (c.lines.length - 1) * 21;
      rr(ctx, fx - 4, fy - 1, fw + 8 + (st.caret ? 4 : 0), 22, 5); ctx.strokeStyle = P.brand; ctx.lineWidth = 1.5; ctx.stroke();
      if (st.selectAll) { ctx.fillStyle = P.wash; ctx.fillRect(fx - 1, fy + 2, fw + 2, 17); ctx.fillStyle = P.ink; ctx.fillText(st.fieldName, fx, fy + 15); }
      if (st.caret) { ctx.fillStyle = P.brand; ctx.fillRect(fx + fw + 2, fy + 2, 1.5, 17); }
    }
    // sub row: action tag, field name, redacted tag
    let sy = cy + 12 + c.lines.length * 21 + 6;
    let sx = tx;
    const f14 = `600 14px ${FONT}`;
    sx += pill(ctx, sx, sy, s.tag, s.tag === 'Navigate' ? P.brand : P.wash, s.tag === 'Navigate' ? P.onBrand : P.brandStrong, { h: 23, pad: 8, font: f14 }) + 8;
    const sub = s.field ? st.fieldName : s.sub;
    ctx.font = `400 14px ${FONT}`; ctx.fillStyle = P.soft; ctx.textBaseline = 'middle';
    ctx.fillText(clip(ctx, sub, CARD_W - (sx - CARD_X) - 90), sx, sy + 12.5); ctx.textBaseline = 'alphabetic';
    sx += ctx.measureText(sub).width + 8;
    if (s.redacted) pill(ctx, sx, sy, 'Redacted', P.maskWash, P.mask, { h: 23, pad: 8, font: f14 });
    // screenshot thumb, grey so the page's own colours don't compete
    if (s.thumb && thumb) {
      const tw = 76, th = 48;
      ctx.save(); ctx.filter = 'grayscale(1)';
      rr(ctx, CARD_X + CARD_W - tw - 12, cy + 12, tw, th, 5); ctx.clip();
      ctx.drawImage(thumb, 0, 0, 1200, 750, CARD_X + CARD_W - tw - 12, cy + 12, tw, th);
      ctx.restore();
      rr(ctx, CARD_X + CARD_W - tw - 12, cy + 12, tw, th, 5); ctx.strokeStyle = P.rule; ctx.lineWidth = 1; ctx.stroke();
    }
    // verdict chip: brand-blue Pass, one red Fail; the screenshot step has none
    const v = st.verdict[i];
    if (v > 0 && !s.thumb) {
      ctx.globalAlpha = a * v;
      const isFail = s.id === 5;
      const label = isFail ? 'Fail' : 'Pass';
      ctx.font = `600 13px ${FONT}`;
      const pw = ctx.measureText(label).width + 22;
      pill(ctx, CARD_X + CARD_W - pw - 12, cy + 12, label, isFail ? P.record : P.brand, P.onBrand, { h: 24, pad: 11 });
      ctx.globalAlpha = a;
    }
    // expected vs actual
    if (s.id === 5 && st.failOpen > 0) {
      ctx.globalAlpha = a * st.failOpen;
      const by = sy + 31;
      rr(ctx, tx, by, CARD_W - 46 - 12, 48, 6); ctx.fillStyle = P.paper; ctx.fill();
      ctx.fillStyle = P.record; ctx.fillRect(tx, by, 2.5, 48);
      ctx.font = `600 13px ${FONT}`; ctx.fillStyle = P.ink; ctx.fillText('Expected', tx + 12, by + 19);
      ctx.fillText('Actual', tx + 12, by + 39);
      ctx.font = `400 13px ${FONT}`; ctx.fillStyle = P.soft;
      ctx.fillText('the account menu shows', tx + 86, by + 19);
      ctx.fillText('no account menu on the page', tx + 86, by + 39);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }
  if (st.count === 0) {
    ctx.font = `400 14px ${FONT}`; ctx.fillStyle = P.soft; ctx.textAlign = 'center';
    ctx.fillText('Steps appear here as you test', w / 2, 150); ctx.textAlign = 'left';
  }
}

// Slot geometry so projection lines can land on a card (record order only).
function cardAnchor(ctx, st, idx) {
  const L = layoutCards(ctx, st);
  let y = HEAD_H + 6;
  for (let i = 0; i < idx; i++) y += L[i].h + 8;
  return [CARD_X, y + 24];
}

function drawExport(ctx, P, ex, thumb) {
  const w = EXP_W, h = EXP_H;
  const docLike = ex.key === 'word' || ex.key === 'pdf';
  const D = docLike ? LIGHT_DOC : { surface: P.surface, ink: P.ink, soft: P.soft, rule: P.rule, brand: P.brand, wash: P.wash };
  rr(ctx, 0.75, 0.75, w - 1.5, h - 1.5, 12); ctx.fillStyle = P.surface; ctx.fill();
  ctx.strokeStyle = P.rule; ctx.lineWidth = 1.5; ctx.stroke();
  // header
  ctx.font = `800 18px ${DISPLAY}`; ctx.fillStyle = P.ink; ctx.fillText(ex.name, 16, 30);
  const nw = ctx.measureText(ex.name).width;
  ctx.font = `400 13px ${MONO}`; ctx.fillStyle = P.soft; ctx.fillText(ex.ext, 16 + nw + 8, 30);
  ctx.font = `600 13px ${FONT}`; ctx.fillStyle = P.brand; ctx.textAlign = 'right'; ctx.fillText('Open sample ↗', w - 16, 30); ctx.textAlign = 'left';
  ctx.fillStyle = P.rule; ctx.fillRect(0, 44, w, 1);
  ctx.font = `400 13px ${FONT}`; ctx.fillStyle = P.soft; ctx.fillText('Sample file · the passing run', 16, h - 16);
  ctx.fillStyle = P.rule; ctx.fillRect(0, h - 38, w, 1);
  // body
  const bx = 14, by = 56, bw = w - 28, bh = h - 38 - 12 - 56;
  ctx.save();
  rr(ctx, bx, by, bw, bh, 6); ctx.fillStyle = D.surface; ctx.fill();
  if (docLike) { ctx.strokeStyle = LIGHT_DOC.rule; ctx.lineWidth = 1; ctx.stroke(); }
  ctx.clip();
  const x = bx + 12;
  let y = by + 24;
  const line = (t, font, color, dy = 19) => { ctx.font = font; ctx.fillStyle = color; ctx.fillText(clip(ctx, t, bw - 24), x, y); y += dy; };
  if (ex.key === 'word' || ex.key === 'pdf') {
    if (ex.key === 'word') line('Sign-in smoke test - Test Document', `600 15px ${FONT}`, D.ink, 24);
    else line('Sign-in smoke test', `800 18px ${DISPLAY}`, D.ink, 26);
    const meta = [['Author', 'QA team'], ['Test Case ID', 'TC-142'], ['Build', '2.4.1 (build 318)'], ['Environment', 'Staging'], ['Ticket', 'QA-2281']];
    meta.forEach(([k, v]) => {
      ctx.font = `600 13px ${FONT}`; ctx.fillStyle = D.soft; ctx.fillText(k + ':', x, y);
      ctx.font = `400 13px ${FONT}`; ctx.fillStyle = D.ink; ctx.fillText(v, x + 96, y); y += 18;
    });
    ctx.font = `600 13px ${FONT}`; ctx.fillStyle = D.soft; ctx.fillText('Result:', x, y);
    ctx.font = `400 13px ${FONT}`; ctx.fillStyle = D.ink; ctx.fillText('PASSED — 5 passed, 0 failed,', x + 96, y); y += 18;
    ctx.fillText('0 not checked', x + 96, y); y += 26;
    line(ex.key === 'word' ? 'Test Execution Steps' : 'Test Steps', `600 14px ${FONT}`, D.ink, 22);
    const steps = ['1. Navigate to https://staging.example.com/sign-in', '2. Type "qa_lead" in Username', '3. Type "••••••••" in Password', '4. Click "Sign in"', '5. Navigate to https://staging.example.com/dashboard'];
    steps.forEach((t) => {
      ctx.font = `400 13px ${FONT}`; ctx.fillStyle = D.ink; ctx.fillText(clip(ctx, t, bw - 70), x, y);
      ctx.font = `600 13px ${FONT}`; ctx.fillStyle = D.brand; ctx.textAlign = 'right'; ctx.fillText('PASS', bx + bw - 12, y); ctx.textAlign = 'left';
      y += 20;
    });
    ctx.font = `400 13px ${FONT}`; ctx.fillStyle = D.ink; ctx.fillText('6. Manual screenshot', x, y);
    if (thumb && ex.key === 'word') {
      ctx.save(); ctx.filter = 'grayscale(1)'; ctx.drawImage(thumb, 270, 0, 660, 330, bx + bw - 92, y - 12, 80, 40); ctx.restore();
    }
  } else if (ex.key === 'csv') {
    ctx.font = `400 13px ${MONO}`; ctx.fillStyle = D.soft;
    ['"Session","Sign-in smoke test"', '"Test Case ID","TC-142"', '"Result","PASSED — 5 passed, 0 fai…'].forEach((t) => { ctx.fillText(clip(ctx, t, bw - 24), x, y); y += 19; });
    y += 10;
    const cols = [[0, 'Step'], [44, 'Action'], [124, 'Field Name'], [246, 'Result']];
    const rows = [['1', 'navigate', 'Page Navigation', 'PASS'], ['2', 'type', 'Username', 'PASS'], ['3', 'type', 'Password', 'PASS'], ['4', 'click', 'Sign in', 'PASS'], ['5', 'navigate', 'Page Navigation', 'PASS']];
    ctx.fillStyle = D.wash; ctx.fillRect(bx, y - 15, bw, 22);
    ctx.font = `600 13px ${FONT}`; ctx.fillStyle = D.ink;
    cols.forEach(([cx, t]) => ctx.fillText(t, x + cx, y));
    y += 24;
    rows.forEach((r) => {
      ctx.font = `400 13px ${MONO}`; ctx.fillStyle = D.ink;
      cols.forEach(([cx], k) => ctx.fillText(clip(ctx, r[k], k === 2 ? 118 : 76), x + cx, y));
      ctx.fillStyle = D.rule; ctx.fillRect(bx, y + 8, bw, 1);
      y += 26;
    });
  } else if (ex.key === 'json') {
    const lines = ['{', '  "session": {', '    "name": "Sign-in smoke test",', '    "testCaseId": "TC-142",', '    "results": {', '      "passed": 5,', '      "failed": 0,', '      "notChecked": 0', '    }', '  },', '  "steps": [ …', '    {', '      "action": "type",', '      "fieldName": "Password",', '      "value": "••••••••",', '      "isSensitive": true,', '      "verdict": "pass"'];
    ctx.font = `400 13px ${MONO}`;
    lines.forEach((t) => { ctx.fillStyle = /"(isSensitive|value)"/.test(t) ? P.mask : D.ink; ctx.fillText(clip(ctx, t, bw - 24), x, y); y += 19; });
  } else {
    const lines = [['# Sign-in smoke test', 1], ['**Test Case ID:** TC-142', 0], ['**Result:** PASSED — 5 passed,', 0], ['0 failed, 0 not checked', 0], ['**Steps:** 6', 0], ['---', 0], ['### 2. Type "qa\\_lead" in', 1], ['Username', 1], ['- **Result:** PASS', 0], ['### 3. Type "••••••••" in', 1], ['Password', 1], ['- **Result:** PASS', 0], ['### 4. Click "Sign in"', 1], ['- **Result:** PASS', 0]];
    lines.forEach(([t, b]) => { ctx.font = `400 13px ${MONO}`; ctx.fillStyle = b ? D.brand : D.ink; ctx.fillText(clip(ctx, t, bw - 24), x, y); y += 19; });
  }
  ctx.restore();
}

/* ---------- the scene ---------- */
export async function createScene({ canvas, host, progress = 0 }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);

  await Promise.all([
    document.fonts.load(`400 15px ${FONT}`), document.fonts.load(`600 13px ${FONT}`),
    document.fonts.load(`800 18px ${DISPLAY}`), document.fonts.load(`400 13px ${MONO}`),
  ]).catch(() => {});

  const page = new Pane(scene, 'page', PAGE.w, PAGE.h, aniso, 1);
  const capture = new Pane(scene, 'capture', PAGE.w, PAGE.h, aniso, 2);
  const mask = new Pane(scene, 'mask', PAGE.w, PAGE.h, aniso, 3);
  const steps = new Pane(scene, 'steps', STEP_W, STEP_H, aniso, 5);
  const popup = new Pane(scene, 'popup', 300, 420, aniso, 6);
  const exports = EXPORTS.map((ex, i) => Object.assign(new Pane(scene, ex.key, EXP_W, EXP_H, aniso, 7 + i), { ex }));
  capture.plateK = 0; mask.plateK = 0; capture.shadowK = 0.25; mask.shadowK = 0.25;
  const panes = [page, capture, mask, steps, popup, ...exports];

  // dashed brand-blue guides and the projection lines
  const lines = [];
  function dashed(n, colorKey, dash = 0.06, gap = 0.05) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const mat = new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: dash, gapSize: gap, transparent: true, depthWrite: false });
    const l = new THREE.Line(geo, mat);
    l.renderOrder = 45; l.userData.colorKey = colorKey; l.frustumCulled = false; // behind the step pane
    scene.add(l); lines.push(l);
    return l;
  }
  function setLine(l, pts, op) {
    l.visible = op > 0.01 && pts.length > 1;
    if (!l.visible) return;
    const a = l.geometry.attributes.position;
    for (let i = 0; i < a.count; i++) { const p = pts[Math.min(i, pts.length - 1)]; a.setXYZ(i, p.x, p.y, p.z); }
    a.needsUpdate = true;
    l.computeLineDistances();
    l.material.opacity = op;
  }
  const guides = [0, 1, 2, 3].map(() => dashed(3, 'brand', 0.05, 0.06));
  const guidesToSteps = [0, 1].map(() => dashed(2, 'brand', 0.05, 0.06));
  const projections = { nav: dashed(2, 'brand', 0.08, 0.04), user: dashed(2, 'brand', 0.08, 0.04), passA: dashed(2, 'brand', 0.08, 0.04), passB: dashed(2, 'mask', 0.08, 0.04), click: dashed(2, 'brand', 0.08, 0.04) };

  let P = palette();
  function applyColors() {
    P = palette();
    page.setPlate(P.rule); steps.setPlate(P.rule); popup.setPlate(P.rule); exports.forEach((e) => e.setPlate(P.rule));
    capture.setPlate(P.brand); mask.setPlate(P.mask);
    lines.forEach((l) => l.material.color.set(l.userData.colorKey === 'mask' ? P.mask : P.brand));
    const k = P.dark ? 0.55 : 0.2;
    panes.forEach((p) => { p.shadowBase = k; });
    panes.forEach((p) => { p.key = null; });
  }
  applyColors();

  /* ----- state ----- */
  let target = progress, q = progress;
  let intro = progress > 0.05 ? 1 : 0;
  const t0 = performance.now();
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  let w = 1, h = 1, raf = 0, visible = true, disposed = false, lastT = performance.now();
  let hovered = null;

  const icon = loadImg('../../icon.png');
  function frame(name) { return loadImg(IMG + name + '.png'); }
  function prefetch() {
    if (q > 0.02 || target > 0.02) [...USER_FRAMES, ...PASS_FRAMES].forEach(frame);
    if (q > 0.3 || target > 0.3) frame('walk-05b-screenshot');
  }
  frame('walk-02-page');
  icon.p.then(kick); frame('walk-02-page').p.then(kick);

  /* ----- per-frame state from progress ----- */
  function recordState(q) {
    const a = (k, lead = 0) => smooth(seg(q, [T[k][0] + lead, T[k][0] + lead + 0.012]));
    const userT = seg(q, T.user), passT = seg(q, T.pass);
    let img = 'walk-02-page', url = 'staging.example.com/sign-in', desat = false;
    if (q >= T.user[0]) img = USER_FRAMES[Math.min(6, Math.floor(seg(userT, [0.05, 0.6]) * 7))];
    if (q >= T.pass[0]) img = PASS_FRAMES[Math.min(6, Math.floor(seg(passT, [0.05, 0.5]) * 7))];
    const arrive = (k, at = 0.82) => smooth(seg(q, [T[k][0] + (T[k][1] - T[k][0]) * at, T[k][1]]));
    const appear = [arrive('nav', 0.7), arrive('user'), arrive('pass'), arrive('click', 0.7), smooth(seg(q, [T.after[0], T.after[0] + 0.015])), smooth(seg(q, [T.after[0] + 0.022, T.after[1] - 0.01]))];
    return {
      img, url, desat,
      outline: { nav: a('nav'), user: a('user'), pass: a('pass'), click: a('click') },
      maskBox: smooth(seg(passT, [0.55, 0.7])),
      cover: smooth(seg(passT, [0.7, 0.8])),
      proj: { nav: seg(q, [T.nav[0] + 0.01, T.nav[1] - 0.004]), user: seg(userT, [0.5, 0.85]), passA: seg(passT, [0.45, 0.6]), passB: seg(passT, [0.62, 0.85]), click: seg(q, [T.click[0] + 0.008, T.click[1] - 0.004]) },
      appear,
    };
  }

  function stepState(q, R) {
    const mode = q < T.front[0] + 0.02 ? 'record' : 'review';
    const rn = seg(q, T.rename);
    let fieldName = 'Field 3', editing = false, selectAll = false, caret = false;
    if (rn > 0 && rn < 1) {
      editing = true;
      if (rn < 0.25) selectAll = true;
      else { const n = Math.round(seg(rn, [0.25, 0.9]) * 8); fieldName = 'Password'.slice(0, n) || ''; caret = true; }
      if (fieldName === '') fieldName = ' ';
    } else if (rn >= 1) fieldName = 'Password';
    const drag = seg(q, T.drag);
    const vt = seg(q, T.verdict);
    const verdict = [0, 1, 2, 3, 4, 5].map((i) => smooth(seg(vt, [i * 0.1, i * 0.1 + 0.15])));
    const fail = verdict[4];
    const failOpen = smooth(seg(vt, [0.55, 0.85]));
    const count = R.appear.filter((v) => v > 0.5).length;
    // record: the pane is only as tall as the steps printed so far
    let reveal = STEP_H;
    if (mode === 'record') {
      const L = layoutCards(steps.ctx, { fieldName: 'Field 3', failOpen: 0 });
      reveal = HEAD_H + 6 + 54;
      R.appear.forEach((a, i) => { reveal += (L[i].h + 8) * smooth(a); });
      reveal = Math.round(Math.min(STEP_H, Math.max(HEAD_H + 70, reveal - (count ? 54 : 0) + 10)));
    }
    return {
      reveal,
      mode, count, fieldName, editing, selectAll, caret,
      drag: drag > 0 && drag < 1 ? q2(drag, 24) : drag, dragged: drag >= 1,
      verdict: verdict.map((v) => q2(v, 8)), verdicts: vt > 0.02 ? 1 : 0, passN: verdict.slice(0, 4).filter((v) => v > 0.5).length, failN: fail > 0.5 ? 1 : 0, fail,
      failOpen: q2(failOpen, 12),
      appear: R.appear.map((v) => q2(v, 8)),
    };
  }

  /* ----- poses ----- */
  const tmpQ = new THREE.Quaternion();
  const eul = new THREE.Euler();
  function quatYX(yaw, pitch) { eul.set(pitch, yaw, 0, 'YXZ'); return new THREE.Quaternion().setFromEuler(eul); }

  function layout() {
    const R = recordState(q);
    const openT = ease(seg(q, T.open));
    const introSpread = lerp(0.02, 0.16, ease(intro));
    const spread = lerp(introSpread, 1, openT);
    const frontT = ease(seg(q, T.front));
    const splitT = ease(seg(q, T.split));

    // the stack's frame: a three-quarter product view that turns a little more as it opens
    const yaw = lerp(0.34, 0.42, openT) + pointer.x * 0.035;
    const pitch = lerp(-0.1, -0.14, openT) + pointer.y * 0.025;
    const stackQ = quatYX(yaw, pitch);
    const U = new THREE.Vector3(0.26, 0.15, 0.5).multiplyScalar(spread);
    const toWorld = (v) => v.clone().applyQuaternion(stackQ);

    // focus: at most three panes sharp; others dim and step back
    const passFocus = smooth(seg(q, [T.pass[0] - 0.01, T.pass[0] + 0.01])) * (1 - smooth(seg(q, [T.pass[1], T.pass[1] + 0.02])));
    const recordFocus = { page: 1, capture: 1 - passFocus, mask: passFocus };
    const back = frontT; // review and export push the stack back
    const dimOp = 0.3;
    const stackPane = (pane, layer, f, extra = new THREE.Vector3()) => {
      const ff = lerp(lerp(0.32, 1, f), 0.18, back);
      const local = U.clone().multiplyScalar(layer).add(extra);
      local.z -= (1 - f) * 0.3 * openT;
      const op = lerp(dimOp, 1, ff);
      // in Review the stack steps back behind the step pane, clear of the captions
      const pos = toWorld(local).add(new THREE.Vector3(2.6, 0.4, -3.2).multiplyScalar(back));
      return { pos, quat: stackQ.clone(), op };
    };
    const capVis = lerp(0.55, 1, openT);
    const pg = stackPane(page, 0, recordFocus.page);
    const cp = stackPane(capture, 1, recordFocus.capture);
    const mk = stackPane(mask, 2, recordFocus.mask);
    page.apply(pg.pos, pg.quat, 1, pg.op * (1 - splitT), 1);
    capture.apply(cp.pos, cp.quat, 1, cp.op * capVis * (1 - splitT), 1);
    mask.apply(mk.pos, mk.quat, 1, mk.op * capVis * (1 - splitT), 1);

    // the step pane: rides the stack while recording, then turns to face the camera
    // on narrower screens the step pane overlaps more of the stack, so its text stays large
    const narrow = clamp((1440 - w) / 420);
    const stepsLocal = U.clone().multiplyScalar(3).add(new THREE.Vector3(lerp(-0.35, -2.3, narrow), lerp(-0.3, 0.3, narrow), 3.4).multiplyScalar(spread));
    const stepsStackPos = toWorld(stepsLocal);
    const frontPos = stepsStackPos.clone().add(new THREE.Vector3(-0.6, -0.3, 0.6));
    const sPos = stepsStackPos.clone().lerp(frontPos, frontT);
    const sQ = stackQ.clone().slerp(new THREE.Quaternion(), lerp(0.4 * openT, 1, frontT));
    const stepsShow = smooth(seg(q, [T.open[0], T.open[0] + 0.05]));
    steps.apply(sPos, sQ, 1, stepsShow * (1 - splitT), 1);

    // the popup: the hero's product shot, gone once the panes pull apart
    const popLocal = new THREE.Vector3(1.3, 0.2, 0).add(U.clone().multiplyScalar(3.2)).add(new THREE.Vector3(0, 0, 0.12));
    const popOp = 1 - smooth(seg(q, [T.open[0], T.open[0] + 0.04]));
    popup.apply(toWorld(popLocal), stackQ, 1, popOp, 1.3);

    // export panes: split out of the step pane and fan along the same axis
    const fanQ = quatYX(0.3 + pointer.x * 0.03, -0.06 + pointer.y * 0.02);
    const V = new THREE.Vector3(1.0, 0.12, 0.5);
    const f = lerp(1, 3, ease(seg(q, T.sweep)));
    const fanOrigin = frontPos.clone().add(new THREE.Vector3(0.2, 0.1, -0.4));
    exports.forEach((e, i) => {
      // the pane in focus sits in front; its neighbours recede along the axis on either side
      const d = i - f;
      const focusK = 1 - smooth(clamp(Math.abs(d) - 0.9, 0, 1));
      const local = new THREE.Vector3(V.x * d, V.y * d, -V.z * Math.abs(d) * 1.4);
      local.z -= (1 - focusK) * 0.5;
      const fanPos = fanOrigin.clone().add(local.applyQuaternion(fanQ));
      const pos = sPos.clone().lerp(fanPos, splitT);
      const qt = sQ.clone().slerp(fanQ, splitT);
      const sc = lerp(1.25, 1, splitT);
      const hov = hovered === e ? 0.06 : 0;
      // panes beyond the neighbours fade out; on narrower screens the left neighbour too, clear of the captions
      const far = 1 - smooth(clamp((Math.abs(d) - (d < 0 && w < 1200 ? 0.35 : 1.3)) / 0.45));
      const op = splitT <= 0 ? 0 : lerp(0.22, 1, Math.max(focusK, hovered === e ? 1 : 0)) * smooth(clamp(splitT * 3)) * far;
      if (hov) pos.add(new THREE.Vector3(0, 0, hov));
      e.apply(pos, qt, sc, op, 1);
      e.focusK = focusK; e.d = d;
    });
    // draw back to front by depth, so a receding pane never washes over the one in focus
    [...exports].sort((a, b) => a.group.position.z - b.group.position.z).forEach((e, k) => e.setOrder(7 + k));

    // textures
    const pageImg = frame(R.img).img || frame('walk-02-page').img;
    page.draw(['p', R.img, !!pageImg, R.url, q2(R.cover, 10), P.paper].join('|'), (c) => drawPage(c, P, { img: pageImg, url: R.url, cover: q2(R.cover, 10), desat: R.desat }));
    const oc = { labels: openT > 0.4 }; for (const k in R.outline) oc[k] = q2(R.outline[k], 10);
    capture.draw('c' + JSON.stringify(oc) + P.paper, (c) => drawCapture(c, P, oc));
    mask.draw('m' + q2(R.maskBox, 10) + (openT > 0.4) + P.paper, (c) => drawMask(c, P, { box: q2(R.maskBox, 10), labels: openT > 0.4 }));
    const st = stepState(q, R);
    steps.setReveal(st.reveal / STEP_H);
    const thumb = q > 0.4 ? frame('walk-05b-screenshot').img : null;
    steps.draw('s' + JSON.stringify(st) + !!thumb + P.paper, (c) => drawSteps(c, P, st, thumb));
    popup.draw('pop' + !!icon.img + P.paper, (c) => drawPopup(c, P, icon.img));
    if (splitT > 0) exports.forEach((e) => e.draw('e' + !!thumb + P.paper, (c) => drawExport(c, P, e.ex, thumb)));

    // guides: page -> capture -> mask corners, then mask -> step pane
    const gOp = 0.55 * openT * (1 - back);
    const cs = [page.corners(), capture.corners(), mask.corners()];
    guides.forEach((l, i) => setLine(l, [cs[0][i], cs[1][i], cs[2][i]], gOp));
    const sc = steps.corners();
    setLine(guidesToSteps[0], [cs[2][1], sc[0]], gOp * 0.7);
    setLine(guidesToSteps[1], [cs[2][2], sc[3]], gOp * 0.7);

    // projections: from the field on the page, through the layers, to its step
    const ctx = steps.ctx;
    const proj = (line, from, idx, t, op = 1) => {
      if (t <= 0 || t >= 1.2) { setLine(line, [], 0); return; }
      const [ax, ay] = cardAnchor(ctx, st, idx);
      const a = page.point(...from), b = steps.point(ax, ay);
      setLine(line, [a, a.clone().lerp(b, Math.min(1, t))], op * (1 - back));
    };
    const fc = (k) => { const [x, y, fw, fh] = FIELDS[k].r; return [x + fw, y + fh / 2]; };
    const fade = (k) => 1 - smooth(seg(q, [T[k][1], T[k][1] + 0.03]));
    proj(projections.nav, fc('nav'), 0, R.proj.nav, fade('nav'));
    proj(projections.user, fc('user'), 1, R.proj.user, fade('user'));
    proj(projections.click, fc('click'), 3, R.proj.click, fade('click'));
    // the password projection turns amber at the mask layer and carries on as dots
    if (R.proj.passA > 0 && q < T.pass[1] + 0.03) {
      const a = page.point(...fc('pass'));
      const [ax, ay] = cardAnchor(ctx, st, 2);
      const b = steps.point(ax, ay);
      const m = mask.point(...fc('pass'));
      // closest point on a->b to the mask plane crossing
      const mid = a.clone().lerp(b, 0.55).lerp(m, 0.5);
      setLine(projections.passA, [a, a.clone().lerp(mid, R.proj.passA)], fade('pass'));
      setLine(projections.passB, R.proj.passB > 0 ? [mid, mid.clone().lerp(b, R.proj.passB)] : [], fade('pass'));
    } else { setLine(projections.passA, [], 0); setLine(projections.passB, [], 0); }

    // camera: fit the panes that matter in this beat into the right part of the viewport
    const sets = [
      { k: (1 - openT), panes: [page, popup] },
      ...recordShots(st).map((r) => ({ k: openT * (1 - frontT) * r.k, pts: r.pts })),
      { k: frontT * (1 - splitT), panes: [steps] },
      { k: splitT, panes: exports.filter((e) => Math.abs(e.d) < (w < 1200 ? 0.6 : 1.25)) },
    ];
    const cam = new THREE.Vector3();
    let kSum = 0;
    sets.forEach((s) => { if (s.k > 0.0001) { cam.add(fit(s.pts || s.panes.flatMap((p) => p.corners())).multiplyScalar(s.k)); kSum += s.k; } });
    cam.divideScalar(kSum || 1);
    camera.position.copy(cam);
    camera.quaternion.identity();
  }

  // Smallest camera distance (looking down -z) that keeps every corner inside the right-hand region.
  const REGION = { x0: -0.16, x1: 0.95, y0: -0.88, y1: 0.9 };
  // Record: the camera follows each action, framing the field on the page and the card it becomes.
  const ACT_RECT = { nav: [30, 0, 630, 504], user: [110, 200, 560, 504], pass: [110, 200, 560, 504], click: [110, 200, 560, 504] };
  const actRect = (a) => { const r = [...ACT_RECT[a]]; r[3] = lerp(r[3], 440, clamp((1440 - w) / 420)); return r; };
  function cardBottom(st, idx) {
    const L = layoutCards(steps.ctx, st);
    let y = HEAD_H + 6;
    for (let i = 0; i <= idx; i++) y += L[i].h + 8;
    return Math.min(STEP_H, y + 6);
  }
  function recordShots(st) {
    const acts = ['nav', 'user', 'pass', 'click'];
    const on = (k) => smooth(seg(q, [T[k][0] - 0.02, T[k][0] + 0.006]));
    const ends = [...acts.slice(1).map(on), smooth(seg(q, [T.after[0], T.after[0] + 0.025]))];
    const shots = [{ k: 1 - on('nav'), pts: [...rectPts(page, 60, 0, 600, 480), ...rectPts(steps, 0, 0, STEP_W, 200)] }];
    acts.forEach((a, i) => {
      const k = on(a) * (1 - ends[i]);
      if (k > 0.0001) shots.push({ k, pts: [...rectPts(page, ...actRect(a)), ...rectPts(steps, 0, 0, STEP_W, cardBottom(st, i))] });
    });
    shots.push({ k: ends[3], pts: [...rectPts(page, 60, 0, 600, 480), ...rectPts(steps, 0, 0, STEP_W, STEP_H)] });
    return shots.filter((x) => x.k > 0.0001);
  }
  function rectPts(p, x0, y0, x1, y1) { return [p.point(x0, y0), p.point(x1, y0), p.point(x1, y1), p.point(x0, y1)]; }
  function fit(pts) {
    if (!pts.length) return camera.position.clone();
    const ty = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const tx = ty * camera.aspect;
    const region = w < 1180 ? { ...REGION, x0: -0.06 } : REGION;
    let zMax = -Infinity; pts.forEach((p) => { zMax = Math.max(zMax, p.z); });
    let lo = zMax + 0.5, hi = zMax + 60;
    const feasible = (cz) => {
      let xl = -Infinity, xh = Infinity, yl = -Infinity, yh = Infinity;
      for (const p of pts) {
        const d = cz - p.z;
        xl = Math.max(xl, p.x - region.x1 * tx * d); xh = Math.min(xh, p.x - region.x0 * tx * d);
        yl = Math.max(yl, p.y - region.y1 * ty * d); yh = Math.min(yh, p.y - region.y0 * ty * d);
      }
      return xl <= xh && yl <= yh ? [(xl + xh) / 2, (yl + yh) / 2] : null;
    };
    for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (feasible(mid)) hi = mid; else lo = mid; }
    const c = feasible(hi) || [0, 0];
    return new THREE.Vector3(c[0], c[1], hi);
  }

  /* ----- loop ----- */
  function animating() {
    return Math.abs(target - q) > 1e-4 || intro < 1 || Math.abs(pointer.tx - pointer.x) > 1e-3 || Math.abs(pointer.ty - pointer.y) > 1e-3;
  }
  function tick(now) {
    raf = 0;
    if (disposed || !visible) return;
    const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
    const k = 1 - Math.exp(-dt * 7);
    q += (target - q) * k; if (Math.abs(target - q) < 1e-4) q = target;
    intro = clamp((now - t0) / 5000);
    const kp = 1 - Math.exp(-dt * 4);
    pointer.x += (pointer.tx - pointer.x) * kp; pointer.y += (pointer.ty - pointer.y) * kp;
    prefetch();
    layout();
    renderer.render(scene, camera);
    if (animating()) kick();
  }
  function kick() { if (!raf && visible && !disposed) { lastT = Math.max(lastT, performance.now() - 16); raf = requestAnimationFrame(tick); } }

  function resize() {
    const r = host.getBoundingClientRect();
    w = Math.max(1, r.width); h = Math.max(1, r.height);
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    kick();
  }
  const ro = new ResizeObserver(resize); ro.observe(host);
  const io = new IntersectionObserver(([en]) => { visible = en.isIntersecting; if (visible) { lastT = performance.now(); kick(); } });
  io.observe(host);
  const onVis = () => { if (!document.hidden) kick(); };
  document.addEventListener('visibilitychange', onVis);

  // pointer: gentle parallax, and the export panes open their sample files
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function pick(e) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const faces = exports.filter((x) => x.group.visible && x.face.material.opacity > 0.3).map((x) => x.face);
    const hit = ray.intersectObjects(faces, false)[0];
    return hit ? hit.object.userData.pane : null;
  }
  function onMove(e) {
    const r = host.getBoundingClientRect();
    pointer.tx = clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1, 1);
    pointer.ty = clamp(((e.clientY - r.top) / r.height) * 2 - 1, -1, 1);
    const hp = q > T.split[1] - 0.02 ? pick(e) : null;
    if (hp !== hovered) { hovered = hp; canvas.style.cursor = hp ? 'pointer' : ''; }
    kick();
  }
  function onClick(e) {
    const hp = q > T.split[1] - 0.02 ? pick(e) : null;
    if (!hp) return;
    const a = document.createElement('a');
    a.href = SAMPLES + hp.ex.file;
    if (hp.ex.download) a.download = '';
    a.click();
  }
  host.addEventListener('pointermove', onMove);
  canvas.addEventListener('click', onClick);

  resize();
  layout();
  renderer.render(scene, camera);
  kick();

  return {
    setProgress(p) { target = clamp(p); kick(); },
    setTheme() { applyColors(); kick(); },
    // for the verification script: jump without easing
    // for the verification script: on-screen px per design px of each visible pane (text scale)
    metrics() {
      const out = {};
      panes.forEach((p) => {
        if (!p.group.visible || p.face.material.opacity < 0.6) return;
        const c = p.corners().map((v) => v.clone().project(camera));
        const len = (a, b) => Math.hypot((a.x - b.x) * w / 2, (a.y - b.y) * h / 2);
        out[p.name] = +(Math.min(len(c[0], c[3]), len(c[1], c[2])) / (p.hPx * p.reveal)).toFixed(2);
      });
      return out;
    },
    settle() { q = target; intro = 1; pointer.x = pointer.tx; pointer.y = pointer.ty; layout(); renderer.render(scene, camera); },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect(); io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      host.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('click', onClick);
      panes.forEach((p) => p.dispose());
      lines.forEach((l) => { l.geometry.dispose(); l.material.dispose(); });
      shadowTex?.dispose(); shadowTex = null;
      renderer.dispose();
    },
  };
}
