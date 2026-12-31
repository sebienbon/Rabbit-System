// Month-end tasks of the reception (owner 08/12): banner, ticks with name and time, safe count ticks itself, e-mail of the 2nd.
// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const { makeEnv } = require('./gas-shim');

// A moment in hostel time (UTC+8): at(2026, 12, 31, 10) = 31/12/2026 10:00 at the hostel.
const at = (y, m, d, h = 10, min = 0) => new Date(Date.UTC(y, m - 1, d, h - 8, min));

function env0(when) {
  const env = makeEnv({ sheets: {
    'Cashouts&Cor': [['Column 1', 'Time ', 'Cashout', 'Difference', 'Cash in box', 'Change suply', 'Author', 'Comment', 'Type']],
    'Entries': [['Date']], 'Entries Manual': [['']], 'Data activities': [['Activity']],
    '24datafeed': [['Guest Name', 'First Name', 'Full']], 'New guest': [['', '', '', '', '', 'Bob Sample']],
  } });
  env.ctx.UI_setup();
  const users = env.book['UI_Users'];
  users.appendRow(['ayu', 'Ayu', 'staff', 'r1@x', 'pw', '', '', '']);
  users.appendRow(['dewa', 'Dewa', 'staff', 'r2@x', 'pw', '', '', '']);
  users.appendRow(['boss', 'Seb', 'manager', 'boss@x', 'pw', '', '', '']);
  users.appendRow(['made', 'Made', 'gear', 'made@x', 'pw', '', '', '']);
  env.set = d => env.ctx.MONTHEND._clock(() => d);
  env.set(when);
  return env;
}
const login = (env, u) => env.call({ action: 'login', username: u, password: 'pw', deviceId: 'dev-' + u }).token;
const state = (env, token) => env.call({ action: 'me_state', token }).monthEnd;
const task = (st, key) => st.tasks.find(t => t.key === key);

test('calendar: which month, which banner (last day, February, the 1st, later)', () => {
  const w = d => { const e = env0(d); return JSON.parse(JSON.stringify(e.ctx.MONTHEND._when(d))); }; // an object of the script context
  assert.deepStrictEqual(w(at(2026, 12, 31)), { month: '2026-12', phase: 'last', today: '2026-12-31' });
  assert.deepStrictEqual(w(at(2026, 12, 30)), { month: '2026-12', phase: 'early', today: '2026-12-30' });
  assert.deepStrictEqual(w(at(2027, 1, 1, 0, 5)), { month: '2026-12', phase: 'first', today: '2027-01-01' }, 'just after midnight, hostel time');
  assert.deepStrictEqual(w(at(2027, 1, 2)), { month: '2026-12', phase: 'after', today: '2027-01-02' });
  assert.deepStrictEqual(w(at(2026, 12, 15)), { month: '2026-11', phase: 'after', today: '2026-12-15' });
  assert.strictEqual(w(at(2027, 2, 28)).phase, 'last', 'February 2027: the 28th');
  assert.strictEqual(w(at(2028, 2, 28)).phase, 'early', 'February 2028 (leap year): the 28th is the day before');
  assert.strictEqual(w(at(2028, 2, 29)).phase, 'last');
  assert.strictEqual(w(at(2026, 11, 30, 23, 59)).phase, 'last', '30 November 23:59 hostel time');
  assert.strictEqual(w(at(2026, 11, 30, 16, 30)).phase, 'last', 'not UTC: 16:30 at the hostel = 08:30 UTC');
});

