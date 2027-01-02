// Tab "Safe count" (owner 02/12): the count of the reception/bar safe, at the end of the month (sometimes of the week).
//   1. Blind: the staff type every ticket found in the safe and the cash counted. Nothing of the system is shown.
//   2. Sent: the first count is kept for ever; the differences with the sheet appear, each with the time, the
//      person and where it came from (bar POS or reception).
//   3. The staff look for their own mistakes (an envelope at the back, a ticket written twice…): change the tickets
//      or the cash (every change is logged), and justify what is left — or not: Seb sees it.
//   4. Finish: what goes to Seb, what stays in the safe; the sheet prints, signed by hand. Seb marks it checked.
// Online only. The tickets typed before sending are kept on this computer (in case the page reloads).
import { api } from './api.js';
import { tokenFor } from './auth.js';
import { money, parseMoney } from './shift.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dm = ymd => { if (!ymd) return ''; const [y, m, d] = ymd.split('-'); return `${d}/${m}`; };
const dmy = ymd => { if (!ymd) return ''; const [y, m, d] = ymd.split('-'); return `${d}/${m}/${y}`; };
const tsDay = ts => ts ? `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}` : '';
const tsWhen = ts => ts ? `${ts.slice(6, 8)}/${ts.slice(4, 6)} ${ts.slice(8, 10)}:${ts.slice(10, 12)}` : '';
const isoWhen = iso => { if (!iso) return ''; const t = new Date(iso); const p = n => String(n).padStart(2, '0'); return `${p(t.getDate())}/${p(t.getMonth() + 1)} ${p(t.getHours())}:${p(t.getMinutes())}`; };
// A period starts just before midnight (…235959999): shown as the next day 00:00.
const startWhen = ts => {
  if (!ts || !ts.endsWith('235959999')) return tsWhen(ts);
  const d = new Date(Date.UTC(+ts.slice(0, 4), +ts.slice(4, 6) - 1, +ts.slice(6, 8) + 1));
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')} 00:00`;
};
const signed = n => `${n < 0 ? '−' : '+'}${money(Math.abs(n))}`;
const KIND = { bar: 'Bar money in', desk: 'Reception money in', supply: 'Cash supply out', kasbon: 'Kasbon out', expense: 'Other expense out',
  move_in: 'Transfer in', move_out: 'Transfer out' };   // owner 02/01/2027: lines of the Transferts tab, never typed, no ticket
const SIGN = { bar: 1, desk: 1, supply: -1, kasbon: -1, expense: -1, move_in: 1, move_out: -1 };
const AUTO = { move_in: true, move_out: true };
// owner 02/01/2027: a difference with the system up to 5 000 (+ or -) is green, above it red
const TOL = 5000;
const okDiff = d => Math.abs(Number(d) || 0) <= TOL;
const quiet = c => !!c && !(c.lines || []).some(l => l.amount > 0) && !(c.tickets || []).length && c.check && Number(c.cash) === Number(c.check.expected);
const diffCell = d => `<td class="${okDiff(d) ? 'scgood' : 'scbad'}"><b>${signed(d)}</b></td>`;
// owner 02/01/2027: money put IN the safe is already in the system (shift closings, bar cash-outs): from a count started
// on 02/01/2027 the staff type only the tickets of money taken OUT. Same date in 35.Safe.gs (IN_FROM): change both together.
const OUT_FROM = '2027-01-01T16:00:00.000Z';
const outOnly = c => !c || !c.at || String(c.at) >= OUT_FROM;
const kindsFor = c => Object.keys(KIND).filter(k => !AUTO[k] && (!outOnly(c) || SIGN[k] < 0));
const store = {
  get: k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } },
  del: k => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const newId = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

// owner 15/12: no tab of its own any more: it opens inside Cash box (ui.tab 'cash' + ui.cashView 'safe').
export const inSafeView = ui => ui.tab === 'safe' || (ui.tab === 'cash' && ui.cashView === 'safe');
export const safeBusy = ui => inSafeView(ui) && !!(ui.sc && (ui.sc.dirty || ui.sc.confirm || ui.sc.finishing || ui.sc.edit));

/** The small card in Cash box (right column, under "In this shift"): last count, or the count in progress. */
export async function renderSafeSummary(el, d, open) {
  const { ui } = d;
  const sc = ui.sc = ui.sc || { st: null, loading: false, error: '', draft: null, edit: null, start: { from: '', second: '', opening: null }, msg: '', dirty: false };
  const draw = () => {
    if (!el.isConnected) return;
    const st = sc.st, cur = st && st.current, last = st && st.history && st.history[0];
    let body;
    if (!st) body = sc.error ? `<p class="muted small">${esc(sc.error)}</p>` : '<p class="muted small">Loading…</p>';
    else if (cur) body = `<p><b>A count is in progress</b> · started by ${esc(cur.by)}${cur.second ? ` with ${esc(cur.second)}` : ''}, ${esc(isoWhen(cur.at))}.</p>`;
    else if (last) body = `<p class="muted">Last count: <b>${esc(tsWhen(last.to))}</b> by ${esc(last.by)}${last.second ? ` with ${esc(last.second)}` : ''}${last.counted != null ? ` · Rp ${money(last.counted)} counted` : ''}${last.status === 'checked' ? ' · checked' : ''}${last.unjustified ? ` · <span class="neg">${last.unjustified} gap${last.unjustified > 1 ? 's' : ''} not explained</span>` : ''}.</p>`;
    else body = '<p class="muted">No count yet.</p>';
    el.innerHTML = `<h2>Count of the reception/bar safe</h2>${body}
      <button class="ghost wide" type="button" data-safeopen>${cur ? 'Continue the count' : 'Count the safe'}</button>`;
    el.querySelector('[data-safeopen]').onclick = open;
  };
  if (!sc.st && !sc.loading) {
    sc.loading = true; sc.error = '';
    const token = await tokenFor(d.user.username);
    api('sf_count_state', { token }, 45000).then(r => { sc.st = r; }).catch(e => { sc.error = e.network ? 'No connection: the count of the safe needs the Internet.' : e.message; })
      .finally(() => { sc.loading = false; draw(); });
  }
  draw();
}

