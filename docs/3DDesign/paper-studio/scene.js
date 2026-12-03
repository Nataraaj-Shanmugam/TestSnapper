// Paper studio: one continuous scene where clicks become a test document.
// Renders on demand only: while the intro plays, the scroll target moves, the pointer eases or a
// hover animates. Pauses off screen. Everything is disposed on teardown.
import * as THREE from 'three';
import { T } from './timeline.js';

const IMG = '../../img/';
const SAMPLES = '../../samples/';
const FONT = '"Inter", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';
const C = {
  ink: '#22252b', ink2: '#565a63', ink3: '#7a7e87', line: '#e4dfd3', card: '#ffffff', paper: '#fffdf8',
  blue: '#2b54c9', blueSoft: '#e9edf8', fail: '#c0392b', failSoft: '#faefed', rec: '#1e9e57', box: '#15171b',
};

/* ---------- small math ---------- */
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const seg = (p, [a, b]) => clamp((p - a) / (b - a));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/* ---------- image cache ---------- */
const images = new Map();
function loadImage(name) {
  if (!images.has(name)) {
    images.set(name, new Promise((res, rej) => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('image ' + name));
      im.src = IMG + name + '.png';
    }));
  }
  return images.get(name);
}
const ready = new Map(); // name -> HTMLImageElement once decoded
function want(name, onReady) {
  if (ready.has(name)) return ready.get(name);
  loadImage(name).then((im) => { ready.set(name, im); onReady?.(); }).catch(() => {});
  return null;
}

/* ---------- canvas helpers ---------- */
function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function wrap(ctx, text, maxW) {
  // Break at spaces, and after "/" or "." inside long addresses.
  const tokens = text.split(/(?<=[\s/.])/);
  const lines = [];
  let line = '';
  for (const tok of tokens) {
    const tryLine = line + tok;
    if (line && ctx.measureText(tryLine.trimEnd()).width > maxW) { lines.push(line.trimEnd()); line = tok.trimStart(); }
    else line = tryLine;
  }
  if (line) lines.push(line.trimEnd());
  return lines;
}
function pill(ctx, x, y, text, bg, fg, font = `600 12px ${FONT}`) {
  ctx.font = font;
  const w = ctx.measureText(text).width + 16;
  ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(x, y, w, 20, 10); ctx.fill();
  ctx.fillStyle = fg; ctx.textBaseline = 'middle'; ctx.fillText(text, x + 8, y + 10.5);
  return w;
}

/* ---------- step cards ---------- */
const CARD_W = 2.3;          // world units
const CARD_DW = 400;          // design px across the card
const CARD_SCALE = 4.5;         // texture px per design px
const W_PER_D = CARD_W / CARD_DW;

function layoutCard(ctx, s) {
  ctx.font = `400 14px ${FONT}`;
  const maxW = CARD_DW - 46 - 12 - (s.chip ? 58 : 0) - (s.thumb ? 70 : 0);
  const lines = wrap(ctx, s.title, maxW);
  let h = 9 + lines.length * 18 + 2 + (s.sub ? 17 : 0) + 7;
  if (s.thumb) h = Math.max(h, 54);
  if (s.ea) h += 54 * s.ea;
  return { lines, h: Math.round(h) };
}

