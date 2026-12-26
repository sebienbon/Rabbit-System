/**
 * 41.Accounts.gs — The balances of the tab "Comptes" carried from one month to the next (owner 26/12/2026).
 *
 * Why: the month close (7.monthClose, every night 1-2 h until the safe is counted) archives the whole file as
 * "Reception - <Month> <Year>", then empties Entries Manual. "Comptes" = opening balance + movements of Entries Manual,
 * so on the 1st every account would fall back to the opening balance of the month before.
 *
 * What: every morning from the 1st to the 15th (called by ME_morningMail, 36.MonthEnd.gs: no trigger of its own), once the
 * archive exists and the live sheet is really emptied:
 *   opening balance of the new month = balance computed in the ARCHIVE − what is dated after the month end there.
 * Read again every day until the 15th, because bank lines of the old month are still written in the archive (fixed charges,
 * statements). A balance typed by hand in the live tab is never overwritten.
 * "Clients impayés" is a formula instead: the old unpaid lines kept in Entries (P "Past"), so it falls as they are paid.
 * An old unpaid line paid in the new month only changes in Entries (its line of Entries Manual is gone): the formulas of
 * "Comptes" add those paid after J19 (= when the archive was made; paid before that = already in the opening balance).
 * Each month end is kept in the tab "Soldes fin de mois". Nothing else is written; the close itself is not touched.
 */
