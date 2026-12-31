/**
 * 36.MonthEnd.gs — The month-end tasks of the reception (owner 08/12/2026).
 *
 * Replaces the paper list of the Counting tab and its photo on WhatsApp. Every reception account sees a banner at the
 * top of the app:
 *   - the day before the last day: a quiet line ("you can already start");
 *   - the last day of the month (28 / 29 in February): ORANGE, the four tasks of the last day;
 *   - the 1st: ORANGE for the count of the safe (at the shift handover, ~14:00), RED if a task of the last day is still
 *     not ticked;
 *   - from the 2nd: RED as long as one task of the month is not ticked (it stays until everything is ticked).
 * A click opens the list; each task is ticked with the name of the person and the time (tab UI_MonthEnd, one row per
 * tick, never deleted; "Undo" writes the time in column G). The safe count ticks itself when a count of the safe is
 * finished from the last day of the month on (tab Safe_Count of 35.Safe.gs).
 * The 2nd at ~08:00 (trigger installed by ME_setup), Seb gets an e-mail: done / by whom / what is missing.
 *
 * Desk (session token):  me_state {token}  ·  me_tick {token, month, task, note}  ·  me_undo {token, month, task}
 * Every pull carries the same state (pull.monthEnd), so the banner also shows without Internet.
 * Retired from the paper list (owner 08/12): Month close up (automatic, 7.monthClose), Bill bar staff (the POS),
 * Presence cek (the staff app), Money collect sheet (= the safe count).
 */
