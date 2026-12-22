// Food orders nobody has taken yet (owner 10/12): a red band at the top of the reception and a sound that cannot be
// switched off and rings faster the longer the order waits — under 1 min now and then, after 1 min more often,
// after 5 min very often, after 10 min almost without a break. It stops when somebody taps "I take it" in the
// Staff App, or the POS says the order is done / cancelled. The band is not a button: nothing to click away.
// The list comes from 38.Orders.gs (ord_open), which reads the Staff App every 10 s for all the screens.
// Owner 22/12: the desk also takes the staff app's work here (panel at the bottom right, buttons): bar orders ("I take
// it", rings like the band until somebody takes it), orders ready to serve ("I serve it", one tap, the tables on the
// way are cleared) and table rounds (take, then done). Done in the Staff App as this receptionist: it counts for them
// there, and it leaves every other screen (staff phones, the POS banner). Kitchen orders stay in the band only.
import { api } from './api.js';
import { tokenFor } from './auth.js';
import { notifyOnce } from './gearcore.js';

const POLL_MS = 15000;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const dayOf = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Makassar' });
/** "at 13:49" today, "yesterday 21/12 at 13:49" the day before, else "Mon 21/12 at 13:49" (hostel time). */
export function backAt(iso, now = Date.now()) {
  const t = new Date(iso);
  const hm = t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Makassar' });
  if (dayOf(t) === dayOf(now)) return 'at ' + hm;
  const dm = t.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', timeZone: 'Asia/Makassar' });
  if (dayOf(t) === dayOf(now - 86400000)) return `yesterday ${dm} at ${hm}`;
  return t.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'Asia/Makassar' }) + ` ${dm} at ${hm}`;
}

/** How hard to ring for an order that waited `sec` seconds: every `every` ms, `beeps` beeps. Pure (tests). */
export function ringLevel(sec) {
  if (sec >= 600) return { level: 3, every: 1200, beeps: 2, name: 'over 10 min' };
  if (sec >= 300) return { level: 2, every: 3000, beeps: 4, name: 'over 5 min' };
  if (sec >= 60) return { level: 1, every: 8000, beeps: 3, name: 'over 1 min' };
  return { level: 0, every: 20000, beeps: 2, name: 'new' };
}
export const waitLabel = sec => sec < 60 ? 'just now' : `${Math.floor(sec / 60)} min`;

let state = { orders: [], fetchedAt: 0, error: '', on: false, desk: null, billQueue: [] };
let deskMsg = '', deskBusy = '', lastDeskHtml = '', knownDesk = new Set(), noBuy = '';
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

