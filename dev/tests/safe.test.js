// The reception safe (owner 02/12): kasbon (advance on salary) and the cash supply from the main safe.
// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const { makeEnv } = require('./gas-shim');

const tsAt = ms => new Date(ms + 8 * 3600000).toISOString().replace(/\D/g, '').slice(0, 17);
const ENTRIES_HEAD = ['Date', 'Category', 'Sub-category', 'object', 'Qty', 'Auto price per unit', 'Auto price', 'Real price (if different)', 'Author', 'Theorical cost per unit', 'Theorical cost', 'Real cost (if different)', 'Guest', 'Payment Type', 'Time stamp', 'month correction', 'Comment', 'Pouchnation time', 'Status', 'Seller'];
const MANUAL_HEAD = ['', 'Category', 'Sub-category', 'object', 'Qty', 'Auto price per unit', 'Auto price', 'Real price (if different)', 'Author', 'Theorical cost per unit', 'Theorical cost', 'Real cost (if different)', 'Guest', 'Payment Type', 'Author', 'Comment', 'Time stamp', 'Seller'];
const DA_HEAD = ['Activity', 'Selling Price', 'Purchase prices', '', '', '', '', '', 'Category', 'Sub-category - Income', 'Staff', 'Service', 'Transport', 'Tour', 'Other', 'Paid', 'Payment type'];
const da = (k, q = '') => ['', '', '', '', '', '', '', '', '', '', k, '', '', '', '', '', q];
const DA = [DA_HEAD, da('Boss', 'Cash'), da('Food', 'Credit / Debit Card'), da('Kos kosan', 'Transfer/Others'), da('Dewa Ketut Sutama'), da('Ayu Lestari'), da('I Nyoman Yasa')];

// A day of this month in hostel time (UTC+8), at 10:00.
const now = new Date();
const hostel = new Date(now.getTime() + 8 * 3600000);
const dayOf = d => new Date(Date.UTC(hostel.getUTCFullYear(), hostel.getUTCMonth(), d, 2, 0, 0));

function env0(day = 16) {
  const manual = [MANUAL_HEAD];
  for (let i = 0; i < 10; i++) manual.push(['', '', '', '', '', '=f', '=g', '', '', '=j', '=k']);
  const env = makeEnv({ sheets: {
    'Cashouts&Cor': [['Column 1', 'Time ', 'Cashout', 'Difference', 'Cash in box', 'Change suply', 'Author', 'Comment', 'Type']],
    'Entries': [ENTRIES_HEAD], 'Entries Manual': manual, 'Data activities': DA.map(r => r.slice()),
    '24datafeed': [['Guest Name', 'First Name', 'Full']], 'New guest': [['', '', '', '', '', 'Bob Sample']],
  } });
  env.ctx.UI_setup();
  const users = env.book['UI_Users'];
  users.appendRow(['ayu', 'Ayu', 'staff', 'r1@x', 'pw', '', '', '']);
  users.appendRow(['dewa', 'Dewa', 'staff', 'r2@x', 'pw', '', '', '']);
  users.appendRow(['boss', 'Seb', 'manager', 'boss@x', 'pw', '', '', '']);
  env.setDay = d => env.ctx.SAFE._clock(() => dayOf(d));
  env.setDay(day);
  return env;
}
const login = (env, u) => env.call({ action: 'login', username: u, password: 'pw', deviceId: 'dev1' }).token;
let n = 0;
const op = (type, payload, at = new Date().toISOString()) => ({ id: 'op' + (++n) + '-' + Math.random(), type, at, payload });
const push = (env, token, ...ops) => env.call({ action: 'push', token, deviceId: 'dev1', ops });
function openShift(env, token) {
  const r = push(env, token, op('shift_open', { shiftId: 'S' + (++n), cashCounted: 100000 }));
  assert.strictEqual(r.results[0].status, 'applied', JSON.stringify(r));
}
const rid = () => 'KB-' + Math.random().toString(36).slice(2, 12);
const give = (env, token, staff, amount, extra = {}) => env.call({ action: 'sf_kasbon', token, rid: rid(), staff, amount, ...extra });
const kasbonRows = env => env.book['Entries Manual'].data.filter(r => /^Kasbon/.test(String(r[15] || '')));