export async function renderSafe(root, d) {
  const { ui } = d;
  const sc = ui.sc = ui.sc || { st: null, loading: false, error: '', draft: null, edit: null, start: { from: '', second: '', opening: null }, msg: '', dirty: false };
  const token = await tokenFor(d.user.username);
  const call = (action, body = {}) => api(action, { token, ...body }, 45000);
  const rerender = () => { if (root.isConnected) renderSafe(root, d); };
  const load = () => {
    sc.loading = true;
    call('sf_count_state').then(r => { sc.st = r; sc.error = ''; }).catch(e => { sc.error = e.network ? 'No connection: the count of the safe needs the Internet.' : e.message; })
      .finally(() => { sc.loading = false; rerender(); });
  };
  if (!sc.st && !sc.loading && !sc.error) load();
  const st = sc.st, cur = st && st.current;
  const act = async (action, body, after) => {
    try { const r = await call(action, body); if (r.state) sc.st = r.state; if (after) after(r); }
    catch (e) { sc.msg = ''; sc.error = e.network ? 'No connection: nothing was saved. Try again.' : e.message; }
    rerender();
  };

  let html = `<section class="card safe"><h2>Count of the reception/bar safe</h2>`;
  if (sc.error) html += `<p class="error" role="alert">${esc(sc.error)} <button class="link" type="button" data-sc="retry">Try again</button></p>`;
  if (sc.msg) html += `<p class="note ok">${esc(sc.msg)}</p>`;
  if (sc.finished) html += `<div class="sctip big"><b>Count finished — the corrected count is printing.</b><br>
      Before you go back to work:<br>
      <b>1. Sign both sheets</b> (the first count and the corrected count) — <b>every receptionist who counted</b>. A sheet without signatures is not valid.<br>
      <b>2. Give Seb the money</b> with the two signed sheets.<br>
      <div class="scbtns"><button class="ghost small" type="button" data-sc="print" data-which="first" data-id="${esc(sc.finished)}">Print the first count again</button>
      <button class="ghost small" type="button" data-sc="print" data-which="final" data-id="${esc(sc.finished)}">Print the corrected count again</button>
      <button class="primary small" type="button" data-sc="signed">Both sheets are signed</button></div></div>`;
  if (!st) html += sc.loading ? '<p class="muted">Loading…</p>' : '';
  else if (!cur) html += sc.finished ? '' : startHtml(st, sc, d);
  else if (cur.status === 'counting') html += blindHtml(cur, sc, st);
  else html += checkHtml(cur, sc, st);
  html += '</section>';
  if (st && st.history.length) html += historyHtml(st);
  root.innerHTML = `<div class="safewrap">${html}</div>`;

  // ---------- events ----------
  root.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    const a = b.dataset.sc;
    if (a === 'retry') { sc.error = ''; sc.st = null; rerender(); }
    else if (a === 'start') {
      b.disabled = true;
      if (!sc.start.second.trim() && !sc.aloneOk) { sc.aloneAsk = true; rerender(); return; }
      sc.error = ''; sc.aloneAsk = false;
      await act('sf_count_start', { second: sc.start.second.trim(), from: st.next.first ? sc.start.from || st.next.fromDay : '', opening: sc.start.opening });
    } else if (a === 'add') {
      const list = ticketsOf(sc, cur);
      const last = list[list.length - 1];
      list.push({ id: newId(), day: last ? last.day : (st.today || ''), kind: b.dataset.kind, amount: null });
      keep(sc, cur); rerender();
      const inputs = root.querySelectorAll('.sctickets input.amt'); if (inputs.length) inputs[inputs.length - 1].focus();
    } else if (a === 'wz') {
      const to = Number(b.dataset.to), from = Number(sc.draft.wz) || 0, err = root.querySelector('#scErr');
      ticketsOf(sc, cur);
      if (to > from && from === 1 && ticketsOf(sc, cur).find(x => !x.day || !x.kind || !x.amount)) { err.textContent = 'Each ticket needs its date, kind and amount (or remove it).'; return; }
      if (to > from && from === 2 && sc.draft.cash == null) { err.textContent = 'Enter the cash counted in the safe (0 if empty).'; return; }
      sc.draft.wz = to; sc.confirm = false; keep(sc, cur); rerender();
    } else if (a === 'del') {
      const list = ticketsOf(sc, cur); const i = list.findIndex(t => t.id === b.dataset.id);
      if (i >= 0) list.splice(i, 1);
      keep(sc, cur); rerender();
    } else if (a === 'send') {
      const t = ticketsOf(sc, cur), cash = sc.draft.cash;
      const bad = t.find(x => !x.day || !x.kind || !x.amount);
      const err = root.querySelector('#scErr');
      if (bad) { err.textContent = 'Each ticket needs its date, kind and amount (or remove it).'; return; }
      if (cash == null) { err.textContent = 'Enter the cash counted in the safe (0 if empty).'; return; }
      if (!sc.confirm) { sc.confirm = true; rerender(); return; }
      b.disabled = true;
      await act('sf_count_send', { id: cur.id, tickets: t, cash, second: (sc.draft.second || '').trim() }, () => {
        store.del('safeDraft:' + cur.id); sc.draft = null; sc.confirm = false; sc.dirty = false;
        sc.msg = '';
        sc.justSent = true;
      });
      if (sc.justSent) printById(call, cur.id, 'first', sc, rerender);
    } else if (a === 'alone') { sc.aloneOk = true; sc.aloneAsk = false; await act('sf_count_start', { second: '', from: st.next.first ? sc.start.from || st.next.fromDay : '', opening: sc.start.opening }); }
    else if (a === 'addname') { sc.aloneAsk = false; rerender(); setTimeout(() => root.querySelector('#scStartSecond')?.focus(), 50); }
    else if (a === 'signed') { sc.finished = null; sc.start = { from: '', second: '', opening: null }; sc.aloneOk = false; rerender(); }
    else if (a === 'cancelsend') { sc.confirm = false; rerender(); }
    else if (a === 'editopen') { sc.edit = { tickets: cur.tickets.map(t => ({ ...t })), cash: cur.cash }; rerender(); }
    else if (a === 'editcancel') { sc.edit = null; sc.dirty = false; rerender(); }
    else if (a === 'editsave') {
      const t = sc.edit.tickets, err = root.querySelector('#scErr');
      if (t.find(x => !x.day || !x.kind || !x.amount)) { err.textContent = 'Each ticket needs its date, kind and amount (or remove it).'; return; }
      if (sc.edit.cash == null) { err.textContent = 'Enter the cash counted in the safe.'; return; }
      b.disabled = true;
      await act('sf_count_fix', { id: cur.id, tickets: t, cash: sc.edit.cash }, () => { sc.edit = null; sc.dirty = false; sc.msg = 'Count changed: the differences are worked out again.'; });
    } else if (a === 'note') {
      const inp = root.querySelector(`[data-note="${CSS.escape(b.dataset.key)}"]`);
      b.disabled = true;
      await act('sf_count_fix', { id: cur.id, notes: { [b.dataset.key]: inp.value.trim() } }, () => { sc.msg = inp.value.trim() ? 'Explanation saved.' : 'Explanation removed.'; sc.dirty = false; });
    } else if (a === 'finish') {
      const err = root.querySelector('#scErr');
      if (sc.given == null) { err.textContent = 'Enter how much goes to Seb (0 if nothing).'; return; }
      if (sc.given > cur.cash) { err.textContent = `Not more than the cash counted (Rp ${money(cur.cash)}).`; return; }
      if (!sc.finishing) { sc.finishing = true; rerender(); return; }
      b.disabled = true;
      await act('sf_count_finish', { id: cur.id, given: sc.given }, async r => {
        sc.finishing = false; sc.given = null;
        sc.justSent = false; sc.msg = ''; sc.finished = r.id;
        try { const g = await call('sf_count_get', { id: r.id }); if (quiet(g.count)) sc.msg = 'Nothing moved since the last count: nothing to print or sign.'; else printCount(g.count, 'final'); } catch { /* print from the list */ }
      });
    } else if (a === 'unfinish') { sc.finishing = false; rerender(); }
    else if (a === 'print') { sc.forcePrint = true; await printById(call, b.dataset.id, b.dataset.which || 'final', sc, rerender); sc.forcePrint = false; }
    else if (a === 'printfirst') printById(call, cur.id, 'first', sc, rerender); else if (a === 'review') {
      // owner 02/01/2027: checking a count also confirms what is left in the safe now
      const h = (sc.st && sc.st.history || []).find(x => x.id === b.dataset.id) || {};
      const lf = prompt(`Mark this count as checked.\nLeft in the safe now (Rp ${money(h.left || 0)} at the count). Confirm the amount:`, String(h.left || 0));
      if (lf === null) return;
      const left = Number(String(lf).replace(/[^\d]/g, ''));
      if (!/\d/.test(lf)) { sc.error = 'Type the amount left in the safe (0 if empty).'; rerender(); return; }
      const c = prompt('A comment (optional):', left === Number(h.left || 0) ? '' : 'Why is it not the same?');
      if (c === null) return;
      await act('sf_count_review', { id: b.dataset.id, left, comment: c });
    }
  };
  root.oninput = e => {
    const t = e.target;
    if (t.dataset.f) {
      const list = ticketsOf(sc, cur), x = list.find(z => z.id === t.dataset.id);
      if (!x) return;
      if (t.dataset.f === 'amount') { const v = parseMoney(t.value); t.value = v === null ? '' : money(v); x.amount = v; }
      else x[t.dataset.f] = t.value;
      sc.dirty = true; keep(sc, cur); updateTotals(root, sc, cur);
    } else if (t.id === 'scCash') {
      const v = parseMoney(t.value); t.value = v === null ? '' : money(v);
      if (sc.edit) sc.edit.cash = v; else { sc.draft.cash = v; keep(sc, cur); }
      sc.dirty = true; updateTotals(root, sc, cur);
    } else if (t.id === 'scSecond') { sc.draft.second = t.value; keep(sc, cur); }
    else if (t.id === 'scStartSecond') sc.start.second = t.value;
    else if (t.id === 'scFrom') sc.start.from = t.value;
    else if (t.id === 'scOpening') { const v = parseMoney(t.value); t.value = v === null ? '' : money(v); sc.start.opening = v; }
    else if (t.id === 'scGiven') {
      const v = parseMoney(t.value); t.value = v === null ? '' : money(v); sc.given = v; sc.finishing = false;
      const left = root.querySelector('#scLeft'); if (left) left.textContent = v == null ? '' : `Rp ${money(cur.cash - v)}`;
    } else if (t.dataset.note) sc.dirty = true;
  };
  root.onchange = e => {
    const t = e.target;
    if (t.dataset.f === 'kind' || t.dataset.f === 'day') {
      const list = ticketsOf(sc, cur), x = list.find(z => z.id === t.dataset.id);
      if (x) { x[t.dataset.f] = t.value; keep(sc, cur); updateTotals(root, sc, cur); }
    }
  };
}

