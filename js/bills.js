// Bills to check (owner 22/12): the phone only takes the photo ("📷 New bill"); the AI reads it at once (40.Buys.gs);
// the reception COMPUTER checks it: the photo on the left, a table on the right — what is written (italic, as read),
// the name, qty, unit, price, ONE CATEGORY PER LINE, and for Restaurant / Bar / Cleaning the item of the bar POS stock.
// Orange = the AI was not sure; red = no category, no stock item for a stock line, or a line it could not read.
// Validate = one expense per category (the usual offline `expense` op; the stock lines go to the POS with it), then the
// bill is closed and every choice is learnt (Buy_Words). "Nothing to record" needs a reason. Open bills hold the shift
// close (38.Orders.gs billQueue). The usual expense buttons stay as they are (owner: hybrid for now).
import { api } from './api.js';
import { tokenFor } from './auth.js';
import { enqueue } from './sync.js';
import { nextTs } from './ledger.js';
import { money, parseMoney } from './shift.js';
import { shrink } from './buys.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const UNITS = ['kg', 'g', 'L', 'ml', 'pcs', 'pack'];
const NOT_STOCK = '-';
const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);   // hostel date   // a line of a stock category that is not stock (gas, transport, a bag…)
const WHY = {
  no_key: 'The AI is not set up yet: type the lines.',
  limit: 'The AI has read enough bills today: type the lines.',
  failed: 'The AI could not answer: try “Read again”, or type the lines.',
  unreadable: 'The AI could not read this photo: try “Read again”, or type the lines.',
};

let st = { bills: null, items: [], stock: {}, open: null, msg: '', sending: false, error: '' };
export const billState = () => st;
/** Open bills, for the shift close and the tab count (kept from the last load). */
export const openBills = () => (st.bills || []).slice();

async function call(user, action, body, ms) { return api(action, { token: await tokenFor(user.username), ...body }, ms || 30000); }
export async function loadBills(user) {
  try {
    const r = await call(user, 'by_bills', {});
    st.bills = r.bills || []; st.items = r.items || []; st.stock = r.stock || {};
    st.error = '';
  } catch (e) { if (e.code !== 'unknown_action') st.error = e.network ? 'No Internet: the bills will show when it is back.' : e.message; st.bills = st.bills || []; }
  return st.bills;
}

const itemOf = id => st.items.find(i => i.id === id) || null;
const isStock = cat => !!(cat && st.stock[cat]);
/** What makes a line orange / red, and if the bill can be validated. Pure (tests). */
export function lineFlags(l, stock) {
  const s = stock || st.stock;
  const red = [];
  if (l.legible === false && !l.fixed) red.push('read');
  if (!l.category) red.push('category');
  if (l.category && s[l.category] && !l.item) red.push('item');
  if (!(l.price > 0)) red.push('price');
  return { red, orange: !red.length && l.sure === false && !l.fixed };
}
/** One expense per category: amount = its lines; comment = what was bought; the stock lines go to the POS. Pure (tests). */
export function groupsOf(lines, stock, shop) {
  const by = new Map();
  for (const l of lines) {
    if (!by.has(l.category)) by.set(l.category, []);
    by.get(l.category).push(l);
  }
  return [...by].map(([category, ls]) => ({
    category,
    amount: ls.reduce((s, l) => s + (l.price || 0), 0),
    comment: ('Bill' + (shop ? ` ${shop}` : '') + ': ' + ls.map(l => `${l.name || l.written}${l.qty && !(l.qty === 1 && l.unit === 'pcs') ? ` ${l.qty} ${l.unit === 'pack' ? 'pack' : l.unit}` : ''}`).join(', ')).slice(0, 300),
    buyLines: stock[category] ? ls.filter(l => l.item && l.item !== NOT_STOCK).map(l => ({ id: l.item, name: l.name, qty: l.qty, unit: l.unit, pack: l.pack || '', price: l.price })) : [],
  }));
}

