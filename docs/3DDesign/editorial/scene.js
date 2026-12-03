// Editorial paper: the 3D scene. Sheets of paper with a bend/fold vertex shader,
// faint grain, canvas-texture type at 2x and soft contact shadows.
// Renders on demand only: while something animates, the scroll target changes or
// the pointer moves. Pauses off screen. dispose() releases everything.
import * as THREE from 'three';

const IMG = '../../img/';
// The recorded frames are 1200x750 with empty space below; print only the top 800x470.
const CROP = new THREE.Vector4(200 / 1200, 1 - 470 / 750, 800 / 1200, 470 / 750);
// Password field inside that crop, in sheet UV (origin bottom-left).
const REDACT = new THREE.Vector4(0.258, 0.252, 0.742, 0.372);

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const seg = (t, a, b) => clamp((t - a) / (b - a));
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const eout = (x) => 1 - Math.pow(1 - x, 3);
const lerp = (a, b, k) => a + (b - a) * k;

const INK = '#161513';
const GREY = '#5f5b54';
const VERMILION = '#cf3218';
const SERIF = '"Instrument Serif", Georgia, serif';
const SANS = '"Hanken Grotesk", Arial, sans-serif';
const MONO = '"IBM Plex Mono", Menlo, monospace';

const VERT = /* glsl */ `
uniform vec2 uSize;
uniform float uFoldL, uFoldR, uBend, uCurl;
varying vec2 vUv;
varying vec3 vW;
void main() {
  vUv = uv;
  vec2 p = position.xy;
  float hw = uSize.x * 0.5, hh = uSize.y * 0.5;
  float f = uSize.x / 6.0;
  vec3 q = vec3(p, 0.0);
  // Letter fold: the outer thirds rotate about creases at x = +-w/6.
  if (p.x > f + 0.01) {
    float d = p.x - f;
    q.x = f + d * cos(uFoldR);
    q.z = d * sin(uFoldR) + 3.0 * (1.0 - cos(uFoldR)) * 0.5;
  } else if (p.x < -f - 0.01) {
    float d = -f - p.x;
    q.x = -f - d * cos(uFoldL);
    q.z = d * sin(uFoldL) + 1.2 * (1.0 - cos(uFoldL)) * 0.5;
  }
  float nx = p.x / hw;
  q.z += uBend * nx * nx;
  vec2 c = vec2(hw, -hh);
  float r = min(uSize.x, uSize.y) * 0.85;
  float k = max(0.0, 1.0 - length(p - c) / r);
  q.z += uCurl * k * k * k;
  vec4 w = modelMatrix * vec4(q, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */ `
