/**
 * 35.Safe.gs — The reception safe (owner 02/12/2026).
 *
 * Kasbon = advance on salary, given in cash from the reception safe by the person on shift:
 *   - only to the staff of Data activities column K (K2, K5:K30; "Boss" never);
 *   - from the 15th of the month (hostel time), at most 800 000 per person in the calendar month;
 *   - more, or earlier, only with an exception the owner / a manager wrote first (who, how much more, until when, why);
 *   - owner 15/12: the person on shift may give a kasbon to himself (same limits; the line says "to himself");
 *   - what the person still owes (unpaid staff bill, Entries "Unpaid" lines on his name) comes off the limit ONLY when
 *     the Script Property KB_DEBTS = yes. Owner 15/12: good idea, kept for later, OFF for now (the staff are not used to it);
 *   - owner 15/12: paid from the reception safe ("Extern Cash") by anyone; from Seb's main safe ("Main safe" since 25/12,
 *     before "Extern Cash" + "Main safe" in the comment: neither is in the count of the reception safe), from the shift's box ("Cash"), or by
 *     transfer ("Transfer/Others", "Wise") only by Seb or a manager — the staff see them greyed with "ask the boss";
 *   - written as an Expense line of Entries + Entries Manual: C "Staff", D the person, L the amount, N "Extern Cash"
 *     (the safe, not the shift's box), P "Kasbon · given by … [KB-…]" — the payroll (GAJI › Potongan Kasbon) reads
 *     the month's kasbon per person from there;
 *   - the desk prints a receipt that the person signs by hand.
 * Online only: the limit is checked on the sheet at the moment the money is given.
 *
 * Desk (session token):  sf_kasbon_state {token}  ·  sf_kasbon {token, rid, staff, amount, note}
 * Owner / manager:       sf_kasbon_allow {token, staff, amount, until, reason}
 * Tab KB_Allow = the exceptions (kept, never deleted).
 */
