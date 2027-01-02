import { db } from './db.js';
import { CONFIG } from './config.js';
import { login, logout, currentUser, isRegistered, outboxOwners, cleanupTokens, tokenFor, loginWithPass } from './auth.js';
import { api } from './api.js';
import { startSync, onStatus, pushNow, pullNow, refreshNow, dismissRejected, waitingCount, sheetReachable, warnOtherOutboxes, status as syncStatus, opDetails, copyText, CLOCK_WARN_MS } from './sync.js';
import { currentShift, cashInBoxBeforeOpening, expectedCash, cashMovements, openShift, closeShift, canClose, canTakeOver, takeOverShift, pinFor, pinOk, forgottenToTell, forgottenTold, reconcile, money, parseMoney } from './shift.js';
import { renderWork, workTabs, cartBusy as saleBusy, expenseBusy, cashBusy, partnerBusy, cardBusy, renderShiftPage, cardToSettle } from './work.js';
import { barBusy } from './bar.js'; // TEMPORARY (bar cash-out)
import { gearBusy, gearAlerts } from './gear.js';
import { checkinBusy } from './checkindesk.js';
import { safeBusy } from './safe.js';
import { monthEndBanner, bindMonthEnd } from './monthend.js';
import { messagesBanner, messagesIcon, bindMessages } from './messages.js';
import { startOrders, billsDue, billQueue } from './orders.js';
import { gearView, checkDue, notifyOnce } from './gearcore.js';
import { helpMenu, tourRunning } from './tour.js';
import { startDeskTour, deskScreenName } from './tourdesk.js';
const cartBusy = ui => tourRunning() || saleBusy(ui) || expenseBusy(ui) || cashBusy(ui) || partnerBusy(ui) || cardBusy(ui) || barBusy(ui) || gearBusy(ui) || checkinBusy(ui) || safeBusy(ui) ||
  [...document.querySelectorAll('[data-menote]')].some(i => i.value.trim()); // a month-end note being typed

const $ = (sel, root = document) => root.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const time = iso => iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
const dayTime = iso => iso ? new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

// Where the bar POS runs (owner 11/11): the address set in the POS's own Options (owner), which the POS sends to the
// server and every pull brings here (sync.js → localStorage rabbitPosServer). Before that (older POS or server): the
// address this computer was given once with ?pos=http://<address>:8080 (?pos=local forgets it), else CONFIG.POS_URL.
const POS_KEY = 'rabbitPosUrl';
// Owner 13/11: the reception PC is also the bar POS. On that computer the button opens "localhost" (this computer):
// it works whatever address Windows gives the PC (.131, .161, .200…). Asked once per computer at the first press of
// "Bar POS" (localStorage rabbitPosHere yes / no); ?pos=here says yes, ?pos=ask asks again.
const POS_HERE = 'rabbitPosHere';
const posHere = () => { try { return localStorage.getItem(POS_HERE); } catch { return null; } };
let posSaved = null;
let swReg = null; // the service worker registration: asked for a new version on Refresh
(() => {
  const q = new URLSearchParams(location.search).get('pos');
  if (q === null) return;
  try {
    if (q === 'here' || q === 'ask') { q === 'here' ? localStorage.setItem(POS_HERE, 'yes') : localStorage.removeItem(POS_HERE); }
    else if (/^https?:\/\/[\w.-]+(:\d+)?\/?$/i.test(q)) { localStorage.setItem(POS_KEY, q.replace(/\/$/, '')); posSaved = q; } else localStorage.removeItem(POS_KEY);
  } catch { /* private mode */ }
  history.replaceState(null, '', location.pathname + location.hash);
})();
const posUrl = () => { if (posHere() === 'yes') return 'http://localhost:8080'; try { return localStorage.getItem('rabbitPosServer') || localStorage.getItem(POS_KEY) || CONFIG.POS_URL; } catch { return CONFIG.POS_URL; } };

const ui = { user: null, pickedUser: null, typedUser: false, closing: null, notice: null, busy: false, tab: 'sell' };
const main = () => $('#main');
let noticeShown = null; // { text, until }
function currentNotice() {
  if (ui.notice) { noticeShown = { text: ui.notice, until: Date.now() + 8000 }; ui.notice = null; setTimeout(() => { if (noticeShown && noticeShown.until <= Date.now()) main().querySelector('.notice')?.remove(); }, 8100); }
  return noticeShown && noticeShown.until > Date.now() ? noticeShown.text : null;
}

// ---------- sync strip ----------
function renderStrip(s) {
  const el = $('#sync');
  const n = s.pending;
  const ops = k => `${k} ${k === 1 ? 'operation' : 'operations'}`;
  let tone = 'ok', title, detail = '';
  if (!CONFIG.API_URL) { tone = 'warn'; title = 'Not connected to a sheet yet'; detail = 'Server address missing in config.js'; }
  else if (s.state === 'offline') { tone = 'off'; title = 'Offline'; detail = n ? `${ops(n)} kept on this computer. They will be sent when the Internet is back.` : 'You can keep working. Nothing is waiting.'; }
  else if (s.state === 'expired') { tone = 'warn'; title = 'Login needed to send'; detail = `${ops(n)} waiting. ${s.message}`; }
  else if (s.state === 'error') { tone = 'warn'; title = 'Sheet not reachable'; detail = `${s.message} Retrying automatically.`; }
  else if (s.state === 'sending' || n) { tone = 'busy'; title = 'Sending'; detail = `${ops(n)} on the way to the sheet.`; }
  else { title = 'Connected'; detail = s.lastSync ? `Everything is in the sheet. Last check ${time(s.lastSync)}.` : 'Everything is in the sheet.'; }
  el.dataset.tone = tone;
  const attn = s.rejected + (s.stuck ? 1 : 0);
  const skew = Math.abs(s.clockSkew || 0) > CLOCK_WARN_MS ? `<span class="detail warnline clockwarn">The clock of this computer is ${Math.round(Math.abs(s.clockSkew) / 60000)} min ${s.clockSkew > 0 ? 'behind' : 'ahead of'} the sheet: fix its date and time.</span>` : '';
  el.innerHTML = `<span class="dot" aria-hidden="true"></span><strong>${esc(title)}</strong><span class="detail">${esc(detail)}</span>${skew}` +
    (attn ? `<a href="#attention" class="attn">${attn} need${attn === 1 ? 's' : ''} attention</a>` : '') +
    (s.state === 'expired' && ui.user ? '<button type="button" class="ghost small relog" id="relog">Log in again to send</button>' : '');
  // After a restart during a cut, the sheet needs a password once the Internet is back:
  // logging in again keeps everything waiting on this computer and sends it.
  const relog = el.querySelector('#relog');
  if (relog) relog.onclick = async () => {
    const name = ui.user.username;
    await logout(ui.user); ui.user = null; ui.pickedUser = name; ui.typedUser = false;
    ui.notice = 'Type your password: what is waiting will be sent to the sheet.';
    render();
  };
}