test('banner: orange on the last day, red the next day if not ticked, gone when everything is ticked', () => {
  const env = env0(at(2026, 12, 29));
  const ayu = login(env, 'ayu');
  let st = state(env, ayu);
  assert.strictEqual(st.month, '2026-11', 'the 29th: still November (all undone, but nobody ticks old months here)');
  assert.strictEqual(st.tone, '', 'November 2026 was before the app: no banner (owner 08/12)');
  env.set(at(2026, 12, 8));
  assert.strictEqual(state(env, ayu).tone, '', 'the 8th of December: no red banner for November');
  assert.strictEqual(env.call({ action: 'pull', token: ayu }).monthEnd.tone, '');
  env.set(at(2026, 12, 30));
  st = state(env, ayu);
  assert.strictEqual(st.month, '2026-12'); assert.strictEqual(st.tone, 'soon'); assert.strictEqual(st.label, 'December 2026');
  env.set(at(2026, 12, 31));
  st = state(env, ayu);
  assert.strictEqual(st.tone, 'orange'); assert.strictEqual(st.left, 5);
  assert.deepStrictEqual(st.tasks.map(t => [t.key, t.due]), [['unpaid', 'last'], ['beds24', 'last'], ['commissions', 'last'], ['partners', 'last'], ['safe', 'first']]);
  // the pull carries the same state (banner without Internet)
  const pull = env.call({ action: 'pull', token: ayu });
  assert.strictEqual(pull.monthEnd.tone, 'orange');
  // the safe count is not ticked before the 1st
  const early = env.call({ action: 'me_tick', token: ayu, month: '2026-12', task: 'safe' });
  assert.strictEqual(early.error, 'too_early');
  for (const k of ['unpaid', 'beds24', 'partners']) assert.ok(env.call({ action: 'me_tick', token: ayu, month: '2026-12', task: k, note: k === 'unpaid' ? 'Room 3 left, paid by transfer, waiting' : '' }).ok);
  st = env.call({ action: 'me_tick', token: ayu, month: '2026-12', task: 'commissions' }).monthEnd;
  assert.strictEqual(st.tone, '', 'last day: all four ticked, no banner (the safe count is for tomorrow)');
  assert.deepStrictEqual([task(st, 'unpaid').done.name, task(st, 'unpaid').done.note], ['Ayu', 'Room 3 left, paid by transfer, waiting']);
  assert.match(task(st, 'unpaid').done.at, /^2026-12-31T02:00/);
  // the sheet keeps one row per tick
  const rows = env.book['UI_MonthEnd'].data;
  assert.deepStrictEqual(rows[0], ['Month', 'Task', 'Done at', 'Username', 'Name', 'Note', 'Undone at']);
  assert.strictEqual(rows.length, 5);
  // the 1st: orange for the safe count
  env.set(at(2027, 1, 1, 9));
  st = state(env, ayu);
  assert.deepStrictEqual([st.month, st.phase, st.tone, st.left], ['2026-12', 'first', 'orange', 1]);
  // the 2nd: red until the safe is counted
  env.set(at(2027, 1, 2, 9));
  assert.strictEqual(state(env, ayu).tone, 'red');
});

test('red on the 1st when a task of the last day is missing; ticking late is allowed', () => {
  const env = env0(at(2027, 1, 1, 14));
  const dewa = login(env, 'dewa');
  let st = state(env, dewa);
  assert.deepStrictEqual([st.month, st.tone, st.left], ['2026-12', 'red', 5]);
  for (const k of ['unpaid', 'beds24', 'commissions', 'partners']) env.call({ action: 'me_tick', token: dewa, month: '2026-12', task: k });
  st = state(env, dewa);
  assert.strictEqual(st.tone, 'orange', 'only the safe count left on the 1st');
  st = env.call({ action: 'me_tick', token: dewa, month: '2026-12', task: 'safe', note: 'counted alone' }).monthEnd;
  assert.deepStrictEqual([st.tone, st.left], ['', 0]);
  // a tick for another month is refused (an old screen): press Refresh
  assert.strictEqual(env.call({ action: 'me_tick', token: dewa, month: '2026-11', task: 'unpaid' }).error, 'closed');
  // from the 30th of January, the January tasks take over
  env.set(at(2027, 1, 30));
  assert.strictEqual(state(env, dewa).month, '2027-01');
});

test('the safe count ticks itself when a count of the safe is finished from the last day on', () => {
  const env = env0(at(2027, 1, 1, 15));
  const ayu = login(env, 'ayu');
  const sc = env.book['Safe_Count'] || env.ctx.SpreadsheetApp.getActiveSpreadsheet().insertSheet('Safe_Count');
  const row = (status, by, second, doneAt) => { const r = Array(19).fill(''); r[0] = 'SC' + Math.random(); r[1] = status; r[5] = by; r[7] = second; r[17] = doneAt; sc.data.push(r); };
  sc.data.push(['Id', 'Status']);
  row('done', 'Ayu', 'Dewa', at(2026, 12, 15).toISOString());   // mid-month: does not count
  row('checking', 'Ayu', '', '');                               // not finished
  assert.strictEqual(task(state(env, ayu), 'safe').done, null);
  row('checked', 'Ayu', 'Dewa', at(2027, 1, 1, 14, 40).toISOString());
  const t = task(state(env, ayu), 'safe');
  assert.deepStrictEqual([t.done.auto, t.done.name], [true, 'Ayu + Dewa']);
});