function drawCard(canvas, s, thumbImg) {
  const ctx = canvas.getContext('2d');
  const L = layoutCard(ctx, s);
  const H = L.h;
  canvas.width = CARD_DW * CARD_SCALE; canvas.height = H * CARD_SCALE;
  ctx.setTransform(CARD_SCALE, 0, 0, CARD_SCALE, 0, 0);
  ctx.clearRect(0, 0, CARD_DW, H);
  // body
  ctx.fillStyle = C.card; ctx.strokeStyle = s.chip === 'Fail' ? '#e7b3ac' : s.editing ? C.blue : C.line; ctx.lineWidth = s.editing ? 1.5 : 1;
  ctx.beginPath(); ctx.roundRect(0.75, 0.75, CARD_DW - 1.5, H - 1.5, 9); ctx.fill(); ctx.stroke();
  // number
  ctx.fillStyle = C.blueSoft; ctx.beginPath(); ctx.arc(23, 20, 11, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = C.blue; ctx.font = `600 12px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(s.num), 23, 20.5);
  ctx.textAlign = 'left';
  // title
  ctx.font = `400 14px ${FONT}`; ctx.fillStyle = C.ink; ctx.textBaseline = 'alphabetic';
  L.lines.forEach((ln, i) => ctx.fillText(ln, 46, 9 + 14 + i * 18));
  let y = 9 + L.lines.length * 18 + 2;
  if (s.caret) {
    const last = L.lines[L.lines.length - 1];
    const x = 46 + ctx.measureText(last).width + 1.5;
    ctx.fillStyle = C.blue; ctx.fillRect(x, y - 17, 1.5, 16);
  }
  // sub line: field name in sans, path in mono
  if (s.sub) {
    let x = 46;
    if (s.sub.field) {
      ctx.font = `400 12.5px ${FONT}`; ctx.fillStyle = C.ink2; ctx.fillText(s.sub.field, x, y + 12);
      x += ctx.measureText(s.sub.field).width + 8;
    }
    if (s.sub.path) {
      ctx.font = `400 12px ${MONO}`; ctx.fillStyle = C.ink2; ctx.fillText(s.sub.path, x, y + 12);
      x += ctx.measureText(s.sub.path).width + 8;
    }
    if (s.redacted) pill(ctx, x, y - 2, 'Redacted', '#eceae4', '#3b3f47');
    if (s.added) pill(ctx, x, y - 2, 'Added in review', '#eceae4', '#3b3f47');
    y += 17;
  }
  // chip
  if (s.chip) {
    ctx.font = `600 12px ${FONT}`;
    const w = ctx.measureText(s.chip).width + 18;
    const x = CARD_DW - 12 - w;
    ctx.fillStyle = s.chip === 'Fail' ? C.fail : C.blue;
    ctx.beginPath(); ctx.roundRect(x, 9, w, 22, 11); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(s.chip, x + 9, 20.5);
    ctx.textBaseline = 'alphabetic';
  }
  // screenshot thumbnail
  if (s.thumb) {
    const x = CARD_DW - 12 - 62, ty = 7;
    ctx.fillStyle = '#f3f4f8'; ctx.strokeStyle = C.line;
    ctx.beginPath(); ctx.roundRect(x, ty, 62, 40, 4); ctx.fill(); ctx.stroke();
    if (thumbImg) { ctx.save(); ctx.beginPath(); ctx.roundRect(x + 0.5, ty + 0.5, 61, 39, 4); ctx.clip(); ctx.drawImage(thumbImg, 200, 0, 800, 516, x, ty, 62, 40); ctx.restore(); }
  }
  // expected vs actual
  if (s.ea) {
    ctx.globalAlpha = clamp(s.ea * 1.4 - 0.4);
    const rows = [['Expected', 'Dashboard shows the last sign-in time'], ['Actual', 'Only the welcome message is shown']];
    const bw = CARD_DW - 46 - 12;
    ctx.fillStyle = C.failSoft; ctx.beginPath(); ctx.roundRect(46, y + 2, bw, 46, 6); ctx.fill();
    rows.forEach((r, i) => {
      const by = y + 2 + 18 + i * 19;
      ctx.fillStyle = '#8c2a20'; ctx.font = `600 12px ${FONT}`; ctx.fillText(r[0], 54, by);
      ctx.fillStyle = '#3b3f47'; ctx.font = `400 12.5px ${FONT}`; ctx.fillText(r[1], 118, by);
    });
    ctx.globalAlpha = 1;
  }
  return H;
}

/* ---------- export sheets, drawn from the real sample files ---------- */
async function fetchText(name) {
  try { const r = await fetch(SAMPLES + name); return r.ok ? await r.text() : ''; } catch { return ''; }
}
function drawExportSheet(canvas, kind, data, shot) {
  const DW = 420, DH = 594, S = 2.6;
  canvas.width = DW * S; canvas.height = DH * S;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(S, 0, 0, S, 0, 0);
  ctx.fillStyle = C.paper; ctx.fillRect(0, 0, DW, DH);
  // format label band
  const label = { word: 'Word', pdf: 'PDF', csv: 'CSV', json: 'JSON', md: 'Markdown' }[kind];
  const ext = { word: '.docx', pdf: '.pdf', csv: '.csv', json: '.json', md: '.md' }[kind];
  ctx.fillStyle = '#f1eee6'; ctx.fillRect(0, 0, DW, 56);
  ctx.fillStyle = C.ink; ctx.font = `600 24px ${FONT}`; ctx.textBaseline = 'middle'; ctx.fillText(label, 22, 29);
  ctx.fillStyle = C.blue; ctx.font = `400 16px ${MONO}`; ctx.textAlign = 'right'; ctx.fillText(ext, DW - 22, 30); ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const md = data.md || '';
  const field = (k) => (md.match(new RegExp('\\*\\*' + k + ':\\*\\* (.*?)\\s*$', 'm')) || [])[1]?.replace(/\\/g, '') || '';
  const steps = [...md.matchAll(/^### (\d+)\. (.*)$/gm)].map((m) => [m[1], m[2].replace(/`/g, '').replace(/\\_/g, '_')]);
  if (kind === 'word' || kind === 'pdf') {
    let y = 92;
    ctx.fillStyle = C.ink; ctx.font = `600 ${kind === 'pdf' ? 20 : 18}px ${FONT}`;
    const title = kind === 'word' ? 'Sign-in smoke test - Test Document' : 'Sign-in smoke test';
    if (kind === 'pdf') { ctx.textAlign = 'center'; ctx.fillText(title, DW / 2, y); ctx.textAlign = 'left'; } else ctx.fillText(title, 26, y);
    y += 26;
    ctx.font = `400 11px ${FONT}`; ctx.fillStyle = C.ink2;
    for (const k of ['Author', 'Start Time', 'End Time', 'Test Case ID', 'Build', 'Environment', 'Ticket', 'Result']) {
      ctx.fillText(`${k}: ${field(k)}`, 26, y); y += 15;
    }
    ctx.fillText('Total Steps: 6', 26, y); y += 30;
    ctx.fillStyle = C.ink; ctx.font = `600 15px ${FONT}`; ctx.fillText(kind === 'word' ? 'Test Execution Steps' : 'Test Steps', 26, y); y += 24;
    for (const [n, t] of steps) {
      ctx.font = `600 11.5px ${FONT}`; ctx.fillStyle = C.ink; ctx.fillText(`${n}. ${t}`, 26, y); y += 15;
      if (n !== '6') { ctx.font = `600 10px ${FONT}`; ctx.fillStyle = C.blue; ctx.fillText('PASS', 38, y); y += 20; }
      else if (kind === 'word' && shot) { ctx.drawImage(shot, 0, 0, 1200, 750, 38, y, 200, 125); ctx.strokeStyle = C.line; ctx.strokeRect(38, y, 200, 125); y += 135; }
    }
  } else if (kind === 'csv') {
    const rows = (data.csv || '').replace(/^﻿/, '').trim().split(/\r?\n/).filter(Boolean).map((r) => r.split('","').map((c) => c.replace(/^"|"$/g, '')));
    let y = 86;
    ctx.font = `400 10.5px ${MONO}`;
    for (const r of rows) {
      if (r.length === 2) { ctx.fillStyle = C.ink2; ctx.fillText(r[0] + ', ' + r[1], 22, y); y += 15; continue; }
      y += 6;
      const cols = [r[0], r[1], r[2], r[5]];
      const xs = [22, 60, 132, 300];
      ctx.fillStyle = r[0] === 'Step' ? C.ink : C.ink2;
      cols.forEach((c, i) => ctx.fillText((c || '').slice(0, i === 2 ? 22 : 14), xs[i], y));
      ctx.strokeStyle = C.line; ctx.beginPath(); ctx.moveTo(22, y + 6); ctx.lineTo(DW - 22, y + 6); ctx.stroke();
      y += 20;
    }
  } else {
    const text = kind === 'json' ? data.json || '' : md;
    let y = 84;
    ctx.font = `400 10.5px ${MONO}`; ctx.fillStyle = C.ink2;
    for (const ln of text.split('\n').slice(0, 34)) {
      const shown = ln.replace(/\\/g, '');
      if (kind === 'md' && /^#/.test(ln)) { ctx.fillStyle = C.ink; } else ctx.fillStyle = C.ink2;
      ctx.fillText(shown.length > 56 ? shown.slice(0, 55) + '…' : shown, 22, y);
      y += 14.5;
    }
  }
  // fold shading
  const g = ctx.createLinearGradient(0, 0, DW, DH);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(120,100,60,0.05)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, DW, DH);
}