// ---------- helpers ----------
function ticketsOf(sc, cur) {
  if (sc.edit) return sc.edit.tickets;
  if (!sc.draft || sc.draft.id !== cur.id) sc.draft = store.get('safeDraft:' + cur.id) || { id: cur.id, tickets: [], cash: null, second: cur.second || '' };
  return sc.draft.tickets;
}
function keep(sc, cur) { if (!sc.edit && sc.draft) store.set('safeDraft:' + cur.id, sc.draft); }
function totals(list) {
  const t = { bar: 0, desk: 0, supply: 0, kasbon: 0, expense: 0 };
  list.forEach(x => { if (t[x.kind] !== undefined && x.amount) t[x.kind] += x.amount; });
  return t;
}
function updateTotals(root, sc, cur) {
  const el = root.querySelector('#scTotals');
  if (el) el.innerHTML = totalsHtml(ticketsOf(sc, cur), cur.opening, cur);
}
function totalsHtml(list, opening, cur) {
  const t = totals(list);
  const inT = t.bar + t.desk, outT = t.supply + t.kasbon + t.expense;
  return `${outOnly(cur) ? '' : `<span>In: <b>Rp ${money(inT)}</b> <span class="muted">(bar ${money(t.bar)} · reception ${money(t.desk)})</span></span>`}
    <span>Out: <b>Rp ${money(outT)}</b> <span class="muted">(cash supply ${money(t.supply)} · kasbon ${money(t.kasbon)} · other ${money(t.expense)})</span></span>
    <span>${list.length} ticket${list.length === 1 ? '' : 's'}</span>`;
}
function ticketRows(list, today, cur) {
  return `<table class="sctickets"><thead><tr><th>Date on the ticket</th><th>Kind</th><th>Amount</th><th></th></tr></thead><tbody>
    ${list.map(t => `<tr>
      <td><input type="date" data-f="day" data-id="${esc(t.id)}" value="${esc(t.day)}" max="${esc(today)}"></td>
      <td><select data-f="kind" data-id="${esc(t.id)}">${kindsFor(cur).concat(kindsFor(cur).includes(t.kind) ? [] : [t.kind]).map(k => `<option value="${k}" ${t.kind === k ? 'selected' : ''}>${KIND[k]}</option>`).join('')}</select></td>
      <td><span class="moneybox"><span class="cur">Rp</span><input class="amt" inputmode="numeric" data-f="amount" data-id="${esc(t.id)}" value="${t.amount ? money(t.amount) : ''}"></span></td>
      <td><button class="link" type="button" data-sc="del" data-id="${esc(t.id)}" aria-label="Remove this ticket">Remove</button></td></tr>`).join('')}
    </tbody></table>
    <div class="scadd">${outOnly(cur) ? 'Add a ticket of money taken out' : 'Add a ticket'}: ${kindsFor(cur).map(k => `<button class="ghost small" type="button" data-sc="add" data-kind="${k}">+ ${KIND[k]}</button>`).join('')}</div>`;
}