var ACCOUNTS = (function () {
  'use strict';
  var TZ = 'Asia/Makassar', OWNER_MAIL = 'sebien.legoff@gmail.com';
  var TAB = 'Comptes', CALC = 'Calc comptes', HIST = 'Soldes fin de mois', LAST_DAY = 15;
  var FIRST = 4, ROWS = 40, DATE_ROW = 18, DATE_COL = 10;      // accounts from row 4; J18 = first day of the open month, J19 = archive made at
  var SAFE = 'Coffre réception', BOSS = 'Coffre de Seb', UNPAID = 'Clients impayés';
  var UNPAID_FORMULA = '=SUMIFS(Entries!$H:$H,Entries!$N:$N,"Unpaid",Entries!$P:$P,"Past")';
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var clock_ = function () { return new Date(); };

  function ymd_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
  function num_(v) { if (typeof v === 'number') return v; var n = Number(String(v == null ? '' : v).replace(/[^\d.\-]/g, '')); return isFinite(n) ? n : 0; }
  /** The day of a cell as yyyy-MM-dd ('' = no date). `tz` = the time zone of its spreadsheet. */
  function day_(v, tz) {
    if (v instanceof Date || Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
    var s = String(v == null ? '' : v), m = /^(\d\d?)\/(\d\d?)\/(\d{4})/.exec(s);
    if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    if (/^\d{4}-\d\d-\d\dT/.test(s)) return ymd_(new Date(s));
    return /^\d{4}-\d\d-\d\d/.test(s) ? s.slice(0, 10) : '';
  }
  function rows_(ss, name, cols) {
    var s = ss.getSheetByName(name), n = s ? s.getLastRow() - 1 : 0;
    return n > 0 ? s.getRange(2, 1, n, cols).getValues() : [];
  }
  function closed_(today) {
    var y = +today.slice(0, 4), m = +today.slice(5, 7) - 1; if (!m) { m = 12; y--; }
    var key = y + '-' + ('0' + m).slice(-2);
    return { key: key, end: key + '-31', first: today.slice(0, 8) + '01', name: 'Reception - ' + MONTHS[m - 1] + ' ' + y };
  }
  function archive_(name) {
    var it = DriveApp.getFilesByName(name), best = null;
    while (it.hasNext()) { var f = it.next(); if (!f.isTrashed() && (!best || f.getDateCreated() > best.getDateCreated())) best = f; }
    return best ? { ss: SpreadsheetApp.openById(best.getId()), made: Utilities.formatDate(best.getDateCreated(), TZ, 'yyyyMMddHHmmss') } : null;
  }
  /** Lines of the closed month still in the live Entries Manual and also in the archive = the close did not finish. */
  function notEmptied_(live, arch, end) {
    var seen = {}, n = 0;
    rows_(arch, 'Entries Manual', 17).forEach(function (r) { if (r[16]) seen[String(r[16])] = 1; });
    var tz = live.getSpreadsheetTimeZone();
    rows_(live, 'Entries Manual', 17).forEach(function (r) { var d = day_(r[0], tz); if (r[1] && d && d <= end && seen[String(r[16])]) n++; });
    return n;
  }
  function accounts_(ss) {
    var v = ss.getSheetByName(TAB).getRange(FIRST, 1, ROWS, 13).getValues(), out = [];
    for (var i = 0; i < v.length && String(v[i][0]).trim(); i++) out.push({ row: FIRST + i, name: String(v[i][0]).trim(), open: v[i][1], calc: num_(v[i][3]), real: v[i][4] });
    out.pos = {};
    v.slice(0, 6).forEach(function (r) { if (r[11]) out.pos[String(r[11]).toLowerCase()] = String(r[12]).trim(); });   // L4:M9
    return out;
  }
  /** What the archive's balances contain that belongs to the new month, per account. */
  function after_(arch, pos, end) {
    var tz = arch.getSpreadsheetTimeZone(), sum = {};
    var add = function (a, n) { a = String(a || '').trim(); if (a && n) sum[a] = (sum[a] || 0) + n; };
    rows_(arch, CALC, 6).forEach(function (r) { if (day_(r[0], tz) > end) { add(r[2], num_(r[3])); add(r[4], num_(r[5])); } });
    rows_(arch, 'POS Bar', 17).forEach(function (r) { if (day_(r[0], tz) > end && !/past/i.test(String(r[16]))) add(pos[String(r[12]).toLowerCase()], num_(r[11])); });
    rows_(arch, 'Transferts', 5).forEach(function (r) { if (day_(r[0], tz) > end) { add(r[1], -num_(r[3])); add(r[2], num_(r[4])); } });
    rows_(arch, 'Safe_Count', 18).forEach(function (r) { if (day_(r[17], tz) > end) { add(SAFE, -num_(r[15])); add(BOSS, num_(r[15])); } });
    return sum;
  }
  function history_(live, month, list, now) {
    var s = live.getSheetByName(HIST);
    if (!s) { s = live.insertSheet(HIST); s.appendRow(['Mois', 'Compte', 'Solde calculé', 'Solde réel', 'Écart', 'Relu le']); s.setFrozenRows(1); }
    var old = rows_(live, HIST, 2), at = {};
    old.forEach(function (r, i) { at[String(r[0]) + '|' + r[1]] = i + 2; });
    list.forEach(function (a) {
      var has = a.real !== '' && a.real != null, row = [month, a.name, a.end, has ? num_(a.real) : '', has ? num_(a.real) - a.end : '', Utilities.formatDate(now, TZ, 'dd/MM/yyyy HH:mm')];
      var n = at[month + '|' + a.name];
      if (n) s.getRange(n, 3, 1, 4).setValues([row.slice(2)]);
      else { n = s.getLastRow() + 1; s.getRange(n, 1).setNumberFormat('@'); s.getRange(n, 1, 1, 6).setValues([row]); }
    });
  }
  function carry() {
    var now = clock_(), today = ymd_(now);
    if (+today.slice(8) > LAST_DAY) return 'after the 15th';
    var m = closed_(today), live = SpreadsheetApp.getActiveSpreadsheet(), tab = live.getSheetByName(TAB);
    if (!tab) return 'no tab ' + TAB;
    var found = archive_(m.name);
    if (!found) return 'waiting for ' + m.name;
    var arch = found.ss;
    if (!arch.getSheetByName(TAB)) return 'no tab ' + TAB + ' in ' + m.name;
    var left = notEmptied_(live, arch, m.end);
    if (left) return 'not emptied: ' + left + ' lines of ' + m.key;
    var list = accounts_(arch), late = after_(arch, list.pos, m.end), byName = {};
    list.forEach(function (a) { a.end = Math.round((a.calc - (late[a.name] || 0)) * 100) / 100; byName[a.name] = a; });
    var props = PropertiesService.getScriptProperties(), KEY = 'AC_CARRY';
    var done = JSON.parse(props.getProperty(KEY) || '{}'), first = done.month !== m.key, kept = [], lines = [];
    var wrote = first ? {} : done.wrote;
    accounts_(live).forEach(function (a) {
      var src = byName[a.name];
      if (!src) return;
      if (a.name === UNPAID) { if (first) tab.getRange(a.row, 2).setValue(UNPAID_FORMULA); }
      else if (first || (a.name in wrote && num_(a.open) === wrote[a.name])) { if (first || wrote[a.name] !== src.end) tab.getRange(a.row, 2).setValue(src.end); wrote[a.name] = src.end; }
      else { kept.push(a.name); delete wrote[a.name]; }                                     // typed by hand since: never overwritten
      if (first && a.real !== '') tab.getRange(a.row, 5).setValue('');                      // the count of the old month is in the history
      lines.push('- ' + a.name + ': ' + String(Math.round(src.end)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
    });
    if (first) {
      tab.getRange(DATE_ROW, DATE_COL).setValue(Utilities.parseDate(m.first, live.getSpreadsheetTimeZone(), 'yyyy-MM-dd'));
      tab.getRange(DATE_ROW + 1, DATE_COL).setNumberFormat('@').setValue(found.made);
    }
    history_(live, m.key, list, now);
    props.setProperty(KEY, JSON.stringify({ month: m.key, wrote: wrote }));
    if (first) {
      MailApp.sendEmail({ to: OWNER_MAIL, subject: 'Rabbit Tree : soldes de fin de mois reportés (' + m.key + ')',
        body: 'Les comptes repartent avec ces soldes (onglet Comptes) :\n\n' + lines.join('\n') +
          '\n\nIls sont relus dans l\'archive « ' + m.name + ' » chaque matin jusqu\'au 15. Un solde tapé à la main n\'est jamais remplacé.' });
    }
    return (first ? 'carried ' : 'checked ') + m.key + (kept.length ? ', by hand: ' + kept.join(', ') : '');
  }
  /** Never stops the caller: a failure is e-mailed. */
  function morning() {
    try { return carry(); } catch (e) {
      try { MailApp.sendEmail({ to: OWNER_MAIL, subject: 'Rabbit Tree : report des soldes ARRÊTÉ', body: String(e && e.stack || e) }); } catch (x) {}
      return 'failed: ' + (e && e.message || e);
    }
  }
  return { carry: carry, morning: morning, _clock: function (f) { clock_ = f; } };
})();
