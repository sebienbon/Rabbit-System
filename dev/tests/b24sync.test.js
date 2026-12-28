// Beds24 ↔ Entries sync (31.Beds24_sync.gs), owner 03/12: a payment changed in Beds24 after it was imported,
// a "still to pay" row that lost its booking id (old sheet menu syncManualToEntries), a payment deleted in Beds24.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const vm = require('vm');
const { makeEnv } = require('./gas-shim');

const ymd = d => new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10);
const today = new Date(), yesterday = new Date(Date.now() - 86400000);
const HEAD = ['Date', 'Category', 'Sub-category', 'object', 'Qty', 'Auto price per unit', 'Auto price', 'Real price (if different)', 'Author',
  'Theorical cost per unit', 'Theorical cost', 'Real cost (if different)', 'Guest', 'Payment Type', 'Time stamp', 'month correction', 'Comment',
  'Pouchnation time', 'Status', 'Seller', 'Booking', 'Line'];

function setup(bookings, extra = {}) {
  const da = [['']]; ['Cash', 'Credit / Debit Card', 'Transfer/Others', 'Unpaid'].forEach((p, i) => { da[i + 1] = []; da[i + 1][16] = p; });
  const env = makeEnv({ sheets: Object.assign({ 'Entries': [HEAD], 'Entries Manual': [HEAD.slice(0, 18)], 'Data activities': da }, extra) });
  Object.assign(env.props, { B24_API_KEY: 'k', B24_PROP_KEY: 'p', B24_LIVE: 'yes', B24_START: '2020-01-01' });
  env.ctx.UrlFetchApp = { fetch: (url, opt) => {
    const body = JSON.parse(opt.payload), fn = url.split('/').pop();
    let out = [];
    if (fn === 'getBookings') {
      out = body.bookId ? bookings.filter(b => b.bookId === body.bookId)
        : bookings.filter(b => b.firstNight.replace(/-/g, '') >= body.arrivalFrom && b.firstNight.replace(/-/g, '') <= body.arrivalTo
          && (!body.departureFrom || b.lastNight.replace(/-/g, '') >= body.departureFrom));
    }
    if (fn === 'setBooking') { (env.sent = env.sent || []).push(body); out = { success: true }; }
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify(JSON.parse(JSON.stringify(out))) };
  } };
  vm.runInContext(fs.readFileSync(__dirname + '/../server/31.Beds24_sync.gs', 'utf8'), env.ctx);
  return env;
}
const booking = (id, name, room, price, payments = []) => ({
  bookId: id, firstNight: ymd(yesterday), lastNight: ymd(today), status: '1', guestFirstName: name, guestName: '', referer: 'Booking.com',
  invoice: [{ invoiceId: 'c' + id, type: '8', description: room + ' Thursday, 26 November', qty: '1', price: String(price) }].concat(payments),
});
const pay = (id, amount, status = 'Cash') => ({ invoiceId: id, type: '200', description: '', qty: '-1', price: String(amount), status, createTime: '2026-12-03 05:05:07' });
const rows = env => env.book['Entries'].data.slice(1).filter(r => r[14]);
const manual = env => env.book['Entries Manual'].data.slice(1).filter(r => r[16]);

test('a payment changed in Beds24 after its import: the row follows, in Entries and Entries Manual', () => {
  const b = booking('91561572', 'Klaudia Wojcik', 'White House', 581000, [pay('179735260', 180500)]);
  const env = setup([b]);
  env.ctx.B24.run();
  let r = rows(env).filter(x => x[13] === 'Cash');
  assert.deepStrictEqual(r.map(x => [x[7], x[20], x[21]]), [[180500, '91561572', '179735260']]);
  b.invoice[1].price = '581000';                                     // corrected in Beds24
  env.ctx.B24.run();
  r = rows(env);
  // the 400 500 still to pay written at the first run goes to 0 (Cancelled): nothing left to pay
  assert.deepStrictEqual(r.map(x => [x[7], x[13]]), [[581000, 'Cash'], [0, 'Cancelled']]);
  assert.match(r[0][16], /changed in Beds24, was 180500 Cash/);
  assert.deepStrictEqual(manual(env).map(x => [x[7], x[13]]), [[581000, 'Cash'], [0, 'Cancelled']]);
  env.ctx.B24.run();                                                 // nothing more to do
  assert.strictEqual(rows(env).length, 2);
  assert.strictEqual((rows(env)[0][16].match(/changed in Beds24/g) || []).length, 1);
});

