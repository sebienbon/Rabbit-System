// Kasbon (owner 02/12): advance on salary, given in cash from the reception safe, in the Cash box tab.
// From the 15th, at most Rp 800.000 a month per person; more or earlier only with an exception Seb or a manager wrote.
// owner 15/12: the person on shift may give one to himself; what he still owes comes off the limit; paid from the
// safe by anyone, any other way only by Seb or a manager (greyed for the staff: "ask the boss").
// Online only: the server checks the limit on the sheet when the money is given. A receipt is printed to sign by hand.
import { api } from './api.js';
import { tokenFor } from './auth.js';
import { money, parseMoney } from './shift.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dm = ymd => { if (!ymd) return ''; const [y, m, d] = ymd.split('-'); return `${d}/${m}/${y}`; };
const PAY_NAME = { 'Extern Cash': 'Reception safe', 'Main safe': 'Main safe (Seb)', 'Cash': 'Reception box (cash)', 'Transfer/Others': 'Transfer', 'Wise': 'Wise' };
const newRid = () => 'KB-' + Date.now().toString(36) + '-' + crypto.randomUUID().slice(0, 6);

export const kasbonBusy = ui => !!(ui.kb && ((ui.kb.form && (ui.kb.form.staff || ui.kb.form.amount)) || ui.kb.confirm));

/** The receipt both sign by hand (owner 02/12: one copy, English; it goes in the safe with the money ticket). */
export function printKasbon(r) {
  let el = document.getElementById('printArea');
  if (!el) { el = document.createElement('div'); el.id = 'printArea'; document.body.appendChild(el); }
  el.innerHTML = `<div class="kbslip">
    <h1>KASBON · Salary advance</h1>
    <p class="kbwho">The Rabbit Tree</p>
    <table>
      <tr><th>Date</th><td>${esc(dm(r.day))}</td></tr>
      <tr><th>Name</th><td><b>${esc(r.name)}</b></td></tr>
      <tr><th>Amount</th><td><b>Rp ${money(r.amount)}</b></td></tr>
      ${r.monthTotal ? `<tr><th>Total this month</th><td>Rp ${money(r.monthTotal)}</td></tr>` : ''}
      <tr><th>Given by</th><td>${esc(r.by)}</td></tr>
      ${r.pay && r.pay !== 'Extern Cash' ? `<tr><th>Paid with</th><td>${esc(PAY_NAME[r.pay] || r.pay)}</td></tr>` : ''}
      ${r.note ? `<tr><th>Note</th><td>${esc(r.note)}</td></tr>` : ''}
      <tr><th>Ref.</th><td>${esc(r.id || '')}</td></tr>
    </table>
    <p class="kbtext">I received this amount in cash. It will be taken from my next salary.</p>
    <div class="kbsign"><div>Received by<br><br><br>____________________<br>${esc(r.name)}</div>
      <div>Given by<br><br><br>____________________<br>${esc(r.by)}</div></div>
  </div>`;
  window.print();
}