const STEPS = ['Start', 'Count blind', 'Send, print, sign', 'Find and explain', 'Finish, print, sign'];
const stepsHtml = n => `<ol class="scsteps">${STEPS.map((t, i) => `<li class="${i + 1 === n ? 'on' : i + 1 < n ? 'done' : ''}">${i + 1}. ${t}</li>`).join('')}</ol>`;
const tip = html => `<div class="sctip">${html}</div>`;

function startHtml(st, sc, d) {
  const n = st.next;
  return `${stepsHtml(1)}
    ${tip(`<b>When:</b> for the month, on the <b>1st at the shift handover (~14:00)</b>, never on the last day (the last evening must be in it). Sometimes also during the month. Always <b>at the shift handover</b>, so that if several receptionists are working, they can all count together.<br>
      <b>How:</b> open the safe and take everything out. Type here only the <b>tickets of money taken out</b> (cash supply, kasbon, other expense), one by one. The envelopes of shift closings and of the bar are already in the system: do not type them. Then count all the cash.
      You do not see what the system expects until you send it: count honestly, mistakes are normal and you will look for them after.`)}
    <dl class="scdl"><dt>Period</dt><dd>${n.first ? `from <input type="date" id="scFrom" value="${esc(sc.start.from || n.fromDay)}" max="${esc(st.today)}"> (first count)` : `since the last count (${esc(startWhen(n.from))})`} to now</dd>
      <dt>In the safe at the start${n.first ? '' : ` (${esc(startWhen(n.from))})`}</dt><dd>${n.first && st.canReview ? `<span class="moneybox"><span class="cur">Rp</span><input id="scOpening" inputmode="numeric" value="${sc.start.opening != null ? money(sc.start.opening) : ''}" placeholder="0"></span>` : `Rp ${money(n.opening)}${n.first ? ' (first count)' : ' (left at the last count)'}`}</dd></dl>
    <label class="field"><span>The other receptionist(s) who count with you</span><input id="scStartSecond" maxlength="60" value="${esc(sc.start.second)}" placeholder="Name"></label>
    ${sc.aloneAsk ? `<div class="inline warn"><span><b>Counting alone?</b> If several receptionists are working, they should all count together (normally at the shift handover). If you are the only receptionist, you can start alone.</span>
      <button class="primary small" type="button" data-sc="alone">Start alone</button><button class="ghost small" type="button" data-sc="addname">Add a name</button></div>`
      : '<button class="primary wide" type="button" data-sc="start">Start the count</button>'}`;
}

