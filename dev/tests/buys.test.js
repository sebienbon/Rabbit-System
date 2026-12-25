// What was bought on Gili Meno → the bar POS stock (40.Buys.gs, owner 22/12): the POS's items, the photo of the note
// read by Claude, the lines kept with the expense, pos_guests giving them to the POS, a deleted expense = gone.
const test = require('node:test');
const assert = require('node:assert');
const { makeEnv } = require('./gas-shim');

const tsAt = ms => new Date(ms + 8 * 3600000).toISOString().replace(/\D/g, '').slice(0, 17);
const ENTRIES_HEAD = ['Date', 'Category', 'Sub-category', 'object', 'Qty', 'Auto price per unit', 'Auto price', 'Real price (if different)', 'Author',
  'Theorical cost per unit', 'Theorical cost', 'Real cost (if different)', 'Guest', 'Payment type', 'Time stamp', 'Comment', 'Comment2'];
const DA = [
  ['Activity', 'Selling Price', 'Purchase prices', '', '', '', '', '', 'Category', 'Sub-category - Income', 'Staff', 'Service', 'Transport', 'Tour', 'Other', 'Paid', 'Payment type'],
  ['Towel', '50,000Rp', '', '', '', '', '', '', '', '', 'Boss', 'Bar', '', '', 'Restaurant', '', 'Cash'],
  ['Laundry', '30,000Rp', '', '', '', '', '', '', '', '', '', 'Laundry', '', '', 'Cleaning', '', 'Transfer/Others'],
  ['Bar'],
];
function env0() {
  const env = makeEnv({ sheets: {
    'Cashouts&Cor': [['Column 1', 'Time ', 'Cashout', 'Difference', 'Cash in box', 'Change suply', 'Author', 'Comment', 'Type'], ['01/11/2026', '15:00:08', 0, 0, 100000, '', 'r1@x', '', 'Closing']],
    'Entries': [ENTRIES_HEAD], 'Entries Manual': [['']], 'Data activities': DA.map(r => r.slice()),
    '24datafeed': [['Guest Name', 'First Name', 'Full']], 'New guest': [['']],
  } });
  env.ctx.UI_setup();
  const u = env.book['UI_Users'];
  u.appendRow(['ayu', 'Ayu', 'staff', 'r1@x', 'pw', '', '', '']);
  u.appendRow(['bar-pos', 'Bar POS', 'manager', 'Bar POS', 'pw', '', '', '']);
  u.appendRow(['made', 'Made', 'gear', 'made@x', 'pw', '', '', '']);
  return env;
}
// a refused call answers { ok: false, message }
const refused = (r, re) => { assert.strictEqual(r.ok, false, JSON.stringify(r)); assert.match(r.message, re); };
const login = (env, u) => env.call({ action: 'login', username: u, password: 'pw', deviceId: 'dev-' + u }).token;
let n = 0, clock = Date.now();
const op = (type, payload) => ({ id: 'op' + (++n), type, at: new Date().toISOString(), payload });
const push = (env, token, ...ops) => env.call({ action: 'push', token, deviceId: 'dev-ayu', ops });
const newTs = () => tsAt(clock = Math.max(Date.now(), clock + 1));
const ITEMS = [
  { id: 'telur', name: 'telur', en: 'eggs', unit: 'pcs', kind: 'restaurant', packs: [{ id: 'telur-tray-30', name: 'Telur 1 tray (30 butir)' }] },
  { id: 'tomat', name: 'tomat', en: 'tomatoes', unit: 'g', kind: 'restaurant', packs: [] },
  { id: 'sunlight', name: 'sunlight', en: 'dish soap', unit: 'ml', kind: 'cleaning', packs: [] },
];
const B64 = Buffer.from('fake jpeg').toString('base64');
function claude(env, answer, code = 200) {
  env.asked = [];
  env.ctx.UrlFetchApp = { fetch: (url, opt) => {
    env.asked.push({ url, body: JSON.parse(opt.payload), key: opt.headers['x-api-key'] });
    return { getResponseCode: () => code, getContentText: () => JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }] }) };
  } };
}

