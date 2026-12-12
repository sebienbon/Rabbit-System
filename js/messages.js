// Guest messages of Booking.com / Airbnb / Expedia (owner 10/12): a banner at the TOP of the reception, an alert
// (sound + notification) when a new one arrives, and the conversations to read. Read only for now: the desk answers
// in Beds24 until 11/12; since then every desk account answers from here (the name of the sender is kept).
// The list comes with every pull (kv messages, from 37.Messages.gs, which reads Beds24 every 5 minutes).
// Under the answer box: automatic suggestions (none yet, owner 11/12 "prévoir") then the quick replies of the tab UI_Replies.
// Hostelworld does not share its messages: they stay in the Hostelworld Inbox.
// Emails of the hostel mailbox (owner 12/12): same list, channel 'email'; an answer is sent from the hostel address
// by the mailbox script within 5 minutes ("waiting to be sent" until then). WhatsApp: on the reception phone (a line
// at the top of the window says it, owner 12/12).
import { db } from './db.js';
import { api } from './api.js';
import { tokenFor } from './auth.js';
import { notifyOnce } from './gearcore.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CHANNELS = { booking: 'Booking.com', bookingcom: 'Booking.com', airbnb: 'Airbnb', expedia: 'Expedia', vrbo: 'Vrbo', email: 'Email' };
export const channelName = c => CHANNELS[String(c || '').toLowerCase().replace(/[^a-z]/g, '')] || (c ? String(c) : 'Beds24');
const when = iso => { const d = new Date(iso); if (isNaN(d)) return ''; const p = n => String(n).padStart(2, '0'); return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const dm = ymd => /^\d{4}-\d\d-\d\d/.test(ymd || '') ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : '';
const who = t => t.guest || (t.mail ? 'Email' : `Booking ${t.bookingId}`);

// ---------- the alert: once per new message on this computer ----------
const ALERTED = 'rabbitMsgAlerted';
function alerted() { try { return new Set(JSON.parse(localStorage.getItem(ALERTED) || '[]')); } catch { return new Set(); } }
function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.22].forEach(at => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.18);
      o.start(ctx.currentTime + at); o.stop(ctx.currentTime + at + 0.2);
    });
    setTimeout(() => ctx.close().catch(() => {}), 1000);
  } catch { /* no sound on this browser */ }
}
function alertNew(st) {
  const seen = alerted(), fresh = [];
  for (const t of st.threads || []) for (const id of t.newIds || []) if (!seen.has(id)) { fresh.push(t); seen.add(id); }
  if (!fresh.length) return false;
  try { localStorage.setItem(ALERTED, JSON.stringify([...seen].slice(-300))); } catch { /* private mode */ }
  beep();
  for (const t of fresh) notifyOnce('msg:' + t.bookingId + ':' + t.last, `New message · ${channelName(t.channel)}`,
    `${who(t)}: ${((t.messages || []).slice(-1)[0] || {}).text || ''}`.slice(0, 180), './');
  return true;
}

/** The banner (top of the reception). Empty when the messages are not switched on. */
export async function messagesBanner(ui) {
  const st = await db.get('messages');
  if (!st || !st.on) return '';
  const isNewAlert = alertNew(st);
  if (ui.msgOpen) return messagesPanel(ui, st);
  const n = st.newCount || 0;
  if (!n) return ''; // nothing new: only the ✉ icon in the top bar (owner 11/12)
  const from = [...new Set((st.threads || []).filter(t => t.isNew).map(t => channelName(t.channel)))].join(', ');
  const ask = 'Notification' in window && Notification.permission === 'default'
    ? '<button type="button" class="ghost small" data-notifyon>Turn on alerts</button>' : '';
  return `<div class="msgwrap"><button type="button" class="msgbanner${isNewAlert ? ' ring' : ''}" data-msg="open"><span class="msgtxt">✉ ${n} new guest message${n > 1 ? 's' : ''} (${esc(from)})</span><span class="msggo">Read ›</span></button>${ask}</div>`;
}

