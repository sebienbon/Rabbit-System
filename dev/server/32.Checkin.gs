/**
 * 32.Checkin.gs — Check-in on the guest's own phone (owner 18/11/2026).
 *
 * One fixed QR code on the desk opens checkin.html on the guest's phone (camera app).
 * The receptionist opens a "check-in session" for a booking in the Check-in tab; every phone
 * that scans while it is open joins it, and both screens see the same form (each side asks the
 * server every 2 s). A phone keeps a random key in its browser: the server stores only its SHA-256.
 * That key is what will open the menu later (only a checked-in phone may order for its guest).
 *
 * Guest (no login, the device key is the proof):
 *   {action:"ci_hello", key, lang, join}       → {mode:"session"|"known"|"none"|"removed", ...}; joins the open session
 *                                               (join:false = a page polling: it does not join by itself)
 *   {action:"ci_set", key, sid, who, name, passport, lang}
 *   {action:"ci_photo", key, sid, data}        → JPEG as base64 (the page shrinks it to ~1000 px first)
 *   {action:"ci_whoami", key}                   → the checked-in guest of this phone (for the menu)
 *   {action:"ci_menu_pass", key, table}         → one-time pass + POS address (table QR → menu.html → POS)
 * Desk (a reception session token):
 *   ci_arrivals, ci_open, ci_status, ci_photo_get, ci_edit, ci_remove, ci_validate, ci_cancel
 *   ci_house_until {token, bookId, until}       → a person with no Beds24 booking: new last day (or check-out = today)
 *
 * People with no Beds24 booking (owner 01/12): volunteers (they sleep in the volunteer centre, which is not in
 * Beds24) or any other guest without a booking. ci_open {name, kind:"volunteer"|"other", place, until}: same check-in
 * on the phone; the "booking id" is a made-up one starting with H (never a Beds24 number), the room is the place
 * typed, the departure is "until". They get their own bill (New guest) and come in the In / Out lists and the
 * Staff App feed like a booking (33.Housekeeping.gs reads CHECKIN.house). Check-out: Out in the Check-in tab.
 * Bar POS (its session, account bar-pos): ci_menu_verify {token, pass} → {guest, room, departure, table, device}
 *
 * WhatsApp at check-in (owner 08/12): the guest's page shows "Connect on WhatsApp" when the script property
 * CI_WA_NUMBER (reception's WhatsApp, digits) is set: wa.me/<number> with a ready text "… code RT-<person id>".
 * The message reaches the reception's WhatsApp Business (coexistence) and YCloud's webhook → the small robot on
 * Cloudflare (bridge/whatsapp-worker.js) → ci_wa_link {secret, code, phone, profileName} (secret = script property
 * CI_WA_SECRET) → the person's WhatsApp cell is filled → {guest, room, lang, group}; the robot answers with the
 * hostel's group link (script property CI_WA_GROUP).
 *
 * Kept: the passport photo 60 days after departure (Drive folder of the owner), the passport
 * number 12 months after departure (sheet CI_Guests). CI_cleanup (daily trigger) deletes them.
 * Run CI_setup once from the editor (creates the tab, the Drive folder and the trigger).
 */
