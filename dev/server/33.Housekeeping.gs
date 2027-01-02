/**
 * 33.Housekeeping.gs — Guests in and out, for the housekeeping (owner 24/11/2026).
 *
 * The reception is the only one talking to Beds24; the Staff App (housekeeping, on Railway) reads here who
 * arrives, who leaves and who stays today, so a freed room becomes work for the staff in the right order.
 *
 * Desk (a reception session token), Check-in tab:
 *   {action:"hk_day", token, fresh}                → {today, hour, arrivals:[…], departures:[…]} with who is In / Out
 *   {action:"hk_bills", token}                     → {today, stays:[{bookId, names, room, departure, out}], staff:[names]}: for the
 *                                                    Guest bills groups (owner 11/12): who sleeps here and leaves when, who is staff
 *   {action:"hk_mark", token, bookId, type:"in"|"out", undo}  → the receptionist taps In (guest arrived) or Out
 *                                                    (guest left, bags out); one line in the tab CI_Moves, never changed
 * Staff App (its own key, Script Property HK_FEED_KEY; read only, no personal data: no passport, email, phone, amounts):
 *   {action:"hk_moves", key, date, due:[bookId…]}  → {date, arrivals, departures, stays, units}; `due` = the stays whose room
 *                                                    is due for its every-3-days cleaning (the Staff App knows the cleanings)
 * Cleaning of a guest who stays (owner 24/11): the guest is asked first, by WhatsApp from the hostel's own WhatsApp
 * (a wa.me link, no paid API). The message carries a personal link to clean.html (two buttons Yes / No).
 *   {action:"hk_ask", token, bookId}               → {t, day}: the proof that goes in the guest's link (nothing written)
 *   {action:"hk_asked", token, bookId}             → the receptionist says the message left (line "ask" in CI_Moves)
 *   {action:"hk_clean", token, bookId, answer}     → the receptionist notes the answer himself: yes | no | none (undo)
 *   {action:"hk_answer", b, d, t, answer}          → the guest's own tap (no login: t proves the link; today only)
 * The answer goes to the Staff App in stays[].cleaning: yes | no | asked.
 * Automatic question (owner 10/12): every morning around 9:30 (trigger HK_waMorning, HK_waSetup installs it) the stays
 * the Staff App says are due get the question by the WhatsApp API (YCloud, from the reception's number): a template
 * approved by Meta (a guest has not written for days, so free text is refused; each message is paid, accepted by the
 * owner), in the guest's language, with two buttons Yes / No. The robot (bridge/whatsapp-worker.js) brings the tap:
 *   {action:"hk_wa_answer", secret, payload, from}  → clean_yes / clean_no written as "guest"; secret = CI_WA_SECRET
 * Sent = line "ask" by "WhatsApp (auto)"; refused by the API = line "wa_fail" (the desk sends it by hand, as before).
 * Script Properties: WA_YCLOUD_KEY (YCloud API key), CI_WA_NUMBER (the reception's number), WA_CLEAN_LIVE = yes to send.
 *
 * A departure nobody tapped is given as "checked_out_auto" from 14:00 (check-out hour; nothing is written).
 * A guest checked in on the phone (32.Checkin.gs) counts as In. A booking that only extends a stay in the same
 * room (Beds24 makes a separate booking) is a stay, not an Out + In.
 * Beds24 is read once for everybody and kept 2 minutes (CacheService): no new trigger, few calls.
 * Tab Units (Room id | Unit id | Beds24 room | Beds24 unit | Staff App room): which bed / room of a Beds24 type is
 * which room of the Staff App. HK_setup creates it; only the rows with a Staff App room are used.
 * Optional: Script Properties HK_PUSH_URL (<Staff App>/api/hooks/moves) + HK_PUSH_KEY → each In / Out is sent
 * at once (else the Staff App reads every 2 minutes).
 */