test('the POS sends its items; the desk reads them; only the POS account may send them', () => {
  const env = env0();
  const pos = login(env, 'bar-pos'), ayu = login(env, 'ayu');
  refused(env.call({ action: 'by_items', token: ayu, items: ITEMS }), /POS account/);
  assert.strictEqual(env.call({ action: 'by_items', token: pos, items: [...ITEMS, { name: 'no id' }] }).n, 3);
  const r = env.call({ action: 'by_list', token: ayu });
  assert.deepStrictEqual(r.items.map(i => [i.id, i.unit, i.packs.length]), [['telur', 'pcs', 1], ['tomat', 'g', 0], ['sunlight', 'ml', 0]]);
  assert.deepStrictEqual(r.stock, { Restaurant: 'restaurant', Bar: 'bar', Cleaning: 'cleaning' });
  assert.strictEqual(r.ai, false);
  refused(env.call({ action: 'by_list', token: login(env, 'made') }), /Not for this account/);
  // sent again: the list is replaced, not added to
  env.call({ action: 'by_items', token: pos, items: ITEMS.slice(0, 1) });
  assert.strictEqual(env.call({ action: 'by_list', token: ayu }).items.length, 1);
});

test('the photo of a note: kept in Drive, read by Claude, only known items / units / packs kept', () => {
  const env = env0();
  env.call({ action: 'by_items', token: login(env, 'bar-pos'), items: ITEMS });
  const ayu = login(env, 'ayu');
  // no key yet: the photo is kept, no reading
  let r = env.call({ action: 'by_scan', token: ayu, data: B64, object: 'Restaurant' });
  assert.ok(r.photo && env.drive.files[r.photo], 'photo in Drive');
  assert.deepStrictEqual([r.ai, r.why], [false, 'no_key']);
  refused(env.call({ action: 'by_scan', token: ayu, data: 'not base64!!', object: 'Restaurant' }), /take it again/);
  env.props.AI_KEY = 'sk-test';
  claude(env, { readable: true, shop: 'Toko Meno', total: 95000, lines: [
    { written: 'telor 1 tray', item_id: 'telur', qty: 1, unit: 'pack', pack_id: 'telur-tray-30', price: 60000 },
    { written: 'tomat 1/2 kg', item_id: 'tomat', qty: 0.5, unit: 'kg', pack_id: '', price: 15000 },
    { written: 'rokok', item_id: 'rokok', qty: 1, unit: 'pack', pack_id: 'x', price: 20000 },
    { written: 'tomat', item_id: 'tomat', qty: 2, unit: 'pack', pack_id: 'nope', price: -5 },
  ] });
  r = env.call({ action: 'by_scan', token: ayu, data: B64, object: 'Restaurant' });
  assert.strictEqual(r.ai, true);
  assert.deepStrictEqual([r.shop, r.total], ['Toko Meno', 95000]);
  assert.deepStrictEqual(r.lines.map(l => [l.id, l.name, l.qty, l.unit, l.pack, l.price]), [
    ['telur', 'telur', 1, 'pack', 'telur-tray-30', 60000],
    ['tomat', 'tomat', 0.5, 'kg', '', 15000],
    ['', 'rokok', 1, 'pcs', '', 20000],          // not a POS item: kept as written, the desk decides
    ['tomat', 'tomat', 2, 'g', '', 0],            // a pack it does not have: the item's own unit; no negative price
  ]);
  const ask = env.asked[0];
  assert.strictEqual(ask.key, 'sk-test');
  assert.strictEqual(ask.body.messages[0].content[0].type, 'image');
  assert.match(ask.body.system, /telur \| telur \(eggs\) \| pcs \| restaurant \| packs: telur-tray-30 = Telur 1 tray/);
  assert.match(ask.body.messages[0].content[1].text, /Restaurant .*kind restaurant/);
  // Claude down: the photo is still kept, the desk types the lines
  claude(env, {}, 529);
  r = env.call({ action: 'by_scan', token: ayu, data: B64, object: 'Cleaning' });
  assert.deepStrictEqual([!!r.photo, r.ai, r.why], [true, false, 'failed']);
  // 40 readings a day at most
  env.props.BY_USED = '40';
  r = env.call({ action: 'by_scan', token: ayu, data: B64, object: 'Bar' });
  assert.deepStrictEqual([r.ai, r.why], [false, 'limit']);
});