var CHECKIN = (function () {
  var SHEET = 'CI_Guests';
  var HEAD = ['Created at', 'Session', 'Booking id', 'Booking name', 'Guest name', 'Room', 'Arrival', 'Departure',
    'Device key (SHA-256)', 'Passport number', 'Passport photo (Drive id)', 'Photo deleted after', 'Status',
    'Checked in by', 'Checked in at', 'Language', 'Person id', 'WhatsApp', 'Kind'];
  var C = { created: 0, sid: 1, book: 2, bookName: 3, name: 4, room: 5, arr: 6, dep: 7, key: 8, pass: 9, photo: 10,
    photoDel: 11, status: 12, by: 13, at: 14, lang: 15, pid: 16, wa: 17, kind: 18 };
  var KINDS = { volunteer: 'Volunteer', other: 'No booking' };
  var isHouse_ = function (id) { return /^H/.test(String(id || '').replace(/^'/, '')); };
  var ST = { filling: 'filling', ready: 'ready', done: 'checked in', removed: 'removed', cancelled: 'cancelled', expired: 'expired' };
  var SESSION_MIN = 30;            // a session nobody looks at closes itself
  var PHOTO_DAYS = 60, NUMBER_DAYS = 365;
  var MAX_PHOTO_B64 = 1500000;     // ~1.1 MB of JPEG (the page sends ~100 KB)
  var LANGS = ['en', 'id', 'fr', 'es', 'zh'];
  var FOLDER_NAME = 'Rabbit Tree - passport photos (deleted automatically)';

  function err_(code, message) { var e = new Error(message || code); e.apiCode = code; return e; }
  function props_() { return PropertiesService.getScriptProperties(); }
  function tz_() { return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(); }
  function ymd_(d) { return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd'); }
  function lock_(fn) {
    var l = LockService.getScriptLock();
    if (!l.tryLock(15000)) throw err_('busy', 'The server is busy, try again');
    try { return fn(); } finally { l.releaseLock(); }
  }
  var headOk_ = false;
  function sheet_() {
    var ss = SpreadsheetApp.getActiveSpreadsheet(), s = ss.getSheetByName(SHEET);
    if (!s) { s = ss.insertSheet(SHEET); s.getRange(1, 1, 1, HEAD.length).setValues([HEAD]); s.setFrozenRows(1); }
    else if (!headOk_) { // a column added later (WhatsApp, owner 24/11): its title is written once
      for (var c = 0; c < HEAD.length; c++) if (String(s.getRange(1, c + 1).getValue()) !== HEAD[c] && String(s.getRange(1, c + 1).getValue()) === '') s.getRange(1, c + 1).setValue(HEAD[c]);
      headOk_ = true;
    }
    return s;
  }
  function rows_() {
    var s = sheet_(), n = s.getLastRow();
    if (n < 2) return [];
    return s.getRange(2, 1, n - 1, HEAD.length).getValues().map(function (r, i) { r.rowNo = i + 2; return r; });
  }
  function setCells_(rowNo, changes) { // {col: value}
    var s = sheet_();
    Object.keys(changes).forEach(function (c) { s.getRange(rowNo, Number(c) + 1).setValue(changes[c]); });
  }
  function text_(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
  function safe_(v) { return typeof v === 'string' && /^[=+@-]/.test(v) ? "'" + v : v; }
  function hex_(bytes) { return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join(''); }
  function keyHash_(key) {
    key = String(key || '');
    if (!/^[a-f0-9]{32,128}$/.test(key)) throw err_('bad_key', 'This page needs to be opened again');
    return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'ci:' + key, Utilities.Charset.UTF_8));
  }
  function lang_(v) { return LANGS.indexOf(String(v)) >= 0 ? String(v) : 'en'; }
  function passport_(v) { return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20); }
  /**
   * A WhatsApp number as typed → digits with the country code ("+33 6 12…" → 33612…, "0812…" → 62812… as the hostel
   * is in Indonesia, "0033…" → 33…). '' when it cannot be a number. Kept in the sheet as "+digits" (text).
   */
  function phone_(v) {
    var s = String(v || '').trim(), d = s.replace(/[^0-9]/g, '');
    if (/^00/.test(d)) d = d.slice(2); else if (/^0/.test(d) && s.charAt(0) !== '+') d = '62' + d.slice(1);
    return d.length >= 8 && d.length <= 15 ? d : '';
  }
  function waCell_(v) { var d = phone_(v); return d ? '+' + d : ''; }
  function waOf_(r) { return String(r[C.wa] || '').replace(/[^0-9]/g, ''); }
  function date_(v) { var s = String(v || '').slice(0, 10); return /^\d{4}-\d\d-\d\d$/.test(s) ? s : ''; }
  function addDays_(ymd, n) {
    var d = Utilities.parseDate(ymd, tz_(), 'yyyy-MM-dd');
    return new Date(d.getTime() + n * 86400000);
  }
  function cellYmd_(v) { return v instanceof Date ? ymd_(v) : date_(v); }

  // ---------- sessions (script properties: small, read every 2 s) ----------
  function getSession_(sid) {
    var raw = props_().getProperty('CI_S_' + sid);
    return raw ? JSON.parse(raw) : null;
  }
  function putSession_(s) { props_().setProperty('CI_S_' + s.id, JSON.stringify(s)); }
  function liveSession_(s) { return s && s.state === 'open' && s.seen + SESSION_MIN * 60000 > Date.now(); }
  /** The session the desk QR leads to right now (one desk: the newest open one). */
  function activeSession_() {
    var sid = props_().getProperty('CI_ACTIVE');
    var s = sid ? getSession_(sid) : null;
    return liveSession_(s) ? s : null;
  }
  function publicSession_(s) {
    return { sid: s.id, bookId: s.bookId, name: s.name, room: s.room, arrival: s.arrival, departure: s.departure, guests: s.guests, kind: s.house || '' };
  }
  /** The reception's WhatsApp (digits) for the "Connect on WhatsApp" button, or '' (no button). */
  function waDesk_() { return String(props_().getProperty('CI_WA_NUMBER') || '').replace(/[^0-9]/g, ''); }
  function person_(r) {
    return { pid: String(r[C.pid]), who: String(r[C.name]) === String(r[C.bookName]) ? 'booking' : 'other', name: String(r[C.name]),
      passport: String(r[C.pass]), photo: String(r[C.photo]), status: String(r[C.status]), lang: String(r[C.lang]), whatsapp: waOf_(r) };
  }
  function mine_(sid, hash) {
    return rows_().filter(function (r) { return String(r[C.sid]) === sid && String(r[C.key]) === hash && String(r[C.status]) !== ST.removed; })[0] || null;
  }

  // ---------- guest side ----------
  function hello(body) {
    var hash = keyHash_(body.key), lang = lang_(body.lang);
    return lock_(function () {
      var s = activeSession_();
      // A page left open joins only when the guest scans or taps "Try again" (join), never by itself.
      if (s && body.join === false && !mine_(s.id, hash)) s = null;
      if (s) {
        var r = mine_(s.id, hash);
        var out = !r && rows_().some(function (x) { return String(x[C.sid]) === s.id && String(x[C.key]) === hash; });
        if (out) return { mode: 'removed' }; // the desk took this phone out: it does not join again
        if (!r) { // joins: one row per phone, filled as the guest types
          var pid = 'P' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
          var first = !rows_().some(function (x) { return String(x[C.sid]) === s.id && String(x[C.status]) !== ST.removed; });
          sheet_().appendRow([new Date(), s.id, safe_(s.bookId || ''), safe_(s.name), first ? safe_(s.name) : '', safe_(s.room || ''),
            s.arrival || '', s.departure || '', hash, '', '', '', ST.filling, '', '', lang, pid, '']);
          r = mine_(s.id, hash);
        }
        return { mode: 'session', session: publicSession_(s), me: person_(r), waDesk: waDesk_() };
      }
      // No session open at the desk: a phone already checked in is recognised (extension comes later).
      var today = ymd_(new Date());
      var known = rows_().filter(function (x) {
        return String(x[C.key]) === hash && String(x[C.status]) === ST.done && (!cellYmd_(x[C.dep]) || cellYmd_(x[C.dep]) >= today);
      }).pop();
      if (known) return { mode: 'known', guest: { name: String(known[C.name]), room: String(known[C.room]), departure: cellYmd_(known[C.dep]) } };
      return { mode: 'none' };
    });
  }
  function guestRow_(body) {
    var hash = keyHash_(body.key), sid = String(body.sid || '');
    var s = getSession_(sid);
    if (!liveSession_(s)) throw err_('session_closed', 'This check-in is closed');
    var r = mine_(sid, hash);
    if (!r) throw err_('not_joined', 'This phone is not part of this check-in');
    if (String(r[C.status]) === ST.done) throw err_('already_done', 'Already checked in');
    return { s: s, r: r };
  }
  function set(body) {
    return lock_(function () {
      var g = guestRow_(body), ch = {};
      if (body.who === 'booking') ch[C.name] = safe_(g.s.name);
      else if (body.who === 'other') ch[C.name] = safe_(text_(body.name, 60));
      if (body.passport !== undefined) ch[C.pass] = passport_(body.passport);
      if (body.whatsapp !== undefined) ch[C.wa] = safe_(waCell_(body.whatsapp)); // owner 24/11: asked from everybody, never blocks the check-in
      if (body.lang) ch[C.lang] = lang_(body.lang);
      var name = ch[C.name] !== undefined ? ch[C.name] : g.r[C.name];
      var pass = ch[C.pass] !== undefined ? ch[C.pass] : g.r[C.pass];
      ch[C.status] = name && pass && g.r[C.photo] ? ST.ready : ST.filling;
      setCells_(g.r.rowNo, ch);
      g.r[C.name] = name; g.r[C.pass] = pass; g.r[C.status] = ch[C.status];
      if (ch[C.wa] !== undefined) g.r[C.wa] = ch[C.wa];
      return { me: person_(g.r) };
    });
  }
  function folder_() {
    var p = props_(), id = p.getProperty('CI_FOLDER');
    if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* deleted: make a new one */ } }
    var f = DriveApp.createFolder(FOLDER_NAME);
    p.setProperty('CI_FOLDER', f.getId());
    return f;
  }
  function trash_(id) { if (!id) return; try { DriveApp.getFileById(String(id)).setTrashed(true); } catch (e) { /* already gone */ } }
  function photo(body) {
    var data = String(body.data || '').replace(/^data:image\/jpeg;base64,/, '');
    if (!data || data.length > MAX_PHOTO_B64 || !/^[A-Za-z0-9+/=]+$/.test(data)) throw err_('bad_photo', 'The photo could not be sent, please take it again');
    var g = lock_(function () { return guestRow_(body); });
    var name = ymd_(new Date()) + ' ' + text_(g.r[C.name] || g.s.name, 40).replace(/[\\/:*?"<>|]/g, '') + ' ' + g.r[C.pid] + '.jpg';
    var file = folder_().createFile(Utilities.newBlob(Utilities.base64Decode(data), 'image/jpeg', name));
    return lock_(function () {
      var r = mine_(String(body.sid), keyHash_(body.key));
      if (!r) { trash_(file.getId()); throw err_('not_joined', 'This phone is not part of this check-in'); }
      var old = String(r[C.photo]);
      var ch = {}; ch[C.photo] = file.getId();
      ch[C.status] = r[C.name] && r[C.pass] ? ST.ready : ST.filling;
      setCells_(r.rowNo, ch);
      if (old && old !== file.getId()) trash_(old);
      r[C.photo] = file.getId(); r[C.status] = ch[C.status];
      return { me: person_(r) };
    });
  }
  /** For the menu (later): the guest this phone was checked in for, during the stay. */
  function whoami(body) {
    var hash = keyHash_(body.key), today = ymd_(new Date());
    var r = rows_().filter(function (x) {
      return String(x[C.key]) === hash && String(x[C.status]) === ST.done && (!cellYmd_(x[C.dep]) || cellYmd_(x[C.dep]) >= today);
    }).pop();
    if (!r) throw err_('unknown_device', 'Please check in at the reception');
    return { guest: String(r[C.name]), room: String(r[C.room]), departure: cellYmd_(r[C.dep]) };
  }
  /** Extension (34.Extend.gs): the booking this phone was checked in for (same rule as whoami). */
  function stayOf(key) {
    var hash = keyHash_(key), today = ymd_(new Date());
    var r = rows_().filter(function (x) {
      return String(x[C.key]) === hash && String(x[C.status]) === ST.done && (!cellYmd_(x[C.dep]) || cellYmd_(x[C.dep]) >= today);
    }).pop();
    if (!r) throw err_('unknown_device', 'Please see the reception');
    return { bookId: String(r[C.book]).replace(/^'/, ''), guest: String(r[C.name]), bookName: String(r[C.bookName]), room: String(r[C.room]),
      departure: cellYmd_(r[C.dep]), device: hash.slice(0, 16) };
  }
  /**
   * The people with no Beds24 booking (volunteers…) on a day, shaped like B24.house: one line per made-up booking,
   * kind arrival (came today) | stay | departure (leaves today). Read by 33.Housekeeping.gs.
   */
  function house(day) {
    var by = {};
    rows_().forEach(function (r) {
      var id = String(r[C.book]).replace(/^'/, '');
      if (!isHouse_(id) || String(r[C.status]) !== ST.done) return;
      var arr = cellYmd_(r[C.arr]), dep = cellYmd_(r[C.dep]);
      if (!arr || !dep || day < arr || day > dep || arr === dep) return;
      var b = by[id] = by[id] || { bookId: id, name: String(r[C.bookName]), room: String(r[C.room]), roomId: '', unitId: '', arrival: arr,
        departure: dep, guests: 0, phone: '', house: String(r[C.kind]) || 'No booking' };
      b.guests++;
      if (dep > b.departure) b.departure = dep;
    });
    return Object.keys(by).map(function (k) {
      var b = by[k]; b.kind = b.arrival === day ? 'arrival' : b.departure === day ? 'departure' : 'stay'; return b;
    });
  }
  /** A person with no Beds24 booking: last day changed, or check-out today (dep = today). Photo kept 60 days after. */
  function setDeparture(bookId, day) {
    bookId = String(bookId || ''); day = date_(day);
    if (!isHouse_(bookId) || !day) return 0;
    var n = 0;
    rows_().forEach(function (r) {
      if (String(r[C.book]).replace(/^'/, '') !== bookId || String(r[C.status]) !== ST.done) return;
      var ch = {}; ch[C.dep] = day; ch[C.photoDel] = addDays_(day, PHOTO_DAYS); setCells_(r.rowNo, ch); n++;
    });
    return n;
  }
  function houseUntil(body, ui) {
    deskUser_(body, ui);
    var id = text_(body.bookId, 20), until = date_(body.until), today = ymd_(new Date());
    if (!isHouse_(id)) throw err_('bad_payload', 'Only for a guest with no Beds24 booking: change the dates in Beds24');
    if (!until || until < today) throw err_('bad_until', 'The last day cannot be before today');
    var n = lock_(function () { return setDeparture(id, until); });
    if (!n) throw err_('not_found', 'Nobody checked in with this name: refresh');
    if (typeof HK !== 'undefined' && HK.changed) HK.changed();
    return { bookId: id, until: until, people: n };
  }
  /** After an extension: the people of this booking keep their phone (menu, extend) until the new departure. */
  function moveDeparture(bookId, departure) {
    bookId = String(bookId); departure = date_(departure);
    if (!bookId || !departure) return 0;
    var n = 0;
    rows_().forEach(function (r) {
      if (String(r[C.book]).replace(/^'/, '') !== bookId || String(r[C.status]) !== ST.done) return;
      if (cellYmd_(r[C.dep]) && cellYmd_(r[C.dep]) >= departure) return;
      var ch = {}; ch[C.dep] = departure; setCells_(r.rowNo, ch); n++;
    });
    return n;
  }

  // ---------- the menu of the bar POS (owner 18/11) ----------
  // The table QR opens menu.html on sebienbon.github.io (the only site that can read the phone key). It asks a pass
  // here and sends the phone to the POS on the hostel Wi-Fi: <UI_POS_URL>/guest?pass=…&table=…. The POS checks the
  // pass with its own session (ci_menu_verify) and learns the guest. A pass works once, within 2 minutes.
  var PASS_MS = 120000;
  function menuPass(body) {
    var guest = whoami(body), hash = keyHash_(body.key), now = Date.now(), p = props_();
    var all = p.getProperties();
    Object.keys(all).forEach(function (k) { if (k.indexOf('CI_P_') === 0) { try { if (JSON.parse(all[k]).exp < now) p.deleteProperty(k); } catch (e) { p.deleteProperty(k); } } });
    var code = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    var table = text_(body.table, 20);
    p.setProperty('CI_P_' + code, JSON.stringify({ g: guest.guest, r: guest.room, d: guest.departure, t: table, dev: hash.slice(0, 16), exp: now + PASS_MS }));
    return { pass: code, validMs: PASS_MS, guest: guest.guest, table: table, posUrl: p.getProperty('UI_POS_URL') || '' };
  }
  function menuVerify(body, ui) {
    var u = ui.user(body.token);
    if (u.role !== 'manager' && u.role !== 'admin') throw err_('forbidden', 'Only the POS account checks a menu pass');
    var key = 'CI_P_' + String(body.pass || '').replace(/[^a-z0-9]/gi, '').slice(0, 80), p = props_();
    var raw = p.getProperty(key);
    if (raw) p.deleteProperty(key); // once
    var x = raw ? JSON.parse(raw) : null;
    if (!x || x.exp < Date.now()) { Utilities.sleep(500); throw err_('bad_pass', 'This link expired: scan the QR code on the table again'); }
    return { guest: x.g, room: x.r, departure: x.d, table: x.t, device: x.dev };
  }

  // ---------- desk side ----------
  function deskUser_(body, ui) {
    var u = ui.user(body.token);
    if (u.role === 'gear') throw err_('forbidden', 'The gear account does not check guests in');
    return u;
  }
  function arrivals(body, ui) {
    deskUser_(body, ui);
    if (typeof B24 === 'undefined' || !B24.arrivals) throw err_('no_beds24', 'Beds24 is not connected');
    var today = new Date();
    var list = B24.arrivals(ymd_(new Date(today.getTime() - 86400000)), ymd_(new Date(today.getTime() + 86400000)));
    var done = {};
    rows_().forEach(function (r) {
      if (String(r[C.status]) !== ST.done || !r[C.book]) return;
      var b = String(r[C.book]); (done[b] = done[b] || []).push(String(r[C.name]));
    });
    return { today: ymd_(today), arrivals: list.map(function (b) { b.checkedIn = done[String(b.bookId)] || []; return b; }) };
  }
  function open(body, ui) {
    var u = deskUser_(body, ui);
    var name = text_(body.name, 60);
    if (!name) throw err_('bad_payload', 'Type the guest name');
    return lock_(function () {
      var prev = activeSession_();
      if (prev && prev.by !== u.username && !body.replace) throw err_('desk_busy', 'Another check-in is open (' + prev.name + ', by ' + prev.byName + ')');
      if (prev) closeSession_(prev, 'replaced');
      var s = { id: 'CI' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), state: 'open', bookId: text_(body.bookId, 20),
        name: name, room: text_(body.room, 60), arrival: date_(body.arrival), departure: date_(body.departure),
        guests: Math.max(1, Math.min(20, Number(body.guests) || 1)), by: u.username, byName: u.name || u.username,
        opened: Date.now(), seen: Date.now() };
      if (!s.bookId && KINDS[body.kind]) { // no Beds24 booking: a volunteer or another guest (owner 01/12)
        var today = ymd_(new Date()), until = date_(body.until);
        if (!until || until <= today) throw err_('bad_until', 'Choose the last day (when the ' + (body.kind === 'volunteer' ? 'volunteer' : 'guest') + ' leaves), after today');
        s.house = String(body.kind); s.bookId = 'H' + s.id.slice(2).toUpperCase();
        s.room = text_(body.place, 60) || (s.house === 'volunteer' ? 'Volunteer centre' : 'No room');
        s.arrival = today; s.departure = until;
      }
      putSession_(s);
      props_().setProperty('CI_ACTIVE', s.id);
      return { session: publicSession_(s) };
    });
  }
  function deskSession_(body, ui) {
    deskUser_(body, ui);
    var s = getSession_(String(body.sid || ''));
    if (!s) throw err_('session_closed', 'This check-in is closed');
    return s;
  }
  function people_(sid) {
    return rows_().filter(function (r) { return String(r[C.sid]) === sid && String(r[C.status]) !== ST.removed; }).map(person_);
  }
  function status(body, ui) {
    var s = deskSession_(body, ui);
    if (s.state === 'open') { s.seen = Date.now(); putSession_(s); } // the desk is watching: keep it open
    return { session: publicSession_(s), state: liveSession_(s) ? 'open' : s.state === 'open' ? 'expired' : s.state,
      active: props_().getProperty('CI_ACTIVE') === s.id, people: people_(s.id) };
  }
  function photoGet(body, ui) {
    var s = deskSession_(body, ui);
    var r = rows_().filter(function (x) { return String(x[C.sid]) === s.id && String(x[C.pid]) === String(body.pid); })[0];
    if (!r || !r[C.photo]) throw err_('no_photo', 'No photo yet');
    var blob = DriveApp.getFileById(String(r[C.photo])).getBlob();
    return { data: 'data:image/jpeg;base64,' + Utilities.base64Encode(blob.getBytes()) };
  }
  function remove(body, ui) {
    var s = deskSession_(body, ui);
    return lock_(function () {
      var r = rows_().filter(function (x) { return String(x[C.sid]) === s.id && String(x[C.pid]) === String(body.pid); })[0];
      if (!r) throw err_('not_found', 'Already removed');
      if (String(r[C.status]) === ST.done) throw err_('already_done', 'Already checked in');
      trash_(r[C.photo]);
      var ch = {}; ch[C.status] = ST.removed; ch[C.photo] = ''; ch[C.pass] = ''; // key kept: this phone may not join again
      setCells_(r.rowNo, ch);
      return { people: people_(s.id) };
    });
  }
  /** The desk corrects what a guest typed (a misread passport number, a name). */
  function edit(body, ui) {
    var s = deskSession_(body, ui);
    if (s.state !== 'open') throw err_('session_closed', 'This check-in is closed');
    return lock_(function () {
      var r = rows_().filter(function (x) { return String(x[C.sid]) === s.id && String(x[C.pid]) === String(body.pid) && String(x[C.status]) !== ST.removed; })[0];
      if (!r) throw err_('not_found', 'This person left the check-in');
      var ch = {};
      if (body.passport !== undefined) ch[C.pass] = passport_(body.passport);
      if (body.name !== undefined) { var n = text_(body.name, 60); if (!n) throw err_('bad_payload', 'Type a name'); ch[C.name] = safe_(n); }
      if (body.whatsapp !== undefined) ch[C.wa] = safe_(waCell_(body.whatsapp));
      var name = ch[C.name] !== undefined ? ch[C.name] : r[C.name], pass = ch[C.pass] !== undefined ? ch[C.pass] : r[C.pass];
      ch[C.status] = name && pass && r[C.photo] ? ST.ready : ST.filling;
      setCells_(r.rowNo, ch);
      return { people: people_(s.id) };
    });
  }
  function closeSession_(s, why) {
    s.state = why; s.closed = Date.now(); putSession_(s);
    if (props_().getProperty('CI_ACTIVE') === s.id) props_().deleteProperty('CI_ACTIVE');
    if (why === ST.done) return;
    rows_().forEach(function (r) { // nothing kept from a check-in that did not happen
      if (String(r[C.sid]) !== s.id || String(r[C.status]) === ST.done) return;
      if (String(r[C.status]) === ST.removed) { if (r[C.key]) setCells_(r.rowNo, (function () { var c = {}; c[C.key] = ''; return c; })()); return; }
      trash_(r[C.photo]);
      var ch = {}; ch[C.status] = ST.cancelled; ch[C.photo] = ''; ch[C.pass] = ''; ch[C.key] = ''; ch[C.wa] = '';
      setCells_(r.rowNo, ch);
    });
  }
  function cancel(body, ui) {
    var s = deskSession_(body, ui);
    return lock_(function () { if (s.state === 'open') closeSession_(s, ST.cancelled); return {}; });
  }
  function validate(body, ui) {
    var u = deskUser_(body, ui);
    var s = deskSession_(body, ui);
    if (s.state !== 'open') throw err_('session_closed', 'This check-in is closed');
    return lock_(function () {
      var people = rows_().filter(function (r) { return String(r[C.sid]) === s.id && String(r[C.status]) !== ST.removed; });
      var ok = people.filter(function (r) { return r[C.name] && r[C.pass] && r[C.photo]; });
      if (!ok.length) throw err_('nothing_ready', 'Nobody has a name, a passport number and a photo yet');
      if (ok.length < people.length && !body.partial) throw err_('not_all_ready', (people.length - ok.length) + ' person(s) not finished');
      var dep = s.departure || ymd_(new Date(Date.now() + 86400000));
      var photoDel = addDays_(dep, PHOTO_DAYS), now = new Date(), names = [];
      ok.forEach(function (r) {
        var ch = {}; ch[C.status] = ST.done; ch[C.by] = u.author || u.username; ch[C.at] = now; ch[C.photoDel] = photoDel;
        if (!r[C.dep]) ch[C.dep] = dep;
        setCells_(r.rowNo, ch);
        names.push(String(r[C.name]));
      });
      // A companion gets his own bill: his name joins the guest list (same place as "+ New guest").
      // With no Beds24 booking (volunteer…), the main name is in no list yet: everybody joins it.
      names.forEach(function (n) { if (n !== s.name || s.house) addGuest_(n); });
      if (s.house) ok.forEach(function (r) { var c = {}; c[C.kind] = KINDS[s.house]; setCells_(r.rowNo, c); });
      closeSession_(s, ST.done);
      return { checkedIn: names };
    });
  }
  function addGuest_(name) {
    var ng = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('New guest');
    if (!ng) return;
    var last = ng.getLastRow();
    var key = function (v) { return String(v).replace(/^'/, '').replace(/\s+/g, ' ').trim().toLowerCase(); };
    if (last >= 1 && ng.getRange(1, 3, last, 4).getValues().some(function (r) { return key(r[0]) === key(name) || key(r[3]) === key(name); })) return;
    ng.getRange(last + 1, 3, 1, 4).setValues([[safe_(name), new Date(), '', safe_(name)]]);
  }

  // ---------- daily cleanup ----------
  function cleanup() {
    var today = ymd_(new Date()), n = { photos: 0, numbers: 0, expired: 0 };
    lock_(function () {
      rows_().forEach(function (r) {
        var st = String(r[C.status]), ch = {};
        if (st === ST.filling || st === ST.ready) { // a session left open and never finished
          var s = getSession_(String(r[C.sid]));
          if (!liveSession_(s)) { trash_(r[C.photo]); ch[C.status] = ST.expired; ch[C.photo] = ''; ch[C.pass] = ''; ch[C.key] = ''; ch[C.wa] = ''; n.expired++; }
        }
        if (st === ST.done) {
          var del = cellYmd_(r[C.photoDel]);
          if (r[C.photo] && del && del <= today) { trash_(r[C.photo]); ch[C.photo] = ''; n.photos++; }
          var dep = cellYmd_(r[C.dep]);
          if (r[C.pass] && dep && ymd_(addDays_(dep, NUMBER_DAYS)) <= today) { ch[C.pass] = ''; n.numbers++; }
          if (r[C.wa] && dep && ymd_(addDays_(dep, PHOTO_DAYS)) <= today) ch[C.wa] = ''; // the WhatsApp number: 60 days after departure, like the photo
        }
        if (Object.keys(ch).length) setCells_(r.rowNo, ch);
      });
      var all = props_().getProperties(), cut = Date.now() - 2 * 86400000; // closed sessions: 2 days are enough
      Object.keys(all).forEach(function (k) {
        if (k.indexOf('CI_S_') !== 0) return;
        try { var s = JSON.parse(all[k]); if ((s.closed || s.seen) < cut) props_().deleteProperty(k); } catch (e) { props_().deleteProperty(k); }
      });
    });
    return n;
  }
  function setup() {
    sheet_();
    folder_();
    var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'CI_cleanup'; });
    if (!has) ScriptApp.newTrigger('CI_cleanup').timeBased().atHour(3).everyDays(1).create();
    return 'CI_Guests ready, photo folder ' + props_().getProperty('CI_FOLDER') + (has ? ', trigger already there' : ', daily trigger installed');
  }

  // ---------- WhatsApp robot (owner 08/12) ----------
  function sameSecret_(a, b) {
    a = String(a || ''); b = String(b || '');
    if (!a || !b || a.length !== b.length) return false;
    var d = 0; for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
  }
  /** {secret, code: "RT-<pid>" or "<pid>", phone, profileName} → fills the WhatsApp of that person. */
  function waLink(body) {
    if (!sameSecret_(body.secret, props_().getProperty('CI_WA_SECRET'))) throw err_('forbidden', 'Not allowed');
    var m = /(?:RT-)?(P[a-z0-9]{6,20})/i.exec(String(body.code || ''));
    var phone = phone_(body.phone);
    if (!m || !phone) throw err_('bad_request', 'Code or phone missing');
    var pid = 'P' + m[1].slice(1).toLowerCase();
    var group = String(props_().getProperty('CI_WA_GROUP') || '');
    return lock_(function () {
      var r = rows_().filter(function (x) { return String(x[C.pid]) === pid && String(x[C.status]) !== ST.removed; }).pop();
      if (!r) return { found: false, group: group };
      var today = ymd_(new Date()), dep = cellYmd_(r[C.dep]);
      if (dep && dep < today) return { found: false, old: true, group: group }; // a stay that is over
      var before = waOf_(r);
      if (before !== phone) setCells_(r.rowNo, (function () { var o = {}; o[C.wa] = safe_('+' + phone); return o; })());
      return { found: true, already: before === phone, guest: String(r[C.name] || r[C.bookName] || ''), room: String(r[C.room] || ''),
        lang: lang_(r[C.lang]), group: group };
    });
  }

  var GUEST = { ci_hello: hello, ci_set: set, ci_photo: photo, ci_whoami: whoami, ci_menu_pass: menuPass, ci_wa_link: waLink };
  var DESK = { ci_arrivals: arrivals, ci_open: open, ci_status: status, ci_photo_get: photoGet, ci_remove: remove,
    ci_validate: validate, ci_cancel: cancel, ci_edit: edit, ci_menu_verify: menuVerify, ci_house_until: houseUntil };
  /** ui = {user(token) → the logged-in reception user} given by UIAPI. */
  function handle(body, ui) {
    var a = String(body.action);
    if (GUEST[a]) return GUEST[a](body);
    if (DESK[a]) return DESK[a](body, ui);
    throw err_('unknown_action', 'Unknown action');
  }
  return { handle: handle, cleanup: cleanup, setup: setup, phone: phone_, stayOf: stayOf, moveDeparture: moveDeparture,
    house: house, setDeparture: setDeparture, isHouse: isHouse_,
    actions: Object.keys(GUEST).concat(Object.keys(DESK)) };
})();

/** Run once from the editor: tab CI_Guests, the Drive folder for passport photos, the daily cleanup. */
function CI_setup() { var r = CHECKIN.setup(); Logger.log(r); return r; }
/** Daily trigger: deletes passport photos 60 days after departure, numbers after 12 months. */
function CI_cleanup() { var r = CHECKIN.cleanup(); Logger.log(JSON.stringify(r)); return r; }