// owner 02/01/2027: the blind count as a small wizard, one thing at a time (a = take out, b = tickets, c = cash, d = check and send)
const WZ = ['Take everything out', 'Type the tickets', 'Count the cash', 'Check and send'];
function blindHtml(cur, sc, st) {
  const list = ticketsOf(sc, cur);
  const w = Math.min(3, Math.max(0, Number(sc.draft.wz) || 0));
  const bar = `<ol class="scwz">${WZ.map((t, i) => `<li class="${i === w ? 'on' : i < w ? 'done' : ''}">${'abcd'[i]}. ${t}</li>`).join('')}</ol>`;
  const nav = (next, label) => `<div class="scbtns">${w ? '<button class="ghost" type="button" data-sc="wz" data-to="' + (w - 1) + '">‹ Back</button>' : ''}
    ${next == null ? '' : `<button class="primary wide" type="button" data-sc="wz" data-to="${next}">${label} ›</button>`}</div>`;
  const t = totals(list), outT = t.supply + t.kasbon + t.expense;
  let body = '';
  if (w === 0) body = `${tip(`<b>1.</b> Open the safe and take <b>everything</b> out: envelopes, tickets, cash.<br>
      <b>2.</b> Put the <b>tickets of money taken out</b> (cash supply, kasbon, other expense) on one side, the <b>cash</b> on the other.${outOnly(cur) ? '<br>The envelopes of shift closings and of the bar: do not type them, they are already in the system. Just put their cash with the rest.' : ''}<br>
      In the safe at the start (${esc(startWhen(cur.from))}): <b>Rp ${money(cur.opening)}</b>.`)}${nav(1, 'Everything is out')}`;
  else if (w === 1) body = `${tip(`Type each ticket of money taken out, <b>one by one</b>, <b>exactly as written</b> (even if it looks wrong). If you are several: one reads aloud, the other types.<br>
      Choose the kind with the buttons, then the date and the amount written on the ticket. No ticket at all? Go to the next step.`)}
    ${ticketRows(list, st.today, cur)}<div class="sctotals" id="scTotals">${totalsHtml(list, cur.opening, cur)}</div>${nav(2, list.length ? 'All the tickets are typed' : 'There is no ticket')}`;
  else if (w === 2) body = `${tip(`Count <b>all the cash</b> of the safe, <b>twice</b>. If the two counts are not the same, count a third time. Type the total here (0 if empty).`)}
    <label class="field money"><span>Cash counted in the safe now</span><span class="moneybox"><span class="cur">Rp</span><input id="scCash" inputmode="numeric" value="${sc.draft.cash != null ? money(sc.draft.cash) : ''}"></span></label>
    <label class="field"><span>The other receptionist who counted with you</span><input id="scSecond" maxlength="60" value="${esc(sc.draft.second || '')}"></label>${nav(3, 'Check before sending')}`;
  else body = `${tip('Check what you typed. Something wrong? Go back and fix it. Then send: you will not be able to see the system before.')}
    <dl class="scdl"><dt>Tickets of money taken out</dt><dd>${list.length} · Rp ${money(outT)} <span class="muted">(cash supply ${money(t.supply)} · kasbon ${money(t.kasbon)} · other ${money(t.expense)})</span></dd>
      <dt>Cash counted</dt><dd><b>Rp ${money(sc.draft.cash || 0)}</b></dd><dt>Counted by</dt><dd>${esc(cur.by)}${sc.draft.second ? ' and ' + esc(sc.draft.second) : ' (alone)'}</dd></dl>
    ${sc.confirm ? `<div class="inline warn"><span>Send this count? It is kept as your <b>first count</b> and prints at once: <b>both of you sign it</b>. Then you see the differences and can still fix them.</span>
      <button class="primary small" type="button" data-sc="send">Send</button><button class="ghost small" type="button" data-sc="cancelsend">Not yet</button></div>`
      : `<div class="scbtns"><button class="ghost" type="button" data-sc="wz" data-to="2">‹ Back</button><button class="primary wide" type="button" data-sc="send">Send the count</button></div>`}`;
  return `<p class="lead">Started by ${esc(cur.by)}${cur.second ? ` with ${esc(cur.second)}` : ''} · ${esc(isoWhen(cur.at))} · period ${esc(startWhen(cur.from))} → ${esc(tsWhen(cur.to))}</p>
    ${stepsHtml(2)}${bar}${body}<p class="error" id="scErr" role="alert"></p>`;
}