test('kasbon: staff list, from the 15th, 800 000 a month, written as an Expense on the safe, receipt', () => {
  const env = env0(10), ayu = login(env, 'ayu');
  let st = env.call({ action: 'sf_kasbon_state', token: ayu });
  assert.deepStrictEqual(st.staff.map(s => s.name), ['Dewa Ketut Sutama', 'Ayu Lestari', 'I Nyoman Yasa'], 'K2 Boss, K3 Food, K4 Kos kosan left out');
  assert.strictEqual(st.open, false);
  assert.strictEqual(give(env, ayu, 'Dewa Ketut Sutama', 300000).error, 'forbidden', 'needs an open shift');
  openShift(env, ayu);
  const early = give(env, ayu, 'Dewa Ketut Sutama', 300000);
  assert.strictEqual(early.error, 'over_limit'); assert.match(early.message, /15th/);
  env.setDay(15);
  const r = give(env, ayu, 'Dewa Ketut Sutama', 500000, { note: 'for the boat' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual([r.receipt.name, r.receipt.amount, r.receipt.by, r.receipt.monthTotal], ['Dewa Ketut Sutama', 500000, 'Ayu', 500000]);
  const row = kasbonRows(env)[0];
  assert.deepStrictEqual([row[1], row[2], row[3], row[11], row[13], row[14]], ['Expense', 'Staff', 'Dewa Ketut Sutama', 500000, 'Extern Cash', 'r1@x']);
  assert.match(row[15], /^Kasbon · given by Ayu · for the boat \[KB-/);
  const e = env.book['Entries'].data.find(x => x[14] === row[16]);
  assert.ok(e && e[11] === 500000 && e[13] === 'Extern Cash', 'same line in Entries');
  const over = give(env, ayu, 'Dewa Ketut Sutama', 400000);
  assert.strictEqual(over.error, 'over_limit'); assert.match(over.message, /300\.000/);
  assert.ok(give(env, ayu, 'Dewa Ketut Sutama', 300000).ok, 'up to 800 000');
  st = env.call({ action: 'sf_kasbon_state', token: ayu });
  assert.deepStrictEqual(st.staff.find(s => s.name === 'Dewa Ketut Sutama'), { name: 'Dewa Ketut Sutama', used: 800000, extra: 0, left: 0, exceptions: [], self: false });
  assert.strictEqual(st.given.length, 2);
  assert.strictEqual(env.mails.length, 0, 'no email for a normal kasbon');
});

test('kasbon: never to yourself, never to Boss or someone not in the list; same id twice = once', () => {
  const env = env0(20), ayu = login(env, 'ayu');
  openShift(env, ayu);
  const self = give(env, ayu, 'Ayu Lestari', 100000);
  assert.strictEqual(self.error, 'self');
  assert.strictEqual(give(env, ayu, 'Boss', 100000).error, 'bad_staff');
  assert.strictEqual(give(env, ayu, 'Somebody', 100000).error, 'bad_staff');
  const id = rid();
  const a = env.call({ action: 'sf_kasbon', token: ayu, rid: id, staff: 'I Nyoman Yasa', amount: 200000 });
  const b = env.call({ action: 'sf_kasbon', token: ayu, rid: id, staff: 'I Nyoman Yasa', amount: 200000 });
  assert.ok(a.ok && b.ok && b.already);
  assert.strictEqual(kasbonRows(env).length, 1);
});

test('kasbon exception: only Seb / a manager writes it; then more, or earlier, until its day; an email', () => {
  const env = env0(5), ayu = login(env, 'ayu'), boss = login(env, 'boss');
  openShift(env, ayu);
  assert.strictEqual(env.call({ action: 'sf_kasbon_allow', token: ayu, staff: 'Dewa Ketut Sutama', amount: 300000, until: '2099-01-01', reason: 'x' }).error, 'forbidden');
  assert.strictEqual(env.call({ action: 'sf_kasbon_allow', token: boss, staff: 'Dewa Ketut Sutama', amount: 300000, until: '2099-01-01', reason: '' }).error, 'bad_reason');
  const until = dayOf(8).toISOString().slice(0, 10);
  const a = env.call({ action: 'sf_kasbon_allow', token: boss, staff: 'Dewa Ketut Sutama', amount: 300000, until, reason: 'his mother is sick' });
  assert.ok(a.ok, JSON.stringify(a));
  assert.deepStrictEqual(env.book['KB_Allow'].data[1].slice(1, 6), ['Seb', 'Dewa Ketut Sutama', 300000, until, 'his mother is sick']);
  // the 5th: only the exception (300 000), before the 15th
  assert.strictEqual(give(env, ayu, 'Dewa Ketut Sutama', 400000).error, 'over_limit');
  assert.ok(give(env, ayu, 'Dewa Ketut Sutama', 300000).ok);
  assert.strictEqual(env.mails.length, 1); assert.match(env.mails[0].subject, /exception: Dewa Ketut Sutama/);
  assert.strictEqual(give(env, ayu, 'I Nyoman Yasa', 100000).error, 'over_limit', 'the others still wait for the 15th');
  // the 9th: the exception is over
  env.setDay(9);
  assert.strictEqual(give(env, ayu, 'Dewa Ketut Sutama', 100000).error, 'over_limit');
  // the 15th: 800 000 minus what he had (300 000)
  env.setDay(15);
  const st = env.call({ action: 'sf_kasbon_state', token: ayu }).staff.find(s => s.name === 'Dewa Ketut Sutama');
  assert.strictEqual(st.left, 500000);
  // a manager can give one too, at any time (no shift)
  assert.ok(give(env, boss, 'I Nyoman Yasa', 100000).ok);
});

test('kasbon lines cannot be edited by the desk', () => {
  const env = env0(16), ayu = login(env, 'ayu'), boss = login(env, 'boss');
  openShift(env, ayu);
  const r = give(env, ayu, 'I Nyoman Yasa', 100000);
  const res = push(env, boss, op('line_update', { ts: r.receipt.ts, comment: 'changed' })).results[0];
  assert.strictEqual(res.status, 'rejected', JSON.stringify(res));
  assert.match(res.detail || res.message || JSON.stringify(res), /kasbon cannot be edited/);
});

test('cash supply: from the reception safe by default; "main safe" ticked = noted on both lines + an email', () => {
  const env = env0(16), ayu = login(env, 'ayu');
  openShift(env, ayu);
  const t = Date.now();
  let r = push(env, ayu, op('cash_supply', { ts: tsAt(t), ts2: tsAt(t + 1), amount: 200000 }));
  assert.strictEqual(r.results[0].status, 'applied');
  r = push(env, ayu, op('cash_supply', { ts: tsAt(t + 2), ts2: tsAt(t + 3), amount: 500000, mainSafe: true }));
  assert.strictEqual(r.results[0].status, 'applied', JSON.stringify(r));
  const rows = env.book['Entries Manual'].data.filter(x => x[3] === 'Cash Supply');
  assert.deepStrictEqual(rows.map(x => x[15] || ''), ['', '', 'Main safe', 'Main safe']);
  assert.strictEqual(env.mails.length, 1); assert.match(env.mails[0].subject, /MAIN safe: Rp 500000/);
});