// ---------------------------------------------------------------- the list + the phone's photo button
export function billsHtml(user) {
  const bills = st.bills || [];
  const n = bills.length;
  return `<section class="card bills">
    <div class="bills-head"><h2>Bills · Nota</h2></div>
    ${st.msg ? `<p class="notice small" role="status">${esc(st.msg)}</p>` : ''}
    ${st.error ? `<p class="error">${esc(st.error)}</p>` : ''}
    ${n ? `<p class="muted">To check on the reception computer (${n}). The shift cannot close before.</p>
      <ul class="lines">${bills.map(b => `<li class="bill-row"><span>🧾 ${esc(when(b.at))} · ${esc(b.by)}${b.shop ? ' · ' + esc(b.shop) : ''} · ${(b.read && b.read.lines || []).length} line(s)${b.total ? ' · Rp ' + money(b.total) : ''}</span>
        <button type="button" class="ghost small" data-billopen="${esc(b.id)}">Check · Cek</button></li>`).join('')}</ul>` : '<p class="muted">No bill waiting. The bills come from the staff app (📷 Foto nota).</p>'}
    <!-- owner 22/12: the photos are taken in the staff app; this one (a photo or a file from this computer) stays, small -->
    <p class="bill-other"><label class="link-btn bill-cam${st.sending ? ' busy' : ''}">or add a photo from this computer
      <input type="file" accept="image/*" capture="environment" data-billcam hidden${st.sending ? ' disabled' : ''}></label></p>
  </section>`;
}
const when = iso => { try { return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Makassar' }); } catch { return ''; } };

// ---------------------------------------------------------------- the check screen (computer)
function cell(l, i, what, inner) {
  const f = lineFlags(l);
  return `<td class="${f.red.includes(what) ? 'bad' : ''}">${inner}</td>`;
}
function itemSelect(l, i) {
  if (!isStock(l.category)) return `<input data-bl="${i}" data-k="name" value="${esc(l.name)}" maxlength="80">`;
  const kind = st.stock[l.category];
  const opts = st.items.slice().sort((a, b) => (a.kind === kind ? 0 : 1) - (b.kind === kind ? 0 : 1) || a.name.localeCompare(b.name));
  return `<select data-bl="${i}" data-k="item"><option value="">— choose · pilih —</option><option value="${NOT_STOCK}"${l.item === NOT_STOCK ? ' selected' : ''}>Not for the stock (gas, transport…)</option>
    ${opts.map(o => `<option value="${esc(o.id)}"${l.item === o.id ? ' selected' : ''}>${esc(o.name)}${o.en && o.en !== o.name ? ' · ' + esc(o.en) : ''}</option>`).join('')}</select>`;
}
export function billHtml(cats, pays) {
  const b = st.open;
  if (!b) return '';
  const lines = b.lines;
  const total = lines.reduce((s, l) => s + (l.price || 0), 0);
  const bad = lines.some(l => lineFlags(l).red.length);
  const groups = groupsOf(lines.filter(l => l.category), st.stock, b.shop);
  return `<section class="card billcheck" data-bill="${esc(b.id)}">
    <div class="bills-head"><h2>🧾 Bill of ${esc(when(b.at))} · ${esc(b.by)}</h2>
      <span><button type="button" class="ghost small" data-billreread>Read again · Baca lagi</button>
      <button type="button" class="ghost small" data-billclose>Close · Tutup</button></span></div>
    ${b.why ? `<p class="notice small">${esc(WHY[b.why] || b.why)}</p>` : ''}
    <div class="billgrid">
      <div class="billphoto">${b.data ? `<img alt="Photo of the bill" src="data:image/jpeg;base64,${b.data}">` : '<p class="muted">Photo not found.</p>'}</div>
      <div class="billlines">
        <table class="btab"><thead><tr><th>Written · Tertulis</th><th>Name / stock item</th><th>Qty</th><th>Unit</th><th>Price</th><th>Category</th><th></th></tr></thead><tbody>
        ${lines.map((l, i) => { const f = lineFlags(l); return `<tr class="${f.orange ? 'unsure' : ''}${l.legible === false && !l.fixed ? ' unread' : ''}">
          <td class="${f.red.includes('read') ? 'bad' : ''}"><i>${esc(l.written || '—')}</i>${l.legible === false && !l.fixed ? '<br><b>Can’t read · Tidak terbaca</b>' : ''}${l.learnt ? ' <span class="learnt" title="Known word">✓</span>' : ''}</td>
          ${cell(l, i, 'item', itemSelect(l, i))}
          <td><input data-bl="${i}" data-k="qty" inputmode="decimal" value="${esc(l.qty)}" size="4"></td>
          <td><select data-bl="${i}" data-k="unit">${UNITS.map(u => `<option${l.unit === u ? ' selected' : ''}>${u}</option>`).join('')}</select></td>
          ${cell(l, i, 'price', `<input data-bl="${i}" data-k="price" inputmode="numeric" value="${l.price ? money(l.price) : ''}" size="8">`)}
          ${cell(l, i, 'category', `<select data-bl="${i}" data-k="category"><option value="">—</option>${cats.map(c => `<option value="${esc(c.object)}"${l.category === c.object ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select>`)}
          <td><button type="button" class="ghost small" data-bldel="${i}" aria-label="Remove the line">✕</button></td></tr>`; }).join('')}
        </tbody></table>
        <button type="button" class="ghost small" data-bladd>+ Add a line · Tambah</button>
        <p class="btot">Total of the lines: <b>Rp ${money(total)}</b>${b.total ? ` · on the bill: Rp ${money(b.total)}${b.total !== total ? ' <span class="bad-t">≠ check the prices</span>' : ' ✓'}` : ''}</p>
        ${groups.length ? `<p class="muted small">Will write ${groups.length} expense(s): ${groups.map(g => `${esc(g.category)} Rp ${money(g.amount)}${g.buyLines.length ? ` (${g.buyLines.length} to the stock)` : ''}`).join(' · ')}</p>` : ''}
        <fieldset class="field"><legend>Paid with</legend><div class="pays">${pays.map(p => `<button type="button" class="pay${b.payment === p ? ' on' : ''}" data-bpay="${esc(p)}">${esc(p)}</button>`).join('')}</div></fieldset>
        <p class="error" role="alert">${esc(b.err || '')}</p>
        <button type="button" class="primary wide" data-billsave${bad || b.saving ? ' disabled' : ''}>${b.saving ? '…' : 'Validate · Simpan'}</button>
        ${bad ? '<p class="muted small">Fix the red boxes first · Perbaiki kotak merah dulu.</p>' : ''}
        <div class="bnothing">${b.nothing ? `<label class="field"><span>Why is there nothing to record? · Kenapa?</span><input id="billWhy" maxlength="200"></label>
          <button type="button" class="ghost small" data-billnothingok>Save · Simpan</button>` : '<button type="button" class="ghost small" data-billnothing>Nothing to record · Tidak ada</button>'}</div>
        <div class="bretake">${b.retake ? `<p class="muted small">This photo will be thrown away; the shopping waits for a new photo (staff app › 📷 Foto nota). · Foto ini dibuang, ambil foto baru.</p>
          <button type="button" class="ghost small" data-billretakeok>Yes, take it again · Ya, foto ulang</button> <button type="button" class="ghost small" data-billretakeno>Keep it · Simpan</button>`
          : '<button type="button" class="ghost small" data-billretake>📷 Bad photo: take it again · Foto ulang</button>'}</div>
      </div>
    </div>
  </section>`;
}

async function openBill(user, id) {
  const r = await call(user, 'by_bill', { id });
  const b = r.bill, read = b.read || {};
  st.open = { id: b.id, at: b.at, by: b.by, data: b.data, photo: b.photo, shop: read.shop || b.shop || '', total: read.total || b.total || 0, why: read.why || '',
    lines: (read.lines || []).map(l => ({ ...l })), payment: null, err: '', saving: false, nothing: false };
  if (!st.open.lines.length) st.open.lines.push(blankLine());
}
const blankLine = () => ({ written: '', name: '', qty: 1, unit: 'pcs', pack: '', price: 0, category: '', item: '', sure: true, legible: true, fixed: true });

/** Events of the bills card and of the check screen. `redraw()` draws them again; `user`, `cats`, `pays` come from work.js. */
export function bindBills(root, { user, redraw, cats }) {
  root.addEventListener('change', async e => {
    const t = e.target;
    if (t.matches('[data-billcam]') && t.files && t.files[0]) {
      st.sending = true; st.msg = 'Sending and reading the bill…'; redraw();
      try {
        const data = (await shrink(t.files[0])).replace(/^data:image\/jpeg;base64,/, '');
        const r = await call(user, 'by_bill_new', { data, cats: cats.map(c => c.object) }, 90000);
        st.msg = r.read ? `Sent ✓ ${r.lines} line(s) read. Check it on the reception computer · Cek di komputer resepsi.` : `Sent ✓ ${WHY[r.why] || ''}`;
        await loadBills(user);
      } catch (err) { st.msg = err.network ? 'No Internet: take the photo again when it is back.' : err.message; }
      st.sending = false; redraw();
      return;
    }
    const b = st.open, i = t.dataset.bl;
    if (!b || i == null) return;
    const l = b.lines[+i], k = t.dataset.k;
    if (k === 'qty') { const v = Number(String(t.value).replace(',', '.')); l.qty = v > 0 ? v : 1; }
    else if (k === 'price') { const v = parseMoney(t.value); l.price = v || 0; }
    else if (k === 'item') { l.item = t.value; const it = itemOf(t.value); if (it) l.name = it.name; }
    else if (k === 'category') { l.category = t.value; if (!isStock(l.category)) l.item = ''; }
    else l[k] = t.value;
    l.fixed = true; l.sure = true;
    // drawn after the event: redrawing inside a change / blur would remove the field being left
    b.err = ''; setTimeout(redraw, 0);
  });
  root.addEventListener('click', async e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.billopen) {
      st.msg = 'Opening…'; redraw();
      try { await openBill(user, btn.dataset.billopen); st.msg = ''; } catch (err) { st.msg = err.message; }
      redraw(); return;
    }
    const b = st.open;
    if (!b) return;
    if (btn.dataset.billclose !== undefined) { st.open = null; redraw(); return; }
    if (btn.dataset.bladd !== undefined) { b.lines.push(blankLine()); redraw(); return; }
    if (btn.dataset.bldel) { b.lines.splice(+btn.dataset.bldel, 1); if (!b.lines.length) b.lines.push(blankLine()); redraw(); return; }
    if (btn.dataset.bpay) { b.payment = btn.dataset.bpay; redraw(); return; }
    if (btn.dataset.billnothing !== undefined) { b.nothing = true; redraw(); return; }
    // owner 22/12: a bad photo is thrown away and taken again; the shopping itself is not touched (it waits for its bill again)
    if (btn.dataset.billretake !== undefined) { b.retake = true; redraw(); return; }
    if (btn.dataset.billretakeno !== undefined) { b.retake = false; redraw(); return; }
    if (btn.dataset.billretakeok !== undefined) {
      try { await call(user, 'by_bill_done', { id: b.id, outcome: 'retake' }); st.open = null; st.msg = 'Photo thrown away: take the bill again in the staff app (📷 Foto nota).'; await loadBills(user); }
      catch (err) { b.err = err.message; }
      redraw(); return;
    }
    if (btn.dataset.billreread !== undefined) {
      b.err = 'Reading again…'; redraw();
      try {
        const r = await call(user, 'by_bill_reread', { id: b.id, cats: cats.map(c => c.object) }, 90000);
        if (r.read) { const keep = b.payment; await openBill(user, b.id); st.open.payment = keep; } else b.err = WHY[r.why] || 'Not read';
      } catch (err) { b.err = err.message; }
      redraw(); return;
    }
    if (btn.dataset.billnothingok !== undefined) {
      const why = (root.querySelector('#billWhy') || {}).value || '';
      if (why.trim().length < 3) { b.err = 'Write why · Tulis alasannya.'; redraw(); return; }
      try { await call(user, 'by_bill_done', { id: b.id, outcome: 'nothing', note: why.trim() }); st.open = null; st.msg = 'Bill closed: nothing recorded.'; await loadBills(user); }
      catch (err) { b.err = err.message; }
      redraw(); return;
    }
    if (btn.dataset.billsave !== undefined) {
      if (b.lines.some(l => lineFlags(l).red.length)) { b.err = 'Fix the red boxes first.'; redraw(); return; }
      if (!b.payment) { b.err = 'Choose how it was paid.'; redraw(); return; }
      b.saving = true; b.err = ''; redraw();
      try {
        const groups = groupsOf(b.lines, st.stock, b.shop);
        const ids = [];
        for (const g of groups) {
          const ts = await nextTs();
          ids.push(ts);
          await enqueue('expense', { ts, object: g.category, amount: g.amount, payment: b.payment, date: today(), comment: g.comment,
            ...(g.buyLines.length ? { buyLines: g.buyLines } : {}), photo: b.photo || '', shop: b.shop || '' });
        }
        await call(user, 'by_bill_done', { id: b.id, outcome: 'saved', expenses: ids,
          lines: b.lines.map(l => ({ written: l.written || l.name, category: l.category, item: l.item === NOT_STOCK ? '' : l.item })) });
        st.open = null; st.msg = `Recorded ✓ ${groups.length} expense(s).`;
        await loadBills(user);
      } catch (err) { b.err = err.message; b.saving = false; }
      redraw();
    }
  });
}