test('a still-to-pay row that lost its booking id is taken back, then cancelled when Beds24 is paid', () => {
  const b = booking('93112019', 'Klaudia Wojcik', 'Double inside building', 660000);
  const env = setup([b]);
  env.ctx.B24.run();
  let r = rows(env);
  assert.deepStrictEqual(r.map(x => [x[7], x[13], x[20]]), [[660000, 'Unpaid', '93112019']]);
  r[0][20] = ''; r[0][21] = '';                                      // what the old menu did
  b.invoice.push(pay('179735253', 660000));                          // paid in Beds24
  env.ctx.B24.run();
  r = rows(env);
  const unpaid = r.find(x => x[16].indexOf('still to pay') >= 0), paid = r.find(x => x[13] === 'Cash');
  assert.deepStrictEqual([unpaid[7], unpaid[13], unpaid[20]], [0, 'Cancelled', '93112019'], 'given back its booking, then cancelled');
  assert.strictEqual(paid[7], 660000);
  const m = manual(env).find(x => x[16] === unpaid[14]);
  assert.deepStrictEqual([m[7], m[13]], [0, 'Cancelled'], 'Entries Manual follows');
  assert.strictEqual(rows(env).filter(x => x[13] === 'Unpaid').length, 0);
});

test('not sure which booking (same guest, same room twice): B24_Control, nothing changed', () => {
  const b1 = booking('91561571', 'Klaudia Wojcik', 'White House', 581000), b2 = booking('91561572', 'Klaudia Wojcik', 'White House', 581000);
  const env = setup([b1, b2]);
  env.ctx.B24.run();
  const r = rows(env);
  assert.strictEqual(r.length, 2);
  r.forEach(x => { x[20] = ''; x[21] = ''; });
  env.ctx.B24.run();
  const ctl = env.book['B24_Control'].data.slice(1).filter(x => /without booking number/.test(x[3]));
  assert.strictEqual(ctl.length, 2);
  assert.ok(rows(env).filter(x => x[13] === 'Unpaid').every(x => x[20] === ''), 'left as they were');
  assert.strictEqual(rows(env).length, 2, 'no new Unpaid row on top of them');
  env.ctx.B24.run();
  assert.strictEqual(env.book['B24_Control'].data.slice(1).filter(x => /without booking number/.test(x[3])).length, 2, 'listed once');
});

test('a payment deleted in Beds24 after its import: reported in B24_Control, the row stays', () => {
  const b = booking('95811650', 'Calum Hull', 'Tree House', 130000, [pay('177354715', 130000, 'Credit / Debit Card')]);
  const env = setup([b]);
  env.ctx.B24.run();
  b.invoice.pop();
  env.ctx.B24.run();
  const ctl = env.book['B24_Control'].data.slice(1).filter(x => /deleted in Beds24/.test(x[3]));
  assert.strictEqual(ctl.length, 1);
  assert.strictEqual(rows(env).filter(x => x[13] === 'Credit / Debit Card')[0][7], 130000);
});

test('a booking that left more than 7 days ago with a row still to pay: read by its number, cancelled when cancelled in Beds24', () => {
  const old = new Date(Date.now() - 20 * 86400000), left = new Date(Date.now() - 15 * 86400000);
  const b = { ...booking('95999999', 'Annika Kirsch', 'Tree House', 110500), firstNight: ymd(old), lastNight: ymd(left), referer: 'Hostelworld.com' };
  const env = setup([b]);
  const row = [old, 'Income', 'Room', 'Tree House', '', '', '', 110500, 'Beds24 · Hostelworld.com', '', '', '', 'Annika Kirsch', 'Unpaid',
    '20261114000359699', '', 'From Beds24: still to pay', '', '', '', '95999999', ''];
  env.book['Entries'].data.push(row);
  env.ctx.B24.run();
  assert.strictEqual(rows(env)[0][13], 'Unpaid', 'nothing changed while Beds24 says it is due');
  b.status = '0';                                                    // cancelled in Beds24, long after
  env.ctx.B24.run();
  assert.deepStrictEqual([rows(env)[0][7], rows(env)[0][13]], [0, 'Cancelled']);
});