// ---------- login ----------
async function renderLogin() {
  const users = ((await db.get('users')) || []).filter(u => u.role !== 'gear'); // gear staff use gear.html
  $('#who').innerHTML = '';
  // No hand-over: while operations wait here, only the person who made them can log in.
  const owner = (await outboxOwners())[0] || null;
  const waiting = owner ? await waitingCount() : 0;
  if (owner) { ui.pickedUser = owner; ui.typedUser = false; }
  const picked = ui.pickedUser;
  let body;
  if (owner) {
    const u = users.find(x => x.username === owner);
    body = `<p class="lead">Hello ${esc(u ? u.name : owner)}</p>
      <p class="phwarn waitowner">${waiting} operation${waiting === 1 ? '' : 's'} of ${esc(u ? u.name : owner)} still waiting to be sent: only ${esc(u ? u.name : owner)} can log in until ${waiting === 1 ? 'it reaches' : 'they reach'} the sheet.</p>
      <input type="hidden" id="u" value="${esc(owner)}">
      <label class="field"><span>Password</span><input id="p" type="password" autocomplete="current-password" required autofocus></label>
      <button class="primary" type="submit">Log in</button>`;
  } else if (!users.length || ui.typedUser) {
    body = `
      <label class="field"><span>Username</span><input id="u" autocomplete="username" autocapitalize="none" required></label>
      <label class="field"><span>Password</span><input id="p" type="password" autocomplete="current-password" required></label>
      <button class="primary" type="submit">Log in</button>
      ${users.length ? '<button type="button" class="link" data-act="tiles">Back to the list</button>' : ''}`;
  } else if (!picked) {
    body = `<p class="lead">Who is at the desk?</p>
      <div class="tiles">${users.map(u => `<button type="button" class="tile" data-user="${esc(u.username)}">
        <span class="initial" aria-hidden="true">${esc(u.name.slice(0, 1).toUpperCase())}</span>
        <span class="tname">${esc(u.name)}</span>${u.role !== 'staff' ? `<span class="trole">${esc(u.role)}</span>` : ''}</button>`).join('')}</div>
      <button type="button" class="link" data-act="typed">Someone else</button>`;
  } else {
    const u = users.find(x => x.username === picked);
    body = `<p class="lead">Hello ${esc(u ? u.name : picked)}</p>
      <input type="hidden" id="u" value="${esc(picked)}">
      <label class="field"><span>Password</span><input id="p" type="password" autocomplete="current-password" required autofocus></label>
      <button class="primary" type="submit">Log in</button>
      <button type="button" class="link" data-act="tiles">Not ${esc(u ? u.name : picked)}?</button>`;
  }
  const registered = await isRegistered();
  const regBox = (!registered && (ui.typedUser || !users.length || picked)) ? `<label class="check"><input type="checkbox" id="reg">
      <span>Make this the reception computer <small>Manager only. Lets the team log in here during Internet cuts.</small></span></label>` : '';
  main().innerHTML = `<form class="card login" id="loginForm" novalidate>
      <h1>Reception</h1>${body.replace('<button class="primary"', regBox + '<button class="primary"')}
      <p class="error" id="loginErr" role="alert">${esc(ui.notice || '')}</p>
    </form>`;
  ui.notice = null;
  const f = $('#loginForm');
  f.addEventListener('click', e => {
    const t = e.target.closest('[data-user],[data-act]');
    if (!t) return;
    if (t.dataset.user) ui.pickedUser = t.dataset.user;
    if (t.dataset.act === 'tiles') { ui.pickedUser = null; ui.typedUser = false; }
    if (t.dataset.act === 'typed') ui.typedUser = true;
    render();
  });
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const u = $('#u').value, p = $('#p').value;
    if (!u || !p) { $('#loginErr').textContent = 'Enter your username and password.'; return; }
    const btn = f.querySelector('button.primary');
    // Registering the reception computer is a manager's decision: ask once more.
    if ($('#reg')?.checked && btn.dataset.sure !== '1') {
      btn.dataset.sure = '1'; btn.textContent = 'Yes, make this the reception computer';
      $('#loginErr').textContent = 'This computer will keep the team’s login data for Internet cuts. Untick the box if this is not the reception computer.';
      return;
    }
    btn.disabled = true; btn.textContent = 'Checking…';
    try {
      ui.user = await login(u, p, { register: !!$('#reg')?.checked });
      ui.pickedUser = null; ui.typedUser = false;
      if (ui.user.mode === 'online') { btn.textContent = 'Loading…'; await pullNow(); await reconcile(); pushNow(); }
      render();
    } catch (err) {
      $('#loginErr').textContent = err.message;
      btn.disabled = false; btn.textContent = 'Log in'; btn.dataset.sure = '';
      $('#p').value = ''; $('#p').focus();
    }
  });
  (f.querySelector('[autofocus]') || f.querySelector('input:not([type=hidden])'))?.focus();
}

