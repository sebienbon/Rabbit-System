/**
 * 34.Extend.gs — Extend a stay (owner 01/12/2026), from the desk (Check-in tab) or from the guest's phone
 * (room QR → staff app page → "Stay longer" → extend.html on sebienbon.github.io).
 *
 * An extension is a NEW Beds24 booking (rule of the hostel: a prolongation is a separate booking), starting the
 * night the current stay ends, same guest, at the booking-page price = the "Direct" daily price (−10 % of the OTA
 * price, yield included). The sync (31.Beds24_sync.gs) already links it to the guest and makes it Unpaid on its day.
 *
 * Where the guest sleeps (owner 01/12):
 *   - the same bed / room when it is free for all the nights;
 *   - in a dorm, another bed of the same room is fine (Beds24 picks the free bed);
 *   - another room: the choices are shown with their price; nothing simple → "please see the reception".
 * Only a phone checked in at the desk (its key, 32.Checkin.gs) may extend: the same proof as for the POS menu.
 *
 * Guest (device key):  ex_hello {key}  ·  ex_options {key, nights}  ·  ex_book {key, nights, choice, rid}
 * Desk (session token): ex_options {token, bookId, nights}  ·  ex_book {token, bookId, nights, choice, rid}  ·  ex_recent {token}
 *   Room change of one person (owner 13/12): ex_move_options {token, bookId, pid?, until?}  ·  ex_move {token, bookId, pid, until, choice, rid}
 *   (also on the day the stay ends: the person stays on alone in another room, until the day chosen)
 *
 * Script Properties: EX_LIVE = yes to really create bookings (otherwise ex_book answers what it WOULD create).
 * Before EX_goLive: run EX_probe('<a booking id staying now>') from the editor and read the log (prices, rooms).
 */
