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