// ---------- shift ----------
function moneyField(id, label, hint = '') {
  return `<label class="field money"><span>${label}</span>
    <span class="moneybox"><span class="cur">Rp</span><input id="${id}" inputmode="numeric" autocomplete="off"></span>
    ${hint ? `<small>${hint}</small>` : ''}</label>`;
}
function bindMoney(root, onChange) {
  root.querySelectorAll('.money input').forEach(inp => inp.addEventListener('input', () => {
    const v = parseMoney(inp.value);
    inp.value = v === null ? '' : money(v);
    onChange();
  }));
}
const diffText = d => d === 0 ? 'Exact' : (d > 0 ? `${money(d)} more than expected` : `${money(-d)} missing`);
const diffTone = d => d === 0 ? 'ok' : (d > 0 ? 'more' : 'less');

// owner 30/12: the PIN field (opening a shift, or taking over a forgotten one: not to close one's own) and "Not you?". Typed in a plain text box
// drawn as dots, so Chrome never offers to save it with the password.
function pinField(user) {
  return `<div class="whoami" data-whoami><span>Logged in as <b>${esc(user.name || user.username)}</b>.</span> <button type="button" class="link" data-notme>Not you? Log out</button></div>
    <label class="field"><span>Your PIN <em>the 4 digits of the bar POS</em></span><input id="shiftPin" data-shift-pin type="text" inputmode="numeric" maxlength="4" autocomplete="off" spellcheck="false" style="-webkit-text-security:disc;text-security:disc;max-width:8em"></label>`;
}
async function checkPin(form) {
  const box = $('#shiftPin');
  if (!box) return true;
  if (await pinOk(ui.user, box.value)) return true;
  showError(form, new Error(`Wrong PIN. Type your own PIN (the bar POS one). Not ${ui.user.name || ui.user.username}? Log out and log in with your account.`));
  box.value = ''; box.focus();
  return false;
}
function bindNotMe() {
  main().querySelectorAll('[data-notme]').forEach(b => b.onclick = () => { const l = $('#logout'); if (l) l.click(); });
}

