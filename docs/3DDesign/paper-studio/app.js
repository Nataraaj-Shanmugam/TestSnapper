import { BEATS, beatAt } from './timeline.js';

const root = document.documentElement;
const darkMq = matchMedia('(prefers-color-scheme: dark)');

/* ---------- Theme: system -> light -> dark ---------- */
const themeBtn = document.getElementById('theme');
const themeLabel = themeBtn.querySelector('.theme-label');
const themeName = () => root.getAttribute('data-theme') || 'system';
export const isDark = () => themeName() === 'dark' || (themeName() === 'system' && darkMq.matches);
function showTheme() {
  const n = themeName();
  const label = n[0].toUpperCase() + n.slice(1);
  themeLabel.textContent = label;
  themeBtn.setAttribute('aria-label', 'Theme: ' + label + '. Change theme');
}
themeBtn.addEventListener('click', () => {
  const next = { system: 'light', light: 'dark', dark: 'system' }[themeName()];
  if (next === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', next);
  try { if (next === 'system') localStorage.removeItem('ps-theme'); else localStorage.setItem('ps-theme', next); } catch (e) { /* storage blocked */ }
  showTheme();
  scene?.setTheme(isDark());
});
darkMq.addEventListener('change', () => scene?.setTheme(isDark()));
showTheme();

/* ---------- Story: captions and beat navigation ---------- */
const story = document.getElementById('story');
const beatEls = new Map([...document.querySelectorAll('.beat')].map((el) => [el.dataset.beat, el]));
const navLinks = [...document.querySelectorAll('.beat-nav a')];
let scene = null;
let current = null;

function storyProgress() {
  const r = story.getBoundingClientRect();
  const range = story.offsetHeight - innerHeight;
  return range > 0 ? Math.min(1, Math.max(0, -r.top / range)) : 0;
}
function setActive(id) {
  if (id === current) return;
  current = id;
  beatEls.forEach((el, key) => el.classList.toggle('is-active', key === id));
  navLinks.forEach((a) => (a.dataset.go === id ? a.setAttribute('aria-current', 'step') : a.removeAttribute('aria-current')));
}
function scrollToProgress(p, smooth) {
  const top = story.getBoundingClientRect().top + scrollY + p * (story.offsetHeight - innerHeight);
  scrollTo({ top: Math.ceil(top), behavior: smooth ? 'smooth' : 'auto' });
}

function onScroll() {
  if (!root.classList.contains('has-3d')) return;
  const p = storyProgress();
  setActive(beatAt(p).id);
  scene?.setProgress(p);
}
addEventListener('scroll', onScroll, { passive: true });

navLinks.forEach((a) => a.addEventListener('click', (e) => {
  if (!root.classList.contains('has-3d')) return; // static layout: plain anchor jump
  e.preventDefault();
  const b = BEATS.find((x) => x.id === a.dataset.go);
  scrollToProgress(b.go, true);
  setActive(b.id);
}));
// Tabbing into a caption that isn't showing brings its beat into view.
document.querySelectorAll('.beat').forEach((el) => el.addEventListener('focusin', () => {
  if (!root.classList.contains('has-3d') || el.classList.contains('is-active')) return;
  const b = BEATS.find((x) => x.id === el.dataset.beat);
  scrollToProgress(b.go, false);
  setActive(b.id);
}));

// Static layout: mark the beat in view.
const io = new IntersectionObserver((entries) => {
  if (root.classList.contains('has-3d')) return;
  entries.forEach((en) => { if (en.isIntersecting) setActive(en.target.dataset.beat); });
}, { rootMargin: '-45% 0px -50% 0px' });
beatEls.forEach((el) => io.observe(el));

/* ---------- 3D: desktop, WebGL2, no reduced motion. Otherwise the stills stay. ---------- */
const eligible = () => innerWidth > 860 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
function fallback() {
  scene?.dispose();
  scene = null;
  root.classList.remove('has-3d', 'scene-ready');
  current = null;
}
async function start() {
  try {
    const mod = await import('./scene.js');
    if (!root.classList.contains('has-3d')) return;
    scene = await mod.createScene({
      canvas: document.getElementById('scene'),
      stage: document.getElementById('stage'),
      dark: isDark(),
      progress: storyProgress(),
    });
    root.classList.add('scene-ready');
    window.__paperStudio = scene; // lets the verification script jump between beats
    onScroll();
  } catch (err) {
    console.warn('3D scene unavailable, showing the stills instead.', err);
    fallback();
  }
}
if (root.classList.contains('has-3d')) { setActive('hero'); start(); }

let resizeTimer = 0;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (root.classList.contains('has-3d') && !eligible()) fallback();
  }, 150);
});
addEventListener('pagehide', () => scene?.dispose());