// Owner 07/12: a room night never collected is marked "Lost" in Guest bills (30.UI_api line_lost). It is not a payment.
test('a still-to-pay row marked Lost: never sent to Beds24 as a payment, no new still-to-pay row, no alert if cancelled later', () => {
  const b = booking('97000001', 'Runa Away', 'Bird Nest', 250000);
  const env = setup([b]);
  env.ctx.B24.run();
  let r = rows(env);
  assert.deepStrictEqual(r.map(x => [x[7], x[13], x[20]]), [[250000, 'Unpaid', '97000001']]);
  r[0][13] = 'Lost';                                                 // what line_lost writes (same row, same id)
  env.ctx.B24.run();
  assert.strictEqual((env.sent || []).length, 0, 'no payment line added in Beds24');
  assert.deepStrictEqual(rows(env).map(x => [x[7], x[13]]), [[250000, 'Lost']], 'no second still-to-pay row');
  b.status = '0';                                                    // cancelled in Beds24 afterwards
  env.ctx.B24.run();
  assert.deepStrictEqual(rows(env).map(x => [x[7], x[13]]), [[250000, 'Lost']]);
  const ctl = (env.book['B24_Control'] ? env.book['B24_Control'].data.slice(1) : []).filter(x => /refund\?/.test(String(x[2]) + String(x[3])));
  assert.strictEqual(ctl.length, 0, 'not reported as "paid line: refund?"');
});

test('a name corrected in Beds24 after the still-to-pay row was written: the Unpaid row takes the new name (owner 13/12)', () => {
  const b = booking('97581027', 'Lucy anne', 'Single Room', 145800);
  const env = setup([b]);
  env.ctx.B24.run();
  assert.deepStrictEqual(rows(env).map(x => [x[12], x[13]]), [['Lucy anne', 'Unpaid']]);
  b.guestName = 'harper';                                            // completed in Beds24 a few minutes later
  env.ctx.B24.run();
  assert.deepStrictEqual(rows(env).map(x => [x[12], x[7], x[13]]), [['Lucy anne harper', 145800, 'Unpaid']], 'renamed, no second row');
  assert.strictEqual(manual(env)[0][12], 'Lucy anne harper', 'Entries Manual follows');
  env.ctx.B24.run();
  assert.strictEqual(rows(env).length, 1);
  // a paid row keeps the name it was paid under
  b.invoice.push(pay('555', 145800)); env.ctx.B24.run();
  b.guestFirstName = 'Lucy'; b.guestName = 'Harper'; env.ctx.B24.run();
  assert.ok(rows(env).filter(x => x[13] === 'Cash').every(x => x[12] === 'Lucy anne harper'));
});

test('owner 14/12: a room line put on another bill at the desk (bill_move) is not renamed back by the sync', () => {
  const b = booking('80000066', 'Lucy anne harper', 'Single Room', 131220);
  const env = setup([b]);
  env.ctx.B24.run();
  const data = env.book['Entries'].data, i = data.findIndex(x => x[12] === 'Lucy anne harper');
  data[i][12] = 'Clara moreau'; data[i][16] = 'From Beds24: still to pay · moved from Lucy anne harper';
  env.ctx.B24.run();
  assert.deepStrictEqual(rows(env).map(x => [x[12], x[13]]), [['Clara moreau', 'Unpaid']]);
});

test('owner 25/12: a booking made with no name ("Booking <id>"): the name Beds24 has now is kept for the display, nothing renamed', () => {
  const b = booking('98096509', '', 'Pillow Room', 277020, [pay('901', 277020, 'Credit / Debit Card')]);
  const other = booking('98096510', '', 'Bola Bola', 100000);
  const env = setup([b, other]);
  env.ctx.B24.run();
  const posRow = ts => { const r = []; r[0] = '25/12/2026'; r[1] = 'Income'; r[2] = 'Service'; r[3] = 'Restaurant'; r[7] = 75000;
    r[8] = 'Bar POS'; r[12] = 'Booking 98096509'; r[13] = 'Unpaid'; r[14] = ts; r[16] = 'Tempeh Schnitzel · Bar POS bill #57 (open)'; return r; };
  env.book['Entries'].data.push(posRow('20261225202800439'));
  env.ctx.B24.run();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ctx.B24.placeholderNames())), {}, 'no name in Beds24 yet: nothing to show');
  const before = JSON.stringify(env.book['Entries'].data);
  b.guestFirstName = 'Lisa';                                          // the desk types the name in Beds24 afterwards
  env.ctx.B24.run();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ctx.B24.placeholderNames())), { 'Booking 98096509': 'Lisa' });
  assert.ok(rows(env).filter(r => r[14] === '20261225202800439' || r[13] === 'Credit / Debit Card').every(r => r[12] === 'Booking 98096509'), 'the rows keep their guest');
  assert.strictEqual(JSON.stringify(env.book['Entries'].data).includes('"Lisa"'), false, 'nothing written as Lisa in the sheet');
  assert.ok(before.length > 0);
  // the booking leaves the sync window: the name stays known while its bills are there
  env.ctx.UrlFetchApp = { fetch: () => ({ getResponseCode: () => 200, getContentText: () => '[]' }) };
  env.ctx.B24.run();
  assert.strictEqual(env.ctx.B24.placeholderNames()['Booking 98096509'], 'Lisa');
  // its bills gone from Entries: forgotten
  env.book['Entries'].data = env.book['Entries'].data.filter((r, k) => k === 0 || r[12] !== 'Booking 98096509');
  env.ctx.B24.run();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ctx.B24.placeholderNames())), {});
});

