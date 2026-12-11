/**
 * 37.Messages.gs — Guest messages of Booking.com, Airbnb and Expedia in the reception (owner 10/12/2026).
 *
 * Beds24 API V2 (GET / POST /bookings/messages): the desk SEES the messages at the top of the app, is alerted when a new
 * one arrives, and ANSWERS from here (owner 11/12: every desk account can answer; the name of the sender is kept).
 * Quick replies: the tab UI_Replies (Label | Text), written by the owner, is offered under the answer box; automatic
 * suggestions (later) will come in the same place (suggestions_ below).
 * Hostelworld does not share its messages with any channel manager: they stay in the Hostelworld Inbox.
 *
 * Every 5 minutes (trigger installed by MSG_setup) the script reads the messages of the last days in Beds24 and keeps
 * them in the tab UI_Messages (one row per message, never deleted by the app). Every pull of the desk carries a short
 * summary (pull.messages): the conversations of the last days, newest first, and which ones are NEW.
 * NEW = the last message of the conversation is from the guest, nobody opened it here, and it is not marked read in
 * Beds24. Opening a conversation at the desk (msg_seen) marks it seen with the name and the time.
 *
 * Access (owner, once): Beds24 › Settings › API › Generate invite code with the scopes
 *   bookings (read) + bookings-personal (read, and write for later answers), then in the editor a temporary function
 *   function tmp() { MSG_connect('THE-INVITE-CODE'); }   → run it once, then delete it.
 * The refresh token is kept in the script properties (MSG_REFRESH); the access token (24 h) in MSG_AT / MSG_AT_EXP.
 *
 * Desk (session token):  msg_state {token}  ·  msg_seen {token, bookingId}  ·  msg_send {token, bookingId, text}
 */