test('an expense with its lines → Buy_Lines → pos_guests gives them to the POS; deleted = gone', () => {
  const env = env0();
  const pos = login(env, 'bar-pos'), ayu = login(env, 'ayu');
  env.call({ action: 'by_items', token: pos, items: ITEMS });
  assert.strictEqual(push(env, ayu, op('shift_open', { shiftId: 'S1', cashCounted: 100000 })).results[0].status, 'applied');
  const ts = newTs(), ts2 = newTs();
  const lines = [{ id: 'telur', qty: 1, unit: 'pack', pack: 'telur-tray-30', price: 60000 }, { id: 'tomat', qty: 0.5, unit: 'kg', price: 15000, rare: true },
    { id: '', name: 'jeruk bali', qty: 2, unit: 'pcs' }, { id: 'telur', qty: 0, unit: 'pcs' }];
  let r = push(env, ayu, op('expense', { ts, object: 'Restaurant', amount: 95000, payment: 'Cash', buyLines: lines, photo: 'file9', shop: 'Toko Meno' }),
    op('expense', { ts: ts2, object: 'Laundry', amount: 10000, payment: 'Cash' }));
  assert.deepStrictEqual(r.results.map(x => x.status), ['applied', 'applied']);
  const rows = env.book['Buy_Lines'].data.slice(1);
  assert.deepStrictEqual(rows.map(x => [x[0], x[4], x[6], x[7], x[8], x[9], x[10]]), [
    [ts, 'telur', 1, 'pack:telur-tray-30', 60000, '', 'file9'], [ts, 'tomat', 0.5, 'kg', 15000, 'yes', 'file9'], [ts, '', 2, 'pcs', '', '', 'file9']]);
  // the same op sent again: no second set of lines
  push(env, ayu, op('expense', { ts, object: 'Restaurant', amount: 95000, payment: 'Cash', buyLines: lines, photo: 'file9' }));
  assert.strictEqual(env.book['Buy_Lines'].data.length, 4);
  let buys = env.call({ action: 'pos_guests', token: pos }).buys;
  assert.strictEqual(buys.length, 1, 'the expense with no line is not there');
  assert.deepStrictEqual([buys[0].ts, buys[0].object, buys[0].shop, buys[0].gone, buys[0].by], [ts, 'Restaurant', 'Toko Meno', false, 'r1@x']);
  assert.deepStrictEqual(buys[0].lines.map(l => [l.id, l.name, l.qty, l.unit, l.pack, l.price, l.rare]), [
    ['telur', 'telur', 1, 'pack', 'telur-tray-30', 60000, false], ['tomat', 'tomat', 0.5, 'kg', '', 15000, true], ['', 'jeruk bali', 2, 'pcs', '', 0, false]]);
  // a photo with no line: kept, the POS gets an expense with no line
  const ts3 = newTs();
  push(env, ayu, op('expense', { ts: ts3, object: 'Cleaning', amount: 30000, payment: 'Cash', photo: 'file10' }));
  buys = env.call({ action: 'pos_guests', token: pos }).buys;
  assert.deepStrictEqual(buys.map(b => [b.ts, b.lines.length]), [[ts, 3], [ts3, 0]]);
  // the expense deleted at the reception: gone
  assert.strictEqual(push(env, ayu, op('line_delete', { ts })).results[0].status, 'applied');
  buys = env.call({ action: 'pos_guests', token: pos }).buys;
  assert.deepStrictEqual(buys.map(b => [b.ts, b.gone]), [[ts, true], [ts3, false]]);
});

