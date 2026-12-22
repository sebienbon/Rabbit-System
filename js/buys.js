// What was bought (owner 22/12): on the Expense screen, a photo of the note read by the AI, and for Restaurant / Bar /
// Cleaning the lines of what was bought (an item of the bar POS, how much, the price). They go with the expense op
// (buyLines, photo, shop) and the bar POS puts them in its stock (40.Buys.gs). Made for the reception phone: one big
// photo button, then lines to check. Nothing here is needed to record an expense.
import { api } from './api.js';
import { tokenFor } from './auth.js';
import { db } from './db.js';
import { money, parseMoney } from './shift.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const UNITS = ['kg', 'g', 'L', 'ml', 'pcs'];
const DEFAULT_STOCK = { Restaurant: 'restaurant', Bar: 'bar', Cleaning: 'cleaning' };

let list = null, stock = DEFAULT_STOCK, ai = false, loading = null;
/** The POS's items (asked once, kept on this device for when the Internet is down). */
export async function loadBuyItems(username) {
  if (list) return list;
  if (!loading) loading = (async () => {
    try {
      const r = await api('by_list', { token: await tokenFor(username) }, 20000);
      list = r.items || []; stock = r.stock || DEFAULT_STOCK; ai = !!r.ai;
      await db.set('buyItems', { list, stock, ai });
    } catch {
      const kept = await db.get('buyItems');
      if (kept) ({ list, stock, ai } = kept); else list = [];
    }
    loading = null;
    return list;
  })();
  return loading;
}
export const isStockExpense = obj => !!(obj && stock[obj]);
const itemOf = id => (list || []).find(i => i.id === id) || null;