const isBooking = t => /booking/i.test(String(t.channel || ''));
/** Height of the answer box: the whole text visible once a suggestion is chosen (3 to 18 lines, owner 12/12). */
const rowsFor = text => Math.min(18, Math.max(3, String(text || '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 70)), 0) + 1));
/** The answer box of an open conversation: suggestions (later), quick replies, the text, Send. */
function replyBox(ui, st, t) {
  const draft = (ui.msgDraft || {})[t.bookingId] || '';
  const chips = [...(t.suggestions || []).map(x => ({ label: '✨ ' + (x.label || 'Suggestion'), text: x.text || x })), ...(st.replies || [])];
  return `<div class="msgreply">
    ${chips.length ? `<div class="msgchips">${chips.map((c, i) => `<button type="button" class="ghost small" data-msg="chip" data-book="${esc(t.bookingId)}" data-i="${i}" title="${esc(c.text)}">${esc(c.label)}</button>`).join('')}</div>` : ''}
    <textarea rows="${rowsFor(draft)}" maxlength="2000" data-msgtext="${esc(t.bookingId)}" placeholder="Write an answer to ${esc(who(t))}…" aria-label="Answer">${esc(draft)}</textarea>
    <div class="msgsend"><span class="muted small">${isBooking(t) ? 'Booking.com: no web links, no * or @.' : t.mail ? 'Sent by email from the hostel address (within 5 minutes).' : 'Sent in ' + esc(channelName(t.channel)) + ' through Beds24.'}</span>
      <button type="button" class="primary small" data-msg="send" data-book="${esc(t.bookingId)}"${ui.msgSending ? ' disabled' : ''}>${ui.msgSending ? 'Sending…' : 'Send'}</button></div></div>`;
}

function messagesPanel(ui, st) {
  const threads = st.threads || [];
  const list = threads.map(t => {
    const open = ui.msgThread === t.bookingId;
    const last = (t.messages || []).slice(-1)[0] || {};
    const head = `<button type="button" class="msghead" data-msg="thread" data-book="${esc(t.bookingId)}" aria-expanded="${open}">
      ${t.isNew ? '<span class="msgdot" aria-label="new"></span>' : ''}<span class="msgch">${esc(channelName(t.channel))}</span>
      <b>${esc(who(t))}</b><span class="muted small">${t.arrival ? esc(dm(t.arrival)) + '–' + esc(dm(t.departure)) : ''}</span>
      <span class="msgwhen">${esc(when(t.last))}</span></button>`;
    const body = open ? `<ol class="msgchat">${(t.messages || []).map(m => `<li class="${m.from === 'guest' ? 'g' : 'h'}"><span class="msgmeta">${m.from === 'guest' ? esc(who(t)) : 'Rabbit Tree' + (m.by ? ' (' + esc(m.by) + ')' : '')} · ${esc(when(m.at))}${m.pending ? ' · waiting to be sent…' : ''}</span><p>${esc(m.text)}</p></li>`).join('')}</ol>
      ${replyBox(ui, st, t)}
      <p class="muted small">${t.mail ? 'Email conversation' + (t.email ? ' with ' + esc(t.email) : '') + '.' : 'Booking ' + esc(t.bookingId) + '.'} ${t.seen ? `Opened here by ${esc(t.seen.by)} ${esc(when(t.seen.at))}.` : ''}</p>
      ${t.mail ? `<p class="small"><button type="button" class="ghost small" data-msg="notguest" data-book="${esc(t.bookingId)}"${ui.msgSending ? ' disabled' : ''}>Not a guest</button> <span class="muted">A company, an agency, a supplier…: hidden here, and the next emails of ${t.email ? esc(t.email) : 'this address'} are left out.</span></p>` : ''}`
      : `<p class="msgpeek">${last.from === 'guest' ? '' : '↩ '}${esc(String(last.text || '').slice(0, 140))}</p>`;
    return `<li class="msgthread${t.isNew ? ' new' : ''}">${head}${body}</li>`;
  }).join('');
  return `<section class="card msgpanel">
    <div class="mehdr"><h2>Guest messages <span class="muted small">Booking.com · Airbnb · Expedia${st.mailOn ? ' · Email' : ''}</span></h2>
      <button type="button" class="ghost small" data-msg="close">Close</button></div>
    <p class="msgwa small">WhatsApp messages are not here: answer them on the reception phone.</p>
    ${ui.msgError ? `<p class="error" role="alert">${esc(ui.msgError)}</p>` : ''}
    ${ui.msgNotice && !ui.msgError ? `<p class="note ok" role="status">${esc(ui.msgNotice)}</p>` : ''}
    <p class="muted small">Read in Beds24 every 5 minutes${st.lastPoll ? ` (last: ${esc(when(st.lastPoll))})` : ''}. ${st.mailOn ? ` Emails every 5 minutes${st.mailLastSync ? ` (last: ${esc(when(st.mailLastSync))})` : ' (the mailbox has not called yet)'}.` : ''} Hostelworld messages are only in the Hostelworld Inbox.</p>
    ${threads.length ? `<ul class="msgthreads">${list}</ul>` : '<p class="muted">No message in the last 14 days.</p>'}</section>`;
}

/** The ✉ icon of the top bar with the number of unread conversations (owner 11/12). Empty when messages are off. */
export async function messagesIcon() {
  const st = await db.get('messages');
  if (!st || !st.on) return '';
  const n = st.newCount || 0;
  return `<button type="button" class="msgicon${n ? ' has' : ''}" data-msg="open" title="Guest messages (Booking.com, Airbnb, Expedia, email)" aria-label="Guest messages${n ? `, ${n} unread` : ''}">✉${n ? `<span class="msgbadge">${n > 99 ? '99+' : n}</span>` : ''}</button>`;
}

/** A quick reply / suggestion into the box (editable before Send), or Send. */
async function answer(ui, render, a, b) {
  const id = b.dataset.book;
  const box = document.querySelector(`[data-msgtext="${CSS.escape(id)}"]`);
  ui.msgDraft = ui.msgDraft || {};
  if (box) ui.msgDraft[id] = box.value;
  const st = await db.get('messages');
  const t = st && (st.threads || []).find(x => x.bookingId === id);
  if (!t) return;
  if (a === 'chip') {
    const chips = [...(t.suggestions || []).map(x => ({ text: x.text || x })), ...(st.replies || [])];
    const c = chips[Number(b.dataset.i)]; if (!c) return;
    const cur = (ui.msgDraft[id] || '').trim();
    ui.msgDraft[id] = cur ? cur + '\n\n' + c.text : c.text;
    await render();
    const nb = document.querySelector(`[data-msgtext="${CSS.escape(id)}"]`); if (nb) { nb.focus(); nb.setSelectionRange(nb.value.length, nb.value.length); }
    return;
  }
  const text = (ui.msgDraft[id] || '').trim();
  if (!text) { ui.msgError = 'Write an answer first.'; render(); return; }
  ui.msgSending = true; ui.msgError = ''; await render();
  try {
    const r = await api('msg_send', { token: await tokenFor(ui.user.username), bookingId: id, text }, 30000);
    if (r.messages) await db.set('messages', r.messages);
    delete ui.msgDraft[id];
    ui.msgNotice = 'Sent to ' + who(t) + '.';
  } catch (err) {
    ui.msgError = err.network ? 'No Internet: not sent. Your text is kept, try again.' : err.message;
  }
  ui.msgSending = false;
  render();
}

/** "Not a guest" (owner 12/12): an email conversation from a company, an agency, a supplier… leaves the list for
 *  everybody; the next emails of the same address are left out. Undo: delete its row in the tab UI_MailNotGuest. */
async function notGuest(ui, render, id) {
  const st = await db.get('messages');
  const t = st && (st.threads || []).find(x => x.bookingId === id);
  if (!t || !t.mail) return;
  if (!window.confirm(`${who(t)}${t.email ? ' (' + t.email + ')' : ''} is not a guest?\nThis conversation leaves the list, and the next emails of this address will not come here.`)) return;
  ui.msgSending = true; ui.msgError = ''; await render();
  try {
    const r = await api('msg_notguest', { token: await tokenFor(ui.user.username), bookingId: id }, 20000);
    if (r.messages) await db.set('messages', r.messages);
    if (ui.msgDraft) delete ui.msgDraft[id];
    ui.msgThread = null;
    ui.msgNotice = `${who(t)}: not a guest, taken out of the list.`;
  } catch (err) {
    ui.msgError = err.network ? 'No Internet: nothing changed. Try again.' : err.message;
  }
  ui.msgSending = false;
  render();
}

/** One listener for the banner and the panel (installed once by app.js). */
export function bindMessages(getUi, render) {
  // keep what is typed: the screen is redrawn after every sync
  document.addEventListener('input', e => {
    const box = e.target.closest && e.target.closest('[data-msgtext]');
    if (!box) return;
    const ui = getUi(); ui.msgDraft = ui.msgDraft || {}; ui.msgDraft[box.dataset.msgtext] = box.value;
    const r = rowsFor(box.value); if (r > box.rows) box.rows = r;   // grows while typing, never jumps smaller
  });
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-msg]');
    if (!b) return;
    const ui = getUi();
    if (!ui.user) return;
    const a = b.dataset.msg;
    if (a === 'open') { ui.msgOpen = true; ui.msgError = ''; await render(); try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch { /* old browser */ } return; }
    if (a === 'close') { ui.msgOpen = false; ui.msgThread = null; ui.msgError = ''; ui.msgNotice = ''; render(); return; }
    if (a === 'chip' || a === 'send') { await answer(ui, render, a, b); return; }
    if (a === 'notguest') { await notGuest(ui, render, b.dataset.book); return; }
    if (a !== 'thread') return;
    const id = b.dataset.book;
    ui.msgThread = ui.msgThread === id ? null : id; ui.msgNotice = ''; ui.msgError = '';
    render();
    const st = await db.get('messages');
    const t = st && (st.threads || []).find(x => x.bookingId === id);
    if (!t || !t.isNew || ui.msgThread !== id) return;
    try {   // opened: not NEW any more, for everybody (name and time kept in the sheet)
      const r = await api('msg_seen', { token: await tokenFor(ui.user.username), bookingId: id }, 20000);
      if (r.messages) await db.set('messages', r.messages);
      ui.msgError = '';
    } catch (err) {
      ui.msgError = err.network ? 'No Internet: it stays marked new until the connection is back.' : err.message;
    }
    render();
  });
}