test('owner 22/12: bills to check — the phone sends the photo, Claude reads it line by line (one category per line, the words table first), the computer closes it and the choices are learnt', () => {
  const env = env0();
  const pos = login(env, 'bar-pos'), ayu = login(env, 'ayu');
  env.call({ action: 'by_items', token: pos, items: ITEMS });
  env.ctx.PropertiesService.getScriptProperties().setProperty('AI_KEY', 'sk-test');
  claude(env, { readable: true, shop: 'Toko Meno', total: 175000, lines: [
    { written: 'telor 1 tray', name: 'Eggs', qty: 1, unit: 'pack', pack_id: 'telur-tray-30', price: 70000, category: 'Restaurant', item_id: 'telur', sure: true, legible: true },
    { written: 'gas 3kg', name: 'Gas refill', qty: 1, unit: 'pcs', pack_id: '', price: 25000, category: 'Water Refill', item_id: '', sure: true, legible: true },
    { written: 'sunlite', name: 'Dish soap', qty: 2, unit: 'pcs', pack_id: '', price: 30000, category: 'Cleaning', item_id: 'sunlight', sure: false, legible: true },
    { written: 'cidomo', name: 'Cidomo transport', qty: 1, unit: 'pcs', pack_id: '', price: 50000, category: 'Bar', item_id: '', sure: true, legible: true },
    { written: '??', name: '', qty: 1, unit: 'pcs', pack_id: '', price: 0, category: '', item_id: '', sure: false, legible: false },
  ] });
  const cats = ['Restaurant', 'Bar', 'Water Refill', 'Maintenance', 'Cleaning', 'other'];
  const sent = env.call({ action: 'by_bill_new', token: ayu, data: B64, cats });
  assert.ok(sent.id && sent.read, JSON.stringify(sent));
  assert.strictEqual(env.asked[0].body.model, 'claude-sonnet-5-5');
  assert.match(env.asked[0].body.system, /gas → Restaurant/, 'the words table (seeded from the 2026 expenses) is given to Claude');
  assert.match(env.asked[0].body.system, /<categories>\nRestaurant\nBar/);
  let list = env.call({ action: 'by_bills', token: ayu });
  assert.strictEqual(list.bills.length, 1);
  const lines = list.bills[0].read.lines;
  assert.deepStrictEqual(lines.map(l => [l.category, l.item, l.unit, l.pack, l.sure]), [
    ['Restaurant', 'telur', 'pack', 'telur-tray-30', true],
    ['Restaurant', '-', 'pcs', '', true],      // the words table wins: gas is always Restaurant, never stock
    ['Cleaning', 'sunlight', 'pcs', '', false],
    ['Bar', '-', 'pcs', '', true],             // cidomo: transport, never stock (words table)
    ['', '', 'pcs', '', false]]);
  assert.strictEqual(lines[4].legible, false);
  assert.strictEqual(env.call({ action: 'ord_open', token: ayu }).orders.billQueue.length, 1, 'an open bill holds the shift close');
  // opened on the computer: the photo comes with it
  const one = env.call({ action: 'by_bill', token: ayu, id: sent.id }).bill;
  assert.strictEqual(one.data, B64);
  // "nothing to record" needs a reason
  refused(env.call({ action: 'by_bill_done', token: ayu, id: sent.id, outcome: 'nothing', note: '' }), /why/);
  // done: what was chosen is learnt (a correction wins next time)
  const done = env.call({ action: 'by_bill_done', token: ayu, id: sent.id, outcome: 'saved', expenses: ['20261222120000001', '20261222120000002'],
    lines: [{ written: 'sunlite', category: 'Cleaning', item: 'sunlight' }, { written: 'Telor 1 tray', category: 'Restaurant', item: 'telur' }] });
  assert.strictEqual(done.ok, true);
  assert.strictEqual(env.call({ action: 'by_bills', token: ayu }).bills.length, 0);
  assert.strictEqual(env.call({ action: 'ord_open', token: ayu }).orders.billQueue.length, 0);
  const words = env.ctx.BUYS._words();
  assert.deepStrictEqual(words.filter(w => w.word === 'sunlite').map(w => [w.category, w.item, w.times]), [['Cleaning', 'sunlight', 1]]);
  assert.ok(words.some(w => w.word === 'telor 1 tray'));
  // the next bill: "sunlite" is now known → sure, even if Claude hesitates
  claude(env, { readable: true, shop: '', total: 0, lines: [
    { written: 'Sunlite', name: 'Dish soap', qty: 1, unit: 'pcs', pack_id: '', price: 15000, category: 'other', item_id: '', sure: false, legible: true }] });
  env.call({ action: 'by_bill_new', token: ayu, data: B64, cats });
  list = env.call({ action: 'by_bills', token: ayu });
  assert.deepStrictEqual(list.bills[0].read.lines.map(l => [l.category, l.item, l.sure, l.learnt]), [['Cleaning', 'sunlight', true, true]]);
  // no key: the photo still waits, to be typed by the desk
  env.ctx.PropertiesService.getScriptProperties().deleteProperty('AI_KEY');
  const nokey = env.call({ action: 'by_bill_new', token: ayu, data: B64, cats });
  assert.deepStrictEqual([nokey.read, nokey.why], [false, 'no_key']);
  assert.strictEqual(env.call({ action: 'by_bills', token: ayu }).bills.length, 2);
});

test('owner 22/12: a bill sent from the staff app (its key, the person) waits like one taken at the desk', () => {
  const env = env0();
  env.ctx.PropertiesService.getScriptProperties().setProperty('HK_FEED_KEY', 'FEEDKEY');
  refused(env.call({ action: 'by_bill_hook', key: 'nope', user: 'ayu', data: B64 }), /Wrong key/);
  const users = env.book['UI_Users'];
  users.getRange(2, 8).setValue(true);   // ayu: an active reception account
  const r = env.call({ action: 'by_bill_hook', key: 'FEEDKEY', user: 'ayu', name: 'Ayu', data: B64 });
  assert.strictEqual(r.read, false);
  assert.strictEqual(r.why, 'no_key');
  const other = env.call({ action: 'by_bill_hook', key: 'FEEDKEY', user: 'angga', name: 'Angga', data: B64 });
  assert.ok(other.id);
  const bills = env.call({ action: 'by_bills', token: login(env, 'ayu') }).bills;
  assert.deepStrictEqual(bills.map(b => b.by), ['r1@x', 'Angga (staff app)']);
});

