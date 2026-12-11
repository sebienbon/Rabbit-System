// Guest bills in groups (js/billgroups.js, owner 11/12).
import test from 'node:test';
import assert from 'node:assert';
import { groupBills, billOf, nameKey } from '../../js/billgroups.js';

const b = (guest, day, total = 100) => ({ guest, total, count: 1, oldest: day + '100000000', newest: day + '100000000' });

test('here (leaving soonest first, today red / tomorrow orange), no booking, staff, old', () => {
  const info = { today: '2026-12-11', staff: ['Muhammad Khalqi', 'Boss'], stays: [
    { names: ['Smith Anna'], departure: '2026-12-11', room: 'Tree House', out: false },
    { names: ['Bob Lee', 'Jessica Rossi'], departure: '2026-12-12', room: 'Dorm', out: false },
    { names: ['Cleo Long'], departure: '2026-12-20', out: false },
    { names: ['Left Today'], departure: '2026-12-11', out: true }] };
  const g = groupBills([b('Cleo Long', '20261209'), b('Jessica Rossi', '20261210'), b('Anna Smith', '20261210'), b('Boss', '20261201'),
    b('Muhammad Khalqi', '20261211'), b('Walk In', '20261211'), b('Gone Guy', '20261120'), b('Left Today', '20261209')], info, '2026-12-11');
  assert.deepStrictEqual(g.here.map(x => [x.u.guest, x.when]), [['Anna Smith', 'today'], ['Jessica Rossi', 'tomorrow'], ['Cleo Long', '']]);
  assert.deepStrictEqual(g.others.map(u => u.guest), ['Walk In']);
  assert.deepStrictEqual(g.staff.map(u => u.guest), ['Boss', 'Muhammad Khalqi']);
  assert.deepStrictEqual(g.old.map(u => u.guest), ['Gone Guy', 'Left Today']);
});

test('the Out warning finds the bill by any name of the booking', () => {
  const unpaid = new Map([['Jessica Rossi', b('Jessica Rossi', '20261210', 30000)], ['Bob Lee', b('Bob Lee', '20261210', 20000)], ['Other', b('Other', '20261210')]]);
  assert.deepStrictEqual(billOf(unpaid, ['Lee Bob', 'Jessica Rossi']), { total: 50000, count: 2, who: ['Jessica Rossi', 'Bob Lee'] });
  assert.strictEqual(billOf(unpaid, ['Nobody']), null);
  assert.strictEqual(nameKey('Sébastien  LE goff'), nameKey('le Goff Sebastien'));
});

test('a volunteer checked in (no Beds24 booking) is a guest in the hostel, marked Volunteer', () => {
  const info = { today: '2026-12-11', staff: [], stays: [
    { bookId: 'HMX1', names: ['Amelia'], departure: '2026-12-15', room: 'Volunteer centre', out: false, house: 'Volunteer' },
    { bookId: 'HMX2', names: ['Old Server'], departure: '2026-12-15', room: 'Volunteer centre', out: false },
    { bookId: '123', names: ['Paying Guest'], departure: '2026-12-15', room: 'Dorm', out: false }] };
  const g = groupBills([b('Amelia', '20261208'), b('Old Server', '20261208'), b('Paying Guest', '20261208'), b('emilia volunteer', '20261211')], info, '2026-12-11');
  assert.deepStrictEqual(g.here.map(x => [x.u.guest, x.house]), [['Amelia', 'Volunteer'], ['Old Server', 'Volunteer'], ['Paying Guest', '']]);
  assert.deepStrictEqual(g.others.map(u => u.guest), ['emilia volunteer'], 'another spelling is not joined');
});
