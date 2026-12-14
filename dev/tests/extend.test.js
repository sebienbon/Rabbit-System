// Extend a stay (34.Extend.gs, owner 01/12): from the guest's phone (check-in key) or the desk; same bed, another
// bed of the same dorm, or another room with its price; a new Beds24 booking at the direct price; test mode first.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { makeEnv } = require('./gas-shim');

const ymd = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
const DAY = 86400000;
const TODAY = ymd(Date.now()), TOMORROW = ymd(Date.now() + DAY), AGO2 = ymd(Date.now() - 2 * DAY);
const plus = (s, n) => ymd(Date.parse(s + 'T12:00:00+08:00') + n * DAY);
const KEY = 'a'.repeat(64);
const hash = k => crypto.createHash('sha256').update('ci:' + k, 'utf8').digest('hex');

function env0({ booking = {}, others = [], rooms = null, live = false } = {}) {
  const env = makeEnv({ sheets: { 'Entries': [['Date']], 'Entries Manual': [['Date']], 'New guest': [['']] } });
  env.ctx.UI_setup();
  env.book['UI_Users'].appendRow(['ayu', 'Ayu', 'staff', 'r1@x', 'pw', '', '', '']);
  env.book['UI_Users'].appendRow(['gear1', 'Gear', 'gear', 'g@x', 'pw', '', '', '']);
  env.ctx.CI_setup();
  if (live) env.props.EX_LIVE = 'yes';
  const db = { '100': Object.assign({ bookId: '100', propId: '160163', roomId: '460592', unitId: '2', firstNight: AGO2, lastNight: TODAY,
    numAdult: 1, numChild: 0, guestFirstName: 'Ana', guestName: 'Lopez', guestEmail: 'ana@x.com', status: '1' }, booking) };
  env.db = db; env.created = []; env.charges = []; env.offers = [];
  env.rooms = rooms || { '460592': { avail: 1, price: 144000 } };
  env.ctx.B24 = {
    booking: id => (db[id] ? JSON.parse(JSON.stringify(db[id])) : null),
    units: () => [
      { roomId: '460592', room: 'Bola Bola', unitId: '1', unit: '1' }, { roomId: '460592', room: 'Bola Bola', unitId: '2', unit: '2' },
      { roomId: '353330', room: 'Double inside building', unitId: '1', unit: 'Passion' }, { roomId: '353330', room: 'Double inside building', unitId: '2', unit: 'Bamboo 1' },
      { roomId: '353328', room: 'Gd Ma Female Dorm', unitId: '1', unit: 'Gd mother 1' }, { roomId: '460595', room: 'Tree House', unitId: '1', unit: '1' }],
    roomNights: (roomId, f, l) => others.filter(x => x.roomId === roomId && x.firstNight <= l && x.lastNight >= f),
    offer: (propId, f, l, a, c) => { env.offers.push({ propId, f, l, a, c }); return { rooms: JSON.parse(JSON.stringify(env.rooms)), raw: {} }; },
    create: fields => { env.created.push(fields); const id = String(900 + env.created.length);
      db[id] = Object.assign({ bookId: id, propId: '160163', status: '1', unitId: fields.unitId || '1' }, fields); return id; },
    charges: () => 0,
    addCharge: (id, d, a) => env.charges.push({ id, d, a }),
  };
  // a phone checked in for booking 100, leaving tomorrow
  env.book['CI_Guests'].appendRow([new Date(), 'CI1', '100', 'Ana Lopez', 'Ana Lopez', 'Bola Bola', AGO2, TOMORROW, hash(KEY), 'X1', 'ph', '', 'checked in', 'Ayu', new Date(), 'en', 'P1', '']);
  return env;
}
const login = (env, u) => env.call({ action: 'login', username: u, password: 'pw', deviceId: 'dev-' + u }).token;

test('an unknown phone is sent to the reception; a known one sees its stay', () => {
  const env = env0();
  assert.strictEqual(env.call({ action: 'ex_hello', key: 'b'.repeat(64) }).error, 'unknown_device');
  assert.strictEqual(env.call({ action: 'ex_hello', key: 'not-a-key' }).error, 'bad_key');
  const r = env.call({ action: 'ex_hello', key: KEY });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual([r.guest, r.room, r.departure, r.maxNights], ['Ana Lopez', 'Bola Bola', TOMORROW, 7]);
});

