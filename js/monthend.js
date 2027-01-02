// Month-end tasks (owner 08/12): a banner at the top of the reception for every account, and the list to tick.
// The state comes with every pull (kv monthEnd, from 36.MonthEnd.gs), so the banner shows without Internet; ticking
// needs the Internet (each tick is written at once in the tab UI_MonthEnd with the name and the time).
//   day before the last day: a quiet line · last day: ORANGE · the 1st: ORANGE (safe count), RED if a task of the
//   last day is missing · from the 2nd: RED until everything is ticked. Seb gets an e-mail the 2nd in the morning.
import { db } from './db.js';
import { api } from './api.js';
import { tokenFor } from './auth.js';
import { ledgerView } from './ledger.js';
import { money } from './shift.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dm = ymd => ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : '';
const when = iso => { const d = new Date(iso); if (isNaN(d)) return ''; const p = n => String(n).padStart(2, '0'); return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const tsDay = ts => ts ? `${ts.slice(6, 8)}/${ts.slice(4, 6)}` : '';

// What each task is, in the words of the desk (EN / ID). The server only knows the keys.
const TEXT = {
  unpaid: {
    en: { title: 'Unpaid guests (rooms and bar)', how: [
      'Below: every guest bill that still has something unpaid (rooms, tours, bar put on the room), oldest first.',
      'For each guest who has <b>already left</b>: contact them to pay (WhatsApp, e-mail, Beds24 message), or write why in the note (e.g. “agency pays”, “paid by transfer, waiting”). A guest still here: nothing to do.',
      'The list also has the <b>bar notes still open</b> (hotel guests, staff, outside guests, walk-ins): same thing, a guest who left = chase or justify in the note.',
      '<b>Staff</b>: nothing to do, their bar notes are taken from the salary (GAJI button).',
      'If the bar till shows <b>“Sheet: N waiting”</b>, some bar notes are not here yet: tap it on the till to send them, then look again before ticking.',
      'Tick when every bill of a guest who left is chased or justified.'] },
    id: { title: 'Tamu belum bayar (kamar dan bar)', how: [
      'Di bawah: semua tagihan tamu yang masih ada yang belum dibayar (kamar, tour, bar ke kamar), yang paling lama di atas.',
      'Untuk setiap tamu yang <b>sudah pergi</b>: hubungi untuk bayar (WhatsApp, e-mail, pesan Beds24), atau tulis alasannya di catatan (misalnya “agen yang bayar”, “bayar transfer, menunggu”). Tamu yang masih di sini: tidak perlu apa-apa.',
      'Daftar ini juga berisi <b>nota bar yang masih terbuka</b> (tamu hotel, staf, tamu luar, walk-in): sama saja, tamu yang sudah pergi = tagih atau jelaskan di catatan.',
      '<b>Staf</b>: tidak perlu apa-apa, nota bar mereka dipotong dari gaji (tombol GAJI).',
      'Kalau kasir bar menunjukkan <b>“Sheet: N waiting”</b>, ada nota bar yang belum masuk ke sini: tekan tombol itu di kasir untuk mengirimnya, lalu lihat lagi sebelum centang.',
      'Centang kalau semua tagihan tamu yang sudah pergi sudah ditagih atau dijelaskan.'] },
  },
  beds24: {
    en: { title: 'Beds24 check (Custom report)', how: [
      '<b>Why:</b> a room payment can be <b>forgotten</b> (money taken, never recorded) or <b>disappear</b> (deleted or changed in Beds24 by mistake). The sync copies the Beds24 payments to the sheet, but it cannot see a payment that nobody typed.',
      '1. In Beds24, open the saved report <b>“Custom report”</b> and choose this month (from the 1st to today).',
      '2. Look at every booking that <b>checked out this month</b>: its balance must be <b>0</b>.',
      '3. Balance not 0: look at the guest’s bill here (Guest bills). Paid at the desk but not in Beds24 → add the payment in Beds24 (same amount, same way of paying). Really not paid → it goes in “Unpaid guests”.',
      '4. A payment in Beds24 you do not recognise, or a payment you took that is not in Beds24 → write it in the note (guest, amount, date) and tell Seb.',
      '5. Tick when every booking of the month is checked.'] },
    id: { title: 'Cek Beds24 (Custom report)', how: [
      '<b>Kenapa:</b> pembayaran kamar bisa <b>terlupa</b> (uang diterima, tidak dicatat) atau <b>hilang</b> (terhapus atau berubah di Beds24 karena salah). Sinkronisasi menyalin pembayaran Beds24 ke sheet, tapi tidak bisa melihat pembayaran yang tidak pernah diketik.',
      '1. Di Beds24, buka laporan <b>“Custom report”</b> yang tersimpan, pilih bulan ini (tanggal 1 sampai hari ini).',
      '2. Lihat setiap booking yang <b>check-out bulan ini</b>: saldonya harus <b>0</b>.',
      '3. Saldo bukan 0: lihat tagihan tamu di sini (Guest bills). Sudah bayar di resepsionis tapi tidak ada di Beds24 → tambahkan pembayaran di Beds24 (jumlah sama, cara bayar sama). Memang belum bayar → masuk ke “Tamu belum bayar”.',
      '4. Pembayaran di Beds24 yang tidak kamu kenal, atau pembayaran yang kamu terima tapi tidak ada di Beds24 → tulis di catatan (tamu, jumlah, tanggal) dan kasih tahu Seb.',
      '5. Centang kalau semua booking bulan ini sudah dicek.'] },
  },
  commissions: {
    en: { title: 'Commissions: my sales are in my name', how: [
      'Open <b>Commissions</b> (Sell › Commissions). Check that every sale of the month in your name is really yours, and that none of your sales is in the name of a colleague or Seb.',
      'A wrong name: move the sale to the right person there.',
      '<b>Each receptionist ticks for himself.</b>'] },
    id: { title: 'Komisi: penjualan saya atas nama saya', how: [
      'Buka <b>Commissions</b> (Sell › Commissions). Cek semua penjualan bulan ini atas namamu memang punyamu, dan tidak ada penjualanmu atas nama teman atau Seb.',
      'Nama salah: pindahkan penjualan ke orang yang benar di sana.',
      '<b>Setiap resepsionis centang sendiri.</b>'] },
  },
  partners: {
    en: { title: 'Partner bills', how: [
      'In <b>Sell</b> › <b>Partners</b>: make the bill of the month for each partner (syhaka, Semaya, Wijaya Lombok, Wijaya Bali…) and send it.',
      'Ask each partner for their bill to us.',
      'Less urgent than the rest: it can be done until the evening.'] },
    id: { title: 'Tagihan partner', how: [
      'Di <b>Sell</b> › <b>Partners</b>: buat tagihan bulan ini untuk setiap partner (syhaka, Semaya, Wijaya Lombok, Wijaya Bali…) dan kirim.',
      'Minta tagihan mereka ke kita dari setiap partner.',
      'Tidak seurgent yang lain: bisa sampai malam.'] },
  },
  safe: {
    en: { title: 'Count of the safe', how: [
      'The <b>1st of the month at the shift handover (~14:00)</b>: tab <b>Cash box</b> › <b>Count the safe</b>, the two receptionists together (alone if you are alone).',
      '<b>NOT on the last day of the month</b>: the last afternoon and evening must be in the count. A count done on the 31st does not close the month: it has to be done again on the 1st.',
      'This task ticks itself when the count is finished. The month is closed automatically the night after.'] },
    id: { title: 'Hitung brankas', how: [
      '<b>Tanggal 1 saat ganti shift (~14:00)</b>: tab <b>Cash box</b> › <b>Count the safe</b>, dua resepsionis bersama (sendiri kalau sendirian).',
      '<b>JANGAN di hari terakhir bulan</b>: sore dan malam terakhir harus masuk hitungan. Hitungan tanggal 31 tidak menutup bulan: harus dihitung lagi tanggal 1.',
      'Tugas ini tercentang sendiri kalau hitungan selesai. Bulan ditutup otomatis malam berikutnya.'] },
  },
};
// The tab each task opens (needs an open shift: the tabs are there only then).
const OPENS = { partners: { tab: 'sell', view: 'partners', en: 'Open Partners', id: 'Buka Partners' }, commissions: { tab: 'sell', view: 'comm', en: 'Open Commissions', id: 'Buka Commissions' },
  safe: { tab: 'cash', cashView: 'safe', en: 'Open the safe count', id: 'Buka hitung brankas' }, unpaid: { tab: 'bills', en: 'Open Guest bills', id: 'Buka Guest bills' } };

const W = {
  en: { soon: m => `Tomorrow is the last day of ${m}: you can already start the month-end tasks.`,
    orange: (m, n) => `Last day of ${m}: ${n} month-end task${n > 1 ? 's' : ''} to do today. The count of the safe: tomorrow, not today.`,
    first: (m, n) => `Today, at the shift handover (~14:00): count of the safe for ${m}.`,
    red: (m, n) => `${n} month-end task${n > 1 ? 's' : ''} of ${m} not done yet!`,
    open: 'Open the list', heading: m => `Month-end tasks · ${m}`, close: 'Close',
    lastDay: d => `Last day (${d})`, first1: d => `The 1st (${d}), ~14:00`, done: 'Done', undo: 'Undo', note: 'Note (optional)', noteOk: 'Note',
    tick: 'Done — tick', auto: 'ticked by the count of the safe', shiftFirst: 'Open your shift first to reach this tab.',
    noNet: 'No Internet: nothing ticked. Try again when the connection is back.', unpaidNone: 'No unpaid guest bill now.',
    ticked: 'Ticked by', lang: 'Bahasa Indonesia', all: 'Everything is ticked. Thank you!', each: 'Ticked by:' },
  id: { soon: m => `Besok hari terakhir ${m}: tugas akhir bulan sudah bisa dimulai.`,
    orange: (m, n) => `Hari terakhir ${m}: ${n} tugas akhir bulan untuk hari ini. Hitung brankas: besok, bukan hari ini.`,
    first: (m, n) => `Hari ini, saat ganti shift (~14:00): hitung brankas untuk ${m}.`,
    red: (m, n) => `${n} tugas akhir bulan ${m} belum selesai!`,
    open: 'Buka daftar', heading: m => `Tugas akhir bulan · ${m}`, close: 'Tutup',
    lastDay: d => `Hari terakhir (${d})`, first1: d => `Tanggal 1 (${d}), ~14:00`, done: 'Selesai', undo: 'Batal', note: 'Catatan (boleh kosong)', noteOk: 'Catatan',
    tick: 'Selesai — centang', auto: 'tercentang oleh hitung brankas', shiftFirst: 'Buka shift dulu untuk masuk ke tab ini.',
    noNet: 'Tidak ada Internet: belum tercentang. Coba lagi kalau koneksi kembali.', unpaidNone: 'Tidak ada tagihan tamu yang belum dibayar.',
    ticked: 'Dicentang oleh', lang: 'English', all: 'Semua sudah dicentang. Terima kasih!', each: 'Dicentang oleh:' },
};
const lang = ui => ui.meLang || 'en';

/** The banner (top of the reception, every account). Empty when nothing is due. */
export async function monthEndBanner(ui) {
  const st = await db.get('monthEnd');
  if (!st || !st.tasks) return '';
  if (ui.meOpen) return await monthEndPanel(ui, st);
  if (!st.tone) return '';
  const w = W[lang(ui)];
  const text = st.tone === 'soon' ? w.soon(st.label) : st.tone === 'red' ? w.red(st.label, st.left)
    : st.phase === 'first' ? w.first(st.label, st.left) : w.orange(st.label, st.tasks.filter(t => t.due === 'last' && !t.done).length);
  return `<button type="button" class="mebanner" data-tone="${esc(st.tone)}" data-me="open"><span class="metxt">${esc(text)}</span><span class="mego">${esc(w.open)} ›</span></button>`;
}

async function monthEndPanel(ui, st) {
  const L = lang(ui), w = W[L], user = ui.user, manager = user.role === 'manager' || user.role === 'admin';
  const shiftOpen = !!ui.meShiftOpen;
  const unpaid = await unpaidList();
  const rows = st.tasks.map(t => {
    const tx = TEXT[t.key][L], mine = (t.ticks || []).some(k => k.username === user.username);
    const done = t.each ? mine : !!t.done;
    const due = t.due === 'last' ? w.lastDay(dm(st.lastDay)) : w.first1(dm(st.firstDay));
    const ticks = (t.ticks || []).map(k => `<li><b>${esc(k.name)}</b> ${esc(when(k.at))}${k.note ? ` · ${esc(k.note)}` : ''}${k.username === user.username || (manager && !t.each) ? ` <button type="button" class="link" data-me="undo" data-task="${t.key}" ${k.username !== user.username ? `title="${esc(k.name)}"` : ''}>${esc(w.undo)}</button>` : ''}</li>`).join('');
    const auto = t.done && t.done.auto ? `<li><b>${esc(t.done.name)}</b> ${esc(when(t.done.at))} · ${esc(w.auto)}</li>` : '';
    const go = OPENS[t.key];
    const goBtn = go ? (shiftOpen ? `<button type="button" class="ghost small" data-me="go" data-task="${t.key}">${esc(go[L])}</button>` : `<span class="muted small">${esc(w.shiftFirst)}</span>`) : '';
    const tooEarly = t.due === 'first' && (st.phase === 'early' || st.phase === 'last');
    const form = done || tooEarly ? '' : `<div class="metick"><input type="text" maxlength="500" data-menote="${t.key}" placeholder="${esc(w.note)}" aria-label="${esc(w.note)}">
      <button type="button" class="primary small" data-me="tick" data-task="${t.key}">${esc(w.tick)}</button></div>`;
    const extra = t.key === 'unpaid' && !done ? unpaidHtml(unpaid, w) : '';
    return `<li class="metask${t.done ? ' done' : ''}" data-key="${t.key}">
      <div class="mehead"><span class="mebox" aria-hidden="true">${t.done ? '✓' : ''}</span><b>${esc(tx.title)}</b><span class="medue">${esc(due)}</span></div>
      ${ticks || auto ? `<ul class="meticks">${auto}${ticks}</ul>` : ''}
      ${done ? '' : `<div class="mehow">${tx.how.map(p => `<p>${p}</p>`).join('')}</div>`}
      ${extra}
      ${done ? '' : `<div class="meacts">${goBtn}</div>`}${form}</li>`;
  }).join('');
  return `<section class="card monthend" data-tone="${esc(st.tone)}">
    <div class="mehdr"><h2>${esc(w.heading(st.label))}</h2>
      <span class="row"><button type="button" class="ghost small" data-me="lang">${esc(w.lang)}</button><button type="button" class="ghost small" data-me="close">${esc(w.close)}</button></span></div>
    ${ui.meError ? `<p class="error" role="alert">${esc(ui.meError)}</p>` : ''}
    ${!st.left ? `<p class="note ok">${esc(w.all)}</p>` : ''}
    <ul class="metasks">${rows}</ul></section>`;
}

/** Guest bills with something unpaid now (same lines as Guest bills), oldest first. */
async function unpaidList() {
  const lines = await ledgerView();
  const by = new Map();
  for (const l of lines) if (l.type === 'Income' && l.payment === 'Unpaid') {
    const u = by.get(l.guest) || { guest: l.guest, total: 0, count: 0, oldest: l.ts };
    u.total += l.total || 0; u.count++; if (l.ts < u.oldest) u.oldest = l.ts;
    by.set(l.guest, u);
  }
  return [...by.values()].sort((a, b) => (a.oldest < b.oldest ? -1 : 1));
}
function unpaidHtml(list, w) {
  if (!list.length) return `<p class="muted">${esc(w.unpaidNone)}</p>`;
  return `<table class="meunpaid"><tbody>${list.map(u => `<tr><td>${esc(tsDay(u.oldest))}</td><td>${esc(u.guest)}</td><td class="num">Rp ${money(u.total)}</td><td class="muted">${u.count} line${u.count > 1 ? 's' : ''}</td></tr>`).join('')}</tbody></table>`;
}

/** One listener for the banner and the list (installed once by app.js). */
export function bindMonthEnd(getUi, render) {
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-me]');
    if (!b) return;
    const ui = getUi();
    if (!ui.user) return;
    const a = b.dataset.me, key = b.dataset.task;
    if (a === 'open') { ui.meOpen = true; ui.meError = ''; render(); return; }
    if (a === 'close') { ui.meOpen = false; ui.meError = ''; render(); return; }
    if (a === 'lang') { ui.meLang = lang(ui) === 'en' ? 'id' : 'en'; render(); return; }
    if (a === 'go') {
      const go = OPENS[key]; if (!go) return;
      ui.meOpen = false; ui.tab = go.tab; ui.cashView = go.cashView || null; ui.sellView = go.view || null; ui.billGuest = null; render(); return;
    }
    if (a !== 'tick' && a !== 'undo') return;
    const note = (document.querySelector(`[data-menote="${key}"]`) || {}).value || ''; // read before any wait
    const st = await db.get('monthEnd'); if (!st) return;
    b.disabled = true;
    try {
      const r = await api(a === 'tick' ? 'me_tick' : 'me_undo', { token: await tokenFor(ui.user.username), month: st.month, task: key, note: note.trim() }, 30000);
      if (r.monthEnd) await db.set('monthEnd', r.monthEnd);
      ui.meError = '';
    } catch (err) {
      ui.meError = err.network ? W[lang(ui)].noNet : err.message;
      b.disabled = false;
    }
    render();
  });
}