test('owner 22/12: a bad photo is thrown away ("retake"): out of the list, nothing learnt, the shopping waits for a new photo', () => {
  const env = env0();
  env.ctx.PropertiesService.getScriptProperties().setProperty('HK_FEED_KEY', 'FEEDKEY');
  env.book['UI_Users'].getRange(2, 8).setValue(true);
  const sent = env.call({ action: 'by_bill_hook', key: 'FEEDKEY', user: 'ayu', name: 'Ayu', data: B64 });
  const tok = login(env, 'ayu');
  const before = env.ctx.BUYS.billTimes().length;
  assert.strictEqual(env.call({ action: 'by_bill_done', token: tok, id: sent.id, outcome: 'retake' }).ok, true);
  assert.deepStrictEqual(env.call({ action: 'by_bills', token: tok }).bills, []);
  assert.strictEqual(env.ctx.BUYS.billTimes().length, before - 1);
  assert.strictEqual(env.book['Bill_Queue'].getRange(2, 5).getValue(), 'retake');
});

test('owner 23/12: the Telegram robot writes an expense for the owner / a manager (spend_options, spend_hook); staff refused', () => {
  const env = env0();
  env.ctx.PropertiesService.getScriptProperties().setProperty('HK_FEED_KEY', 'FEEDKEY');
  const uu = env.book['UI_Users'];
  uu.appendRow(['seb', 'Seb', 'admin', 'seb@x', 'pw', '', '', '']);
  uu.getRange(uu.getLastRow(), 8).setValue(true);
  uu.getRange(2, 8).setValue(true);
  refused(env.call({ action: 'spend_options', key: 'nope' }), /Wrong key/);
  const o = env.call({ action: 'spend_options', key: 'FEEDKEY' });
  assert.strictEqual(o.ok, true);
  assert.strictEqual(o.items.Restaurant, 'Other', 'what can be bought, with its column');
  assert.ok(o.payments.includes('Cash') && o.payments.includes('Main safe') && !o.payments.includes('Unpaid'));
  refused(env.call({ action: 'spend_hook', key: 'FEEDKEY', user: 'ayu', object: 'Restaurant', amount: 150000, payment: 'Cash' }), /owner or a manager/);
  const r = env.call({ action: 'spend_hook', key: 'FEEDKEY', user: 'seb', object: 'Restaurant', amount: 150000, payment: 'Main safe', comment: 'gas (Telegram)' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const rows = env.book['Entries'].data.filter(x => x[1] === 'Expense');
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0][11], 150000); assert.strictEqual(rows[0][13], 'Main safe'); assert.strictEqual(rows[0][16], 'gas (Telegram)');
  assert.ok(env.book['UI_Log'].data.some(x => x[1] === 'tg-' + r.ts && x[4] === 'expense'), 'logged at the owner name');
  refused(env.call({ action: 'spend_hook', key: 'FEEDKEY', user: 'seb', object: 'Nope', amount: 1, payment: 'Cash' }), /Data activities/);  uu.appendRow(['mgr', 'Mgr', 'manager', 'm@x', 'pw', '', '', '']); uu.getRange(uu.getLastRow(), 8).setValue(true);
  refused(env.call({ action: 'spend_hook', key: 'FEEDKEY', user: 'mgr', object: 'Restaurant', amount: 1000, payment: 'Main safe' }), /only the owner/);
  // owner 24/12: what the owner takes for himself = Expense / Staff / Boss (column K), through the robot only
  assert.strictEqual(o.items.Boss, 'Staff', 'the people of column K are offered, under Staff');
  const b = env.call({ action: 'spend_hook', key: 'FEEDKEY', user: 'seb', object: 'Boss', amount: 1000000, payment: 'Main safe', comment: 'personal' });
  assert.strictEqual(b.ok, true, JSON.stringify(b));
  const boss = env.book['Entries'].data.filter(x => x[1] === 'Expense' && x[3] === 'Boss');
  assert.strictEqual(boss.length, 1); assert.strictEqual(boss[0][2], 'Staff'); assert.strictEqual(boss[0][11], 1000000);
});

