/**
 * 35.Safe.gs — The reception safe (owner 02/12/2026).
 *
 * Kasbon = advance on salary, given in cash from the reception safe by the person on shift:
 *   - only to the staff of Data activities column K (K2, K5:K30; "Boss" never);
 *   - from the 15th of the month (hostel time), at most 800 000 per person in the calendar month;
 *   - more, or earlier, only with an exception the owner / a manager wrote first (who, how much more, until when, why);
 *   - nobody gives a kasbon to himself;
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
  var CAP = 800000;                   // owner 02/12: at most 800 000 a month per person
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
    var staff = ctx.staff().filter(function (n) { return lc_(n) !== 'boss'; }).map(function (name) {
      var used = lines.filter(function (l) { return lc_(l.obj) === lc_(name); }).reduce(function (s, l) { return s + l.amount; }, 0);
      var mine = allows.filter(function (a) { return lc_(a.staff) === lc_(name) && a.until >= today && a.at.slice(0, 10) <= today; });
      var extra = mine.reduce(function (s, a) { return s + a.amount; }, 0);
      var cap = (dayNo >= FROM_DAY ? CAP : 0) + extra;
      return { name: name, used: used, extra: extra, left: Math.max(0, cap - used), exceptions: mine, self: same_(me, name) };
    });
    return {
      today: today, month: month, fromDay: FROM_DAY, cap: CAP, open: dayNo >= FROM_DAY,
      canAllow: manager_(me), staff: staff,
      given: lines.map(function (l) { return { ts: l.ts, day: l.day, name: l.obj, amount: l.amount, by: l.author, comment: l.comment }; })
        .sort(function (a, b) { return a.ts < b.ts ? 1 : -1; })
    };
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
    return ctx.lock(function () {
      var now = clock_();
      var done = ctx.manualRows().filter(function (r) { return r.comment.indexOf('[' + rid + ']') >= 0; })[0];
      if (done) return { already: true, receipt: receipt_(done), state: state_(ctx, me, now) };
      var st = state_(ctx, me, now);
      var p = st.staff.filter(function (x) { return lc_(x.name) === lc_(body.staff); })[0];
      if (!p) throw err_('bad_staff', 'Choose the person in the list');
      if (p.self) throw err_('self', 'Nobody gives a kasbon to himself: ask a colleague or a manager');
      if (amount > p.left) {
        var why = !st.open && !p.extra ? 'Kasbon only from the ' + FROM_DAY + 'th of the month.'
          : p.name + ' can still receive Rp ' + p.left.toLocaleString('en-US').replace(/,/g, '.') + ' this month' +
            (p.used ? ' (already Rp ' + p.used.toLocaleString('en-US').replace(/,/g, '.') + ')' : '') + '.';
        throw err_('over_limit', why + ' More only with an exception from Seb or a manager.');
      }
      var comment = TAG + ' · given by ' + me.name + (note ? ' · ' + note : '') + ' [' + rid + ']';
      var line = ctx.addExpense({ at: now, sub: 'Staff', obj: p.name, amount: amount, pay: 'Extern Cash', author: me.author, comment: comment });
      var after = state_(ctx, me, now);
      if (p.extra || amount > CAP) {
        ctx.mail('Kasbon with an exception: ' + p.name + ' Rp ' + amount, 'Given by ' + me.name + ' at ' +
          Utilities.formatDate(now, TZ, 'dd/MM/yyyy HH:mm') + '. This month: Rp ' + (p.used + amount) + '.');
      }
      return { receipt: { day: ymd_(now), at: now.toISOString(), name: p.name, amount: amount, by: me.name, note: note, id: rid, ts: line.ts,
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

  var DESK = { sf_kasbon_state: kasbonState, sf_kasbon: kasbon, sf_kasbon_allow: kasbonAllow };
  function handle(body, ctx) {
    var fn = DESK[body.action];
    if (!fn) throw err_('unknown_action', 'Unknown action');
    return fn(body, ctx);
  }
  return { handle: handle, CAP: CAP, FROM_DAY: FROM_DAY, _clock: function (f) { clock_ = f; } };
})();
