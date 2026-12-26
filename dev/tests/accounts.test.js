// Balances of the tab Comptes carried to the new month (owner 26/12). Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const { makeEnv } = require('./gas-shim');
const at = (y, m, d, h = 8) => new Date(Date.UTC(y, m - 1, d, h - 8));
const NAMES = ['Caisse réception', 'Coffre réception', 'Coffre de Seb', 'CIMB', 'Clients impayés'];

function comptes(open, calc, real) {
  const s = [[''], [''], ['Compte', 'Solde de départ', 'Mouvements', 'Solde calculé', 'Solde réel']];
  NAMES.forEach((n, i) => s.push([n, open[i], '', calc[i], real[i] ?? '', '', '', '', '', '', '', i ? '' : 'QRIS', i ? '' : 'CIMB']));
  return s;
}
const EM = (d, ts) => { const r = Array(17).fill(''); r[0] = d; r[1] = 'Expense'; r[16] = ts; return r; };
const head = n => Array(n).fill('h');
function build(when = at(2027, 1, 2)) {
  const pos = (d, amt, pay, past = '') => { const r = Array(17).fill(''); r[0] = d; r[11] = amt; r[12] = pay; r[16] = past; return r; };
  const safe = (given, fin) => { const r = Array(18).fill(''); r[15] = given; r[17] = fin; return r; };
  const arch = makeEnv({ sheets: {
    // as computed when the archive was made, the 2nd at 1:00: January lines are inside
    Comptes: comptes([0, 653000, 22907500, 27178354.43, 40000], [900000, 1000000, 15532500, 27463754.43, 10000000], ['', '', 14500000]),
    'Calc comptes': [head(6), [at(2026, 12, 31, 12), 'Income', 'Caisse réception', 500000, '', ''],
      [at(2027, 1, 1, 12), 'Income', 'Caisse réception', 200000, '', ''], [at(2027, 1, 1, 13), 'Cash-out', 'Caisse réception', -100000, 'Coffre réception', 100000]],
    'POS Bar': [head(17), pos(at(2026, 12, 30, 12), 50000, 'QRIS'), pos(at(2027, 1, 1, 12), 100000, 'QRIS'), pos(at(2027, 1, 1, 12), 777, 'Paid at reception')],
    'Safe_Count': [head(18), safe(0, '2026-12-05T08:35:00.000Z'), safe(1000000, '2027-01-01T06:00:00.000Z')],
    'Transferts': [head(5)], 'Entries Manual': [head(17), EM(at(2026, 12, 31, 12), 'A'), EM(at(2027, 1, 1, 12), 'B')],
  } });
  const live = makeEnv({ sheets: {
    Comptes: comptes([0, 653000, 22907500, 27178354.43, 40000], [0, 0, 0, 0, 0], ['', 1810000]),
    'Entries Manual': [head(17), EM(at(2027, 1, 1, 12), 'B')],
  } });
  live.archives = [{ name: 'Reception - December 2026', id: 'x' }];
  live.ctx.DriveApp.getFilesByName = n => { const l = live.archives.filter(f => f.name === n); let i = 0; return { hasNext: () => i < l.length, next: () => { const f = l[i++]; return { getId: () => f.id, isTrashed: () => !!f.trashed, getDateCreated: () => at(2027, 1, 2, 1) }; } }; };
  live.ctx.SpreadsheetApp.openById = () => arch.ctx.SpreadsheetApp.getActiveSpreadsheet();
  live.on = d => live.ctx.ACCOUNTS._clock(() => d);
  live.on(when); live.arch = arch;
  live.open = () => live.book.Comptes.data.slice(3, 8).map(r => r[1]);
  live.run = () => live.ctx.ACCOUNTS.carry();
  return live;
}

test('the new month starts with the balance of the 31st: January lines of the archive taken off', () => {
  const e = build();
  assert.strictEqual(e.run(), 'carried 2026-12');
  const o = e.open();
  assert.strictEqual(o[0], 800000, 'cash: +200 000 and -100 000 of the 1st taken off');
  assert.strictEqual(o[1], 1900000, 'reception safe: the cash-out of the 1st off, the million given on the 1st back in');
  assert.strictEqual(o[2], 14532500, "Seb's safe: the million received on the 1st belongs to January");
  assert.strictEqual(o[3], 27363754.43, 'CIMB: the QRIS of the 1st taken off');
  assert.match(o[4], /^=SUMIFS\(Entries!\$H:\$H,Entries!\$N:\$N,"Unpaid",Entries!\$P:\$P,"Past"\)$/);
  assert.strictEqual(e.book.Comptes.data[17][9].toISOString().slice(0, 10) >= '2026-12-31', true, 'J18 = 1 January');
  assert.strictEqual(e.book.Comptes.data[18][9], '20270102010000', 'J19 = the archive was made at');
  assert.strictEqual(e.book.Comptes.data[4][4], '', 'the old real count is cleared');
  const h = e.book['Soldes fin de mois'].data;
  assert.strictEqual(h.length, 6);
  assert.deepStrictEqual(h[3].slice(0, 5), ['2026-12', 'Coffre de Seb', 14532500, 14500000, -32500], 'calculated, counted, gap kept');
  assert.strictEqual(e.mails.length, 1); assert.match(e.mails[0].body, /Coffre de Seb: 14 532 500/);
});

test('run again: nothing doubled; a late bank line in the archive follows; a balance typed by hand stays', () => {
  const e = build(); e.run();
  const before = JSON.stringify(e.open());
  assert.strictEqual(e.run(), 'checked 2026-12'); assert.strictEqual(JSON.stringify(e.open()), before);
  assert.strictEqual(e.mails.length, 1); assert.strictEqual(e.book['Soldes fin de mois'].data.length, 6);
  e.arch.book.Comptes.data[6][3] -= 400000; e.arch.book.Comptes.data[3][3] += 5;   // a bank fee written on the 4th
  e.book.Comptes.data[3][1] = 123456;                                              // Seb types the cash himself
  e.book.Comptes.data[4][4] = 1900000;                                             // and his January count
  e.on(at(2027, 1, 5));
  assert.strictEqual(e.run(), 'checked 2026-12, by hand: Caisse réception');
  assert.strictEqual(e.open()[3], 26963754.43); assert.strictEqual(e.open()[0], 123456);
  assert.strictEqual(e.book.Comptes.data[4][4], 1900000, 'the January count is not cleared');
});

test('nothing before the archive exists, nor while the old month is still there, nor after the 15th', () => {
  const e = build();
  e.archives[0].trashed = true; assert.match(e.run(), /^waiting for Reception - December 2026/);
  e.archives[0].trashed = false; e.book['Entries Manual'].data.push(EM(at(2026, 12, 31, 12), 'A'));
  assert.match(e.run(), /^not emptied: 1/);
  e.on(at(2027, 1, 16)); assert.strictEqual(e.run(), 'after the 15th');
  assert.deepStrictEqual(e.open(), [0, 653000, 22907500, 27178354.43, 40000], 'untouched'); assert.strictEqual(e.mails.length, 0);
});

test('a failure never stops the morning e-mail of the month end; Seb is told', () => {
  const e = build(); e.ctx.SpreadsheetApp.openById = () => { throw new Error('Drive is down'); };
  assert.match(e.ctx.ACCOUNTS.morning(), /^failed: Drive is down/);
  assert.match(e.mails[0].subject, /ARRÊTÉ/); assert.deepStrictEqual(e.open()[2], 22907500);
});