/* ======================================================================= */
export async function createScene({ canvas, stage, dark, progress }) {
  await Promise.all([
    document.fonts.load(`400 15px ${FONT}`), document.fonts.load(`600 15px ${FONT}`), document.fonts.load(`400 12px ${MONO}`),
  ]).catch(() => {});

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 80);
  const disposables = [];
  const keep = (x) => (disposables.push(x), x);
  const tex = (cv, owned = true) => {
    const t = new THREE.CanvasTexture(cv);
    if (owned) keep(t);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  };

  /* ----- studio: seamless sweep backdrop with a soft light falloff baked in ----- */
  const sweepGeo = keep(new THREE.PlaneGeometry(60, 1, 1, 90));
  {
    const pos = sweepGeo.attributes.position;
    const floorLen = 18, r = 4, arcLen = Math.PI * r / 2, wallLen = 22, L = floorLen + arcLen + wallLen;
    const cols = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const s = (pos.getY(i) + 0.5) * L; // 0 at the front of the floor
      let y, z;
      if (s < floorLen) { y = 0; z = 12 - s; }
      else if (s < floorLen + arcLen) { const a = (s - floorLen) / r; y = r - r * Math.cos(a); z = 12 - floorLen - r * Math.sin(a); }
      else { y = r + (s - floorLen - arcLen); z = 12 - floorLen - r; }
      pos.setXYZ(i, x, y, z);
      const d = Math.hypot(x * 0.55, (y - 2.6) * 0.8, (z + 2) * 0.35);
      const b = 1.04 - 0.12 * smooth(clamp(d / 9));
      cols[i * 3] = cols[i * 3 + 1] = cols[i * 3 + 2] = b;
    }
    sweepGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    sweepGeo.computeVertexNormals();
  }
  const sweepMat = keep(new THREE.MeshBasicMaterial({ vertexColors: true }));
  scene.add(new THREE.Mesh(sweepGeo, sweepMat));

  const hemi = new THREE.HemisphereLight(0xfffaf0, 0xd9d2c4, 1.6);
  const key = new THREE.DirectionalLight(0xffffff, 1.7);
  key.position.set(-4, 7, 6);
  scene.add(hemi, key);

  // soft contact shadow texture
  const shadowCv = makeCanvas(256, 256);
  {
    const g = shadowCv.getContext('2d');
    const rg = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    rg.addColorStop(0, 'rgba(0,0,0,1)'); rg.addColorStop(0.45, 'rgba(0,0,0,.45)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 256, 256);
  }
  const shadowTex = tex(shadowCv);
  const shadowGeo = keep(new THREE.PlaneGeometry(1, 1));
  function contactShadow(w, d, opacity) {
    const m = keep(new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity, color: 0x2a2418 }));
    const mesh = new THREE.Mesh(shadowGeo, m);
    mesh.rotation.x = -Math.PI / 2; mesh.scale.set(w, d, 1); mesh.position.y = 0.004;
    scene.add(mesh);
    return mesh;
  }

  /* ----- the browser ----- */
  const SW = 3.6, SH = 2.25, BAR = 0.22, PX = SW / 720; // screen shows a 720x450 crop of each 1200x750 frame
  const browser = new THREE.Group();
  browser.position.set(-1.35, 1.55, -1.1);
  browser.rotation.y = 0.22;
  scene.add(browser);
  const bodyMat = keep(new THREE.MeshStandardMaterial({ color: 0xf4f2ed, roughness: 0.55, metalness: 0 }));
  const body = new THREE.Mesh(keep(new THREE.BoxGeometry(SW + 0.12, SH + BAR + 0.12, 0.08)), bodyMat);
  body.position.set(0, BAR / 2, -0.045);
  browser.add(body);
  const screenCv = makeCanvas(1440, 900);
  const screenTex = tex(screenCv);
  const screenMat = keep(new THREE.MeshBasicMaterial({ map: screenTex }));
  const screen = new THREE.Mesh(keep(new THREE.PlaneGeometry(SW, SH)), screenMat);
  browser.add(screen);
  const barCv = makeCanvas(1440, 88);
  const barTex = tex(barCv);
  const barMat = keep(new THREE.MeshBasicMaterial({ map: barTex }));
  const bar = new THREE.Mesh(keep(new THREE.PlaneGeometry(SW, BAR)), barMat);
  bar.position.y = SH / 2 + BAR / 2;
  browser.add(bar);
  const browserShadow = contactShadow(4.6, 1.5, 0.22);

  // flash and the black box that covers the password field in the screenshot
  const flashMat = keep(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
  const flash = new THREE.Mesh(keep(new THREE.PlaneGeometry(SW, SH)), flashMat);
  flash.position.z = 0.004; browser.add(flash);
  const boxMat = keep(new THREE.MeshBasicMaterial({ color: C.box, transparent: true, opacity: 0 }));
  const blackBox = new THREE.Mesh(keep(new THREE.PlaneGeometry(360 * PX + 0.02, 38 * PX + 0.02)), boxMat);
  browser.add(blackBox);

  const crop = (px, py) => V((px - 360) * PX, (225 - py) * PX, 0);
  const FIELD = {
    url: V(-0.55, SH / 2 + BAR / 2, 0), username: crop(360, 245), password: crop(360, 323),
    button: crop(360, 382), camera: crop(393, 35),
  };
  blackBox.position.copy(FIELD.password);

  let screenKey = '', barKey = '';
  function drawBar(text) {
    if (text === barKey) return;
    barKey = text;
    const g = barCv.getContext('2d');
    g.fillStyle = '#ebe8e1'; g.fillRect(0, 0, 1440, 88);
    ['#d8d3c8', '#d8d3c8', '#d8d3c8'].forEach((c, i) => { g.fillStyle = c; g.beginPath(); g.arc(34 + i * 30, 44, 9, 0, 7); g.fill(); });
    g.fillStyle = '#ffffff'; g.beginPath(); g.roundRect(140, 16, 1200, 56, 28); g.fill();
    g.fillStyle = '#3b3f47'; g.font = `400 28px ${FONT}`; g.textBaseline = 'middle'; g.fillText(text, 176, 45);
    barTex.needsUpdate = true;
  }
  function drawScreen(name, full) {
    const im = want(name, invalidate);
    if (!im || screenKey === name) return;
    screenKey = name;
    const g = screenCv.getContext('2d');
    if (full) g.drawImage(im, 0, 0, 1200, 750, 0, 0, 1440, 900);
    else g.drawImage(im, 240, 0, 720, 450, 0, 0, 1440, 900);
    screenTex.needsUpdate = true;
  }
  { // blank page while the intro loads it
    const g = screenCv.getContext('2d'); g.fillStyle = '#f3f4f8'; g.fillRect(0, 0, 1440, 900); screenTex.needsUpdate = true;
  }

  /* ----- the A4 sheet ----- */
  const PW = 2.5, PH = PW * Math.SQRT2;
  const sheet = new THREE.Group();
  sheet.position.set(1.6, 2.02, 0.35);
  sheet.rotation.set(-0.05, -0.24, 0);
  scene.add(sheet);
  const sheetBack = new THREE.Mesh(keep(new THREE.BoxGeometry(PW, PH, 0.012)), keep(new THREE.MeshStandardMaterial({ color: 0xfbf8f1, roughness: 0.9 })));
  sheetBack.position.z = -0.007;
  sheet.add(sheetBack);
  const sheetCv = makeCanvas(1500, Math.round(1500 * Math.SQRT2));
  const sheetTex = tex(sheetCv);
  const sheetMat = keep(new THREE.MeshBasicMaterial({ map: sheetTex, transparent: true }));
  const sheetFace = new THREE.Mesh(keep(new THREE.PlaneGeometry(PW, PH)), sheetMat);
  sheet.add(sheetFace);
  const sheetShadow = contactShadow(3.2, 1.3, 0.2);
  const HEADER_H = 0.6;

  let sheetKey = '';
  function drawSheet(st) {
    const k = JSON.stringify(st);
    if (k === sheetKey) return;
    sheetKey = k;
    const g = sheetCv.getContext('2d');
    const S = sheetCv.width / 360; // design px across the sheet: 360
    g.setTransform(S, 0, 0, S, 0, 0);
    const DH = sheetCv.height / S;
    g.fillStyle = C.paper; g.fillRect(0, 0, 360, DH);
    const gr = g.createLinearGradient(0, 0, 360, DH);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(110,90,50,0.06)');
    g.fillStyle = gr; g.fillRect(0, 0, 360, DH);
    g.textBaseline = 'alphabetic';
    g.fillStyle = C.ink; g.font = `600 19px ${FONT}`;
    g.fillText(st.title, 20, 36);
    if (st.caret) { const w = g.measureText(st.title).width; g.fillStyle = C.blue; g.fillRect(22 + w, 21, 1.6, 19); }
    g.font = `400 12px ${MONO}`; g.fillStyle = C.ink2;
    if (st.meta) g.fillText(st.meta, 20, 58);
    if (st.rec) {
      g.fillStyle = C.rec; g.beginPath(); g.arc(25, 54, 4.5, 0, 7); g.fill();
      g.fillStyle = '#3b3f47'; g.font = `600 12.5px ${FONT}`; g.fillText('Recording', 36, 58.5);
      g.fillStyle = C.ink2; g.font = `400 12.5px ${FONT}`; g.fillText(`· ${st.count} ${st.count === 1 ? 'step' : 'steps'}`, 104, 58.5);
    } else if (st.status) {
      g.fillStyle = C.ink2; g.font = `400 12.5px ${FONT}`; g.fillText(st.status, 20, 58.5);
    }
    if (st.summary) {
      g.font = `600 12.5px ${FONT}`;
      let x = 20; const y = 80;
      for (const [txt, col] of st.summary) { g.fillStyle = col; g.fillText(txt, x, y); x += g.measureText(txt).width + 14; }
    }
    g.strokeStyle = C.line; g.lineWidth = 1; g.beginPath(); g.moveTo(20, 92); g.lineTo(340, 92); g.stroke();
    sheetTex.needsUpdate = true;
  }

  /* ----- cards ----- */
  const cardGeo = keep(new THREE.PlaneGeometry(1, 1));
  const DEFS = [
    { id: 'nav1', title: 'Navigate to https://staging.example.com/sign-in', sub: { path: '/sign-in' }, from: 'url' },
    { id: 'user', title: 'Type "qa_lead" in Username', sub: { field: 'Username', path: '/sign-in' }, from: 'username', fly: T.userFly },
    { id: 'pass', title: 'Type "••••••••" in Field 3', sub: { field: 'Field 3', path: '/sign-in' }, from: 'password', fly: T.passFly, redacted: true },
    { id: 'click', title: 'Click "Sign in"', sub: { field: 'Sign in', path: '/sign-in' }, from: 'button', fly: T.clickFly },
    { id: 'nav2', title: 'Navigate to https://staging.example.com/dashboard', sub: { path: '/dashboard' }, from: 'url', fly: T.nav2Fly },
    { id: 'shot', title: 'Manual screenshot', sub: { path: '/dashboard' }, from: 'camera', fly: T.shotFly, thumb: true },
    { id: 'check', title: 'Check the last sign-in time is shown', sub: { path: '/dashboard' }, added: true },
  ];
  const cards = new Map();
  const cardShadowMat = keep(new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.16, color: 0x2a2418 }));
  for (const d of DEFS) {
    const cv = makeCanvas(CARD_DW * CARD_SCALE, 60 * CARD_SCALE);
    const t = tex(cv, false);
    const mat = keep(new THREE.MeshBasicMaterial({ map: t, transparent: true }));
    const mesh = new THREE.Mesh(cardGeo, mat);
    mesh.visible = false;
    mesh.renderOrder = 2;
    scene.add(mesh);
    const sh = new THREE.Mesh(cardGeo, cardShadowMat);
    sh.visible = false; sh.renderOrder = 1;
    scene.add(sh);
    cards.set(d.id, { d, cv, t, mat, mesh, sh, key: '', h: 0.3 });
  }
  function cardState(c, st) {
    const k = JSON.stringify(st) + (st.thumb && ready.has('walk-05b-screenshot') ? 'T' : '');
    if (k === c.key) return;
    c.key = k;
    const thumb = st.thumb ? want('walk-05b-screenshot', () => { c.key = ''; invalidate(); }) : null;
    const H = drawCard(c.cv, st, thumb);
    c.h = H * W_PER_D;
    c.t.dispose(); // the canvas size may have changed, so give it a fresh texture
    c.t = tex(c.cv, false); c.mat.map = c.t; c.mat.needsUpdate = true;
  }

  /* ----- redaction plane ----- */
  const maskGroup = new THREE.Group();
  scene.add(maskGroup);
  const maskMat = keep(new THREE.MeshBasicMaterial({ color: 0x2b54c9, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
  const maskPlane = new THREE.Mesh(keep(new THREE.PlaneGeometry(2.9, 1.25)), maskMat);
  maskGroup.add(maskPlane);
  const maskEdgeMat = keep(new THREE.LineBasicMaterial({ color: 0x2b54c9, transparent: true, opacity: 0 }));
  const maskEdge = new THREE.LineSegments(keep(new THREE.EdgesGeometry(maskPlane.geometry)), maskEdgeMat);
  maskGroup.add(maskEdge);
  const maskLabelCv = makeCanvas(720, 96);
  {
    const g = maskLabelCv.getContext('2d');
    g.scale(4, 4);
    g.fillStyle = 'rgba(255,253,248,0.94)'; g.beginPath(); g.roundRect(1, 1, 178, 22, 11); g.fill();
    g.fillStyle = C.blue; g.font = `600 12.5px ${FONT}`; g.textBaseline = 'middle'; g.fillText('Masked before saving', 14, 12.5);
  }
  const maskLabelMat = keep(new THREE.MeshBasicMaterial({ map: tex(maskLabelCv), transparent: true, opacity: 0, depthWrite: false }));
  const maskLabel = new THREE.Mesh(keep(new THREE.PlaneGeometry(1.35, 0.18)), maskLabelMat);
  maskLabel.position.set(0, 0.76, 0);
  maskGroup.add(maskLabel);

  /* ----- export sheets ----- */
  const KINDS = [['word', 'sign-in-smoke-test.docx'], ['pdf', 'sign-in-smoke-test.pdf'], ['csv', 'sign-in-smoke-test.csv'], ['json', 'sign-in-smoke-test.json'], ['md', 'sign-in-smoke-test.md']];
  const EW = 2.0, EH = EW * Math.SQRT2;
  const exportSheets = [];
  let exportLoaded = false;
  const exportGeo = keep(new THREE.PlaneGeometry(EW, EH));
  for (const [kind, file] of KINDS) {
    const mat = keep(new THREE.MeshBasicMaterial({ color: 0xfffdf8, transparent: true, opacity: 0 }));
    const mesh = new THREE.Mesh(exportGeo, mat);
    mesh.visible = false;
    mesh.userData = { kind, file, hover: 0 };
    mesh.renderOrder = 3;
    scene.add(mesh);
    exportSheets.push(mesh);
  }
  async function loadExports() {
    if (exportLoaded) return;
    exportLoaded = true;
    const [md, csv, json, shot] = await Promise.all([fetchText('sign-in-smoke-test.md'), fetchText('sign-in-smoke-test.csv'), fetchText('sign-in-smoke-test.json'), loadImage('walk-05b-screenshot').catch(() => null)]);
    if (disposed) return;
    exportSheets.forEach((m) => {
      const cv = makeCanvas(8, 8);
      drawExportSheet(cv, m.userData.kind, { md, csv, json }, shot);
      m.material.map = tex(cv); m.material.color.set(0xffffff); m.material.needsUpdate = true;
    });
    applyTheme();
    invalidate();
  }

  /* ----- theme ----- */
  let isDark = dark;
  function applyTheme() {
    const bg = new THREE.Color(isDark ? 0x2a2b30 : 0xf3f0e9);
    sweepMat.color.copy(bg);
    renderer.setClearColor(bg);
    hemi.intensity = isDark ? 0.9 : 1.6; key.intensity = isDark ? 1.0 : 1.7;
    bodyMat.color.set(isDark ? 0x8d8f96 : 0xf4f2ed);
    const screenTint = isDark ? 0xd8dcea : 0xffffff;
    screenMat.color.set(screenTint); barMat.color.set(isDark ? 0xc9ccd6 : 0xffffff);
    const paperTint = isDark ? 0xe4e1d9 : 0xffffff;
    sheetMat.color.set(paperTint);
    cards.forEach((c) => c.mat.color.set(paperTint));
    exportSheets.forEach((m) => { if (m.material.map) m.material.color.set(paperTint); });
    browserShadow.material.opacity = isDark ? 0.4 : 0.22;
    sheetShadow.material.opacity = isDark ? 0.38 : 0.2;
  }
  applyTheme();

  /* ----- poses ----- */
  scene.updateMatrixWorld(true);
  const qBrowser = browser.getWorldQuaternion(new THREE.Quaternion());
  const nBrowser = V(0, 0, 1).applyQuaternion(qBrowser);
  const fieldWorld = (name) => browser.localToWorld(FIELD[name].clone());
  const sheetHome = { pos: sheet.position.clone(), rot: sheet.rotation.clone() };

  function slotPose(localY, lift, out) {
    sheet.updateMatrixWorld(true);
    out.pos.copy(sheet.localToWorld(V(0, localY, 0.012 + lift)));
    sheet.getWorldQuaternion(out.q);
    return out;
  }
  const bez = (a, b, c, d, t, out) => {
    const u = 1 - t;
    return out.set(0, 0, 0).addScaledVector(a, u * u * u).addScaledVector(b, 3 * u * u * t).addScaledVector(c, 3 * u * t * t).addScaledVector(d, t * t * t);
  };
  const tmpA = V(0, 0, 0), tmpB = V(0, 0, 0), tmpC = V(0, 0, 0), tmpD = V(0, 0, 0);
  // Flight from a field on the page to a slot on the sheet. Returns the travel fraction.
  function fly(c, f, startW, slot) {
    const nS = V(0, 0, 1).applyQuaternion(slot.q);
    const lifted = tmpA.copy(startW).addScaledVector(nBrowser, 0.35);
    const above = tmpD.copy(slot.pos).addScaledVector(nS, 0.35);
    const p1 = tmpB.copy(lifted).addScaledVector(nBrowser, 1.1).add(V(0, 0.45, 0));
    const p2 = tmpC.copy(above).addScaledVector(nS, 1.1).add(V(0, 0.45, 0));
    const m = c.mesh;
    let s = 1, travel = 0;
    if (f < 0.2) {
      const t = ease(f / 0.2);
      m.position.copy(startW).addScaledVector(nBrowser, 0.02 + 0.33 * t);
      m.quaternion.copy(qBrowser);
      s = lerp(0.8, 1, t);
    } else if (f < 0.85) {
      travel = ease((f - 0.2) / 0.65);
      bez(lifted, p1, p2, above, travel, m.position);
      m.quaternion.slerpQuaternions(qBrowser, slot.q, smooth(travel));
      travel = (f - 0.2) / 0.65;
    } else {
      const t = ease((f - 0.85) / 0.15);
      m.position.lerpVectors(above, slot.pos, t);
      m.quaternion.copy(slot.q);
      travel = 1;
    }
    m.scale.set(CARD_W * s, c.h * s, 1);
    return travel;
  }
  // where the password card's path crosses the middle: the redaction plane sits there
  {
    const slot = slotPose(0, 0, { pos: V(0, 0, 0), q: new THREE.Quaternion() });
    const start = fieldWorld('password');
    const nS = V(0, 0, 1).applyQuaternion(slot.q);
    const lifted = start.clone().addScaledVector(nBrowser, 0.35);
    const above = slot.pos.clone().addScaledVector(nS, 0.35);
    const p1 = lifted.clone().addScaledVector(nBrowser, 1.1).add(V(0, 0.45, 0));
    const p2 = above.clone().addScaledVector(nS, 1.1).add(V(0, 0.45, 0));
    const mid = bez(lifted, p1, p2, above, 0.5, V(0, 0, 0));
    const ahead = bez(lifted, p1, p2, above, 0.52, V(0, 0, 0));
    maskGroup.position.copy(mid);
    // stand the plane across the path, turned toward the viewer so it reads as a plane
    const along = ahead.sub(mid).setY(0).normalize();
    maskGroup.lookAt(mid.clone().add(along.add(V(0, 0, 1.3)).normalize()));
  }

  /* ----- camera keys: target, view direction, distance ----- */
  const nSheet = V(0, 0, 1).applyQuaternion(sheet.getWorldQuaternion(new THREE.Quaternion()));
  const dirB = nBrowser.clone().add(V(0.05, 0.12, 0)).normalize();
  const dirS = nSheet.clone().add(V(-0.05, 0.08, 0)).normalize();
  const dirHero = V(0.02, 0.17, 1).normalize();
  const sheetAt = (y) => sheet.localToWorld(V(0, y, 0));
  const mid = fieldWorld('username').lerp(sheet.position, 0.5);
  const HERO = V(0.05, 1.7, -0.3);
  const FAN = V(0.15, 2.05, 0.3);
  const KEYS = [
    { p: 0.0, t: HERO, d: dirHero, r: 12.4 },
    { p: 0.05, t: HERO, d: dirHero, r: 12.4 },
    { p: 0.085, t: fieldWorld('username').add(V(0, 0.05, 0)), d: dirB, r: 4.8 },
    { p: 0.115, t: fieldWorld('username').add(V(0, 0.05, 0)), d: dirB, r: 4.5 },
    { p: 0.16, t: mid.clone().add(V(0, 0.25, 0)), d: dirHero, r: 8.6 },
    { p: 0.19, t: mid.clone().add(V(0, 0.2, 0)), d: dirHero, r: 8.6 },
    { p: 0.225, t: fieldWorld('password').add(V(0, 0.15, 0)), d: dirB, r: 4.8 },
    { p: 0.255, t: fieldWorld('password').add(V(0, 0.15, 0)), d: dirB, r: 4.5 },
    { p: 0.30, t: maskGroup.position.clone().add(V(-0.3, -0.2, 0)), d: dirHero, r: 7.4 },
    { p: 0.37, t: maskGroup.position.clone().add(V(-0.1, -0.3, 0)), d: dirHero, r: 8.2 },
    { p: 0.395, t: fieldWorld('button').add(V(0, 0.2, 0)), d: dirB, r: 4.2 },
    { p: 0.405, t: fieldWorld('button').add(V(0, 0.2, 0)), d: dirB, r: 4.2 },
    { p: 0.45, t: HERO, d: dirHero, r: 11.4 },
    { p: 0.50, t: HERO.clone().add(V(0.2, 0, 0)), d: dirHero, r: 10.8 },
    { p: 0.53, t: sheetAt(0.45), d: dirS, r: 5.2 },
    { p: 0.565, t: sheetAt(0.45), d: dirS, r: 5.2 },
    { p: 0.60, t: sheetAt(-0.6), d: dirS, r: 5.4 },
    { p: 0.655, t: sheetAt(-0.6), d: dirS, r: 5.4 },
    { p: 0.70, t: sheetAt(-0.05), d: dirS, r: 7.6 },
    { p: 0.765, t: sheetAt(-0.05), d: dirS, r: 7.6 },
    { p: 0.80, t: sheetAt(-0.95), d: dirS, r: 5.2 },
    { p: 0.835, t: sheetAt(-0.95), d: dirS, r: 5.2 },
    { p: 0.92, t: FAN, d: dirHero, r: 12.2 },
    { p: 1.0, t: FAN, d: dirHero, r: 12.2 },
  ];
  const camT = V(0, 0, 0), camD = V(0, 0, 0);
  function cameraAt(p) {
    let i = 0;
    while (i < KEYS.length - 2 && p > KEYS[i + 1].p) i++;
    const a = KEYS[i], b = KEYS[i + 1];
    const t = ease(clamp((p - a.p) / Math.max(1e-6, b.p - a.p)));
    camT.lerpVectors(a.t, b.t, t);
    camD.lerpVectors(a.d, b.d, t).normalize();
    return lerp(a.r, b.r, t);
  }

  /* ----- state ----- */
  let pTarget = progress, p = progress;
  const introDone = progress > 0.02;
  let intro = introDone ? 6 : 0;
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  let hovered = null;
  let visible = true;
  let disposed = false;
  let raf = 0, last = 0;

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const slotOut = { pos: V(0, 0, 0), q: new THREE.Quaternion() };

  function update(dt) {
    // intro runs on time, once, faster if the reader scrolls straight away
    if (intro < 6) intro = Math.min(6, intro + dt * (pTarget > 0.02 ? 4 : 1));
    const ti = intro;
    const appear = ease(clamp(ti / 1.4));
    const sheetIn = ease(clamp((ti - 0.3) / 1.5));

    // ---- browser + sheet placement (intro, export) ----
    const fan = ease(seg(p, T.fan));
    const away = ease(seg(p, [0.83, 0.9]));
    browser.visible = away < 0.99;
    browser.position.set(-1.35 - away * 9, 1.55 - (1 - appear) * 0.35, -1.1 - away * 1.5);
    browser.scale.setScalar(lerp(0.96, 1, appear));
    browserShadow.position.set(browser.position.x + 0.1, 0.004, browser.position.z + 0.2);
    browserShadow.material.opacity = (isDark ? 0.4 : 0.22) * appear;
    sheet.position.set(sheetHome.pos.x + (1 - sheetIn) * 1.2, sheetHome.pos.y - (1 - sheetIn) * 0.15, sheetHome.pos.z);
    sheet.rotation.set(sheetHome.rot.x, sheetHome.rot.y - (1 - sheetIn) * 0.35, 0);
    sheet.visible = sheetIn > 0;
    const sheetFade = 1 - ease(seg(p, [0.86, 0.9]));
    sheetMat.opacity = sheetFade; sheetBack.visible = sheetFade > 0.99; sheetFace.visible = sheetFade > 0.01;
    sheetShadow.position.set(sheet.position.x, 0.004, sheet.position.z + 0.15);
    sheetShadow.material.opacity = (isDark ? 0.38 : 0.2) * sheetIn * Math.max(sheetFade, fan);
    sheetShadow.scale.set(lerp(3.2, 11, fan), lerp(1.3, 2.4, fan), 1);
    sheet.updateMatrixWorld(true);

    // ---- browser screen ----
    let shot = 'walk-02-page', full = false, url = 'staging.example.com/sign-in';
    if (ti < 1.0) url = 'staging.example.com/sign-in'.slice(0, Math.floor(clamp(ti / 1.0) * 28));
    if (p >= T.userType[0]) shot = 'walk-02-type-0' + (1 + Math.min(5, Math.floor(seg(p, T.userType) * 6)));
    if (p >= T.passType[0]) {
      const k = Math.floor(seg(p, T.passType) * 7);
      shot = k >= 6 ? 'walk-04-password' : 'walk-03-type-' + String((k + 1) * 2).padStart(2, '0');
    }
    if (p >= T.dash) { shot = 'walk-05-dashboard'; url = 'staging.example.com/dashboard'; }
    if (p >= T.reviewPage) { shot = p < T.rename[0] ? 'walk-07-review' : 'walk-07b-steps'; full = true; url = 'TestSnapper · Review & Refine'; }
    if (p >= 0.83) { shot = 'walk-09-export'; full = true; }
    if (ti >= 1.2) drawScreen(shot, full);
    drawBar(url);
    // preload the next beat's frames
    if (p > 0.03) for (let i = 1; i <= 6; i++) want('walk-02-type-0' + i);
    if (p > 0.15) { for (const n of [2, 4, 6, 8, 10, 12]) want('walk-03-type-' + String(n).padStart(2, '0')); want('walk-04-password'); }
    if (p > 0.33) { want('walk-05-dashboard'); want('walk-05b-screenshot'); }
    if (p > 0.44) { want('walk-07-review'); want('walk-07b-steps'); }
    if (p > 0.75) { want('walk-09-export'); loadExports(); }

    // flash + black box: the screenshot after the password step covers the field
    const fl = seg(p, T.flash);
    flashMat.opacity = fl > 0 && fl < 1 ? Math.sin(fl * Math.PI) * 0.75 : 0;
    const bb = ease(seg(p, T.maskBox));
    const boxOn = p >= T.maskBox[0] && p < T.dash;
    boxMat.opacity = boxOn ? bb : 0;
    blackBox.visible = boxOn;
    blackBox.position.z = 0.006 + (1 - bb) * 0.45;
    blackBox.scale.setScalar(lerp(1.15, 1, bb));

    // ---- cards ----
    const renamed = seg(p, T.rename);
    const dragT = seg(p, T.drag);
    const swapped = dragT >= 0.5;
    const order = ['nav1', 'user', 'pass', 'click', 'nav2', ...(swapped ? ['check', 'shot'] : ['shot', 'check'])];
    const verdictT = seg(p, T.chips);
    const failT = ease(seg(p, T.fail));
    const exportFade = 1 - ease(seg(p, [0.845, 0.875]));
    // states first (heights depend on content)
    order.forEach((id, i) => {
      const c = cards.get(id);
      const d = c.d;
      const st = { num: i + 1, title: d.title, sub: d.sub, redacted: d.redacted, thumb: d.thumb, added: d.added };
      if (id === 'pass') {
        const fr = d.fly ? fly0(p, d.fly) : 1;
        if (fr < 0.5) { st.title = 'Type "correct-horse" in Field 3'; st.redacted = false; }
        if (renamed > 0) {
          const del = 'Field 3', add = 'Password';
          let name;
          if (renamed < 0.4) name = del.slice(0, Math.ceil(del.length * (1 - renamed / 0.4)));
          else name = add.slice(0, Math.ceil(add.length * clamp((renamed - 0.4) / 0.5)));
          st.title = 'Type "••••••••" in ' + name;
          st.sub = { field: renamed >= 1 ? 'Password' : name || ' ', path: '/sign-in' };
          st.editing = renamed < 1; st.caret = renamed < 1;
        }
      }
      if (verdictT > 0) {
        const idx = ['nav1', 'user', 'pass', 'click', 'nav2'].indexOf(id);
        if (idx >= 0 && verdictT > idx / 6) st.chip = 'Pass';
        if (id === 'check' && p >= T.fail[0]) st.chip = 'Fail';
      }
      if (id === 'check' && failT > 0) st.ea = Math.round(failT * 20) / 20;
      cardState(c, st);
    });
    // then positions
    let y = PH / 2 - HEADER_H;
    const gap = 0.04;
    const slots = new Map();
    order.forEach((id) => { const c = cards.get(id); slots.set(id, y - c.h / 2); y -= c.h + gap; });
    for (const id of order) {
      const c = cards.get(id);
      const d = c.d;
      const m = c.mesh;
      let lift = 0, show = true, flying = false;
      let ly = slots.get(id);
      if (id === 'nav1') {
        const f = clamp((ti - 2.2) / 2.0);
        show = ti > 2.2;
        if (f < 1) { slotPose(ly, 0, slotOut); fly(c, f, fieldWorld('url'), slotOut); flying = true; }
      } else if (d.fly) {
        const f = fly0(p, d.fly);
        show = p >= d.fly[0];
        if (show && f < 1) { slotPose(ly, 0, slotOut); fly(c, f, fieldWorld(d.from), slotOut); flying = true; }
      } else if (id === 'check') {
        const a = seg(p, T.addCheck);
        show = a > 0;
        lift = (1 - ease(a)) * 0.25;
        m.material.opacity = ease(a) * exportFade;
      }
      // drag: the added check lifts, moves up one slot while the screenshot card slides down
      if (dragT > 0 && dragT < 1 && (id === 'check' || id === 'shot')) {
        const shotH = cards.get('shot').h, checkH = cards.get('check').h;
        const top = PH / 2 - HEADER_H - order.slice(0, 5).reduce((s, k) => s + cards.get(k).h + gap, 0);
        const slotCheckFirst = top - checkH / 2, slotShotSecond = top - checkH - gap - shotH / 2;
        const slotShotFirst = top - shotH / 2, slotCheckSecond = top - shotH - gap - checkH / 2;
        const tm = ease(clamp((dragT - 0.15) / 0.7));
        if (id === 'check') { ly = lerp(slotCheckSecond, slotCheckFirst, tm); lift = Math.sin(clamp(dragT / 1) * Math.PI) * 0.22; }
        else ly = lerp(slotShotFirst, slotShotSecond, ease(clamp((dragT - 0.3) / 0.5)));
      }
      m.visible = show && exportFade > 0.01;
      if (id !== 'check') m.material.opacity = exportFade;
      if (show && !flying) {
        slotPose(ly, lift, slotOut);
        m.position.copy(slotOut.pos); m.quaternion.copy(slotOut.q);
        m.scale.set(CARD_W * (1 + lift * 0.12), c.h * (1 + lift * 0.12), 1);
      }
      // soft shadow under cards resting on, or lifted above, the sheet
      c.sh.visible = m.visible && !flying;
      if (c.sh.visible) {
        slotPose(ly - 0.03 - lift * 0.25, 0.003, slotOut);
        c.sh.position.copy(slotOut.pos); c.sh.quaternion.copy(slotOut.q);
        c.sh.scale.set(CARD_W * 1.1, c.h * 1.5, 1);
        c.sh.material.opacity = 0.14 * exportFade;
      }
    }

    // ---- redaction plane ----
    const mk = clamp(Math.min(seg(p, [0.255, 0.28]), 1 - seg(p, [0.355, 0.38])));
    maskMat.opacity = 0.1 * mk; maskEdgeMat.opacity = 0.75 * mk; maskLabelMat.opacity = mk;
    maskGroup.visible = mk > 0;
    const passFly = fly0(p, T.passFly);
    if (passFly > 0.45 && passFly < 0.62) maskMat.opacity = 0.1 * mk + 0.18 * Math.sin(((passFly - 0.45) / 0.17) * Math.PI);

    // ---- header on the sheet ----
    const steps = order.filter((id) => cards.get(id).mesh.visible && !(id === 'check' && seg(p, T.addCheck) < 1)).length;
    const hd = seg(p, T.header);
    if (p < T.reviewPage) drawSheet({ title: 'Untitled session', rec: true, count: steps });
    else if (hd <= 0) drawSheet({ title: 'Untitled session', status: `Recording stopped · ${steps} steps` });
    else {
      const title = 'Sign-in smoke test', meta = 'TC-142 · Staging · 2.4.1 (build 318)';
      const st = {
        title: title.slice(0, Math.ceil(title.length * clamp(hd / 0.5))),
        caret: hd < 0.5,
        meta: hd > 0.5 ? meta.slice(0, Math.ceil(meta.length * clamp((hd - 0.5) / 0.5))) : '',
      };
      if (p >= T.fail[0]) st.summary = [['5 passed', C.blue], ['1 failed', C.fail], ['1 not checked', C.ink3]];
      else if (verdictT > 0) st.summary = [[`${Math.min(5, Math.floor(verdictT * 6))} passed`, C.blue]];
      drawSheet(st);
    }

    // ---- export fan ----
    exportSheets.forEach((m, i) => {
      m.visible = p > 0.84;
      if (!m.visible) return;
      const k = i - 2;
      const spread = fan;
      const h = m.userData.hover;
      const base = sheetHome.pos;
      m.position.set(
        lerp(base.x, FAN.x + k * 0.95, spread),
        lerp(base.y - 0.2, FAN.y - 0.15 - k * k * 0.06, spread) + h * 0.22,
        lerp(base.z - 0.02 * i, FAN.z + 0.3 - Math.abs(k) * 0.12 + k * 0.05, spread) + h * 0.4,
      );
      m.rotation.set(-0.04, lerp(sheetHome.rot.y, -k * 0.1, spread), lerp(0, -k * 0.07, spread));
      m.material.opacity = ease(seg(p, [0.84, 0.865]));
      m.renderOrder = 3 + (h > 0.01 ? 10 : 0) + (2 - Math.abs(k));
    });

    // ---- camera ----
    const r = cameraAt(p) * (1 + (1 - ease(clamp(ti / 6))) * 0.06) * Math.max(1, 1.6 / camera.aspect);
    camera.position.copy(camT).addScaledVector(camD, r);
    camera.position.x += pointer.x * 0.18 * (r / 8);
    camera.position.y += pointer.y * 0.1 * (r / 8);
    camera.lookAt(camT);
  }
  // fraction of a fly range, without easing
  function fly0(pp, range) { return seg(pp, range); }

  /* ----- sizing: the scene sits right of the captions ----- */
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.setViewOffset(w, h, -w * 0.19, -Math.min(40, h * 0.035), w, h);
    camera.updateProjectionMatrix();
    invalidate();
  }

  /* ----- render on demand ----- */
  function animating() {
    return intro < 6 || Math.abs(pTarget - p) > 1e-4 || Math.abs(pointer.tx - pointer.x) > 1e-3 || Math.abs(pointer.ty - pointer.y) > 1e-3
      || exportSheets.some((m) => Math.abs(m.userData.hover - (m === hovered ? 1 : 0)) > 1e-3);
  }
  function frame(now) {
    raf = 0;
    if (disposed || !visible) return;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    last = now;
    const k = 1 - Math.exp(-dt * 7);
    p += (pTarget - p) * k;
    if (Math.abs(pTarget - p) < 1e-4) p = pTarget;
    pointer.x += (pointer.tx - pointer.x) * k; pointer.y += (pointer.ty - pointer.y) * k;
    exportSheets.forEach((m) => { m.userData.hover += ((m === hovered ? 1 : 0) - m.userData.hover) * Math.min(1, k * 1.5); });
    update(dt);
    renderer.render(scene, camera);
    if (animating()) raf = requestAnimationFrame(frame);
    else last = 0;
  }
  function invalidate() {
    if (!raf && !disposed && visible) raf = requestAnimationFrame(frame);
  }

  /* ----- input ----- */
  function pick(e) {
    if (p < 0.88) return null;
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObjects(exportSheets, false)[0];
    return hit ? hit.object : null;
  }
  function onMove(e) {
    const r = canvas.getBoundingClientRect();
    pointer.tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
    pointer.ty = -((e.clientY - r.top) / r.height - 0.5) * 2;
    const h = pick(e);
    if (h !== hovered) { hovered = h; stage.style.cursor = h ? 'pointer' : ''; }
    invalidate();
  }
  function onClick(e) {
    const h = pick(e);
    if (!h) return;
    const a = document.createElement('a');
    a.href = SAMPLES + h.userData.file;
    if (h.userData.kind === 'word') a.download = '';
    a.click();
  }
  function onLeave() { pointer.tx = 0; pointer.ty = 0; hovered = null; stage.style.cursor = ''; invalidate(); }
  stage.addEventListener('pointermove', onMove);
  stage.addEventListener('pointerleave', onLeave);
  stage.addEventListener('click', onClick);
  const ro = new ResizeObserver(resize);
  ro.observe(stage);
  const vis = new IntersectionObserver(([en]) => { visible = en.isIntersecting; if (visible) invalidate(); });
  vis.observe(stage.parentElement);

  // first frames
  for (const n of ['walk-02-page', 'walk-02-type-01']) want(n, invalidate);
  resize();
  update(0);
  renderer.render(scene, camera);
  invalidate();

  return {
    setProgress(v) { pTarget = clamp(v); invalidate(); },
    setTheme(d) { isDark = d; applyTheme(); invalidate(); },
    // for verification: jump without easing
    _jump(v) { pTarget = p = clamp(v); intro = 6; update(0); renderer.render(scene, camera); },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect(); vis.disconnect();
      stage.removeEventListener('pointermove', onMove);
      stage.removeEventListener('pointerleave', onLeave);
      stage.removeEventListener('click', onClick);
      cards.forEach((c) => c.t.dispose());
      exportSheets.forEach((m) => m.material.map?.dispose());
      disposables.forEach((d) => d.dispose?.());
      renderer.dispose();
    },
  };
}
