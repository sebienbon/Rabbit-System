// "Already recorded?" (owner 02/12): same day + same amount, for bar cash-outs and expenses (js/duplicate.js).
// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const js = f => import(pathToFileURL(path.join(__dirname, '..', '..', 'js', f)).href);

test('dayOf: line ids, ISO dates (reception time) and plain days', async () => {
  const { dayOf } = await js('duplicate.js');
  assert.strictEqual(dayOf('20261202231500000'), '2026-12-02');
  assert.strictEqual(dayOf('2026-12-02T16:30:00.000Z'), '2026-12-03', '00:30 the next day in UTC+8');
  assert.strictEqual(dayOf('2026-12-02'), '2026-12-02');
  assert.strictEqual(dayOf(''), '');
});

test('bar cash-out: same day and same amount only', async () => {
  const { sameBarCashouts, duplicateText } = await js('duplicate.js');
  const list = [
    { ts: '20261202221000000', amount: 850000, author: 'Ayu', comment: 'end of day' },
    { ts: '20261201221000000', amount: 850000, author: 'Dewa', comment: '' },   // yesterday
    { ts: '20261202101000000', amount: 300000, author: 'Ayu', comment: '' },    // other amount
  ];
  const f = sameBarCashouts(list, '2026-12-02', 850000);
  assert.deepStrictEqual(f, [{ ts: '20261202221000000', time: '22:10', amount: 850000, who: 'Ayu', comment: 'end of day', pos: false }]);
  assert.deepStrictEqual(sameBarCashouts(list, '2026-12-02', 400000), []);
  const t = duplicateText(f, 'bar cash-out');
  assert.match(t, /^Already recorded\? A bar cash-out of the same amount is already noted today: Rp 850\.000 at 22:10 by Ayu \(end of day\)\./);
  assert.match(t, /only if it is really another one/);
});

test('expenses: same day (of the expense) and same amount, any object; not cash supply nor refunds', async () => {
  const { sameExpenses, duplicateText } = await js('duplicate.js');
  const lines = [
    { type: 'Expense', object: 'Laundry', cost: 120000, ts: '20261202090000000', date: '2026-12-01T16:00:00.000Z', author: 'Ayu', comment: '' },
    { type: 'Expense', object: 'Maintenance', cost: 120000, ts: '20261202100000000', date: '2026-12-02', author: 'Dewa', comment: 'paint' },
    { type: 'Expense', object: 'Cash Supply', cost: 120000, ts: '20261202110000000', author: 'Ayu' },
    { type: 'Expense', object: 'Laundry', cost: 120000, ts: '20261202120000000', comment: 'Refunding' },
    { type: 'Income', object: 'Towel', cost: 120000, ts: '20261202130000000' },
    { type: 'Expense', object: 'Laundry', cost: 120000, ts: '20261130090000000', date: '2026-11-30' },
  ];
  const f = sameExpenses(lines, '2026-12-02', 120000);
  assert.deepStrictEqual(f.map(x => x.what), ['Laundry', 'Maintenance']);
  assert.match(duplicateText(f, 'expense'), /2 expenses of the same amount are already noted today: Laundry, Rp 120\.000 at 09:00 by Ayu; Maintenance, Rp 120\.000 at 10:00 by Dewa \(paint\)\./);
  assert.deepStrictEqual(sameExpenses(lines, '2026-12-02', 50000), []);
  assert.deepStrictEqual(sameExpenses(lines, '2026-12-02', 120000, 'Laundry').map(x => x.what), ['Laundry'], 'same thing only (screen)');
});

test('bar cash-out written by the POS then typed again at the reception (14/11)', async () => {
  const { sameBarCashouts, duplicateText } = await js('duplicate.js');
  const bar = [{ ts: '20261114145351339', amount: 653000, author: 'Bar POS', comment: 'Bar till service #3: counted 653000' }];
  const f = sameBarCashouts(bar, '2026-11-14', 653000);
  assert.strictEqual(f[0].who, 'the bar POS');
  const t = duplicateText(f, 'bar cash-out');
  assert.match(t, /at 14:53 by the bar POS/);
  assert.match(t, /records it by itself when the bar is closed/);
  assert.match(t, /Sudah dicatat\?/);
});