function gapHtml(g, editable) {
  const L = g.line, T = g.ticket;
  const kind = KIND[g.kind] || '';
  let title = '', body = '';
  if (g.type === 'no_ticket') {
    title = `${dm(g.day)} · ${kind} · Rp ${money(L.amount)} · <b>no ticket found</b>`;
    body = `In the system: ${esc(L.what)} at ${esc(L.time)} by <b>${esc(L.who)}</b> (${esc(L.source)}). Look for its envelope or ticket.`;
  } else if (g.type === 'no_line') {
    title = `Ticket ${dm(T.day)} · ${KIND[T.kind]} · Rp ${money(T.amount)} · <b>nothing in the system</b>`;
    body = 'Written twice? Wrong kind or date on the ticket? Or money moved without being recorded.';
  } else if (g.type === 'differ') {
    title = `${dm(g.day)} · ${kind} · ticket Rp ${money(T.amount)}, system Rp ${money(L.amount)} · <b>${signed(g.diff)}</b>`;
    body = `In the system: ${esc(L.what)} at ${esc(L.time)} by <b>${esc(L.who)}</b> (${esc(L.source)}).`;
  } else {
    title = `<b>Cash in the safe: counted Rp ${money(g.counted)}, expected Rp ${money(g.expected)} · ${signed(g.diff)}</b>`;
    body = g.diff < 0 ? 'Money is missing from the safe.' : 'There is more money than expected.';
  }
  return `<li class="${g.note ? 'ok' : 'bad'}"><div class="gtitle">${title}</div><div class="muted">${body}</div>
    ${editable ? `<div class="gnote"><input data-note="${esc(g.key)}" maxlength="300" value="${esc(g.note)}" placeholder="Explain what happened (or leave empty)">
      <button class="ghost small" type="button" data-sc="note" data-key="${esc(g.key)}">Save</button></div>`
      : g.note ? `<div class="gnoteview">Explanation: ${esc(g.note)}</div>` : ''}
    <span class="badge ${g.note ? 'ok' : 'bad'}">${g.note ? 'Explained' : 'Not explained'}</span></li>`;
}