var MESSAGES = (function () {
  var BASE = 'https://beds24.com/api/v2';
  var TZ = 'Asia/Singapore';               // hostel time (UTC+8), as 35.Safe.gs
  var SHEET = 'UI_Messages';
  var HEAD = ['Message id', 'Booking id', 'Time', 'From', 'Message', 'Read in Beds24', 'Guest', 'Channel', 'Room id',
    'Arrival', 'Departure', 'Seen at', 'Seen by', 'Sent by'];
  var C = { id: 0, book: 1, time: 2, from: 3, text: 4, read: 5, guest: 6, channel: 7, room: 8, arr: 9, dep: 10, seenAt: 11, seenBy: 12, by: 13 };
  var REPLIES = 'UI_Replies', MAX_SEND = 2000;
  var DAYS = 7;          // read in Beds24: the messages of the last 7 days
  var SHOW_DAYS = 14;    // shown at the desk: conversations with a message in the last 14 days
  var MAX_THREADS = 40, MAX_PER_THREAD = 12, MAX_TEXT = 1500;

  var clock_ = function () { return new Date(); };
  var fetch_ = function (url, opt) { return UrlFetchApp.fetch(url, opt); };   // tests replace it
  function err_(code, message) { var e = new Error(message || code); e.apiCode = code; return e; }
  function props_() { return PropertiesService.getScriptProperties(); }
  function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
  function text_(v, max) { return String(v == null ? '' : v).slice(0, max); }
  function safe_(v) { return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v; }   // never a formula in the sheet

  function sheet_() {
    var s = ss_().getSheetByName(SHEET);
    if (!s) s = ss_().insertSheet(SHEET);
    if (String(s.getRange(1, HEAD.length).getValue()) !== HEAD[HEAD.length - 1]) s.getRange(1, 1, 1, HEAD.length).setValues([HEAD]); // a new column ('Sent by', 11/12)
    return s;
  }
  function rows_() {
    var s = sheet_();
    if (s.getLastRow() < 2) return [];
    return s.getRange(2, 1, s.getLastRow() - 1, HEAD.length).getValues().map(function (r, i) { r.row = i + 2; return r; });
  }

  // ---------- Beds24 ----------
  function raw_(method, path, headers, payload) {
    var opt = { method: method, headers: headers || {}, muteHttpExceptions: true, contentType: 'application/json' };
    if (payload !== undefined) opt.payload = JSON.stringify(payload);
    var res = fetch_(BASE + path, opt);
    var body = null;
    try { body = JSON.parse(res.getContentText() || ''); } catch (e) { /* not JSON: the call did not arrive */ }
    return { status: res.getResponseCode(), body: body };
  }
  /** Run once by the owner with a fresh invite code: keeps the refresh token. */
  function connect(code) {
    code = String(code || '').trim();
    if (!code) throw new Error('No invite code');
    var res = raw_('GET', '/authentication/setup', { code: code, deviceName: 'Rabbit-Reception-messages' });
    var rt = res.body && res.body.refreshToken;
    if (res.status !== 200 || !rt) throw new Error('Beds24 refused the invite code (' + res.status + ')');
    var p = props_();
    p.setProperty('MSG_REFRESH', rt);
    p.deleteProperty('MSG_AT'); p.deleteProperty('MSG_AT_EXP');
    token_();
    return 'Connected. ' + poll();
  }
  function token_() {
    var p = props_(), at = p.getProperty('MSG_AT'), exp = Number(p.getProperty('MSG_AT_EXP') || 0);
    if (at && exp - clock_().getTime() > 3600 * 1000) return at;
    var rt = p.getProperty('MSG_REFRESH');
    if (!rt) return null;
    var res = raw_('GET', '/authentication/token', { refreshToken: rt });
    if (res.status !== 200 || !res.body || !res.body.token) throw new Error('Beds24 refused the refresh token (' + res.status + ')');
    p.setProperty('MSG_AT', res.body.token);
    p.setProperty('MSG_AT_EXP', String(clock_().getTime() + (res.body.expiresIn || 86400) * 1000));
    return res.body.token;
  }
  function get_(path, at) {
    var res = raw_('GET', path, { token: at });
    if (res.status !== 200 || !res.body || res.body.success === false) throw new Error('Beds24 ' + path.split('?')[0] + ' answered ' + res.status);
    return res.body;
  }

  /** Booking details (guest, channel, room, dates) for the bookings not yet known. */
  function bookings_(ids, at) {
    var out = {};
    for (var i = 0; i < ids.length; i += 20) {
      var q = ids.slice(i, i + 20).map(function (id) { return 'id=' + encodeURIComponent(id); }).join('&');
      (get_('/bookings?' + q, at).data || []).forEach(function (b) {
        out[String(b.id)] = {
          guest: [b.firstName, b.lastName].filter(String).join(' ').trim(),
          channel: String(b.channel || b.apiSource || b.referer || ''),
          room: String(b.roomId || ''), arr: String(b.arrival || ''), dep: String(b.departure || '')
        };
      });
    }
    return out;
  }

  /** Trigger, every 5 minutes: copies the new messages of Beds24 into UI_Messages, updates the "read" flags. */
  function poll() {
    var at = token_();
    if (!at) return 'not connected (MSG_connect)';
    var msgs = [], page = 1;
    while (page <= 10) {
      var body = get_('/bookings/messages?maxAge=' + DAYS + '&page=' + page, at);
      msgs = msgs.concat(body.data || []);
      if (!(body.pages && body.pages.nextPageExists)) break;
      page++;
    }
    msgs = msgs.filter(function (m) { return m.source === 'guest' || m.source === 'host'; });
    var s = sheet_(), rows = rows_(), byId = {}, known = {};
    rows.forEach(function (r) { byId[String(r[C.id])] = r; known[String(r[C.book])] = r; });
    // An answer sent from here whose id Beds24 did not give back ('sent-…'): it comes back now with its real id.
    rows.forEach(function (r) {
      if (!/^sent-/.test(String(r[C.id]))) return;
      var m = msgs.filter(function (x) { return x.source === 'host' && !byId[String(x.id)] && String(x.bookingId) === String(r[C.book]) && String(x.message || '').trim() === String(r[C.text]).trim(); })[0];
      if (m) { s.getRange(r.row, C.id + 1).setValue(String(m.id)); byId[String(m.id)] = r; }
    });
    var fresh = msgs.filter(function (m) { return !byId[String(m.id)]; });
    var need = {}; fresh.forEach(function (m) { if (!known[String(m.bookingId)]) need[String(m.bookingId)] = 1; });
    var info = Object.keys(need).length ? bookings_(Object.keys(need), at) : {};
    // the read flag can change in Beds24 (someone read the message there)
    msgs.forEach(function (m) {
      var r = byId[String(m.id)];
      if (r && (r[C.read] === true) !== (m.read === true)) s.getRange(r.row, C.read + 1).setValue(m.read === true);
    });
    var add = fresh.sort(function (a, b) { return String(a.time) < String(b.time) ? -1 : 1; }).map(function (m) {
      var k = known[String(m.bookingId)], b = info[String(m.bookingId)] || {};
      return [String(m.id), String(m.bookingId), String(m.time || ''), m.source, safe_(text_(m.message, MAX_TEXT)), m.read === true,
        safe_(k ? k[C.guest] : (b.guest || '')), k ? k[C.channel] : (b.channel || ''), k ? k[C.room] : (b.room || ''),
        k ? k[C.arr] : (b.arr || ''), k ? k[C.dep] : (b.dep || ''), '', '', ''];
    });
    if (add.length) s.getRange(s.getLastRow() + 1, 1, add.length, HEAD.length).setValues(add);
    props_().setProperty('MSG_LAST_POLL', clock_().toISOString());
    return add.length + ' new message(s), ' + msgs.length + ' read in Beds24';
  }

  // ---------- the desk ----------
  function iso_(v) { var d = v instanceof Date ? v : new Date(String(v)); return isNaN(d.getTime()) ? String(v) : d.toISOString(); }
  function ymd_(v) { var d = v instanceof Date ? v : null; return d ? Utilities.formatDate(d, TZ, 'yyyy-MM-dd') : String(v || '').slice(0, 10); }
  /** The conversations of the last days, newest first, for every pull. */
  function summary() {
    var since = clock_().getTime() - SHOW_DAYS * 86400000, by = {};
    rows_().forEach(function (r) {
      var b = String(r[C.book]);
      (by[b] = by[b] || []).push(r);
    });
    var threads = Object.keys(by).map(function (b) {
      var list = by[b].sort(function (x, y) { return iso_(x[C.time]) < iso_(y[C.time]) ? -1 : 1; });
      var last = list[list.length - 1], first = list[0];
      var isNew = last[C.from] === 'guest' && !last[C.seenAt] && last[C.read] !== true;
      return {
        bookingId: b, guest: String(first[C.guest] || ''), channel: String(first[C.channel] || ''), roomId: String(first[C.room] || ''),
        arrival: ymd_(first[C.arr]), departure: ymd_(first[C.dep]), last: iso_(last[C.time]), isNew: isNew,
        newIds: isNew ? list.filter(function (r) { return r[C.from] === 'guest' && !r[C.seenAt] && r[C.read] !== true; }).map(function (r) { return String(r[C.id]); }) : [],
        seen: last[C.seenAt] ? { at: iso_(last[C.seenAt]), by: String(last[C.seenBy] || '') } : null,
        messages: list.slice(-MAX_PER_THREAD).map(function (r) { return { id: String(r[C.id]), at: iso_(r[C.time]), from: r[C.from], text: String(r[C.text] || ''), by: String(r[C.by] || '') }; })
      };
    }).filter(function (t) { return new Date(t.last).getTime() >= since; })
      .sort(function (x, y) { return x.last < y.last ? 1 : -1; }).slice(0, MAX_THREADS);
    var p = props_();
    threads.forEach(function (t) { t.suggestions = suggestions_(t); });
    return { on: !!p.getProperty('MSG_REFRESH'), lastPoll: p.getProperty('MSG_LAST_POLL') || '',
      newCount: threads.filter(function (t) { return t.isNew; }).length, threads: threads, replies: replies_() };
  }
  function stateCall(body, ctx) { ctx.user(body.token); return { messages: summary() }; }
  function seen(body, ctx) {
    var me = ctx.user(body.token), b = String(body.bookingId || '');
    if (!/^\d{1,12}$/.test(b)) throw err_('bad_request', 'Which booking?');
    return ctx.lock(function () {
      var s = sheet_(), now = clock_().toISOString();
      rows_().forEach(function (r) {
        if (String(r[C.book]) === b && r[C.from] === 'guest' && !r[C.seenAt]) s.getRange(r.row, C.seenAt + 1, 1, 2).setValues([[now, me.name]]);
      });
      return { messages: summary() };
    });
  }

  // ---------- answering ----------
  /** Quick replies written by the owner in the tab UI_Replies (Label | Text), offered under the answer box. */
  function replies_() {
    var s = ss_().getSheetByName(REPLIES);
    if (!s || s.getLastRow() < 2) return [];
    return s.getRange(2, 1, Math.min(s.getLastRow() - 1, 30), 2).getValues()
      .map(function (r) { return { label: text_(r[0], 40).trim(), text: text_(r[1], MAX_SEND).trim() }; })
      .filter(function (r) { return r.label && r.text; });
  }
  /**
   * Automatic answer suggestions for one conversation: none yet (owner 11/12: "prévoir"). The desk shows whatever this
   * returns as one-click drafts above the quick replies (never sent without a click on Send).
   */
  function suggestions_(thread) { return []; }

  /** What Booking.com refuses (Beds24 wiki): links, and * or @ that can make the sending fail. */
  function check_(text, channel) {
    if (!text) throw err_('bad_request', 'Write an answer first');
    if (text.length > MAX_SEND) throw err_('bad_request', 'Too long (max ' + MAX_SEND + ' characters)');
    if (/booking/i.test(String(channel || ''))) {
      if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|id|io|co|me|ly)\b/i.test(text)) throw err_('bad_request', 'Booking.com does not accept links: remove the web address');
      if (/[*@]/.test(text)) throw err_('bad_request', 'Booking.com can refuse * and @: remove them');
    }
  }
  function send(body, ctx) {
    var me = ctx.user(body.token), b = String(body.bookingId || ''), text = String(body.text || '').replace(/\r\n/g, '\n').trim();
    if (!/^\d{1,12}$/.test(b)) throw err_('bad_request', 'Which booking?');
    var first = rows_().filter(function (r) { return String(r[C.book]) === b; })[0];
    if (!first) throw err_('bad_request', 'Unknown conversation');
    check_(text, first[C.channel]);
    var at = token_();
    if (!at) throw err_('forbidden', 'Messages are not connected to Beds24');
    var res = raw_('POST', '/bookings/messages', { token: at }, [{ bookingId: Number(b), message: text }]);
    var r0 = Array.isArray(res.body) ? res.body[0] : res.body;
    if (res.status >= 300 || !r0 || r0.success === false) {
      var why = r0 && r0.errors && r0.errors[0] && r0.errors[0].message;
      throw err_('beds24_refused', 'Beds24 did not send it' + (why ? ': ' + String(why).slice(0, 200) : ' (' + res.status + ')') + '. Answer in Beds24.');
    }
    var id = r0.new && r0.new.id ? String(r0.new.id) : 'sent-' + clock_().getTime();
    return ctx.lock(function () {
      var s = sheet_(), now = clock_().toISOString();
      s.getRange(s.getLastRow() + 1, 1, 1, HEAD.length).setValues([[id, b, now, 'host', safe_(text), true, safe_(String(first[C.guest] || '')),
        first[C.channel], first[C.room], first[C.arr], first[C.dep], '', '', me.name]]);
      // answered = seen: the guest's messages of this conversation are not new any more
      rows_().forEach(function (r) {
        if (String(r[C.book]) === b && r[C.from] === 'guest' && !r[C.seenAt]) s.getRange(r.row, C.seenAt + 1, 1, 2).setValues([[now, me.name]]);
      });
      return { messages: summary() };
    });
  }

  var TRIGGER_FN = 'MSG_poll';
  function setup() {
    sheet_();
    var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === TRIGGER_FN; });
    if (!has) ScriptApp.newTrigger(TRIGGER_FN).timeBased().everyMinutes(5).create();
    return 'Tab ' + SHEET + ' ready. Reading Beds24 every 5 minutes: ' + (has ? 'already installed' : 'installed');
  }

  var DESK = { msg_state: stateCall, msg_seen: seen, msg_send: send };
  function handle(body, ctx) {
    var fn = DESK[body.action];
    if (!fn) throw err_('unknown_action', 'Unknown action');
    return fn(body, ctx);
  }
  return { handle: handle, summary: summary, poll: poll, connect: connect, setup: setup,
    _clock: function (f) { clock_ = f; }, _fetch: function (f) { fetch_ = f; } };
})();

/** Run once by the owner, from a temporary function, with a fresh Beds24 invite code (then delete the function). */
function MSG_connect(code) { var r = MESSAGES.connect(code); Logger.log(r); return r; }
/** Run once from the editor: creates the tab UI_Messages and the 5-minute trigger. */
function MSG_setup() { var r = MESSAGES.setup(); Logger.log(r); return r; }
/** Trigger, every 5 minutes: reads the new guest messages in Beds24. */
function MSG_poll() { try { var r = MESSAGES.poll(); Logger.log(r); return r; } catch (e) { console.error(e); return String(e.message); } }