test('same bed free: one choice at the booking-page price, from the night the stay ends', () => {
  const env = env0();
  const r = env.call({ action: 'ex_options', key: KEY, nights: 3 });
  assert.ok(r.ok, JSON.stringify(r));
  const o = r.options;
  assert.deepStrictEqual([o.firstNight, o.departure, o.why, o.unit], [TOMORROW, plus(TOMORROW, 3), '', '2']);
  assert.deepStrictEqual(o.choices.map(c => [c.id, c.kind, c.total, c.perNight]), [['same', 'same', 144000, 48000]]);
  assert.deepStrictEqual(env.offers[0], { propId: '160163', f: TOMORROW, l: plus(TOMORROW, 2), a: 1, c: 0 });
  assert.ok(!('_b' in o), 'the raw booking does not leave the server');
  assert.strictEqual(env.call({ action: 'ex_options', key: KEY, nights: 8 }).error, 'bad_nights');
  assert.strictEqual(env.call({ action: 'ex_options', key: KEY, nights: 0 }).error, 'bad_nights');
});

test('test mode: nothing is created in Beds24, the log says what would be', () => {
  const env = env0();
  const r = env.call({ action: 'ex_book', key: KEY, nights: 2, choice: 'same', rid: 'r1' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(r.booked.live, false);
  assert.strictEqual(env.created.length, 0);
  const w = r.booked.wouldCreate;
  assert.deepStrictEqual([w.roomId, w.unitId, w.firstNight, w.lastNight, w.price, w.checkAvailability, w.status, w.guestEmail],
    ['460592', '2', TOMORROW, plus(TOMORROW, 1), '144000', true, '1', 'ana@x.com']);
  assert.strictEqual(env.book['EX_Log'].data.length, 2);
  assert.strictEqual(env.book['EX_Log'].data[1][12], 'test');
});

test('live: the booking is created, a room charge added when Beds24 wrote none, the phone stays valid, the next extension follows', () => {
  const env = env0({ live: true });
  const r = env.call({ action: 'ex_book', key: KEY, nights: 2, choice: 'same', rid: 'r1' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual([r.booked.bookId, r.booked.departure, r.booked.total], ['901', plus(TOMORROW, 2), 144000]);
  assert.strictEqual(env.created.length, 1);
  assert.match(env.created[0].notes, /Extension of booking 100 \(guest QR, Ana Lopez\)/);
  assert.strictEqual(env.charges.length, 1);
  assert.match(env.charges[0].d, /^Bola Bola /, 'the charge starts with the room name, as the sync reads it');
  const ci = env.book['CI_Guests'].data[1];
  assert.strictEqual(String(ci[7]), plus(TOMORROW, 2), 'the check-in row follows the new departure');
  // same tap twice: one booking only
  env.call({ action: 'ex_book', key: KEY, nights: 2, choice: 'same', rid: 'r1' });
  assert.strictEqual(env.created.length, 1);
  // extend again: from the end of the extension (booking 901), not from booking 100
  const o = env.call({ action: 'ex_options', key: KEY, nights: 1 }).options;
  assert.deepStrictEqual([o.bookId, o.firstNight], ['901', plus(TOMORROW, 2)]);
});

test('dorm bed taken by someone else: another bed of the same room, Beds24 chooses it', () => {
  const env = env0({ others: [{ roomId: '460592', bookId: '555', unitId: '2', firstNight: TOMORROW, lastNight: TOMORROW, email: 'z@z', name: 'Zed' }] });
  const o = env.call({ action: 'ex_options', key: KEY, nights: 1 }).options;
  assert.deepStrictEqual(o.choices.map(c => [c.id, c.kind, c.unitId]), [['samebed', 'same_room_other_bed', '']]);
  const r = env.call({ action: 'ex_book', key: KEY, nights: 1, choice: 'samebed' });
  assert.ok(!('unitId' in r.booked.wouldCreate), 'no unit: Beds24 assigns a free bed');
});

test('private room taken: the other rooms with their price, cheapest first; a female dorm only for a guest already in one', () => {
  const env = env0({ booking: { roomId: '353330', unitId: '1' },
    others: [{ roomId: '353330', bookId: '556', unitId: '1', firstNight: TOMORROW, lastNight: TOMORROW, email: '', name: 'Other' }],
    rooms: { '353330': { avail: 1, price: 297000 }, '460595': { avail: 2, price: 117000 }, '353328': { avail: 1, price: 153000 }, '460592': { avail: 0, price: 144000 } } });
  const o = env.call({ action: 'ex_options', key: KEY, nights: 1 }).options;
  assert.deepStrictEqual(o.choices.map(c => [c.kind, c.room, c.total]),
    [['other_room', 'Tree House', 117000], ['other_room', 'Double inside building', 297000]]);
});

test('nothing free → full; two people on a dorm booking or nights already booked again → the desk', () => {
  let env = env0({ rooms: { '460592': { avail: 0, price: 144000 } } });
  let o = env.call({ action: 'ex_options', key: KEY, nights: 1 }).options;
  assert.deepStrictEqual([o.choices.length, o.why], [0, 'full']);
  assert.strictEqual(env.call({ action: 'ex_book', key: KEY, nights: 1, choice: 'same' }).error, 'gone');
  env = env0({ booking: { numAdult: 2 } });
  assert.strictEqual(env.call({ action: 'ex_options', key: KEY, nights: 1 }).options.why, 'group');
  env = env0({ booking: { numAdult: 2, roomId: 353329 } });   // Flying Boat is a dorm too (owner 12/12)
  assert.strictEqual(env.call({ action: 'ex_options', key: KEY, nights: 1 }).options.why, 'group');
  env = env0({ others: [{ roomId: '460592', bookId: '777', unitId: '2', firstNight: TOMORROW, lastNight: plus(TOMORROW, 3), email: 'ana@x.com', name: 'Ana Lopez' }] });
  assert.strictEqual(env.call({ action: 'ex_options', key: KEY, nights: 1 }).options.why, 'already');
});

test('a phone creates at most 3 extensions a day', () => {
  const env = env0();
  for (let i = 0; i < 3; i++) assert.ok(env.call({ action: 'ex_book', key: KEY, nights: 1, choice: 'same', rid: 'x' + i }).ok);
  assert.strictEqual(env.call({ action: 'ex_book', key: KEY, nights: 1, choice: 'same', rid: 'x9' }).error, 'too_many');
});

test('desk: any booking by its id, the gear account refused, the last 24 h listed', () => {
  const env = env0({ live: true }), token = login(env, 'ayu');
  const o = env.call({ action: 'ex_options', token, bookId: '100', nights: 2 });
  assert.ok(o.ok, JSON.stringify(o));
  assert.strictEqual(o.options.choices[0].id, 'same');
  const r = env.call({ action: 'ex_book', token, bookId: '100', nights: 2, choice: 'same', rid: 'd1' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.match(env.created[0].notes, /\(reception, Ayu\)/);
  assert.strictEqual(env.call({ action: 'ex_options', token: login(env, 'gear1'), bookId: '100', nights: 1 }).error, 'forbidden');
  const rec = env.call({ action: 'ex_recent', token });
  assert.deepStrictEqual(rec.extensions.map(x => [x.extended, x.bookId, x.nights, x.mode]), [['100', '901', 2, 'live']]);
});

// ---------- room change of one person (owner 13/12) ----------
function envMove(opts = {}) {
  const env = env0(Object.assign({ booking: { roomId: '353330', unitId: '2', numAdult: 2, lastNight: plus(TODAY, 2), guestFirstName: 'Ana', guestName: 'Lopez' },
    rooms: { '460595': { avail: 2, price: 234000 }, '353328': { avail: 1, price: 300000 }, '460592': { avail: 0, price: 1 } } }, opts));
  // the companion, checked in on the same booking with his own phone
  env.book['CI_Guests'].appendRow([new Date(), 'CI1', '100', 'Ana Lopez', 'Marco De Luca', 'Double inside building', AGO2, plus(TODAY, 3), hash('c'.repeat(64)), 'X2', 'ph2', '', 'checked in', 'Ayu', new Date(), 'en', 'P2', '+39333']);
  return env;
}

test('room change: the people of the booking, then the free rooms for one adult from tonight to the departure', () => {
  const env = envMove(), token = login(env, 'ayu');
  let r = env.call({ action: 'ex_move_options', token, bookId: '100' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual(r.options.people.map(p => [p.pid, p.name]), [['P1', 'Ana Lopez'], ['P2', 'Marco De Luca']]);
  assert.deepStrictEqual([r.options.why, r.options.choices.length], ['', 0]);
  r = env.call({ action: 'ex_move_options', token, bookId: '100', pid: 'P2' });
  const o = r.options;
  assert.deepStrictEqual([o.name, o.firstNight, o.departure, o.nights], ['Marco De Luca', TODAY, plus(TODAY, 3), 3]);
  assert.deepStrictEqual(env.offers.pop(), { propId: '160163', f: TODAY, l: plus(TODAY, 2), a: 1, c: 0 });
  assert.deepStrictEqual(o.choices.map(c => [c.room, c.total, c.perNight, c.female]), [['Tree House', 234000, 78000, false], ['Gd Ma Female Dorm', 300000, 100000, true]]);
  assert.ok(!('_p' in o) && !('_b' in o));
});

test('room change, test mode: nothing created, the check-in row untouched', () => {
  const env = envMove(), token = login(env, 'ayu');
  const r = env.call({ action: 'ex_move', token, bookId: '100', pid: 'P2', choice: 'room460595', rid: 'm1' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(env.created.length, 0);
  const w = r.moved.wouldCreate;
  assert.deepStrictEqual([w.roomId, w.firstNight, w.lastNight, w.numAdult, w.guestFirstName, w.guestName, w.guestEmail, w.guestMobile, w.price],
    ['460595', TODAY, plus(TODAY, 2), '1', 'Marco De', 'Luca', undefined, '+39333', '234000']);
  assert.strictEqual(String(env.book['CI_Guests'].data[2][2]), '100');
});

test('room change, live: a new booking for that person, the check-in row moves to it, the couple booking keeps its chain', () => {
  const env = envMove({ live: true }), token = login(env, 'ayu');
  const r = env.call({ action: 'ex_move', token, bookId: '100', pid: 'P2', choice: 'room460595', rid: 'm1' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual([r.moved.bookId, r.moved.guest, r.moved.room, r.moved.moved], ['901', 'Marco De Luca', 'Tree House', 1]);
  assert.match(env.created[0].notes, /Room change: Marco De Luca leaves booking 100 .*no new check-in \(reception, Ayu\)/);
  assert.match(env.charges[0].d, /^Tree House /);
  const row = env.book['CI_Guests'].data[2];
  assert.deepStrictEqual([String(row[2]), row[3], row[5], String(row[7])], ['901', 'Marco De Luca', 'Tree House', plus(TODAY, 3)]);
  assert.strictEqual(String(env.book['CI_Guests'].data[1][2]), '100', 'Ana stays on the first booking');
  // same tap twice: one booking
  env.call({ action: 'ex_move', token, bookId: '100', pid: 'P2', choice: 'room460595', rid: 'm1' });
  assert.strictEqual(env.created.length, 1);
  // extending Ana's booking still starts from booking 100, not from Marco's
  assert.strictEqual(env.call({ action: 'ex_options', token, bookId: '100', nights: 1 }).options.bookId, '100');
  // only Ana is left on booking 100: no second move from it
  assert.strictEqual(env.call({ action: 'ex_move_options', token, bookId: '100' }).options.why, 'alone');
  assert.strictEqual(env.call({ action: 'ex_move', token, bookId: '100', pid: 'P1', choice: 'room460595' }).error, 'alone');
  // Marco's phone now extends his own booking
  assert.strictEqual(env.call({ action: 'ex_hello', key: 'c'.repeat(64) }).room, 'Tree House');
  const rec = env.call({ action: 'ex_recent', token });
  assert.deepStrictEqual(rec.extensions.map(x => [x.source, x.extended, x.bookId]), [['room change', '100', '901']]);
});

test('room change: one person only, a stay that ends today, the gear account', () => {
  let env = env0({ booking: { lastNight: plus(TODAY, 1) } });
  const token = login(env, 'ayu');
  assert.strictEqual(env.call({ action: 'ex_move_options', token, bookId: '100' }).options.why, 'alone');
  env = envMove({ booking: { roomId: '353330', numAdult: 2, lastNight: AGO2 } });
  assert.strictEqual(env.call({ action: 'ex_move_options', token: login(env, 'ayu'), bookId: '100', pid: 'P2' }).options.why, 'over');
  assert.strictEqual(env.call({ action: 'ex_move_options', token: login(env, 'gear1'), bookId: '100' }).error, 'forbidden');
  assert.strictEqual(env.call({ action: 'ex_move', token: login(env, 'ayu'), bookId: '100', choice: 'x' }).error, 'bad_payload');
});

test('room change on the day the stay ends: one person is enough, she stays on alone until the day chosen', () => {
  const YESTERDAY = plus(TODAY, -1);
  const env = env0({ live: true, booking: { roomId: '353330', numAdult: 2, lastNight: YESTERDAY },
    rooms: { '353950': { avail: 1, price: 97200 }, '460595': { avail: 2, price: 78000 } } });
  env.book['CI_Guests'].data[1][7] = TODAY;
  const token = login(env, 'ayu');
  let o = env.call({ action: 'ex_move_options', token, bookId: '100' }).options;
  assert.deepStrictEqual([o.why, o.endsToday, o.departure, o.people.length], ['', true, TOMORROW, 1]);
  o = env.call({ action: 'ex_move_options', token, bookId: '100', pid: 'P1', until: plus(TODAY, 2) }).options;
  assert.deepStrictEqual([o.firstNight, o.departure, o.nights], [TODAY, plus(TODAY, 2), 2]);
  assert.deepStrictEqual(env.offers.pop(), { propId: '160163', f: TODAY, l: TOMORROW, a: 1, c: 0 });
  assert.strictEqual(env.call({ action: 'ex_move_options', token, bookId: '100', pid: 'P1', until: TODAY }).error, 'bad_until');
  assert.strictEqual(env.call({ action: 'ex_move_options', token, bookId: '100', pid: 'P1', until: plus(TODAY, 31) }).error, 'bad_until');
  const r = env.call({ action: 'ex_move', token, bookId: '100', pid: 'P1', until: plus(TODAY, 2), choice: 'room353950', rid: 'z1' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual([env.created[0].firstNight, env.created[0].lastNight, env.created[0].guestFirstName, env.created[0].guestName], [TODAY, TOMORROW, 'Ana', 'Lopez']);
  assert.match(env.created[0].notes, /Ana Lopez stays on after booking 100/);
  const row = env.book['CI_Guests'].data[1];
  assert.deepStrictEqual([String(row[2]), String(row[7])], ['901', plus(TODAY, 2)], 'her phone works until her new departure');
});

// ---------- extend and change room, in any order (owner 13/12) ----------
const couple = (opts = {}) => {
  const env = env0(Object.assign({ live: true, booking: { roomId: '353330', unitId: '2', numAdult: 2, lastNight: TODAY },
    rooms: { '353330': { avail: 1, price: 300000 }, '460595': { avail: 2, price: 100000 } } }, opts));
  env.book['CI_Guests'].appendRow([new Date(), 'CI1', '100', 'Ana Lopez', 'Marco De Luca', 'Double inside building', AGO2, TOMORROW, hash('c'.repeat(64)), 'X2', 'ph2', '', 'checked in', 'Ayu', new Date(), 'en', 'P2', '']);
  return env;
};
test('the couple extends, then one changes room: from the first booking or from the extension, the same', () => {
  for (const from of ['100', '901']) {
    const env = couple(), token = login(env, 'ayu');
    assert.ok(env.call({ action: 'ex_book', token, bookId: '100', nights: 2, choice: 'same', rid: 'e' }).ok);
    const o = env.call({ action: 'ex_move_options', token, bookId: from }).options;
    assert.deepStrictEqual([o.why, o.people.length, o.departure], ['', 2, plus(TOMORROW, 2)], 'from ' + from);
    const m = env.call({ action: 'ex_move', token, bookId: from, pid: 'P2', until: o.departure, choice: 'room460595', rid: 'm' });
    assert.ok(m.ok, from + ' ' + JSON.stringify(m));
    assert.deepStrictEqual([m.moved.bookId, m.moved.firstNight, m.moved.departure], ['902', TODAY, plus(TOMORROW, 2)]);
    assert.strictEqual(String(env.book['CI_Guests'].data[2][2]), '902');
  }
});
test('one changes room, then the other extends: the extension is for one adult and never takes back the one who moved', () => {
  const env = couple({ booking: { roomId: '353330', unitId: '2', numAdult: 2, lastNight: TOMORROW } }), token = login(env, 'ayu');
  assert.ok(env.call({ action: 'ex_move', token, bookId: '100', pid: 'P2', choice: 'room460595', rid: 'm1' }).ok); // Marco → 901
  const o = env.call({ action: 'ex_options', token, bookId: '100', nights: 1 }).options;
  assert.strictEqual(o.adults, 1);
  assert.strictEqual(env.offers.pop().a, 1, 'priced for Ana alone');
  const r = env.call({ action: 'ex_book', token, bookId: '100', nights: 1, choice: 'same', rid: 'e1' });
  assert.deepStrictEqual([r.booked.bookId, env.created[1].numAdult, env.created[1].guestName], ['902', '1', 'Lopez']);
  const ci = env.book['CI_Guests'].data;
  assert.deepStrictEqual([String(ci[1][2]), String(ci[1][7])], ['100', plus(TOMORROW, 2)], 'Ana follows her extension');
  assert.deepStrictEqual([String(ci[2][2]), String(ci[2][7])], ['901', plus(TOMORROW, 1)], 'Marco untouched');
  // Marco extends his own room from his phone: from the end of his booking, alone
  const x = env.call({ action: 'ex_options', key: 'c'.repeat(64), nights: 1 }).options;
  assert.deepStrictEqual([x.bookId, x.firstNight, x.adults], ['901', plus(TOMORROW, 1), 1]);
});
test('an extension made by hand in Beds24: the people are found by the booking name', () => {
  const env = couple({ booking: { roomId: '353330', unitId: '2', numAdult: 2, lastNight: AGO2 } }), token = login(env, 'ayu');
  env.db['555'] = { bookId: '555', propId: '160163', roomId: '353330', unitId: '2', firstNight: plus(AGO2, 1), lastNight: TOMORROW, numAdult: 2,
    guestFirstName: 'Ana', guestName: 'Lopez', status: '1' };
  env.book['CI_Guests'].data[1][7] = plus(AGO2, -5); env.book['CI_Guests'].data[2][7] = plus(AGO2, -5);
  let o = env.call({ action: 'ex_move_options', token, bookId: '555' }).options;
  assert.strictEqual(o.people.length, 0, 'an older stay under the same name: not taken');
  // the usual case: their check-in ends the day the extension made in Beds24 starts
  env.book['CI_Guests'].data[1][7] = plus(AGO2, 1); env.book['CI_Guests'].data[2][7] = plus(AGO2, 1);
  o = env.call({ action: 'ex_move_options', token, bookId: '555' }).options;
  assert.deepStrictEqual(o.people.map(p => p.name), ['Ana Lopez', 'Marco De Luca']);
  const m = env.call({ action: 'ex_move', token, bookId: '555', pid: 'P2', choice: 'room460595', rid: 'h1' });
  assert.ok(m.ok, JSON.stringify(m));
  assert.strictEqual(String(env.book['CI_Guests'].data[2][2]), '901');
});

// ---------- the whole booking changes room (owner 13/12): shorten the running booking, a new one from tonight ----------
function moving(env) {
  env.moved = []; env.shortened = [];
  env.ctx.B24.moveRoom = (id, roomId, unitId) => { env.moved.push({ id, roomId, unitId }); env.db[id].roomId = roomId; env.db[id].unitId = unitId; return { roomId, unitId }; };
  env.ctx.B24.shorten = (id, lastNight) => { env.shortened.push({ id, lastNight }); env.db[id].lastNight = lastNight; return JSON.parse(JSON.stringify(env.db[id])); };
  env.db['100'].invoice = [{ type: '8', qty: '1', price: '900000', description: 'Double inside building Friday' }]; // 3 nights × 300 000
  return env;
}
test('everyone, price kept: the running booking ends tonight, a new one at 0 takes the group in the new room', () => {
  const env = moving(couple({ booking: { roomId: '353330', unitId: '2', numAdult: 2, firstNight: plus(TODAY, -1), lastNight: TOMORROW, guestEmail: 'ana@x.com' },
    rooms: { '353330': { avail: 1, price: 600000 }, '353950': { avail: 1, price: 200000 }, '460595': { avail: 2, price: 150000 }, '353328': { avail: 1, price: 100000 } } }));
  const token = login(env, 'ayu');
  let o = env.call({ action: 'ex_move_options', token, bookId: '100' }).options;
  assert.strictEqual(o.canAll, true);
  o = env.call({ action: 'ex_move_options', token, bookId: '100', pid: 'all' }).options;
  assert.deepStrictEqual([o.why, o.nights, o.adults, o.oldLeft, o.departure], ['', 2, 2, 600000, plus(TOMORROW, 1)]);
  assert.deepStrictEqual(env.offers.pop(), { propId: '160163', f: TODAY, l: TOMORROW, a: 2, c: 0 });
  assert.deepStrictEqual(o.choices.map(c => [c.room, c.kind, c.total, c.diff]),
    [['Room 353950', 'other_room', 200000, -400000], ['Double inside building', 'same_type_other_room', 600000, 0]], 'no dorm for a couple, female dorm left out');
  const r = env.call({ action: 'ex_move', token, bookId: '100', pid: 'all', choice: 'room353330', rid: 'a1' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual(env.shortened, [{ id: '100', lastNight: plus(TODAY, -1) }], 'never moved over its past nights');
  assert.strictEqual(env.moved.length, 0);
  const n = env.created[0];
  assert.deepStrictEqual([r.moved.newBookId, n.roomId, n.unitId, n.firstNight, n.lastNight, n.numAdult, n.price, n.guestName, n.guestEmail],
    ['901', '353330', '1', TODAY, TOMORROW, '2', '0', 'Lopez', 'ana@x.com'], 'another Double (unit 1), price 0: it stays on booking 100');
  assert.match(n.notes, /Price kept: what is due stays on booking 100/);
  assert.strictEqual(env.charges.length, 0);
  assert.deepStrictEqual(env.book['CI_Guests'].data.slice(1).map(x => [String(x[2]), x[5]]), [['100', 'Double inside building'], ['100', 'Double inside building']], 'no new check-in');
  // afterwards: Extend and Change room start from the new booking
  assert.strictEqual(env.call({ action: 'ex_options', token, bookId: '100', nights: 1 }).options.bookId, '901');
  assert.deepStrictEqual(env.call({ action: 'ex_move_options', token, bookId: '901' }).options.people.length, 2);
});
test('everyone with the new price: the difference on the new booking (dearer) or a negative line on the first (cheaper); extensions moved as they are', () => {
  let env = moving(couple({ booking: { roomId: '353330', unitId: '2', numAdult: 2, firstNight: plus(TODAY, -1), lastNight: TOMORROW },
    rooms: { '353330': { avail: 1, price: 300000 }, '353950': { avail: 2, price: 1200000 } } }));
  let token = login(env, 'ayu');
  let r = env.call({ action: 'ex_move', token, bookId: '100', pid: 'all', choice: 'room353950', price: 'new', rid: 'p1' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual([env.created[0].price, r.moved.diff], ['600000', 600000], '1 200 000 for the 2 nights left, 600 000 before');
  // cheaper, with an extension made here
  env = moving(couple({ booking: { roomId: '353330', unitId: '2', numAdult: 2, firstNight: plus(TODAY, -1), lastNight: TOMORROW },
    rooms: { '353330': { avail: 1, price: 300000 }, '353950': { avail: 2, price: 450000 } } }));
  token = login(env, 'ayu');
  assert.ok(env.call({ action: 'ex_book', token, bookId: '100', nights: 1, choice: 'same', rid: 'e1' }).ok); // extension 901
  env.db['901'].invoice = [{ type: '8', qty: '1', price: '300000', description: 'Double inside building' }];
  const o = env.call({ action: 'ex_move_options', token, bookId: '901', pid: 'all' }).options;
  assert.deepStrictEqual([o.nights, o.oldLeft, o.departure], [3, 900000, plus(TOMORROW, 2)]);
  r = env.call({ action: 'ex_move', token, bookId: '100', pid: 'all', choice: 'room353950', price: 'new', rid: 'p2' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual(env.shortened, [{ id: '100', lastNight: plus(TODAY, -1) }]);
  assert.deepStrictEqual(env.moved.map(x => [x.id, x.roomId]), [['901', '353950']], 'the extension (future nights) is moved as it is');
  assert.deepStrictEqual([env.created[1].price, env.created[1].firstNight, env.created[1].lastNight], ['0', TODAY, TOMORROW]);
  const diffLine = env.charges.filter(c => /room change/.test(c.d));
  assert.deepStrictEqual(diffLine.map(c => [c.id, c.a]), [['100', -450000]], '450 000 for the 3 nights left, 900 000 before: −450 000 on the first booking');
});
test('everyone: a booking that arrived today is moved as it is; on the day the stay ends, Extend; test mode changes nothing', () => {
  let env = moving(couple({ booking: { roomId: '353330', unitId: '2', numAdult: 2, firstNight: TODAY, lastNight: TOMORROW }, rooms: { '353950': { avail: 1, price: 100000 } } }));
  let token = login(env, 'ayu');
  let r = env.call({ action: 'ex_move', token, bookId: '100', pid: 'all', choice: 'room353950', rid: 'd1' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual([env.shortened.length, env.created.length, env.moved.map(x => x.id)], [0, 0, ['100']]);
  env = moving(couple({ live: false, booking: { roomId: '353330', unitId: '2', numAdult: 2, lastNight: plus(TODAY, -1) } }));
  token = login(env, 'ayu');
  assert.strictEqual(env.call({ action: 'ex_move_options', token, bookId: '100', pid: 'all' }).options.why, 'use_extend');
  assert.strictEqual(env.call({ action: 'ex_move', token, bookId: '100', pid: 'all', choice: 'x' }).error, 'use_extend');
  env = moving(env0({ booking: { roomId: '353330', unitId: '2', numAdult: 1, firstNight: plus(TODAY, -1), lastNight: TOMORROW }, rooms: { '353950': { avail: 1, price: 100000 } } }));
  token = login(env, 'ayu');
  const o = env.call({ action: 'ex_move_options', token, bookId: '100' }).options;
  assert.deepStrictEqual([o.why, o.canAll], ['alone', true]);
  r = env.call({ action: 'ex_move', token, bookId: '100', pid: 'all', choice: 'room353950', rid: 't' });
  assert.deepStrictEqual([r.moved.live, env.moved.length, env.shortened.length, r.moved.wouldMove.shorten, r.moved.wouldMove.create.price], [false, 0, 0, '100', '0']);
});
test('Extend always shows the other free rooms, the same room first', () => {
  const env = env0({ booking: { roomId: '353330', unitId: '1' }, rooms: { '353330': { avail: 1, price: 297000 }, '460595': { avail: 2, price: 117000 } } });
  const o = env.call({ action: 'ex_options', key: KEY, nights: 1 }).options;
  assert.deepStrictEqual(o.choices.map(c => [c.kind, c.room]), [['same', 'Double inside building'], ['other_room', 'Tree House']]);
});

test('owner 13/12: extend one person alone after the stay (Nina after Natasha), her check-in stays with the booking until then', () => {
  const env = couple({ booking: { roomId: '353330', unitId: '2', numAdult: 2, lastNight: TODAY },
    rooms: { '353330': { avail: 1, price: 297000 }, '353950': { avail: 1, price: 200000 } } });
  const token = login(env, 'ayu');
  const o = env.call({ action: 'ex_move_options', token, bookId: '100', pid: 'P2', from: 'end' }).options;
  assert.deepStrictEqual([o.from, o.canLater, o.firstNight, o.departure, o.nights], ['end', true, TOMORROW, plus(TOMORROW, 1), 1]);
  assert.deepStrictEqual(env.offers.pop(), { propId: '160163', f: TOMORROW, l: TOMORROW, a: 1, c: 0 });
  assert.deepStrictEqual(o.choices.map(c => [c.room, c.kind]), [['Double inside building', 'same_type'], ['Room 353950', 'other_room']], 'same type of room first');
  const r = env.call({ action: 'ex_move', token, bookId: '100', pid: 'P2', from: 'end', until: plus(TOMORROW, 2), choice: 'room353330', rid: 'x1' });
  assert.ok(r.ok, JSON.stringify(r));
  const n = env.created[0];
  assert.deepStrictEqual([n.firstNight, n.lastNight, n.numAdult, n.guestFirstName, n.guestName, n.flagText], [TOMORROW, plus(TOMORROW, 1), '1', 'Marco De', 'Luca', 'Extension alone']);
  assert.strictEqual(r.moved.kind, 'extension_alone');
  const row = env.book['CI_Guests'].data[2];
  assert.deepStrictEqual([String(row[2]), row[5], String(row[7])], ['100', 'Double inside building', plus(TOMORROW, 2)], 'still on the booking tonight, her last day moved');
});

test('owner 14/12: Change room is for tonight by default; the first night can be any day up to the end of the stay', () => {
  const env = couple({ booking: { roomId: '353330', unitId: '2', numAdult: 2, lastNight: plus(TODAY, 2) }, rooms: { '353950': { avail: 1, price: 100000 } } });
  const token = login(env, 'ayu');
  let o = env.call({ action: 'ex_move_options', token, bookId: '100', pid: 'P2' }).options;
  assert.deepStrictEqual([o.firstNight, o.departure, o.nights], [TODAY, plus(TODAY, 3), 3]);
  o = env.call({ action: 'ex_move_options', token, bookId: '100', pid: 'P2', first: TOMORROW }).options;
  assert.deepStrictEqual([o.firstNight, o.departure, o.nights], [TOMORROW, plus(TODAY, 3), 2]);
  assert.strictEqual(env.call({ action: 'ex_move_options', token, bookId: '100', pid: 'P2', first: plus(TODAY, 4) }).error, 'bad_first');
  assert.strictEqual(env.call({ action: 'ex_move_options', token, bookId: '100', pid: 'P2', first: plus(TODAY, -1) }).error, 'bad_first');
  const r = env.call({ action: 'ex_move', token, bookId: '100', pid: 'P2', first: TOMORROW, until: plus(TODAY, 3), choice: 'room353950', rid: 'f1' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual([env.created[0].firstNight, env.created[0].lastNight], [TOMORROW, plus(TODAY, 2)]);
  assert.strictEqual(String(env.book['CI_Guests'].data[2][2]), '100', 'not tonight: she stays on the booking until then');
});
