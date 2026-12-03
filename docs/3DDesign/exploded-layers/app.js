// Page logic: theme, beat captions and navigation, and the gate that loads the 3D scene.
// Without the scene (narrow, reduced motion, no WebGL2, or the module fails) the stills stay.

const root = document.documentElement;
const darkMq = matchMedia('(prefers-color-scheme: dark)');

/* ---------- Beats: where each one sits on the story's scroll progress (0..1) ---------- */
export const BEATS = [
  { id: 'hero', from: 0, go: 0 },
  { id: 'record', from: 0.05, go: 0.4 },
  { id: 'review', from: 0.47, go: 0.725 },
  { id: 'export', from: 0.745, go: 0.97 },
];
const beatAt = (p) => [...BEATS].reverse().find((b) => p >= b.from) || BEATS[0];

/* ---------- Theme: system -> light -> dark ---------- */
const themeBtn = document.getElementById('theme');
const themeLabel = themeBtn.querySelector('.theme-label');
const themeName = () => root.getAttribute('data-theme') || 'system';
const isDark = () => themeName() === 'dark' || (themeName() === 'system' && darkMq.matches);
function showTheme() {
  const n = themeName();
  const label = n[0].toUpperCase() + n.slice(1);
  themeLabel.textContent = label;
  themeBtn.setAttribute('aria-label', 'Theme: ' + label + '. Change theme');
}
themeBtn.addEventListener('click', () => {
  const next = { system: 'light', light: 'dark', dark: 'system' }[themeName()];
  if (next === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', next);
  try { if (next === 'system') localStorage.removeItem('el-theme'); else localStorage.setItem('el-theme', next); } catch (e) { /* storage blocked */ }
  showTheme();
  scene?.setTheme();
});
darkMq.addEventListener('change', () => scene?.setTheme());
showTheme();

/* ---------- Story ---------- */
const story = document.getElementById('story');
const beatEls = new Map([...document.querySelectorAll('.beat')].map((el) => [el.dataset.beat, el]));
const navLinks = [...document.querySelectorAll('.beat-nav a')];
let scene = null;
let current = null;
const has3d = () => root.classList.contains('has-3d');

function storyProgress() {
  // The pin sticks below the header, so the scroll range is the story minus the pinned height.
  const head = document.querySelector('.site-header').offsetHeight;
  const r = story.getBoundingClientRect();
  const range = story.offsetHeight - (innerHeight - head);
  return range > 0 ? Math.min(1, Math.max(0, (head - r.top) / range)) : 0;
}
function setActive(id) {
  if (id === current) return;
  current = id;
  beatEls.forEach((el, key) => el.classList.toggle('is-active', key === id));
  navLinks.forEach((a) => (a.dataset.go === id ? a.setAttribute('aria-current', 'step') : a.removeAttribute('aria-current')));
}
function scrollToProgress(p, smooth) {
  const head = document.querySelector('.site-header').offsetHeight;
  const top = story.getBoundingClientRect().top + scrollY - head + p * (story.offsetHeight - (innerHeight - head));
  scrollTo({ top: Math.ceil(top), behavior: smooth ? 'smooth' : 'auto' });
}
function onScroll() {
  if (!has3d()) return;
  const p = storyProgress();
  setActive(beatAt(p).id);
  scene?.setProgress(p);
}
addEventListener('scroll', onScroll, { passive: true });

navLinks.forEach((a) => a.addEventListener('click', (e) => {
  if (!has3d()) return; // static layout: the anchor jump is enough
  e.preventDefault();
  const b = BEATS.find((x) => x.id === a.dataset.go);
  scrollToProgress(b.go, true);
  setActive(b.id);
}));
// Tabbing into a caption that isn't showing brings its beat into view.
beatEls.forEach((el) => el.addEventListener('focusin', () => {
  if (!has3d() || el.classList.contains('is-active')) return;
  const b = BEATS.find((x) => x.id === el.dataset.beat);
  scrollToProgress(b.go, false);
  setActive(b.id);
}));

// Static layout: mark the beat in view.
const io = new IntersectionObserver((entries) => {
  if (has3d()) return;
  entries.forEach((en) => { if (en.isIntersecting) setActive(en.target.dataset.beat); });
}, { rootMargin: '-40% 0px -55% 0px' });
beatEls.forEach((el) => io.observe(el));
setActive('hero');

/* ---------- 3D ---------- */
const eligible = () => innerWidth > 860 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
function fallback() {
  scene?.dispose();
  scene = null;
  root.classList.remove('has-3d', 'scene-ready');
  current = null;
  setActive('hero');
}
async function start() {
  try {
    const mod = await import('./scene.js');
    if (!has3d()) return;
    scene = await mod.createScene({
      canvas: document.getElementById('scene'),
      host: document.getElementById('pin'),
      progress: storyProgress(),
    });
    root.classList.add('scene-ready');
    window.__explodedLayers = { scene, BEATS, scrollToProgress }; // used by the verification script
    onScroll();
  } catch (err) {
    console.warn('3D scene unavailable, showing the stills instead.', err);
    fallback();
  }
}
if (has3d()) start();

let resizeTimer = 0;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (has3d() && !eligible()) fallback(); }, 150);
});
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => { if (e.matches && has3d()) fallback(); });
addEventListener('pagehide', () => scene?.dispose());