const mine = (x, ui) => !!(ui.user && x.byUser && x.byUser === String(ui.user.username || '').toLowerCase());
/** What the desk can do now (pure on the state; tests). */
export function deskItems(desk, username) {
  if (!desk) return [];
  const me = String(username || '').toLowerCase();
  const out = [];
  for (const o of desk.bar || []) out.push({ key: 'order:' + o.id, kind: 'order', act: 'take', id: o.id, icon: '🍹', what: 'Bar order', place: o.place, label: o.label, wait: o.waitSeconds, ring: true });
  for (const o of desk.taken || []) if (o.station === 'bar' && o.byUser === me) out.push({ key: 'mine:' + o.id, kind: 'order', act: 'done', id: o.id, icon: '🍹', what: 'Your bar order', place: o.place, label: o.label });
  for (const o of desk.serve || []) out.push({ key: 'serve:' + o.id, kind: 'serve', act: 'take', id: o.id, icon: '🛎', what: 'Ready to serve', place: o.place, label: o.label, wait: o.waitSeconds, clear: (o.clear || []).filter(p => p && p !== o.place) });
  for (const r of desk.rounds || []) {
    if (r.byUser && r.byUser !== me) continue;
    const what = r.kind === 'family' ? 'Clear the Family Dinner' : 'Table round: plates and glasses';
    out.push({ key: 'round:' + r.id + (r.byUser ? ':mine' : ''), kind: 'round', act: r.byUser ? 'done' : 'take', id: r.id, icon: '🧹', what: r.byUser ? 'Your ' + what.toLowerCase() : what, label: (r.places || []).join(' · ') });
  }
  // Owner 22/12: shopping on Gili Meno finished (task stopped) and no expense photographed since: the bill must be noted.
  for (const b of desk.buys || []) {
    // Owner 22/12: a shopping of the day before said "back at 13:49" with no day, and looked like a time to come.
    const back = b.finishedAt ? backAt(b.finishedAt) : '';
    out.push({ key: 'buy:' + b.id, kind: 'buy', act: 'bill', id: b.id, icon: '🧾', what: 'Photograph the bill · Foto notanya',
      label: `${b.byName || 'Somebody'} bought something on Gili Meno${back ? ` (back ${back})` : ''}: Expenses › 📷 photo of the bill.` });
  }
  return out;
}
const BTN = { 'order:take': 'I take it · Ambil', 'order:done': 'Done · Selesai', 'serve:take': 'I serve it · Saya antar', 'round:take': 'I go · Ambil', 'round:done': 'Done · Selesai' };
function panel() {
  let el = document.getElementById('deskpanel');
  if (!el) {
    el = document.createElement('div');
    el.id = 'deskpanel';
    document.body.appendChild(el);
    const st = document.createElement('style');
    st.textContent = `#deskpanel{position:fixed;right:12px;bottom:12px;z-index:2147482990;width:min(380px,calc(100vw - 24px));max-height:60vh;overflow:auto;background:#fff;color:#1f2937;border:2px solid #7c3aed;border-radius:14px;box-shadow:0 8px 28px rgba(0,0,0,.3);font:14px/1.35 system-ui,sans-serif;display:none}
#deskpanel .dh{background:#7c3aed;color:#fff;font-weight:700;padding:7px 12px;position:sticky;top:0}
#deskpanel .di{padding:8px 12px;border-top:1px solid #ede9fe}#deskpanel .di.ring{background:#fef3c7}
#deskpanel .dw{font-weight:700}#deskpanel .dl{display:block}#deskpanel .dc{display:block;font-size:12px;color:#6b7280}
#deskpanel button{margin-top:6px;width:100%;padding:9px;border:0;border-radius:10px;background:#7c3aed;color:#fff;font:700 15px system-ui,sans-serif;cursor:pointer}
#deskpanel button.done{background:#059669}#deskpanel button:disabled{opacity:.6}
#deskpanel .dm{padding:6px 12px;color:#b91c1c;font-size:13px}`;
    document.head.appendChild(st);
    el.addEventListener('click', ev => {
      if (ev.target.closest('button[data-openexp]')) {
        const t = document.querySelector('nav [data-tab="expenses"]');
        if (t) t.click(); else { deskMsg = 'Open your shift first, then Expenses.'; drawDesk(); setTimeout(() => { deskMsg = ''; drawDesk(); }, 8000); }
        return;
      }
      const nb = ev.target.closest('button[data-nobuy]');
      if (nb) { noBuy = nb.dataset.nobuy; lastDeskHtml = ''; drawDesk(); const i = document.getElementById('nobuy'); if (i) i.focus(); return; }
      if (ev.target.closest('button[data-nobuy-back]')) { noBuy = ''; lastDeskHtml = ''; drawDesk(); return; }
      const ok = ev.target.closest('button[data-nobuy-ok]');
      if (ok) {
        const why = ((document.getElementById('nobuy') || {}).value || '').trim();
        if (why.length < 3) { deskMsg = 'Write why nothing was bought · Tulis alasannya'; lastDeskHtml = ''; drawDesk(); setTimeout(() => { deskMsg = ''; lastDeskHtml = ''; drawDesk(); }, 6000); return; }
        deskAct('done', 'buy', ok.dataset.nobuyOk, why).then(() => { noBuy = ''; });
        return;
      }
      const b = ev.target.closest('button[data-desk]');
      if (b) deskAct(b.dataset.act, b.dataset.kind, b.dataset.id);
    });
  }
  return el;
}
// The bill card: open Expenses now (the card leaves by itself once the expense with its photo is written),
// back in 20 min on every screen, or nothing to note (no bill / nothing for the stock).
function billButtons(x) {
  const busy = deskBusy === x.key ? ' disabled' : '';
  if (noBuy === x.id) return `<label class="dc" for="nobuy">Why nothing was bought? · Kenapa tidak jadi beli?</label>` +
    `<input id="nobuy" maxlength="200" style="width:100%;margin-top:4px;padding:8px;border:1px solid #c4b5fd;border-radius:8px;font:14px system-ui" placeholder="e.g. the shop had none · toko tidak ada">` +
    `<div style="display:flex;gap:6px"><button type="button" data-nobuy-ok="${esc(x.id)}" class="done"${busy}>Save · Simpan</button>` +
    `<button type="button" data-nobuy-back style="background:#9ca3af">Back · Kembali</button></div>`;
  return `<button type="button" data-openexp${busy}>📷 Note it now · Catat sekarang</button>` +
    `<div style="display:flex;gap:6px"><button type="button" data-desk data-act="later" data-kind="buy" data-id="${esc(x.id)}" style="background:#6b7280"${busy}>Later (20 min) · Nanti</button>` +
    `<button type="button" data-nobuy="${esc(x.id)}" style="background:#9ca3af"${busy}>Nothing bought · Tidak jadi beli</button></div>`;
}
function drawDesk() {
  const ui = getUi();
  const el = panel();
  const items = ui.user ? deskItems(state.desk, ui.user.username) : [];
  if (!items.length && !deskMsg) { if (el.style.display !== 'none') { el.style.display = 'none'; lastDeskHtml = ''; } return; }
  const age = s => s == null ? '' : ` · ${esc(waitLabel(s + Math.round((Date.now() - state.fetchedAt) / 1000)))}`;
  const html = `<div class="dh">For the desk · Untuk resepsionis (${items.length})</div>` +
    (deskMsg ? `<div class="dm">${esc(deskMsg)}</div>` : '') +
    items.map(x => `<div class="di${x.ring ? ' ring' : ''}"><span class="dw">${x.icon} ${esc(x.what)}${age(x.wait)}</span>` +
      `<span class="dl">${x.place ? esc(x.place) + ': ' : ''}${esc(x.label)}</span>` +
      (x.clear && x.clear.length ? `<span class="dc">On the way, clear: ${esc(x.clear.join(', '))}</span>` : '') +
      (x.kind === 'buy' ? billButtons(x) :
      `<button type="button" data-desk data-act="${x.act}" data-kind="${x.kind}" data-id="${esc(x.id)}" class="${x.act === 'done' ? 'done' : ''}"${deskBusy === x.key ? ' disabled' : ''}>${deskBusy === x.key ? '…' : BTN[x.kind + ':' + x.act]}</button>`) + '</div>').join('');
  // Never redraw under somebody typing the reason of "nothing bought" (the text would be lost).
  if (html !== lastDeskHtml && !(document.activeElement && document.activeElement.id === 'nobuy')) { el.innerHTML = html; lastDeskHtml = html; }
  el.style.display = 'block';
}
async function deskAct(act, kind, id, note) {
  const ui = getUi();
  if (!ui.user || deskBusy) return;
  deskBusy = kind === 'buy' ? 'buy:' + id : (act === 'done' ? (kind === 'round' ? 'round:' + id + ':mine' : 'mine:' + id) : kind + ':' + id);
  deskMsg = '';
  drawDesk();
  try {
    await api(act === 'done' ? 'ord_done' : act === 'later' ? 'ord_later' : 'ord_take', { token: await tokenFor(ui.user.username), kind, id, ...(note ? { note } : {}) }, 20000);
  } catch (e) {
    deskMsg = e.network ? 'No Internet: try again.' : (e.message || 'Not possible');
    setTimeout(() => { deskMsg = ''; drawDesk(); }, 8000);
  } finally {
    deskBusy = '';
    await poll(true);
  }
}