function checkHtml(cur, sc, st) {
  const ch = cur.check;
  const matched = ch.tickets - ch.gaps.filter(g => g.type === 'no_line' || g.type === 'differ').length;
  let h = `${stepsHtml(ch.gaps.length ? 4 : 5)}
    ${sc.justSent ? tip(`<b>The first count is printing. Sign it now</b> — every receptionist who counted — <b>even if there are differences</b>: it shows what you counted before seeing the system.
      Put it with the money for Seb. <button class="link" type="button" data-sc="printfirst">Print it again</button>`) : ''}
    <p class="lead">Counted by ${esc(cur.by)}${cur.second ? ` with ${esc(cur.second)}` : ''} · sent ${esc(isoWhen(cur.sentAt))} · period ${esc(startWhen(cur.from))} → ${esc(tsWhen(cur.to))}</p>
    <div class="scsum">
      <div><dt>Cash counted</dt><dd>Rp ${money(ch.counted)}</dd></div>
      <div><dt>Expected by the system</dt><dd>Rp ${money(ch.expected)}</dd></div>
      <div class="${okDiff(ch.counted - ch.expected) ? 'ok' : 'bad'}"><dt>Difference</dt><dd>${signed(ch.counted - ch.expected)}</dd></div>
      <div><dt>By your tickets</dt><dd>Rp ${money(ch.byTickets)}</dd></div>
    </div>
    <p class="muted">${matched} ticket${matched === 1 ? ' matches' : 's match'} the system. First count (kept): cash Rp ${money(cur.firstCash)}, ${cur.firstTickets.length} tickets, ${cur.first.gaps.length} difference${cur.first.gaps.length === 1 ? '' : 's'}. <button class="link" type="button" data-sc="printfirst">Print the first count</button></p>`;
  if (!ch.gaps.length) h += '<p class="note ok">Everything matches the system.</p>';
  else h += `<h3>${ch.gaps.length} difference${ch.gaps.length > 1 ? 's' : ''} · ${ch.unjustified} not explained</h3>
    ${tip(`<b>Now look for your mistakes</b>, together:<br>
      · <b>No ticket found</b>: the system has this money but you have no ticket. Look again at the back of the safe, in the other envelopes. Found? <i>Fix my count</i> and add it.<br>
      · <b>Nothing in the system</b>: a ticket with no line behind it. Typed twice? Wrong date or kind? Fix it. If the money really moved without being recorded, explain it.<br>
      · <b>Amounts differ</b>: check the ticket and the envelope again. Typed wrong? Fix it. Written wrong on the ticket? Explain it.<br>
      · <b>Cash in the safe</b>: count the cash again. Still different? Explain what you know.<br>
      What you cannot find: write what happened and <i>Save</i>. Leaving it empty is allowed, but it stays red <b>Not explained</b> for Seb.`)}
    <ul class="scgaps">${ch.gaps.map(g => gapHtml(g, true)).join('')}</ul>`;
  if (sc.edit) {
    h += `<h3>Fix my count</h3>${ticketRows(sc.edit.tickets, st.today, cur)}<div class="sctotals" id="scTotals">${totalsHtml(sc.edit.tickets, cur.opening, cur)}</div>
      <label class="field money"><span>Cash counted in the safe</span><span class="moneybox"><span class="cur">Rp</span><input id="scCash" inputmode="numeric" value="${sc.edit.cash != null ? money(sc.edit.cash) : ''}"></span></label>
      <div class="row"><button class="primary" type="button" data-sc="editsave">Save the changes</button><button class="ghost" type="button" data-sc="editcancel">Cancel</button></div>`;
  } else h += '<button class="ghost wide" type="button" data-sc="editopen">Fix my count (tickets or cash)</button>';
  h += `<details class="sclog"><summary>Changes (${cur.changes.length})</summary><ul class="plain">${cur.changes.map(c => `<li><span>${esc(isoWhen(c.at))} · ${esc(c.by)}</span><span>${esc(c.what)}</span></li>`).join('')}</ul></details>
    <h3>Finish</h3>
    ${tip(`When you have checked everything: write the cash you give to Seb now (the rest stays in the safe and starts the next count).
      <b>Finish and print</b> prints the <b>corrected count</b> with your explanations: <b>sign it again</b> (every receptionist who counted). Then give Seb the money and <b>both signed sheets</b> (first count + corrected count).`)}
    <div class="scfin"><label class="field money"><span>Cash given to Seb now</span><span class="moneybox"><span class="cur">Rp</span><input id="scGiven" inputmode="numeric" value="${sc.given != null ? money(sc.given) : ''}"></span></label>
      <p>Left in the safe: <b id="scLeft">${sc.given != null ? 'Rp ' + money(cur.cash - sc.given) : ''}</b></p></div>
    ${sc.finishing ? `<div class="inline warn"><span>${ch.unjustified ? `${ch.unjustified} difference${ch.unjustified > 1 ? 's are' : ' is'} not explained: Seb will see ${ch.unjustified > 1 ? 'them' : 'it'}. ` : ''}Finish and print the sheet to sign?</span>
      <button class="primary small" type="button" data-sc="finish">Finish and print</button><button class="ghost small" type="button" data-sc="unfinish">Not yet</button></div>`
      : '<button class="primary wide" type="button" data-sc="finish">Finish and print</button>'}
    <p class="error" id="scErr" role="alert"></p>`;
  return h;
}

function historyHtml(st) {
  return `<section class="card"><h2>Last counts</h2><ul class="plain schist">${st.history.map(c => `<li>
    <span>${esc(isoWhen(c.doneAt))}</span>
    <span><b>${esc(c.by)}</b>${c.second ? ` + ${esc(c.second)}` : ''} · counted Rp ${money(c.counted)} · to Seb Rp ${money(c.given)} · left Rp ${money(c.left)}</span>
    <span>${c.gaps == null ? '' : c.gaps ? `<span class="badge ${c.unjustified ? 'bad' : 'ok'}">${c.gaps} diff. · ${c.unjustified} not explained</span>` : '<span class="badge ok">all matched</span>'}
      ${c.firstOk === false ? '<span class="badge">first count had differences</span>' : ''}
      ${c.status === 'checked' ? `<span class="badge ok" title="${esc(c.review)}">Checked</span>` : ''}</span>
    <span><button class="link" type="button" data-sc="print" data-which="first" data-id="${esc(c.id)}">Print first count</button>
      <button class="link" type="button" data-sc="print" data-which="final" data-id="${esc(c.id)}">Print corrected count</button>
      ${st.canReview && c.status !== 'checked' ? `<button class="link" type="button" data-sc="review" data-id="${esc(c.id)}">Mark as checked</button>` : ''}</span>
  </li>`).join('')}</ul></section>`;
}

async function printById(call, id, which, sc, rerender) {
  try {
    const g = await call('sf_count_get', { id });
    // owner 02/01/2027: a count where nothing moved (no money in or out, no ticket, cash as expected): nothing to print or sign
    if (quiet(g.count) && !sc.forcePrint) { sc.msg = 'Nothing moved since the last count: nothing to print or sign.'; rerender(); return; }
    printCount(g.count, which);
  } catch (x) { sc.error = 'Could not print: ' + x.message; rerender(); }
}

/**
 * The sheets the counters sign, laid out like the old "Report Cash Collection" (owner 02/12: two of them):
 * 'first' = the count as sent (blind) with the differences found then — signed even with differences;
 * 'final' = the corrected count with the explanations — signed again at the end.
 */