var SAFE = (function () {
  var TZ = 'Asia/Singapore';          // hostel time (UTC+8), as the line ids of 30.UI_api.gs
  var FROM_DAY = 15;                  // owner 02/12: kasbon from the 15th
  var CAP = 800000;                   // owner 02/12: at most 800 000 a month per person (default)
  // owner 02/12: Seb or a manager sets the limit in the app (Script Property KB_CAP)
  function cap_() { var v = Number(PropertiesService.getScriptProperties().getProperty('KB_CAP')); return v > 0 ? v : CAP; }
  var TAG = 'Kasbon';                 // first word of the comment of a kasbon line
  var ALLOW = 'KB_Allow';
  var ALLOW_HEAD = ['Written at', 'By', 'Staff', 'Extra amount', 'Valid until', 'Reason', 'Id'];

  var clock_ = function () { return new Date(); };   // tests set another clock (the 15th rule)
  function err_(code, message) { var e = new Error(message || code); e.apiCode = code; return e; }
  function ymd_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
  function month_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM'); }
  function num_(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function lc_(s) { return String(s || '').trim().toLowerCase(); }
  function text_(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max); }
  function amount_(v) {
    var n = Number(String(v).replace(/[^\d]/g, ''));
    if (!(n > 0 && n <= 100000000)) throw err_('bad_amount', 'Enter the amount');
    return Math.round(n);
  }
  function date_(v) {
    var s = String(v || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    return s;
  }
  function manager_(u) { return u.role === 'manager' || u.role === 'admin'; }
  function words_(s) { return lc_(s).split(/[^a-z0-9]+/).filter(function (w) { return w.length > 1; }); }
  /** The giver is the person (all the words of the giver's name are in the staff name): never to himself. */
  function same_(user, staff) {
    var w = words_(user.name), s = words_(staff);
    return w.length > 0 && w.every(function (x) { return s.indexOf(x) >= 0; });
  }

  function allowSheet_() {
    var ss = SpreadsheetApp.getActiveSpreadsheet(), s = ss.getSheetByName(ALLOW);
    if (!s) { s = ss.insertSheet(ALLOW); s.getRange(1, 1, 1, ALLOW_HEAD.length).setValues([ALLOW_HEAD]); s.setFrozenRows(1); }
    return s;
  }
  function allows_() {
    var s = allowSheet_(), n = s.getLastRow();
    if (n < 2) return [];
    return s.getRange(2, 1, n - 1, ALLOW_HEAD.length).getValues().map(function (r) {
      var until = r[4] instanceof Date ? ymd_(r[4]) : date_(r[4]);
      return { at: r[0] instanceof Date ? r[0].toISOString() : String(r[0]), by: String(r[1]), staff: String(r[2]), amount: num_(r[3]),
        until: until, reason: String(r[5]), id: String(r[6]) };
    });
  }

  /** This month's kasbon lines (Entries Manual rows of type Expense whose comment starts with "Kasbon"). */
  function kasbons_(ctx, month) {
    return ctx.manualRows().filter(function (r) {
      return r.type === 'Expense' && /^kasbon\b/i.test(r.comment) && r.day.slice(0, 7) === month;
    });
  }

  /** What each person may still receive now. */
  function state_(ctx, me, now) {
    var today = ymd_(now), month = month_(now), dayNo = Number(today.slice(8));
    var lines = kasbons_(ctx, month), allows = allows_();
    var names = ctx.staff(), debts = {};
    var debtsOn = String(PropertiesService.getScriptProperties().getProperty('KB_DEBTS') || '').toLowerCase() === 'yes';
    var um = debtsOn && ctx.unpaid ? ctx.unpaid(names) : {};
    Object.keys(um).forEach(function (k) { debts[lc_(k)] = um[k]; });
    var staff = names.filter(function (n) { return lc_(n) !== 'boss'; }).map(function (name) {
      var used = lines.filter(function (l) { return lc_(l.obj) === lc_(name); }).reduce(function (s, l) { return s + l.amount; }, 0);
      var owes = Math.max(0, num_(debts[lc_(name)]));
      var mine = allows.filter(function (a) { return lc_(a.staff) === lc_(name) && a.until >= today && a.at.slice(0, 10) <= today; });
      var extra = mine.reduce(function (s, a) { return s + a.amount; }, 0);
      var cap = (dayNo >= FROM_DAY ? cap_() : 0) + extra;
      return { name: name, used: used, owes: owes, extra: extra, left: Math.max(0, cap - used - owes), exceptions: mine, self: same_(me, name) };
    });
    return {
      today: today, month: month, fromDay: FROM_DAY, cap: cap_(), open: dayNo >= FROM_DAY,
      canAllow: manager_(me), staff: staff, pays: pays_(ctx, me), otherPays: manager_(me),
      given: lines.map(function (l) { return { ts: l.ts, day: l.day, name: l.obj, amount: l.amount, by: l.author, comment: l.comment }; })
        .sort(function (a, b) { return a.ts < b.ts ? 1 : -1; })
    };
  }

  /** Ways to pay a kasbon: the safe first, then the other payment types of the sheet (owner 15/12). */
  var SAFE_PAY = 'Extern Cash', MAIN_SAFE = 'Main safe';
  var OTHER_PAYS = ['Cash', 'Transfer/Others', 'Wise'];
  // owner 25/12: the main safe is Seb's alone (role admin): a manager neither sees it nor can use it
  function pays_(ctx, me) {
    var sheet = ctx.payments ? ctx.payments() : [];
    return [SAFE_PAY].concat(me && me.role === 'admin' ? [MAIN_SAFE] : [], OTHER_PAYS.filter(function (p) { return sheet.indexOf(p) >= 0; }));
  }

  function kasbonState(body, ctx) {
    var me = ctx.user(body.token);
    return state_(ctx, me, clock_());
  }

  function kasbon(body, ctx) {
    var me = ctx.user(body.token);
    ctx.cashRight(me);
    var rid = String(body.rid || '');
    if (!/^KB-[\w-]{6,40}$/.test(rid)) throw err_('bad_payload', 'Invalid id');
    var amount = amount_(body.amount), note = text_(body.note, 120);
    var pay = String(body.pay || SAFE_PAY);
    if (pay === MAIN_SAFE && me.role !== 'admin') throw err_('forbidden', 'Main safe: only Seb.');
    if (pays_(ctx, me).indexOf(pay) < 0) throw err_('bad_payload', 'Choose how it is paid');
    if (pay !== SAFE_PAY && !manager_(me)) throw err_('forbidden', 'Only from the reception/bar safe. Cash or transfer: ask the boss (Seb or a manager).');
    return ctx.lock(function () {
      var now = clock_();
      var done = ctx.manualRows().filter(function (r) { return r.comment.indexOf('[' + rid + ']') >= 0; })[0];
      if (done) return { already: true, receipt: receipt_(done), state: state_(ctx, me, now) };
      var st = state_(ctx, me, now);
      var p = st.staff.filter(function (x) { return lc_(x.name) === lc_(body.staff); })[0];
      if (!p) throw err_('bad_staff', 'Choose the person in the list');
      if (amount > p.left) {
        var rp = function (n) { return 'Rp ' + n.toLocaleString('en-US').replace(/,/g, '.'); };
        var why = !st.open && !p.extra ? 'Kasbon only from the ' + FROM_DAY + 'th of the month.'
          : p.name + ' can still receive ' + rp(p.left) + ' this month' +
            (p.used || p.owes ? ' (' + [p.used ? 'already ' + rp(p.used) : '', p.owes ? 'owes ' + rp(p.owes) : ''].filter(String).join(', ') + ')' : '') + '.';
        throw err_('over_limit', why + ' More only with an exception from Seb or a manager.');
      }
      var comment = TAG + ' · given by ' + me.name + (p.self ? ' (to himself)' : '') + (note ? ' · ' + note : '') + ' [' + rid + ']';
      var line = ctx.addExpense({ at: now, sub: 'Staff', obj: p.name, amount: amount, pay: pay, author: me.author, comment: comment });
      var after = state_(ctx, me, now);
      if (p.extra || amount > cap_()) {
        ctx.mail('Kasbon with an exception: ' + p.name + ' Rp ' + amount, 'Given by ' + me.name + ' at ' +
          Utilities.formatDate(now, TZ, 'dd/MM/yyyy HH:mm') + '. This month: Rp ' + (p.used + amount) + '.');
      }
      return { receipt: { day: ymd_(now), at: now.toISOString(), name: p.name, amount: amount, by: me.name, note: note, id: rid, ts: line.ts, pay: pay,
        monthTotal: p.used + amount }, state: after };
    });
  }
  function receipt_(r) {
    return { day: r.day, at: '', name: r.obj, amount: r.amount, by: r.author, note: '', id: (r.comment.match(/\[(KB-[^\]]+)\]/) || [])[1] || '', ts: r.ts };
  }

  function kasbonAllow(body, ctx) {
    var me = ctx.user(body.token);
    if (!manager_(me)) throw err_('forbidden', 'Only Seb or a manager can allow an exception');
    var amount = amount_(body.amount), until = date_(body.until), reason = text_(body.reason, 200);
    var now = clock_(), today = ymd_(now);
    if (!until || until < today) throw err_('bad_until', 'Choose until which day (today or later)');
    if (!reason) throw err_('bad_reason', 'Say why');
    var name = ctx.staff().filter(function (n) { return lc_(n) === lc_(body.staff) && lc_(n) !== 'boss'; })[0];
    if (!name) throw err_('bad_staff', 'Choose the person in the list');
    return ctx.lock(function () {
      var id = 'KA-' + now.getTime().toString(36);
      allowSheet_().appendRow([now, me.name, name, amount, until, reason, id]);
      return { id: id, state: state_(ctx, me, now) };
    });
  }

  // ======================================================================================================
  // Count of the reception safe (owner 02/12): end of the month, sometimes end of the week.
  //   1. The staff count BLIND: every ticket found in the safe (day, kind, amount) and the cash counted.
  //      They never see what the system expects before they send it. The first count is kept for ever.
  //   2. Then the cross-check: every ticket against the lines of the sheet for the same period
  //      (in: shift closings "Cash-out", bar "BAR Cash-out"; out: cash supply not from the main safe, kasbon,
  //      and since 05/12 (owner) every other expense paid "Extern cash" unless its comment says "Main safe"),
  //      with the time, the person and where it came from (bar POS or reception).
  //   3. The staff look for their own mistakes (an envelope left at the back, a ticket written twice…):
  //      they change the tickets / the cash counted (each change is logged) and justify what is left, or not.
  //   4. Finish: what goes to Seb and what is left in the safe (= the start of the next count); the sheet prints,
  //      signed by hand. Seb (or a manager) marks it checked.
  // Tab Safe_Count, one row per count (JSON in some cells).
  // ======================================================================================================
  var COUNT = 'Safe_Count';
  var COUNT_HEAD = ['Id', 'Status', 'From (line id)', 'To (line id)', 'Opening', 'Started by', 'Started at', 'Second person',
    'First count: cash', 'First count: tickets', 'Sent at', 'Cash now', 'Tickets now', 'Notes', 'Changes', 'Given to Seb',
    'Left in the safe', 'Finished at', 'Checked by Seb'];
  var K = { id: 0, status: 1, from: 2, to: 3, opening: 4, by: 5, at: 6, second: 7, firstCash: 8, firstTickets: 9, sentAt: 10,
    cash: 11, tickets: 12, notes: 13, changes: 14, given: 15, left: 16, doneAt: 17, review: 18 };
  var KINDS = { bar: { label: 'Bar money in', sign: 1 }, desk: { label: 'Reception money in (shift closing)', sign: 1 },
    supply: { label: 'Cash supply out', sign: -1 }, kasbon: { label: 'Kasbon out', sign: -1 },
    expense: { label: 'Other expense out', sign: -1 },     // owner 05/12: any other expense paid from the reception safe
    // owner 02/01/2027: a line of the tab Transferts to / from "Coffre réception" (Seb puts a float back, or takes money out):
    // taken as it is, no ticket asked, never typed by the staff
    move_in: { label: 'Transfer in (Transferts tab)', sign: 1, auto: true },
    move_out: { label: 'Transfer out (Transferts tab)', sign: -1, auto: true } };
  var SAFE_ACCOUNT = 'coffre reception', MOVES = 'Transferts';
  var TOL = 5000;                                     // owner 02/01/2027: a difference up to 5 000 = right
  var APP_URL = 'https://sebienbon.github.io/Rabbit-System/';

  function countSheet_() {
    var ss = SpreadsheetApp.getActiveSpreadsheet(), s = ss.getSheetByName(COUNT);
    if (!s) { s = ss.insertSheet(COUNT); s.getRange(1, 1, 1, COUNT_HEAD.length).setValues([COUNT_HEAD]); s.setFrozenRows(1); }
    return s;
  }
  function json_(v, d) { try { return v ? JSON.parse(String(v)) : d; } catch (e) { return d; } }
  function counts_() {
    var s = countSheet_(), n = s.getLastRow();
    if (n < 2) return [];
    return s.getRange(2, 1, n - 1, COUNT_HEAD.length).getValues().map(function (r, i) {
      return { row: i + 2, id: String(r[K.id]), status: String(r[K.status]), from: String(r[K.from]), to: String(r[K.to]), opening: num_(r[K.opening]),
        by: String(r[K.by]), at: String(r[K.at]), second: String(r[K.second]), firstCash: r[K.firstCash] === '' ? null : num_(r[K.firstCash]),
        firstTickets: json_(r[K.firstTickets], []), sentAt: String(r[K.sentAt]), cash: r[K.cash] === '' ? null : num_(r[K.cash]),
        tickets: json_(r[K.tickets], []), notes: json_(r[K.notes], {}), changes: json_(r[K.changes], []),
        given: r[K.given] === '' ? null : num_(r[K.given]), left: r[K.left] === '' ? null : num_(r[K.left]), doneAt: String(r[K.doneAt]),
        review: String(r[K.review]) };
    }).filter(function (c) { return c.id; });
  }
  function save_(c) {
    var row = [];
    row[K.id] = c.id; row[K.status] = c.status; row[K.from] = c.from; row[K.to] = c.to; row[K.opening] = c.opening; row[K.by] = c.by;
    row[K.at] = c.at; row[K.second] = c.second || ''; row[K.firstCash] = c.firstCash == null ? '' : c.firstCash;
    row[K.firstTickets] = c.firstCash == null ? '' : JSON.stringify(c.firstTickets); row[K.sentAt] = c.sentAt || '';
    row[K.cash] = c.cash == null ? '' : c.cash; row[K.tickets] = c.cash == null ? '' : JSON.stringify(c.tickets);
    row[K.notes] = JSON.stringify(c.notes || {}); row[K.changes] = JSON.stringify(c.changes || []);
    row[K.given] = c.given == null ? '' : c.given; row[K.left] = c.left == null ? '' : c.left; row[K.doneAt] = c.doneAt || ''; row[K.review] = c.review || '';
    var s = countSheet_(), r = c.row || s.getLastRow() + 1;
    s.getRange(r, 1, 1, COUNT_HEAD.length).setNumberFormat('@');
    s.getRange(r, 1, 1, COUNT_HEAD.length).setValues([row.map(function (v) { return typeof v === 'number' ? String(v) : v; })]);
    c.row = r;
  }
  var tsDay_ = function (ts) { return ts.slice(0, 4) + '-' + ts.slice(4, 6) + '-' + ts.slice(6, 8); };
  var tsTime_ = function (ts) { return ts.slice(8, 10) + ':' + ts.slice(10, 12); };
  function dayDiff_(a, b) { return Math.round(Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000); }

  /** The lines of the sheet that moved money in / out of the reception safe in (from, to]. */
  function safeLines_(ctx, from, to) {
    var people = ctx.people();
    var nameOf = function (a) {
      var x = people.filter(function (p) { return lc_(p.author) === lc_(a) || p.username === lc_(a); })[0];
      return x ? x.name : String(a || '');
    };
    var out = [];
    ctx.manualRows().forEach(function (r) {
      var ts = r.ts;
      if (!/^\d{17}$/.test(ts) || ts <= from || ts > to || !(r.amount > 0)) return;
      var kind = '', who = nameOf(r.author), source = 'Reception', what = '';
      if (r.type === 'BAR Cash-out') {
        kind = 'bar';
        var m = r.comment.match(/service #(\d+)/), by = r.comment.match(/taken out by ([^·]+)/);
        if (m) { source = 'Bar POS'; what = 'service #' + m[1] + (by ? ', taken out' : ', closing'); if (by) who = by[1].trim(); else who = 'Bar POS'; }
        else what = 'bar cash-out written at the reception';
      } else if (r.type === 'Cash-out') { kind = 'desk'; what = 'shift closing'; }
      else if (r.type === 'Expense' && /^kasbon\b/i.test(r.comment) && /^extern cash$/i.test(r.pay) && !/main safe/i.test(r.comment)) {
        kind = 'kasbon'; what = 'kasbon to ' + r.obj; var g = r.comment.match(/given by ([^·\[]+)/); if (g) who = g[1].trim();
      } else if (r.type === 'Expense' && r.obj === 'Cash Supply' && /extern cash/i.test(r.pay) && !/main safe/i.test(r.comment)) { kind = 'supply'; what = 'cash supply'; }
      else if (r.type === 'Expense' && /extern cash/i.test(r.pay) && !/main safe/i.test(r.comment)) {
        kind = 'expense'; what = (r.obj || 'expense') + (r.comment ? ' (' + r.comment.slice(0, 40) + ')' : '');   // owner 05/12
      }
      if (!kind) return;
      out.push({ ts: ts, day: tsDay_(ts), time: tsTime_(ts), kind: kind, amount: r.amount, who: who, source: source, what: what });
    });
    moves_(ctx).forEach(function (m) { if (m.ts > from && m.ts <= to) out.push(m); });
    return out.sort(function (a, b) { return a.ts < b.ts ? -1 : 1; });
  }

  /** Lines of the tab Transferts (Date | From | To | Amount out | Amount received | Note | By) touching the reception safe.
   *  A date with no time = the end of that day (Seb puts a float back after a count). */
  function acc_(s) { return lc_(s).normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function moves_(ctx) {
    var sh = ctx.movesSheet ? ctx.movesSheet() : SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MOVES);
    var n = sh ? sh.getLastRow() : 0;
    if (n < 2) return [];
    var out = [];
    sh.getRange(2, 1, n - 1, 7).getValues().forEach(function (r, i) {
      var d = r[0], tin = acc_(r[2]) === SAFE_ACCOUNT, tout = acc_(r[1]) === SAFE_ACCOUNT;
      if (tin === tout) return;                                   // not this safe (or from the safe to itself)
      var amount = tin ? (num_(r[4]) || num_(r[3])) : (num_(r[3]) || num_(r[4]));
      if (!(amount > 0)) return;
      var ts;
      if (d instanceof Date && !isNaN(d.getTime())) {
        var hm = Utilities.formatDate(d, TZ, 'HHmmss');
        ts = hm === '000000' ? Utilities.formatDate(d, TZ, 'yyyyMMdd') + '235959' + ('00' + (i % 1000)).slice(-3) : Utilities.formatDate(d, TZ, 'yyyyMMddHHmmss') + '000';
      } else {
        var m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) return;
        ts = m[1] + m[2] + m[3] + '235959' + ('00' + (i % 1000)).slice(-3);
      }
      out.push({ ts: ts, day: tsDay_(ts), time: tsTime_(ts), kind: tin ? 'move_in' : 'move_out', amount: amount,
        who: String(r[6] || 'Seb'), source: 'Transferts tab', what: (tin ? 'from ' + String(r[1]) : 'to ' + String(r[2])) + (r[5] ? ' (' + text_(r[5], 40) + ')' : '') });
    });
    return out;
  }

  // owner 02/01/2027: money put IN the safe (bar cash-outs, shift closings) is already recorded by the reception / the bar POS:
  // from a count started on 02/01/2027 the staff type only the tickets of money taken OUT, and the lines IN are taken as they are.
  var IN_FROM = '2027-01-01T16:00:00.000Z';         // 02/01/2027 00:00 hostel time
  function outOnly_(c) { return String(c.at || '') >= IN_FROM; }

  /** Tickets against lines: matched, amounts that differ, lines with no ticket, tickets with nothing behind. */
  function check_(c, lines) {
    var allLines = lines;
    var tickets = (c.tickets || []).map(function (t) { return { id: String(t.id), day: String(t.day), kind: String(t.kind), amount: num_(t.amount) }; })
      .filter(function (t) { return !(KINDS[t.kind] && KINDS[t.kind].auto); });
    lines = lines.filter(function (l) { return !KINDS[l.kind].auto; });
    if (outOnly_(c)) {
      tickets = tickets.filter(function (t) { return KINDS[t.kind] && KINDS[t.kind].sign < 0; });
      lines = lines.filter(function (l) { return KINDS[l.kind].sign < 0; });
    }
    var usedT = {}, usedL = {}, gaps = [];
    var pass = function (maxDays, sameAmount) {
      lines.forEach(function (l) {
        if (usedL[l.ts]) return;
        var best = null;
        tickets.forEach(function (t) {
          if (usedT[t.id] || t.kind !== l.kind || dayDiff_(t.day, l.day) > maxDays) return;
          if (sameAmount && t.amount !== l.amount) return;
          var score = dayDiff_(t.day, l.day) * 1e12 + Math.abs(t.amount - l.amount);
          if (!best || score < best.score) best = { t: t, score: score };
        });
        if (best) {
          usedT[best.t.id] = usedL[l.ts] = true;
          if (!sameAmount) gaps.push({ key: 'D:' + l.ts + ':' + best.t.id, type: 'differ', kind: l.kind, day: l.day, line: l, ticket: best.t, diff: best.t.amount - l.amount });
        }
      });
    };
    pass(0, true); pass(1, true); pass(0, false);
    lines.forEach(function (l) { if (!usedL[l.ts]) gaps.push({ key: 'S:' + l.ts, type: 'no_ticket', kind: l.kind, day: l.day, line: l, diff: -KINDS[l.kind].sign * l.amount }); });
    tickets.forEach(function (t) { if (!usedT[t.id]) gaps.push({ key: 'T:' + t.id, type: 'no_line', kind: t.kind, day: t.day, ticket: t, diff: KINDS[t.kind] ? KINDS[t.kind].sign * t.amount : 0 }); });
    var sum = function (list, k) { return list.filter(function (x) { return x.kind === k; }).reduce(function (s, x) { return s + x.amount; }, 0); };
    var moved = sum(allLines, 'move_in') - sum(allLines, 'move_out');
    var expected = c.opening + moved + sum(allLines, 'bar') + sum(allLines, 'desk') - sum(allLines, 'supply') - sum(allLines, 'kasbon') - sum(allLines, 'expense');
    var inT = outOnly_(c) ? sum(allLines, 'bar') + sum(allLines, 'desk') : sum(tickets, 'bar') + sum(tickets, 'desk');
    var byTickets = c.opening + moved + inT - sum(tickets, 'supply') - sum(tickets, 'kasbon') - sum(tickets, 'expense');
    var cash = c.cash == null ? 0 : c.cash;
    if (cash !== expected) gaps.push({ key: 'M', type: 'money', kind: '', day: '', diff: cash - expected, expected: expected, counted: cash });
    gaps.sort(function (a, b) { return (a.day || '9') < (b.day || '9') ? -1 : (a.day || '9') > (b.day || '9') ? 1 : 0; });
    gaps.forEach(function (g) { g.note = (c.notes || {})[g.key] || ''; });
    var matchedL = {};
    gaps.forEach(function (g) { if (g.line && g.type === 'no_ticket') matchedL[g.line.ts] = 'none'; });
    return { gaps: gaps, expected: expected, byTickets: byTickets, counted: cash, lines: lines.length, tickets: tickets.length, outOnly: outOnly_(c),
      noTicket: Object.keys(matchedL),
      unjustified: gaps.filter(function (g) { return !g.note; }).length };
  }

  function view_(ctx, me, c, now) {
    var v = { id: c.id, status: c.status, from: c.from, to: c.to, opening: c.opening, by: c.by, at: c.at, second: c.second, sentAt: c.sentAt,
      doneAt: c.doneAt, given: c.given, left: c.left, review: c.review };
    if (c.status === 'counting') return v;            // blind: nothing of the system before it is sent
    var lines = safeLines_(ctx, c.from, c.to);
    v.firstCash = c.firstCash; v.firstTickets = c.firstTickets; v.cash = c.cash; v.tickets = c.tickets; v.notes = c.notes; v.changes = c.changes;
    v.check = check_(c, lines);
    v.first = check_({ opening: c.opening, tickets: c.firstTickets, cash: c.firstCash, notes: {}, at: c.at }, lines);
    v.lines = lines;
    return v;
  }

  function tickets_(list) {
    if (!Array.isArray(list) || list.length > 500) throw err_('bad_payload', 'Invalid tickets');
    var ids = {};
    return list.map(function (t) {
      var id = String(t.id || ''), day = date_(t.day), kind = String(t.kind || ''), amount = Math.round(Number(t.amount));
      if (!/^t[\w-]{1,30}$/.test(id) || ids[id]) throw err_('bad_payload', 'Invalid ticket id');
      ids[id] = true;
      if (!day) throw err_('bad_ticket', 'Each ticket needs its date');
      if (!KINDS[kind] || KINDS[kind].auto) throw err_('bad_ticket', 'Each ticket needs its kind');
      if (!(amount > 0 && amount <= 100000000)) throw err_('bad_ticket', 'Each ticket needs its amount');
      return { id: id, day: day, kind: kind, amount: amount };
    });
  }
  function cash_(v) {
    var n = Math.round(Number(String(v == null ? '' : v).replace(/[^\d]/g, '')));
    if (String(v == null ? '' : v).replace(/[^\d]/g, '') === '' || !(n >= 0 && n <= 1000000000)) throw err_('bad_amount', 'Enter the cash counted in the safe');
    return n;
  }
  function open_() { return counts_().filter(function (c) { return c.status === 'counting' || c.status === 'checking'; })[0] || null; }
  function find_(id) {
    var c = counts_().filter(function (x) { return x.id === String(id || ''); })[0];
    if (!c) throw err_('not_found', 'This count is not in the sheet');
    return c;
  }
  function stamp_(me, now) { return me.name + ' · ' + Utilities.formatDate(now, TZ, 'dd/MM/yyyy HH:mm'); }

  /** Start of the very first count: the day chosen (yyyy-mm-dd) at 00:00, else the 1st of this month (of last month until the 10th). */
  function firstDay_(now) {
    var t = ymd_(now), y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7));
    if (Number(t.slice(8)) <= 10) { m -= 1; if (!m) { m = 12; y -= 1; } }
    return y + '-' + (m < 10 ? '0' : '') + m + '-01';
  }
  function firstFrom_(ctx, now, day) {
    var d = date_(day) || firstDay_(now);
    return ctx.tsOf(new Date(Date.parse(d + 'T00:00:00+08:00') - 1));
  }

  function countState(body, ctx) {
    var me = ctx.user(body.token), now = clock_(), all = counts_();
    var cur = open_();
    var last = all.filter(function (c) { return c.status === 'done' || c.status === 'checked'; }).slice(-1)[0] || null;
    var out = {
      today: ymd_(now), canReview: manager_(me), kinds: Object.keys(KINDS).filter(function (k) { return !KINDS[k].auto; }).map(function (k) { return { id: k, label: KINDS[k].label, sign: KINDS[k].sign }; }),
      current: cur ? view_(ctx, me, cur, now) : null,
      next: cur ? null : { from: last ? last.to : firstFrom_(ctx, now, ''), opening: last ? (last.left || 0) : 0, first: !last,
        fromDay: last ? tsDay_(last.to) : firstDay_(now) },
      history: all.filter(function (c) { return c.status === 'done' || c.status === 'checked'; }).slice(-12).reverse().map(function (c) {
        var lines = manager_(me) ? safeLines_(ctx, c.from, c.to) : null;
        var ch = lines ? check_(c, lines) : null;
        return { id: c.id, from: c.from, to: c.to, by: c.by, second: c.second, doneAt: c.doneAt, counted: c.cash, given: c.given, left: c.left,
          status: c.status, review: c.review, gaps: ch ? ch.gaps.length : null, unjustified: ch ? ch.unjustified : null,
          firstOk: ch ? check_({ opening: c.opening, tickets: c.firstTickets, cash: c.firstCash, notes: {} }, lines).gaps.length === 0 : null };
      })
    };
    return out;
  }

  function countStart(body, ctx) {
    var me = ctx.user(body.token);
    return ctx.lock(function () {
      var now = clock_(), cur = open_();
      if (cur) return { already: true, state: countState(body, ctx) };
      var st = countState(body, ctx);
      var opening = st.next.opening, from = st.next.from;
      if (st.next.first) {
        if (body.from) { if (!date_(body.from) || body.from > ymd_(now)) throw err_('bad_from', 'Choose the first day of the period'); from = firstFrom_(ctx, now, body.from); }
        if (manager_(me) && body.opening != null && String(body.opening) !== '') opening = cash_(body.opening);
      }
      var second = text_(body.second, 60);   // owner 02/12: two is the rule, but alone is allowed (opening, one receptionist)
      var c = { id: 'SC-' + now.getTime().toString(36), status: 'counting', from: from, to: ctx.tsOf(now), opening: opening, by: me.name,
        at: now.toISOString(), second: second, firstCash: null, firstTickets: [], cash: null, tickets: [], notes: {}, changes: [] };
      save_(c);
      return { state: countState(body, ctx) };
    });
  }

  function countSend(body, ctx) {
    var me = ctx.user(body.token);
    var tickets = tickets_(body.tickets), cash = cash_(body.cash);
    return ctx.lock(function () {
      var now = clock_(), c = find_(body.id);
      if (c.status !== 'counting') return { already: true, state: countState(body, ctx) };
      c.firstTickets = tickets; c.firstCash = cash; c.tickets = tickets; c.cash = cash; c.sentAt = now.toISOString();
      c.second = text_(body.second, 60) || c.second; c.status = 'checking';
      c.changes = [{ at: now.toISOString(), by: me.name, what: 'First count sent: ' + tickets.length + ' tickets, cash ' + cash }];
      save_(c);
      return { state: countState(body, ctx) };
    });
  }

  /** The staff fix their count (tickets / cash) and justify what is left; every change is logged. */
  function countFix(body, ctx) {
    var me = ctx.user(body.token);
    return ctx.lock(function () {
      var now = clock_(), c = find_(body.id);
      if (c.status !== 'checking') throw err_('closed', 'This count is finished');
      var what = [];
      if (body.tickets !== undefined) {
        var t = tickets_(body.tickets), before = {};
        c.tickets.forEach(function (x) { before[x.id] = x; });
        t.forEach(function (x) {
          var b = before[x.id];
          if (!b) what.push('ticket added: ' + x.day + ' ' + x.kind + ' ' + x.amount);
          else if (b.day !== x.day || b.kind !== x.kind || b.amount !== x.amount) what.push('ticket changed: ' + b.day + ' ' + b.kind + ' ' + b.amount + ' → ' + x.day + ' ' + x.kind + ' ' + x.amount);
          delete before[x.id];
        });
        Object.keys(before).forEach(function (id) { var b = before[id]; what.push('ticket removed: ' + b.day + ' ' + b.kind + ' ' + b.amount); });
        c.tickets = t;
      }
      if (body.cash !== undefined) { var cash = cash_(body.cash); if (cash !== c.cash) what.push('cash counted again: ' + c.cash + ' → ' + cash); c.cash = cash; }
      if (body.notes) {
        Object.keys(body.notes).slice(0, 300).forEach(function (k) {
          var n = text_(body.notes[k], 300), old = c.notes[k] || '';
          if (n === old) return;
          if (n) c.notes[k] = n; else delete c.notes[k];
          what.push((n ? 'justified ' : 'justification removed ') + k + (n ? ': ' + n : ''));
        });
      }
      if (what.length) { c.changes.push({ at: now.toISOString(), by: me.name, what: what.join(' · ') }); save_(c); }
      return { state: countState(body, ctx) };
    });
  }

  function countFinish(body, ctx) {
    var me = ctx.user(body.token);
    return ctx.lock(function () {
      var now = clock_(), c = find_(body.id);
      if (c.status !== 'checking') return { already: true, state: countState(body, ctx), id: c.id };
      var given = cash_(body.given);
      if (given > c.cash) throw err_('bad_amount', 'Not more than the cash counted (' + c.cash + ')');
      c.given = given; c.left = c.cash - given; c.doneAt = now.toISOString(); c.status = 'done';
      c.changes.push({ at: now.toISOString(), by: me.name, what: 'Finished: ' + given + ' to Seb, ' + c.left + ' left in the safe' });
      save_(c);
      var ch = check_(c, safeLines_(ctx, c.from, c.to));
      // owner 02/01/2027: a short mail after EVERY count: right (difference up to 5 000) or wrong, and a link that opens the count
      var diff = c.cash - ch.expected, right = Math.abs(diff) <= TOL;
      var rp = function (n) { return (n < 0 ? '-' : '') + 'Rp ' + Math.abs(n).toLocaleString('en-US').replace(/,/g, '.'); };
      ctx.mail('Safe count ' + (right ? 'RIGHT' : 'WRONG') + ' (' + (diff > 0 ? '+' : '') + rp(diff) + ')' + (ch.unjustified ? ', ' + ch.unjustified + ' not explained' : ''),
        (right ? 'RIGHT' : 'WRONG') + ': cash counted ' + rp(c.cash) + ', expected ' + rp(ch.expected) + ', difference ' + (diff > 0 ? '+' : '') + rp(diff) + '.\n' +
        'Counted by ' + c.by + (c.second ? ' and ' + c.second : '') + '. Given to Seb ' + rp(given) + ', left in the safe ' + rp(c.left) + '.\n' +
        ch.gaps.length + ' difference(s), ' + ch.unjustified + ' not explained.\n\nOpen it and mark it checked: ' + APP_URL + '#safe');
      return { state: countState(body, ctx), id: c.id };
    });
  }

  function countGet(body, ctx) {
    var me = ctx.user(body.token), c = find_(body.id);
    if (c.status === 'counting') throw err_('blind', 'Not sent yet');
    return { count: view_(ctx, me, c, clock_()) };
  }

  function countReview(body, ctx) {
    var me = ctx.user(body.token);
    if (!manager_(me)) throw err_('forbidden', 'Only Seb or a manager');
    return ctx.lock(function () {
      var now = clock_(), c = find_(body.id);
      if (c.status !== 'done' && c.status !== 'checked') throw err_('closed', 'Finish the count first');
      // owner 02/01/2027: checking a count also confirms what is left in the safe now
      var conf = '';
      if (body.left != null && body.left !== '') {
        var lf = num_(body.left);
        if (!/\d/.test(String(body.left)) || !(lf >= 0)) throw err_('bad_amount', 'Left in the safe: a number (0 if empty)');
        var counted = num_(c.left);
        conf = ' · left in the safe confirmed Rp ' + lf + (lf === counted ? '' : ' (NOT the ' + counted + ' left at the count)');
      }
      c.status = 'checked'; c.review = stamp_(me, now) + conf + (text_(body.comment, 300) ? ' · ' + text_(body.comment, 300) : '');
      save_(c);
      return { state: countState(body, ctx) };
    });
  }

  /** Seb or a manager changes the monthly limit per person. */
  function kasbonCap(body, ctx) {
    var me = ctx.user(body.token);
    if (!manager_(me)) throw err_('forbidden', 'Only Seb or a manager can change the limit');
    var v = amount_(body.cap);
    PropertiesService.getScriptProperties().setProperty('KB_CAP', String(v));
    ctx.mail('Kasbon limit changed to Rp ' + v, 'Changed by ' + me.name + '. Before: Rp ' + (Number(body.before) || '') + '.');
    return { state: state_(ctx, me, clock_()) };
  }

  var DESK = { sf_kasbon_state: kasbonState, sf_kasbon: kasbon, sf_kasbon_allow: kasbonAllow, sf_kasbon_cap: kasbonCap,
    sf_count_state: countState, sf_count_start: countStart, sf_count_send: countSend, sf_count_fix: countFix,
    sf_count_finish: countFinish, sf_count_get: countGet, sf_count_review: countReview };
  function handle(body, ctx) {
    var fn = DESK[body.action];
    if (!fn) throw err_('unknown_action', 'Unknown action');
    return fn(body, ctx);
  }
  return { handle: handle, CAP: CAP, FROM_DAY: FROM_DAY, _clock: function (f) { clock_ = f; }, _inFrom: function (v) { IN_FROM = v; } };
})();