export async function renderKasbon(el, d) {
  const { ui } = d;
  const kb = ui.kb = ui.kb || { state: null, loading: false, error: '', form: { staff: '', amount: null, note: '', pay: 'Extern Cash' }, confirm: false, allow: null, msg: '' };
  const token = await tokenFor(d.user.username);
  const call = (action, body = {}) => api(action, { token, ...body }, 30000);
  const rerender = () => { if (el.isConnected) renderKasbon(el, d); };

  if (!kb.state && !kb.loading && !kb.error) {
    kb.loading = true;
    call('sf_kasbon_state').then(r => { kb.state = r; }).catch(e => { kb.error = e.network ? 'No connection: a kasbon needs the Internet (the limit is checked on the sheet).' : e.message; })
      .finally(() => { kb.loading = false; rerender(); });
  }
  const st = kb.state, f = kb.form;
  const allowed = d.user.role !== 'staff' || (d.shift && d.shift.user === d.user.username);
  const person = st && st.staff.find(s => s.name === f.staff);
  const left = p => `Rp ${money(p.left)} left${p.used ? ` · had Rp ${money(p.used)}` : ''}${p.owes ? ` · owes Rp ${money(p.owes)}` : ''}${p.extra ? ' · exception' : ''}`;
  if (!f.pay) f.pay = 'Extern Cash';
  const pays = (st && st.pays) || ['Extern Cash'];
  const rule = st ? (st.open ? `From the ${st.fromDay}th: up to Rp ${money(st.cap)} a month per person.` : `Kasbon starts on the ${st.fromDay}th of the month (up to Rp ${money(st.cap)} per person). Before that, only with an exception from Seb or a manager.`) : '';

  el.innerHTML = `<h2>Kasbon <span class="muted small">· advance on salary</span></h2>
    <p class="muted">Cash from the <b>reception safe</b> to a staff member, taken from the next salary. ${esc(rule)}</p>
    ${kb.loading && !st ? '<p class="muted">Loading…</p>' : ''}
    ${kb.error ? `<p class="error" role="alert">${esc(kb.error)} <button class="link" type="button" data-kbretry>Try again</button></p>` : ''}
    ${kb.msg ? `<p class="note ok">${esc(kb.msg)}</p>` : ''}
    ${st && allowed ? `<form id="kbForm" novalidate>
      <label class="field"><span>Who receives it</span>
        <select id="kbStaff"><option value="">Choose…</option>${st.staff.map(p => `<option value="${esc(p.name)}" ${p.name === f.staff ? 'selected' : ''}>${esc(p.name)}${p.self ? ' (you)' : ''} — ${left(p)}</option>`).join('')}</select></label>
      <label class="field money"><span>Amount</span>
        <span class="moneybox"><span class="cur">Rp</span><input id="kbAmount" inputmode="numeric" autocomplete="off" value="${f.amount ? money(f.amount) : ''}"></span></label>
      <fieldset class="field"><legend>Paid with</legend>
        <div class="pays">${pays.map(p => { const off = p !== 'Extern Cash' && !st.otherPays; return `<button type="button" class="pay${f.pay === p ? ' on' : ''}" data-kbpay="${esc(p)}" aria-pressed="${f.pay === p}"${off ? ' disabled title="Ask the boss (Seb or a manager)"' : ''}>${esc(PAY_NAME[p] || p)}</button>`; }).join('')}</div>
        ${st.otherPays ? '' : '<p class="muted small">Main safe, reception box or transfer: ask the boss (Seb or a manager).</p>'}
      </fieldset>
      <label class="field"><span>Note <span class="reqif">optional</span></span><input id="kbNote" maxlength="120" value="${esc(f.note)}"></label>
      ${kb.confirm ? `<div class="inline warn"><span>Give Rp ${money(f.amount)} to ${esc(f.staff)}${person && person.self ? ' (yourself)' : ''} ${f.pay === 'Extern Cash' ? 'from the reception safe' : 'paid with ' + esc(PAY_NAME[f.pay] || f.pay)}? The receipt prints: ${person && person.self ? 'sign it' : 'both of you sign it'}, and it goes in the safe.</span>
        <button class="primary small" type="submit">Give and print</button><button class="ghost small" type="button" data-kbcancel>Cancel</button></div>`
      : '<button class="ghost wide" type="submit">Give kasbon</button>'}
      <p class="error" role="alert">${person && f.amount > person.left ? `${esc(person.name)} can receive Rp ${money(person.left)} now. More only with an exception from Seb or a manager.` : ''}</p>
    </form>` : st ? '<p class="muted">Only the person on shift or a manager can give a kasbon.</p>' : ''}
    ${st && st.given.length ? `<h3>This month</h3><ul class="plain kblist">${st.given.map(g => `<li><span>${esc(dm(g.day).slice(0, 5))}</span><span><b>${esc(g.name)}</b> <span class="muted">· ${esc((g.comment.match(/given by ([^·\[]+)/) || [])[1] || '')}</span></span><span class="num">Rp ${money(g.amount)}</span>
      <button class="link" type="button" data-kbprint="${esc(g.ts)}">Receipt</button></li>`).join('')}</ul>` : ''}
    ${st && st.canAllow ? allowHtml(st, kb) : ''}`;

  el.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.kbretry !== undefined) { kb.error = ''; kb.state = null; rerender(); }
    else if (b.dataset.kbcancel !== undefined) { kb.confirm = false; rerender(); }
    else if (b.dataset.kbpay) { if (!b.disabled) { f.pay = b.dataset.kbpay; kb.confirm = false; rerender(); } }
    else if (b.dataset.kbprint) {
      const g = st.given.find(x => x.ts === b.dataset.kbprint);
      if (g) printKasbon({ day: g.day, name: g.name, amount: g.amount, by: (g.comment.match(/given by ([^·\[]+)/) || [])[1]?.trim() || g.by,
        id: (g.comment.match(/\[(KB-[^\]]+)\]/) || [])[1], note: (g.comment.split(' · ')[2] || '').replace(/\s*\[KB-[^\]]+\]$/, '') });
    } else if (b.dataset.kballow !== undefined) { kb.allow = kb.allow ? null : { staff: '', amount: null, until: '', reason: '' }; rerender(); }
  };
  const form = el.querySelector('#kbForm');
  if (form) {
    const err = form.querySelector('.error');
    form.oninput = e => {
      const t = e.target;
      if (t.id === 'kbAmount') {
        const v = parseMoney(t.value); t.value = v === null ? '' : money(v); f.amount = v;
        if (kb.confirm) { kb.confirm = false; rerender(); return; }
        err.textContent = person && v > person.left ? `${person.name} can receive Rp ${money(person.left)} now. More only with an exception from Seb or a manager.` : '';
      }
      if (t.id === 'kbNote') f.note = t.value;
    };
    form.onchange = e => { if (e.target.id === 'kbStaff') { f.staff = e.target.value; kb.confirm = false; kb.msg = ''; rerender(); } };
    form.onsubmit = async e => {
      e.preventDefault();
      if (!f.staff) { err.textContent = 'Choose who receives it.'; return; }
      if (!f.amount) { err.textContent = 'Enter the amount.'; el.querySelector('#kbAmount').focus(); return; }
      if (person && f.amount > person.left) { err.textContent = `Not more than Rp ${money(person.left)} now.`; return; }
      if (!kb.confirm) { kb.confirm = true; kb.rid = newRid(); rerender(); return; }
      form.querySelectorAll('button').forEach(x => { x.disabled = true; });
      try {
        const r = await call('sf_kasbon', { rid: kb.rid, staff: f.staff, amount: f.amount, note: f.note.trim(), pay: f.pay });
        kb.state = r.state; kb.form = { staff: '', amount: null, note: '', pay: 'Extern Cash' }; kb.confirm = false;
        kb.msg = `Kasbon given: Rp ${money(r.receipt.amount)} to ${r.receipt.name}. Both of you sign the receipt now; it goes in the safe (it is the ticket of this money).`;
        rerender();
        printKasbon(r.receipt);
      } catch (x) {
        kb.confirm = false; rerender();
        const er = el.querySelector('#kbForm .error'); if (er) er.textContent = x.network ? 'No connection: nothing was recorded. Try again when the Internet is back.' : x.message;
      }
    };
  }
  const cf = el.querySelector('#kbCap');
  if (cf) {
    const err = cf.querySelector('.error');
    cf.oninput = e => { if (e.target.id === 'kbCapIn') { const v = parseMoney(e.target.value); e.target.value = v === null ? '' : money(v); kb.cap = v; } };
    cf.onsubmit = async e => {
      e.preventDefault();
      if (!kb.cap) { err.textContent = 'Enter the limit.'; return; }
      if (kb.cap === st.cap) { err.textContent = 'It is already the limit.'; return; }
      cf.querySelector('button').disabled = true;
      try { const r = await call('sf_kasbon_cap', { cap: kb.cap, before: st.cap }); kb.state = r.state; kb.cap = null; kb.msg = `New limit: Rp ${money(r.state.cap)} per person per month.`; rerender(); }
      catch (x) { err.textContent = x.message; cf.querySelector('button').disabled = false; }
    };
  }
  const af = el.querySelector('#kbAllow');
  if (af) {
    const a = kb.allow, err = af.querySelector('.error');
    af.oninput = e => {
      const t = e.target;
      if (t.id === 'kaAmount') { const v = parseMoney(t.value); t.value = v === null ? '' : money(v); a.amount = v; }
      if (t.id === 'kaUntil') a.until = t.value;
      if (t.id === 'kaReason') a.reason = t.value;
    };
    af.onchange = e => { if (e.target.id === 'kaStaff') a.staff = e.target.value; };
    af.onsubmit = async e => {
      e.preventDefault();
      if (!a.staff || !a.amount || !a.until || !a.reason.trim()) { err.textContent = 'Fill in who, how much more, until when and why.'; return; }
      af.querySelector('button[type=submit]').disabled = true;
      try {
        const r = await call('sf_kasbon_allow', { staff: a.staff, amount: a.amount, until: a.until, reason: a.reason.trim() });
        kb.state = r.state; kb.allow = null; kb.msg = `Exception written: ${a.staff} may receive Rp ${money(a.amount)} more until ${dm(a.until)}.`;
        rerender();
      } catch (x) { err.textContent = x.message; af.querySelector('button[type=submit]').disabled = false; }
    };
  }
}