test('commissions: each receptionist ticks for himself; others ticked once; undo by the person or a manager', () => {
  const env = env0(at(2026, 12, 31, 18));
  const ayu = login(env, 'ayu'), dewa = login(env, 'dewa'), boss = login(env, 'boss');
  env.call({ action: 'me_tick', token: ayu, month: '2026-12', task: 'commissions' });
  let st = env.call({ action: 'me_tick', token: dewa, month: '2026-12', task: 'commissions' }).monthEnd;
  assert.deepStrictEqual(task(st, 'commissions').ticks.map(k => k.name), ['Ayu', 'Dewa']);
  env.call({ action: 'me_tick', token: ayu, month: '2026-12', task: 'commissions' });
  env.call({ action: 'me_tick', token: ayu, month: '2026-12', task: 'partners' });
  st = env.call({ action: 'me_tick', token: dewa, month: '2026-12', task: 'partners' }).monthEnd;
  assert.deepStrictEqual(task(st, 'partners').ticks.map(k => k.name), ['Ayu'], 'done once: the second tick writes nothing');
  assert.strictEqual(env.book['UI_MonthEnd'].data.length, 4);
  assert.strictEqual(env.call({ action: 'me_undo', token: dewa, month: '2026-12', task: 'partners' }).error, 'forbidden');
  st = env.call({ action: 'me_undo', token: boss, month: '2026-12', task: 'partners' }).monthEnd;
  assert.strictEqual(task(st, 'partners').done, null);
  assert.match(env.book['UI_MonthEnd'].data.find(r => r[1] === 'partners')[6], / by Seb$/, 'kept, with who undid it');
  // gear accounts never see it; an unknown task is refused
  const made = login(env, 'made');
  assert.strictEqual(env.call({ action: 'me_state', token: made }).error, 'forbidden');
  assert.strictEqual(env.call({ action: 'me_tick', token: ayu, month: '2026-12', task: 'nope' }).error, 'bad_request');
});

test('e-mail of the 2nd to Seb: done, by whom, what is missing; once', () => {
  const env = env0(at(2026, 12, 31, 12));
  // make the reception staff active, as in the real sheet
  env.book['UI_Users'].data.forEach((r, i) => { if (i && r[2] === 'staff') r[7] = true; });
  const ayu = login(env, 'ayu');
  env.call({ action: 'me_tick', token: ayu, month: '2026-12', task: 'unpaid', note: 'Room 5 left without paying the bar: message sent' });
  env.call({ action: 'me_tick', token: ayu, month: '2026-12', task: 'commissions' });
  env.set(at(2027, 1, 1, 8)); assert.strictEqual(env.ctx.ME_morningMail(), 'not the 2nd');
  env.set(at(2027, 1, 2, 8));
  assert.strictEqual(env.ctx.ME_morningMail(), 'sent');
  assert.strictEqual(env.ctx.ME_morningMail(), 'already sent');
  assert.strictEqual(env.mails.length, 1);
  const m = env.mails[0];
  assert.strictEqual(m.to, 'sebien.legoff@gmail.com');
  assert.match(m.subject, /December 2026 — 3 missing/);
  assert.match(m.body, /Done {5}Unpaid guests \(rooms and bar\): Ayu \(31\/12 12:00\)/);
  assert.match(m.body, /note of Ayu: Room 5 left without paying the bar/);
  assert.match(m.body, /not ticked by: Dewa/);
  assert.match(m.body, /MISSING {2}Beds24 check/);
  assert.match(m.body, /MISSING {2}Count of the safe/);
});

test('setup: the tab and one daily trigger', () => {
  const env = env0(at(2026, 12, 8));
  assert.match(env.ctx.ME_setup(), /installed/);
  assert.match(env.ctx.ME_setup(), /already installed/);
  assert.strictEqual(env.triggers.filter(t => t.fn === 'ME_morningMail').length, 1);
  assert.ok(env.book['UI_MonthEnd']);
});

test('a month the sheet turned into a date is still read (owner 31/12: Done pressed, nothing shown)', () => {
  const env = env0(at(2026, 12, 31));
  const ayu = login(env, 'ayu');
  env.call({ action: 'me_tick', token: ayu, month: '2026-12', task: 'unpaid' });
  const sh = env.book['UI_MonthEnd'];
  // what Sheets did: the month cell became a date (1 Dec 2026, hostel time), and a second tick of the same person
  sh.data[1][0] = new Date(Date.UTC(2026, 10, 30, 16));
  sh.appendRow([new Date(Date.UTC(2026, 10, 30, 16)), 'unpaid', new Date().toISOString(), 'ayu', 'Ayu', '', '']);
  const t = task(state(env, ayu), 'unpaid');
  assert.ok(t.done, 'the tick is seen');
  assert.strictEqual(t.ticks.length, 1, 'the same person counted once');
  env.call({ action: 'me_tick', token: login(env, 'dewa'), month: '2026-12', task: 'beds24' });
  assert.ok(String(sh.data[sh.data.length - 1][0]).replace(/^'/, '') === '2026-12', 'written as text');
  assert.ok(task(state(env, ayu), 'beds24').done);
});