uniform sampler2D uMap, uMap2;
uniform float uHasMap, uUseSplit, uSplitY, uRedactAmt, uLight, uGrain;
uniform vec4 uRect, uRedact;
uniform vec3 uPaper;
uniform vec2 uSize;
varying vec2 vUv;
varying vec3 vW;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec3 N = normalize(cross(dFdx(vW), dFdy(vW)));
  vec3 V = normalize(cameraPosition - vW);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = normalize(vec3(-0.35, 0.55, 1.0));
  float shade = 0.56 + 0.52 * clamp(dot(N, L), 0.0, 1.0);
  vec3 ink = vec3(1.0);
  if (gl_FrontFacing && uHasMap > 0.5) {
    vec2 uv = uRect.xy + vUv * uRect.zw;
    vec4 t = (uUseSplit > 0.5 && vW.y > uSplitY) ? texture2D(uMap2, uv) : texture2D(uMap, uv);
    ink = mix(vec3(1.0), t.rgb, t.a);
  }
  if (gl_FrontFacing && uRedactAmt > 0.0) {
    float xe = mix(uRedact.x, uRedact.z, uRedactAmt);
    if (vUv.x > uRedact.x && vUv.x < xe && vUv.y > uRedact.y && vUv.y < uRedact.w) ink = vec3(0.075);
  }
  vec2 px = vUv * uSize;
  float g = vnoise(px * 0.9) - 0.5;
  float fib = vnoise(px * vec2(0.05, 0.011)) - 0.5;
  vec3 col = uPaper * ink * shade;
  col *= 1.0 + uGrain * (0.035 * g + 0.022 * fib);
  gl_FragColor = vec4(col * uLight, 1.0);
}`;

export async function createScene({ canvas, stage, dark, links, initial = 0 }) {
  // Wait for the faces used inside canvas textures (bounded, so a slow font never blocks).
  await Promise.race([
    Promise.all([
      document.fonts.load(`400 40px ${SERIF}`),
      document.fonts.load(`italic 400 22px ${SERIF}`),
      document.fonts.load(`400 18px ${SANS}`),
      document.fonts.load(`600 18px ${SANS}`),
      document.fonts.load(`400 15px ${MONO}`),
    ]),
    new Promise((r) => setTimeout(r, 2500)),
  ]);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  if (!renderer.capabilities.isWebGL2) { renderer.dispose(); throw new Error('WebGL2 required'); }
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // all colours are authored in sRGB already
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, 1, 50, 8000);
  const disposables = [];
  const keep = (o) => (disposables.push(o), o);

  /* ---------- Factories ---------- */
  const blank = keep(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1));
  blank.needsUpdate = true;

  function paperMat(w, h) {
    return keep(new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.DoubleSide,
      uniforms: {
        uSize: { value: new THREE.Vector2(w, h) },
        uFoldL: { value: 0 }, uFoldR: { value: 0 }, uBend: { value: 0 }, uCurl: { value: 0 },
        uMap: { value: blank }, uMap2: { value: blank }, uHasMap: { value: 0 },
        uUseSplit: { value: 0 }, uSplitY: { value: 0 },
        uRect: { value: new THREE.Vector4(0, 0, 1, 1) },
        uRedact: { value: REDACT.clone() }, uRedactAmt: { value: 0 },
        uPaper: { value: new THREE.Vector3(1, 1, 1) }, uLight: { value: 1 }, uGrain: { value: 1 },
      },
    }));
  }

  function canvasTex(w, h, draw) {
    const c = document.createElement('canvas');
    c.width = Math.round(w * 2); c.height = Math.round(h * 2);
    const ctx = c.getContext('2d');
    const tex = keep(new THREE.CanvasTexture(c));
    tex.anisotropy = maxAniso;
    const redraw = (...args) => {
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      draw(ctx, w, h, ...args);
      tex.needsUpdate = true;
    };
    return { tex, redraw };
  }

  const shadowCache = new Map();
  function shadowTex(w, h, m) {
    const key = `${w}x${h}x${m}`;
    if (shadowCache.has(key)) return shadowCache.get(key);
    const k = 0.25;
    const c = document.createElement('canvas');
    c.width = Math.ceil((w + 2 * m) * k); c.height = Math.ceil((h + 2 * m) * k);
    const ctx = c.getContext('2d');
    ctx.filter = `blur(${(m * k) / 2.4}px)`;
    ctx.fillStyle = '#000';
    ctx.fillRect(m * k, m * k, w * k, h * k);
    const tex = keep(new THREE.CanvasTexture(c));
    shadowCache.set(key, tex);
    return tex;
  }

  const sheets = [];
  function makeSheet(w, h, sx, sy, { shadow = 22 } = {}) {
    const geo = keep(new THREE.PlaneGeometry(w, h, sx, sy));
    const mat = paperMat(w, h);
    const mesh = new THREE.Mesh(geo, mat);
    const sm = keep(new THREE.MeshBasicMaterial({ map: shadowTex(w, h, shadow), transparent: true, depthWrite: false, opacity: 0.2 }));
    const sg = keep(new THREE.PlaneGeometry(w + 2 * shadow, h + 2 * shadow));
    const sh = new THREE.Mesh(sg, sm);
    sh.renderOrder = -1;
    scene.add(mesh, sh);
    const s = { mesh, u: mat.uniforms, shadow: sh, w, h };
    sheets.push(s);
    return s;
  }

  let shadowBase = 0.2;
  function place(s, p) {
    const m = s.mesh;
    const vis = p.vis ?? true;
    m.visible = vis;
    m.position.set(p.x || 0, p.y || 0, p.z || 0);
    m.rotation.set(0, p.ry || 0, p.rz || 0);
    m.scale.setScalar(p.s ?? 1);
    const lift = p.lift || 0;
    const sh = s.shadow;
    const k = (p.shadow ?? 1) * (1 - Math.min(lift, 140) / 200);
    sh.visible = vis && k > 0.01;
    sh.position.set((p.x || 0) + 3 + lift * 0.14, (p.y || 0) - 6 - lift * 0.24, (p.z || 0) - 0.8 - (p.shadowDrop || 0));
    sh.rotation.set(0, 0, p.rz || 0);
    sh.scale.setScalar((p.s ?? 1) * (1 + lift * 0.0012));
    sh.material.opacity = shadowBase * k;
  }

  /* ---------- Textures, loaded per beat ---------- */
  const loader = new THREE.TextureLoader();
  const imgTex = {};
  function loadImg(name) {
    if (!imgTex[name]) {
      imgTex[name] = new Promise((res) => {
        loader.load(IMG + name, (t) => { t.anisotropy = maxAniso; keep(t); res(t); }, undefined, () => res(null));
      });
    }
    return imgTex[name];
  }
  const loaded = {};
  const requested = {};
  // Idempotent: called from the frame loop, so it must not re-subscribe (that would re-invalidate forever).
  const want = (name) => requested[name] || (requested[name] = loadImg(name).then((t) => { loaded[name] = t; invalidate(); return t; }));

  /* ---------- Objects ---------- */
  // 00 / 01: the printed page
  const PAGE_W = 560, PAGE_H = 329;
  const page = makeSheet(PAGE_W, PAGE_H, 48, 24, { shadow: 30 });
  page.u.uRect.value.copy(CROP);
  page.u.uHasMap.value = 0;

  // Redaction bar (the mask)
  const barGroup = new THREE.Group();
  const barGeo = keep(new THREE.BoxGeometry(600, 28, 6));
  const barMat = keep(new THREE.MeshBasicMaterial({ color: 0x0f0f0f }));
  const bar = new THREE.Mesh(barGeo, barMat);
  bar.position.x = 300; // anchored at its left end, so it can be drawn out
  const barLabel = canvasTex(600, 28, (ctx, w, h) => {
    ctx.fillStyle = '#0f0f0f'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f3f0e8'; ctx.font = `400 15px ${MONO}`; ctx.textBaseline = 'middle';
    ctx.letterSpacing = '2px';
    ctx.fillText('MASKED BEFORE SAVING', 18, h / 2 + 1);
    ctx.textAlign = 'right';
    ctx.fillText('■ ■ ■', w - 18, h / 2 + 1);
  });
  barLabel.redraw();
  const labelMat = keep(new THREE.MeshBasicMaterial({ map: barLabel.tex }));
  const label = new THREE.Mesh(keep(new THREE.PlaneGeometry(600, 28)), labelMat);
  label.position.set(300, 0, 3.05);
  barGroup.add(bar, label);
  scene.add(barGroup);
  const BAR_Y = 6;

  // Strips (one per recorded action)
  const STRIP_W = 560, STRIP_H = 64, PITCH = 74, SLOT0 = -50;
  const stepDefs = [
    { no: '01', text: 'Navigate to https://staging.example.com/sign-in', act: 'NAVIGATE' },
    { no: '02', text: 'Type “qa_lead” in Username', act: 'TYPE' },
    { no: '03', text: 'Type “••••••••” in ', field: true, act: 'TYPE', secret: true },
    { no: '04', text: 'Click “Sign in”', act: 'CLICK' },
  ];

  function drawStrip(ctx, w, h, d, st) {
    // receipt edge: fine perforation along the top
    ctx.fillStyle = '#d9d5cc';
    for (let x = 4; x < w; x += 8) ctx.fillRect(x, 2, 4, 1);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = GREY; ctx.font = `400 15px ${MONO}`;
    ctx.fillText(d.no, 18, 29);
    let size = 18;
    const maxW = w - 58 - 64;
    let main = st.plain ? 'Type “correct-horse” in Field 3' : d.text;
    ctx.font = `400 ${size}px ${SANS}`;
    while (ctx.measureText(main + (d.field && !st.plain ? 'Field 3' : '')).width > maxW && size > 15) { size -= 0.5; ctx.font = `400 ${size}px ${SANS}`; }
    ctx.fillStyle = INK;
    ctx.fillText(main, 56, 29);
    if (d.field && !st.plain) {
      const x0 = 56 + ctx.measureText(main).width;
      const r = st.rename || 0;
      const fw = ctx.measureText('Field 3').width;
      ctx.fillStyle = r > 0 ? '#8a857c' : INK;
      ctx.fillText('Field 3', x0, 29);
      if (r > 0) {
        // graphite strike, then the new name pencilled in above the line
        ctx.strokeStyle = '#4a4741'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x0 - 2, 23); ctx.lineTo(x0 - 2 + (fw + 4) * clamp(r * 2.2), 22); ctx.stroke();
        const r2 = clamp((r - 0.35) / 0.65);
        if (r2 > 0) {
          ctx.save();
          ctx.font = `italic 400 22px ${SERIF}`;
          const nw = ctx.measureText('Password').width;
          ctx.beginPath(); ctx.rect(x0 + fw + 8, 0, (nw + 4) * r2, h); ctx.clip();
          ctx.fillStyle = '#4a4741';
          ctx.fillText('Password', x0 + fw + 8, 30);
          ctx.restore();
        }
      }
    }
    ctx.font = `400 15px ${MONO}`;
    ctx.fillStyle = GREY;
    ctx.letterSpacing = '1px';
    ctx.fillText(d.act, 56, 53);
    if (d.secret && !st.plain) {
      const x = 56 + ctx.measureText(d.act).width + 14;
      ctx.fillStyle = '#0f0f0f'; ctx.fillRect(x, 39, 98, 20);
      ctx.fillStyle = '#fff'; ctx.fillText('REDACTED', x + 9, 54);
    }
    ctx.letterSpacing = '0px';
    // verdict column
    ctx.fillStyle = '#e4e0d6'; ctx.fillRect(w - 64, 10, 1, h - 20);
    const tk = st.tick || 0;
    if (tk > 0) {
      ctx.strokeStyle = INK; ctx.lineWidth = 3.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const pts = [[w - 44, 33], [w - 36, 42], [w - 18, 18]];
      const l1 = Math.hypot(8, 9), l2 = Math.hypot(18, 24), L = (l1 + l2) * tk;
      ctx.beginPath(); ctx.moveTo(...pts[0]);
      if (L <= l1) ctx.lineTo(lerp(pts[0][0], pts[1][0], L / l1), lerp(pts[0][1], pts[1][1], L / l1));
      else { ctx.lineTo(...pts[1]); const k = (L - l1) / l2; ctx.lineTo(lerp(pts[1][0], pts[2][0], k), lerp(pts[1][1], pts[2][1], k)); }
      ctx.stroke();
    }
  }

  const strips = stepDefs.map((d) => {
    const s = makeSheet(STRIP_W, STRIP_H, 28, 2, { shadow: 12 });
    const tex = canvasTex(STRIP_W, STRIP_H, (ctx, w, h, st) => drawStrip(ctx, w, h, d, st));
    tex.redraw({});
    s.u.uMap.value = tex.tex; s.u.uHasMap.value = 1;
    s.redraw = tex.redraw; s.state = '';
    if (d.secret) {
      const plain = canvasTex(STRIP_W, STRIP_H, (ctx, w, h) => drawStrip(ctx, w, h, d, { plain: true }));
      plain.redraw();
      // Above the bar the strip still carries what was typed; below it, what is saved.
      s.u.uMap2.value = plain.tex;
      s.u.uUseSplit.value = 1; s.u.uSplitY.value = BAR_Y;
    }
    s.u.uBend.value = 2;
    return s;
  });
  function stripState(i, st) {
    const key = JSON.stringify(st);
    if (strips[i].state === key) return;
    strips[i].state = key;
    strips[i].redraw(st);
  }

  // 02: the test-case document
  const DOC_W = 620, DOC_H = 640, DOC_Y = -178;
  const doc = makeSheet(DOC_W, DOC_H, 2, 2, { shadow: 34 });
  const docTex = canvasTex(DOC_W, DOC_H, (ctx, w, h, fail) => {
    ctx.fillStyle = INK; ctx.textBaseline = 'alphabetic';
    ctx.font = `400 46px ${SERIF}`; ctx.fillText('Sign-in smoke test', 30, 80);
    ctx.font = `400 15px ${MONO}`; ctx.fillStyle = GREY;
    ctx.fillText('TC-142 · Staging · Build 2.4.1 (build 318) · QA-2281', 30, 110);
    ctx.fillStyle = INK; ctx.fillRect(30, 124, w - 60, 1.5);
    ctx.font = `400 15px ${MONO}`; ctx.fillStyle = GREY; ctx.fillText('RESULT', 30, 150);
    ctx.font = `400 16px ${SANS}`; ctx.fillStyle = INK;
    if (fail) {
      ctx.fillText('3 passed ·', 104, 150);
      ctx.fillStyle = VERMILION; ctx.fillText('1 failed', 104 + ctx.measureText('3 passed · ').width, 150);
    } else ctx.fillText('—', 104, 150);
    ctx.textAlign = 'right'; ctx.font = `400 15px ${MONO}`; ctx.fillStyle = GREY;
    ctx.fillText('4 STEPS', w - 30, 150); ctx.textAlign = 'left';
    for (let k = 0; k <= 4; k++) { ctx.fillStyle = '#ece8df'; ctx.fillRect(30, 160 + k * PITCH - 5, w - 60, 1); }
    if (fail) {
      ctx.fillStyle = VERMILION; ctx.fillRect(30, 474, 3, 112);
      ctx.font = `400 15px ${MONO}`; ctx.fillText('STEP 04 · FAIL', 46, 494);
      ctx.fillStyle = GREY; ctx.fillText('EXPECTED', 46, 526); ctx.fillText('ACTUAL', 46, 556);
      ctx.fillStyle = INK; ctx.font = `400 17px ${SANS}`;
      ctx.fillText('The dashboard opens.', 150, 526);
      ctx.fillText('Stays on Sign in with a', 150, 556);
      ctx.fillText('“Session expired” banner.', 150, 579);
    }
    ctx.font = `400 15px ${MONO}`; ctx.fillStyle = GREY;
    ctx.fillText('Illustrative Fail. The sample files are the passing run.', 30, 622);
  });
  docTex.redraw(false);
  doc.u.uMap.value = docTex.tex; doc.u.uHasMap.value = 1;
  let docFail = false;

  const bindGeo = keep(new THREE.BoxGeometry(DOC_W, 16, 4));
  const binding = new THREE.Mesh(bindGeo, barMat);
  scene.add(binding);

  const stampTex = canvasTex(176, 70, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = VERMILION; ctx.lineWidth = 3.5;
    ctx.strokeRect(5, 5, w - 10, h - 10);
    ctx.lineWidth = 1.2; ctx.strokeRect(11, 11, w - 22, h - 22);
    ctx.fillStyle = VERMILION; ctx.font = `600 30px ${SANS}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.letterSpacing = '8px';
    ctx.fillText('FAIL', w / 2 + 4, h / 2 + 1);
    // worn ink
    ctx.globalCompositeOperation = 'destination-out';
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i++) { ctx.globalAlpha = 0.3 + rnd() * 0.6; ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2.2, 1 + rnd() * 1.6); }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  });
  // the stamp keeps its own transparent background
  stampTex.redraw();
  {
    const c = stampTex.tex.image, ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const lum = (d.data[i] + d.data[i + 1] + d.data[i + 2]) / 3;
      if (lum > 245) d.data[i + 3] = 0;
    }
    ctx.putImageData(d, 0, 0);
    stampTex.tex.needsUpdate = true;
  }
  const stampMat = keep(new THREE.MeshBasicMaterial({ map: stampTex.tex, transparent: true, depthWrite: false, opacity: 0 }));
  const stamp = new THREE.Mesh(keep(new THREE.PlaneGeometry(176, 70)), stampMat);
  stamp.renderOrder = 2;
  scene.add(stamp);

  // 03: five export sheets, real content from docs/samples
  const EX_W = 360, EX_H = 480, EX_Y = -185;
  const exportDefs = [
    { name: 'Word', ext: '.docx', file: 'sign-in-smoke-test.docx' },
    { name: 'PDF', ext: '.pdf', file: 'sign-in-smoke-test.pdf' },
    { name: 'CSV', ext: '.csv', file: 'sign-in-smoke-test.csv' },
    { name: 'JSON', ext: '.json', file: 'sign-in-smoke-test.json' },
    { name: 'Markdown', ext: '.md', file: 'sign-in-smoke-test.md' },
  ];
  const exSheets = exportDefs.map((d, i) => {
    const s = makeSheet(EX_W, EX_H, 2, 2, { shadow: 26 });
    s.def = d; s.index = i; s.lift = 0; s.mesh.userData.ex = i;
    return s;
  });
  let exportsDrawn = false;
  function drawExports(shot) {
    exportsDrawn = true;
    exSheets.forEach((s, i) => {
      const t = canvasTex(EX_W, EX_H, (ctx, w, h) => drawExport(ctx, w, h, s.def, i, shot));
      t.redraw();
      s.u.uMap.value = t.tex; s.u.uHasMap.value = 1;
    });
    invalidate();
  }

  function wrap(ctx, text, maxW) {
    const words = text.split(' '); const lines = []; let line = '';
    for (const wd of words) {
      const test = line ? line + ' ' + wd : wd;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = wd; } else line = test;
    }
    if (line) lines.push(line);
    return lines;
  }

  function drawExport(ctx, w, h, d, i, shot) {
    const L = 22, R = w - 22;
    ctx.fillStyle = INK; ctx.textBaseline = 'alphabetic';
    ctx.font = `400 36px ${SERIF}`; ctx.fillText(d.name, L, 52);
    ctx.font = `400 16px ${MONO}`; ctx.fillStyle = GREY; ctx.textAlign = 'right'; ctx.fillText(d.ext, R, 50); ctx.textAlign = 'left';
    ctx.fillStyle = INK; ctx.fillRect(L, 66, R - L, 1.5);
    ctx.font = `400 15px ${MONO}`; ctx.fillStyle = GREY;
    ctx.fillText(d.file, L, h - 22);
    ctx.textAlign = 'right'; ctx.fillStyle = VERMILION; ctx.fillText('open ↗', R, h - 22); ctx.textAlign = 'left';
    ctx.fillStyle = '#ece8df'; ctx.fillRect(L, h - 44, R - L, 1);
    let y = 96;
    if (i === 0) {
      ctx.fillStyle = INK; ctx.font = `600 18px ${SANS}`;
      ctx.fillText('Sign-in smoke test - Test Document', L, y); y += 30;
      const rows = [['Test Case ID:', 'TC-142'], ['Environment:', 'Staging'], ['Ticket:', 'QA-2281'], ['Result:', 'PASSED — 5 passed, 0 failed, 0 not checked']];
      for (const [k, v] of rows) {
        ctx.font = `400 15px ${SANS}`; ctx.fillStyle = GREY; ctx.fillText(k, L, y);
        ctx.fillStyle = INK;
        const lines = wrap(ctx, v, R - L - 112);
        lines.forEach((ln, j) => ctx.fillText(ln, L + 112, y + j * 21));
        y += 21 * lines.length + 4;
      }
      y += 14;
      ctx.font = `600 15px ${SANS}`; ctx.fillText('6. Manual screenshot', L, y); y += 10;
      if (shot) {
        const iw = R - L, ih = iw * 470 / 800;
        ctx.filter = 'grayscale(1)'; // printed in ink; green stays reserved for the live Recording dot
        ctx.drawImage(shot, 200, 0, 800, 470, L, y, iw, ih);
        ctx.filter = 'none';
        ctx.strokeStyle = '#d9d5cc'; ctx.lineWidth = 1; ctx.strokeRect(L + 0.5, y + 0.5, iw - 1, ih - 1);
      }
    } else if (i === 1) {
      ctx.fillStyle = INK; ctx.font = `600 22px ${SANS}`; ctx.fillText('Sign-in smoke test', L, y); y += 26;
      ctx.font = `400 15px ${SANS}`;
      wrap(ctx, 'Result: PASSED — 5 passed, 0 failed, 0 not checked', R - L).forEach((ln) => { ctx.fillText(ln, L, y); y += 20; });
      y += 12; ctx.font = `600 16px ${SANS}`; ctx.fillText('Test Steps', L, y); y += 8;
      ctx.fillStyle = INK; ctx.fillRect(L, y, R - L, 1); y += 24;
      const steps = ['1. Navigate to https://staging.example.com/sign-in', '2. Type "qa_lead" in Username', '3. Type "••••••••" in Password', '4. Click "Sign in"', '5. Navigate to https://staging.example.com/dashboard', '6. Manual screenshot'];
      steps.forEach((st, k) => {
        ctx.font = `400 15px ${SANS}`; ctx.fillStyle = INK;
        const lines = wrap(ctx, st, R - L - 54);
        lines.forEach((ln, j) => ctx.fillText(ln, L, y + j * 20));
        if (k < 5) { ctx.font = `400 15px ${MONO}`; ctx.fillStyle = GREY; ctx.textAlign = 'right'; ctx.fillText('PASS', R, y); ctx.textAlign = 'left'; }
        y += 20 * lines.length + 7;
      });
    } else if (i === 2) {
      ctx.font = `400 15px ${MONO}`; ctx.fillStyle = INK;
      ['"Session","Sign-in smoke test"', '"Test Case ID","TC-142"', '"Environment","Staging"'].forEach((ln) => { ctx.fillText(ln, L, y); y += 21; });
      y += 14;
      const cols = [L, L + 34, L + 120, R];
      const rows = [['Step', 'Action', 'Field Name', 'Result'], ['1', 'navigate', 'Page Navigation', 'PASS'], ['2', 'type', 'Username', 'PASS'], ['3', 'type', 'Password', 'PASS'], ['4', 'click', 'Sign in', 'PASS'], ['5', 'navigate', 'Page Navigation', 'PASS']];
      rows.forEach((r, k) => {
        if (k === 0) { ctx.fillStyle = '#efece5'; ctx.fillRect(L - 4, y - 18, R - L + 8, 28); }
        ctx.fillStyle = k === 0 ? INK : '#2a2825';
        ctx.fillText(r[0], cols[0], y); ctx.fillText(r[1], cols[1], y); ctx.fillText(r[2], cols[2], y);
        ctx.textAlign = 'right'; ctx.fillText(r[3], cols[3], y); ctx.textAlign = 'left';
        ctx.fillStyle = '#d9d5cc'; ctx.fillRect(L - 4, y + 10, R - L + 8, 1);
        y += 30;
      });
      ctx.fillStyle = '#d9d5cc';
      [cols[1] - 6, cols[2] - 6, R - 52].forEach((x) => ctx.fillRect(x, y - 30 * rows.length - 18, 1, 30 * rows.length));
    } else if (i === 3) {
      ctx.font = `400 15px ${MONO}`;
      const lines = ['{', '  "session": {', '    "name": "Sign-in smoke test",', '    "testCaseId": "TC-142",', '    "testEnvironment": "Staging",', '    "results": {', '      "passed": 5,', '      "failed": 0,', '      "notChecked": 0', '    }', '  },', '  "steps": [', '    {', '      "action": "type",', '      "fieldName": "Password",', '      "value": "••••••••",'];
      for (const ln of lines) {
        const m = ln.match(/^(\s*)("[^"]+")(:\s*)?(.*)$/);
        if (m && m[3]) {
          let x = L + ctx.measureText(m[1]).width;
          ctx.fillStyle = INK; ctx.fillText(m[2] + ':', x, y); x += ctx.measureText(m[2] + m[3]).width;
          ctx.fillStyle = GREY; ctx.fillText(m[4], x, y);
        } else { ctx.fillStyle = INK; ctx.fillText(ln, L, y); }
        y += 20;
      }
    } else {
      ctx.font = `400 15px ${MONO}`;
      const lines = [['# Sign-in smoke test', 1], ['', 0], ['**Test Case ID:** TC-142', 0], ['**Environment:** Staging', 0], ['**Result:** PASSED — 5 passed,', 0], ['0 failed, 0 not checked', 0], ['**Steps:** 6', 0], ['', 0], ['---', 0], ['', 0], ['### 3. Type "••••••••" in Password', 1], ['- **Result:** PASS', 0], ['', 0], ['### 4. Click "Sign in"', 1], ['- **Result:** PASS', 0]];
      for (const [ln, strong] of lines) { ctx.fillStyle = strong ? INK : '#3a3833'; ctx.fillText(ln, L, y); y += 20.5; }
    }
  }

  /* ---------- Camera framing ---------- */
  const FRAMES = [
    { x: 8, y: 64, w: 700, h: 560 },     // 00 hero
    { x: 0, y: 36, w: 610, h: 730 },     // 01 record
    { x: 0, y: -178, w: 650, h: 716 },   // 02 review
    { x: 28, y: -186, w: 700, h: 560 },  // 03 export
  ];
  let aspect = 1;
  const look = new THREE.Vector3();
  function frameAt(t) {
    const a = ease(seg(t, 0, 0.22)), b = ease(seg(t, 1.0, 1.4)), c = ease(seg(t, 2.0, 2.35));
    let f = FRAMES[0];
    const mix = (p, q, k) => ({ x: lerp(p.x, q.x, k), y: lerp(p.y, q.y, k), w: lerp(p.w, q.w, k), h: lerp(p.h, q.h, k) });
    f = mix(f, FRAMES[1], a); f = mix(f, FRAMES[2], b); f = mix(f, FRAMES[3], c);
    return f;
  }
  const par = { x: 0, y: 0, tx: 0, ty: 0 };
  function placeCamera(t) {
    const f = frameAt(t);
    const fov = THREE.MathUtils.degToRad(camera.fov);
    const visH = Math.max(f.h, f.w / aspect) * 1.04;
    const dist = (visH / 2) / Math.tan(fov / 2);
    camera.position.set(f.x - dist * 0.05 + par.x * dist * 0.03, f.y - dist * 0.07 + par.y * dist * 0.025, dist);
    look.set(f.x, f.y, 0);
    camera.lookAt(look);
  }

  /* ---------- Pose the whole scene for progress t ---------- */
  let introT = 0; // seconds since the page texture arrived
  let introStart = -1;
  let hover = -1, focusIdx = -1;

  function pose(t) {
    // --- page: hero unfold, then the printer
    const tau = introT;
    const unfoldR = ease(seg(tau, 0.5, 3.0));
    const unfoldL = ease(seg(tau, 1.7, 4.6));
    page.u.uFoldR.value = lerp(Math.PI - 0.012, 0.07, unfoldR);
    page.u.uFoldL.value = lerp(Math.PI - 0.004, 0.07, unfoldL);
    const settle = 1 - ease(seg(tau, 0, 4.8));
    page.u.uBend.value = 3 + 6 * Math.sin(Math.PI * unfoldL) * 0.6;
    page.u.uCurl.value = 7 + 10 * settle;
    const toRec = ease(seg(t, 0, 0.22));
    const away = ease(seg(t, 1.0, 1.35));
    const pz = lerp(14, 6, toRec) + away * 30;
    place(page, {
      x: lerp(0, 0, toRec) + away * 40,
      y: lerp(64, 215, toRec) + away * 760,
      z: pz,
      rz: lerp(-0.022, 0, toRec) + settle * 0.04 - away * 0.05,
      ry: settle * 0.18,
      lift: lerp(26, 6, toRec) + away * 40,
      shadowDrop: 2,
      shadow: Math.max(0, 1 - settle * 1.6),
      vis: away < 1,
    });
    // which frame is printed
    const e = [0, 1, 2, 3].map((k) => ease(seg(t, 0.22 + k * 0.18, 0.22 + k * 0.18 + 0.16)));
    let frame = 'walk-02-page.png';
    if (t > 0.42 && loaded['walk-03-typed.png']) frame = 'walk-03-typed.png';
    if (t > 0.6 && loaded['walk-04-password.png']) frame = 'walk-04-password.png';
    const ptex = loaded[frame] || loaded['walk-02-page.png'];
    if (ptex) { page.u.uMap.value = ptex; page.u.uHasMap.value = 1; }
    page.u.uRedactAmt.value = frame === 'walk-04-password.png' ? eout(seg(t, 0.62, 0.74)) : 0;

    // --- redaction bar
    const barIn = eout(seg(t, 0.08, 0.24));
    const barOut = ease(seg(t, 1.0, 1.2));
    barGroup.visible = barIn > 0.001 && barOut < 1;
    barGroup.position.set(-300 + barOut * 900, BAR_Y, 10);
    barGroup.scale.set(Math.max(0.001, barIn), 1, 1);

    // --- strips: receipt push during Record, reorder during Review
    const reorder = ease(seg(t, 1.05, 1.38));
    const docIn = ease(seg(t, 1.25, 1.52));
    const exitDoc = ease(seg(t, 2.0, 2.3));
    strips.forEach((s, j) => {
      let pushed = 0;
      for (let k = j + 1; k < 4; k++) pushed += e[k];
      const recY = lerp(100, SLOT0, e[j]) - PITCH * pushed;
      const finalY = SLOT0 - PITCH * j;
      const arc = Math.sin(Math.PI * reorder);
      const y = lerp(recY, finalY, reorder);
      const x = arc * (j % 2 ? 46 : -46);
      const z = 2 + arc * 26 + docIn * 0.5;
      place(s, {
        x, y: y + exitDoc * 900, z: z + exitDoc * 30,
        rz: arc * (j % 2 ? 0.03 : -0.03) + exitDoc * 0.06,
        lift: arc * 26 + 2,
        vis: e[j] > 0.001 && exitDoc < 1,
      });
      s.u.uBend.value = lerp(2.4, 0.6, docIn);
      if (j === 2) s.u.uUseSplit.value = t < 1.0 ? 1 : 0;
      // ink: rename (step 3) and ticks
      const st = {};
      if (j === 2) st.rename = Math.round(seg(t, 1.38, 1.58) * 24) / 24;
      if (j < 3) st.tick = Math.round(seg(t, 1.66 + j * 0.06, 1.74 + j * 0.06) * 16) / 16;
      stripState(j, st);
    });

    // --- document
    place(doc, {
      x: exitDoc * 0, y: lerp(DOC_Y - 980, DOC_Y, docIn) + exitDoc * 900, z: exitDoc * 30,
      rz: lerp(0.05, 0, docIn) + exitDoc * 0.06, lift: 4, vis: docIn > 0.001 && exitDoc < 1,
    });
    const bindIn = eout(seg(t, 1.56, 1.66));
    binding.visible = bindIn > 0.001 && exitDoc < 1;
    binding.position.set(0, DOC_Y + DOC_H / 2 - 8 + exitDoc * 900, 2 + (1 - bindIn) * 90 + exitDoc * 30);
    binding.rotation.set(0, 0, exitDoc * 0.06);
    const failK = seg(t, 1.86, 1.95);
    const failOn = failK > 0.5;
    if (failOn !== docFail) { docFail = failOn; docTex.redraw(failOn); }
    stampMat.opacity = failK > 0 && exitDoc < 1 ? clamp(failK * 3) : 0;
    stamp.visible = stampMat.opacity > 0;
    const sk = eout(failK);
    stamp.position.set(150, SLOT0 - PITCH * 3 + exitDoc * 900, 6 + (1 - sk) * 70 + exitDoc * 30);
    stamp.rotation.set(0, 0, -0.1 + exitDoc * 0.06);
    stamp.scale.setScalar(lerp(1.5, 1, sk));

    // --- export sheets: stack under the document, then fan
    const autoIdx = t < 2.48 ? -1 : Math.min(4, Math.floor(seg(t, 2.48, 2.97) * 5));
    const active = hover >= 0 ? hover : focusIdx >= 0 ? focusIdx : autoIdx;
    let moving = false;
    exSheets.forEach((s, i) => {
      const f = ease(seg(t, 2.1 + i * 0.045, 2.4 + i * 0.045));
      const target = i === active && t > 2.3 ? 1 : 0;
      if (Math.abs(target - s.lift) > 0.002) moving = true;
      const k = s.lift;
      const fx = (i - 2) * 82, fy = EX_Y - Math.abs(i - 2) * 9, frz = -(i - 2) * 0.04;
      place(s, {
        x: lerp(0, fx, f),
        y: lerp(DOC_Y, fy, f) + k * 34,
        z: lerp(-24 + i * 3, i * 3, f) + k * 70,
        rz: lerp(0, frz, f) * (1 - k),
        s: 1 + k * 0.1,
        lift: 3 + f * 3 + k * 70,
        vis: t > 1.9,
      });
      s.u.uBend.value = 0.8;
      s.target = target;
    });
    return moving;
  }

  /* ---------- Render on demand ---------- */
  let tTarget = 0, tCur = 0, raf = 0, last = 0, visible = true, disposed = false;
  function invalidate() { if (!raf && visible && !disposed) raf = requestAnimationFrame(frame); }

  function frame(now) {
    raf = 0;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    last = now;
    let active = false;
    if (introStart >= 0) { introT = (now - introStart) / 1000; if (introT < 5) active = true; }
    const d = tTarget - tCur;
    if (Math.abs(d) > 0.0006) { tCur += d * (1 - Math.exp(-dt * 7)); active = true; } else tCur = tTarget;
    par.x += (par.tx - par.x) * (1 - Math.exp(-dt * 5));
    par.y += (par.ty - par.y) * (1 - Math.exp(-dt * 5));
    if (Math.abs(par.tx - par.x) + Math.abs(par.ty - par.y) > 0.002) active = true;
    exSheets.forEach((s) => { s.lift += ((s.target ?? 0) - s.lift) * (1 - Math.exp(-dt * 9)); if (Math.abs((s.target ?? 0) - s.lift) < 0.002) s.lift = s.target ?? 0; });
    beatLoads(tCur);
    const moving = pose(tCur);
    placeCamera(tCur);
    renderer.render(scene, camera);
    if (active || moving) invalidate(); else last = 0;
  }

  function beatLoads(t) {
    if (introT > 1 || t > 0.05) { want('walk-03-typed.png'); want('walk-04-password.png'); }
    if (t > 1.2 && !exportsDrawn) {
      exportsDrawn = true;
      const img = new Image();
      img.onload = () => drawExports(img);
      img.onerror = () => drawExports(null);
      img.src = IMG + 'walk-05b-screenshot.png';
    }
  }

  /* ---------- Size, visibility, pointer ---------- */
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    aspect = w / h;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    invalidate();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(stage);
  const io = new IntersectionObserver((entries) => {
    visible = entries[0].isIntersecting;
    if (visible) invalidate();
    else if (raf) { cancelAnimationFrame(raf); raf = 0; last = 0; }
  });
  io.observe(stage);

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function pick(ev) {
    if (tCur < 2.3) return -1;
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(exSheets.map((s) => s.mesh), false);
    return hits.length ? hits[0].object.userData.ex : -1;
  }
  function onMove(ev) {
    const r = stage.getBoundingClientRect();
    par.tx = ((ev.clientX - r.left) / r.width) * 2 - 1;
    par.ty = -(((ev.clientY - r.top) / r.height) * 2 - 1);
    const h = pick(ev);
    if (h !== hover) { hover = h; stage.classList.toggle('is-hover', h >= 0); }
    invalidate();
  }
  function onLeave() { par.tx = 0; par.ty = 0; if (hover !== -1) { hover = -1; stage.classList.remove('is-hover'); } invalidate(); }
  function onClick(ev) { const h = pick(ev); if (h >= 0 && links[h]) location.href = links[h]; }
  stage.addEventListener('pointermove', onMove);
  stage.addEventListener('pointerleave', onLeave);
  stage.addEventListener('click', onClick);

  function setTheme(isDark) {
    const paper = isDark ? [0.93, 0.915, 0.88] : [1.0, 0.995, 0.975];
    const light = isDark ? 0.9 : 1;
    sheets.forEach((s) => { s.u.uPaper.value.set(...paper); s.u.uLight.value = light; });
    shadowBase = isDark ? 0.55 : 0.2;
    invalidate();
  }
  setTheme(dark);

  /* ---------- Start: the hero page, then the unfold ---------- */
  resize();
  const first = await want('walk-02-page.png');
  if (first) { page.u.uMap.value = first; page.u.uHasMap.value = 1; }
  tTarget = tCur = clamp(initial, 0, 3);
  if (tTarget > 0.05) introT = 99; else introStart = performance.now();
  invalidate();

  return {
    setProgress(t) {
      if (disposed) return;
      if (introStart < 0 && t > 0.05) introT = 99;
      tTarget = clamp(t, 0, 3);
      invalidate();
    },
    feature(i) { focusIdx = i; invalidate(); },
    setTheme,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect(); io.disconnect();
      stage.removeEventListener('pointermove', onMove);
      stage.removeEventListener('pointerleave', onLeave);
      stage.removeEventListener('click', onClick);
      stage.classList.remove('is-hover');
      disposables.forEach((o) => o.dispose && o.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      // A lost context can't be reused; give a later start a fresh canvas.
      canvas.replaceWith(canvas.cloneNode(false));
    },
  };
}