var MONTHEND = (function () {
  var TZ = 'Asia/Singapore';              // hostel time (UTC+8), as 35.Safe.gs
  var SHEET = 'UI_MonthEnd';
  var HEAD = ['Month', 'Task', 'Done at', 'Username', 'Name', 'Note', 'Undone at'];
  var FIRST_MONTH = '2026-12';             // first month closed with the app; earlier months: no banner
  var SAFE_SHEET = 'Safe_Count';           // 35.Safe.gs: B status, R finished at (ISO)
  var OWNER_MAIL = 'sebien.legoff@gmail.com';
  // Order = order on the screen. due: 'last' = the last day of the month (the day before is accepted), 'first' = the 1st.
  // each: every receptionist does it for himself (the task counts as done at the first tick, the others are listed).
  var TASKS = [
    { key: 'unpaid', due: 'last', title: 'Unpaid guests (rooms and bar)' },
    { key: 'beds24', due: 'last', title: 'Beds24 check (Custom report)' },
    { key: 'commissions', due: 'last', title: 'Commissions: my sales are in my name', each: true },
    { key: 'partners', due: 'last', title: 'Partner bills' },
    { key: 'safe', due: 'first', title: 'Count of the safe' }
  ];

  var clock_ = function () { return new Date(); };   // tests set another clock
  function err_(code, message) { var e = new Error(message || code); e.apiCode = code; return e; }
  function ymd_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
  function text_(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max); }
  /** Number of days of the month 'yyyy-MM' (February: 28 or 29). */
  function daysIn_(month) { var y = +month.slice(0, 4), m = +month.slice(5, 7); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function prevMonth_(month) { var y = +month.slice(0, 4), m = +month.slice(5, 7) - 1; if (!m) { m = 12; y--; } return y + '-' + ('0' + m).slice(-2); }
  function nextMonth_(month) { var y = +month.slice(0, 4), m = +month.slice(5, 7) + 1; if (m > 12) { m = 1; y++; } return y + '-' + ('0' + m).slice(-2); }
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function label_(month) { return MONTHS[+month.slice(5, 7) - 1] + ' ' + month.slice(0, 4); }

  /**
   * Which month is being closed today, and where we are:
   *   'early' = the day before the last day, 'last' = the last day, 'first' = the 1st of the next month, 'after' = later.
   */
  function when_(now) {
    var today = ymd_(now), month = today.slice(0, 7), day = +today.slice(8), n = daysIn_(month);
    if (day === n) return { month: month, phase: 'last', today: today };
    if (day === n - 1) return { month: month, phase: 'early', today: today };
    return { month: prevMonth_(month), phase: day === 1 ? 'first' : 'after', today: today };
  }

  function sheet_() {
    var ss = SpreadsheetApp.getActiveSpreadsheet(), s = ss.getSheetByName(SHEET);
    if (!s) {
      s = ss.insertSheet(SHEET);
      s.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold');
      s.setFrozenRows(1);
      s.getRange('A:G').setNumberFormat('@');   // a month like 2026-12 must stay text
    }
    return s;
  }
  function rows_(month) {
    var s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET);
    if (!s || s.getLastRow() < 2) return [];
    return s.getRange(2, 1, s.getLastRow() - 1, HEAD.length).getValues().map(function (r, i) {
      // owner 31/12: Sheets turned the month written as "2026-12" into a date (the ticks of December were invisible,
      // the desk pressed Done again and again): a date is read back as its month.
      var mo = r[0] instanceof Date ? Utilities.formatDate(r[0], TZ, 'yyyy-MM') : String(r[0]).replace(/^'/, '');
      return { row: i + 2, month: mo, task: String(r[1]), at: String(r[2]), username: String(r[3]), name: String(r[4]),
        note: String(r[5]), undone: String(r[6]) };
    }).filter(function (r) { return r.month === month && !r.undone; });
  }
  /** A count of the safe finished (done / checked) on or after the last day of the month: the safe task is done. */
  function safeCount_(month) {
    var s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SAFE_SHEET);
    if (!s || s.getLastRow() < 2) return null;
    var from = month + '-' + ('0' + daysIn_(month)).slice(-2), found = null;
    s.getRange(2, 1, s.getLastRow() - 1, 18).getValues().forEach(function (r) {
      var st = String(r[1]), at = String(r[17]);
      if ((st !== 'done' && st !== 'checked') || !at) return;
      var d = new Date(at);
      if (isNaN(d.getTime()) || ymd_(d) < from) return;
      if (!found || at < found.at) found = { at: d.toISOString(), name: String(r[5]) + (String(r[7]) ? ' + ' + String(r[7]) : '') };
    });
    return found;
  }

  /** The state of a month's tasks; `forMonth` reads another month (the e-mail of the 2nd). */
  function state_(now, forMonth) {
    var w = when_(now), month = forMonth || w.month, rows = rows_(month), safe = safeCount_(month);
    var tasks = TASKS.map(function (t) {
      var seen = {};
      var ticks = rows.filter(function (r) { if (r.task !== t.key || seen[r.username]) return false; seen[r.username] = 1; return true; }).map(function (r) {
        return { username: r.username, name: r.name, at: r.at, note: r.note };
      });
      var done = ticks[0] || null;
      if (t.key === 'safe' && safe && !done) done = { username: '', name: safe.name, at: safe.at, note: 'Count of the safe finished in the app', auto: true };
      return { key: t.key, due: t.due, title: t.title, each: !!t.each, done: done, ticks: ticks };
    });
    var lastLeft = tasks.filter(function (t) { return t.due === 'last' && !t.done; }).length;
    var firstLeft = tasks.filter(function (t) { return t.due === 'first' && !t.done; }).length;
    // The banner: what the desk must see now.
    var tone = '', w2 = forMonth ? { phase: 'after' } : w;
    if (month < FIRST_MONTH) tone = '';   // before the tasks existed in the app (owner 08/12: November showed red)
    else if (w2.phase === 'early') tone = lastLeft ? 'soon' : '';
    else if (w2.phase === 'last') tone = lastLeft ? 'orange' : '';
    else if (w2.phase === 'first') tone = lastLeft ? 'red' : firstLeft ? 'orange' : '';
    else tone = lastLeft + firstLeft ? 'red' : '';
    return { month: month, label: label_(month), lastDay: month + '-' + ('0' + daysIn_(month)).slice(-2), firstDay: nextMonth_(month) + '-01',
      today: w.today, phase: w2.phase, tone: tone, left: lastLeft + firstLeft, tasks: tasks };
  }

  /** For the pull: never breaks the pull (a missing tab, a strange cell…). */
  function summary() {
    try { return state_(clock_()); } catch (e) { console.error(e); return null; }
  }

  function stateCall(body, ctx) { ctx.user(body.token); return { monthEnd: state_(clock_()) }; }
  function task_(key) {
    var t = TASKS.filter(function (x) { return x.key === String(key); })[0];
    if (!t) throw err_('bad_request', 'Unknown task');
    return t;
  }
  /** The tasks of a month can be ticked from the day before its last day until the next month's window starts. */
  function checkMonth_(month, now) {
    var w = when_(now);
    if (String(month) !== w.month) throw err_('closed', 'These are the tasks of another month: press Refresh');
    if (w.phase === 'early' || w.phase === 'last' || w.phase === 'first' || w.phase === 'after') return w;
    throw err_('closed', 'Not yet');
  }
  function tick(body, ctx) {
    var me = ctx.user(body.token), t = task_(body.task);
    return ctx.lock(function () {
      var now = clock_(), w = checkMonth_(body.month, now);
      if (t.due === 'first' && (w.phase === 'early' || w.phase === 'last')) throw err_('too_early', 'The count of the safe is done on the 1st, at the shift handover');
      var rows = rows_(w.month).filter(function (r) { return r.task === t.key; });
      var mine = rows.filter(function (r) { return r.username === me.username; })[0];
      // Already ticked (by me, or by someone else for a task done once): nothing written twice.
      if (!mine && (t.each || !rows.length)) {
        sheet_().appendRow(["'" + w.month, t.key, now.toISOString(), me.username, me.name, text_(body.note, 500), '']);
      }
      return { monthEnd: state_(now) };
    });
  }
  function undo(body, ctx) {
    var me = ctx.user(body.token), t = task_(body.task);
    return ctx.lock(function () {
      var now = clock_(), w = checkMonth_(body.month, now);
      var rows = rows_(w.month).filter(function (r) { return r.task === t.key; });
      var mine = rows.filter(function (r) { return r.username === me.username; })[0];
      var manager = me.role === 'manager' || me.role === 'admin';
      var row = mine || (manager ? rows[0] : null);
      if (!row) throw err_('forbidden', rows.length ? 'Only ' + rows[0].name + ' or a manager can undo this tick' : 'Not ticked');
      sheet_().getRange(row.row, 7).setValue(now.toISOString() + ' by ' + me.name);
      return { monthEnd: state_(now) };
    });
  }

  // ---------- the e-mail of the 2nd ----------
  function fmtAt_(iso) { var d = new Date(iso); return isNaN(d.getTime()) ? '' : Utilities.formatDate(d, TZ, 'dd/MM HH:mm'); }
  /** The report of the month just closed: done / by whom / missing. Plain text. */
  function report_(st, staffNames) {
    var lines = ['Month-end tasks of the reception: ' + st.label, ''];
    st.tasks.forEach(function (t) {
      if (!t.done) { lines.push('MISSING  ' + t.title); return; }
      var who = t.each ? t.ticks.map(function (k) { return k.name + ' (' + fmtAt_(k.at) + ')'; }).join(', ')
        : t.done.name + ' (' + fmtAt_(t.done.at) + ')' + (t.done.auto ? ', count of the safe finished in the app' : '');
      lines.push('Done     ' + t.title + ': ' + who);
      if (t.each && staffNames && staffNames.length) {
        var not = staffNames.filter(function (n) { return !t.ticks.some(function (k) { return k.name === n; }); });
        if (not.length) lines.push('         not ticked by: ' + not.join(', '));
      }
      t.ticks.forEach(function (k) { if (k.note) lines.push('         note of ' + k.name + ': ' + k.note); });
    });
    lines.push('', st.left ? st.left + ' task(s) still missing: the reception sees a red banner until they are ticked.' : 'Everything is ticked.');
    lines.push('', 'Detail: tab ' + SHEET + ' of the sheet. This is an automated e-mail.');
    return lines.join('\n');
  }
  /** Daily trigger (~08:00): the 2nd of the month only, once. */
  function morningMail() {
    var now = clock_(), today = ymd_(now);
    if (+today.slice(8) !== 2) return 'not the 2nd';
    var month = prevMonth_(today.slice(0, 7)), props = PropertiesService.getScriptProperties(), key = 'ME_MAIL_' + month;
    if (props.getProperty(key)) return 'already sent';
    var st = state_(now, month);
    var staff = [];
    var users = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('UI_Users');
    if (users && users.getLastRow() > 1) users.getRange(2, 1, users.getLastRow() - 1, 8).getValues().forEach(function (r) {
      var active = r[7] === true || String(r[7]).toUpperCase() === 'TRUE';   // as readUsers_ of 30.UI_api.gs
      if (String(r[2]).trim().toLowerCase() === 'staff' && String(r[0]).trim() && active) staff.push(String(r[1]).trim() || String(r[0]).trim());
    });
    MailApp.sendEmail({ to: OWNER_MAIL, subject: 'Rabbit Tree: month-end tasks of ' + st.label + (st.left ? ' — ' + st.left + ' missing' : ' — all done'),
      body: report_(st, staff) });
    props.setProperty(key, now.toISOString());
    return 'sent';
  }
  var TRIGGER_FN = 'ME_morningMail';
  function setup() {
    sheet_();
    var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === TRIGGER_FN; });
    if (!has) ScriptApp.newTrigger(TRIGGER_FN).timeBased().atHour(8).nearMinute(0).everyDays(1).inTimezone('Asia/Makassar').create();
    return 'Tab ' + SHEET + ' ready. Morning e-mail of the 2nd: ' + (has ? 'already installed' : 'installed');
  }

  var DESK = { me_state: stateCall, me_tick: tick, me_undo: undo };
  function handle(body, ctx) {
    var fn = DESK[body.action];
    if (!fn) throw err_('unknown_action', 'Unknown action');
    return fn(body, ctx);
  }
  return { handle: handle, summary: summary, morningMail: morningMail, setup: setup, _clock: function (f) { clock_ = f; }, _when: when_ };
})();

/** Run once from the editor: creates the tab UI_MonthEnd and the daily trigger of the e-mail of the 2nd. */
function ME_setup() { var r = MONTHEND.setup(); Logger.log(r); return r; }
/** Daily trigger (~08:00 WITA): the 2nd of the month, e-mails Seb what was done for the month just closed. */
function ME_morningMail() {
  // owner 26/12: the balances of the tab Comptes carried to the new month (41.Accounts.gs), 1st to 15th
  if (typeof ACCOUNTS !== 'undefined') Logger.log(ACCOUNTS.morning());
  var r = MONTHEND.morningMail(); Logger.log(r); return r;
}
