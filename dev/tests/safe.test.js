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
  users.appendRow(['owner', 'Sebastien', 'admin', 'owner@x', 'pw', '', '', '']);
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
  assert.deepStrictEqual(st.staff.find(s => s.name === 'Dewa Ketut Sutama'), { name: 'Dewa Ketut Sutama', used: 800000, owes: 0, extra: 0, left: 0, exceptions: [], self: false });
  assert.strictEqual(st.given.length, 2);
  assert.strictEqual(env.mails.length, 0, 'no email for a normal kasbon');
});

test('kasbon (owner 15/12): to yourself is allowed, same limits; never to Boss or someone not in the list; same id twice = once', () => {
  const env = env0(20), ayu = login(env, 'ayu');
  openShift(env, ayu);
  const self = give(env, ayu, 'Ayu Lestari', 100000);
  assert.ok(self.ok, JSON.stringify(self));
  assert.match(kasbonRows(env)[0][15], /^Kasbon · given by Ayu \(to himself\) \[KB-/);
  assert.strictEqual(give(env, ayu, 'Ayu Lestari', 800000).error, 'over_limit', 'same limit as anyone');
  kasbonRows(env)[0][15] = 'x'; // keep the count below simple
  assert.strictEqual(give(env, ayu, 'Boss', 100000).error, 'bad_staff');
  assert.strictEqual(give(env, ayu, 'Somebody', 100000).error, 'bad_staff');
  const id = rid();
  const a = env.call({ action: 'sf_kasbon', token: ayu, rid: id, staff: 'I Nyoman Yasa', amount: 200000 });
  const b = env.call({ action: 'sf_kasbon', token: ayu, rid: id, staff: 'I Nyoman Yasa', amount: 200000 });
  assert.ok(a.ok && b.ok && b.already);
  assert.strictEqual(kasbonRows(env).length, 1);
});

test('kasbon (owner 15/12): what the person still owes comes off the limit only with KB_DEBTS = yes (off for now)', () => {
  const env = env0(20), ayu = login(env, 'ayu');
  openShift(env, ayu);
  const ts = '20261201101010101';
  env.book['Entries'].appendRow(['01/12/2026', 'Income', 'Service', 'Bar', 1, 105000, 105000, '', 'r1@x', 0, 0, '', 'I Nyoman Yasa', 'Unpaid', ts, '', 'Pocari · Bar POS bill #20 (open)']);
  const off = env.call({ action: 'sf_kasbon_state', token: ayu }).staff.find(x => x.name === 'I Nyoman Yasa');
  assert.deepStrictEqual([off.owes, off.left], [0, 800000], 'off: the debt does not count');
  env.ctx.PropertiesService.getScriptProperties().setProperty('KB_DEBTS', 'yes');
  const st = env.call({ action: 'sf_kasbon_state', token: ayu });
  const y = st.staff.find(x => x.name === 'I Nyoman Yasa');
  assert.deepStrictEqual([y.owes, y.left], [105000, 695000]);
  const r = give(env, ayu, 'I Nyoman Yasa', 700000);
  assert.strictEqual(r.error, 'over_limit');
  assert.match(r.message, /695\.000.*owes Rp 105\.000/);
  assert.ok(give(env, ayu, 'I Nyoman Yasa', 695000).ok);
});

test('kasbon (owner 15/12): from the safe for anyone; another payment type only for Seb / a manager', () => {
  const env = env0(20), ayu = login(env, 'ayu'), boss = login(env, 'boss');
  openShift(env, ayu);
  let st = env.call({ action: 'sf_kasbon_state', token: ayu });
  assert.deepStrictEqual(st.pays, ['Extern Cash', 'Cash', 'Transfer/Others'], 'the main safe is not even shown');
  assert.strictEqual(st.otherPays, false);
  const no = give(env, ayu, 'I Nyoman Yasa', 100000, { pay: 'Cash' });
  assert.strictEqual(no.error, 'forbidden'); assert.match(no.message, /ask the boss/);
  assert.strictEqual(give(env, ayu, 'I Nyoman Yasa', 100000, { pay: 'Bitcoin' }).error, 'bad_payload');
  st = env.call({ action: 'sf_kasbon_state', token: boss });
  assert.strictEqual(st.otherPays, true);
  const r = give(env, boss, 'I Nyoman Yasa', 100000, { pay: 'Cash' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(r.receipt.pay, 'Cash');
  assert.strictEqual(kasbonRows(env)[0][13], 'Cash');
  assert.ok(give(env, ayu, 'I Nyoman Yasa', 100000).ok, 'no pay given = the safe');
  assert.strictEqual(kasbonRows(env)[1][13], 'Extern Cash');
  assert.strictEqual(give(env, ayu, 'I Nyoman Yasa', 100000, { pay: 'Main safe' }).error, 'forbidden');
  assert.strictEqual(give(env, boss, 'I Nyoman Yasa', 100000, { pay: 'Main safe' }).error, 'forbidden', 'owner 25/12: not a manager either');
  const seb = login(env, 'owner');
  assert.ok(env.call({ action: 'sf_kasbon_state', token: seb }).pays.includes('Main safe'));
  const ms = give(env, seb, 'I Nyoman Yasa', 100000, { pay: 'Main safe' });
  assert.ok(ms.ok, JSON.stringify(ms));
  assert.deepStrictEqual([kasbonRows(env)[2][13], /Main safe/.test(kasbonRows(env)[2][15])], ['Main safe', false], 'a way to pay, not a word in the comment');
  assert.strictEqual(push(env, boss, op('line_delete', { ts: ms.receipt.ts })).results[0].status, 'rejected', 'a manager cannot delete it');
  assert.strictEqual(give(env, boss, 'I Nyoman Yasa', 100000, { pay: 'Credit / Debit Card' }).error, 'bad_payload', 'no card for a kasbon');
  st = env.call({ action: 'sf_kasbon_state', token: ayu });
  assert.strictEqual(st.staff.find(x => x.name === 'I Nyoman Yasa').used, 300000, 'all count in the month');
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

test('cash supply: from the reception safe by default; "main safe" = the owner only, its own payment type + an email', () => {
  const env = env0(16), ayu = login(env, 'ayu'), seb = login(env, 'owner'), boss = login(env, 'boss');
  openShift(env, ayu);
  const t = Date.now();
  let r = push(env, ayu, op('cash_supply', { ts: tsAt(t), ts2: tsAt(t + 1), amount: 200000 }));
  assert.strictEqual(r.results[0].status, 'applied');
  assert.strictEqual(push(env, ayu, op('cash_supply', { ts: tsAt(t + 4), ts2: tsAt(t + 5), amount: 1000, mainSafe: true })).results[0].status, 'rejected');
  r = push(env, seb, op('cash_supply', { ts: tsAt(t + 2), ts2: tsAt(t + 3), amount: 500000, mainSafe: true }));
  assert.strictEqual(r.results[0].status, 'applied', JSON.stringify(r));
  const rows = env.book['Entries Manual'].data.filter(x => x[3] === 'Cash Supply');
  assert.deepStrictEqual(rows.map(x => x[15] || ''), ['', '', 'Main safe', 'Main safe']);
  assert.deepStrictEqual(rows.map(x => x[13]), ['Cash', 'Extern Cash', 'Cash', 'Main safe']);
  assert.strictEqual(env.mails.length, 1); assert.match(env.mails[0].subject, /MAIN safe: Rp 500000/);
  for (const x of [2, 3]) assert.strictEqual(push(env, boss, op('line_delete', { ts: tsAt(t + x) })).results[0].status, 'rejected', 'neither half deleted by a manager');
});

// ---------- count of the safe (owner 02/12): blind, cross-check, the staff fix and justify, finish ----------
function envCount() {
  const env = env0(16);
  env.ctx.SAFE._clock(() => new Date());
  const t = h => tsAt(Date.now() - h * 3600000);
  const day = h => new Date(Date.now() - h * 3600000);
  const m = env.book['Entries Manual'];
  const row = (h, type, obj, real, cost, pay, author, comment) => {
    const r = ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''];
    r[0] = day(h); r[1] = type; r[3] = obj; r[7] = real; r[11] = cost; r[13] = pay; r[14] = author; r[15] = comment; r[16] = t(h);
    m.data.push(r);
    return r[16];
  };
  env.L = {
    desk: row(30, 'Cash-out', '', '', 1200000, '', 'r1@x', ''),
    bar: row(28, 'BAR Cash-out', '', 850000, '', 'Extern cash', 'bar@x', 'Bar till service #41: counted 900000, expected 900000, difference 0'),
    barOut: row(20, 'BAR Cash-out', '', 300000, '', 'Extern cash', 'bar@x', 'Bar till service #42: cash taken out by Ketut · change for the bar'),
    supply: row(10, 'Expense', 'Cash Supply', '', 500000, 'Extern Cash', 'r2@x', ''),
    main: row(9, 'Expense', 'Cash Supply', '', 200000, 'Extern Cash', 'r2@x', 'Main safe'),
    main2: row(9, 'Expense', 'Maintenance', '', 200000, 'Main safe', 'boss@x', 'freezer'),
    kasbon: row(8, 'Expense', 'I Nyoman Yasa', '', 300000, 'Extern Cash', 'r1@x', 'Kasbon · given by Ayu [KB-abcdef12]'),
    other: row(7, 'Expense', 'Maintenance', '', 90000, 'Extern Cash', 'boss@x', 'paint'),
    zero: row(6, 'Cash-out', '', '', 0, '', 'r2@x', ''),
  };
  env.dayOf = h => t(h).slice(0, 4) + '-' + t(h).slice(4, 6) + '-' + t(h).slice(6, 8);
  return env;
}

test('safe count: blind first, then every gap with the time, the person and where it came from', () => {
  const env = envCount(), ayu = login(env, 'ayu'), d = env.dayOf;
  env.ctx.SAFE._inFrom('9999');                 // a count of the old kind: the money put in is typed too
  let st = env.call({ action: 'sf_count_state', token: ayu });
  assert.ok(st.next && st.next.first && st.next.opening === 0);
  st = env.call({ action: 'sf_count_start', token: ayu, second: 'Dewa' }).state;
  const id = st.current.id;
  assert.strictEqual(st.current.status, 'counting');
  assert.ok(!('check' in st.current) && !('lines' in st.current), 'blind: nothing of the system');
  assert.strictEqual(env.call({ action: 'sf_count_get', token: ayu, id }).error, 'blind');
  const tickets = [
    { id: 't1', day: d(30), kind: 'desk', amount: 1250000 },    // written wrong
    { id: 't2', day: d(20), kind: 'bar', amount: 300000 },
    { id: 't3', day: d(10), kind: 'supply', amount: 500000 },
    { id: 't4', day: d(10), kind: 'supply', amount: 500000 },   // the same ticket twice
    { id: 't5', day: d(8), kind: 'kasbon', amount: 300000 },
    { id: 't7', day: d(7), kind: 'expense', amount: 90000 },     // owner 05/12: other expenses paid from the safe
  ];                                                            // the bar closing envelope (850 000) left at the back
  st = env.call({ action: 'sf_count_send', token: ayu, id, tickets, cash: 1410000 }).state;
  const c = st.current;
  assert.strictEqual(c.status, 'checking');
  assert.strictEqual(c.lines.length, 6, 'closing, 2 bar, supply, kasbon, other expense — not the main safe, not a 0 closing');
  assert.strictEqual(c.check.expected, 1200000 + 850000 + 300000 - 500000 - 300000 - 90000);
  assert.strictEqual(c.lines.find(l => l.kind === 'expense').what, 'Maintenance (paint)');
  const g = Object.fromEntries(c.check.gaps.map(x => [x.type + (x.kind ? ':' + x.kind : ''), x]));
  assert.deepStrictEqual(Object.keys(g).sort(), ['differ:desk', 'money', 'no_line:supply', 'no_ticket:bar']);
  assert.strictEqual(g['differ:desk'].diff, 50000);
  assert.deepStrictEqual([g['differ:desk'].line.who, g['differ:desk'].line.what], ['Ayu', 'shift closing']);
  assert.deepStrictEqual([g['no_ticket:bar'].line.source, g['no_ticket:bar'].line.what, g['no_ticket:bar'].line.amount], ['Bar POS', 'service #41, closing', 850000]);
  assert.strictEqual(g['money'].diff, -50000);
  const barOut = c.lines.find(l => l.ts === env.L.barOut);
  assert.deepStrictEqual([barOut.who, barOut.source], ['Ketut', 'Bar POS']);
  assert.strictEqual(c.lines.find(l => l.kind === 'kasbon').who, 'Ayu');
  // the staff look for their mistakes: the envelope found, the double ticket removed, recount
  const fixed = tickets.filter(x => x.id !== 't4').concat([{ id: 't6', day: d(28), kind: 'bar', amount: 850000 }]);
  st = env.call({ action: 'sf_count_fix', token: ayu, id, tickets: fixed, cash: 1460000 }).state;
  let ch = st.current.check;
  assert.deepStrictEqual(ch.gaps.map(x => x.type), ['differ']);
  assert.strictEqual(ch.unjustified, 1);
  st = env.call({ action: 'sf_count_fix', token: ayu, id, notes: { [ch.gaps[0].key]: 'Ayu wrote 1 250 000 on the ticket, the envelope has 1 200 000' } }).state;
  assert.strictEqual(st.current.check.unjustified, 0);
  assert.strictEqual(st.current.first.gaps.length, 4, 'the first count stays as it was sent');
  assert.strictEqual(st.current.changes.length, 3);
  assert.match(st.current.changes[1].what, /ticket removed.*ticket added|ticket added.*ticket removed/);
  assert.match(st.current.changes[1].what, /cash counted again: 1410000 → 1460000/);
  // finish: what goes to Seb, what is left = the start of the next count
  assert.strictEqual(env.call({ action: 'sf_count_finish', token: ayu, id, given: 9999999 }).error, 'bad_amount');
  st = env.call({ action: 'sf_count_finish', token: ayu, id, given: 1410000 }).state;
  assert.strictEqual(st.current, null);
  assert.strictEqual(st.next.opening, 50000);
  assert.strictEqual(env.mails.length, 1, 'owner 02/01/2027: a mail after every count');
  assert.match(env.mails[0].subject, /Safe count RIGHT \(\+?Rp 0\)$/);
  assert.match(env.mails[0].body, /github\.io\/Rabbit-System\/#safe/);
  assert.strictEqual(env.call({ action: 'sf_count_fix', token: ayu, id, cash: 1 }).error, 'closed');
  const got = env.call({ action: 'sf_count_get', token: ayu, id }).count;
  assert.deepStrictEqual([got.given, got.left, got.status], [1410000, 50000, 'done']);
  // Seb checks it
  const boss = login(env, 'boss');
  assert.strictEqual(env.call({ action: 'sf_count_review', token: ayu, id }).error, 'forbidden');
  assert.strictEqual(env.call({ action: 'sf_count_review', token: boss, id, left: 'abc' }).error, 'bad_amount');
  st = env.call({ action: 'sf_count_review', token: boss, id, left: 50000, comment: 'ok' }).state;
  assert.strictEqual(st.history[0].status, 'checked');
  assert.match(st.history[0].review, /^Seb · .* · left in the safe confirmed Rp 50000 · ok$/);
  st = env.call({ action: 'sf_count_review', token: boss, id, left: 40000 }).state;
  assert.match(st.history[0].review, /confirmed Rp 40000 \(NOT the 50000 left at the count\)$/);
  assert.strictEqual(st.history[0].firstOk, false);
  assert.strictEqual(st.history[0].unjustified, 0);
});

test('safe count: unjustified gaps at the end = an email to Seb; the next count starts where this one ended', () => {
  const env = envCount(), ayu = login(env, 'ayu');
  env.ctx.SAFE._inFrom('9999');
  let st = env.call({ action: 'sf_count_start', token: ayu }).state;
  assert.strictEqual(st.current.second, '', 'alone is allowed');
  const id = st.current.id;
  env.call({ action: 'sf_count_send', token: ayu, id, tickets: [], cash: 0 });
  st = env.call({ action: 'sf_count_finish', token: ayu, id, given: 0 }).state;
  assert.strictEqual(env.mails.length, 1);
  assert.match(env.mails[0].subject, /Safe count WRONG \(-Rp [\d.]+\), 7 not explained$/);
  assert.strictEqual(st.next.first, false);
  // a new line after the first count belongs to the next one
  st = env.call({ action: 'sf_count_start', token: ayu, second: 'Dewa' }).state;
  assert.strictEqual(st.current.opening, 0);
  const s2 = env.call({ action: 'sf_count_send', token: ayu, id: st.current.id, tickets: [], cash: 0 }).state;
  assert.strictEqual(s2.current.lines.length, 0, 'nothing new since the last count');
});

test('safe count from 02/01/2027 (owner): only the tickets of money taken out; the money put in is taken from the system', () => {
  const env = envCount(), ayu = login(env, 'ayu'), d = env.dayOf;
  let st = env.call({ action: 'sf_count_start', token: ayu, second: 'Dewa' }).state;
  const id = st.current.id;
  const tickets = [
    { id: 't3', day: d(10), kind: 'supply', amount: 500000 },
    { id: 't5', day: d(8), kind: 'kasbon', amount: 300000 },
    { id: 't7', day: d(7), kind: 'expense', amount: 90000 },
    { id: 't9', day: d(20), kind: 'bar', amount: 300000 },      // typed anyway: not counted, not a difference
  ];
  const expected = 1200000 + 850000 + 300000 - 500000 - 300000 - 90000;
  st = env.call({ action: 'sf_count_send', token: ayu, id, tickets, cash: expected }).state;
  const ch = st.current.check;
  assert.strictEqual(ch.outOnly, true);
  assert.strictEqual(ch.expected, expected);
  assert.strictEqual(ch.byTickets, expected);
  assert.deepStrictEqual(ch.gaps, [], 'no ticket asked for the shift closings nor the bar');
  assert.deepStrictEqual(ch.noTicket, []);
  // a ticket out forgotten: that line is the only difference
  st = env.call({ action: 'sf_count_fix', token: ayu, id, tickets: tickets.filter(x => x.id !== 't5'), cash: expected }).state;
  assert.deepStrictEqual(st.current.check.gaps.map(x => x.type + ':' + x.kind), ['no_ticket:kasbon']);
  assert.strictEqual(st.current.check.noTicket.length, 1);
});

test('safe count (owner 02/01/2027): the Transferts tab to / from "Coffre réception" is taken as it is, no ticket', () => {
  const env = envCount(), ayu = login(env, 'ayu'), d = env.dayOf;
  const sh = env.ctx.SpreadsheetApp.getActiveSpreadsheet().insertSheet('Transferts');
  sh.appendRow(['Date', 'Du compte', 'Vers le compte', 'Montant sorti', 'Montant reçu', 'Note', 'Saisi par']);
  sh.appendRow([new Date(Date.now() - 5 * 3600000), 'Coffre de Seb', 'Coffre réception', 400000, 400000, 'float', 'Seb']);
  sh.appendRow([new Date(Date.now() - 4 * 3600000), 'Coffre reception', 'Coffre de Seb', 100000, 100000, '', 'Seb']);
  sh.appendRow([new Date(Date.now() - 4 * 3600000), 'CIMB', 'Wise', 50000, 50000, '', 'Seb']);          // not the safe
  let st = env.call({ action: 'sf_count_start', token: ayu }).state;
  assert.ok(!st.kinds.some(k => /^move/.test(k.id)), 'the staff never type a transfer');
  const id = st.current.id;
  const tickets = [{ id: 't3', day: d(10), kind: 'supply', amount: 500000 }, { id: 't5', day: d(8), kind: 'kasbon', amount: 300000 },
    { id: 't7', day: d(7), kind: 'expense', amount: 90000 }];
  const expected = 1200000 + 850000 + 300000 - 500000 - 300000 - 90000 + 400000 - 100000;
  st = env.call({ action: 'sf_count_send', token: ayu, id, tickets, cash: expected }).state;
  assert.strictEqual(st.current.check.expected, expected);
  assert.deepStrictEqual(st.current.check.gaps, [], 'a transfer asks no ticket');
  assert.deepStrictEqual(st.current.lines.filter(l => /^move/.test(l.kind)).map(l => l.kind + ':' + l.amount), ['move_in:400000', 'move_out:100000']);
  const bad = env.call({ action: 'sf_count_fix', token: ayu, id, tickets: tickets.concat([{ id: 't9', day: d(1), kind: 'move_in', amount: 1 }]), cash: expected });
  assert.strictEqual(bad.error, 'bad_ticket');
});

test('kasbon limit: only Seb / a manager changes it; then it is the limit', () => {
  const env = env0(16), ayu = login(env, 'ayu'), boss = login(env, 'boss');
  openShift(env, ayu);
  assert.strictEqual(env.call({ action: 'sf_kasbon_cap', token: ayu, cap: 2000000 }).error, 'forbidden');
  const r = env.call({ action: 'sf_kasbon_cap', token: boss, cap: 1000000 });
  assert.ok(r.ok); assert.strictEqual(r.state.cap, 1000000);
  assert.ok(give(env, ayu, 'I Nyoman Yasa', 900000).ok);
  assert.strictEqual(give(env, ayu, 'I Nyoman Yasa', 200000).error, 'over_limit');
  assert.match(env.mails[0].subject, /limit changed to Rp 1000000/);
});