export function printCount(c0, which = 'final') {
  const first = which === 'first';
  const c = first ? { ...c0, tickets: c0.firstTickets, cash: c0.firstCash, check: c0.first } : c0;
  let el = document.getElementById('printArea');
  if (!el) { el = document.createElement('div'); el.id = 'printArea'; document.body.appendChild(el); }
  const ch = c.check;
  // owner 02/01/2027: one line per movement of the safe (from the system), money in and money out apart, the total after
  // each line; a line out says if its ticket was found. The start line carries its date.
  // owner 02/01/2027: every case shows in this table: a line out with no ticket = MISSING; a ticket whose amount differs = its
  // amount; a ticket found with nothing in the system = its own line (red), which does not change the system's total.
  const noT = new Set(ch.noTicket || []);
  const diffOf = {};
  ch.gaps.forEach(g => { if (g.type === 'differ' && g.line) diffOf[g.line.ts] = g.ticket.amount; });
  let left = c.opening;
  const items = (c.lines || []).map(l => ({ key: l.ts, l })).concat(ch.gaps.filter(g => g.type === 'no_line')
    .map(g => ({ key: g.ticket.day.replace(/-/g, '') + '235959999', t: g.ticket })));
  items.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const rows = items.map(({ l, t }) => {
    if (t) return `<tr class="scstray"><td>${esc(dmy(t.day))}</td><td><b>Ticket found · ${esc(KIND[t.kind] || '')} · NOTHING IN THE SYSTEM</b></td><td></td><td></td><td><b>${money(t.amount)}</b></td><td>${money(left)}</td></tr>`;
    const inn = SIGN[l.kind] > 0;
    left += inn ? l.amount : -l.amount;
    const tk = AUTO[l.kind] || (inn && outOnly(c)) ? '' : noT.has(l.ts) ? `<b>MISSING</b> · noted by ${esc(l.who)}` : l.ts in diffOf ? `<b>✓ but ${money(diffOf[l.ts])}</b>` : '✓';
    return `<tr><td>${esc(dmy(l.day))} ${esc(l.time)}</td><td>${esc((KIND[l.kind] || '') + ' · ' + l.what + ', ' + l.who)}</td><td>${inn ? money(l.amount) : ''}</td><td>${inn ? '' : money(l.amount)}</td><td>${tk}</td><td>${money(left)}</td></tr>`;
  }).join('');
  const gapRow = g => {
    const what = g.type === 'money' ? 'Cash in the safe' : `${KIND[g.kind] || ''}${g.line ? ` · ${g.line.what}, ${g.line.time}, ${g.line.who} (${g.line.source})` : ''}`;
    return `<tr><td>${esc(g.day ? dmy(g.day) : '')}</td><td>${esc(what)}</td><td>${g.ticket ? money(g.ticket.amount) : g.type === 'money' ? money(g.counted) : '—'}</td>
      <td>${g.line ? money(g.line.amount) : g.type === 'money' ? money(g.expected) : '—'}</td>${diffCell(g.diff)}<td>${esc(first ? '' : g.note || 'NOT EXPLAINED')}</td></tr>`;
  };
  el.innerHTML = `<div class="scprint">
    <h1>Report Cash Collection · The Rabbit Tree · ${first ? 'FIRST COUNT (as sent)' : 'CORRECTED COUNT'}</h1>
    <p>Period ${esc(startWhen(c.from))} → ${esc(tsWhen(c.to))} · counted by ${esc(c.by)}${c.second ? ' and ' + esc(c.second) : ''} · ${first ? 'sent ' + esc(isoWhen(c.sentAt)) : 'finished ' + esc(isoWhen(c.doneAt))} · ref. ${esc(c.id)}</p>
    <table><tr><th>Date</th><th>What</th><th>In the safe</th><th>Out of the safe</th><th>Ticket</th><th>Total left</th></tr>
      <tr><td>${esc(startWhen(c.from))}</td><td>Start: left at the last count</td><td></td><td></td><td></td><td>${money(c.opening)}</td></tr>${rows}</table>
    <table class="scnum"><tr><th>Cash counted</th><td>${money(c.cash)}</td><th>Expected by the system</th><td>${money(ch.expected)}</td><th>Difference</th>${diffCell(c.cash - ch.expected)}</tr>
      ${first ? '' : `<tr><th>Given to Seb</th><td>${c.given == null ? '' : money(c.given)}</td><th>Left in the safe</th><td>${c.left == null ? '' : money(c.left)}</td><th>First count</th><td>${money(c.firstCash)} · ${c.firstTickets.length} tickets · ${c.first.gaps.length} diff.</td></tr>`}</table>
    ${first ? '<p><b>Signed before looking for mistakes: it shows what was counted. The corrected count follows on another sheet.</b></p>' : ''}
    ${ch.gaps.length ? `<h2>Differences with the system</h2><table><tr><th>Date</th><th>What</th><th>Ticket</th><th>System</th><th>Diff.</th><th>Explanation</th></tr>${ch.gaps.map(gapRow).join('')}</table>` : '<p><b>Everything matches the system.</b></p>'}
    <div class="scsign">${['Reception 1', 'Reception 2', 'Reception 3', 'Seb'].map(x => `<div>${x}<br>Name:<br><br>Signature:<br><br></div>`).join('')}</div>
  </div>`;
  window.print();
}