async function renderShift() {
  const users = (await db.get('users')) || [];
  const nameOf = un => (users.find(u => u.username === un) || {}).name || un;
  const shift = await currentShift();
  const rejected = await db.all('rejected');
  let html = '';

  const note = currentNotice();
  if (note) html += `<div class="notice" role="status">${esc(note)}</div>`;
  // owner 20/12: the person who forgot to close a shift is told at the next login, once; it counts as an error.
  const forgot = await forgottenToTell(ui.user);
  if (forgot.length) html += `<section class="card phwarn" id="forgotCard" style="margin-bottom:12px">${forgot.map(f =>
    `<p><b>You forgot to close your shift of ${esc(dayTime(f.openedAt))}.</b> ${esc(nameOf(f.closedBy))} counted the box and closed it on ${esc(dayTime(f.closedAt))}: ${esc(diffText(f.difference))}. This is counted as an error (${f.nth} this month).</p>`).join('')}
    <button type="button" class="ghost small" id="forgotOk">OK, understood</button></section>`;
  // Month-end tasks (owner 08/12): orange / red banner at the top for every account; a click opens the list here.
  ui.meShiftOpen = !!shift;
  // Guest messages of Booking.com / Airbnb / Expedia (owner 10/12): at the very top, with an alert when a new one arrives.
  html += await messagesBanner(ui);
  html += await monthEndBanner(ui);

  if (!shift) {
    const ref = await cashInBoxBeforeOpening();
    html += `<section class="card">
      <h2>No shift open</h2>
      <p class="muted">Count the cash box before you start.</p>
      <div class="figure"><span>Last recorded in the box</span><b class="num">Rp ${money(ref)}</b></div>
      <form id="openForm" novalidate>
        ${moneyField('cash', 'Cash counted now')}
        <p class="diff" id="diff" hidden></p>
        <label class="field"><span>Comment <em>optional</em></span><input id="comment" maxlength="300"></label>
        ${(await pinFor(ui.user)) ? pinField(ui.user) : ''}
        <button class="primary" type="submit">Open my shift</button>
      </form></section>`;
    main().innerHTML = html + attention(rejected);
    const f = $('#openForm');
    bindMoney(f, () => {
      const v = parseMoney($('#cash').value), d = $('#diff');
      d.hidden = v === null; if (v === null) return;
      d.textContent = diffText(v - ref); d.dataset.tone = diffTone(v - ref);
    });
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const v = parseMoney($('#cash').value);
      if (v === null) { $('#cash').focus(); $('#diff').hidden = false; $('#diff').textContent = 'Enter the cash you counted.'; $('#diff').dataset.tone = 'less'; return; }
      const btn = f.querySelector('button.primary'); btn.disabled = true;
      if (!(await checkPin(f))) { btn.disabled = false; return; }
      try {
        await openShift(ui.user, v, $('#comment').value.trim());
        ui.notice = `Shift opened at ${time(new Date().toISOString())}.`;
        render();
      } catch (err) { showError(f, err); btn.disabled = false; }
    });
    $('#cash').focus();
    bindNotMe();
    bindAttention();
    return;
  }

  const mine = shift.user === ui.user.username;
  // owner 20/12: someone else's shift is still open: the first screen is the count that closes it (asked once per login).
  const asked = shift.id + '|' + ui.user.username;
  if (canTakeOver(ui.user, shift) && ui.takeAsked !== asked) { ui.takeAsked = asked; ui.tab = 'close'; ui.closing = null; }
  const expected = await expectedCash(shift);
  const { phantom } = await cashMovements(shift);
  const wt = await workTabs({ ui, user: ui.user, shift });
  const gear = await gearView();
  const ga = gearAlerts(gear);
  // owner 15/12: the safe count is inside Cash box; on its day (the 1st) or when late, Cash box shows "!"
  const meSt = await db.get('monthEnd');
  const safeDue = !!(meSt && meSt.tasks && meSt.tasks.some(t => t.key === 'safe' && !t.done) && (meSt.phase === 'first' || meSt.tone === 'red'));
  const tabs = [['checkin', 'Check-in'], ['sell', 'Sell'], ['bills', 'Guest bills', wt.counts.bills], ['expenses', 'Expenses', wt.counts.expenses], ['cash', 'Cash box', wt.counts.cash || (safeDue ? '!' : 0)], ['gear', 'Gear', ga.diffs + ga.late], ['close', 'Shift', wt.counts.shift]];
  // owner 15/12: 7 tabs. Partners → a button in Sell; This shift + Card + Bar cash-out + Close shift → one tab "Shift".
  ui.partnerCount = wt.counts.partners;
  if (ui.tab === 'partners') { ui.tab = 'sell'; ui.sellView = 'partners'; }
  if (ui.tab === 'shift' || ui.tab === 'card' || ui.tab === 'bar') ui.tab = 'close';
  html += `<section class="card shift">
    <div class="shifthead">
      <h2>${mine ? 'Your shift' : `${esc(shift.userName && shift.userName !== shift.user ? shift.userName : nameOf(shift.user))}'s shift`}</h2>
      <span class="since">since ${esc(dayTime(shift.openedAt))}</span>
    </div>
    <dl class="figures row4">
      <div><dt>Opening cash</dt><dd class="num">${money(shift.openingCash)}</dd></div>
      <div><dt>Cash in</dt><dd class="num">${money(wt.totals.cashIn)}</dd></div>
      <div><dt>Cash paid out</dt><dd class="num">${money(wt.totals.cashOut)}</dd></div>
      <div class="total"><dt>Should be in the box</dt><dd class="num">Rp ${money(expected)}</dd>${phantom ? `<small class="muted phnote">incl. phantom cash ${phantom < 0 ? '−' : '+'}${money(Math.abs(phantom))}</small>` : ''}</div>
    </dl>
    <nav class="tabs" role="tablist">${tabs.map(([k, label, n]) => `<button type="button" role="tab" aria-selected="${ui.tab === k}" data-tab="${k}">${label}${n ? `<span class="count">${n}</span>` : ''}</button>`).join('')}</nav>
  </section>`;
  html += gearBanner(gear, ga);
  // owner 15/12: someone else's shift forgotten open: say it on every tab, the way out is in Close shift.
  const stale = canTakeOver(ui.user, shift);
  if (stale && ui.tab !== 'close') html += `<section class="card phwarn" style="margin-top:12px"><b>${esc(nameOf(shift.user))}'s shift is still open (since ${esc(dayTime(shift.openedAt))}).</b> What you record now goes into it. Count the box and open your own: <button type="button" class="link" data-tab="close">Close it and open mine</button></section>`;

  if (ui.tab !== 'close') {
    // Built off-screen first, so the tab never shows empty while its data loads.
    const work = document.createElement('div');
    work.id = 'work';
    await renderWork(work, { ui, user: ui.user, shift, render });
    main().innerHTML = html + '<div id="work"></div>' + attention(rejected);
    $('#work').replaceWith(work);
    bindTabs();
    bindAttention();
    (work.querySelector('[autofocus]'))?.focus();
    return;
  }

  if (!canClose(ui.user, shift) && stale) {
    const owner = esc(nameOf(shift.user));
    html += `<section class="card"><h2>Close ${owner}'s shift and open yours</h2>
      <p class="muted"><b>The previous shift was not closed:</b> ${owner}'s, open since ${esc(dayTime(shift.openedAt))}. Count the cash in the box now: this one count closes ${owner}'s shift and opens yours. It is written that you counted it and that ${owner} forgot; a difference goes on ${owner}'s shift, and the owner is told. Until you count, what you record goes into ${owner}'s shift.</p>
      <div class="figure"><span>Should be in the box</span><b class="num" id="tkExp">Rp ${money(expected)}</b></div>
      <form id="takeForm" novalidate>
        ${moneyField('cash', 'Cash counted in the box now')}
        <p class="diff" id="diff" hidden></p>
        <label class="field"><span>Comment <em>optional</em></span><input id="comment" maxlength="300"></label>
        ${(await pinFor(ui.user)) ? pinField(ui.user) : ''}
        <button class="primary" type="submit">Close ${owner}'s shift and open mine</button>
        <button class="ghost" type="button" id="takeLater">Not now (a guest is waiting)</button>
      </form></section>`;
    main().innerHTML = html + attention(rejected);
    bindTabs();
    const f = $('#takeForm');
    $('#takeLater').onclick = () => { ui.tab = 'checkin'; render(); };
    let exp = expected;
    const calc = () => {
      const v = parseMoney($('#cash').value), d = $('#diff');
      d.hidden = v === null; if (v === null) return null;
      d.textContent = diffText(v - exp); d.dataset.tone = diffTone(v - exp);
      return v;
    };
    bindMoney(f, calc);
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const v = calc();
      if (v === null) { $('#cash').focus(); return; }
      const btn = f.querySelector('button.primary'); btn.disabled = true;
      if (!(await sheetReachable())) { showError(f, new Error('No internet: wait for the connection, then try again.')); btn.disabled = false; return; }
      const now = await expectedCash(shift);
      if (now !== exp) { // a payment arrived while counting: show the new figure first
        exp = now; $('#tkExp').textContent = 'Rp ' + money(now); calc();
        showError(f, new Error(`A payment just arrived: the box should now have Rp ${money(now)}. Check your count, then click again.`));
        btn.disabled = false; return;
      }
      if (!(await checkPin(f))) { btn.disabled = false; return; }
      if (v !== exp && !confirm(`${diffText(v - exp)} on ${nameOf(shift.user)}'s shift. The owner will be told. Continue?`)) { btn.disabled = false; return; }
      try {
        await takeOverShift(ui.user, shift, { cashCounted: v, comment: $('#comment').value.trim() });
        ui.tab = 'checkin';
        ui.notice = `${nameOf(shift.user)}'s shift is closed (${diffText(v - exp)}). Your shift is open.`;
        render();
      } catch (err) { showError(f, err); btn.disabled = false; }
    });
    $('#cash').focus();
    bindNotMe();
    bindAttention();
    return;
  }

  // The lines of this shift, the card settlement and the bar cash-out, drawn off-screen first.
  const page = document.createElement('div'); page.id = 'shiftPage';
  if (!ui.closing) await renderShiftPage(page, { ui, user: ui.user, shift, render });
  const putPage = () => { const ph = $('#shiftPage'); if (ph) ph.replaceWith(page); };
  if (!canClose(ui.user, shift)) {
    html += '<div id="shiftPage"></div>';
    html += `<section class="card"><p>Only ${esc(nameOf(shift.user))} or a manager can close this shift.</p></section>`;
    main().innerHTML = html + attention(rejected);
    putPage();
    bindTabs();
    bindAttention();
    return;
  }

  if (ui.closing) {
    const c = ui.closing;
    html += `<section class="card confirm">
      <h2>Close the shift?</h2>
      <dl class="figures">
        <div><dt>Counted in the box</dt><dd class="num">Rp ${money(c.cashCounted)}</dd></div>
        <div><dt>Taken out (cashout)</dt><dd class="num">Rp ${money(c.cashout)}</dd></div>
        <div class="total"><dt>Difference</dt><dd class="num" data-tone="${diffTone(c.diff)}">${esc(diffText(c.diff))}</dd></div>
      </dl>
      ${c.comment ? `<p class="muted">Comment: ${esc(c.comment)}</p>` : ''}
      <div class="row"><button class="primary" id="confirmClose">Close shift</button><button class="ghost" id="cancelClose">Change the numbers</button></div>
    </section>`;
    main().innerHTML = html + attention(rejected);
    bindTabs();
    $('#cancelClose').onclick = () => { ui.closing = null; render(); };
    $('#confirmClose').onclick = async () => {
      $('#confirmClose').disabled = true;
      // A close is never queued offline: it waits until the sheet can take it at once.
      if (!(await sheetReachable())) {
        showError($('.confirm'), new Error('No internet: the shift can’t be closed now. Keep working, close it when the connection is back.'));
        $('#confirmClose').disabled = false;
        return;
      }
      if ((await expectedCash(shift)) !== c.expected) {
        ui.closing = null;
        ui.notice = 'A payment arrived meanwhile: the amount that should be in the box changed. Check your count again.';
        render();
        return;
      }
      try {
        const closed = await closeShift(ui.user, shift, c);
        ui.closing = null; ui.tab = 'sell';
        ui.notice = `Shift closed. ${diffText(closed.difference)}.`;
        // owner 30/12: nobody works on this account after its shift is closed: log out at once
        // (what waits is sent first; if it cannot be sent, the logout button says so).
        render();
        if (shift.user === ui.user.username) setTimeout(() => { const l = $('#logout'); if (l && !l.disabled) l.click(); }, 300);
      } catch (err) { showError($('.confirm'), err); $('#confirmClose').disabled = false; }
    };
    $('#confirmClose').focus();
    bindAttention();
    return;
  }

  // owner 15/12: no closing with card payments not settled
  const toSettle = await cardToSettle();
  html += '<div id="shiftPage"></div>';
  html += `<section class="card"><h2>Close the shift</h2>
    <form id="closeForm" novalidate>
      ${billQueue().length ? `<p class="phwarn" id="billCheckFirst"><b>Bill${billQueue().length > 1 ? 's' : ''} to check first · Nota belum dicek.</b> ${billQueue().length} photographed bill${billQueue().length > 1 ? 's' : ''} wait${billQueue().length > 1 ? '' : 's'} in Expenses › Bills: check and validate (or “Nothing to record”), then close.</p>` : ''}
      ${billsDue().length ? `<p class="phwarn" id="billFirst"><b>Bill to note first · Nota belum dicatat.</b> ${billsDue().map(b => esc(b.byName || 'Somebody')).join(', ')} bought something on Gili Meno: Expenses › 📷 photo of the bill (or “Nothing bought” with the reason, on the purple card), then close.</p>` : ''}
      ${toSettle.n ? `<p class="phwarn" id="cardFirst"><b>Card settlement first.</b> ${toSettle.n} card payment${toSettle.n > 1 ? 's' : ''} (Rp ${money(toSettle.total)}) since the last settlement: settle the card terminal and send it above, then close.</p>` : ''}
      ${gear && !gear.countedToday && new Date(Date.now() + 8 * 3600000).getUTCHours() >= 17 ? `<p class="phwarn">The gear evening check is not done today. Ask the gear staff to do it in their app before you leave.</p>` : ''}
      ${phantom ? `<p class="phwarn">Phantom cash of this shift is included: ${phantom < 0 ? '−' : '+'}${money(Math.abs(phantom))}. Count only the cash really in the box.</p>` : ''}
      ${moneyField('cash', 'Cash counted in the box')}
      ${moneyField('cashout', 'Cash taken out', 'Money you remove from the box and hand over. Leave empty if none.')}
      <p class="diff" id="diff" hidden></p>
      <label class="field"><span>Comment <em>optional</em></span><input id="comment" maxlength="300"></label>
      <button class="primary" type="submit">Review and close</button>
    </form></section>`;
  main().innerHTML = html + attention(rejected);
  putPage();
  bindTabs();
  const f = $('#closeForm');
  // owner 15/12: the figure can change while the person counts (a sale from another computer
  // arrives): the difference always uses the latest one, checked again on each click.
  let exp = expected;
  const calc = () => {
    const v = parseMoney($('#cash').value), out = parseMoney($('#cashout').value) || 0, d = $('#diff');
    d.hidden = v === null; if (v === null) return null;
    const diff = v + out - exp;
    d.textContent = diffText(diff); d.dataset.tone = diffTone(diff);
    return { cashCounted: v, cashout: out, diff, expected: exp };
  };
  bindMoney(f, calc);
  f.addEventListener('submit', async e => {
    e.preventDefault();
    if (!calc()) { $('#cash').focus(); return; }
    if (billQueue().length) { showError(f, new Error('Bills to check first: Expenses › Bills (validate each one, or “Nothing to record”).')); return; }
    const bd = billsDue();
    if (bd.length) { showError(f, new Error(`Bill to note first: ${bd.map(b => b.byName || 'somebody').join(', ')} bought something on Gili Meno. Note the expense with the photo of the bill (Expenses), or tap “Nothing bought” on the purple card and write why.`)); return; }
    const cs = await cardToSettle();
    if (cs.n) { showError(f, new Error(`Card settlement first: ${cs.n} card payment${cs.n > 1 ? 's' : ''} (Rp ${money(cs.total)}) not settled yet. Settle the terminal and send the settlement above.`)); return; }
    const now = await expectedCash(shift);
    if (now !== exp) {
      exp = now; calc();
      showError(f, new Error(`A payment just arrived: the box should now have Rp ${money(now)}. Check your count, then click again.`));
      return;
    }
    ui.closing = { ...calc(), comment: $('#comment').value.trim() };
    render();
  });
  bindNotMe();
  bindAttention();
}

