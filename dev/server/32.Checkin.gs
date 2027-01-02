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
 * Guests' WhatsApp group (owner 14/12): many guests never tapped the group link. The link the robot sends, and the
 * button on the check-in page, now go through group.html: {action:"ci_group", c:"<person id>.<proof>"} writes when
 * the invitation was opened (column "WhatsApp group opened") and answers the real link (script property
 * CI_WA_GROUP), where the page sends the phone. The guest's side of the check-in is finished only once the
 * invitation was opened; the desk sees it per person and can still check in someone with no WhatsApp.
 * WhatsApp tells nobody when a person really joins a group: "opened" is the most that can be known.
 * Off: script property CI_GROUP_STEP = no (the robot then sends the plain link again, the page asks nothing).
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
 * Staff (owner 12/12): the staff are customers of the bar too. "Staff" at the desk (ci_open {kind:"staff", name}) checks a
 * staff member's phone in like a guest's, with a short form: the name is fixed by the desk (it is the name of the bill,
 * one bill per person), the ID card (KTP or passport) and the WhatsApp are optional. The row has no departure: the phone
 * works until the desk checks another phone in for that person ("Change phone": the old row becomes "replaced" and its
 * key is blanked) or stops it (ci_staff_stop). The bar POS learns it is a staff phone (ci_menu_verify staff:true) and the
 * phones in use (staffInfo, with pos_guests), so a replaced phone stops ordering within minutes.
 * Limit: above STAFF_CAP (200 000 IDR unpaid) a staff phone cannot order; the desk asks a code (ci_staff_code_ask): it
 * goes to the owner by e-mail, and WhatsApp tells him to look (script property ST_OWNER_WA, his number; never the code:
 * it would show on the reception's own WhatsApp); typed at the desk
 * (ci_staff_code) it gives that person STAFF_STEP (100 000) more for the month (tab UI_StaffLimit).
 *
 * Kept: the passport photo 60 days after departure (Drive folder of the owner), the passport
 * number 12 months after departure (sheet CI_Guests). CI_cleanup (daily trigger) deletes them.
 * Run CI_setup once from the editor (creates the tab, the Drive folder and the trigger).
 */
var CHECKIN = (function () {
  var SHEET = 'CI_Guests';
  var HEAD = ['Created at', 'Session', 'Booking id', 'Booking name', 'Guest name', 'Room', 'Arrival', 'Departure',
    'Device key (SHA-256)', 'Passport number', 'Passport photo (Drive id)', 'Photo deleted after', 'Status',
    'Checked in by', 'Checked in at', 'Language', 'Person id', 'WhatsApp', 'Kind', 'WhatsApp group opened'];
  var C = { created: 0, sid: 1, book: 2, bookName: 3, name: 4, room: 5, arr: 6, dep: 7, key: 8, pass: 9, photo: 10,
    photoDel: 11, status: 12, by: 13, at: 14, lang: 15, pid: 16, wa: 17, kind: 18, group: 19 };
  var KINDS = { volunteer: 'Volunteer', other: 'No booking', staff: 'Staff' };
  var STAFF_KIND = 'Staff';
  function staffRow_(r) { return String(r[C.kind]) === STAFF_KIND; }
  /** What a phone must give before the desk can check it in: a staff member only the name (owner 12/12). */
  function readyOf_(s, name, pass, photo) { return s && s.house === 'staff' ? !!name : !!(name && pass && photo); }
  var isHouse_ = function (id) { return /^H/.test(String(id || '').replace(/^'/, '')); };
  var ST = { filling: 'filling', ready: 'ready', done: 'checked in', removed: 'removed', cancelled: 'cancelled', expired: 'expired',
    replaced: 'replaced', stopped: 'stopped' };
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
      passport: String(r[C.pass]), photo: String(r[C.photo]), status: String(r[C.status]), lang: String(r[C.lang]), whatsapp: waOf_(r),
      group: !!r[C.group] };
  }
  // ---------- guests' WhatsApp group: the invitation goes through group.html (owner 14/12) ----------
  var GROUP_PAGE = 'https://sebienbon.github.io/Rabbit-System/group.html';
  function groupLink_() { return String(props_().getProperty('CI_WA_GROUP') || '').trim(); }
  /** The step is on when there is a group link and a secret to sign with, unless CI_GROUP_STEP = no. */
  function groupStep_() {
    return !!groupLink_() && !!props_().getProperty('CI_WA_SECRET') && String(props_().getProperty('CI_GROUP_STEP') || '').toLowerCase() !== 'no';
  }
  function groupProof_(pid) {
    return hex_(Utilities.computeHmacSha256Signature('group|' + pid, String(props_().getProperty('CI_WA_SECRET') || ''))).slice(0, 16);
  }
  /** The link a guest gets: the page that notes the opening, then sends the phone to the group. */
  function groupUrl_(pid) {
    if (!groupStep_()) return groupLink_();
    return (String(props_().getProperty('CI_GROUP_PAGE') || '').trim() || GROUP_PAGE) + '?c=' + pid + '.' + groupProof_(pid);
  }
  /** {c: "<pid>.<proof>"} → {url}: the invitation was opened by that guest (written once, the first time). No key: the link is opened from WhatsApp. */
  function groupOpen(body) {
    var m = /^(P[a-z0-9]{6,20})\.([a-f0-9]{16})$/.exec(String(body.c || ''));
    var url = groupLink_();
    if (!m || !url || !props_().getProperty('CI_WA_SECRET') || !sameSecret_(m[2], groupProof_(m[1]))) throw err_('bad_request', 'This link is not valid any more');
    return lock_(function () {
      var r = rows_().filter(function (x) { return String(x[C.pid]) === m[1] && String(x[C.status]) !== ST.removed; }).pop();
      if (r && !r[C.group]) setCells_(r.rowNo, (function () { var o = {}; o[C.group] = new Date(); return o; })());
      return { url: url };
    });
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
        // a staff check-in is one phone: a second phone that scans does not join it
        if (!r && s.house === 'staff' && rows_().some(function (x) { return String(x[C.sid]) === s.id && String(x[C.status]) !== ST.removed; })) return { mode: 'removed' };
        if (!r) { // joins: one row per phone, filled as the guest types
          var pid = 'P' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
          var first = !rows_().some(function (x) { return String(x[C.sid]) === s.id && String(x[C.status]) !== ST.removed; });
          sheet_().appendRow([new Date(), s.id, safe_(s.bookId || ''), safe_(s.name), first ? safe_(s.name) : '', safe_(s.room || ''),
            s.arrival || '', s.departure || '', hash, '', '', '', s.house === 'staff' ? ST.ready : ST.filling, '', '', lang, pid, '']); // staff: the name is all it needs
          r = mine_(s.id, hash);
        }
        var step = groupStep_() && s.house !== 'staff'; // a staff phone is not a guest
        return { mode: 'session', session: publicSession_(s), me: person_(r), waDesk: waDesk_(), groupStep: step, groupUrl: step ? groupUrl_(String(r[C.pid])) : '' };
      }
      // No session open at the desk: a phone already checked in is recognised (extension comes later).
      var today = ymd_(new Date());
      var known = rows_().filter(function (x) {
        return String(x[C.key]) === hash && String(x[C.status]) === ST.done && (!cellYmd_(x[C.dep]) || cellYmd_(x[C.dep]) >= today);
      }).pop();
      if (known) return { mode: 'known', guest: { name: String(known[C.name]), room: String(known[C.room]), departure: cellYmd_(known[C.dep]), staff: staffRow_(known) } };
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
      if (g.s.house === 'staff') { if (String(g.r[C.name]) !== g.s.name) ch[C.name] = safe_(g.s.name); } // the bill's name, chosen at the desk
      else if (body.who === 'booking') ch[C.name] = safe_(g.s.name);
      else if (body.who === 'other') ch[C.name] = safe_(text_(body.name, 60));
      if (body.passport !== undefined) ch[C.pass] = passport_(body.passport);
      if (body.whatsapp !== undefined) ch[C.wa] = safe_(waCell_(body.whatsapp)); // owner 24/11: asked from everybody, never blocks the check-in
      if (body.lang) ch[C.lang] = lang_(body.lang);
      var name = ch[C.name] !== undefined ? ch[C.name] : g.r[C.name];
      var pass = ch[C.pass] !== undefined ? ch[C.pass] : g.r[C.pass];
      ch[C.status] = readyOf_(g.s, name, pass, g.r[C.photo]) ? ST.ready : ST.filling;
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
      ch[C.status] = readyOf_(g.s, r[C.name], r[C.pass], true) ? ST.ready : ST.filling;
      setCells_(r.rowNo, ch);
      if (old && old !== file.getId()) trash_(old);
      r[C.photo] = file.getId(); r[C.status] = ch[C.status];
      return { me: person_(r) };
    });
  }
  /** For the menu (later): the guest this phone was checked in for, during the stay. */
  /**
   * The check-in of this phone. Owner 02/01/2027: the check-out recorded at the desk (Out) ends it, at once: from then on
   * the guest orders like somebody from outside and pays at the bar. Once the date has passed with no Out, Beds24 is asked
   * (stay made longer there by hand: the new departure is written here); else the phone stays known NO_OUT_DAYS more days
   * (an Out forgotten). `open` false = a real stay only (extending needs nights in Beds24).
   */
  var NO_OUT_DAYS = 2, ASK_DAYS = 30;
  function phoneRow_(hash, open) {
    var today = ymd_(new Date()), plus = function (d, n) { return ymd_(addDays_(d, n)); };
    var mine = rows_().filter(function (x) { return String(x[C.key]) === hash && String(x[C.status]) === ST.done; });
    var r = mine.filter(function (x) { return !cellYmd_(x[C.dep]) || cellYmd_(x[C.dep]) >= today; }).pop() || mine.pop();
    if (!r) return null;
    var dep = cellYmd_(r[C.dep]), hk = typeof HK !== 'undefined' && HK.phoneStay;
    if (staffRow_(r) || !dep || dep > today || !hk) return !dep || dep >= today ? r : null;
    if (plus(dep, ASK_DAYS) < today) return null;
    var st = HK.phoneStay({ book: String(r[C.book]).replace(/^'/, ''), name: String(r[C.name]), bookName: String(r[C.bookName]), arrival: cellYmd_(r[C.arr]), departure: dep });
    if (st.until > dep) {
      var ch = {}; ch[C.dep] = st.until; ch[C.photoDel] = addDays_(st.until, PHOTO_DAYS);
      lock_(function () { setCells_(r.rowNo, ch); }); r[C.dep] = st.until;
      return r;
    }
    if (st.out && !st.until) { // the table menu still knows the name, but as somebody from outside (owner 02/01/2027)
      if (open !== 'menu' || plus(dep, NO_OUT_DAYS) < today) return null;
      r.isOut = true; return r;
    }
    return dep === today || (open && plus(dep, NO_OUT_DAYS) >= today) ? r : null;
  }
  function whoami(body) {
    var r = phoneRow_(keyHash_(body.key), true);
    if (!r) throw err_('unknown_device', 'Please check in at the reception');
    return { guest: String(r[C.name]), room: String(r[C.room]), departure: cellYmd_(r[C.dep]), staff: staffRow_(r) };
  }
  /** Extension (34.Extend.gs): the booking this phone was checked in for (same rule as whoami). */
  function stayOf(key) {
    var hash = keyHash_(key), r = phoneRow_(hash, false);
    if (!r || staffRow_(r)) throw err_('unknown_device', 'Please see the reception'); // a staff phone has no stay to extend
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
  /** Out at the desk (owner 14/12): the stay of these people ends today (their phone stops ordering, the photo clock starts). */
  function endStay(pids, day) {
    day = date_(day); var ids = (pids || []).map(String), n = 0;
    if (!day || !ids.length) return 0;
    rows_().forEach(function (r) {
      if (ids.indexOf(String(r[C.pid])) < 0 || String(r[C.status]) !== ST.done || staffRow_(r) || !(cellYmd_(r[C.dep]) > day)) return;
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
  /** Room change of one person (34.Extend.gs, owner 13/12): the people checked in on a booking. */
  function peopleOf(bookId) {
    bookId = String(bookId || '');
    return rows_().filter(function (r) {
      return String(r[C.book]).replace(/^'/, '') === bookId && String(r[C.status]) === ST.done && !staffRow_(r);
    }).map(function (r) { return { pid: String(r[C.pid]), name: String(r[C.name]), wa: String(r[C.wa] || ''), departure: cellYmd_(r[C.dep]), book: String(r[C.book]).replace(/^'/, '') }; });
  }
  /** The whole booking changed room (owner 13/12): the rows of its people say the new room. */
  function setRoom(bookIds, room) {
    var ids = (bookIds || []).map(String), n = 0;
    rows_().forEach(function (r) {
      if (ids.indexOf(String(r[C.book]).replace(/^'/, '')) < 0 || String(r[C.status]) !== ST.done) return;
      var ch = {}; ch[C.room] = text_(room, 60); setCells_(r.rowNo, ch); n++;
    });
    return n;
  }
  /** Same, found by the booking name (an extension made by hand in Beds24): people still here on `fromDay`. */
  function peopleByName(bookName, fromDay) {
    var k = nameKey_(bookName), day = date_(fromDay);
    if (!k) return [];
    return rows_().filter(function (r) {
      return nameKey_(r[C.bookName]) === k && String(r[C.status]) === ST.done && !staffRow_(r) && !isHouse_(r[C.book]) && (!day || cellYmd_(r[C.dep]) >= day);
    }).map(function (r) { return { pid: String(r[C.pid]), name: String(r[C.name]), wa: String(r[C.wa] || ''), departure: cellYmd_(r[C.dep]), book: String(r[C.book]).replace(/^'/, '') }; });
  }
  /** Who is this WhatsApp number (digits)? The newest checked-in guest whose stay is not over, or null (37.Messages.gs, owner 27/12). */
  function byPhone(digits) {
    var d = phone_('+' + digits), today = ymd_(new Date());
    var r = !d ? null : rows_().filter(function (x) {
      return waOf_(x) === d && String(x[C.status]) === ST.done && !staffRow_(x) && (!cellYmd_(x[C.dep]) || cellYmd_(x[C.dep]) >= today);
    }).pop();
    return r ? { name: String(r[C.name] || r[C.bookName] || ''), arrival: cellYmd_(r[C.arr]), departure: cellYmd_(r[C.dep]) } : null;
  }
  /**
   * Room change of one person: the check-in row (passport, photo, phone) goes to the new booking, so the person is
   * not checked in again; the phone keeps working (menu, extend) for the new room. Returns 1 when moved, 0 otherwise.
   */
  function movePerson(pid, fromBookId, toBookId, room, departure) {
    var n = 0;
    rows_().forEach(function (r) {
      if (n || String(r[C.pid]) !== String(pid) || String(r[C.book]).replace(/^'/, '') !== String(fromBookId) || String(r[C.status]) !== ST.done) return;
      var ch = {};
      if (String(toBookId) !== String(fromBookId)) { ch[C.book] = safe_(String(toBookId)); ch[C.bookName] = r[C.name]; }
      if (room) ch[C.room] = text_(room, 60);
      if (date_(departure)) { ch[C.dep] = date_(departure); ch[C.photoDel] = addDays_(date_(departure), PHOTO_DAYS); }
      setCells_(r.rowNo, ch); n++;
    });
    return n;
  }

  // ---------- the menu of the bar POS (owner 18/11) ----------
  // The table QR opens menu.html on sebienbon.github.io (the only site that can read the phone key). It asks a pass
  // here and sends the phone to the POS on the hostel Wi-Fi: <UI_POS_URL>/guest?pass=…&table=…. The POS checks the
  // pass with its own session (ci_menu_verify) and learns the guest. A pass works once, within 2 minutes.
  var PASS_MS = 120000;
  function menuPass(body) {
    var hash = keyHash_(body.key), row = phoneRow_(hash, 'menu'), now = Date.now(), p = props_();
    if (!row) throw err_('unknown_device', 'Please check in at the reception');
    var guest = { guest: String(row[C.name]), room: String(row[C.room]), departure: cellYmd_(row[C.dep]), staff: staffRow_(row) };
    var all = p.getProperties();
    Object.keys(all).forEach(function (k) { if (k.indexOf('CI_P_') === 0) { try { if (JSON.parse(all[k]).exp < now) p.deleteProperty(k); } catch (e) { p.deleteProperty(k); } } });
    var code = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    var table = text_(body.table, 20), today = ymd_(new Date());
    // date passed but no Out yet: the POS refuses a pass two days after its departure, so it is given today's
    var until = guest.departure && guest.departure < today ? today : guest.departure;
    p.setProperty('CI_P_' + code, JSON.stringify({ g: guest.guest, r: guest.room, d: until, t: table, dev: hash.slice(0, 16), exp: now + PASS_MS, s: guest.staff ? 1 : 0, o: row.isOut ? 1 : 0 }));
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
    // a POS not updated yet does not know "out" and would use the room bill: refused, its menu asks for a name instead
    if (x.o && !body.outs) throw err_('checked_out', 'This guest checked out');
    return { guest: x.g, room: x.r, departure: x.d, table: x.t, device: x.dev, staff: !!x.s, out: !!x.o };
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
    var done = {}, byName = [];
    rows_().forEach(function (r) {
      if (String(r[C.status]) !== ST.done || !r[C.book] || staffRow_(r)) return;
      var b = String(r[C.book]).replace(/^'/, ''); (done[b] = done[b] || []).push(String(r[C.name]));
      byName.push({ book: b, key: nameKey_(r[C.bookName]), own: nameKey_(r[C.name]), name: String(r[C.name]), dep: cellYmd_(r[C.dep]) });
    });
    // An extension is a new Beds24 booking that "arrives" the day the stay goes on (owner 13/12, Natasha and Nina):
    // the people are already checked in on the first booking. Made here: EX_Log says which one. Made by hand in
    // Beds24: same booking name, a check-in that ends the day this booking starts (or later).
    var roots = typeof EXTEND !== 'undefined' && EXTEND.rootMap ? EXTEND.rootMap() : {};
    var own = typeof EXTEND !== 'undefined' && EXTEND.moveTargets ? EXTEND.moveTargets() : {}; // one person's own booking (room change)
    return { today: ymd_(today), arrivals: list.map(function (b) {
      var id = String(b.bookId), root = roots[id];
      b.checkedIn = done[id] || (root && done[root]) || [];
      if (!done[id] && root && done[root]) b.extensionOf = root;
      if (!b.checkedIn.length) {
        var k = nameKey_(b.name), same = byName.filter(function (x) { return k && x.key === k && x.book !== id && x.dep >= String(b.arrival); });
        // "extend alone" (owner 13/12): her own booking carries her passport name; her check-in is on the first booking
        if (!same.length) same = byName.filter(function (x) { return k && x.own === k && x.book !== id && x.dep > String(b.arrival); });
        if (same.length) { b.checkedIn = same.map(function (x) { return x.name; }); b.extensionOf = same[0].book; }
      }
      if (own[id] && b.checkedIn.length && !b.extensionOf) b.extensionOf = own[id].from;
      return b;
    }) };
  }
  function open(body, ui) {
    var u = deskUser_(body, ui);
    var name = text_(body.name, 60);
    if (!name) throw err_('bad_payload', 'Type the guest name');
    // A new staff name must not be a guest's: the phone would order on that guest's bill (the bill is the name).
    if (body.kind === 'staff' && !staffNames_(ui).some(function (n) { return nameKey_(n) === nameKey_(name); })
      && ui.guests && ui.guests().some(function (n) { return nameKey_(n) === nameKey_(name); })) {
      throw err_('name_taken', name + ' is a guest name: add something to make it different (e.g. "' + name + ' staff")');
    }
    return lock_(function () {
      var prev = activeSession_();
      if (prev && prev.by !== u.username && !body.replace) throw err_('desk_busy', 'Another check-in is open (' + prev.name + ', by ' + prev.byName + ')');
      if (prev) closeSession_(prev, 'replaced');
      var s = { id: 'CI' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), state: 'open', bookId: text_(body.bookId, 20),
        name: name, room: text_(body.room, 60), arrival: date_(body.arrival), departure: date_(body.departure),
        guests: Math.max(1, Math.min(20, Number(body.guests) || 1)), by: u.username, byName: u.name || u.username,
        opened: Date.now(), seen: Date.now() };
      if (body.kind === 'staff') { // a staff member's phone (owner 12/12): no stay, no room, one phone
        s.house = 'staff'; s.bookId = 'S' + s.id.slice(2).toUpperCase(); s.room = 'Staff'; s.guests = 1;
        s.arrival = ymd_(new Date()); s.departure = '';
      } else if (!s.bookId && KINDS[body.kind]) { // no Beds24 booking: a volunteer or another guest (owner 01/12)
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
      active: props_().getProperty('CI_ACTIVE') === s.id, people: people_(s.id), groupStep: groupStep_() && s.house !== 'staff' };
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
      if (s.house === 'staff' && ch[C.name] !== undefined) throw err_('bad_payload', 'The name of a staff member is chosen when the check-in starts');
      ch[C.status] = readyOf_(s, name, pass, r[C.photo]) ? ST.ready : ST.filling;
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
      var ok = people.filter(function (r) { return readyOf_(s, r[C.name], r[C.pass], r[C.photo]); });
      if (!ok.length) throw err_('nothing_ready', s.house === 'staff' ? 'No phone has joined yet' : 'Nobody has a name, a passport number and a photo yet');
      if (s.house === 'staff') return validateStaff_(s, ok[0], u);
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
  /**
   * A staff member's phone is checked in (owner 12/12): the phones checked in before for that person stop at once
   * (status "replaced", key blanked). No departure and no deletion date: the ID card, if given, stays with the staff
   * records until the desk stops this phone. The name joins the guest list (own bill) like a companion's.
   */
  function validateStaff_(s, r, u) {
    var now = new Date(), name = String(r[C.name]), replaced = 0, ch = {};
    rows_().forEach(function (x) {
      if (x.rowNo === r.rowNo || !staffRow_(x) || String(x[C.status]) !== ST.done || nameKey_(x[C.name]) !== nameKey_(name)) return;
      // the ID card and the WhatsApp given with the old phone move to the new one (nothing to type again)
      if (!r[C.pass] && x[C.pass] && ch[C.pass] === undefined) ch[C.pass] = x[C.pass];
      if (!r[C.photo] && x[C.photo] && ch[C.photo] === undefined) ch[C.photo] = x[C.photo];
      if (!r[C.wa] && x[C.wa] && ch[C.wa] === undefined) ch[C.wa] = x[C.wa];
      var c = {}; c[C.status] = ST.replaced; c[C.key] = ''; c[C.pass] = ''; c[C.wa] = '';
      if (x[C.photo] !== ch[C.photo]) trash_(x[C.photo]); // an older second photo: not kept
      c[C.photo] = '';
      setCells_(x.rowNo, c); replaced++;
    });
    ch[C.status] = ST.done; ch[C.by] = u.author || u.username; ch[C.at] = now; ch[C.kind] = STAFF_KIND; ch[C.dep] = ''; ch[C.photoDel] = '';
    setCells_(r.rowNo, ch);
    addGuest_(name);
    closeSession_(s, ST.done);
    return { checkedIn: [name], staff: true, replaced: replaced };
  }
  function nameKey_(v) { return String(v == null ? '' : v).replace(/^'/, '').replace(/\s+/g, ' ').trim().toLowerCase(); }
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
        if (st === ST.done || st === ST.stopped) { // a stopped staff phone: its ID card goes like a guest's, after its last day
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
      // owner 14/12: the group link of the answer goes through group.html, which notes that it was opened
      return { found: true, already: before === phone, guest: String(r[C.name] || r[C.bookName] || ''), room: String(r[C.room] || ''),
        lang: lang_(r[C.lang]), group: group && !staffRow_(r) ? groupUrl_(pid) : group };
    });
  }

  // ---------- staff phones and their limit at the bar (owner 12/12) ----------
  var LIMIT_SHEET = 'UI_StaffLimit', LIMIT_HEAD = ['When', 'Staff', 'Extra (IDR)', 'Given by', 'Month'];
  var CODE_MIN = 30, CODE_TRIES = 5;
  function num_(v, d) { var n = Number(v); return isFinite(n) && n > 0 ? Math.round(n) : d; }
  function capBase_() { return num_(props_().getProperty('STAFF_CAP'), 200000); }
  function capStep_() { return num_(props_().getProperty('STAFF_STEP'), 100000); }
  function month_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM'); }
  /** The staff phones in use: name key → its row (the newest checked-in one). */
  function staffNow_() {
    var by = {};
    rows_().forEach(function (r) { if (staffRow_(r) && String(r[C.status]) === ST.done) by[nameKey_(r[C.name])] = r; });
    return by;
  }
  /** Extra given by codes this month: name key → IDR. */
  function extras_() {
    var s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(LIMIT_SHEET), out = {}, m = month_();
    if (!s || s.getLastRow() < 2) return out;
    s.getRange(2, 1, s.getLastRow() - 1, LIMIT_HEAD.length).getValues().forEach(function (r) {
      // owner 27/12: Sheets turns the text "2026-12" into a date: read both (the limit did not move after the code)
      var mo = r[4] instanceof Date ? Utilities.formatDate(r[4], tz_(), 'yyyy-MM') : String(r[4]).trim();
      if (mo !== m) return;
      var k = nameKey_(r[1]); out[k] = (out[k] || 0) + (Number(r[2]) || 0);
    });
    return out;
  }
  function capOf_(name, ex) { return capBase_() + ((ex || extras_())[nameKey_(name)] || 0); }
  /** The names that may get a staff phone: Data activities K (the staff bills), the active people of UI_Users, the phones in use. */
  function staffNames_(ui) {
    var seen = {}, out = [];
    function add(n) { n = text_(n, 60); var k = nameKey_(n); if (n && !seen[k]) { seen[k] = true; out.push(n); } }
    var da = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Data activities');
    if (da) da.getRange(2, 11, 29, 1).getValues().forEach(function (r, i) { if (i !== 1 && i !== 2) add(r[0]); }); // K3 Food, K4 Kos kosan
    if (ui && ui.people) ui.people().forEach(function (p) { if (p.active && p.role !== 'admin' && p.role !== 'manager') add(p.name); });
    var now = staffNow_(); Object.keys(now).forEach(function (k) { add(now[k][C.name]); });
    return out.sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : 1; });
  }
  /** For the bar POS (with pos_guests): the limit of each staff phone and the phones in use (first 16 of the key hash). */
  function staffInfo(unpaidMap) {
    var now = staffNow_(), ex = extras_(), people = {};
    var owed = unpaidMap ? unpaidMap(Object.keys(now).map(function (k) { return String(now[k][C.name]); })) : {};
    Object.keys(now).forEach(function (k) {
      var r = now[k], n = String(r[C.name]);
      people[n] = { cap: capOf_(n, ex), dev: [String(r[C.key]).slice(0, 16)], unpaid: owed[nameKey_(n)] || 0 };
    });
    return { base: capBase_(), step: capStep_(), people: people };
  }
  function staffList(body, ui) {
    deskUser_(body, ui);
    var now = staffNow_(), ex = extras_();
    var owed = ui.unpaidMap ? ui.unpaidMap(Object.keys(now).map(function (k) { return String(now[k][C.name]); })) : null;
    var phones = Object.keys(now).map(function (k) {
      var r = now[k], n = String(r[C.name]), at = r[C.at];
      return { name: n, pid: String(r[C.pid]), since: at instanceof Date ? at.toISOString() : String(at || ''), by: String(r[C.by] || ''),
        idCard: !!(r[C.pass] || r[C.photo]), whatsapp: !!waOf_(r), cap: capOf_(n, ex), unpaid: owed ? (owed[nameKey_(n)] || 0) : null };
    }).sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
    return { phones: phones, names: staffNames_(ui), base: capBase_(), step: capStep_() };
  }
  /** The desk stops a staff phone (lost, the person left): it cannot order any more; the bill stays. */
  function staffStop(body, ui) {
    var u = deskUser_(body, ui), name = text_(body.name, 60), today = ymd_(new Date());
    var n = lock_(function () {
      var k = 0;
      rows_().forEach(function (r) {
        if (!staffRow_(r) || String(r[C.status]) !== ST.done || nameKey_(r[C.name]) !== nameKey_(name)) return;
        var c = {}; c[C.status] = ST.stopped; c[C.key] = ''; c[C.dep] = today; c[C.photoDel] = addDays_(today, PHOTO_DAYS);
        c[C.by] = u.author || u.username; c[C.at] = new Date();
        setCells_(r.rowNo, c); k++;
      });
      return k;
    });
    if (!n) throw err_('not_found', 'No phone for this name: refresh');
    return staffList(body, ui);
  }
  function codeKey_(name) { return 'ST_CODE_' + hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, nameKey_(name), Utilities.Charset.UTF_8)).slice(0, 24); }
  function codeHash_(name, code) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'stc:' + nameKey_(name) + ':' + code, Utilities.Charset.UTF_8)); }
  function rp_(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  /** The desk asks a code for one more step: it goes to the owner (WhatsApp + e-mail), never to the screen. */
  function staffCodeAsk(body, ui) {
    var u = deskUser_(body, ui), name = text_(body.name, 60);
    if (!name) throw err_('bad_payload', 'Choose the staff member');
    if (!staffNow_()[nameKey_(name)]) throw err_('not_found', 'This person has no staff phone');
    var digits = '';
    while (digits.length < 6) digits += String(Utilities.getUuid()).replace(/[^0-9]/g, '');
    var code = digits.slice(0, 6), unpaid = ui.unpaid ? ui.unpaid(name) : null, cap = capOf_(name), step = capStep_();
    props_().setProperty(codeKey_(name), JSON.stringify({ h: codeHash_(name, code), exp: Date.now() + CODE_MIN * 60000, tries: 0 }));
    var text = 'Rabbit Tree bar: ' + name + ' asks ' + rp_(step) + ' IDR more on the staff bill (limit ' + rp_(cap) + (unpaid != null ? ', unpaid ' + rp_(unpaid) : '') +
      '). Asked by ' + (u.name || u.username) + '. Code: ' + code + ' (valid ' + CODE_MIN + ' min). Give it to the reception only if you agree.';
    // The code goes by e-mail only: a WhatsApp leaves from the reception's own number and shows on the desk's phone
    // (coexistence), so WhatsApp only tells the owner to look at his e-mail.
    var sent = [];
    try { MailApp.sendEmail({ to: ownerMail_(), subject: 'Rabbit Tree: staff limit code for ' + name, body: text }); sent.push('e-mail'); } catch (e) { console.error(e); }
    if (!sent.length) throw err_('not_sent', 'The code could not be sent to Seb: try again later');
    var alert = 'Rabbit Tree bar: ' + name + ' asks ' + rp_(step) + ' IDR more on the staff bill (limit ' + rp_(cap) + '). The code is in your e-mail.';
    if (sendWa_(alert, name)) sent.push('WhatsApp');
    return { sent: sent, step: step, minutes: CODE_MIN };
  }
  function staffCode(body, ui) {
    var u = deskUser_(body, ui), name = text_(body.name, 60), code = String(body.code || '').replace(/[^0-9]/g, '');
    return lock_(function () {
      var k = codeKey_(name), raw = props_().getProperty(k), x = raw ? JSON.parse(raw) : null;
      if (!x || x.exp < Date.now()) { if (x) props_().deleteProperty(k); throw err_('no_code', 'No valid code: ask a new one'); }
      if (!sameSecret_(codeHash_(name, code), x.h)) {
        x.tries++;
        if (x.tries >= CODE_TRIES) props_().deleteProperty(k); else props_().setProperty(k, JSON.stringify(x));
        Utilities.sleep(500);
        throw err_('bad_code', x.tries >= CODE_TRIES ? 'Wrong code, too many tries: ask a new one' : 'Wrong code');
      }
      props_().deleteProperty(k); // once
      var ss = SpreadsheetApp.getActiveSpreadsheet(), s = ss.getSheetByName(LIMIT_SHEET);
      if (!s) { s = ss.insertSheet(LIMIT_SHEET); s.getRange(1, 1, 1, LIMIT_HEAD.length).setValues([LIMIT_HEAD]); s.setFrozenRows(1); }
      s.appendRow([new Date(), safe_(name), capStep_(), u.author || u.username, "'" + month_()]); // kept as text, not a date
      return { name: name, cap: capOf_(name) };
    });
  }
  /** The bar POS asks, when a staff phone's order would go over the limit it knows: the limit and the unpaid now. */
  function staffCap(body, ui) {
    var u = ui.user(body.token);
    if (u.role !== 'manager' && u.role !== 'admin') throw err_('forbidden', 'Only the POS account asks');
    var name = text_(body.name, 60), r = staffNow_()[nameKey_(name)];
    return { name: name, staff: !!r, cap: capOf_(name), unpaid: ui.unpaid ? ui.unpaid(name) : null, dev: r ? [String(r[C.key]).slice(0, 16)] : [] };
  }
  function ownerMail_() { return String(props_().getProperty('ST_OWNER_MAIL') || 'sebien.legoff@gmail.com'); }
  /** WhatsApp to the owner (YCloud, from the reception's number): free text (works when he wrote in the last 24 h), else the template. */
  // 12/12: 'rt_staff_limit_code' was refused by Meta (INCORRECT_CATEGORY: the word "code" reads as a login message).
  var ST_TEMPLATE = 'rt_staff_bill_limit';
  function sendWa_(text, name) {
    var p = props_(), to = String(p.getProperty('ST_OWNER_WA') || '').replace(/[^0-9]/g, ''), key = p.getProperty('WA_YCLOUD_KEY'), from = waDesk_();
    if (!to || !key || !from || typeof UrlFetchApp === 'undefined') return false;
    function post(msg) {
      try {
        var res = UrlFetchApp.fetch('https://api.ycloud.com/v2/whatsapp/messages/sendDirectly', { method: 'post', contentType: 'application/json',
          headers: { 'X-API-Key': key }, muteHttpExceptions: true, payload: JSON.stringify(msg) });
        var j = {}; try { j = JSON.parse(res.getContentText() || '{}'); } catch (e) { j = {}; }
        return res.getResponseCode() >= 200 && res.getResponseCode() < 300 && j.status !== 'failed';
      } catch (e) { console.error(e); return false; }
    }
    if (post({ from: '+' + from, to: '+' + to, type: 'text', text: { body: text } })) return true;
    return post({ from: '+' + from, to: '+' + to, type: 'template', template: { name: ST_TEMPLATE, language: { code: 'en', policy: 'deterministic' },
      components: [{ type: 'body', parameters: [{ type: 'text', text: text_(name, 40) }] }] } });
  }
  /** Editor, once: asks Meta to approve the WhatsApp template of the staff limit alert (needed when the owner has not written for 24 h). */
  function staffTemplate() {
    var p = props_(), key = p.getProperty('WA_YCLOUD_KEY'), from = waDesk_();
    if (!key || !from) return 'WA_YCLOUD_KEY and CI_WA_NUMBER are needed';
    function yc(method, path, body) {
      var o = { method: method, contentType: 'application/json', headers: { 'X-API-Key': key }, muteHttpExceptions: true };
      if (body) o.payload = JSON.stringify(body);
      var res = UrlFetchApp.fetch('https://api.ycloud.com/v2' + path, o); try { return JSON.parse(res.getContentText() || '{}'); } catch (e) { return {}; }
    }
    var mine = (yc('get', '/whatsapp/phoneNumbers?limit=100').items || []).filter(function (n) { return String(n.phoneNumber || '').replace(/[^0-9]/g, '') === from; })[0];
    if (!mine) return 'The number of CI_WA_NUMBER is not in YCloud';
    var have = (yc('get', '/whatsapp/templates?filter.wabaId=' + encodeURIComponent(mine.wabaId) + '&filter.name=' + ST_TEMPLATE + '&limit=10').items || [])[0];
    if (have) return ST_TEMPLATE + ': ' + have.status + (have.reason ? ' (' + have.reason + ')' : '');
    var r = yc('post', '/whatsapp/templates', { wabaId: mine.wabaId, name: ST_TEMPLATE, language: 'en', category: 'UTILITY', components: [
      { type: 'BODY', text: 'Rabbit Tree staff bill update: the bill of {{1}} has reached its monthly limit. The reception is waiting for your approval, the details are in your e-mail.',
        example: { body_text: [['Ayu']] } }] });
    return ST_TEMPLATE + ': ' + (r.status || JSON.stringify(r.error || r).slice(0, 300));
  }

  var GUEST = { ci_hello: hello, ci_set: set, ci_photo: photo, ci_whoami: whoami, ci_menu_pass: menuPass, ci_wa_link: waLink, ci_group: groupOpen };
  var DESK = { ci_arrivals: arrivals, ci_open: open, ci_status: status, ci_photo_get: photoGet, ci_remove: remove,
    ci_validate: validate, ci_cancel: cancel, ci_edit: edit, ci_menu_verify: menuVerify, ci_house_until: houseUntil,
    ci_staff_list: staffList, ci_staff_stop: staffStop, ci_staff_code_ask: staffCodeAsk, ci_staff_code: staffCode, ci_staff_cap: staffCap };
  /** ui = {user(token) → the logged-in reception user} given by UIAPI. */
  function handle(body, ui) {
    var a = String(body.action);
    if (GUEST[a]) return GUEST[a](body);
    if (DESK[a]) return DESK[a](body, ui);
    throw err_('unknown_action', 'Unknown action');
  }
  return { handle: handle, cleanup: cleanup, setup: setup, phone: phone_, stayOf: stayOf, moveDeparture: moveDeparture,
    peopleOf: peopleOf, endStay: endStay, peopleByName: peopleByName, byPhone: byPhone, setRoom: setRoom, movePerson: movePerson, house: house, setDeparture: setDeparture, isHouse: isHouse_, staffInfo: staffInfo, staffTemplate: staffTemplate,
    actions: Object.keys(GUEST).concat(Object.keys(DESK)) };
})();

/** Run once from the editor: tab CI_Guests, the Drive folder for passport photos, the daily cleanup. */
function CI_setup() { var r = CHECKIN.setup(); Logger.log(r); return r; }
/** Daily trigger: deletes passport photos 60 days after departure, numbers after 12 months. */
function CI_cleanup() { var r = CHECKIN.cleanup(); Logger.log(JSON.stringify(r)); return r; }
/** Run once from the editor (owner 12/12): asks Meta to approve the WhatsApp message of the staff limit code; run again to see its status. */
function ST_waTemplate() { var r = CHECKIN.staffTemplate(); Logger.log(r); return r; }
