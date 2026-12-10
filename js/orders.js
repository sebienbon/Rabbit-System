// Food orders nobody has taken yet (owner 10/12): a red band at the top of the reception and a sound that cannot be
// switched off and rings faster the longer the order waits — under 1 min now and then, after 1 min more often,
// after 5 min very often, after 10 min almost without a break. It stops when somebody taps "I take it" in the
// Staff App, or the POS says the order is done / cancelled. The band is not a button: nothing to click away.
// The list comes from 38.Orders.gs (ord_open), which reads the Staff App every 10 s for all the screens.
import { api } from './api.js';
import { tokenFor } from './auth.js';
import { notifyOnce } from './gearcore.js';

const POLL_MS = 15000;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** How hard to ring for an order that waited `sec` seconds: every `every` ms, `beeps` beeps. Pure (tests). */
export function ringLevel(sec) {
  if (sec >= 600) return { level: 3, every: 1200, beeps: 2, name: 'over 10 min' };
  if (sec >= 300) return { level: 2, every: 3000, beeps: 4, name: 'over 5 min' };
  if (sec >= 60) return { level: 1, every: 8000, beeps: 3, name: 'over 1 min' };
  return { level: 0, every: 20000, beeps: 2, name: 'new' };
}
export const waitLabel = sec => sec < 60 ? 'just now' : `${Math.floor(sec / 60)} min`;

let state = { orders: [], fetchedAt: 0, error: '', on: false };
let getUi = () => ({});
let audio = null, lastRing = 0, known = new Set(), polling = false;

// ---------- sound (Web Audio: no file to load, cannot be muted from the app) ----------
function ctx() {
  if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; } }
  return audio;
}
// A browser plays sound only after somebody touched the page once: every touch keeps the sound allowed.
['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, () => { const c = ctx(); if (c && c.state !== 'running') c.resume().catch(() => {}); }, { capture: true, passive: true }));
const soundBlocked = () => !ctx() || audio.state !== 'running';

function ring(lv) {
  const c = ctx();
  if (!c || c.state !== 'running') return;
  const loud = [0.25, 0.35, 0.5, 0.6][lv.level];
  const tones = lv.level >= 3 ? [988, 740] : lv.level === 2 ? [1046, 1046, 1046, 1318] : [880, 880, 1046];
  for (let i = 0; i < lv.beeps; i++) {
    const at = c.currentTime + i * (lv.level >= 3 ? 0.28 : 0.2);
    const o = c.createOscillator(), g = c.createGain();
    o.type = lv.level >= 2 ? 'square' : 'sine';
    o.frequency.value = tones[i % tones.length];
    o.connect(g); g.connect(c.destination);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(loud, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.17);
    o.start(at); o.stop(at + 0.19);
  }
  lastRing = Date.now();
}

// ---------- the band ----------
function band() {
  let el = document.getElementById('ordband');
  if (!el) {
    el = document.createElement('div');
    el.id = 'ordband'; el.setAttribute('role', 'alert'); el.setAttribute('aria-live', 'assertive');
    document.body.appendChild(el);
    const st = document.createElement('style');
    st.textContent = `#ordband{position:fixed;left:0;right:0;top:0;z-index:2147483000;pointer-events:none;color:#fff;font:600 15px/1.35 system-ui,sans-serif;padding:8px 14px;box-shadow:0 3px 12px rgba(0,0,0,.35);display:none}
#ordband.l0{background:#d97706}#ordband.l1{background:#ea580c}#ordband.l2{background:#dc2626}#ordband.l3{background:#b91c1c;animation:ordblink .6s steps(2) infinite}
#ordband b{font-size:17px}#ordband .ordline{display:block}#ordband .ordsub{display:block;font-weight:500;font-size:13px;opacity:.95}
@keyframes ordblink{50%{background:#7f1d1d}}`;
    document.head.appendChild(st);
  }
  return el;
}
const ageOf = o => o.waitSeconds + Math.round((Date.now() - state.fetchedAt) / 1000);

function draw() {
  const el = band();
  const ui = getUi();
  const list = ui.user ? state.orders : [];
  if (!list.length) {
    if (el.style.display !== 'none') { el.style.display = 'none'; document.body.style.paddingTop = ''; }
    return;
  }
  const oldest = Math.max(...list.map(ageOf));
  const lv = ringLevel(oldest);
  el.className = 'l' + lv.level;
  const lines = list.slice(0, 3).map(o => `<span class="ordline">🍳 <b>${esc(waitLabel(ageOf(o)))}</b> · ${o.place ? esc(o.place) + ': ' : ''}${esc(o.label)}</span>`).join('');
  const more = list.length > 3 ? `<span class="ordline">…and ${list.length - 3} more</span>` : '';
  el.innerHTML = `<span class="ordline"><b>FOOD ORDER${list.length > 1 ? 'S' : ''} WAITING (${list.length})</b> — somebody must tap “I take it” in the Staff App · <i>Ambil di Staff App</i></span>${lines}${more}` +
    (soundBlocked() ? '<span class="ordsub">🔇 Click anywhere on this screen so the alarm can ring.</span>' : '') +
    (state.error ? `<span class="ordsub">⚠ ${esc(state.error)} — the list may be late.</span>` : '');
  el.style.display = 'block';
  document.body.style.paddingTop = el.offsetHeight + 'px';
}

function tick() {
  draw();
  const ui = getUi();
  if (!ui.user || !state.orders.length) return;
  const lv = ringLevel(Math.max(...state.orders.map(ageOf)));
  if (Date.now() - lastRing >= lv.every) ring(lv);
}

async function poll() {
  const ui = getUi();
  if (polling || !ui.user || ui.user.role === 'gear' || ui.user.role === 'maintenance') {
    if (!ui.user && state.orders.length) { state = { orders: [], fetchedAt: 0, error: '', on: false }; draw(); }
    return;
  }
  polling = true;
  try {
    const r = await api('ord_open', { token: await tokenFor(ui.user.username) }, 20000);
    const o = r.orders || { on: false, orders: [] };
    const fresh = (o.orders || []).filter(x => !known.has(x.id));
    state = { orders: o.orders || [], fetchedAt: Date.now(), error: o.error || '', on: !!o.on };
    known = new Set(state.orders.map(x => x.id));
    if (fresh.length) {
      lastRing = 0;   // a new order rings at once
      for (const x of fresh) notifyOnce('ord:' + x.id, '🍳 Food order waiting', `${x.place ? x.place + ': ' : ''}${x.label}`.slice(0, 180), './');
    }
  } catch (e) {
    if (e.code === 'unknown_action') state = { orders: [], fetchedAt: Date.now(), error: '', on: false };   // server not updated yet
    else if (state.orders.length) state.error = e.network ? 'No Internet' : e.message;   // keep ringing for what we know
  } finally {
    polling = false;
    tick();
  }
}

/** Started once by app.js. */
export function startOrders(uiGetter) {
  getUi = uiGetter;
  setInterval(tick, 500);
  setInterval(poll, POLL_MS);
  setTimeout(poll, 1500);
}
// For the browser tests: the state as the screen sees it.
export const _orders = { state: () => state, ring: () => lastRing, poll };