function bindTabs() {
  main().querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
    ui.tab = b.dataset.tab; ui.closing = null;
    if (ui.tab === 'safe') { ui.tab = 'cash'; ui.cashView = 'safe'; } else if (ui.tab === 'cash') ui.cashView = null; ui.editing = ui.deleting = ui.refunding = ui.solving = null; ui.supplyConfirm = false; ui.sellView = ui.commMove = ui.actEdit = null; ui.billPay = ui.billDel = ui.billPayType = null;
    if (!expenseBusy(ui)) ui.expense = null;
    render();
  });
}

function showError(root, err) {
  let p = root.querySelector('.error');
  if (!p) { p = document.createElement('p'); p.className = 'error'; p.setAttribute('role', 'alert'); root.appendChild(p); }
  p.textContent = err.message || String(err);
}

const OP_LABEL = { shift_open: 'Open shift', shift_close: 'Close shift', sale: 'Sale', line_update: 'Change', line_delete: 'Delete', line_split: 'Split line', bill_move: 'Move to another bill', settle: 'Bill payment', refund: 'Refund', expense: 'Expense',
  phantom: 'Phantom cash', phantom_solve: 'Phantom cash solved', cash_supply: 'Cash supply', partner_bill: 'Partner bill', partner_bill_delete: 'Partner bill deleted', partner_settle: 'Partner bill paid',
  card_settlement: 'Card settlement', bar_cashout: 'Bar cash-out',
  gear_return: 'Gear return', gear_out: 'Volunteer outing', gear_confirm: 'Gear difference', gear_lost: 'Gear given up as lost', gear_decide: 'Gear damage decision', gear_service: 'Gear repaired',
  sunset_out: 'Sunset Boat departure', sunset_back: 'Sunset Boat return', gear_count: 'Gear evening check' };
