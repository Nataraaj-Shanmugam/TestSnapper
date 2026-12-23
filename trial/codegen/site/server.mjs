/**
 * The trial's own web shop: several pages, a sign-in, a hover menu, repeated
 * buttons, ids that change on every load, late rendering, a toast that covers
 * a button, a card field in another site's iframe, a confirm box and an
 * invoice that opens in a new tab. No dependencies.
 *   shop:    http://localhost:4173   card frame: http://127.0.0.1:4174
 * SITE_MUTATE=total shows a wrong order total (to prove the check can fail).
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PASSWORD = process.env.TS_PASSWORD || 'trial-only';
const orders = new Map();
const rnd = () => Math.random().toString(36).slice(2, 9);

const PRODUCTS = [
  { id: 'trail-boots', cat: 'footwear', name: 'Trail boots', price: 4299 },
  { id: 'rain-shell', cat: 'jackets', name: 'Rain shell', price: 3499 },
  { id: 'down-jacket', cat: 'jackets', name: 'Down jacket', price: 7999 },
  { id: 'fleece', cat: 'jackets', name: 'Fleece pullover', price: 1899 },
];
const inr = (n) => '\u20b9' + n.toLocaleString('en-IN') + '.00';

const layout = (title, body, user) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>
body{font:16px system-ui;margin:0}header{display:flex;gap:24px;padding:16px 24px;border-bottom:1px solid #ccc;align-items:center}
main{padding:24px;max-width:960px}.menu{position:relative}.menu ul{display:none;position:absolute;top:100%;left:0;background:#fff;border:1px solid #ccc;margin:0;padding:8px;list-style:none;min-width:160px;z-index:5}
.menu:hover ul{display:block}.menu li a{display:block;padding:8px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.card{border:1px solid #ddd;padding:16px}
.toast{position:fixed;inset:0 0 auto 0;height:72px;background:#234;color:#fff;padding:24px;z-index:9}.big{text-transform:uppercase}
label{display:block;margin:12px 0}</style></head><body><header><a href="/">Ridgeline</a>
<div class="menu"><button type="button" aria-haspopup="true">Shop</button><ul><li><a href="/c/footwear">Footwear</a></li><li><a href="/c/jackets">Jackets</a></li></ul></div>
<a href="/cart" id="cart-${rnd()}">Cart</a><span>${user ? 'Hello, Asha' : '<a href="/login">Sign in</a>'}</span></header><main>${body}</main></body></html>`;

const loginPage = (bad) => layout('Sign in', `<h1>Sign in</h1>${bad ? '<p role="alert">Wrong email or password</p>' : ''}
<form method="post" action="/login"><label>Email <input type="email" name="email" autocomplete="username"></label>
<label>Password <input type="password" name="password" autocomplete="current-password"></label><button type="submit">Sign in</button></form>`);

const categoryPage = (cat, user) => layout(cat, `<h1 class="big">${cat}</h1><div id="list" class="grid" aria-busy="true">Loading</div><script>
setTimeout(() => { const items = ${JSON.stringify(PRODUCTS.filter((p) => p.cat === cat))};
document.getElementById('list').innerHTML = items.map((p) => '<article class="card"><h3>' + p.name + '</h3><p>\u20b9' + p.price.toLocaleString('en-IN') + '.00</p><a href="/p/' + p.id + '">Details</a> <button type="button" id="b' + Math.random().toString(36).slice(2, 9) + '" data-p="' + p.id + '">Add to cart</button></article>').join('');
document.querySelectorAll('[data-p]').forEach((b) => b.addEventListener('click', () => { const c = JSON.parse(localStorage.cart || '{}'); c[b.dataset.p] = (c[b.dataset.p] || 0) + 1; localStorage.cart = JSON.stringify(c);
const t = document.createElement('div'); t.className = 'toast'; t.textContent = 'Added to your cart'; document.body.append(t); setTimeout(() => t.remove(), 1500); })); }, 700);</script>`, user);

const cartPage = (user) => layout('Cart', `<h1>Your cart</h1><div id="rows"></div><p>Total <strong data-testid="cart-total">...</strong></p>
<button type="button" id="go" disabled>Continue to payment</button><script>
const P = ${JSON.stringify(PRODUCTS)}; const inr = (n) => '\u20b9' + n.toLocaleString('en-IN') + '.00';
function draw() { const c = JSON.parse(localStorage.cart || '{}'); let sum = 0;
document.getElementById('rows').innerHTML = Object.keys(c).map((id) => { const p = P.find((x) => x.id === id); sum += p.price * c[id];
return '<div class="card"><h3>' + p.name + '</h3><label>Quantity <select name="qty-' + id + '">' + [1, 2, 3].map((n) => '<option' + (n === c[id] ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label></div>'; }).join('');
document.querySelector('[data-testid=cart-total]').textContent = inr(sum); document.getElementById('go').disabled = !sum;
document.querySelectorAll('select').forEach((s) => s.addEventListener('change', () => { const c2 = JSON.parse(localStorage.cart); c2[s.name.slice(4)] = +s.value; localStorage.cart = JSON.stringify(c2); setTimeout(draw, 400); })); }
setTimeout(draw, 300); document.getElementById('go').addEventListener('click', () => { location.href = '/checkout'; });</script>`, user);

const checkoutPage = (user) => layout('Payment', `<h1>Payment</h1><label>Delivery note <textarea name="note"></textarea></label>
<label><input type="checkbox" name="gift"> Wrap it as a gift</label>
<iframe title="Card details" src="http://127.0.0.1:4174/frame" width="420" height="140"></iframe>
<p><button type="button" id="place" disabled>Place order</button></p><script>
addEventListener('message', (e) => { if (e.data === 'card-ok') document.getElementById('place').disabled = false; });
document.getElementById('place').addEventListener('click', async () => { if (!confirm('Place this order?')) return;
const r = await fetch('/api/order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cart: JSON.parse(localStorage.cart || '{}'), gift: document.querySelector('[name=gift]').checked }) });
const { id } = await r.json(); localStorage.removeItem('cart'); location.href = '/order/' + id; });</script>`, user);

const orderPage = (o, user) => layout('Order placed', `<h1>Thank you, Asha</h1><p>Order <span>${o.id}</span></p>
<p>Paid <strong data-testid="order-total">${inr(process.env.SITE_MUTATE === 'total' ? 0 : o.total)}</strong></p>
<p>${o.gift ? 'Gift wrap included' : 'No gift wrap'}</p><a href="/invoice/${o.id}" target="_blank" rel="noopener">Open invoice</a>`, user);

const frame = `<!doctype html><html><body><label>Card number <input name="cardnumber" autocomplete="cc-number" inputmode="numeric"></label>
<script>document.querySelector('input').addEventListener('input', (e) => { if (e.target.value.replace(/\\D/g, '').length >= 12) parent.postMessage('card-ok', '*'); });</script></body></html>`;

const read = (req) => new Promise((ok) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => ok(b)); });

const shop = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const user = /(?:^|; )sid=ok/.test(req.headers.cookie || '');
  const html = (body, code = 200) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' }); res.end(body); };
  const go = (to, extra = {}) => { res.writeHead(303, { location: to, ...extra }); res.end(); };
  if (url.pathname.startsWith('/practice')) return html(readFileSync(fileURLToPath(new URL('./practice.html', import.meta.url)), 'utf8').replaceAll('__RND__', rnd()));
  if (url.pathname === '/login' && req.method === 'POST') {
    const f = new URLSearchParams(await read(req));
    return f.get('email') && f.get('password') === PASSWORD ? go('/', { 'set-cookie': 'sid=ok; Path=/' }) : html(loginPage(true), 401);
  }
  if (url.pathname === '/login') return html(loginPage());
  if (url.pathname === '/') return html(layout('Ridgeline', `<h1>${user ? 'Welcome back' : 'Welcome'}</h1><p>Outdoor gear for wet places.</p>`, user));
  if (url.pathname.startsWith('/c/')) return html(categoryPage(url.pathname.slice(3), user));
  if (url.pathname === '/cart') return html(cartPage(user));
  if (url.pathname === '/checkout') return user ? html(checkoutPage(user)) : go('/login?next=/checkout');
  if (url.pathname === '/api/order' && req.method === 'POST') {
    const { cart, gift } = JSON.parse(await read(req));
    const o = { id: 'R' + Math.floor(1e6 + Math.random() * 9e6), gift, total: Object.entries(cart).reduce((s, [id, n]) => s + PRODUCTS.find((p) => p.id === id).price * n, 0) };
    orders.set(o.id, o);
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ id: o.id }));
  }
  const m = url.pathname.match(/^\/(order|invoice)\/(\w+)$/);
  if (m && orders.has(m[2])) {
    const o = orders.get(m[2]);
    return html(m[1] === 'order' ? orderPage(o, user) : layout('Invoice', `<h1>Tax invoice</h1><p>${o.id}</p><p>${inr(o.total)}</p>`, user));
  }
  return html(layout('Not found', '<h1>Not found</h1>', user), 404);
});
const pay = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(frame); });

shop.listen(4173, () => console.log('shop on http://localhost:4173'));
pay.listen(4174, '127.0.0.1', () => console.log('card frame on http://127.0.0.1:4174'));