function draw() {
  drawDesk();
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
  // Owner 22/12: the bar orders nobody took ring like the kitchen's (the oldest of all decides how hard).
  const waiting = ui.user ? [...state.orders, ...((state.desk && state.desk.bar) || [])] : [];
  if (!waiting.length) return;
  const lv = ringLevel(Math.max(...waiting.map(ageOf)));
  if (Date.now() - lastRing >= lv.every) ring(lv);
}

async function poll(force) {
  const ui = getUi();
  if ((polling && !force) || !ui.user || ui.user.role === 'gear' || ui.user.role === 'maintenance') {
    if (!ui.user && (state.orders.length || state.desk)) { state = { orders: [], fetchedAt: 0, error: '', on: false, desk: null }; draw(); }
    return;
  }
  polling = true;
  try {
    const r = await api('ord_open', { token: await tokenFor(ui.user.username) }, 20000);
    const o = r.orders || { on: false, orders: [] };
    const fresh = (o.orders || []).filter(x => !known.has(x.id));
    state = { orders: o.orders || [], fetchedAt: Date.now(), error: o.error || '', on: !!o.on, desk: o.desk || null, billQueue: o.billQueue || [] };
    known = new Set(state.orders.map(x => x.id));
    if (fresh.length) {
      lastRing = 0;   // a new order rings at once
      for (const x of fresh) notifyOnce('ord:' + x.id, '🍳 Food order waiting', `${x.place ? x.place + ': ' : ''}${x.label}`.slice(0, 180), './');
    }
    // Owner 22/12: something new for the desk (a bar order, a serving, a table round) rings once at once;
    // the bar orders then keep ringing (tick) until somebody takes them.
    const items = deskItems(state.desk, ui.user.username).filter(x => x.act === 'take' || x.act === 'bill');
    const freshDesk = items.filter(x => !knownDesk.has(x.key));
    knownDesk = new Set(items.map(x => x.key));
    if (freshDesk.length) {
      if (freshDesk.some(x => x.ring)) lastRing = 0; else ring({ level: 0, beeps: 2 });
      for (const x of freshDesk) notifyOnce('desk:' + x.key, `${x.icon} ${x.what}`, `${x.place ? x.place + ': ' : ''}${x.label}`.slice(0, 180), './');
    }
  } catch (e) {
    if (e.code === 'unknown_action') state = { orders: [], fetchedAt: Date.now(), error: '', on: false, desk: null };   // server not updated yet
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
/** Owner 22/12: bills of shopping on Gili Meno still to note (Later included): the shift cannot close before. */
export function billsDue() { return ((state.desk && state.desk.billsDue) || []).slice(); }
/** Owner 22/12: bills photographed and not checked yet on the computer (they hold the shift close too). */
export function billQueue() { return (state.billQueue || []).slice(); }
// For the browser tests: the state as the screen sees it.
export const _orders = { state: () => state, ring: () => lastRing, poll };