// Gear refusals in words the desk understands (the sheet's own message follows).
const GEAR_WHY = { gear_not_out: 'This number is not recorded as out', gear_unavailable: 'This number is not available (out, broken or lost)', line_not_found: 'Already done or no longer in the sheet' };
function attention(rejected) {
  const stuck = syncStatus.stuck;
  if (!rejected.length && !stuck) return '';
  const label = OP_LABEL;
  const what = r => {
    const p = r.payload || {};
    if (r.type === 'sale') return (p.lines || []).map(l => `${l.object.replace(/^-/, '')} for ${l.guest}${l.gear ? ' (' + l.gear + ')' : ''}`).slice(0, 3).join(', ') + ` (${p.payment})`;
    if (r.type === 'expense') return `${p.object}: Rp ${money(p.amount)} (${p.payment})`;
    if (r.type === 'gear_return' || r.type === 'gear_count') return (p.items || []).map(x => x.item + (x.condition && x.condition !== 'OK' ? ' ' + x.condition : '')).join(', ');
    if (r.type === 'gear_out' || r.type === 'sunset_out' || r.type === 'sunset_back') return (p.items || []).join(', ');
    if (r.type === 'gear_service') return p.item || '';
    return '';
  };
  const why = r => [GEAR_WHY[r.error], r.message || r.error].filter(Boolean).join(' — ');
  rendered = new Map([...rejected.map(r => [r.id, r]), ...(stuck ? [[stuck.id, stuck]] : [])]);
  return `<section class="card attention" id="attention">
    ${stuck ? `<h2>Not going through</h2>
      <p class="muted">The sheet failed ${stuck.tries} times in a row on this operation. It is kept here and still retried; the ones after it wait behind it. Tell a manager.</p>
      <ul><li><div><b>${esc(label[stuck.type] || stuck.type)}</b> by ${esc(stuck.by)}, ${esc(dayTime(stuck.at))}${what(stuck) ? `<br>${esc(what(stuck))}` : ''}<br><span class="why">${esc(stuck.message || '')}</span></div>
        <button class="ghost small" data-copyop="${esc(stuck.id)}">Copy details</button></li></ul>` : ''}
    ${rejected.length ? `<h2>Refused by the sheet</h2>
    <p class="muted">These were saved here but the sheet did not accept them. Tell a manager, then dismiss.</p>
    <ul>${rejected.map(r => `<li><div><b>${esc(label[r.type] || r.type)}</b> by ${esc(r.by)}, ${esc(dayTime(r.at))}${what(r) ? `<br>${esc(what(r))}` : ''}<br><span class="why">${esc(why(r))}</span></div>
      <span class="row"><button class="ghost small" data-copyop="${esc(r.id)}">Copy details</button><button class="ghost small" data-dismiss="${esc(r.id)}">Dismiss</button></span></li>`).join('')}</ul>` : ''}</section>`;
}
let rendered = new Map(); // operations listed in "needs attention", by id
function bindAttention() {
  // owner 20/12: "you forgot to close your shift" is acknowledged once, then not shown again on this computer.
  const fk = $('#forgotOk');
  if (fk) fk.onclick = async () => { await forgottenTold((await forgottenToTell(ui.user)).map(f => f.id)); render(); };
  main().querySelectorAll('[data-dismiss]').forEach(b => b.onclick = async () => { await dismissRejected(b.dataset.dismiss); render(); });
  main().querySelectorAll('[data-copyop]').forEach(b => b.onclick = async () => {
    const r = rendered.get(b.dataset.copyop); if (!r) return;
    if (await copyText(opDetails(r, OP_LABEL[r.type] || r.type), b)) { b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy details'; }, 2000); }
  });
}

// ---------- gear reminders ----------
function gearBanner(g, ga) {
  if (!g) return '';
  const due = checkDue(g);
  if (due) notifyOnce('gearcheck', 'Gear evening check', 'The masks and bikes have not been checked today.', './');
  if (ga.diffs) notifyOnce('geardiff:' + ga.diffs, 'Gear differences', `${ga.diffs} difference${ga.diffs > 1 ? 's' : ''} to solve with the gear staff.`, './');
  if (!due && !ga.diffs) return '';
  const ask = 'Notification' in window && Notification.permission === 'default'
    ? ' <button type="button" class="ghost small" data-notifyon>Turn on reminders</button>' : '';
  return `<div class="notice gearnote" role="status">${due ? 'Gear evening check not done yet today. ' : ''}${ga.diffs ? `${ga.diffs} gear difference${ga.diffs > 1 ? 's' : ''} to solve. ` : ''}<button type="button" class="ghost small" data-tab="gear">Open Gear</button>${ask}</div>`;
}
bindMonthEnd(() => ui, () => render());
bindMessages(() => ui, () => render(), () => afterSync());
// Food orders nobody took yet (owner 10/12): the red band at the top and the sound that rings faster (js/orders.js).
startOrders(() => ui);
document.addEventListener('click', e => {
  if (e.target.closest('[data-notifyon]')) { try { Notification.requestPermission().then(() => render()); } catch { /* unsupported */ } }
});
// The reminder must appear around 20:00 even when nobody touches the screen.
setInterval(() => { if (ui.user && !cartBusy(ui) && !ui.closing) afterSync(); }, 10 * 60000);

// ---------- shell ----------
let rendering = null, renderAgain = false;
function render() {
  if (rendering) { renderAgain = true; return rendering; }
  rendering = (async () => {
    do { renderAgain = false; await renderNow(); } while (renderAgain);
  })().catch(e => console.error(e)).finally(() => { rendering = null; });
  return rendering;
}
async function renderNow() {
  if (!ui.user) { await renderLogin(); return; }
  if (ui.user.role === 'gear') {
    await logout(ui.user); ui.user = null;
    ui.notice = 'Gear staff accounts use the gear app (gear.html), not the reception.';
    await renderLogin(); return;
  }
  $('#who').innerHTML = `<button type="button" class="refresh" id="refreshBtn" title="Refresh now: Beds24 and the sheet" aria-label="Refresh now">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg><span>Refresh</span></button>
    ${await messagesIcon()}
    <span>${esc(ui.user.name)}${ui.user.role !== 'staff' ? ` <em>${esc(ui.user.role)}</em>` : ''}</span>
    ${posUrl() ? `<button class="ghost small" id="posBtn" title="Open the bar POS (${esc(posUrl())}), logged in as you">Bar POS</button>` : ''}
    <button class="ghost small" id="logout">Log out</button>
    <button type="button" class="helpq" data-help aria-label="Guide for this screen" title="Guide for this screen · Panduan layar ini">?</button>`;
  $('#who [data-help]').onclick = e => openGuide(e.currentTarget);
  // One login (owner 09/11): a one-time pass from the sheet, valid 2 minutes, opens the POS as this user.
  if ($('#posBtn')) $('#posBtn').onclick = async () => {
    if (!posHere()) {
      const yes = confirm('Is the bar POS running on THIS computer?\n\nOK = yes (it opens on this computer, whatever its address)\nCancel = no (it opens the address set in the POS: ' + (localStorage.getItem('rabbitPosServer') || localStorage.getItem(POS_KEY) || CONFIG.POS_URL) + ')');
      try { localStorage.setItem(POS_HERE, yes ? 'yes' : 'no'); } catch { /* private mode */ }
    }
    const w = window.open('', 'rabbitpos'); // its own window (tab), opened now inside the click so it is not blocked
    if (!w) { ui.notice = 'The browser blocked the new window: allow pop-ups for this site, then press Bar POS again.'; render(); return; }
    try {
      const { pass } = await api('pos_pass', { token: await tokenFor(ui.user.username) }, 15000);
      w.location.href = `${posUrl()}/sso.html#${pass}`;
    } catch (e) {
      w.location.href = posUrl();
      ui.notice = e.network ? 'No internet: the bar POS opens, log in there with your PIN.' : `Bar POS: ${e.message}`; render();
    }
  };
  $('#refreshBtn').onclick = async () => {
    const b = $('#refreshBtn');
    if (b.classList.contains('spin')) return;
    b.classList.add('spin'); b.disabled = true;
    try {
      const r = await refreshNow();
      // the Check-in tab reads its lists again too (its own Refresh button is gone, owner 14/12), fresh from Beds24
      if (ui.ci) Object.assign(ui.ci, { arrivals: null, error: '', errCode: '', hk: null, hkError: '', exRecent: null, exFailed: false, st: null, stError: '', fresh: true });
      if (swReg) swReg.update().catch(() => {});
      if (r && r.error) ui.notice = `Sheet refreshed, but Beds24 could not be read: ${r.error}`;
      else if (r && r.live === false) ui.notice = 'Refreshed. Beds24 sync is still in test mode: nothing is written yet.';
      else ui.notice = 'Refreshed: Beds24 and the sheet are up to date.';
    } catch { ui.notice = 'Could not refresh now. It retries automatically.'; }
    b.classList.remove('spin'); b.disabled = false;
    render();
  };
  $('#logout').onclick = async () => {
    $('#logout').disabled = true;
    await pushNow(); // send what is waiting first
    // Never leave with operations only on this computer: the next person could not send them.
    const n = await waitingCount();
    if (n) {
      ui.notice = `${n} operation${n === 1 ? '' : 's'} still waiting to be sent — connect to the internet first, then log out.`;
      $('#logout').disabled = false; render(); return;
    }
    await logout(ui.user); ui.user = null; ui.closing = null; ui.cart = null; ui.expense = ui.phantom = ui.supply = ui.solving = ui.partner = ui.billOpen = ui.billPay = ui.billDel = ui.card = ui.bar = ui.sellView = ui.commMove = ui.actEdit = ui.commWho = null; ui.supplyConfirm = false; ui.kb = null; ui.sc = null; ui.meOpen = false; ui.meError = ''; ui.tab = 'sell'; ui.billGuest = null; noticeShown = null; render(); };
  const shiftOpen = !!(await currentShift());
  main().classList.toggle('wide', shiftOpen);
  await renderShift();
}

// ---------- guides (the "?" in the header): one per screen, English or Bahasa Indonesia ----------
async function guideKey() {
  if (!(await currentShift())) return 'open';
  const t = ui.tab;
  if (t === 'sell') return ui.sellView === 'comm' ? 'sellcomm' : ui.sellView === 'acts' ? 'sellacts' : ui.sellView === 'partners' ? 'partners' : 'sell';
  if (t === 'bills') return ui.billGuest ? 'bill' : 'bills';
  if (t === 'close') return ui.closing ? 'closing' : 'close';
  if (t === 'checkin') return ui.ci && ui.ci.sid ? 'checkinsession' : 'checkin';
  if (t === 'cash' && ui.cashView === 'safe') return 'safe';
  return t;
}
async function openGuide(anchor) {
  const key = await guideKey();
  helpMenu(anchor, {
    title: `${deskScreenName(key, 'en')} · ${deskScreenName(key, 'id')}`,
    text: 'Explains this screen step by step. Nothing is recorded during the guide. · Penjelasan layar ini, langkah demi langkah. Tidak ada yang tersimpan.',
    closeLabel: 'Close',
    actions: [
      { label: 'Start the guide (English)', run: () => startDeskTour(key, 'en', () => afterSync()) },
      { label: 'Mulai panduan (Bahasa Indonesia)', run: () => startDeskTour(key, 'id', () => afterSync()) },
      ...(key === 'open' ? [] : [
        { label: 'The whole app (English)', run: () => startDeskTour('app', 'en', () => afterSync()) },
        { label: 'Seluruh aplikasi (Bahasa Indonesia)', run: () => startDeskTour('app', 'id', () => afterSync()) }]),
    ],
  });
}

// Refresh the screen after a sync, unless the person is halfway through typing.
async function afterSync() {
  await reconcile();
  if (tourRunning()) return; // the guide points at what is on the screen: no redraw under it
  if (!ui.user || ui.closing || ui.editing || ui.refunding || ui.deleting) return;
  const active = document.activeElement;
  const typing = (active && active.matches && active.matches('main input, main select, main textarea')) ||
    [...document.querySelectorAll('main form input:not([type=hidden]):not([type=checkbox]):not([type=search])')].some(i => i.value !== '');
  if (typing || cartBusy(ui) || (ui.tab === 'bills' && ui.billGuest)) { refreshFigures(); return; }
  render();
}
/** Only the numbers at the top, when a full refresh would disturb someone mid-task. */
async function refreshFigures() {
  const shift = await currentShift();
  if (!shift) return;
  const wt = await workTabs({ ui, user: ui.user, shift });
  const fig = main().querySelectorAll('.figures.row4 dd');
  if (fig.length === 4) {
    fig[1].textContent = money(wt.totals.cashIn);
    fig[2].textContent = money(wt.totals.cashOut);
    fig[3].textContent = `Rp ${money(await expectedCash(shift))}`;
  }
}

async function boot() {
  onStatus(renderStrip);
  onStatus((s, evt) => { if (evt && (evt.pulled || evt.pushed)) afterSync(); });
  ui.user = await currentUser();
  // On the reception computer a manager's session is never restored when the app starts (staff must
  // not inherit manager rights): the password is asked again. On a manager's own phone/laptop it stays.
  if (ui.user && ui.user.role !== 'staff' && await isRegistered()) {
    const name = ui.user.username;
    await logout(ui.user); // its session stays only to send what is waiting, revoked once sent
    ui.user = null; ui.pickedUser = name; ui.notice = 'Type your password again to continue.';
  }
  // A manager's session left from before (nobody logged in, nothing waiting): revoked now.
  await cleanupTokens().catch(() => {});
  if (posSaved) ui.notice = `Bar POS on this computer: ${posSaved}`;
  // Opened by the POS's "Reception" button (owner 09/11): a one-time pass logs that person in. Never replaces
  // someone already logged in here (the reception is not logged out).
  const pass = (location.hash.match(/^#pass=([a-z0-9]{20,80})$/i) || [])[1];
  if (location.hash.startsWith('#pass=')) history.replaceState(null, '', location.pathname + location.search);
  if (pass && ui.user) ui.notice = `${ui.user.name} is logged in on this computer: the POS link was not used.`;
  else if (pass) {
    try { ui.user = await loginWithPass(pass); ui.pickedUser = null; ui.notice = null; }
    catch (e) { ui.notice = e.network ? 'No internet: log in with your password.' : e.message; }
  }
  // owner 02/01/2027: the link in the mail of a finished safe count (…/#safe) opens Cash box › Count the safe
  if (/^#safe\b/.test(location.hash)) { ui.tab = 'cash'; ui.cashView = 'safe'; history.replaceState(null, '', location.pathname + location.search); }
  // Ask the browser to keep this computer's data even when the disk gets full.
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch { /* not supported */ }
  await render();
  startSync();
  // Left from a previous connection (another sheet): shown, never sent.
  warnOtherOutboxes({ labels: OP_LABEL, gear: false }).catch(() => {});
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const hadController = !!navigator.serviceWorker.controller;
    // A new version is looked for every 5 minutes, each time the page comes back to the front, and on Refresh
    // (owner 14/12: 30 minutes left the desk on the old screen after an update).
    navigator.serviceWorker.register('./sw.js').then(reg => {
      swReg = reg;
      const look = () => reg.update().catch(() => {});
      setInterval(look, 5 * 60000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
      window.addEventListener('focus', look);
    }).catch(() => {});
    // A new version took over: reload once nobody is in the middle of something.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      const reloadWhenIdle = () => {
        const typing = [...document.querySelectorAll('main form input:not([type=hidden])')].some(i => i.value !== '');
        if (typing || ui.closing || cartBusy(ui) || ui.editing || ui.refunding) setTimeout(reloadWhenIdle, 10000); else location.reload();
      };
      reloadWhenIdle();
    });
  }
}
boot();
