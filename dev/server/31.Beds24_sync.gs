/**
 * Beds24 ↔ Entries — synchronisation of ROOM payments (runs every 5 minutes).
 *
 * Rules (see the "?" in Guest bills):
 *   - Nights and extensions are created in Beds24. A guest who pays right away is paid in Beds24.
 *   - Any later payment is recorded in the reception (Guest bills), never in Beds24.
 *   - Nobody changes a payment in Beds24.
 *
 * What one run does, for bookings that arrived on or after B24_START:
 *   1. Reception → Beds24: Entries rows Income / Room with a booking id in U, paid (not Unpaid,
 *      not Cancelled) and V empty are added to Beds24 as a payment line "[RT-<timestamp O>] <payment>".
 *      The Beds24 line id is written to V. A line already carrying the tag is never sent twice.
 *   2. Beds24 → Entries: payment lines typed in Beds24 (no [RT-] tag, id not in V) become paid
 *      Room rows, with U and V filled.
 *   3. From the check-in day, what is still owed (charges − Beds24 payments − open reception
 *      lines) becomes one Room row "Unpaid".
 *   4. Booking cancelled: its Unpaid rows become "Cancelled" (amount 0). Paid rows are never
 *      touched: they are reported in B24_Control.
 *   Status "Black" in Beds24 (no-show): the booking's room rows start with "No-show (Black in Beds24)";
 *   the amount stays due (the guest bill shows a No-show badge).
 *   Price lowered in Beds24 after that: the Unpaid row of the booking is lowered too (paid rows never).
 *   A payment line typed in Beds24 and already imported whose amount (or mode) is changed later in Beds24:
 *   the imported row follows (Entries and Entries Manual, comment says what it was). Deleted in Beds24: B24_Control.
 *   A booking that left more than 7 days ago but still has an Unpaid row is read by its number at each run
 *   (whatever its age), so a late change in Beds24 (cancelled, price fixed) still comes back.
 *   A "still to pay" row that lost its booking id (the old sheet menu syncManualToEntries rewrote Entries
 *   without columns U/V): taken back by the booking of the same guest (same room if several), else B24_Control.
 *   Differences (amount changed in Beds24, overpaid booking…) go to B24_Control.
 *
 * Payment modes = the list of Data activities, column Q (same list as the reception). In Beds24 the
 * mode is the status of the payment line. A payment whose mode is not in the list is NOT imported:
 * it waits in B24_Control until a manager picks the mode in column G (imported at the next run).
 * Payment lines marked "Unpaid" in Beds24 are not payments: ignored, the amount stays due.
 * Airbnb and Expedia Collect bookings are paid to the channel: what is due becomes a paid
 * Transfer/Others line instead of an Unpaid one.
 * A separate booking for a guest who is in the house (same email, or same name in any order) is an
 * extension: it shows in the reception right away, under the same guest name. A doubtful match
 * (one name in common, starting the day after) goes to B24_Control.
 *
 * Bar, laundry, tours… never go to Beds24: only category Room.
 *
 * SETUP (once, in the Apps Script editor):
 *   1. Project Settings > Script Properties: add B24_API_KEY and B24_PROP_KEY (same values as
 *      in fetchBeds24Data). Optional: B24_START (yyyy-MM-dd), first check-in day handled; default = today.
 *      Bookings that arrived before keep being handled the old way (no duplicates with old rows).
 *   Then run B24_setup(): it installs the 5-minute trigger and makes a first run.
 *   2. The sync starts in TEST mode: nothing is written; what it would do is listed in B24_DryRun.
 *   3. When the list looks right, run B24_goLive().  B24_pause() switches back to test mode.
 *
 * Keys never live in this file (the repository is public).
 */

