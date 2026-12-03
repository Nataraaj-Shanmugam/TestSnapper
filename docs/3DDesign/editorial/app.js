// Editorial paper: theme, beat index, scroll progress and the 3D gate.
const root = document.documentElement;
const mqWide = matchMedia('(min-width: 861px)');
const mqMotion = matchMedia('(prefers-reduced-motion: reduce)');
const mqDark = matchMedia('(prefers-color-scheme: dark)');

/* ---------- Theme ---------- */
const themeBtn = document.querySelector('.theme');
const isDark = () => (root.getAttribute('data-theme') || (mqDark.matches ? 'dark' : 'light')) === 'dark';
function syncThemeButton() {
  themeBtn.setAttribute('aria-label', isDark() ? 'Switch to light theme' : 'Switch to dark theme');
}
themeBtn.addEventListener('click', () => {
  const next = isDark() ? 'light' : 'dark';
  root.setAttribute('data-theme', next);
  try { localStorage.setItem('ts-ed-theme', next); } catch (e) { /* storage blocked */ }
  syncThemeButton();
  scene?.setTheme(isDark());
});
mqDark.addEventListener('change', () => { syncThemeButton(); scene?.setTheme(isDark()); });
syncThemeButton();

/* ---------- Beats and scroll progress ---------- */
const beats = [...document.querySelectorAll('.beat')];
const navLinks = [...document.querySelectorAll('.index a[data-beat]')];

// Progress t runs 0..3. Beat i (1..3) plays while its caption scrolls from the
// lower fifth of the viewport up to its reading position; beats are 54vh apart,
// so the windows follow each other without overlap.
function progress() {
  const vh = innerHeight;
  const y = scrollY;
  let t = 0;
  for (let i = 1; i <= 3; i++) {
    const top = beats[i].getBoundingClientRect().top + y;
    const a = top - vh * 0.8;
    const b = i === 3 ? top - parseFloat(getComputedStyle(root).getPropertyValue('--head')) - 8 : top - vh * 0.26;
    t += Math.min(1, Math.max(0, (y - a) / (b - a)));
  }
  return t;
}

let current = -1;
function markCurrent() {
  const mid = innerHeight * 0.45;
  let idx = 0;
  beats.forEach((b, i) => { if (b.getBoundingClientRect().top < mid) idx = i; });
  const storyBottom = document.querySelector('.story').getBoundingClientRect().bottom;
  if (storyBottom < mid) idx = -1;
  if (idx === current) return;
  current = idx;
  beats.forEach((b, i) => b.classList.toggle('is-current', i === idx));
  navLinks.forEach((a) => {
    if (+a.dataset.beat === idx) a.setAttribute('aria-current', 'step');
    else a.removeAttribute('aria-current');
  });
}

let ticking = false;
function onScroll() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    ticking = false;
    markCurrent();
    scene?.setProgress(progress());
  });
}
addEventListener('scroll', onScroll, { passive: true });
addEventListener('resize', onScroll, { passive: true });
markCurrent();

/* ---------- Export links feature their sheet ---------- */
document.querySelectorAll('.formats a').forEach((a) => {
  const i = +a.dataset.sheet;
  a.addEventListener('mouseenter', () => scene?.feature(i));
  a.addEventListener('mouseleave', () => scene?.feature(-1));
  a.addEventListener('focus', () => scene?.feature(i));
  a.addEventListener('blur', () => scene?.feature(-1));
});

/* ---------- 3D gate ---------- */
let scene = null;
let loading = false;

function webgl2() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch (e) { return false; }
}
const wanted = () => mqWide.matches && !mqMotion.matches;

function fallback() {
  scene?.dispose();
  scene = null;
  root.classList.remove('want-3d', 'has-3d');
  markCurrent();
}

async function maybeStart() {
  if (!wanted()) { fallback(); return; }
  if (scene || loading) return;
  if (!webgl2()) { fallback(); return; }
  root.classList.add('want-3d');
  loading = true;
  try {
    const mod = await import('./scene.js');
    if (!wanted()) { loading = false; fallback(); return; }
    scene = await mod.createScene({
      canvas: document.querySelector('.paper-canvas'),
      stage: document.querySelector('.stage'),
      dark: isDark(),
      links: [...document.querySelectorAll('.formats a')].map((a) => a.href),
      initial: progress(),
    });
    root.classList.add('has-3d');
    scene.setProgress(progress());
  } catch (err) {
    // Keep the static stills; the page is complete without the scene.
    fallback();
  }
  loading = false;
  markCurrent();
}

mqWide.addEventListener('change', maybeStart);
mqMotion.addEventListener('change', maybeStart);
addEventListener('pagehide', () => { scene?.dispose(); scene = null; });
addEventListener('pageshow', (e) => { if (e.persisted) maybeStart(); });
maybeStart();