var EXTEND = (function () {
  var MAX_NIGHTS = 7;                 // owner 01/12: 1 to 7 nights, more at the desk in Beds24
  var GUEST_PER_DAY = 3;              // bookings one phone may create in a day
  var LOG = 'EX_Log';
  var HEAD = ['At', 'Source', 'By', 'Booking extended', 'New booking', 'Guest', 'Room', 'Bed / room', 'First night', 'Departure',
    'Nights', 'Total (direct price)', 'Mode'];
  var TZ = 'Asia/Singapore';
  // Beds24 room types (roomId) — see dev/notes/systeme-reception-beds24.md §2.3 and §6.1
  var DORMS = ['353054', '460594', '460592', '460593', '353328', '460595', '353329']; // sold by the bed: another bed = same room (Flying Boat 353329 added 12/12)
  var FEMALE = ['353054', '353328'];                                         // Familly Rabbit Cave, Gd Ma Female Dorm
  var MOVE_SOURCE = 'room change';    // EX_Log rows of a room change: never part of the extension chain of the booking left

  function err_(code, message) { var e = new Error(message || code); e.apiCode = code; return e; }
  function props_() { return PropertiesService.getScriptProperties(); }
  function live_() { return props_().getProperty('EX_LIVE') === 'yes'; }
  function ymd_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
  function parse_(s) { return Utilities.parseDate(s, TZ, 'yyyy-MM-dd'); }
  function plus_(s, n) { return ymd_(new Date(parse_(s).getTime() + n * 86400000 + 3600000)); } // +1 h: no DST surprise
  function lock_(fn) {
    var l = LockService.getScriptLock();
    if (!l.tryLock(15000)) throw err_('busy', 'The server is busy, try again');
    try { return fn(); } finally { l.releaseLock(); }
  }
  function beds24_() { if (typeof B24 === 'undefined' || !B24.offer) throw err_('no_beds24', 'Beds24 is not connected'); return B24; }
  function nights_(v) {
    var n = Number(v);
    if (!(n >= 1 && n <= MAX_NIGHTS && Math.floor(n) === n)) throw err_('bad_nights', 'Choose 1 to ' + MAX_NIGHTS + ' nights');
    return n;
  }
  function sheet_() {
    var ss = SpreadsheetApp.getActiveSpreadsheet(), s = ss.getSheetByName(LOG);
    if (!s) { s = ss.insertSheet(LOG); s.getRange(1, 1, 1, HEAD.length).setValues([HEAD]); s.setFrozenRows(1); }
    return s;
  }
  function logRows_() {
    var s = sheet_(), n = s.getLastRow();
    return n < 2 ? [] : s.getRange(2, 1, n - 1, HEAD.length).getValues();
  }
  var units_ = null; // [{roomId, room, unitId, unit}] — kept 6 h: Beds24 allows 60 calls per 5 minutes for the account
  function unitList_() {
    if (units_) return units_;
    var cache = CacheService.getScriptCache(), raw = cache.get('EX_UNITS');
    if (raw) { try { units_ = JSON.parse(raw); return units_; } catch (e) { /* read again */ } }
    try { units_ = beds24_().units() || []; } catch (e) { units_ = []; }
    if (units_.length) cache.put('EX_UNITS', JSON.stringify(units_), 21600);
    return units_;
  }
  function roomName_(roomId) {
    var u = unitList_().filter(function (x) { return x.roomId === String(roomId); })[0];
    return u ? u.room : ('Room ' + roomId);
  }
  function unitName_(roomId, unitId) {
    var u = unitList_().filter(function (x) { return x.roomId === String(roomId) && x.unitId === String(unitId); })[0];
    return u ? u.unit : String(unitId || '');
  }

  /**
   * The stay to extend: the LAST booking of the chain (an extension made here is extended again from its end).
   * Returns the raw Beds24 booking of that last part + the first booking id (the one the phone was checked in for).
   */
  /** The first booking of a chain of extensions made here (the one the people were checked in for). */
  function root_(bookId) {
    var id = String(bookId), rows = logRows_(), guard = 0, moved = true;
    while (moved && guard++ < 50) {
      moved = false;
      rows.forEach(function (r) { if (!moved && String(r[4]) === id && String(r[12]) === 'live' && String(r[1]) !== MOVE_SOURCE) { id = String(r[3]); moved = true; } });
    }
    return id;
  }
  /** People who left this booking for another room (room change, owner 13/12): not counted in its extensions. */
  function movedOut_(root) {
    return logRows_().filter(function (r) { return String(r[1]) === MOVE_SOURCE && String(r[3]) === String(root) && String(r[12]) === 'live'; }).length;
  }
  function current_(bookId) {
    var root = String(bookId), last = root;
    logRows_().forEach(function (r) { if (String(r[3]) === last && r[4] && String(r[12]) === 'live' && String(r[1]) !== MOVE_SOURCE) last = String(r[4]); });
    var b = beds24_().booking(last);
    if (!b) throw err_('no_booking', 'This booking is not in Beds24 any more. Please see the reception');
    if (String(b.status) === '0' || String(b.status) === '4') throw err_('no_booking', 'This booking is cancelled. Please see the reception');
    return { root: root_(root), b: b }; // root: the booking the people were checked in for
  }

  /** Everything the guest / the desk can choose for `nights` nights after the current stay. */
  function options_(bookId, nights) {
    var cur = current_(bookId), b = cur.b, api = beds24_();
    var roomId = String(b.roomId), unitId = String(b.unitId || ''), first = plus_(String(b.lastNight), 1), last = plus_(first, nights - 1);
    var today = ymd_(new Date());
    if (first < today) throw err_('stay_over', 'This stay is over. Please see the reception');
    var adults = Number(b.numAdult) || 1, children = Number(b.numChild) || 0;
    adults = Math.max(1, adults - movedOut_(cur.root)); // someone changed room: the extension is for the others only
    var base = { bookId: String(b.bookId), root: cur.root, adults: adults, guest: (String(b.guestFirstName || '') + ' ' + String(b.guestName || '')).trim(),
      room: roomName_(roomId), roomId: roomId, unitId: unitId, unit: unitName_(roomId, unitId), firstNight: first, departure: plus_(last, 1), nights: nights, _b: b };
    // several people on one dorm booking: two bookings or a price per person are needed (§6.1) → the desk
    if (DORMS.indexOf(roomId) >= 0 && adults + children > 1) return withChoices_(base, [], 'group');
    var mine = api.roomNights(roomId, first, last);
    // already booked again (in Beds24 by hand, same e-mail or same name) → do not sell the nights twice
    var email = String(b.guestEmail || '').toLowerCase();
    var again = mine.filter(function (x) { return x.bookId !== String(b.bookId) && x.firstNight === first && ((email && x.email === email) || x.name === base.guest); })[0];
    if (again) return withChoices_(base, [], 'already');
    var offer = api.offer(b.propId || '', first, last, adults, children).rooms;
    var own = offer[roomId], choices = [];
    var bedFree = unitId && !mine.some(function (x) { return x.unitId === unitId && x.bookId !== String(b.bookId); });
    if (own && own.avail > 0 && own.price > 0) {
      if (bedFree) choices.push({ id: 'same', kind: 'same', roomId: roomId, unitId: unitId, room: base.room, unit: base.unit, total: own.price });
      else if (DORMS.indexOf(roomId) >= 0) choices.push({ id: 'samebed', kind: 'same_room_other_bed', roomId: roomId, unitId: '', room: base.room, unit: '', total: own.price });
    }
    // the other rooms are always offered (owner 13/12: a couple staying on may want another room); the same room first
    var same = choices.length, others = [];
    {
      Object.keys(offer).forEach(function (rid) {
        var o = offer[rid];
        if (!(o.avail > 0 && o.price > 0)) return;
        if (same && rid === roomId) return;                                  // already offered as the same room
        if (FEMALE.indexOf(rid) >= 0 && FEMALE.indexOf(roomId) < 0) return; // a female dorm is offered only to a guest already in one
        if (DORMS.indexOf(rid) >= 0 && adults + children > 1) return;
        others.push({ id: 'room' + rid, kind: 'other_room', roomId: rid, unitId: '', room: roomName_(rid), unit: '', total: o.price });
      });
      others.sort(function (a, c) { return a.total - c.total; });
      choices = choices.concat(others);
    }
    return withChoices_(base, choices, choices.length ? '' : 'full');
  }
  function withChoices_(base, choices, why) {
    choices.forEach(function (c) { c.perNight = Math.round(c.total / base.nights); });
    base.choices = choices; base.why = why; // why: '' | full | group | already
    return base;
  }
  function public_(o) { var x = {}; Object.keys(o).forEach(function (k) { if (k.charAt(0) !== '_') x[k] = o[k]; }); return x;
  }

  /** Creates the extension (or, before EX_goLive, says what it would create). Inside the lock, checked again. */
  function book_(bookId, nights, choiceId, source, by, rid, guestLimitKey) {
    rid = String(rid || '').slice(0, 40);
    var cache = CacheService.getScriptCache();
    if (rid) { var done = cache.get('EX_R_' + rid); if (done) return JSON.parse(done); } // the same tap sent twice
    return lock_(function () {
      if (rid) { var again = cache.get('EX_R_' + rid); if (again) return JSON.parse(again); }
      if (guestLimitKey && Number(cache.get(guestLimitKey) || 0) >= GUEST_PER_DAY) throw err_('too_many', 'Please see the reception');
      var o = options_(bookId, nights);
      var c = o.choices.filter(function (x) { return x.id === String(choiceId); })[0];
      if (!c) throw err_('gone', o.choices.length ? 'This choice is not available any more. Please choose again' : 'No free bed for these nights. Please see the reception');
      var b = o._b;
      var fields = { roomId: c.roomId, firstNight: o.firstNight, lastNight: plus_(o.departure, -1), status: '1',
        numAdult: String(o.adults || Number(b.numAdult) || 1), numChild: String(Number(b.numChild) || 0),
        guestFirstName: String(b.guestFirstName || ''), guestName: String(b.guestName || ''), guestEmail: String(b.guestEmail || ''),
        guestPhone: String(b.guestPhone || ''), guestMobile: String(b.guestMobile || ''), guestCountry: String(b.guestCountry || ''),
        price: String(c.total), checkAvailability: true, notifyGuest: false, notifyHost: false,
        refererEditable: 'Extension', flagText: 'Extension',
        notes: 'Extension of booking ' + o.bookId + ' (' + source + (by ? ', ' + by : '') + '), direct price' };
      if (c.unitId) fields.unitId = c.unitId;
      var out = { bookId: '', extended: o.bookId, guest: o.guest, room: c.room, unit: c.unit || (c.kind === 'same_room_other_bed' ? 'another bed' : ''),
        kind: c.kind, firstNight: o.firstNight, departure: o.departure, nights: o.nights, total: c.total, live: live_() };
      if (out.live) {
        out.bookId = beds24_().create(fields);
        // the sync reads the room charge lines: Beds24 may not write one for a booking made by the API
        try {
          if (!(beds24_().charges(out.bookId) > 0)) {
            var day = Utilities.formatDate(parse_(o.firstNight), TZ, 'EEEE, d MMMM yyyy');
            beds24_().addCharge(out.bookId, c.room + ' ' + day + ' · extension ' + o.nights + ' night' + (o.nights > 1 ? 's' : ''), c.total);
          }
        } catch (e) { console.error(e); out.chargeWarning = true; }
        if (typeof CHECKIN !== 'undefined' && CHECKIN.moveDeparture) CHECKIN.moveDeparture(o.root, o.departure);
      } else {
        out.wouldCreate = fields;
      }
      sheet_().appendRow([new Date(), source, by || '', o.bookId, out.bookId, o.guest, c.room, out.unit, o.firstNight, o.departure,
        o.nights, c.total, out.live ? 'live' : 'test']);
      if (guestLimitKey) cache.put(guestLimitKey, String(Number(cache.get(guestLimitKey) || 0) + 1), 86400);
      if (rid) cache.put('EX_R_' + rid, JSON.stringify(out), 21600);
      return out;
    });
  }

  // ---------- room change of ONE person of a booking (owner 13/12) ----------
  // Two people in a double, one wants another room: the person already checked in is chosen in the list (the name is
  // the one of the passport, never typed again), a NEW Beds24 booking is made for that person from tonight to the
  // departure of the stay, at the direct price, 1 adult, own bill (Unpaid at the reception like an extension). The
  // check-in row (passport, photo, phone) moves to the new booking: no new check-in. The first booking is not changed.
  function people_(root) {
    if (typeof CHECKIN === 'undefined' || !CHECKIN.peopleOf) throw err_('no_checkin', 'The check-in is not installed');
    return CHECKIN.peopleOf(root);
  }
  function nameParts_(full) {
    var w = String(full || '').replace(/\s+/g, ' ').trim().split(' ');
    return w.length > 1 ? { first: w.slice(0, -1).join(' '), last: w[w.length - 1] } : { first: '', last: w[0] || '' };
  }
  var MOVE_MAX = 30;                   // nights a room change can book from the desk (more: in Beds24)
  /**
   * until: the day the person leaves (yyyy-MM-dd). Default: the departure of the stay, or tomorrow when the stay
   * ends today (owner 13/12: one person of a booking leaving today stays on in another room, e.g. Monk).
   */
  // from: 'tonight' (change room now, default) or 'end' (owner 13/12: "extend alone" — the person stays with the
  // booking until it ends, then her own booking starts on her own bill, no new check-in).
  // first (owner 14/12): the first night in the new room, yyyy-MM-dd. Default tonight (a room change is for the same
  // day); any day up to the end of the stay can be chosen (the end of the stay = an extension for that person alone).
  function moveOptions_(bookId, pid, until, from, first) {
    var cur = current_(root_(bookId)), b = cur.b, api = beds24_();
    var people = people_(cur.root);
    // an extension made by hand in Beds24 (not in EX_Log): the people checked in under the same booking name
    if (!people.length && CHECKIN.peopleByName) people = CHECKIN.peopleByName(String(b.guestFirstName || '') + ' ' + String(b.guestName || ''), String(b.firstNight));
    var base = { bookId: cur.root, lastPart: String(b.bookId), room: roomName_(b.roomId), roomId: String(b.roomId), unit: unitName_(b.roomId, b.unitId),
      people: people.map(function (p) { return { pid: p.pid, name: p.name }; }), pid: '', name: '', choices: [], why: '' };
    var today = ymd_(new Date()), stayDep = plus_(String(b.lastNight), 1);
    base.firstNight = today; base.stayDeparture = stayDep; base.endsToday = stayDep === today; base.maxNights = MOVE_MAX;
    base.departure = stayDep > today ? stayDep : plus_(today, 1); base.nights = 0;
    if (stayDep < today) { base.why = 'over'; return base; }            // already left
    base.canAll = !base.endsToday;                                       // "Everyone": the whole booking moves (mid-stay only)
    if (String(pid) === ALL) { base.guestName = (String(b.guestFirstName || '') + ' ' + String(b.guestName || '')).trim(); return moveAllOptions_(base, cur); }
    var f = String(first || '').slice(0, 10) || (String(from) === 'end' ? stayDep : today);
    if (base.endsToday) f = today;
    if (!/^\d{4}-\d\d-\d\d$/.test(f) || f < today) throw err_('bad_first', 'The first night cannot be before today');
    if (f > stayDep) throw err_('bad_first', 'The first night cannot be after the end of the stay (' + stayDep + '): extend first');
    var later = f > today;                                               // not tonight: she stays with the booking until then
    base.from = later ? 'end' : 'tonight'; base.canLater = !base.endsToday; base.first = f;
    base.firstNight = f; base.departure = stayDep > f ? stayDep : plus_(f, 1);
    if (people.length < 2 && !base.endsToday && f < stayDep) { base.why = 'alone'; return base; } // one person mid-stay: only "Everyone"
    if (!people.length) { base.why = 'nobody'; return base; }           // nobody checked in on it: in Beds24
    var u = String(until || '').slice(0, 10), start = base.firstNight;
    if (u) {
      if (!/^\d{4}-\d\d-\d\d$/.test(u) || u <= start) throw err_('bad_until', 'The last day must be after ' + start);
      if (u > plus_(start, MOVE_MAX)) throw err_('bad_until', 'At most ' + MOVE_MAX + ' nights here: longer in Beds24');
      base.departure = u;
    }
    if (!pid) return base;
    var p = people.filter(function (x) { return x.pid === String(pid); })[0];
    if (!p) throw err_('not_found', 'This person is not checked in on this booking any more: refresh');
    base.pid = p.pid; base.name = p.name; base._p = p; base._b = b;
    var last = plus_(base.departure, -1);
    base.nights = Math.round((parse_(base.departure).getTime() - parse_(base.firstNight).getTime()) / 86400000);
    var offer = api.offer(b.propId || '', base.firstNight, last, 1, 0).rooms;
    Object.keys(offer).forEach(function (rid) {
      var o = offer[rid];
      if (!(o.avail > 0 && o.price > 0)) return;
      base.choices.push({ id: 'room' + rid, kind: rid === String(b.roomId) ? 'same_type' : 'other_room', roomId: rid, unitId: '', room: roomName_(rid), unit: '', total: o.price,
        female: FEMALE.indexOf(rid) >= 0, dorm: DORMS.indexOf(rid) >= 0 });
    });
    base.choices.sort(function (a, c) { return f === stayDep && (a.kind === 'same_type') !== (c.kind === 'same_type') ? (a.kind === 'same_type' ? -1 : 1) : a.total - c.total; });
    base.choices.forEach(function (c) { c.perNight = Math.round(c.total / base.nights); });
    if (!base.choices.length) base.why = 'full';
    return base;
  }
  function moveBook_(bookId, pid, until, choiceId, by, rid, price, from, first) {
    rid = String(rid || '').slice(0, 40);
    var cache = CacheService.getScriptCache();
    if (rid) { var done = cache.get('EX_M_' + rid); if (done) return JSON.parse(done); } // the same tap sent twice
    return lock_(function () {
      if (rid) { var again = cache.get('EX_M_' + rid); if (again) return JSON.parse(again); }
      var o = moveOptions_(bookId, pid, until, from, first);
      if (String(pid) === ALL) {
        if (o.why === 'use_extend') throw err_('use_extend', 'The stay ends today: use Extend, it offers the other rooms');
        if (o.why === 'over') throw err_('stay_over', 'This stay is over');
        var done = moveAllBook_(o, choiceId, price, by, rid);
        if (rid) cache.put('EX_M_' + rid, JSON.stringify(done), 21600);
        return done;
      }
      if (o.why === 'over') throw err_('stay_over', 'This stay is over');
      if (o.why === 'nobody') throw err_('alone', 'Nobody is checked in on this booking: do it in Beds24');
      if (o.why === 'alone') throw err_('alone', 'Only one person is checked in on this booking: change the room of the booking in Beds24');
      var c = o.choices.filter(function (x) { return x.id === String(choiceId); })[0];
      if (!c) throw err_('gone', o.choices.length ? 'This room is not free any more. Please choose again' : 'No free bed for these nights: see Beds24');
      var b = o._b, p = o._p, n = nameParts_(p.name);
      var fields = { roomId: c.roomId, firstNight: o.firstNight, lastNight: plus_(o.departure, -1), status: '1', numAdult: '1', numChild: '0',
        guestFirstName: n.first, guestName: n.last, guestMobile: p.wa, guestCountry: String(b.guestCountry || ''),
        price: String(c.total), checkAvailability: true, notifyGuest: false, notifyHost: false,
        refererEditable: o.from === 'end' ? 'Extension alone' : 'Room change', flagText: o.from === 'end' ? 'Extension alone' : 'Room change',
        notes: (o.from === 'end' ? (o.firstNight === o.stayDeparture ? 'Extension alone: ' + p.name + ' stays on after booking ' + o.lastPart + ' ends (' + o.stayDeparture + ')' : 'Room change on ' + o.firstNight + ': ' + p.name + ' leaves booking ' + o.lastPart)
          : 'Room change: ' + p.name + (o.endsToday ? ' stays on after booking ' : ' leaves booking ') + o.lastPart)
          + ' (' + o.room + (o.unit ? ' ' + o.unit : '') + '). Already checked in at the reception: no new check-in (reception' + (by ? ', ' + by : '') + '), direct price' };
      var out = { bookId: '', from: o.bookId, guest: p.name, room: c.room, unit: '', kind: o.from === 'end' ? 'extension_alone' : 'room_change', firstNight: o.firstNight, departure: o.departure,
        nights: o.nights, total: c.total, live: live_() };
      if (out.live) {
        out.bookId = beds24_().create(fields);
        try {
          if (!(beds24_().charges(out.bookId) > 0)) {
            var day = Utilities.formatDate(parse_(o.firstNight), TZ, 'EEEE, d MMMM yyyy');
            beds24_().addCharge(out.bookId, c.room + ' ' + day + ' · room change ' + o.nights + ' night' + (o.nights > 1 ? 's' : ''), c.total);
          }
        } catch (e) { console.error(e); out.chargeWarning = true; }
        // extend alone: she stays on the booking until it ends (her check-in keeps showing with it), only her last day
        // moves; her own booking is recognised as checked in by her name when it starts. Change room: the check-in moves now.
        out.moved = o.from === 'end' ? CHECKIN.movePerson(p.pid, p.book || o.bookId, p.book || o.bookId, '', o.departure)
          : CHECKIN.movePerson(p.pid, p.book || o.bookId, out.bookId, c.room, o.departure);
        out.othersAdults = Number(b.numAdult) || 0; // the booking left keeps its adults in Beds24: the desk is told
        if (typeof HK !== 'undefined' && HK.changed) { try { HK.changed(); } catch (e) { /* the list refreshes anyway */ } }
      } else {
        out.wouldCreate = fields;
      }
      sheet_().appendRow([new Date(), MOVE_SOURCE, by || '', o.bookId, out.bookId, p.name, c.room, '', o.firstNight, o.departure,
        o.nights, c.total, out.live ? 'live' : 'test']);
      if (rid) cache.put('EX_M_' + rid, JSON.stringify(out), 21600);
      return out;
    });
  }
  // ---------- the whole booking changes room (owner 13/12) ----------
  // "Everyone" in Change room, mid-stay. The booking that is running now is SHORTENED (its last night = yesterday:
  // moving it over its past nights could clash with another booking in Beds24) and a NEW booking takes the group from
  // tonight to its end, in the new room, same name. Its extensions made here (all in the future) are moved as they are.
  // A booking that arrived today has no past night: it is moved as it is.
  // Price kept (default): the new booking is at 0, what is due stays on the first booking (paid or not, nobody pays
  // twice). New price: the difference goes on the new booking (or, cheaper, as a negative line on the first one).
  // The check-ins stay on the first booking (like an extension): nobody checks in again.
  // On the day the stay ends there is nothing to move: Extend offers the other rooms.
  var ALL = 'all', MOVE_ALL_SOURCE = 'booking moved';
  function chain_(root) { // the first booking and every booking that follows it here (extensions, new booking of a move)
    var ids = [String(root)], rows = logRows_().filter(function (r) { return r[4] && String(r[12]) === 'live' && String(r[1]) !== MOVE_SOURCE; }), grew = true, guard = 0;
    while (grew && guard++ < 50) {
      grew = false;
      rows.forEach(function (r) { if (ids.indexOf(String(r[3])) >= 0 && ids.indexOf(String(r[4])) < 0) { ids.push(String(r[4])); grew = true; } });
    }
    return ids;
  }
  function nightsOf_(f, l) { return Math.round((parse_(l).getTime() - parse_(f).getTime()) / 86400000) + 1; }
  function chargesOf_(b) { return (b.invoice || []).filter(function (i) { return Number(i.type) < 200; }).reduce(function (s, i) { return s + (Number(i.qty) || 0) * (Number(i.price) || 0); }, 0); }
  /** A free unit of roomId for these nights, not taken by another booking (ours excepted). '' = none. */
  function freeUnit_(roomId, first, last, ours) {
    var taken = {};
    beds24_().roomNights(roomId, first, last).forEach(function (x) { if (ours.indexOf(x.bookId) < 0) taken[x.unitId] = true; });
    var u = unitList_().filter(function (x) { return x.roomId === String(roomId) && !taken[x.unitId]; })[0];
    return u ? u.unitId : '';
  }
  function moveAllOptions_(base, cur) {
    var api = beds24_(), today = base.firstNight;
    base.pid = ALL; base.name = 'Everyone';
    if (base.endsToday) { base.why = 'use_extend'; return base; }
    var parts = chain_(cur.root).map(function (id) { return id === String(cur.b.bookId) ? cur.b : api.booking(id); })
      .filter(function (x) { return x && String(x.status) !== '0' && String(x.status) !== '4' && String(x.lastNight) >= today; });
    if (!parts.length) { base.why = 'over'; return base; }
    var b = parts[parts.length - 1], last = String(b.lastNight);
    var adults = Math.max(1, (Number(parts[0].numAdult) || 1) - movedOut_(cur.root)), children = Number(parts[0].numChild) || 0;
    // price now asked for the nights left: each part's charges × nights left / nights of the part
    var oldLeft = Math.round(parts.reduce(function (s, x) {
      var f = String(x.firstNight) > today ? String(x.firstNight) : today;
      return s + chargesOf_(x) * nightsOf_(f, String(x.lastNight)) / nightsOf_(String(x.firstNight), String(x.lastNight));
    }, 0));
    base.departure = plus_(last, 1); base.nights = nightsOf_(today, last); base.adults = adults; base.oldLeft = oldLeft;
    base._parts = parts; base._b = b;
    var ownRoom = String(parts[0].roomId), offer = api.offer(b.propId || '', today, last, adults, children).rooms;
    Object.keys(offer).forEach(function (rid) {
      var o = offer[rid];
      if (!(o.avail > 0 && o.price > 0)) return;
      if (DORMS.indexOf(rid) >= 0 && adults + children > 1) return; // a group is not moved into a dorm here
      if (FEMALE.indexOf(rid) >= 0 && FEMALE.indexOf(ownRoom) < 0) return;
      base.choices.push({ id: 'room' + rid, kind: rid === ownRoom ? 'same_type_other_room' : 'other_room', roomId: rid, unitId: '', room: roomName_(rid),
        unit: '', total: o.price, diff: Math.round(o.price - oldLeft), dorm: DORMS.indexOf(rid) >= 0, female: FEMALE.indexOf(rid) >= 0 });
    });
    base.choices.sort(function (a, c) { return a.total - c.total; });
    base.choices.forEach(function (c) { c.perNight = Math.round(c.total / base.nights); });
    if (!base.choices.length) base.why = 'full';
    return base;
  }
  function moveAllBook_(o, choiceId, price, by, rid) {
    var c = o.choices.filter(function (x) { return x.id === String(choiceId); })[0];
    if (!c) throw err_('gone', o.choices.length ? 'This room is not free any more. Please choose again' : 'No free room for these nights: see Beds24');
    var api = beds24_(), today = o.firstNight, parts = o._parts.slice().sort(function (a, z) { return String(a.firstNight) < String(z.firstNight) ? -1 : 1; });
    var ids = parts.map(function (x) { return String(x.bookId); });
    var unit = freeUnit_(c.roomId, today, plus_(o.departure, -1), ids);
    if (!unit && unitList_().some(function (x) { return x.roomId === c.roomId; })) throw err_('gone', 'No free ' + c.room + ' for all these nights: choose again or see Beds24');
    var cut = parts.filter(function (x) { return String(x.firstNight) < today; })[0] || null;   // running now, with past nights
    var later = parts.filter(function (x) { return String(x.firstNight) >= today; });          // tonight or later: moved as they are
    var newPrice = price === 'new', diff = newPrice ? c.diff : 0, nights = o.nights + ' night' + (o.nights > 1 ? 's' : '');
    var out = { kind: 'booking_moved', from: o.bookId, guest: o.guestName || '', room: c.room, unit: unitName_(c.roomId, unit), firstNight: today,
      departure: o.departure, nights: o.nights, price: newPrice ? 'new' : 'kept', diff: diff, newBookId: '', shortened: cut ? String(cut.bookId) : '',
      movedIds: later.map(function (x) { return String(x.bookId); }), live: live_() };
    var fields = null;
    if (cut) fields = { roomId: c.roomId, firstNight: today, lastNight: String(cut.lastNight), status: '1',
      numAdult: String(o.adults || Number(cut.numAdult) || 1), numChild: String(Number(cut.numChild) || 0),
      guestFirstName: String(cut.guestFirstName || ''), guestName: String(cut.guestName || ''), guestEmail: String(cut.guestEmail || ''),
      guestPhone: String(cut.guestPhone || ''), guestMobile: String(cut.guestMobile || ''), guestCountry: String(cut.guestCountry || ''),
      price: '0', checkAvailability: true, notifyGuest: false, notifyHost: false, refererEditable: 'Room change', flagText: 'Room change',
      notes: 'Room change of the whole booking ' + cut.bookId + ' (' + o.room + ' → ' + c.room + ') from ' + today + ', reception' + (by ? ', ' + by : '') + '. '
        + (newPrice ? 'New price.' : 'Price kept: what is due stays on booking ' + cut.bookId + '.') + ' Already checked in: no new check-in.' };
    if (fields && unit) fields.unitId = unit;
    if (out.live) {
      var amount = diff, negativeOn = '';
      if (cut) {
        var before = chargesOf_(cut), after = api.shorten(cut.bookId, plus_(today, -1));
        var dropped = Math.max(0, Math.round(before - chargesOf_(after))); // Beds24 lowered the first booking itself
        amount = dropped + diff;
        fields.price = String(Math.max(0, amount));
        out.newBookId = api.create(fields);
        if (amount > 0.5) {
          try { if (!(api.charges(out.newBookId) > 0)) api.addCharge(out.newBookId, c.room + ' · room change from ' + o.room + ' (' + nights + ')', amount); }
          catch (e) { console.error(e); out.chargeWarning = true; }
        }
        if (amount < -0.5) negativeOn = String(cut.bookId);
      } else if (Math.abs(diff) > 0.5) negativeOn = later.length ? String(later[0].bookId) : '';
      later.forEach(function (x) { api.moveRoom(x.bookId, c.roomId, unit); });
      if (negativeOn) {
        try { api.addCharge(negativeOn, c.room + ' · room change from ' + o.room + ' on ' + today + ' (price difference, ' + nights + ')', amount); }
        catch (e) { console.error(e); out.chargeWarning = true; }
      }
      out.people = CHECKIN.setRoom ? CHECKIN.setRoom([o.bookId], c.room) : 0;
      if (typeof HK !== 'undefined' && HK.changed) { try { HK.changed(); } catch (e) { /* refreshes anyway */ } }
    } else {
      out.wouldMove = { shorten: out.shortened, lastNight: cut ? plus_(today, -1) : '', create: fields, move: out.movedIds, roomId: c.roomId, unitId: unit, priceDiff: diff };
    }
    // logged as a link of the chain (first booking → new booking), so Extend and Change room still find the people
    sheet_().appendRow([new Date(), MOVE_ALL_SOURCE, by || '', cut ? String(cut.bookId) : o.bookId, out.newBookId, out.guest, c.room, out.unit, today, o.departure,
      o.nights, diff, out.live ? 'live' : 'test']);
    return out;
  }

  function deskMoveOptions(body, ui) { deskUser_(body, ui); return { options: public_(moveOptions_(bookId_(body.bookId), body.pid ? String(body.pid) : '', body.until, body.from, body.first)) }; }
  function deskMove(body, ui) {
    var u = deskUser_(body, ui);
    if (!body.pid) throw err_('bad_payload', 'Choose the person who changes room');
    return { moved: moveBook_(bookId_(body.bookId), String(body.pid), body.until, body.choice, u.name || u.username || '', body.rid, body.price === 'new' ? 'new' : 'kept', body.from, body.first) };
  }

  // ---------- guest (device key from the check-in) ----------
  function guestStay_(body) {
    if (typeof CHECKIN === 'undefined' || !CHECKIN.stayOf) throw err_('unknown_device', 'Please see the reception');
    var st = CHECKIN.stayOf(body.key);
    if (/^H/.test(st.bookId)) throw err_('no_booking', 'Please see the reception'); // a volunteer… : no Beds24 booking to extend
    return st;
  }
  function hello(body) {
    var s = guestStay_(body);
    return { guest: s.guest, room: s.room, departure: s.departure, maxNights: MAX_NIGHTS };
  }
  function guestOptions(body) {
    var s = guestStay_(body);
    return { options: public_(options_(s.bookId, nights_(body.nights))) };
  }
  function guestBook(body) {
    var s = guestStay_(body);
    return { booked: book_(s.bookId, nights_(body.nights), body.choice, 'guest QR', s.guest, body.rid, 'EX_G_' + s.device + '_' + ymd_(new Date())) };
  }

  // ---------- desk (reception session) ----------
  function deskUser_(body, ui) {
    var u = ui.user(body.token);
    if (u.role === 'gear') throw err_('forbidden', 'The gear account does not extend stays');
    return u;
  }
  function bookId_(v) {
    if (/^H/.test(String(v || ''))) throw err_('no_booking', 'No Beds24 booking (volunteer…): change the last day in the Check-in tab');
    var s = String(v || '').replace(/[^0-9]/g, ''); if (!s) throw err_('no_booking', 'No booking'); return s;
  }
  function deskOptions(body, ui) { deskUser_(body, ui); return { options: public_(options_(bookId_(body.bookId), nights_(body.nights))) }; }
  function deskBook(body, ui) {
    var u = deskUser_(body, ui);
    return { booked: book_(bookId_(body.bookId), nights_(body.nights), body.choice, 'reception', u.name || u.username || '', body.rid, '') };
  }
  /** The extensions of the last 24 hours, newest first (the desk sees what guests did from their phone). */
  function recent(body, ui) {
    deskUser_(body, ui);
    var since = Date.now() - 86400000;
    return { live: live_(), extensions: logRows_().filter(function (r) { return r[0] instanceof Date && r[0].getTime() >= since; }).reverse().map(function (r) {
      return { at: r[0].toISOString(), source: String(r[1]), by: String(r[2]), extended: String(r[3]), bookId: String(r[4]), guest: String(r[5]),
        room: String(r[6]), unit: String(r[7]), firstNight: r[8] instanceof Date ? ymd_(r[8]) : String(r[8]),
        departure: r[9] instanceof Date ? ymd_(r[9]) : String(r[9]), nights: Number(r[10]), total: Number(r[11]), mode: String(r[12]) };
    }) };
  }

  function handle(body, ui) {
    var a = String(body.action);
    if (body.key && !body.token) {
      if (a === 'ex_hello') return hello(body);
      if (a === 'ex_options') return guestOptions(body);
      if (a === 'ex_book') return guestBook(body);
    } else {
      if (a === 'ex_options') return deskOptions(body, ui);
      if (a === 'ex_book') return deskBook(body, ui);
      if (a === 'ex_recent') return recent(body, ui);
      if (a === 'ex_move_options') return deskMoveOptions(body, ui);
      if (a === 'ex_move') return deskMove(body, ui);
    }
    throw err_('unknown_action', 'Unknown action');
  }

  /** Editor only: what Beds24 answers for a booking staying now (read the log). Writes nothing. */
  function probe(bookId) {
    var b = beds24_().booking(bookId);
    Logger.log('Booking: ' + JSON.stringify({ bookId: b && b.bookId, propId: b && b.propId, roomId: b && b.roomId, unitId: b && b.unitId,
      firstNight: b && b.firstNight, lastNight: b && b.lastNight, numAdult: b && b.numAdult }));
    var first = plus_(String(b.lastNight), 1);
    var o = beds24_().offer(b.propId || '', first, first, Number(b.numAdult) || 1, Number(b.numChild) || 0);
    Logger.log('getAvailabilities (1 night from ' + first + '), raw: ' + JSON.stringify(o.raw).slice(0, 3000));
    Logger.log('Read as: ' + JSON.stringify(o.rooms));
    Logger.log('Options for 1 night: ' + JSON.stringify(public_(options_(bookId, 1))));
    return 'see the log';
  }
  /**
   * For the desk lists (33.Housekeeping.gs, owner 13/12): booking id → the first booking of its chain (extensions and
   * whole-booking moves made here), where the people were checked in. One read of EX_Log for all the bookings.
   */
  function rootMap() {
    var prev = {};
    try {
      logRows_().forEach(function (r) { if (r[4] && String(r[12]) === 'live' && String(r[1]) !== MOVE_SOURCE) prev[String(r[4])] = String(r[3]); });
    } catch (e) { return {}; }
    var out = {};
    Object.keys(prev).forEach(function (id) { var x = id, g = 0; while (prev[x] && g++ < 50) x = prev[x]; out[id] = x; });
    return out;
  }
  /** One person's own bookings made here (room change, extension alone): new booking → { from (first booking), guest, first }. */
  function moveTargets() {
    var out = {};
    try {
      logRows_().forEach(function (r) {
        if (r[4] && String(r[12]) === 'live' && String(r[1]) === MOVE_SOURCE)
          out[String(r[4])] = { from: String(r[3]), guest: String(r[5]), first: r[8] instanceof Date ? ymd_(r[8]) : String(r[8]) };
      });
    } catch (e) { return {}; }
    return out;
  }
  return { handle: handle, probe: probe, rootMap: rootMap, moveTargets: moveTargets, MAX_NIGHTS: MAX_NIGHTS };
})();

/** Editor: EX_probe('12345678') with a booking staying now — shows Beds24's prices and the choices. Writes nothing. */
function EX_probe(bookId) { return EXTEND.probe(bookId); }
/** Editor: extensions really create bookings in Beds24 from now on. */
function EX_goLive() { PropertiesService.getScriptProperties().setProperty('EX_LIVE', 'yes'); return 'live'; }
/** Editor: back to test mode (ex_book only says what it would create). */
function EX_pause() { PropertiesService.getScriptProperties().setProperty('EX_LIVE', 'no'); return 'test mode'; }