function allowHtml(st, kb) {
  const a = kb.allow;
  const active = st.staff.flatMap(p => p.exceptions.map(x => ({ ...x, staff: p.name })));
  return `<div class="kballow">
    <form id="kbCap" class="kbcap" novalidate><span>Limit per person per month:</span>
      <span class="moneybox"><span class="cur">Rp</span><input id="kbCapIn" inputmode="numeric" value="${money(kb.cap ?? st.cap)}"></span>
      <button class="ghost small" type="submit">Save the limit</button><span class="error" role="alert"></span></form>
    ${active.length ? `<h3>Exceptions running</h3><ul class="plain">${active.map(x => `<li><span><b>${esc(x.staff)}</b> +Rp ${money(x.amount)} until ${esc(dm(x.until))}</span><span class="muted">${esc(x.reason)} · ${esc(x.by)}</span></li>`).join('')}</ul>` : ''}
    <button class="link" type="button" data-kballow>${a ? 'Close' : '+ Allow an exception (more, or before the 15th)'}</button>
    ${a ? `<form id="kbAllow" novalidate>
      <label class="field"><span>Who</span><select id="kaStaff"><option value="">Choose…</option>${st.staff.map(p => `<option ${p.name === a.staff ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      <label class="field money"><span>How much more this month</span><span class="moneybox"><span class="cur">Rp</span><input id="kaAmount" inputmode="numeric" value="${a.amount ? money(a.amount) : ''}"></span></label>
      <label class="field"><span>Valid until</span><input type="date" id="kaUntil" min="${esc(st.today)}" value="${esc(a.until)}"></label>
      <label class="field"><span>Why</span><input id="kaReason" maxlength="200" value="${esc(a.reason)}" placeholder="e.g. family emergency"></label>
      <button class="primary wide" type="submit">Write the exception</button>
      <p class="error" role="alert"></p>
    </form>` : ''}
  </div>`;
}