var B24 = (function () {
  var API = 'https://api.beds24.com/json/';
  var ENTRIES = 'Entries', MANUAL = 'Entries Manual', CONTROL = 'B24_Control', DRY = 'B24_DryRun';
  var COL_U = 21, COL_V = 22;               // booking id, Beds24 payment line id
  var TS_TZ = 'Asia/Singapore';             // same as the reception timestamps (UTC+8)
  var AUTHOR = 'Beds24 sync';
  var TAG = /^\[RT-(\d{17})\]/;
  var PAY_UNPAID = 'Unpaid', PAY_CANCELLED = 'Cancelled';
  var PAY_LOST = 'Lost'; // owner 07/12: never collected (30.UI_api line_lost). Not a payment: never sent to Beds24; still counted as "ours" so no new still-to-pay row
  // Entries columns (0-based), as in 30.UI_api.gs
  var E = { date: 0, type: 1, sub: 2, obj: 3, qty: 4, unit: 5, total: 6, real: 7, author: 8, unitCost: 9,
    cost: 10, realCost: 11, guest: 12, pay: 13, ts: 14, past: 15, comment: 16 };
  var M = { ts: 16 };

  // ---------- settings ----------
  function props_() { return PropertiesService.getScriptProperties(); }
  function auth_() {
    var p = props_();
    var apiKey = p.getProperty('B24_API_KEY'), propKey = p.getProperty('B24_PROP_KEY');
    if (!apiKey || !propKey) throw new Error('Beds24 keys missing: run B24_setup() once');
    return { apiKey: apiKey, propKey: propKey };
  }
  function live_() { return props_().getProperty('B24_LIVE') === 'yes'; }
  function start_() { return props_().getProperty('B24_START') || '2999-01-01'; }

  // ---------- small helpers ----------
  function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
  function ymd_(d) { return Utilities.formatDate(d, TS_TZ, 'yyyy-MM-dd'); }
  function compact_(s) { return s.replace(/-/g, ''); }
  function addDays_(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
  var lastTs_ = '';
  function newTs_() {
    var t = Utilities.formatDate(new Date(), TS_TZ, 'yyyyMMddHHmmssSSS');
    while (t <= lastTs_) { Utilities.sleep(2); t = Utilities.formatDate(new Date(), TS_TZ, 'yyyyMMddHHmmssSSS'); } // 17 digits: too long for Number + 1
    lastTs_ = t;
    return t;
  }
  function num_(v) { var n = Number(String(v).replace(/[^\d.\-]/g, '')); return isFinite(n) ? n : 0; }
  function round_(n) { return Math.round(n * 100) / 100; }
  function safe_(v) { return typeof v === 'string' && /^[=+@]/.test(v) ? "'" + v : v; }

  /** Payment modes of the reception: Data activities, column Q (Unpaid excluded). */
  var modesCache_ = null;
  function modes_() {
    if (modesCache_) return modesCache_;
    var s = ss_().getSheetByName('Data activities');
    var list = s ? s.getRange('Q2:Q20').getValues().map(function (r) { return String(r[0]).trim(); }).filter(String) : [];
    modesCache_ = list.filter(function (p) { return key_(p) !== key_(PAY_UNPAID); });
    return modesCache_;
  }
  function key_(t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function validMode_(m) { return modes_().filter(function (p) { return key_(p) === key_(m); })[0] || null; }
  /** Mode of a payment line typed in Beds24: its status (picked from Beds24's list), else its description. null = unknown. */
  function method_(item) {
    var byStatus = validMode_(item.status);
    if (byStatus) return byStatus;
    var d = key_(String(item.description || '').replace(/^\[RT-[^\]]*\]/, ''));
    if (!d) return null;
    var hits = modes_().filter(function (p) { return d.indexOf(key_(p)) >= 0; });
    return hits.length === 1 ? hits[0] : null;
  }
  function transferMode_() { return modes_().filter(function (p) { return /transfer/i.test(p); })[0] || 'Transfer/Others'; }
  /** A payment line marked Unpaid in Beds24 is not a payment. */
  function fakeUnpaid_(i) { return key_(i.status) === key_(PAY_UNPAID); }
  /** Paid to the channel: Airbnb, Expedia Collect. */
  /**
   * Who to write in Entries I (Author). Everybody shares one Beds24 login, so Beds24 cannot say
   * which receptionist typed a line: the receptionist whose shift was open at that moment did
   * (one shift open at a time, UI_Shifts). A booking made online is written "Beds24 · <channel>".
   */
  var shiftsCache_ = null;
  function shifts_() {
    if (shiftsCache_) return shiftsCache_;
    var sh = ss_().getSheetByName('UI_Shifts'), out = [];
    if (sh && sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, 11).getValues().forEach(function (r) {
      var from = r[3] instanceof Date ? r[3] : null, to = r[6] instanceof Date ? r[6] : null;
      if (from && /@/.test(String(r[2]))) out.push({ author: String(r[2]), from: from.getTime(), to: to ? to.getTime() : Infinity });
    });
    return (shiftsCache_ = out);
  }
  function onShift_(when) {
    if (!(when instanceof Date) || isNaN(when.getTime())) return null;
    var t = when.getTime(), hit = null;
    shifts_().forEach(function (s) { if (s.from <= t && t <= s.to) hit = s.author; }); // latest one wins
    return hit;
  }
  function utc_(s) {
    if (!s || !/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(String(s))) return null;
    try { return Utilities.parseDate(String(s).replace('T', ' ').slice(0, 19), 'UTC', 'yyyy-MM-dd HH:mm:ss'); } catch (e) { return null; }
  }
  /** Online channel of a booking ('' when it was made at the reception: referer "Rabbit" or empty). */
  function channel_(b) {
    var r = String(b.referer || '').trim();
    return !r || /rabbit|direct/i.test(r) ? '' : r;
  }
  function bookingAuthor_(b) {
    var ch = channel_(b);
    if (ch) return 'Beds24 · ' + ch;
    return onShift_(utc_(b.bookingTime)) || AUTHOR;
  }
  function paymentAuthor_(b, item) {
    return onShift_(utc_(item.createTime)) || (channel_(b) ? 'Beds24 · ' + channel_(b) : AUTHOR);
  }
  function prepaid_(b) {
    if (/airbnb/i.test(String(b.referer || ''))) return 'Airbnb';
    if (/expedia\s*collect/i.test(String(b.rateDescription || ''))) return 'Expedia Collect';
    return '';
  }
  /** Room name: start of the first room charge ("Tree House Wednesday, 4 November…"). */
  function roomName_(b) {
    var c = (b.invoice || []).filter(function (i) { return Number(i.type) < 200; })[0];
    var d = c ? String(c.description || '') : '';
    var m = d.match(/^(.*?)\s+(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/);
    return (m ? m[1] : d).trim() || 'Room';
  }
  function guestName_(b) {
    if (b._guest) return b._guest; // extension: same name as the stay it extends
    return guestName0_(b);
  }
  function guestName0_(b) { return (String(b.guestFirstName || '') + ' ' + String(b.guestName || '')).replace(/\s+/g, ' ').trim() || ('Booking ' + b.bookId);
  }
  function nameWords_(b) { return guestName0_(b).toLowerCase().split(/[^a-z\u00c0-\u024f]+/).filter(function (w) { return w.length >= 2; }).sort(); }
  /** Is b a separate booking extending the stay of a guest in the house? */
  function extensionOf_(b, inHouse) {
    var email = String(b.guestEmail || '').trim().toLowerCase(), words = nameWords_(b), sure = null, maybe = null;
    inHouse.forEach(function (h) {
      if (h.bookId === b.bookId || sure) return;
      var hEmail = String(h.guestEmail || '').trim().toLowerCase(), hw = nameWords_(h);
      if ((email && email === hEmail) || (words.length && words.join(' ') === hw.join(' '))) { sure = h; return; }
      var common = words.filter(function (w) { return w.length >= 3 && hw.indexOf(w) >= 0; }).length;
      if (common && String(b.firstNight) === ymd_(addDays_(Utilities.parseDate(String(h.lastNight), TS_TZ, 'yyyy-MM-dd'), 1))) maybe = h;
    });
    return sure ? { host: sure, sure: true } : maybe ? { host: maybe, sure: false } : null;
  }
  function charges_(b) { return round_((b.invoice || []).filter(function (i) { return Number(i.type) < 200; }).reduce(function (s, i) { return s + num_(i.qty) * num_(i.price); }, 0)); }
  function payments_(b) { return (b.invoice || []).filter(function (i) { return Number(i.type) >= 200 && !fakeUnpaid_(i); }); }
  function fakeUnpaids_(b) { return (b.invoice || []).filter(function (i) { return Number(i.type) >= 200 && fakeUnpaid_(i); }); }
  function payAmount_(i) { return round_(-num_(i.qty) * num_(i.price)); }
  function cancelled_(b) { return String(b.status) === '0'; }
  /** Status "Black" in Beds24 = the guest did not come (no-show). The amount stays due. */
  var NOSHOW = 'No-show (Black in Beds24)';
  function noShow_(b) { return String(b.status) === '4'; }

  // ---------- Beds24 (JSON API, same keys as fetchBeds24Data) ----------
  function call_(fn, body) {
    body.authentication = auth_();
    var r = UrlFetchApp.fetch(API + fn, { method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify(body) });
    var text = r.getContentText();
    var data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('Beds24 ' + fn + ': unreadable answer (' + r.getResponseCode() + ') ' + text.slice(0, 200)); }
    if (data && data.error) throw new Error('Beds24 ' + fn + ': ' + (data.error || '') + ' ' + (data.errorCode || ''));
    return data;
  }
  /** Bookings arriving from 60 days back to 30 days ahead that leave in the last 7 days or later. */
  function readBookings_(today) {
    var out = [], depFrom = compact_(ymd_(addDays_(today, -7))), end = addDays_(today, 30);
    for (var d = addDays_(today, -60); d <= end; d = addDays_(d, 7)) { // weekly slices: invoices come back only for < 100 bookings
      var to = addDays_(d, 6); if (to > end) to = end;
      var list = call_('getBookings', { arrivalFrom: compact_(ymd_(d)), arrivalTo: compact_(ymd_(to)), departureFrom: depFrom, includeInvoice: true });
      if (Array.isArray(list)) out = out.concat(list);
    }
    return out;
  }
  function readBooking_(bookId) {
    var list = call_('getBookings', { bookId: String(bookId), includeInvoice: true });
    return Array.isArray(list) && list[0] ? list[0] : null;
  }
  function addPayment_(bookId, amount, description, status) {
    var r = call_('setBooking', { bookId: String(bookId), invoice: [{ description: description, status: status || '', qty: '-1', price: String(amount), vatRate: '0', type: '200' }] });
    if (!r || !r.success) throw new Error('Beds24 refused the payment for booking ' + bookId + ': ' + JSON.stringify(r).slice(0, 200));
  }

  // ---------- sheet ----------
  function readEntries_() {
    var s = ss_().getSheetByName(ENTRIES);
    var last = s.getLastRow();
    var rows = last >= 2 ? s.getRange(2, 1, last - 1, COL_V).getValues() : [];
    var lines = [];
    rows.forEach(function (r, i) {
      var ts = String(r[E.ts]);
      if (!/^\d{17}$/.test(ts)) return;
      lines.push({ rowNo: i + 2, ts: ts, date: r[E.date], type: String(r[E.type]), sub: String(r[E.sub]), obj: String(r[E.obj]),
        guest: String(r[E.guest]), pay: String(r[E.pay]), comment: String(r[E.comment]), amount: num_(r[E.real] !== '' ? r[E.real] : r[E.total]),
        bookId: String(r[COL_U - 1]).trim(), lineId: String(r[COL_V - 1]).trim() });
    });
    var dataLast = 1;
    for (var k = rows.length - 1; k >= 0; k--) if (String(rows[k][0]) !== '' || String(rows[k][E.ts]) !== '') { dataLast = k + 2; break; }
    return { sheet: s, lines: lines, last: dataLast };
  }
  function isRoom_(l) { return l.type === 'Income' && l.sub === 'Room'; }
  var PH_PROP = 'B24_PLACEHOLDER_NAMES';
  /** {"Booking <id>": name in Beds24} for every bill still written under a placeholder; an older name is kept when the
   *  booking is outside this run's window, a placeholder no longer in Entries is dropped. */
  function savePlaceholderNames_(ent, realNames) {
    var props = PropertiesService.getScriptProperties(), old = {};
    try { old = JSON.parse(props.getProperty(PH_PROP) || '{}') || {}; } catch (e) { old = {}; }
    var out = {};
    ent.lines.forEach(function (l) {
      var m = /^Booking (\d+)$/.exec(l.guest);
      if (!m) return;
      var name = realNames[m[1]] || old[l.guest];
      if (name) out[l.guest] = name;
    });
    var json = JSON.stringify(out);
    if (json !== (props.getProperty(PH_PROP) || '{}')) props.setProperty(PH_PROP, json);
  }
  /** For the reception's pull: the names to show next to the "Booking <id>" bills. */
  function placeholderNames() {
    try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(PH_PROP) || '{}') || {}; } catch (e) { return {}; }
  }
  /** Row number in Entries Manual of the line with this timestamp (column Q), or 0. */
  var manualTs_ = null;
  function manualRow_(ts) {
    if (!manualTs_) {
      manualTs_ = {};
      var m = ss_().getSheetByName(MANUAL);
      if (m && m.getLastRow() >= 2) m.getRange(2, M.ts + 1, m.getLastRow() - 1, 1).getValues().forEach(function (r, i) { manualTs_[String(r[0])] = i + 2; });
    }
    return manualTs_[ts] || 0;
  }
  // ---------- A guest's name changed (owner 28/12) ----------
  // In Beds24 (the sync sees it) or at the desk (Check-in › ⋯ › Change name, which also writes it in Beds24): every
  // Unpaid line of that guest takes the new name — the room AND the bar / extras lines, so the guest keeps ONE bill —
  // and the change is written in UI_Renames, which the bar POS reads (pos_guests › renames) to rename its open bill.
  // A paid line keeps the name it was paid under. Only lines dated from the day before the arrival (an older guest
  // of the same name is left alone). "Booking <id>" names are not renamed by the sync (display only, owner 25/12).
  var RENAMES = 'UI_Renames', RENAMES_HEAD = ['When', 'Booking', 'From', 'To', 'By', 'Source', 'Lines'];
  var SEEN_PROP = 'B24_SEEN_NAMES';
  function isPlaceholder_(n) { return /^Booking \d+$/.test(String(n || '').trim()); }
  /** Renames the Unpaid lines of `from` dated `since` or later. Returns how many. */
  function renameLines_(ent, from, to, since, live) {
    var man = ss_().getSheetByName(MANUAL), n = 0, key = lc_(from);
    ent.lines.forEach(function (l) {
      if (l.type !== 'Income' || l.pay !== PAY_UNPAID || lc_(l.guest) !== key) return;
      if (since && l.date instanceof Date && l.date < since) return;
      if (/· moved from |^moved from /.test(String(l.comment || ''))) return; // put on this bill at the desk (bill_move)
      if (live) {
        ent.sheet.getRange(l.rowNo, E.guest + 1).setValue(safe_(to));
        var mr = man ? manualRow_(l.ts) : 0;
        if (mr) man.getRange(mr, E.guest + 1).setValue(safe_(to));
      }
      l.guest = to; n++;
    });
    return n;
  }
  function logRename_(bookId, from, to, by, source, lines) {
    var ss = ss_(), s = ss.getSheetByName(RENAMES);
    if (!s) { s = ss.insertSheet(RENAMES); s.getRange(1, 1, 1, RENAMES_HEAD.length).setValues([RENAMES_HEAD]); s.setFrozenRows(1); }
    s.appendRow([new Date(), "'" + String(bookId || ''), safe_(String(from)), safe_(String(to)), safe_(String(by || '')), source, lines]);
  }
  function seenNames_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(SEEN_PROP) || '{}') || {}; } catch (e) { return {}; } }
  function saveSeen_(m) { var j = JSON.stringify(m); if (j !== (PropertiesService.getScriptProperties().getProperty(SEEN_PROP) || '{}')) PropertiesService.getScriptProperties().setProperty(SEEN_PROP, j); }
  function sinceOf_(b) { return addDays_(Utilities.parseDate(String(b.firstNight), TS_TZ, 'yyyy-MM-dd'), -1); }
  /** The names changed in the last `days` days, oldest first: [{id, at, bookId, from, to}] (for the bar POS). */
  function recentRenames(days) {
    var s = ss_().getSheetByName(RENAMES);
    if (!s || s.getLastRow() < 2) return [];
    var since = Date.now() - (days || 14) * 86400000;
    return s.getRange(2, 1, s.getLastRow() - 1, RENAMES_HEAD.length).getValues().map(function (r, i) {
      var at = r[0] instanceof Date ? r[0] : new Date(r[0]);
      return { id: 'R' + (i + 2) + '-' + at.getTime(), at: at.toISOString(), bookId: String(r[1]), from: String(r[2]), to: String(r[3]), _t: at.getTime() };
    }).filter(function (x) { return x._t >= since && x.from && x.to; }).map(function (x) { delete x._t; return x; });
  }
  /** {old name (lower case): new name} for the names changed in the last 3 days (a sale arriving late under the old name). */
  function renameMap() {
    var out = {};
    recentRenames(3).forEach(function (x) { out[lc_(x.from)] = x.to; });
    Object.keys(out).forEach(function (k) { var seen = {}, v = out[k]; while (out[lc_(v)] && !seen[v]) { seen[v] = 1; v = out[lc_(v)]; } out[k] = v; });
    return out;
  }
  /**
   * The desk changes a guest's name (owner 28/12: a name typed wrong). Written in Beds24 first (so the sync does not put
   * the old one back), read back, then the Unpaid lines and UI_Renames. Returns {from, to, lines}.
   */
  function renameBooking(bookId, to, by) {
    to = String(to || '').replace(/\s+/g, ' ').trim();
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) throw new Error('busy');
    manualTs_ = null;
    try {
      var b = readBooking_(bookId);
      if (!b) throw new Error('Booking ' + bookId + ' not found in Beds24');
      var from = guestName0_(b);
      if (lc_(from) === lc_(to) && from === to) return { from: from, to: to, lines: 0 };
      var parts = to.split(' '), first = parts.shift(), last = parts.join(' ');
      call_('setBooking', { bookId: String(bookId), guestFirstName: first, guestName: last });
      var back = readBooking_(bookId);
      if (!back || lc_(guestName0_(back)) !== lc_(to)) throw new Error('Beds24 did not take the new name');
      var ent = readEntries_();
      var n = renameLines_(ent, from, to, sinceOf_(b), true);
      var seen = seenNames_(); seen[String(bookId)] = to; saveSeen_(seen);
      logRename_(bookId, from, to, by, 'desk', n);
      return { from: from, to: to, lines: n };
    } finally { lock.releaseLock(); }
  }

  /** Same change in Entries and in Entries Manual (H real price, N payment, Q/P comment). */
  function setLine_(ent, l, amount, pay, comment) {
    var man = ss_().getSheetByName(MANUAL), mr = man ? manualRow_(l.ts) : 0;
    if (amount !== null) { ent.sheet.getRange(l.rowNo, E.real + 1).setValue(amount); if (mr) man.getRange(mr, 8).setValue(amount); }
    if (pay !== null) { ent.sheet.getRange(l.rowNo, E.pay + 1).setValue(pay); if (mr) man.getRange(mr, 14).setValue(pay); }
    if (comment !== null) { ent.sheet.getRange(l.rowNo, E.comment + 1).setValue(safe_(comment.slice(0, 300))); if (mr) man.getRange(mr, 16).setValue(safe_(comment.slice(0, 300))); }
  }
  var STILL = 'From Beds24: still to pay';
  function lc_(v) { return String(v || '').replace(/\s+/g, ' ').trim().toLowerCase(); }

  // ---------- one run ----------
  function run() {
    var lock = LockService.getScriptLock(); // same lock as the reception server: no row moves under us
    if (!lock.tryLock(30000)) return 'busy';
    manualTs_ = null;
    try { return run_(); } finally { lock.releaseLock(); }
  }
  function run_() {
    var live = live_(), plan = [], issues = [];
    var today = Utilities.parseDate(ymd_(new Date()), TS_TZ, 'yyyy-MM-dd'), todayStr = ymd_(new Date());
    var all = readBookings_(today), books = {}, start = start_();
    var inHouse = all.filter(function (b) { return !cancelled_(b) && !noShow_(b) && String(b.firstNight) <= todayStr && String(b.lastNight) >= todayStr; });
    all.forEach(function (b) {
      var id = String(b.bookId), first = String(b.firstNight);
      if (first < start) return;                       // before the start date: handled the old way
      if (first <= todayStr) { books[id] = b; return; } // checked in
      var ext = extensionOf_(b, inHouse);               // future booking: only an extension shows now
      if (ext && ext.sure) { b._linked = true; b._guest = guestName0_(ext.host); books[id] = b; }
      else if (ext) issues.push([id, guestName0_(b), 'Possible extension of ' + guestName0_(ext.host) + ' (' + ext.host.bookId + '): not shown yet', 'Starts ' + first + '. Same guest? Group the bookings in Beds24 or give the same email.', 'ext|' + id]);
    });
    var ctl = readControl_();
    var ent = readEntries_();
    // Still to pay for a booking that left more than 7 days ago (out of the window above): read it by its number,
    // whatever its age (owner 03/12: a no-show cancelled or a price fixed in Beds24 long after must still come back).
    // The sheet is cleaned every month, so these are few; at most 40 a run.
    var seen = {};
    all.forEach(function (b) { seen[String(b.bookId)] = true; });
    var older = {};
    ent.lines.forEach(function (l) { if (isRoom_(l) && l.bookId && l.pay === PAY_UNPAID && !seen[l.bookId]) older[l.bookId] = true; });
    Object.keys(older).slice(0, 40).forEach(function (id) {
      var b = readBooking_(id);
      if (b && String(b.firstNight) >= start && String(b.firstNight) <= todayStr) books[id] = b;
    });
    var imported = [];
    var newRows = [];
    function act(kind, b, detail) { plan.push([new Date(), kind, b ? String(b.bookId || b) : '', detail]); }

    // 1. Reception → Beds24
    ent.lines.filter(function (l) { return isRoom_(l) && l.bookId && !l.lineId && l.pay !== PAY_UNPAID && l.pay !== PAY_CANCELLED && l.pay !== PAY_LOST && l.amount > 0; })
      .forEach(function (l) {
        var b = books[l.bookId] || readBooking_(l.bookId);
        if (!b) { issues.push([l.bookId, l.guest, 'Booking not found in Beds24', 'Row ' + l.rowNo + ', ' + l.amount]); return; }
        var tag = '[RT-' + l.ts + ']';
        var found = payments_(b).filter(function (i) { return String(i.description || '').indexOf(tag) === 0; })[0];
        if (!found) {
          act('Send payment to Beds24', b, l.guest + ' · ' + l.amount + ' · ' + l.pay + ' (row ' + l.rowNo + ')');
          if (!live) return;
          addPayment_(l.bookId, l.amount, tag + ' ' + l.pay, l.pay);
          b = readBooking_(l.bookId); books[l.bookId] = b;
          found = payments_(b).filter(function (i) { return String(i.description || '').indexOf(tag) === 0; })[0];
          if (!found) { issues.push([l.bookId, l.guest, 'Payment sent but not found back', tag]); return; }
        }
        if (live) ent.sheet.getRange(l.rowNo, COL_V).setNumberFormat('@').setValue(String(found.invoiceId));
        l.lineId = String(found.invoiceId);
      });

    var knownIds = {};
    ent.lines.forEach(function (l) { if (l.lineId) knownIds[l.lineId] = l; });
    var byTs = {};
    ent.lines.forEach(function (l) { byTs[l.ts] = l; });

    // A "still to pay" row without its booking id (lost when the old menu syncManualToEntries rewrote Entries):
    // the booking of the same guest takes it back (same room when the guest has several), so it can be lowered,
    // cancelled or settled like the others. Not sure which booking: B24_Control, and no new Unpaid row for that guest.
    var orphanGuests = {};
    ent.lines.filter(function (l) { return isRoom_(l) && !l.bookId && l.pay === PAY_UNPAID && l.comment.indexOf(STILL) >= 0; })
      .forEach(function (l) {
        var same = Object.keys(books).filter(function (id) { return lc_(guestName_(books[id])) === lc_(l.guest) && !cancelled_(books[id]); });
        if (same.length > 1) same = same.filter(function (id) { return lc_(roomName_(books[id])) === lc_(l.obj); });
        if (same.length === 1) {
          act('Booking id given back', books[same[0]], l.guest + ' · ' + l.amount + ' (row ' + l.rowNo + ')');
          if (live) ent.sheet.getRange(l.rowNo, COL_U).setNumberFormat('@').setValue(same[0]);
          l.bookId = same[0];
        } else {
          orphanGuests[lc_(l.guest)] = true;
          issues.push([same.join(' / ') || '?', l.guest, 'Still-to-pay row without booking number: the sync cannot follow it. Check it and fix by hand',
            l.amount + ' · ' + l.obj + ' (row ' + l.rowNo + ', ' + l.ts + ')', 'orphan|' + l.ts]);
        }
      });

    var realNames = {}; // booking id → its name in Beds24 now (for the bills written "Booking <id>": placeholderNames)
    Object.keys(books).forEach(function (id) {
      var b = books[id], guest = guestName_(b), room = roomName_(b);
      var mine = ent.lines.filter(function (l) { return isRoom_(l) && l.bookId === id; });

      // 4. cancelled booking
      if (cancelled_(b)) {
        mine.forEach(function (l) {
          if (l.pay === PAY_UNPAID) {
            act('Mark Cancelled', b, guest + ' · ' + l.amount + ' (row ' + l.rowNo + ')');
            if (live) setLine_(ent, l, 0, PAY_CANCELLED, 'Booking cancelled in Beds24 (was ' + l.amount + ')');
          } else if (l.pay !== PAY_CANCELLED && l.pay !== PAY_LOST) {
            issues.push([id, guest, 'Cancelled booking with a paid line: refund?', l.pay + ' ' + l.amount + ' (row ' + l.rowNo + ')']);
          }
        });
        return;
      }

      // No-show: the booking's room rows say so (and stop saying so if the status goes back).
      mine.forEach(function (l) {
        var has = l.comment.indexOf(NOSHOW) === 0, want = noShow_(b) && l.pay !== PAY_CANCELLED;
        if (has === want) return;
        var c = want ? (NOSHOW + (l.comment ? ' · ' + l.comment : '')) : l.comment.slice(NOSHOW.length).replace(/^ · /, '');
        act(want ? 'Mark no-show' : 'Remove no-show', b, guest + ' (row ' + l.rowNo + ')');
        if (live) ent.sheet.getRange(l.rowNo, E.comment + 1).setValue(safe_(c.slice(0, 300)));
        l.comment = c;
      });

      // Name corrected in Beds24 after the still-to-pay row was written (owner 13/12: "Lucy anne" became
      // "Lucy anne harper" a few minutes later): the Unpaid room rows of this booking take the new name, so the
      // bill matches the check-in. A paid row keeps the name it was paid under.
      mine.forEach(function (l) {
        if (l.pay !== PAY_UNPAID || !guest || /^Booking \d+$/.test(guest) || lc_(l.guest) === lc_(guest)) return;
        if (/· moved from |^moved from /.test(String(l.comment || ''))) return; // put on another bill at the desk (bill_move): stays there
        act('Rename Unpaid line (name changed in Beds24)', b, l.guest + ' → ' + guest + ' (row ' + l.rowNo + ')');
        if (live) {
          ent.sheet.getRange(l.rowNo, E.guest + 1).setValue(safe_(guest));
          var man = ss_().getSheetByName(MANUAL), mr = man ? manualRow_(l.ts) : 0;
          if (mr) man.getRange(mr, E.guest + 1).setValue(safe_(guest));
        }
        l.guest = guest;
      });

      if (!/^Booking \d+$/.test(guest)) realNames[id] = guest;

      // 2. Beds24 → Entries, and checks on lines sent from the reception
      payments_(b).forEach(function (i) {
        var lineId = String(i.invoiceId), amount = payAmount_(i), m = String(i.description || '').match(TAG);
        if (/^\[RT-/.test(String(i.description || ''))) { // written by the reception (or a test): never imported
          var src = m ? byTs[m[1]] : null;
          if (src && Math.abs(src.amount - amount) > 0.5) issues.push([id, guest, 'Amount changed in Beds24', 'Reception ' + src.amount + ' / Beds24 ' + amount + ' (line ' + lineId + ')']);
          return;
        }
        var known = knownIds[lineId];
        if (known) {
          // Imported earlier, then changed in Beds24 (amount, mode): the row follows. Never a row sent by the reception.
          if (known !== true && known.pay !== PAY_CANCELLED && known.pay !== PAY_UNPAID) {
            var newPay = method_(i), payChanged = newPay && newPay !== known.pay;
            if (Math.abs(known.amount - amount) > 0.5 || payChanged) {
              act('Update payment changed in Beds24', b, guest + ' · ' + known.amount + ' ' + known.pay + ' → ' + amount + ' ' + (newPay || known.pay) + ' (row ' + known.rowNo + ')');
              if (live) setLine_(ent, known, amount, payChanged ? newPay : null, known.comment.replace(/ \(changed in Beds24.*\)$/, '') + ' (changed in Beds24, was ' + known.amount + ' ' + known.pay + ')');
              known.amount = amount; if (payChanged) known.pay = newPay;
            }
          }
          return;
        }
        var k = 'mode|' + lineId, how = method_(i) || validMode_(ctl.chosen[k]);
        if (!how) {
          issues.push([id, guest, 'Payment mode missing: not imported. Pick the mode in column G', amount + ' on ' + String(i.createTime || '').slice(0, 10) + (i.status ? ' (status ' + i.status + ')' : ''), k, true]);
          return;
        }
        if (ctl.rows[k]) imported.push(ctl.rows[k]);
        act('Import payment from Beds24', b, guest + ' · ' + room + ' · ' + amount + ' · ' + how);
        newRows.push({ bookId: id, lineId: lineId, guest: guest, room: room, amount: amount, pay: how, author: paymentAuthor_(b, i),
          date: i.createTime ? Utilities.parseDate(String(i.createTime), 'UTC', 'yyyy-MM-dd HH:mm:ss') : new Date(),
          comment: 'From Beds24' + (i.description ? ': ' + String(i.description).slice(0, 80) : '') });
        knownIds[lineId] = true;
      });

      // A payment imported from Beds24 then deleted there: still counted at the reception. Reported, never deleted here.
      var inBeds24 = {};
      (b.invoice || []).forEach(function (i) { inBeds24[String(i.invoiceId)] = true; });
      mine.forEach(function (l) {
        if (!l.lineId || inBeds24[l.lineId] || l.pay === PAY_UNPAID || l.pay === PAY_CANCELLED || l.comment.indexOf('From Beds24') !== 0) return;
        issues.push([id, guest, 'Payment deleted in Beds24 but still counted at the reception', l.pay + ' ' + l.amount + ' (row ' + l.rowNo + ')', 'gone|' + l.lineId]);
      });

      fakeUnpaids_(b).forEach(function (i) {
        issues.push([id, guest, 'Payment line marked Unpaid in Beds24: ignored, still due. Remove the Unpaid option from Beds24.', String(payAmount_(i)) + ' (line ' + i.invoiceId + ')', 'fake|' + i.invoiceId]);
      });

      // 3. what is still owed, from the check-in day (or now for an extension)
      if (String(b.firstNight) > todayStr && !b._linked) return;
      var beds24Paid = payments_(b).reduce(function (s, i) { return s + payAmount_(i); }, 0);
      var notInBeds24 = mine.filter(function (l) { return l.pay !== PAY_CANCELLED && (l.pay === PAY_UNPAID || !l.lineId); })
        .reduce(function (s, l) { return s + l.amount; }, 0);
      var due = round_(charges_(b) - beds24Paid - notInBeds24);
      // Price lowered in Beds24 after the Unpaid line was written (room change, discount…):
      // the Unpaid lines of this booking follow, newest first. A paid line is never touched.
      if (due < -0.5) {
        var left = -due;
        mine.filter(function (l) { return l.pay === PAY_UNPAID && l.amount > 0; })
          .sort(function (x, y) { return x.ts < y.ts ? 1 : -1; })
          .forEach(function (l) {
            if (left <= 0.5) return;
            var cut = Math.min(left, l.amount), to = round_(l.amount - cut);
            left = round_(left - cut);
            act('Lower Unpaid line (price changed in Beds24)', b, guest + ' · ' + l.amount + ' → ' + to + ' (row ' + l.rowNo + ')');
            if (live) setLine_(ent, l, to, to <= 0.5 ? PAY_CANCELLED : null,
              (l.comment.indexOf(NOSHOW) === 0 ? NOSHOW + ' · ' : '') + STILL + ' (price changed in Beds24, was ' + l.amount + ')');
            l.amount = to;
          });
        due = -left;
      }
      var channel = prepaid_(b);
      if (due > 0.5 && channel) {
        act('Record prepaid (' + channel + ')', b, guest + ' · ' + room + ' · ' + due + ' · ' + transferMode_());
        newRows.push({ bookId: id, lineId: '', guest: guest, room: room, amount: due, pay: transferMode_(), author: bookingAuthor_(b), date: new Date(), comment: 'Paid to ' + channel });
      } else if (due > 0.5 && orphanGuests[lc_(guest)]) {
        act('Unpaid line not created (a still-to-pay row of this guest has no booking number: B24_Control)', b, guest + ' · ' + due);
      } else if (due > 0.5) {
        act('Create Unpaid line', b, guest + ' · ' + room + ' · ' + due + (b._linked ? ' (extension)' : ''));
        newRows.push({ bookId: id, lineId: '', guest: guest, room: room, amount: due, pay: PAY_UNPAID, author: bookingAuthor_(b), date: new Date(), comment: (noShow_(b) ? NOSHOW + ' · ' : '') + 'From Beds24: still to pay' + (b._linked ? ' (extension, booking ' + id + ')' : '') });
      } else if (due < -0.5) {
        issues.push([id, guest, 'More paid than charged', String(-due)]);
      }
    });

    // Bills written "Booking <id>" (a booking made with no name, owner 25/12): the reception shows the name Beds24
    // has now, "Lisa (Booking 98096509)". Display only: nothing is renamed in the sheet nor in the POS.
    if (live) savePlaceholderNames_(ent, realNames);

    // A name changed in Beds24 (owner 28/12): the bar and extras lines follow too, and the bar POS is told.
    var seenNames = seenNames_(), nowSeen = {};
    Object.keys(books).forEach(function (id) {
      var b = books[id], name = guestName0_(b), was = seenNames[id];
      nowSeen[id] = name;
      if (!was || lc_(was) === lc_(name) || isPlaceholder_(was) || isPlaceholder_(name)) return;
      var n = renameLines_(ent, was, name, sinceOf_(b), live);
      act('Name changed in Beds24', b, was + ' → ' + name + ' (' + n + ' Unpaid line' + (n === 1 ? '' : 's') + ', bar POS told)');
      if (live) logRename_(id, was, name, 'Beds24', 'beds24', n);
    });
    if (live) saveSeen_(nowSeen);

    if (live) writeRows_(ent, newRows);
    report_(live, plan, issues, ctl, live ? imported : []);
    return { live: live, actions: plan.length, issues: issues.length };
  }

  /** New Room rows in Entries and Entries Manual, shaped like the reception's own rows. */
  function writeRows_(ent, rows) {
    if (!rows.length) return;
    var man = ss_().getSheetByName(MANUAL);
    rows.forEach(function (x) {
      var ts = newTs_();
      var dateOnly = Utilities.parseDate(ymd_(x.date), TS_TZ, 'yyyy-MM-dd');
      var row = [dateOnly, 'Income', 'Room', x.room, '', '', '', x.amount, x.author || AUTHOR, '', '', '', x.guest, x.pay, ts, '', x.comment];
      var r = ent.last + 1;
      ent.sheet.getRange(r, E.ts + 1).setNumberFormat('@');
      ent.sheet.getRange(r, 1, 1, 17).setValues([row.map(safe_)]);
      ent.sheet.getRange(r, 1).setNumberFormat('dd/MM/yyyy');
      ent.sheet.getRange(r, COL_U, 1, 2).setNumberFormat('@').setValues([[x.bookId, x.lineId]]);
      ent.last = r;
      if (man) { // A..E, H, L, M, N like Entries; O author, P comment, Q timestamp; F, G, J, K are formulas
        var mr = lastDataRow_(man) + 1;
        man.getRange(mr, M.ts + 1).setNumberFormat('@');
        man.getRange(mr, 1, 1, 5).setValues([[dateOnly, 'Income', 'Room', safe_(x.room), '']]);
        man.getRange(mr, 8).setValue(x.amount);
        man.getRange(mr, 12, 1, 6).setValues([['', safe_(x.guest), x.pay, x.author || AUTHOR, safe_(x.comment), ts]]);
        man.getRange(mr, 1).setNumberFormat('dd/MM/yyyy');
      }
    });
  }
  function lastDataRow_(s) {
    var last = s.getLastRow();
    if (last < 2) return 1;
    var a = s.getRange(2, 1, last - 1, 3).getValues();
    for (var i = a.length - 1; i >= 0; i--) if (String(a[i][0]) + String(a[i][1]) + String(a[i][2]) !== '') return i + 2;
    return 1;
  }

  var CONTROL_HEADER = ['Found at', 'Booking', 'Guest', 'Problem', 'Detail', 'Key', 'Mode to use', 'Done'];
  function control_() {
    var ss = ss_(), c = ss.getSheetByName(CONTROL);
    if (!c) { c = ss.insertSheet(CONTROL); c.getRange(1, 1, 1, CONTROL_HEADER.length).setValues([CONTROL_HEADER]); c.setFrozenRows(1); }
    else if (String(c.getRange(1, 7).getValue()) === '') c.getRange(1, 1, 1, CONTROL_HEADER.length).setValues([CONTROL_HEADER]);
    return c;
  }
  /** Problems already listed (by key), and the mode a manager picked for a payment. */
  function readControl_() {
    var c = control_(), rows = {}, chosen = {};
    if (c.getLastRow() >= 2) c.getRange(2, 6, c.getLastRow() - 1, 3).getValues().forEach(function (r, i) {
      var k = String(r[0]); if (!k) return;
      rows[k] = i + 2;
      if (String(r[1]).trim() && !String(r[2]).trim()) chosen[k] = String(r[1]).trim();
    });
    return { sheet: c, rows: rows, chosen: chosen };
  }
  /** B24_DryRun lists what the last run did (or would do); B24_Control keeps each problem once. */
  function report_(live, plan, issues, ctl, doneRows) {
    var ss = ss_();
    var dry = ss.getSheetByName(DRY) || ss.insertSheet(DRY);
    dry.clear();
    dry.getRange(1, 1, 1, 4).setValues([[live ? 'LIVE — last run' : 'TEST MODE — nothing written. Last run:', 'Action', 'Booking', 'Detail']]);
    if (plan.length) dry.getRange(2, 1, plan.length, 4).setValues(plan);
    else dry.getRange(2, 1, 1, 4).setValues([[new Date(), 'Nothing to do', '', '']]);
    var c = ctl.sheet, seen = {};
    var add = issues.map(function (x) { return { row: [new Date(), x[0], x[1], x[2], x[3], x[4] || (x[0] + '|' + x[2] + '|' + x[3]), '', ''], mode: !!x[5] }; })
      .filter(function (r) { var k = r.row[5]; if (ctl.rows[k] || seen[k]) return false; seen[k] = true; return true; });
    if (add.length) {
      var at = c.getLastRow() + 1;
      c.getRange(at, 1, add.length, CONTROL_HEADER.length).setValues(add.map(function (r) { return r.row; }));
      var rule = SpreadsheetApp.newDataValidation().requireValueInList(modes_(), true).setAllowInvalid(false).build();
      add.forEach(function (r, i) { if (r.mode) c.getRange(at + i, 7).setDataValidation(rule).setBackground('#FFF4CC'); });
    }
    (doneRows || []).forEach(function (n) { c.getRange(n, 8).setValue('Imported ' + ymd_(new Date())); c.getRange(n, 7).setBackground(null); });
  }

  // ---------- setup ----------
  function setup() {
    var p = props_();
    if (!p.getProperty('B24_API_KEY') || !p.getProperty('B24_PROP_KEY')) {
      var ui = null;
      try { ui = SpreadsheetApp.getUi(); } catch (e) { /* run from the editor: no dialog */ }
      if (!ui) throw new Error('Add B24_API_KEY and B24_PROP_KEY in Project Settings > Script Properties (same values as in fetchBeds24Data), then run B24_setup again.');
      var a = ui.prompt('Beds24 sync', 'API key (the apiKey of fetchBeds24Data):', ui.ButtonSet.OK_CANCEL);
      if (a.getSelectedButton() !== ui.Button.OK || !a.getResponseText().trim()) return 'cancelled';
      var b = ui.prompt('Beds24 sync', 'Property key (the propKey of fetchBeds24Data):', ui.ButtonSet.OK_CANCEL);
      if (b.getSelectedButton() !== ui.Button.OK || !b.getResponseText().trim()) return 'cancelled';
      p.setProperties({ B24_API_KEY: a.getResponseText().trim(), B24_PROP_KEY: b.getResponseText().trim() });
    }
    if (!p.getProperty('B24_START')) p.setProperty('B24_START', ymd_(new Date()));
    if (!p.getProperty('B24_LIVE')) p.setProperty('B24_LIVE', 'no');
    var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'B24_run'; });
    if (!has) ScriptApp.newTrigger('B24_run').timeBased().everyMinutes(5).create();
    var r = run();
    Logger.log('Beds24 sync installed, mode ' + (live_() ? 'LIVE' : 'TEST') + ', start date ' + p.getProperty('B24_START') + '. See the B24_DryRun tab.');
    return r;
  }

  /** Bookings arriving between two days (yyyy-MM-dd), for the Check-in tab: not cancelled, newest arrival last. */
  function arrivals(from, to) {
    var list = call_('getBookings', { arrivalFrom: compact_(from), arrivalTo: compact_(to), includeInvoice: true });
    return (Array.isArray(list) ? list : []).filter(function (b) { return !cancelled_(b); }).map(function (b) {
      return { bookId: String(b.bookId), name: guestName0_(b), room: roomName_(b), arrival: String(b.firstNight),
        departure: ymd_(addDays_(Utilities.parseDate(String(b.lastNight), TS_TZ, 'yyyy-MM-dd'), 1)),
        guests: (Number(b.numAdult) || 0) + (Number(b.numChild) || 0) || 1, noShow: noShow_(b), channel: /setbooking/i.test(channel_(b)) ? 'Reception' : channel_(b) || '' };
    }).sort(function (a, b) { return a.arrival < b.arrival ? -1 : a.arrival > b.arrival ? 1 : a.name < b.name ? -1 : 1; });
  }
  /**
   * Housekeeping (owner 24/11, 33.Housekeeping.gs): everybody concerned by `day` (yyyy-MM-dd) in ONE call:
   * arriving that day, leaving that day (last night = the day before) and staying (arrived before, sleeping
   * that night). Not cancelled, not no-show. `unitId` = the bed / room number inside the Beds24 room type.
   */
  function house(day) {
    var d0 = Utilities.parseDate(day, TS_TZ, 'yyyy-MM-dd'), prev = ymd_(addDays_(d0, -1));
    var list = call_('getBookings', { arrivalFrom: compact_(ymd_(addDays_(d0, -60))), arrivalTo: compact_(day), departureFrom: compact_(prev), includeInvoice: true });
    return (Array.isArray(list) ? list : []).filter(function (b) {
      return !cancelled_(b) && !noShow_(b) && String(b.firstNight) <= day && String(b.lastNight) >= prev;
    }).map(function (b) {
      var first = String(b.firstNight), last = String(b.lastNight);
      return { bookId: String(b.bookId), name: guestName0_(b), room: roomName_(b), roomId: String(b.roomId || ''), unitId: String(b.unitId || ''),
        kind: first === day ? 'arrival' : last === prev ? 'departure' : 'stay', arrival: first,
        departure: ymd_(addDays_(Utilities.parseDate(last, TS_TZ, 'yyyy-MM-dd'), 1)),
        guests: (Number(b.numAdult) || 0) + (Number(b.numChild) || 0) || 1, phone: String(b.guestMobile || b.guestPhone || '') }; // phone: for the desk only
    });
  }
  /**
   * The beds / rooms inside each Beds24 room type (getProperty): [{roomId, room, unitId, unit}], one per unit.
   * Names from roomTypes[].unitNames (one per line) when Beds24 gives them; since 24/11 (owner: extra beds are
   * added in Beds24) a type has at least `qty` units, the ones with no name get their number.
   */
  function units() {
    var out = [];
    try {
      var r = call_('getProperty', {});
      var props = (r && r.getProperty) || [];
      (Array.isArray(props) ? props : [props]).forEach(function (p) {
        (p.roomTypes || []).forEach(function (t) {
          var names = String(t.unitNames || '').split(/[\r\n|]+/).filter(function (n) { return String(n).trim(); });
          var qty = Math.max(names.length, Math.min(200, Number(t.qty) || 0));
          for (var i = 0; i < qty; i++) { // unit id = place in the list
            out.push({ roomId: String(t.roomId || ''), room: String(t.name || ''), unitId: String(i + 1), unit: names[i] ? String(names[i]).trim() : String(i + 1) });
          }
        });
      });
    } catch (e) { /* no unit names: the Units tab is filled by hand */ }
    return out;
  }
  // ---------- extension of a stay (34.Extend.gs, owner 01/12): small, raw calls, the logic is in EXTEND ----------
  /** One booking as Beds24 gives it (with its invoice), or null. */
  function booking(bookId) { return readBooking_(bookId); }
  /**
   * What the booking page would sell for these nights (getAvailabilities, no key needed): {roomId: {avail, price}}.
   * The price is the booking-page price, i.e. the "Direct" daily price (−10 %) with the yield multiplier.
   * `raw` keeps Beds24's answer for EX_probe (its format is not documented).
   */
  function offer(propId, firstNight, lastNight, numAdult, numChild) {
    var co = ymd_(addDays_(Utilities.parseDate(lastNight, TS_TZ, 'yyyy-MM-dd'), 1));
    var r = call_('getAvailabilities', { checkIn: compact_(firstNight), checkOut: compact_(co), propId: String(propId),
      numAdult: String(numAdult || 1), numChild: String(numChild || 0) });
    var out = {};
    Object.keys(r || {}).forEach(function (k) {
      var x = r[k];
      if (!x || typeof x !== 'object' || !/^\d+$/.test(k)) return;
      out[k] = { avail: Number(x.roomsavail) || 0, price: num_(x.price) };
    });
    return { rooms: out, raw: r };
  }
  /** Bookings of one room type that sleep at least one night between firstNight and lastNight (cancelled left out). */
  function roomNights(roomId, firstNight, lastNight) {
    var d0 = Utilities.parseDate(firstNight, TS_TZ, 'yyyy-MM-dd');
    var list = call_('getBookings', { roomId: String(roomId), arrivalFrom: compact_(ymd_(addDays_(d0, -90))), arrivalTo: compact_(lastNight) });
    return (Array.isArray(list) ? list : []).filter(function (b) {
      return !cancelled_(b) && String(b.firstNight) <= lastNight && String(b.lastNight) >= firstNight;
    }).map(function (b) {
      return { bookId: String(b.bookId), unitId: String(b.unitId || ''), firstNight: String(b.firstNight), lastNight: String(b.lastNight),
        email: String(b.guestEmail || '').toLowerCase(), name: guestName0_(b) };
    });
  }
  /** A new booking (setBooking without bookId). Returns the new booking id, or throws with Beds24's answer. */
  function create(fields) {
    var r = call_('setBooking', fields);
    var id = r && (r.bookId || (r.booking && r.booking.bookId));
    if (!id) throw new Error('Beds24 did not create the booking: ' + JSON.stringify(r).slice(0, 300));
    return String(id);
  }
  /** Total of the room charges of a booking (0 when Beds24 put no invoice line). */
  function charges(bookId) { var b = readBooking_(bookId); return b ? charges_(b) : 0; }
  /** Adds one room charge line to a booking (the description starts with the room name, as Beds24 writes it). */
  function addCharge(bookId, description, amount) {
    var r = call_('setBooking', { bookId: String(bookId), invoice: [{ description: description, qty: '1', price: String(amount), vatRate: '0' }] });
    if (!r || !r.success) throw new Error('Beds24 refused the charge for booking ' + bookId + ': ' + JSON.stringify(r).slice(0, 200));
  }
  /**
   * Moves a whole booking to another room (owner 13/12: the couple changes room, e.g. a technical problem), as dragging
   * it in Beds24 would. Same booking, same invoice. Read back to be sure Beds24 did it.
   */
  function moveRoom(bookId, roomId, unitId) {
    var f = { bookId: String(bookId), roomId: String(roomId) };
    if (unitId) f.unitId = String(unitId);
    var r = call_('setBooking', f);
    var b = readBooking_(bookId);
    if (!b || String(b.roomId) !== String(roomId)) throw new Error('Beds24 did not move booking ' + bookId + ': ' + JSON.stringify(r).slice(0, 200));
    return { roomId: String(b.roomId), unitId: String(b.unitId || '') };
  }
  /**
   * Ends a booking earlier (owner 13/12: the whole booking changes room mid-stay; moving it over its past nights could
   * clash with another booking, so it is shortened and a new booking takes the nights left). Returns the booking read back.
   */
  function shorten(bookId, lastNight) {
    var r = call_('setBooking', { bookId: String(bookId), lastNight: String(lastNight) });
    var b = readBooking_(bookId);
    if (!b || String(b.lastNight) !== String(lastNight)) throw new Error('Beds24 did not shorten booking ' + bookId + ': ' + JSON.stringify(r).slice(0, 200));
    return b;
  }
  return { run: run, placeholderNames: placeholderNames, renameBooking: renameBooking, recentRenames: recentRenames, renameMap: renameMap, setup: setup, arrivals: arrivals, house: house, units: units,
    booking: booking, offer: offer, roomNights: roomNights, create: create, charges: charges, addCharge: addCharge, moveRoom: moveRoom, shorten: shorten };
})();

function B24_run() { return B24.run(); }
function B24_setup() { return B24.setup(); }
function B24_goLive() { PropertiesService.getScriptProperties().setProperty('B24_LIVE', 'yes'); return B24.run(); }
function B24_pause() { PropertiesService.getScriptProperties().setProperty('B24_LIVE', 'no'); return 'test mode'; }