// owner 28/12: a name changed after the bar bill started → one bill, and the bar POS is told
const barRow = (ts, guest, pay = 'Unpaid') => { const r = []; r[0] = new Date(); r[1] = 'Income'; r[2] = 'Service'; r[3] = 'Bar'; r[7] = 50000;
  r[8] = 'Bar POS'; r[12] = guest; r[13] = pay; r[14] = ts; r[16] = 'Large Bintang · Bar POS bill #7 (open)'; return r; };
test('owner 28/12: a name changed in Beds24: the bar lines still to pay follow the room line, UI_Renames tells the POS', () => {
  const b = booking('97000001', 'Jon', 'Bola Bola', 200000);
  const env = setup([b]);
  env.ctx.B24.run();                                                 // first run: the name is only noted
  env.book['Entries'].data.push(barRow('20261228090000001', 'Jon'), barRow('20261228090000002', 'Jon', 'Cash'));
  env.ctx.B24.run();
  assert.strictEqual(env.book['UI_Renames'], undefined, 'nothing changed: nothing logged');
  b.guestName = 'Smith';                                             // completed in Beds24
  env.ctx.B24.run();
  const by = ts => rows(env).find(r => r[14] === ts);
  assert.strictEqual(rows(env).find(r => r[2] === 'Room')[12], 'Jon Smith');
  assert.strictEqual(by('20261228090000001')[12], 'Jon Smith', 'the bar line still to pay follows');
  assert.strictEqual(by('20261228090000002')[12], 'Jon', 'a paid line keeps its name');
  const log = env.book['UI_Renames'].data;
  assert.deepStrictEqual(log.slice(1).map(r => [String(r[1]).replace("'", ''), r[2], r[3], r[5], r[6]]), [['97000001', 'Jon', 'Jon Smith', 'beds24', 1]]);
  const rn = JSON.parse(JSON.stringify(env.ctx.B24.recentRenames(14)));
  assert.deepStrictEqual(rn.map(x => [x.bookId, x.from, x.to]), [['97000001', 'Jon', 'Jon Smith']]);
  assert.strictEqual(env.ctx.B24.renameMap()['jon'], 'Jon Smith');
  env.ctx.B24.run();
  assert.strictEqual(env.book['UI_Renames'].data.length, 2, 'once');
});

test('owner 28/12: the desk changes a name: Beds24 first (read back), then the lines, then UI_Renames', () => {
  const b = booking('97000002', 'Marie', 'Pillow Room', 150000);
  b.guestName = 'Dupon';
  const env = setup([b]);
  env.ctx.B24.run();
  env.book['Entries'].data.push(barRow('20261228090000003', 'Marie Dupon'));
  const fetch0 = env.ctx.UrlFetchApp.fetch;
  env.ctx.UrlFetchApp = { fetch: (url, opt) => { const body = JSON.parse(opt.payload);
    if (url.endsWith('setBooking') && body.guestFirstName) { b.guestFirstName = body.guestFirstName; b.guestName = body.guestName; }
    return fetch0(url, opt); } };
  const r = JSON.parse(JSON.stringify(env.ctx.B24.renameBooking('97000002', '  Marie   Dupont ', 'Ayu')));
  assert.deepStrictEqual(r, { from: 'Marie Dupon', to: 'Marie Dupont', lines: 2 });
  assert.deepStrictEqual(env.sent.filter(x => x.guestFirstName).map(x => [x.guestFirstName, x.guestName]), [['Marie', 'Dupont']]);
  assert.ok(rows(env).every(x => x[12] === 'Marie Dupont'));
  assert.strictEqual(manual(env)[0][12], 'Marie Dupont');
  assert.deepStrictEqual(env.book['UI_Renames'].data.slice(1).map(x => [x[2], x[3], x[4], x[5]]), [['Marie Dupon', 'Marie Dupont', 'Ayu', 'desk']]);
  env.ctx.B24.run();
  assert.strictEqual(env.book['UI_Renames'].data.length, 2, 'the sync does not log it a second time');
  // Beds24 refuses the name: nothing changed here
  env.ctx.UrlFetchApp = { fetch: fetch0 };
  assert.throws(() => env.ctx.B24.renameBooking('97000002', 'Marie Durand', 'Ayu'), /did not take the new name/);
  assert.ok(rows(env).every(x => x[12] === 'Marie Dupont'));
});