var HK = (function () {
  var MOVES = 'CI_Moves', UNITS = 'Units', GUESTS = 'CI_Guests';
  var MOVES_HEAD = ['At', 'Type', 'Booking id', 'Guest', 'Room', 'Unit', 'By', 'Day'];
  var UNITS_HEAD = ['Room id', 'Unit id', 'Beds24 room', 'Beds24 unit', 'Staff App room', 'Note'];
  var CHECKOUT_HOUR = 11; // owner 26/12: check-out is at 11:00 (14:00 is the check-in): "check-out time has passed" at the desk
  // owner 26/12 (later): telling the housekeeping to clean at 11:00 is too soon (a guest out of the room may come back for
  // his bags): an unmarked departure becomes 'checked_out_auto' for the Staff App only from 12:00.
  var AUTO_OUT_HOUR = 12;
  // owner 26/12 (later still): at 12:00 an unmarked departure is taken as gone ONLY when its room is needed: someone
  // arrives today on the same bed / room (a dorm with a free bed for the newcomer = not needed). Then the housekeeping
  // packs the guest's things and brings them to the reception (packBags). Otherwise nothing by itself: the desk decides.
  /** The bookings leaving today whose bed / room an arrival of today takes (same Beds24 room and unit). */
  function neededRooms_(list) {
    var arr = list.filter(function (x) { return x.kind === 'arrival' && !x.house; }), out = {};
    list.forEach(function (d) {
      if (d.kind !== 'departure' || d.house) return;
      out[d.bookId] = arr.some(function (a) {
        return String(a.roomId) === String(d.roomId) && (!a.unitId || !d.unitId || String(a.unitId) === String(d.unitId));
      });
    });
    return out;
  }
  var WA_TEMPLATE = 'rt_stay_cleaning', WA_LANG = { en: 'en', id: 'id', fr: 'fr', es: 'es', zh: 'zh_CN' };
  var WA_AUTO = 'WhatsApp (auto)';
  var CACHE_S = 120;

  function err_(code, message) { var e = new Error(message || code); e.apiCode = code; return e; }
  function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
  function props_() { return PropertiesService.getScriptProperties(); }
  function tz_() { return ss_().getSpreadsheetTimeZone(); }
  function ymd_(d) { return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd'); }
  function hour_(d) { return Number(Utilities.formatDate(d, tz_(), 'HH')) + Number(Utilities.formatDate(d, tz_(), 'mm')) / 60; }
  function iso_(d) { return d instanceof Date && !isNaN(d.getTime()) ? d.toISOString() : null; }
  function text_(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
  function safe_(v) { return typeof v === 'string' && /^[=+@-]/.test(v) ? "'" + v : v; }
  function sheet_(name, head) {
    var s = ss_().getSheetByName(name);
    if (!s) { s = ss_().insertSheet(name); s.getRange(1, 1, 1, head.length).setValues([head]); s.setFrozenRows(1); }
    return s;
  }
  function values_(name, width) {
    var s = ss_().getSheetByName(name);
    if (!s || s.getLastRow() < 2) return [];
    return s.getRange(2, 1, s.getLastRow() - 1, width).getValues();
  }
  /** Same time whatever the keys' lengths: a wrong key learns nothing from the answer's delay. */
  function sameKey_(a, b) {
    a = String(a || ''); b = String(b || '');
    var diff = a.length ^ b.length;
    for (var i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
    return diff === 0 && a.length > 0;
  }

  // ---------- Beds24, once for everybody ----------
  function house_(day, fresh) {
    if (typeof B24 === 'undefined' || !B24.house) throw err_('no_beds24', 'Beds24 is not connected');
    var cache = typeof CacheService !== 'undefined' ? CacheService.getScriptCache() : null, key = 'HK_HOUSE_' + day;
    if (cache && !fresh) {
      var hit = cache.get(key);
      if (hit) { try { return withHouse_(JSON.parse(hit), day); } catch (e) { /* read again */ } }
    }
    var list = extensions_(B24.house(day));
    if (cache) { try { cache.put(key, JSON.stringify(list), CACHE_S); } catch (e) { /* too big: no cache */ } }
    return withHouse_(list, day);
  }
  /** + the people with no Beds24 booking (volunteers…, owner 01/12), read from CI_Guests each time (never cached). */
  function withHouse_(list, day) {
    var extra = [];
    try { if (typeof CHECKIN !== 'undefined' && CHECKIN.house) extra = CHECKIN.house(day); } catch (e) { extra = []; }
    return extra.length ? list.concat(extra) : list;
  }
  function nameKey_(n) { return String(n || '').toLowerCase().replace(/[^a-zÀ-ɏ]+/g, ' ').trim().split(' ').sort().join(' '); }
  /** Leaves and arrives the same day, same name, same Beds24 room type: an extension = a stay. */
  function extensions_(list) {
    var out = [], used = {};
    list.forEach(function (d) {
      if (d.kind !== 'departure') return;
      var a = list.filter(function (x) { return x.kind === 'arrival' && !used[x.bookId] && x.roomId === d.roomId && nameKey_(x.name) && nameKey_(x.name) === nameKey_(d.name); })[0];
      if (!a) return;
      used[a.bookId] = used[d.bookId] = true;
      out.push({ bookId: d.bookId, name: d.name, room: d.room, roomId: d.roomId, unitId: a.unitId || d.unitId, kind: 'stay', arrival: d.arrival, departure: a.departure, guests: a.guests });
    });
    list.forEach(function (x) { if (!used[x.bookId]) out.push(x); });
    return out;
  }

  // ---------- Units: Beds24 bed / room → Staff App room ----------
  function unitMap_() {
    var map = {};
    values_(UNITS, UNITS_HEAD.length).forEach(function (r) {
      var staff = text_(r[4], 60) || (/[a-z]/i.test(String(r[3])) ? text_(r[3], 60) : ''); // no Staff App name typed: the Beds24 unit name when it is a name
      if (staff) map[String(r[0]).trim() + '|' + String(r[1]).trim()] = staff;
    });
    return map;
  }
  /** Beds24 room id → room type name (Data activities, columns S and U). For a booking with no room charge (a monthly guest at price 0). */
  function roomNames_() {
    var names = {}, s = ss_().getSheetByName('Data activities');
    if (s && s.getLastRow() >= 2) s.getRange(2, 19, s.getLastRow() - 1, 3).getValues().forEach(function (r) {
      if (String(r[2]).trim() && String(r[0]).trim()) names[String(r[2]).trim()] = String(r[0]).trim();
    });
    return names;
  }
  /** room = what the Staff App should look for; unit = the bed number (dorms), for the people only. */
  function place_(b, map) {
    var staff = map[b.roomId + '|' + b.unitId] || map[b.roomId + '|'] || '';
    var room = b.room && b.room !== 'Room' ? b.room : ((map._names = map._names || roomNames_())[b.roomId] || b.room || 'Room');
    return staff ? { room: room, unit: staff } : { room: room, unit: b.unitId || '' };
  }

  /**
   * Every bed / room Beds24 sells, as the Staff App should see it (owner 24/11: extra beds are added in
   * Beds24, so the Staff App counts the beds of a room from here, not from a fixed list). Kept 1 hour.
   */
  function rooms_(map) {
    var cache = typeof CacheService !== 'undefined' ? CacheService.getScriptCache() : null, hit = cache && cache.get('HK_UNITS');
    var units = null;
    try { units = hit ? JSON.parse(hit) : null; } catch (e) { units = null; }
    if (!units) {
      units = [];
      try { if (typeof B24 !== 'undefined' && B24.units) units = B24.units(); } catch (e) { units = []; }
      if (cache && units.length) try { cache.put('HK_UNITS', JSON.stringify(units), 3600); } catch (e) { /* too big: read again next time */ }
    }
    return units.map(function (u) {
      var p = place_({ roomId: u.roomId, unitId: u.unitId, room: u.room }, map);
      return { room: p.room, unit: String(map[u.roomId + '|' + u.unitId] || u.unit || '') }; // the Staff App room typed in Units, else Beds24's name
    });
  }

  // ---------- In / Out ----------
  // ---------- cleaning of a stay: ask the guest ----------
  function signed_(bookId, day) {
    var secret = props_().getProperty('HK_FEED_KEY') || '';
    if (!secret) throw err_('not_set_up', 'Run HK_setup first');
    return Utilities.computeHmacSha256Signature(String(bookId) + '|' + day, secret).slice(0, 12)
      .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  }
  function due_(day) {
    var c = typeof CacheService !== 'undefined' ? CacheService.getScriptCache().get('HK_DUE_' + day) : null;
    try { return c ? JSON.parse(c) : null; } catch (e) { return null; }
  }
  /** The WhatsApp numbers known for a booking: the people checked in on their phone first, then Beds24's. */
  function phones_(b, guests) {
    var out = [], seen = {};
    function add(label, raw, lang) {
      var d = typeof CHECKIN !== 'undefined' && CHECKIN.phone ? CHECKIN.phone(raw) : String(raw || '').replace(/[^0-9]/g, '');
      if (d && !seen[d]) { seen[d] = true; out.push({ label: label, number: d, lang: WA_LANG[String(lang || '')] ? String(lang) : 'en' }); }
    }
    var mine = rowsOf_(b, guests).map(function (x) { return x.r; }).filter(function (r) { return String(r[12]) === 'checked in'; });
    mine.sort(function (x, y) { return (String(y[4]) === String(y[3])) - (String(x[4]) === String(x[3])); }); // the booking's own name first
    mine.forEach(function (r) { add(String(r[4]), '+' + String(r[17] || '').replace(/[^0-9]/g, ''), r[15]); });
    add(b.name + ' (Beds24)', b.phone);
    return out;
  }

  /** Last tap per booking and type for a day: {"<bookId>|in": {at, by}}; an undo removes it. */
  function marks_(day) {
    var m = {};
    values_(MOVES, MOVES_HEAD.length).forEach(function (r) {
      if (String(r[7]) !== day && !(r[7] instanceof Date && ymd_(r[7]) === day)) return;
      var type = String(r[1]), id = String(r[2]);
      if (type === 'in' || type === 'out') m[id + '|' + type] = { at: r[0] instanceof Date ? r[0] : new Date(r[0]), by: String(r[6]) };
      else if (type === 'undo_in') delete m[id + '|in'];
      else if (type === 'undo_out') delete m[id + '|out'];
      else if (type === 'noshow') m[id + '|noshow'] = { at: r[0] instanceof Date ? r[0] : new Date(r[0]), by: String(r[6]) };
      else if (type === 'undo_noshow') delete m[id + '|noshow'];
      else if (type === 'ask') m[id + '|ask'] = { at: r[0] instanceof Date ? r[0] : new Date(r[0]), by: String(r[6]) };
      else if (type === 'clean_yes' || type === 'clean_no') m[id + '|clean'] = { answer: type === 'clean_yes' ? 'yes' : 'no', at: r[0] instanceof Date ? r[0] : new Date(r[0]), by: String(r[6]) };
      else if (type === 'clean_undo') delete m[id + '|clean'];
      else if (type === 'wa_fail') m[id + '|wafail'] = { at: r[0] instanceof Date ? r[0] : new Date(r[0]), by: String(r[6]) };
    });
    // Checked in on the phone (32.Checkin.gs) = In.
    values_(GUESTS, 18).forEach(function (r) {
      var id = String(r[2]);
      if (!id || String(r[12]) !== 'checked in' || m[id + '|in']) return;
      var at = r[14] instanceof Date ? r[14] : null;
      if (at && ymd_(at) === day) m[id + '|in'] = { at: at, by: String(r[13]) };
    });
    return m;
  }
  function deskUser_(body, ui) {
    var u = ui.user(body.token);
    if (u.role === 'gear') throw err_('forbidden', 'The gear account does not check guests in or out');
    return u;
  }
  function day(body, ui) {
    deskUser_(body, ui);
    var now = new Date(), today = ymd_(now), list = house_(today, !!body.fresh), marks = marks_(today), map = unitMap_();
    var everyone = values_(GUESTS, 18);
    setHere_(today, list);
    function line(b, type) {
      var p = place_(b, map), k = marks[b.bookId + '|' + type];
      return { bookId: b.bookId, name: b.name, room: p.room, unit: p.unit, guests: b.house ? b.guests : guestsOf_(b), arrival: b.arrival, departure: b.departure,
        at: k ? iso_(k.at) : null, by: k ? k.by : '', house: b.house || '', names: namesOf_(b, everyone), next: nextOf_(b, everyone),
        phones: b.house ? [] : phones_(b, everyone) }; // owner 27/12: "📞 Contact" in the desk's "⋯" of every guest
    }
    // Changing room today (owner 14/12): not a departure plus an arrival. An arrival that continues a stay (the next
    // booking of a chain in another room, or one person's own booking) is one line; the booking it continues, when it
    // ends today, is not listed as leaving (oldBookId: its Out tells the housekeeping the old room is empty).
    var mvT = movesAll_(), rootId = function (x) { return rootOf_(x.bookId) || x.bookId; }, hidden = {};
    var changes = list.filter(function (a) { return a.kind === 'arrival' && !a.house && (mvT[a.bookId] || rootOf_(a.bookId)); }).map(function (a) {
      var person = mvT[a.bookId], from = person ? person.from : rootOf_(a.bookId);
      var olds = list.filter(function (x) { return x.bookId !== a.bookId && !x.house && rootId(x) === from; });
      var old = olds.filter(function (x) { return x.kind === 'departure'; })[0] || olds[0] || null;
      var l = line(a, 'in'), op = old ? place_(old, map) : null, k = null;
      if (!person && old && old.kind === 'departure') { hidden[old.bookId] = true; l.oldBookId = old.bookId; k = marks[old.bookId + '|out']; }
      l.at = k ? iso_(k.at) : null; l.by = k ? k.by : '';
      l.fromRoom = op ? op.room : ''; l.fromUnit = op ? String(op.unit) : ''; l.fromName = old ? old.name : ''; l.person = !!person;
      return l;
    });
    var byName = function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; };
    var due = due_(today), guests = values_(GUESTS, 18), needed = neededRooms_(list);
    var stays = list.filter(function (b) { return b.kind === 'stay'; }).map(function (b) {
      var p = place_(b, map), a = marks[b.bookId + '|ask'], c = marks[b.bookId + '|clean'];
      return { bookId: b.bookId, name: b.name, room: p.room, unit: p.unit, since: b.arrival, departure: b.departure, names: namesOf_(b, guests),
        guests: b.house ? b.guests || 1 : guestsOf_(b), due: due ? due.indexOf(b.bookId) >= 0 : null, askedAt: a ? iso_(a.at) : null, askedBy: a ? a.by : '', answer: c ? c.answer : null,
        waFail: marks[b.bookId + '|wafail'] && !a ? marks[b.bookId + '|wafail'].by : '',
        answerBy: c ? c.by : '', answerAt: c ? iso_(c.at) : null, phones: phones_(b, guests), house: b.house || '', next: nextOf_(b, guests) };
    }).sort(function (a, b) { return (b.due === true) - (a.due === true) || byName(a, b); });
    return { today: today, forgotten: forgotten_(today), checkoutHour: CHECKOUT_HOUR, late: hour_(now) >= CHECKOUT_HOUR, stays: stays, dueKnown: !!due, changes: changes.sort(byName),
      arrivals: list.filter(function (b) { return b.kind === 'arrival'; }).map(function (b) { return line(b, 'in'); }).sort(byName),
      departures: list.filter(function (b) { return b.kind === 'departure' && !hidden[b.bookId]; }).map(function (b) {
        // owner 26/12: for the check-out box: is the room needed today, and the guest's WhatsApp for the 11:30 message
        var l = line(b, 'out'); l.needed = !!needed[b.bookId];
        // owner 02/01/2027: never checked in → the desk chooses: stayed (check-in forgotten, Out) or never came
        var ns = marks[b.bookId + '|noshow'];
        if (ns && !l.at) { l.noshow = true; l.at = iso_(ns.at); l.by = ns.by; }
        else if (!l.at) l.neverIn = !everIn_(b, guests);
        return l;
      }).sort(byName) };
  }
  // ---------- who is on which booking (owner 14/12) ----------
  // A check-in row carries the booking number it was made for. A person follows her stay through the bookings made
  // here: an extension (chain of EX_Log: the rows of the first booking count for all of it) and her own booking after
  // a room change / an extension alone (EX_Log "room change": she leaves the first booking the day hers starts).
  var roots_ = null, moves_ = null, here_ = { today: '', inHouse: {} }; // read once per request
  function rootOf_(id) {
    if (roots_ === null) roots_ = typeof EXTEND !== 'undefined' && EXTEND.rootMap ? EXTEND.rootMap() : {};
    return roots_[String(id)] || '';
  }
  function movesAll_() {
    if (moves_ === null) moves_ = typeof EXTEND !== 'undefined' && EXTEND.moveTargets ? EXTEND.moveTargets() : {};
    return moves_;
  }
  function setHere_(today, list) { here_ = { today: today, inHouse: {} }; list.forEach(function (x) { here_.inHouse[x.bookId] = true; }); }
  /** The check-in rows of the people on booking b now: [{ r, own }] (own: found through her own booking, by her name). */
  function rowsOf_(b, guests) {
    var id = String(b.bookId), root = rootOf_(id) || id, mv = movesAll_(), mine = mv[id], out = [];
    guests.forEach(function (r) {
      if (['removed', 'cancelled', 'expired'].indexOf(String(r[12])) >= 0) return;
      var book = String(r[2]).replace(/^'/, ''), nk = nameKey_(r[4]);
      if (!book) return;
      if (book === id || book === root) {
        var gone = Object.keys(mv).some(function (n) { // she has her own booking now
          var m = mv[n];
          return n !== id && (m.from === book || m.from === root) && nk && nameKey_(m.guest) === nk && (m.first <= here_.today || here_.inHouse[n]);
        });
        if (!gone) out.push({ r: r, own: false });
      } else if (mine && nk && nameKey_(mine.guest) === nk && (book === mine.from || rootOf_(book) === mine.from)) out.push({ r: r, own: true });
    });
    return out;
  }
  /**
   * Owner 02/01/2027: a guest who never came but paid (Expedia: not put in no-show) still "leaves" today in Beds24.
   * Did anybody of this booking ever check in? A check-in row (phone or desk), or an In tapped on any day. A volunteer
   * (no Beds24 booking) always counts as here.
   */
  var everInTaps_ = null;
  function everIn_(b, guests) {
    if (b.house) return true;
    if (rowsOf_(b, guests).some(function (x) { return ['checked in', 'checked out', 'left'].indexOf(String(x.r[12])) >= 0; })) return true;
    if (everInTaps_ === null) {
      everInTaps_ = {};
      values_(MOVES, MOVES_HEAD.length).forEach(function (r) {
        var t = String(r[1]), id = String(r[2]);
        if (t === 'in') everInTaps_[id] = (everInTaps_[id] || 0) + 1;
        else if (t === 'undo_in') everInTaps_[id] = (everInTaps_[id] || 0) - 1;
      });
    }
    var id = String(b.bookId), root = rootOf_(id) || id;
    return (everInTaps_[id] || 0) > 0 || (everInTaps_[root] || 0) > 0;
  }
  /**
   * Owner 02/01/2027 (semut: stay made longer in Beds24 by hand, his phone "unknown" the day after the first departure):
   * asked by 32.Checkin.gs for a phone whose departure has passed. until = the departure Beds24 has now for this booking
   * (or the one it was extended into), '' when it is not in the house any more; out = marked Out at the desk.
   * A booking itself marked Out does not count, even if Beds24 still has nights on it (left early).
   */
  function phoneStay(x) {
    roots_ = null;
    var today = ymd_(new Date()), root = rootId_(x.book), out = outOf_(outs_(), x);
    // no Beds24 question on the day of departure itself unless the desk marked somebody Out
    if (!out.any && String(x.departure) >= today) return { until: '', out: false };
    return { until: untilOf_(root, out.ids, today), out: out.any };
  }
  function rootId_(id) { return String(rootOf_(id) || id); }
  /** Every Out still standing: [{ id, key (name), day }]. */
  function outs_() {
    var o = {};
    values_(MOVES, MOVES_HEAD.length).forEach(function (r) {
      var t = String(r[1]), id = String(r[2]).replace(/^'/, '');
      if (t === 'out') o[id] = { id: id, key: nameKey_(r[3]), day: r[7] instanceof Date ? ymd_(r[7]) : String(r[7]).slice(0, 10) };
      else if (t === 'undo_out') delete o[id];
    });
    return Object.keys(o).map(function (k) { return o[k]; });
  }
  /** The Outs of one check-in (same booking chain, or same name), never one of an earlier stay. */
  function outOf_(outs, x) {
    var root = rootId_(x.book), keys = [nameKey_(x.name), nameKey_(x.bookName)].filter(String), ids = {}, any = false;
    outs.forEach(function (o) {
      if (o.day < String(x.arrival)) return;
      if (rootId_(o.id) === root || keys.indexOf(o.key) >= 0) { ids[o.id] = true; any = true; }
    });
    return { ids: ids, any: any };
  }
  /** The departure Beds24 has now for this chain of bookings, without those marked Out; '' = not in the house. */
  function untilOf_(root, outIds, today) {
    var until = '';
    try {
      house_(today, false).forEach(function (b) {
        if (b.house || outIds[b.bookId] || rootId_(b.bookId) !== root) return;
        if (String(b.departure) >= today && String(b.departure) > until) until = String(b.departure);
      });
    } catch (e) { /* Beds24 does not answer: the Out alone decides */ }
    return until;
  }
  /**
   * Owner 02/01/2027: guests who checked in, whose departure has passed, with no Out: shown at the desk until somebody
   * taps it (14 days). The Out is then written with the day of departure in "Day" and the real time in "At": an Out whose
   * At is a later day than Day = a forgotten check-out (read by the evaluation of the reception).
   */
  var FORGOT_FROM = '2027-01-01', FORGOT_DAYS = 14;
  function forgotten_(today) {
    var min = ymd_(new Date(Date.now() - FORGOT_DAYS * 86400000)), outs = outs_(), by = {};
    if (min < FORGOT_FROM) min = FORGOT_FROM;
    values_(GUESTS, 18).forEach(function (r) {
      var book = String(r[2]).replace(/^'/, ''), d = function (v) { return v instanceof Date ? ymd_(v) : String(v || '').slice(0, 10); }, dep = d(r[7]);
      if (String(r[12]) !== 'checked in' || !book || /^S/.test(book) || !dep || dep < min || dep >= today) return;
      var x = { book: book, name: String(r[4]), bookName: String(r[3]), arrival: d(r[6]) }, out = outOf_(outs, x);
      if (out.any) return;
      var until = /^H/.test(book) ? '' : untilOf_(rootId_(book), {}, today);
      if (until) { // stay made longer by hand in Beds24: the phone follows, nothing was forgotten
        if (until > dep && typeof CHECKIN !== 'undefined' && CHECKIN.moveDeparture) CHECKIN.moveDeparture(book, until);
        return;
      }
      var g = by[book] = by[book] || { bookId: book, name: x.bookName || x.name, room: String(r[5]), departure: dep, names: [x.bookName] };
      if (g.names.indexOf(x.name) < 0) g.names.push(x.name);
    });
    return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return a.departure < b.departure ? -1 : 1; });
  }
  function lateOut(body, ui) {
    var u = deskUser_(body, ui), today = ymd_(new Date()), id = text_(body.bookId, 20), l = LockService.getScriptLock();
    roots_ = null;
    if (!l.tryLock(15000)) throw err_('busy', 'The server is busy, try again');
    try {
      var g = forgotten_(today).filter(function (x) { return x.bookId === id; })[0];
      if (!g) throw err_('not_found', 'This check-out is already done: refresh');
      sheet_(MOVES, MOVES_HEAD).appendRow([new Date(), 'out', id, safe_(g.name), safe_(g.room), '', safe_(u.name || u.username), g.departure]);
      SpreadsheetApp.flush();
    } finally { l.releaseLock(); }
    return day({ token: body.token }, ui);
  }
  /** The names that can carry a bill for a booking (owner 11/12): its own + the people checked in on it. */
  function namesOf_(b, guests) {
    var names = [b.name];
    rowsOf_(b, guests).forEach(function (x) {
      (x.own ? [String(x.r[4])] : [String(x.r[3]), String(x.r[4])]).forEach(function (n) {
        if (n && !names.some(function (k) { return k.toLowerCase() === n.toLowerCase(); })) names.push(n);
      });
    });
    return names;
  }
  /** Guests of the booking as Beds24 counts them, less the people who left it for their own booking (owner 14/12). */
  function guestsOf_(b) {
    var id = String(b.bookId), root = rootOf_(id) || id, mv = movesAll_();
    var gone = Object.keys(mv).filter(function (n) { return n !== id && mv[n].from === root && (mv[n].first <= here_.today || here_.inHouse[n]); }).length;
    return Math.max(1, (Number(b.guests) || 1) - gone);
  }
  /** Her own booking that starts later (room change / extension alone booked ahead): shown on the line she is on today. */
  function nextOf_(b, guests) {
    var id = String(b.bookId), root = rootOf_(id) || id, mv = movesAll_();
    return Object.keys(mv).filter(function (n) { return n !== id && mv[n].from === root && mv[n].first > here_.today && !here_.inHouse[n]; })
      .map(function (n) { return { bookId: n, name: mv[n].guest, first: mv[n].first }; });
  }
  /**
   * Guest bills in groups (owner 11/12): every booking here today (arriving, staying, leaving) with the names that can
   * carry a bill (the booking's name + the people checked in on it, companions included), its last day and whether it is
   * already Out; and the staff (Data activities, column K: K2 and K5:K30, like the guests list).
   */
  function bills(body, ui) {
    deskUser_(body, ui);
    return billsInfo();
  }
  /** The same for the bar POS (30.UI_api.gs pos_guests, owner 11/12): its open bills in the same groups. */
  /**
   * Owner 28/12 (Mirza, "teman boss", nothing to pay): a guest in the house today with no line in Entries (a free stay
   * writes none) was missing from the guest lists (Sell, bar POS). Names of everybody in the house today, from the cached
   * Beds24 list (+ volunteers); [] when Beds24 cannot be read.
   */
  function houseNames() {
    try {
      return house_(ymd_(new Date()), false).map(function (b) { return String(b.name || '').trim(); }).filter(function (n) { return n && !/^Booking \d+$/.test(n); });
    } catch (e) { return []; }
  }
  function billsInfo() {
    roots_ = null; moves_ = null; // also called by the bar POS (pos_guests)
    var today = ymd_(new Date()), list = house_(today, false), marks = marks_(today), map = unitMap_(), guests = values_(GUESTS, 18);
    setHere_(today, list);
    var stays = list.map(function (b) {
      return { bookId: b.bookId, names: namesOf_(b, guests), room: place_(b, map).room, departure: b.departure, out: !!marks[b.bookId + '|out'], house: b.house || '' }; // house: 'Volunteer' | 'No booking' (no Beds24 booking)
    });
    // owner 02/01/2027: a forgotten Out tapped today (departure passed): the bar POS must know too, the guest pays at the bar now
    values_(MOVES, MOVES_HEAD.length).forEach(function (r) {
      var d = r[7] instanceof Date ? ymd_(r[7]) : String(r[7]).slice(0, 10);
      if (String(r[1]) === 'out' && r[0] instanceof Date && ymd_(r[0]) === today && d < today)
        stays.push({ bookId: String(r[2]), names: [String(r[3])], room: String(r[4]), departure: d, out: true, house: '' });
    });
    var staff = [], da = ss_().getSheetByName('Data activities');
    if (da) da.getRange(2, 11, 29, 1).getValues().forEach(function (r, i) {
      var n = String(r[0]).trim(); if (n && i !== 1 && i !== 2) staff.push(n); // i 1, 2 = K3 Food, K4 Kos kosan
    });
    // owner 12/12: a staff member whose phone was checked in at the desk is staff too, even if not in column K
    try {
      if (typeof CHECKIN !== 'undefined' && CHECKIN.staffInfo) Object.keys(CHECKIN.staffInfo().people).forEach(function (n) {
        if (!staff.some(function (x) { return x.toLowerCase() === n.toLowerCase(); })) staff.push(n);
      });
    } catch (e) { /* the plain list */ }
    return { today: today, stays: stays, staff: staff };
  }
  function mark(body, ui) {
    var u = deskUser_(body, ui);
    var type = String(body.type), id = text_(body.bookId, 20);
    if ((type !== 'in' && type !== 'out' && type !== 'noshow') || !id) throw err_('bad_payload', 'Pick a guest');
    var now = new Date(), today = ymd_(now);
    // a volunteer (no Beds24 booking) may check out any day: Out on a stay = leaves today
    var fits = function (x) { return x.bookId === id && (x.kind === (type === 'in' ? 'arrival' : 'departure') || (type === 'out' && x.house && x.kind === 'stay' && !body.undo)); };
    if (type === 'noshow' && !body.undo && marks_(today)[id + '|out']) throw err_('bad_payload', 'Already marked Out: undo the Out first');
    var b = house_(today, false).filter(fits)[0];
    if (!b) b = house_(today, true).filter(fits)[0];
    if (!b) throw err_('not_found', 'This booking is not ' + (type === 'in' ? 'arriving' : 'leaving') + ' today any more: refresh');
    var l = LockService.getScriptLock();
    if (!l.tryLock(15000)) throw err_('busy', 'The server is busy, try again');
    try {
      var has = !!marks_(today)[id + '|' + type];
      if (!!body.undo === has) { // not already in the asked state
        var p = place_(b, unitMap_());
        sheet_(MOVES, MOVES_HEAD).appendRow([now, (body.undo ? 'undo_' : '') + type, id, safe_(b.name), safe_(p.room), safe_(String(p.unit)), safe_(u.name || u.username), today]);
        if (b.house && type === 'out' && !body.undo && b.kind === 'stay' && CHECKIN.setDeparture) CHECKIN.setDeparture(id, today); // leaves before the last day planned
        if (!b.house && type === 'out' && !body.undo) endStay_(b, today);
        SpreadsheetApp.flush();
      }
    } finally { l.releaseLock(); }
    push_(today);
    return day({ token: body.token }, ui);
  }

  /**
   * Out (owner 14/12, Nina): the check-in of the people of this booking ends today, whatever was planned (a booking
   * shortened by hand in Beds24). Not when the stay goes on in another booking (room change, extension), and not for a
   * person whose own booking starts later.
   */
  function endStay_(b, today) {
    try {
      if (typeof CHECKIN === 'undefined' || !CHECKIN.endStay) return;
      var list = house_(today, false), root = rootOf_(b.bookId) || b.bookId, mv = movesAll_();
      setHere_(today, list);
      if (list.some(function (x) { return x.bookId !== b.bookId && (rootOf_(x.bookId) || x.bookId) === root && String(x.departure) > today; })) return;
      var pids = rowsOf_(b, values_(GUESTS, 18)).map(function (x) { return x.r; }).filter(function (r) {
        var nk = nameKey_(r[4]);
        return String(r[12]) === 'checked in' && !Object.keys(mv).some(function (n) { return n !== String(b.bookId) && nameKey_(mv[n].guest) === nk && mv[n].first >= today; });
      }).map(function (r) { return String(r[16]); });
      CHECKIN.endStay(pids, today);
    } catch (e) { console.error(e); }
  }
  function stay_(id, today) {
    function find(fresh) { return house_(today, fresh).filter(function (x) { return x.bookId === id && x.kind === 'stay'; })[0]; }
    return find(false) || find(true);
  }
  function note_(type, b, by, today) {
    var l = LockService.getScriptLock();
    if (!l.tryLock(15000)) throw err_('busy', 'The server is busy, try again');
    try {
      var p = place_(b, unitMap_());
      sheet_(MOVES, MOVES_HEAD).appendRow([new Date(), type, b.bookId, safe_(b.name), safe_(p.room), safe_(String(p.unit)), safe_(by), today]);
      SpreadsheetApp.flush();
    } finally { l.releaseLock(); }
    push_(today);
  }
  function ask(body, ui) {
    deskUser_(body, ui);
    var today = ymd_(new Date()), b = stay_(text_(body.bookId, 20), today);
    if (!b) throw err_('not_found', 'This guest is not staying today any more: refresh');
    return { t: signed_(b.bookId, today), day: today, bookId: b.bookId };
  }
  function asked(body, ui) {
    var u = deskUser_(body, ui), today = ymd_(new Date()), b = stay_(text_(body.bookId, 20), today);
    if (!b) throw err_('not_found', 'This guest is not staying today any more: refresh');
    note_('ask', b, u.name || u.username, today);
    return day({ token: body.token }, ui);
  }
  function clean(body, ui) {
    var u = deskUser_(body, ui), today = ymd_(new Date()), b = stay_(text_(body.bookId, 20), today);
    var a = String(body.answer);
    if (!b) throw err_('not_found', 'This guest is not staying today any more: refresh');
    if (a !== 'yes' && a !== 'no' && a !== 'none') throw err_('bad_payload', 'Yes or no');
    note_(a === 'none' ? 'clean_undo' : 'clean_' + a, b, u.name || u.username, today);
    return day({ token: body.token }, ui);
  }
  /** The guest's own page (clean.html): what the link is about, and the answer when one is tapped. */
  function answer(body) {
    var today = ymd_(new Date()), id = text_(body.b, 20), d = String(body.d || '');
    if (!id || !sameKey_(String(body.t || ''), signed_(id, d))) { Utilities.sleep(500); throw err_('bad_link', 'This link is not valid'); }
    if (d !== today) throw err_('expired', 'This link was for another day');
    var b = stay_(id, today);
    if (!b) throw err_('expired', 'This link is no longer valid');
    var a = String(body.answer || '');
    if (a === 'yes' || a === 'no') note_('clean_' + a, b, 'guest', today);
    var c = marks_(today)[id + '|clean'], p = place_(b, unitMap_());
    return { first: String(b.name).split(' ')[0], room: /[a-z]/i.test(String(p.unit)) ? String(p.unit) : p.room, answer: c ? c.answer : null };
  }

  // ---------- cleaning of a stay: the question by the WhatsApp API (owner 10/12) ----------
  function waFrom_() { return String(props_().getProperty('CI_WA_NUMBER') || '').replace(/[^0-9]/g, ''); }
  function yc_(method, path, body) {
    var key = props_().getProperty('WA_YCLOUD_KEY');
    if (!key) throw err_('not_set_up', 'Script property WA_YCLOUD_KEY is missing');
    var opt = { method: method, contentType: 'application/json', headers: { 'X-API-Key': key }, muteHttpExceptions: true };
    if (body) opt.payload = JSON.stringify(body);
    var res = UrlFetchApp.fetch('https://api.ycloud.com/v2' + path, opt), json = null;
    try { json = JSON.parse(res.getContentText() || 'null'); } catch (e) { json = null; }
    return { code: res.getResponseCode(), json: json || {} };
  }
  /** One question to one number; the guest's language, else English (a template not approved in a language). */
  function waSend_(to, lang, first, room, bookId, day) {
    var pay = 'HKC.' + bookId + '.' + day + '.' + signed_(bookId, day);
    function send(code) {
      return yc_('post', '/whatsapp/messages/sendDirectly', { from: '+' + waFrom_(), to: '+' + to, type: 'template',
        template: { name: WA_TEMPLATE, language: { code: code, policy: 'deterministic' }, components: [
          { type: 'body', parameters: [{ type: 'text', text: text_(first, 40) || 'guest' }, { type: 'text', text: text_(room, 40) || 'room' }] },
          { type: 'button', sub_type: 'quick_reply', index: 0, parameters: [{ type: 'payload', payload: pay + '.y' }] },
          { type: 'button', sub_type: 'quick_reply', index: 1, parameters: [{ type: 'payload', payload: pay + '.n' }] }] } });
    }
    var code = WA_LANG[lang] || 'en', r = send(code);
    if ((r.code === 404 || r.code === 422) && code !== 'en') r = send('en');
    var ok = r.code >= 200 && r.code < 300 && r.json.status !== 'failed';
    var why = ok ? '' : String((r.json.error && (r.json.error.message || r.json.error.code)) || r.json.errorMessage || ('HTTP ' + r.code));
    return { ok: ok, error: why };
  }
  /** Trigger, every morning ~9:30: the stays due today that were not asked nor answered get the question. */
  function waMorning() {
    var p = props_();
    if (!p.getProperty('WA_YCLOUD_KEY') || !waFrom_()) return 'Not set up: WA_YCLOUD_KEY and CI_WA_NUMBER are needed';
    var live = p.getProperty('WA_CLEAN_LIVE') === 'yes';
    var today = ymd_(new Date()), due = due_(today);
    if (!due) return 'The Staff App has not sent the rooms due today: nothing sent (the desk asks by hand)';
    var marks = marks_(today), guests = values_(GUESTS, 18), map = unitMap_(), report = [];
    house_(today, true).filter(function (b) { return b.kind === 'stay' && due.indexOf(b.bookId) >= 0; }).forEach(function (b) {
      if (marks[b.bookId + '|ask'] || marks[b.bookId + '|clean'] || marks[b.bookId + '|wafail']) return report.push(b.bookId + ': already asked or answered');
      var ph = phones_(b, guests)[0];
      if (!ph) return report.push(b.bookId + ': no WhatsApp number (the desk asks)');
      var pl = place_(b, map), room = /[a-z]/i.test(String(pl.unit)) ? String(pl.unit) : pl.room;
      if (!live) return report.push(b.bookId + ': TEST MODE, would send to +' + ph.number + ' (' + ph.lang + ')');
      var r = waSend_(ph.number, ph.lang, String(ph.label || b.name).split(' ')[0], room, b.bookId, today);
      note_(r.ok ? 'ask' : 'wa_fail', b, r.ok ? WA_AUTO : ('WhatsApp failed: ' + r.error).slice(0, 120), today);
      report.push(b.bookId + ': ' + (r.ok ? 'sent' : 'FAILED ' + r.error));
    });
    return report.join('\n') || 'No room due today';
  }
  /** The guest tapped Yes / No under the question (the robot passes the button's payload). */
  function waAnswer(body) {
    var secret = props_().getProperty('CI_WA_SECRET');
    if (!secret || !sameKey_(body.secret, secret)) { Utilities.sleep(500); throw err_('forbidden', 'Not allowed'); }
    var m = /^HKC\.([A-Za-z0-9]{1,20})\.(\d{4}-\d\d-\d\d)\.([a-f0-9]{24})\.([yn])$/.exec(String(body.payload || ''));
    if (!m || !sameKey_(m[3], signed_(m[1], m[2]))) throw err_('bad_link', 'Unknown button');
    var answer = m[4] === 'y' ? 'yes' : 'no', today = ymd_(new Date());
    if (m[1] === 'TEST') return { test: true, answer: answer, lang: 'en', first: '' }; // HK_waTest
    var lang = 'en', first = '';
    values_(GUESTS, 18).forEach(function (r) { if (String(r[2]) === m[1] && String(r[12]) === 'checked in' && !first) { first = String(r[4]).split(' ')[0]; lang = WA_LANG[String(r[15])] ? String(r[15]) : 'en'; } });
    if (m[2] !== today) return { expired: true, answer: answer, lang: lang, first: first };
    var b = stay_(m[1], today);
    if (!b) return { expired: true, answer: answer, lang: lang, first: first };
    var c = marks_(today)[m[1] + '|clean'];
    if (!c || c.answer !== answer) note_('clean_' + answer, b, 'guest', today); // a webhook sent twice writes once
    return { answer: answer, lang: lang, first: first || String(b.name).split(' ')[0] };
  }
  /** Editor: makes the template in the 5 languages (Meta approves it, up to 24 h) and tells each one's status. */
  function waTemplates() {
    var from = waFrom_(), nums = yc_('get', '/whatsapp/phoneNumbers?limit=100').json.items || [];
    var mine = nums.filter(function (n) { return String(n.phoneNumber || '').replace(/[^0-9]/g, '') === from; })[0];
    if (!mine) throw err_('not_found', 'The number of CI_WA_NUMBER is not in YCloud');
    var have = {}, out = [];
    (yc_('get', '/whatsapp/templates?filter.wabaId=' + encodeURIComponent(mine.wabaId) + '&filter.name=' + WA_TEMPLATE + '&limit=100').json.items || [])
      .forEach(function (t) { have[t.language] = t.status + (t.reason ? ' (' + t.reason + ')' : ''); });
    Object.keys(WA_TEXT).forEach(function (l) {
      var code = WA_LANG[l], t = WA_TEXT[l];
      if (have[code]) return out.push(code + ': ' + have[code]);
      var r = yc_('post', '/whatsapp/templates', { wabaId: mine.wabaId, name: WA_TEMPLATE, language: code, category: 'UTILITY', components: [
        { type: 'BODY', text: t.body, example: { body_text: [[t.exName, t.exRoom]] } },
        { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: t.yes }, { type: 'QUICK_REPLY', text: t.no }] }] });
      out.push(code + ': ' + (r.code < 300 ? 'sent to Meta, ' + (r.json.status || 'PENDING') : 'REFUSED ' + JSON.stringify(r.json.error || r.json).slice(0, 300)));
    });
    return out.join('\n');
  }
  /** Editor: the question sent to one number (yours), for a fake booking: nothing is written when you tap. */
  function waTest(number, lang) {
    var to = String(number || '').replace(/[^0-9]/g, '');
    if (to.length < 8) throw err_('bad_payload', 'HK_waTest("+33612345678")');
    var r = waSend_(to, lang || 'en', 'Seb', 'Test room', 'TEST', ymd_(new Date()));
    return r.ok ? 'Sent: tap Yes or No on the phone, the robot should answer' : 'FAILED: ' + r.error;
  }
  function waSetup() {
    var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'HK_waMorning'; });
    if (!has) ScriptApp.newTrigger('HK_waMorning').timeBased().atHour(9).nearMinute(30).everyDays(1).inTimezone(tz_()).create();
    return (has ? 'The 9:30 trigger was already there. ' : 'Trigger HK_waMorning installed (every day around 9:30). ') +
      (props_().getProperty('WA_CLEAN_LIVE') === 'yes' ? 'LIVE: messages are sent.' : 'TEST MODE until the script property WA_CLEAN_LIVE = yes.');
  }
  // The template, as sent to Meta (a variable may not start or end the text). {{1}} first name, {{2}} room.
  var WA_TEXT = {
    en: { body: 'Hello {{1}}! 🐰 Today is the cleaning day of your room ({{2}}) at The Rabbit Tree. Would you like us to clean it? We come from 10:00. If you have a room key, please leave it at the reception. With no answer, we will knock before coming in, after 14:00.',
      yes: 'Yes, please', no: 'No, thanks', exName: 'Anna', exRoom: 'Pillow Room' },
    id: { body: 'Halo {{1}}! 🐰 Hari ini jadwal bersih-bersih kamar Anda ({{2}}) di The Rabbit Tree. Apakah kamar Anda mau dibersihkan? Kami datang mulai pukul 10:00. Jika Anda membawa kunci kamar, mohon titipkan di resepsionis. Jika tidak ada jawaban, kami akan mengetuk pintu dulu setelah pukul 14:00.',
      yes: 'Ya, silakan', no: 'Tidak, terima kasih', exName: 'Anna', exRoom: 'Pillow Room' },
    fr: { body: "Bonjour {{1}} ! 🐰 Aujourd'hui, c'est le jour du ménage de votre chambre ({{2}}) au Rabbit Tree. Voulez-vous que nous la nettoyions ? Nous passons à partir de 10 h. Si vous avez une clé de chambre, merci de la laisser à la réception. Sans réponse, nous frapperons avant d'entrer, après 14 h.",
      yes: 'Oui, merci', no: 'Non, merci', exName: 'Anna', exRoom: 'Pillow Room' },
    es: { body: '¡Hola {{1}}! 🐰 Hoy toca la limpieza de tu habitación ({{2}}) en The Rabbit Tree. ¿Quieres que la limpiemos? Pasamos a partir de las 10:00. Si tienes una llave de la habitación, déjala en recepción, por favor. Si no hay respuesta, llamaremos a la puerta antes de entrar, después de las 14:00.',
      yes: 'Sí, por favor', no: 'No, gracias', exName: 'Anna', exRoom: 'Pillow Room' },
    zh: { body: '您好，{{1}}！🐰 今天是您在 The Rabbit Tree 的房间（{{2}}）打扫日。需要我们为您打扫吗？我们 10:00 以后过来。如果您有房间钥匙，请交到前台。如未收到回复，我们会在 14:00 以后先敲门再进入。',
      yes: '好的，请打扫', no: '不用，谢谢', exName: 'Anna', exRoom: 'Pillow Room' },
  };

  // ---------- Staff App ----------
  function feed_(dayStr) {
    var now = new Date(), today = ymd_(now), list = house_(dayStr, false), marks = marks_(dayStr), map = unitMap_(), guests = values_(GUESTS, 18);
    setHere_(dayStr, list);
    var past = dayStr < today, noon = dayStr === today && hour_(now) >= AUTO_OUT_HOUR, needed = neededRooms_(list);
    var out = { date: dayStr, generatedAt: now.toISOString(), checkoutHour: CHECKOUT_HOUR, arrivals: [], departures: [], stays: [], units: rooms_(map) };
    list.forEach(function (b) {
      var p = place_(b, map), x = { bookId: b.bookId, guest: b.name, room: p.room, unit: String(p.unit), guests: b.guests };
      if (b.kind === 'arrival') {
        var i = marks[b.bookId + '|in'];
        x.status = i ? 'checked_in' : 'expected'; x.checkedInAt = i ? iso_(i.at) : null;
        out.arrivals.push(x);
      } else if (b.kind === 'departure') {
        var o = marks[b.bookId + '|out'];
        // owner 02/01/2027: never checked in = nothing for the housekeeping (no late card, no cleaning, no bags) until the
        // desk says the guest stayed (Out); "never came" (noshow) = no_stay for good.
        var none = !o && (marks[b.bookId + '|noshow'] ? 'no_stay' : !everIn_(b, guests) ? 'never_in' : '');
        var auto = !o && !none && (past || (noon && needed[b.bookId]));
        x.status = o ? 'checked_out' : none ? none : auto ? 'checked_out_auto' : 'expected'; x.checkedOutAt = o ? iso_(o.at) : null;
        if (auto && !past) x.packBags = true; // the guest may still have things in the room: pack them, bring them to the reception
        out.departures.push(x);
      } else {
        var c = marks[b.bookId + '|clean'];
        x.since = b.arrival; x.cleaning = c ? c.answer : marks[b.bookId + '|ask'] ? 'asked' : null;
        out.stays.push(x);
      }
    });
    return out;
  }
  function moves(body) {
    var secret = props_().getProperty('HK_FEED_KEY');
    if (!secret || !sameKey_(body.key, secret)) { Utilities.sleep(500); throw err_('forbidden', 'Wrong key'); }
    var d = String(body.date || '').slice(0, 10);
    d = /^\d{4}-\d\d-\d\d$/.test(d) ? d : ymd_(new Date());
    // the Staff App says which stays are due for a cleaning: the desk shows them first (kept 6 h, renewed at each read)
    if (Array.isArray(body.due) && typeof CacheService !== 'undefined') {
      try { CacheService.getScriptCache().put('HK_DUE_' + d, JSON.stringify(body.due.slice(0, 200).map(function (x) { return String(x).slice(0, 20); })), 21600); } catch (e) { /* no cache: no badge */ }
    }
    return feed_(d);
  }
  /** After an In / Out: tell the Staff App at once (it also reads by itself every 2 minutes). Never blocks the desk. */
  function push_(dayStr) {
    // 26/11: no HK_PUSH_KEY = sign with HK_FEED_KEY (the Staff App accepts the key it reads with)
    var url = props_().getProperty('HK_PUSH_URL'), key = props_().getProperty('HK_PUSH_KEY') || props_().getProperty('HK_FEED_KEY');
    if (!url || !key || typeof UrlFetchApp === 'undefined') return;
    try {
      var body = feed_(dayStr); body.key = key;
      UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify(body) });
    } catch (e) { console.error('HK push: ' + e); }
  }

  function setup() {
    sheet_(MOVES, MOVES_HEAD);
    var u = sheet_(UNITS, UNITS_HEAD), added = 0;
    if (u.getLastRow() < 2 && typeof B24 !== 'undefined' && B24.units) {
      var rows = B24.units().map(function (x) { return [x.roomId, x.unitId, safe_(x.room), safe_(x.unit), '', '']; });
      if (rows.length) { u.getRange(2, 1, rows.length, UNITS_HEAD.length).setValues(rows); added = rows.length; }
    }
    var p = props_();
    if (!p.getProperty('HK_FEED_KEY')) p.setProperty('HK_FEED_KEY', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
    return 'CI_Moves and Units ready (' + added + ' unit rows from Beds24). Key for the Staff App: Script Properties > HK_FEED_KEY.';
  }

  function handle(body, ui) {
    var a = String(body.action);
    roots_ = null; moves_ = null; everInTaps_ = null;
    if (a === 'hk_moves') return moves(body);
    if (a === 'hk_late_out') return lateOut(body, ui);
    if (a === 'hk_day') return day(body, ui);
    if (a === 'hk_bills') return bills(body, ui);
    if (a === 'hk_mark') return mark(body, ui);
    if (a === 'hk_ask') return ask(body, ui);
    if (a === 'hk_asked') return asked(body, ui);
    if (a === 'hk_clean') return clean(body, ui);
    if (a === 'hk_answer') return answer(body);
    if (a === 'hk_wa_answer') return waAnswer(body);
    if (a === 'hk_rename') return rename(body, ui);
    throw err_('unknown_action', 'Unknown action');
  }
  /**
   * Check-in › ⋯ › Change name (owner 28/12: a name typed wrong): in Beds24, on the guest's Unpaid lines (room, bar,
   * extras: one bill), and the bar POS renames its open bill (UI_Renames). Then the day as hk_day gives it, fresh.
   */
  function rename(body, ui) {
    var u = deskUser_(body, ui);
    var bookId = String(body.bookId || ''), to = String(body.name || '').replace(/\s+/g, ' ').trim();
    if (!/^\d{5,12}$/.test(bookId)) throw err_('bad_payload', 'Only a guest with a Beds24 booking can be renamed here');
    if (to.length < 2 || to.length > 80 || /^[=+@]/.test(to) || /^Booking \d+$/i.test(to)) throw err_('bad_payload', 'Type the full name as on the passport (2 to 80 letters)');
    if (typeof B24 === 'undefined' || !B24.renameBooking) throw err_('no_beds24', 'Beds24 is not connected');
    var r;
    try { r = B24.renameBooking(bookId, to, (u && (u.name || u.username)) || ''); }
    catch (e) { throw err_(String(e.message) === 'busy' ? 'busy' : 'beds24', String(e.message) === 'busy' ? 'The sync with Beds24 is running: try again in a minute' : e.message); }
    var out = day({ token: body.token, fresh: true }, ui);
    out.renamed = r;
    return out;
  }
  /** From the editor: what the Staff App would get for today, without the guests' names (rooms and statuses only). */
  function check() {
    var f = feed_(ymd_(new Date()));
    function rooms(list) { return list.map(function (x) { return x.room + (x.unit ? ' / ' + x.unit : '') + (x.status ? ' [' + x.status + ']' : ''); }).join(' · ') || 'none'; }
    var beds = {};
    (f.units || []).forEach(function (u) { beds[u.room] = (beds[u.room] || 0) + 1; });
    return 'Arrivals ' + f.arrivals.length + ': ' + rooms(f.arrivals) + '\nDepartures ' + f.departures.length + ': ' + rooms(f.departures) + '\nStays ' + f.stays.length + ': ' + rooms(f.stays) +
      '\nUnits from Beds24 ' + (f.units || []).length + ': ' + (Object.keys(beds).map(function (k) { return k + ' ' + beds[k]; }).join(' · ') || 'none');
  }
  /** Something changed outside an In / Out (a volunteer's last day): the Staff App is told at once. */
  function changed() { push_(ymd_(new Date())); }
  return { handle: handle, houseNames: houseNames, phoneStay: phoneStay, setup: setup, check: check, changed: changed, billsInfo: billsInfo, waMorning: waMorning, waTemplates: waTemplates, waTest: waTest, waSetup: waSetup };
})();

/** Run once from the editor: tabs CI_Moves and Units, and the key the Staff App reads with (HK_FEED_KEY). */
function HK_setup() { var r = HK.setup(); Logger.log(r); return r; }
/** Run from the editor to see today's rooms as the Staff App gets them (no names). */
function HK_check() { var r = HK.check(); Logger.log(r); return r; }

/** Run once from the editor: the trigger that asks the guests by WhatsApp every morning around 9:30 (owner 10/12). */
function HK_waSetup() { var r = HK.waSetup(); Logger.log(r); return r; }
/** Trigger (and editor, to see what it would do): the cleaning question to the stays due today. */
function HK_waMorning() { var r = HK.waMorning(); Logger.log(r); return r; }
/** Editor: makes the WhatsApp template (5 languages) and shows whether Meta approved it. Run again to see the status. */
function HK_waTemplates() { var r = HK.waTemplates(); Logger.log(r); return r; }
/** Editor: HK_waTest('+33…') sends the question to your own phone for a fake booking (nothing written). */
function HK_waTest(number, lang) { var r = HK.waTest(number, lang); Logger.log(r); return r; }