/** Search an item: every word typed in its name, English name or packs, accents and case ignored; the expense's kind first. */
function search(q, kind) {
  const words = norm(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  return (list || []).map(i => {
    const hay = norm([i.name, i.en, ...(i.packs || []).map(p => p.name)].join(' '));
    if (!words.every(w => hay.includes(w))) return null;
    return { i, score: (norm(i.name).startsWith(words[0]) ? 0 : 1) + (i.kind === kind ? 0 : 2) };
  }).filter(Boolean).sort((a, b) => a.score - b.score || a.i.name.localeCompare(b.i.name)).slice(0, 6).map(x => x.i);
}

const blankLine = () => ({ id: '', name: '', q: '', qty: null, unit: 'pcs', pack: '', price: null, rare: false });
export const buyState = ex => (ex.buy = ex.buy || { lines: [], photo: '', shop: '', busy: false, msg: '', preview: '' });
export const buyBusy = ex => !!(ex && ex.buy && (ex.buy.lines.length || ex.buy.photo));

/** What goes with the expense op. */
export function buyPayload(ex) {
  const b = ex.buy;
  if (!b) return {};
  const lines = isStockExpense(ex.item) ? b.lines.filter(l => (l.id || l.name.trim()) && l.qty > 0).map(l => ({
    id: l.id, name: l.id ? '' : l.name.trim(), qty: l.qty, unit: l.pack ? 'pack' : l.unit, pack: l.pack || '', price: l.price || 0, rare: !!l.rare })) : [];
  return { ...(lines.length ? { buyLines: lines } : {}), ...(b.photo ? { photo: b.photo } : {}), ...(b.shop ? { shop: b.shop } : {}) };
}

function unitOptions(l) {
  const it = itemOf(l.id);
  const packs = it ? (it.packs || []) : [];
  const cur = l.pack ? 'pack:' + l.pack : l.unit;
  return UNITS.map(u => `<option value="${u}"${cur === u ? ' selected' : ''}>${u}</option>`).join('') +
    packs.map(p => `<option value="pack:${esc(p.id)}"${cur === 'pack:' + p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
}
function lineHtml(l, i) {
  const known = !!l.id;
  return `<li class="bline" data-bl="${i}">
    <div class="bl-what">
      <input class="bl-q" data-bq="${i}" value="${esc(known ? (itemOf(l.id)?.name || l.name) : l.name)}" placeholder="What was bought (eggs, tomat…)" autocomplete="off" enterkeyhint="done">
      <span class="bl-tag ${known ? 'ok' : 'new'}">${known ? 'in the POS ✓' : l.name ? 'not in the POS list' : ''}</span>
      <ul class="bl-sug" data-bsug="${i}" hidden></ul>
    </div>
    <div class="bl-row">
      <input class="bl-qty" data-bqty="${i}" inputmode="decimal" value="${l.qty ?? ''}" placeholder="Qty" aria-label="Quantity">
      <select class="bl-unit" data-bunit="${i}" aria-label="Unit">${unitOptions(l)}</select>
      <span class="moneybox bl-price"><span class="cur">Rp</span><input data-bprice="${i}" inputmode="numeric" value="${l.price ? money(l.price) : ''}" placeholder="Price" aria-label="Price of this line"></span>
      <button type="button" class="bl-del" data-bdel="${i}" aria-label="Remove this line">✕</button>
    </div>
    <label class="check small bl-rare"><input type="checkbox" data-brare="${i}" ${l.rare ? 'checked' : ''}> Rarely bought <small>(jarang dibeli: not on the usual list)</small></label>
  </li>`;
}

/** The section, inside the expense form. */
export function buyHtml(ex) {
  const b = buyState(ex);
  const lines = isStockExpense(ex.item);
  return `<div class="buys" id="buyBox">
    <div class="b-photo">
      <label class="ghost b-cam${b.busy ? ' busy' : ''}">${b.busy ? 'Reading the note…' : b.photo ? '📷 Take the photo again' : '📷 Photo of the note'}
        <input type="file" accept="image/*" capture="environment" data-bcam hidden ${b.busy ? 'disabled' : ''}></label>
      ${b.preview ? `<img class="b-thumb" src="${b.preview}" alt="The note">` : ''}
      ${b.photo && !b.busy ? '<span class="badge">Photo kept ✓</span>' : ''}
    </div>
    ${b.msg ? `<p class="b-msg">${esc(b.msg)}</p>` : ''}
    ${lines ? `<fieldset class="field b-lines"><legend>What was bought <em>for the bar POS stock</em></legend>
      ${b.lines.length ? `<ul class="blines">${b.lines.map(lineHtml).join('')}</ul>` : '<p class="muted small">Take the photo of the note, or add the lines by hand.</p>'}
      <button type="button" class="link" data-badd>+ Add a line</button>
    </fieldset>` : ''}
  </div>`;
}

/** Shrinks the photo on the phone (≤ 1600 px, JPEG): a few hundred KB to send. */
export function shrink(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('not an image')); };
    img.src = url;
  });
}

const WHY = {
  no_key: 'Photo kept. The AI is not set up yet: add the lines by hand.',
  limit: 'Photo kept. The AI has read enough notes today: add the lines by hand.',
  failed: 'Photo kept. The AI could not answer: add the lines by hand.',
  unreadable: 'Photo kept. The AI could not read this note: add the lines by hand, or take the photo again.',
};

/**
 * Events of the section. `redraw()` draws the section again (not the whole form: what is typed elsewhere stays);
 * `setAmount(n)` fills the amount when it is still empty.
 */
export function bindBuys(form, ex, { username, redraw, setAmount }) {
  const b = buyState(ex);
  form.addEventListener('change', async e => {
    const t = e.target;
    if (t.dataset.bcam !== undefined && t.files && t.files[0]) {
      let data;
      try { data = await shrink(t.files[0]); } catch { b.msg = 'This is not a photo. Try again.'; return redraw(); }
      b.busy = true; b.msg = ''; b.preview = data; redraw();
      try {
        const r = await api('by_scan', { token: await tokenFor(username), data, object: ex.item || '' }, 60000);
        b.photo = r.photo; b.shop = r.shop || '';
        if (r.ai) {
          const got = (r.lines || []).map(l => ({ ...blankLine(), id: l.id, name: l.name, qty: l.qty, unit: l.pack ? 'pcs' : l.unit, pack: l.pack, price: l.price || null }));
          if (got.length && isStockExpense(ex.item)) b.lines = got;
          if (r.total) setAmount(r.total);
          b.msg = !r.readable ? WHY.unreadable : !isStockExpense(ex.item) ? 'Photo kept.' + (r.total ? ` Total read: Rp ${money(r.total)}.` : '')
            : got.length ? `The AI read ${got.length} line(s)${r.shop ? ' from ' + r.shop : ''}: check each one before recording.` : WHY.unreadable;
        } else b.msg = WHY[r.why] || 'Photo kept.';
      } catch (err) {
        b.msg = err.network ? 'No Internet: the photo could not be sent. Add the lines by hand, or try again later.' : err.message;
      }
      b.busy = false; redraw();
      return;
    }
    if (t.dataset.bunit !== undefined) {
      const l = b.lines[+t.dataset.bunit]; const v = t.value;
      if (v.startsWith('pack:')) { l.pack = v.slice(5); } else { l.pack = ''; l.unit = v; }
    }
    if (t.dataset.brare !== undefined) b.lines[+t.dataset.brare].rare = t.checked;
  });
  form.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.bq !== undefined) {
      const i = +t.dataset.bq, l = b.lines[i];
      l.name = t.value; l.id = ''; l.pack = '';
      const tag = t.parentElement.querySelector('.bl-tag'); tag.className = 'bl-tag new'; tag.textContent = t.value.trim() ? 'not in the POS list' : '';
      const ul = form.querySelector(`[data-bsug="${i}"]`), found = search(t.value, stock[ex.item]);
      ul.innerHTML = found.map(it => `<li><button type="button" data-bpick="${i}" data-id="${esc(it.id)}">${esc(it.name)}${it.en && it.en !== it.name ? ` <small>${esc(it.en)}</small>` : ''}</button></li>`).join('');
      ul.hidden = !found.length;
    }
    if (t.dataset.bqty !== undefined) { const v = Number(String(t.value).replace(',', '.')); b.lines[+t.dataset.bqty].qty = v > 0 ? v : null; }
    if (t.dataset.bprice !== undefined) { const v = parseMoney(t.value); t.value = v === null ? '' : money(v); b.lines[+t.dataset.bprice].price = v; }
  });
  // Enter in a line never records the expense (the phone's "done" key)
  form.addEventListener('keydown', e => {
    const t = e.target;
    if (e.key === 'Enter' && (t.dataset.bq !== undefined || t.dataset.bqty !== undefined || t.dataset.bprice !== undefined)) { e.preventDefault(); t.blur(); }
  });
  form.addEventListener('click', e => {
    const x = e.target.closest('button');
    if (!x) return;
    if (x.dataset.badd !== undefined) { b.lines.push(blankLine()); redraw(); form.querySelector(`[data-bq="${b.lines.length - 1}"]`)?.focus(); }
    if (x.dataset.bdel !== undefined) { b.lines.splice(+x.dataset.bdel, 1); redraw(); }
    if (x.dataset.bpick !== undefined) {
      const l = b.lines[+x.dataset.bpick], it = itemOf(x.dataset.id);
      if (it) { l.id = it.id; l.name = it.name; if (!l.pack) l.unit = it.unit; }
      redraw();
      form.querySelector(`[data-bqty="${x.dataset.bpick}"]`)?.focus();
    }
  });
}
