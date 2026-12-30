// Guest messages of Booking.com / Airbnb / Expedia (owner 10/12): a banner at the TOP of the reception, an alert
// (sound + notification) when a new one arrives, and the conversations to read. Read only for now: the desk answers
// in Beds24 until 11/12; since then every desk account answers from here (the name of the sender is kept).
// The list comes with every pull (kv messages, from 37.Messages.gs, which reads Beds24 every 5 minutes).
// Under the answer box: automatic suggestions (none yet, owner 11/12 "prévoir") then the quick replies of the tab UI_Replies.
// Hostelworld does not share its messages: they stay in the Hostelworld Inbox.
// Emails of the hostel mailbox (owner 12/12): same list, channel 'email'; an answer is sent from the hostel address
// by the mailbox script within 5 minutes ("waiting to be sent" until then).
// WhatsApp (owner 27/12): same list once the sheet says waOn, read every 30 s so that an answer in 5 minutes is possible;
// until then a line at the top of the window says to answer on the reception phone.
import { db } from './db.js';
import { api } from './api.js';
import { tokenFor } from './auth.js';
import { notifyOnce } from './gearcore.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CHANNELS = { booking: 'Booking.com', bookingcom: 'Booking.com', airbnb: 'Airbnb', expedia: 'Expedia', vrbo: 'Vrbo', email: 'Email', whatsapp: 'WhatsApp' };
export const channelName = c => CHANNELS[String(c || '').toLowerCase().replace(/[^a-z]/g, '')] || (c ? String(c) : 'Beds24');
const when = iso => { const d = new Date(iso); if (isNaN(d)) return ''; const p = n => String(n).padStart(2, '0'); return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const dm = ymd => /^\d{4}-\d\d-\d\d/.test(ymd || '') ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : '';
const who = t => t.guest || (t.mail ? 'Email' : t.wa ? t.phone || 'WhatsApp' : `Booking ${t.bookingId}`);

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

let drawn = '';   // the messages as last drawn (readFast)
/** The banner (top of the reception). Empty when the messages are not switched on. */
export async function messagesBanner(ui) {
  const st = await db.get('messages');
  drawn = JSON.stringify(st);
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

/** "12 min", "3 h", "2 d": how long the guest has been waiting. */
const waited = iso => { const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`; };
/** WhatsApp only takes an answer from here within 24 h of the guest's last message. */
const tooLate = t => !!t.wa && !(new Date(t.until).getTime() > Date.now());
const isBooking = t => /booking/i.test(String(t.channel || ''));
/** Height of the answer box: the whole text visible once a suggestion is chosen (3 to 18 lines, owner 12/12). */
const rowsFor = text => Math.min(18, Math.max(3, String(text || '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 70)), 0) + 1));
/** The answer box of an open conversation: suggestions (later), quick replies, the text, Send. */
function replyBox(ui, st, t) {
  if (tooLate(t)) return '<p class="note msglate">The guest wrote more than 24 hours ago: WhatsApp only accepts the answer from the reception phone.</p>';
  const draft = (ui.msgDraft || {})[t.bookingId] || '';
  const chips = [...(t.suggestions || []).map(x => ({ label: '✨ ' + (x.label || 'Suggestion'), text: x.text || x })), ...(st.replies || [])];
  return `<div class="msgreply">
    ${chips.length ? `<div class="msgchips">${chips.map((c, i) => `<button type="button" class="ghost small" data-msg="chip" data-book="${esc(t.bookingId)}" data-i="${i}" title="${esc(c.text)}">${esc(c.label)}</button>`).join('')}</div>` : ''}
    <textarea rows="${rowsFor(draft)}" maxlength="2000" data-msgtext="${esc(t.bookingId)}" placeholder="Write an answer to ${esc(who(t))}…" aria-label="Answer">${esc(draft)}</textarea>
    <div class="msgsend"><span class="muted small">${isBooking(t) ? 'Booking.com: no web links, no * or @.' : t.mail ? 'Sent by email from the hostel address (within 5 minutes).' : t.wa ? 'Sent on WhatsApp from the reception number.' : 'Sent in ' + esc(channelName(t.channel)) + ' through Beds24.'}</span>
      <button type="button" class="primary small" data-msg="send" data-book="${esc(t.bookingId)}"${ui.msgSending ? ' disabled' : ''}>${ui.msgSending ? 'Sending…' : 'Send'}</button></div></div>`;
}

/** "Not appropriate" (owner 30/12): the owner or a manager marks an answer of the desk, with a reason the person receives.
 *  Drawn only for them: the computer is shared. */
const isBoss = ui => !!ui.user && (ui.user.role === 'manager' || ui.user.role === 'admin');
function flagBox(ui, t, m) {
  if (!m.canFlag || !isBoss(ui) || m.by === ui.user.name) return '';
  const at = `data-book="${esc(t.bookingId)}" data-id="${esc(m.id)}"${ui.msgSending ? ' disabled' : ''}`;
  if (m.bad) return `<p class="note msgbad">Not appropriate (${esc(m.bad.by)} ${esc(when(m.bad.at))}): ${esc(m.bad.why)} <button type="button" class="ghost small" data-msg="unflag" ${at}>Take it back</button></p>`;
  if (ui.msgFlag !== m.id) return `<button type="button" class="ghost small msgflag" data-msg="flag" ${at}>Not appropriate</button>`;
  return `<div class="msgreply msgwhy"><label>Why? ${esc(m.by)} will read it.
      <textarea rows="2" maxlength="500" data-msgtext="flag:${esc(m.id)}" placeholder="What was wrong, and what to write next time">${esc((ui.msgDraft || {})['flag:' + m.id] || '')}</textarea></label>
    <div class="msgsend"><button type="button" class="ghost small" data-msg="flagno" ${at}>Cancel</button><button type="button" class="primary small" data-msg="flagyes" ${at}>Mark it</button></div></div>`;
}

function messagesPanel(ui, st) {
  const threads = st.threads || [];
  const list = threads.map(t => {
    const open = ui.msgThread === t.bookingId;
    const last = (t.messages || []).slice(-1)[0] || {};
    const head = `<button type="button" class="msghead" data-msg="thread" data-book="${esc(t.bookingId)}" aria-expanded="${open}">
      ${t.isNew ? '<span class="msgdot" aria-label="new"></span>' : ''}<span class="msgch">${esc(channelName(t.channel))}</span>
      <b>${esc(who(t))}</b>${st.waOn && t.waiting ? `<span class="msgwait">To answer · ${esc(waited(t.waiting))}</span>` : ''}${t.manager ? '<span class="msgwith">With the manager</span>' : ''}<span class="muted small">${t.arrival ? esc(dm(t.arrival)) + '–' + esc(dm(t.departure)) : ''}</span>
      <span class="msgwhen">${esc(when(t.last))}</span></button>`;
    const body = open ? `<ol class="msgchat">${(t.messages || []).map(m => `<li class="${m.from === 'guest' ? 'g' : 'h'}"><span class="msgmeta">${m.from === 'guest' ? esc(who(t)) : 'Rabbit Tree' + (m.by ? ' (' + esc(m.by) + ')' : '')} · ${esc(when(m.at))}${m.pending ? ' · waiting to be sent…' : ''}</span><p>${esc(m.text)}</p>${flagBox(ui, t, m)}</li>`).join('')}</ol>
      ${replyBox(ui, st, t)}
      <p class="muted small">${t.mail ? 'Email conversation' + (t.email ? ' with ' + esc(t.email) : '') + '.' : t.wa ? 'WhatsApp' + (t.phone ? ' ' + esc(t.phone) : '') + '. Photos and voice messages: on the reception phone.' : 'Booking ' + esc(t.bookingId) + '.'} ${t.seen ? `Opened here by ${esc(t.seen.by)} ${esc(when(t.seen.at))}.` : ''}</p>
      ${st.waOn && t.waiting ? `<p class="small"><button type="button" class="ghost small" data-msg="noanswer" data-book="${esc(t.bookingId)}"${ui.msgSending ? ' disabled' : ''}>No answer needed</button> <span class="muted">A "thank you", an "ok"…: your name is kept.</span></p>` : ''}
      ${st.managerOn && t.messages.length && last.from === 'guest' && !t.manager && !t.noAnswer ? `<p class="small"><button type="button" class="ghost small" data-msg="manager" data-book="${esc(t.bookingId)}"${ui.msgSending ? ' disabled' : ''}>Send to Manager</button> <span class="muted">Not for you to decide? The manager gets it on Telegram and answers the guest from there.</span></p>` : ''}
      ${t.manager ? `<p class="note msgmgr">Sent to the manager by ${esc(t.manager.by)} ${esc(when(t.manager.at))}. The manager's answer will show here.</p>` : ''}
      ${t.noAnswer ? `<p class="muted small">No answer needed: ${esc(t.noAnswer.by)} ${esc(when(t.noAnswer.at))}.</p>` : ''}
      ${t.mail || t.wa ? `<p class="small"><button type="button" class="ghost small" data-msg="notguest" data-book="${esc(t.bookingId)}"${ui.msgSending ? ' disabled' : ''}>Not a guest</button> <span class="muted">A company, an agency, a supplier…: hidden here, and the next ${t.wa ? 'messages of this number stay on the phone' : `emails of ${t.email ? esc(t.email) : 'this address'} are left out`}.</span></p>` : ''}`
      : `<p class="msgpeek">${last.from === 'guest' ? '' : '↩ '}${esc(String(last.text || '').slice(0, 140))}</p>`;
    return `<li class="msgthread${t.isNew ? ' new' : ''}">${head}${body}</li>`;
  }).join('');
  return `<section class="card msgpanel">
    <div class="mehdr"><h2>Guest messages <span class="muted small">Booking.com · Airbnb · Expedia${st.mailOn ? ' · Email' : ''}${st.waOn ? ' · WhatsApp' : ''}</span></h2>
      <button type="button" class="ghost small" data-msg="close">Close</button></div>
    <p class="msgwa small">${st.waOn ? 'WhatsApp: answer here, so that your name is kept. Groups and calls: on the reception phone.' : 'WhatsApp messages are not here: answer them on the reception phone.'}</p>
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
  return `<button type="button" class="msgicon${n ? ' has' : ''}" data-msg="open" title="Guest messages (Booking.com, Airbnb, Expedia, email${st.waOn ? ', WhatsApp' : ''})" aria-label="Guest messages${n ? `, ${n} unread` : ''}">✉${n ? `<span class="msgbadge">${n > 99 ? '99+' : n}</span>` : ''}</button>`;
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
  acts++; ui.msgSending = true; ui.msgError = ''; await render();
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
  if (!t || !(t.mail || t.wa)) return;
  if (!window.confirm(`${who(t)}${t.email ? ' (' + t.email + ')' : ''} is not a guest?\nThis conversation leaves the list, and the next ${t.wa ? 'messages of this number' : 'emails of this address'} will not come here.`)) return;
  acts++; ui.msgSending = true; ui.msgError = ''; await render();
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

/** One tap on a conversation (owner 27/12), kept with the name and the time: "No answer needed" (msg_noanswer) closes the
 *  wait; "Send to Manager" (msg_manager) gives it to the manager on Telegram. */
async function tap(ui, render, id, action) {
  acts++; ui.msgSending = true; ui.msgError = ''; await render();
  try {
    const r = await api(action, { token: await tokenFor(ui.user.username), bookingId: id }, 30000);
    if (r.messages) await db.set('messages', r.messages);
  } catch (err) {
    ui.msgError = err.network ? 'No Internet: nothing changed. Try again.' : err.message;
  }
  ui.msgSending = false;
  render();
}

async function flag(ui, render, a, b) {
  const id = b.dataset.id, key = 'flag:' + id;
  ui.msgDraft = ui.msgDraft || {}; ui.msgError = ''; ui.msgNotice = '';
  if (a === 'flag') { ui.msgFlag = id; await render(); const box = document.querySelector(`[data-msgtext="${CSS.escape(key)}"]`); if (box) box.focus(); return; }
  if (a === 'flagno') { ui.msgFlag = null; delete ui.msgDraft[key]; render(); return; }
  const undo = a === 'unflag', why = (ui.msgDraft[key] || '').trim();
  if (!undo && why.length < 5) { ui.msgError = 'Write why: the person will read it.'; render(); return; }
  acts++; ui.msgSending = true; await render();
  try {
    const r = await api('msg_bad', { token: await tokenFor(ui.user.username), bookingId: b.dataset.book, id, why, undo }, 40000);
    if (r.messages) await db.set('messages', r.messages);
    ui.msgFlag = null; delete ui.msgDraft[key];
    ui.msgNotice = (undo ? 'Taken back.' : 'Marked as not appropriate.') + (r.told ? ' The person was told in the Staff App.' : ' The Staff App could not tell the person: talk to them.');
  } catch (err) {
    ui.msgError = err.network ? 'No Internet: nothing changed. Try again.' : err.message;
  }
  ui.msgSending = false;
  render();
}

/** WhatsApp on: the messages alone are read every 30 s (the full reading of the sheet stays every 2 minutes). */
const FAST_MS = 30000;
let reading = false;
let acts = 0;   // what the desk did here: a reading started before it is old, and is thrown away
/** Redraws; somebody writing in an answer box goes on writing: same box, same place of the cursor. */
let caret = null;
const boxNow = () => { const a = document.activeElement; return a && a.matches && a.matches('[data-msgtext]') ? a : null; };
async function redraw(render) {
  const writing = !!boxNow();
  await render();
  if (!writing || !caret || boxNow()) return;
  const nb = document.querySelector(`[data-msgtext="${CSS.escape(caret.id)}"]`);
  if (nb) { const { a, z } = caret; nb.focus({ preventScroll: true }); nb.setSelectionRange(a, z); }
}
/** refresh = the redraw of a normal sync: it waits when somebody is typing in another form of the desk. */
async function readFast(ui, render, refresh) {
  if (reading || !ui.user || ui.msgSending) return;
  const st = await db.get('messages');
  if (!st || !st.waOn) return;
  reading = true;
  const before = acts;
  try {
    const r = await api('msg_state', { token: await tokenFor(ui.user.username) }, 20000);
    // compared with what is on the screen: a normal reading of the sheet may have stored it without redrawing
    if (r.messages && !ui.msgSending && acts === before && JSON.stringify(r.messages) !== drawn) {
      await db.set('messages', r.messages);
      alertNew(r.messages);   // rings even when the screen is not redrawn
      if (boxNow()) await render(); else await refresh();
    }
  } catch { /* the next one, or the normal reading */ }
  reading = false;
}

/** One listener for the banner and the panel (installed once by app.js). */
export function bindMessages(getUi, render0, refresh = render0) {
  const render = () => redraw(render0);
  const keepCaret = () => { const b = boxNow(); if (b) caret = { id: b.dataset.msgtext, a: b.selectionStart, z: b.selectionEnd }; };
  document.addEventListener('selectionchange', keepCaret);
  // Letters typed while a new screen was being prepared are not in it: the box takes the kept text back at once.
  new MutationObserver(() => {
    const drafts = getUi().msgDraft || {};
    for (const b of document.querySelectorAll('[data-msgtext]')) { const d = drafts[b.dataset.msgtext]; if (d !== undefined && b.value !== d) b.value = d; }
  }).observe(document.body, { childList: true, subtree: true });
  // keep what is typed: the screen is redrawn after every sync
  document.addEventListener('input', e => {
    const box = e.target.closest && e.target.closest('[data-msgtext]');
    if (!box) return;
    const ui = getUi(); ui.msgDraft = ui.msgDraft || {}; ui.msgDraft[box.dataset.msgtext] = box.value; keepCaret();
    const r = rowsFor(box.value); if (r > box.rows) box.rows = r;   // grows while typing, never jumps smaller
  });
  setInterval(() => readFast(getUi(), render, refresh), globalThis.RABBIT_MSG_MS || FAST_MS);
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-msg]');
    if (!b) return;
    const ui = getUi();
    if (!ui.user) return;
    const a = b.dataset.msg;
    if (a === 'open') { ui.msgOpen = true; ui.msgError = ''; await render(); try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch { /* old browser */ } return; }
    if (a === 'close') { ui.msgOpen = false; ui.msgThread = null; ui.msgError = ''; ui.msgNotice = ''; render(); return; }
    if (a === 'chip' || a === 'send') { await answer(ui, render, a, b); return; }
    if (a === 'flag' || a === 'flagno' || a === 'flagyes' || a === 'unflag') { await flag(ui, render, a, b); return; }
    if (a === 'notguest') { await notGuest(ui, render, b.dataset.book); return; }
    if (a === 'noanswer' || a === 'manager') { await tap(ui, render, b.dataset.book, a === 'manager' ? 'msg_manager' : 'msg_noanswer'); return; }
    if (a !== 'thread') return;
    const id = b.dataset.book;
    ui.msgThread = ui.msgThread === id ? null : id; ui.msgNotice = ''; ui.msgError = '';
    render();
    const st = await db.get('messages');
    const t = st && (st.threads || []).find(x => x.bookingId === id);
    if (!t || !t.isNew || ui.msgThread !== id) return;
    acts++;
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
