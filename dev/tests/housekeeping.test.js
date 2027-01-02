// Guests in and out for the housekeeping (33.Housekeeping.gs, owner 24/11): In / Out at the desk, the feed
// the Staff App reads with its key, check-out taken as done from 14:00, extensions, unit names.
const test = require('node:test');
const assert = require('node:assert');
const { makeEnv } = require('./gas-shim');

const ymd = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
const TODAY = ymd(Date.now()), YEST = ymd(Date.now() - 86400000), TOMORROW = ymd(Date.now() + 86400000), AGO3 = ymd(Date.now() - 3 * 86400000);
const HOUR = Number(new Date(Date.now() + 8 * 3600000).toISOString().slice(11, 13));

function env0(house, checkins) {
  const env = makeEnv({ sheets: { 'Entries': [['Date']], 'Entries Manual': [['Date']], 'New guest': [['']] } });
  env.ctx.UI_setup();
  env.book['UI_Users'].appendRow(['ayu', 'Ayu', 'staff', 'r1@x', 'pw', '', '', '']);
  env.book['UI_Users'].appendRow(['gear1', 'Gear', 'gear', 'g@x', 'pw', '', '', '']);
  env.calls = 0;
  env.ctx.B24 = { house: () => { env.calls++; return JSON.parse(JSON.stringify(house)); }, units: () => [
    { roomId: '353330', room: 'Double inside building', unitId: '1', unit: 'Passion' },
    { roomId: '353330', room: 'Double inside building', unitId: '2', unit: 'Bamboo 1' },
    { roomId: '460592', room: 'Bola Bola', unitId: '1', unit: '1' }] };
  env.ctx.CI_setup();
  env.ctx.HK_setup();
  // owner 02/01/2027: a guest leaving today checked in once (else it is "never checked in"); `noCheckin: true` = never
  if (checkins || house.some(b => b.noCheckin)) house.forEach(b => {
    if (b.kind === 'arrival' || b.noCheckin || b.house) return;
    const r = new Array(18).fill(''); r[2] = b.bookId; r[3] = b.name; r[4] = b.name; r[12] = 'checked in';
    env.book['CI_Guests'].appendRow(r);
  });
  return env;
}
const login = (env, u) => env.call({ action: 'login', username: u, password: 'pw', deviceId: 'dev-' + u }).token;
const HOUSE = [
  { bookId: '1', name: 'Anna Out', room: 'Double inside building', roomId: '353330', unitId: '1', kind: 'departure', arrival: AGO3, departure: TODAY, guests: 2 },
  { bookId: '2', name: 'Ben In', room: 'Bola Bola', roomId: '460592', unitId: '2', kind: 'arrival', arrival: TODAY, departure: TOMORROW, guests: 1 },
  { bookId: '3', name: 'Cleo Stay', room: 'Tree House', roomId: '460595', unitId: '3', kind: 'stay', arrival: YEST, departure: TOMORROW, guests: 1 },
];

test('HK_setup: tabs CI_Moves and Units (unit names from Beds24), a key for the Staff App', () => {
  const env = env0(HOUSE);
  assert.ok(env.book['CI_Moves'] && env.book['Units']);
  assert.strictEqual(env.book['Units'].data.length, 4);
  assert.match(env.props.HK_FEED_KEY, /^[a-f0-9]{64}$/);
  const key = env.props.HK_FEED_KEY;
  env.ctx.HK_setup();
  assert.strictEqual(env.props.HK_FEED_KEY, key, 'the key is not changed by a second setup');
  assert.strictEqual(env.book['Units'].data.length, 4, 'rows are not added twice');
});

test('the desk sees who arrives and who leaves today; gear account refused', () => {
  const env = env0(HOUSE);
  const r = env.call({ action: 'hk_day', token: login(env, 'ayu') });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual([r.today, r.arrivals.map(a => a.name), r.departures.map(a => a.name)], [TODAY, ['Ben In'], ['Anna Out']]);
  assert.strictEqual(r.departures[0].unit, 'Passion', 'a named room of a Beds24 type shows by its name');
  assert.strictEqual(r.arrivals[0].unit, '2', 'a dorm bed shows by its number');
  assert.strictEqual(env.call({ action: 'hk_day', token: login(env, 'gear1') }).error, 'forbidden');
  assert.strictEqual(env.call({ action: 'hk_day', token: 'nope' }).ok, false);
});

test('Out and In: one line each in CI_Moves, undo adds a line, twice the same tap writes once', () => {
  const env = env0(HOUSE), token = login(env, 'ayu');
  let r = env.call({ action: 'hk_mark', token, bookId: '1', type: 'out' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(r.departures[0].at && r.departures[0].by === 'Ayu');
  env.call({ action: 'hk_mark', token, bookId: '1', type: 'out' });
  assert.strictEqual(env.book['CI_Moves'].data.length, 2, 'header + one Out');
  r = env.call({ action: 'hk_mark', token, bookId: '2', type: 'in' });
  assert.ok(r.arrivals[0].at);
  r = env.call({ action: 'hk_mark', token, bookId: '1', type: 'out', undo: true });
  assert.strictEqual(r.departures[0].at, null);
  assert.deepStrictEqual(env.book['CI_Moves'].data.slice(1).map(x => x[1]), ['out', 'in', 'undo_out']);
  assert.strictEqual(env.call({ action: 'hk_mark', token, bookId: '2', type: 'out' }).error, 'not_found', 'an arrival cannot be marked Out');
  assert.strictEqual(env.call({ action: 'hk_mark', token, bookId: '9', type: 'in' }).error, 'not_found');
});

test('feed for the Staff App: needs the key, no personal data, statuses follow the taps', () => {
  const env = env0(HOUSE, true), token = login(env, 'ayu'), key = env.props.HK_FEED_KEY;
  assert.strictEqual(env.call({ action: 'hk_moves', key: 'wrong', date: TODAY }).error, 'forbidden');
  assert.strictEqual(env.call({ action: 'hk_moves', date: TODAY }).error, 'forbidden');
  let f = env.call({ action: 'hk_moves', key, date: TODAY });
  assert.ok(f.ok, JSON.stringify(f));
  assert.deepStrictEqual(f.arrivals.map(a => [a.guest, a.room, a.unit, a.status]), [['Ben In', 'Bola Bola', '2', 'expected']]);
  assert.deepStrictEqual(f.stays.map(a => [a.guest, a.room, a.since]), [['Cleo Stay', 'Tree House', YEST]]);
  assert.strictEqual(f.departures[0].unit, 'Passion');
  assert.strictEqual(f.departures[0].status, 'expected', 'not tapped, nobody arrives on that room: never gone by itself (owner 26/12)');
  env.call({ action: 'hk_mark', token, bookId: '1', type: 'out' });
  env.call({ action: 'hk_mark', token, bookId: '2', type: 'in' });
  f = env.call({ action: 'hk_moves', key, date: TODAY });
  assert.deepStrictEqual([f.departures[0].status, f.arrivals[0].status], ['checked_out', 'checked_in']);
  assert.ok(f.departures[0].checkedOutAt && f.arrivals[0].checkedInAt);
  assert.doesNotMatch(JSON.stringify(f), /passport|email|price|amount/i);
});

test('owner 26/12: an unmarked departure is taken as gone at 12:00 only when an arrival of today takes its bed / room', () => {
  const coming = { bookId: '7', name: 'Dan Next', room: 'Double inside building', roomId: '353330', unitId: '1', kind: 'arrival', arrival: TODAY, departure: TOMORROW, guests: 2 };
  const other = { bookId: '8', name: 'Eva Bed', room: 'Double inside building', roomId: '353330', unitId: '2', kind: 'arrival', arrival: TODAY, departure: TOMORROW, guests: 1 };
  const env = env0(HOUSE.concat([coming]), true), key = env.props.HK_FEED_KEY, token = login(env, 'ayu');
  let f = env.call({ action: 'hk_moves', key, date: TODAY });
  const anna = f.departures.find(d => d.guest === 'Anna Out');
  assert.strictEqual(anna.status, HOUR >= 12 ? 'checked_out_auto' : 'expected');
  assert.strictEqual(!!anna.packBags, HOUR >= 12, 'the housekeeping packs the guest\'s things');
  const d = env.call({ action: 'hk_day', token });
  assert.strictEqual(d.departures.find(x => x.name === 'Anna Out').needed, true);
  // another bed of the same room type is free for the newcomer: not needed, nothing by itself
  const env2 = env0(HOUSE.concat([other]), true);
  f = env2.call({ action: 'hk_moves', key: env2.props.HK_FEED_KEY, date: TODAY });
  assert.strictEqual(f.departures.find(x => x.guest === 'Anna Out').status, 'expected');
  assert.strictEqual(env2.call({ action: 'hk_day', token: login(env2, 'ayu') }).departures.find(x => x.name === 'Anna Out').needed, false);
  // a day already past: gone
  f = env.call({ action: 'hk_moves', key, date: YEST });
  assert.ok(f.departures.every(x => x.status !== 'expected' || false) || f.departures.length === 0);
});

test('Beds24 is read once and kept: the desk and the Staff App share one reading', () => {
  const env = env0(HOUSE), token = login(env, 'ayu'), key = env.props.HK_FEED_KEY;
  env.call({ action: 'hk_day', token });
  env.call({ action: 'hk_moves', key, date: TODAY });
  env.call({ action: 'hk_mark', token, bookId: '1', type: 'out' });
  env.call({ action: 'hk_moves', key, date: TODAY });
  assert.strictEqual(env.calls, 1);
  env.call({ action: 'hk_day', token, fresh: true });
  assert.strictEqual(env.calls, 2, 'Refresh reads again');
});

test('a booking that extends a stay in the same room is a stay, not an Out and an In', () => {
  const env = env0([
    { bookId: '10', name: 'Dana  Long', room: 'Bird Nest', roomId: '460596', unitId: '1', kind: 'departure', arrival: AGO3, departure: TODAY, guests: 1 },
    { bookId: '11', name: 'dana long', room: 'Bird Nest', roomId: '460596', unitId: '1', kind: 'arrival', arrival: TODAY, departure: TOMORROW, guests: 1 },
    { bookId: '12', name: 'Dana Long', room: 'Twin Room', roomId: '460594', unitId: '1', kind: 'arrival', arrival: TODAY, departure: TOMORROW, guests: 1 },
  ]);
  const f = env.call({ action: 'hk_moves', key: env.props.HK_FEED_KEY, date: TODAY });
  assert.deepStrictEqual([f.departures.length, f.stays.map(s => [s.bookId, s.since]), f.arrivals.map(a => a.bookId)], [0, [['10', AGO3]], ['12']]);
});

test('a booking with no room charge (monthly guest) gets its room name from Data activities', () => {
  const env = env0([{ bookId: '20', name: 'Monthly Guest', room: 'Room', roomId: '460597', unitId: '2', kind: 'stay', arrival: AGO3, departure: TOMORROW, guests: 1 }]);
  const row = new Array(21).fill(''); row[18] = 'White House'; row[20] = '460597';
  env.ctx.SpreadsheetApp.getActiveSpreadsheet().insertSheet('Data activities').appendRow(['h']).appendRow(row);
  const f = env.call({ action: 'hk_moves', key: env.props.HK_FEED_KEY, date: TODAY });
  assert.deepStrictEqual(f.stays.map(x => [x.room, x.unit]), [['White House', '2']]);
});

test('checked in on the phone counts as In', () => {
  const env = env0(HOUSE);
  const row = new Array(17).fill('');
  row[2] = '2'; row[4] = 'Ben In'; row[12] = 'checked in'; row[13] = 'Ayu'; row[14] = new Date();
  env.book['CI_Guests'].appendRow(row);
  const f = env.call({ action: 'hk_moves', key: env.props.HK_FEED_KEY, date: TODAY });
  assert.strictEqual(f.arrivals[0].status, 'checked_in');
});

test('a Staff App room typed in Units wins; each In / Out is pushed when HK_PUSH_URL is set', () => {
  const env = env0(HOUSE), token = login(env, 'ayu');
  env.book['Units'].appendRow(['460592', '2', 'Bola Bola', '2', 'Bola-Bola', '']);
  env.cache.clear();
  env.props.HK_PUSH_URL = 'https://staff.example/api/hooks/moves'; env.props.HK_PUSH_KEY = 'k1';
  const r = env.call({ action: 'hk_mark', token, bookId: '2', type: 'in' });
  assert.strictEqual(r.arrivals[0].unit, 'Bola-Bola');
  assert.strictEqual(env.fetches.length, 1);
  const sent = JSON.parse(env.fetches[0].opt.payload);
  assert.deepStrictEqual([env.fetches[0].url, sent.key, sent.arrivals[0].status], ['https://staff.example/api/hooks/moves', 'k1', 'checked_in']);
});

// ---------- cleaning of a stay: the guest is asked first (owner 24/11) ----------
const STAYS = [
  { bookId: '30', name: 'Cleo Stay', room: 'Tree House', roomId: '460595', unitId: '3', kind: 'stay', arrival: AGO3, departure: TOMORROW, guests: 1, phone: '0812 3456 789' },
  { bookId: '31', name: 'Dan Couple', room: 'Double inside building', roomId: '353330', unitId: '1', kind: 'stay', arrival: AGO3, departure: TOMORROW, guests: 2, phone: '' },
];
function checkedIn(env, bookId, bookName, name, wa) {
  const row = new Array(18).fill('');
  row[2] = bookId; row[3] = bookName; row[4] = name; row[12] = 'checked in'; row[13] = 'Ayu'; row[14] = new Date(Date.now() - 3 * 86400000); row[17] = wa;
  env.book['CI_Guests'].appendRow(row);
}

test('stays at the desk: due ones first (said by the Staff App), WhatsApp numbers from the check-in then Beds24', () => {
  const env = env0(STAYS), token = login(env, 'ayu'), key = env.props.HK_FEED_KEY;
  checkedIn(env, '31', 'Dan Couple', 'Eva Partner', '+33611111111');
  checkedIn(env, '31', 'Dan Couple', 'Dan Couple', '+33622222222');
  let d = env.call({ action: 'hk_day', token });
  assert.deepStrictEqual([d.dueKnown, d.stays.map(s => s.due)], [false, [null, null]], 'Staff App not linked: nobody marked');
  env.call({ action: 'hk_moves', key, date: TODAY, due: ['31'] });
  d = env.call({ action: 'hk_day', token });
  assert.deepStrictEqual(d.stays.map(s => [s.name, s.due]), [['Dan Couple', true], ['Cleo Stay', false]]);
  assert.deepStrictEqual(d.stays[0].phones.map(p => p.number), ['33622222222', '33611111111'], 'the booking\'s own name first');
  assert.deepStrictEqual(d.stays[1].phones, [{ label: 'Cleo Stay (Beds24)', number: '628123456789', lang: 'en' }], 'a local number gets the country code');
  const f = env.call({ action: 'hk_moves', key, date: TODAY });
  assert.doesNotMatch(JSON.stringify(f), /3361|6281|phone/, 'no phone number ever goes to the Staff App');
});

test('asking by WhatsApp: the link is proved, the guest answers on his page, the Staff App gets yes / no', () => {
  const env = env0(STAYS), token = login(env, 'ayu'), key = env.props.HK_FEED_KEY;
  const a = env.call({ action: 'hk_ask', token, bookId: '31' });
  assert.ok(a.ok && /^[a-f0-9]{24}$/.test(a.t) && a.day === TODAY, JSON.stringify(a));
  assert.strictEqual(env.book['CI_Moves'].data.length, 1, 'making the link writes nothing');
  let f = env.call({ action: 'hk_moves', key, date: TODAY });
  assert.strictEqual(f.stays.find(s => s.bookId === '31').cleaning, null);
  let d = env.call({ action: 'hk_asked', token, bookId: '31' });
  const dan = x => x.stays.find(s => s.bookId === '31');
  assert.ok(dan(d).askedAt && dan(d).answer === null);
  f = env.call({ action: 'hk_moves', key, date: TODAY });
  assert.strictEqual(f.stays.find(s => s.bookId === '31').cleaning, 'asked');
  // the guest opens the link: sees his room, then taps
  let g = env.call({ action: 'hk_answer', b: '31', d: a.day, t: a.t });
  assert.deepStrictEqual([g.ok, g.first, g.room, g.answer], [true, 'Dan', 'Passion', null]);
  g = env.call({ action: 'hk_answer', b: '31', d: a.day, t: a.t, answer: 'no' });
  assert.strictEqual(g.answer, 'no');
  g = env.call({ action: 'hk_answer', b: '31', d: a.day, t: a.t, answer: 'yes' });
  assert.strictEqual(g.answer, 'yes', 'he may change his mind: the last tap counts');
  f = env.call({ action: 'hk_moves', key, date: TODAY });
  assert.strictEqual(f.stays.find(s => s.bookId === '31').cleaning, 'yes');
  d = env.call({ action: 'hk_day', token });
  assert.deepStrictEqual([dan(d).answer, dan(d).answerBy], ['yes', 'guest']);
  // a link cannot be guessed, reused for another booking or another day
  assert.strictEqual(env.call({ action: 'hk_answer', b: '30', d: a.day, t: a.t, answer: 'yes' }).error, 'bad_link');
  assert.strictEqual(env.call({ action: 'hk_answer', b: '31', d: a.day, t: 'f'.repeat(24), answer: 'yes' }).error, 'bad_link');
  assert.strictEqual(env.call({ action: 'hk_answer', b: '31', d: YEST, t: a.t, answer: 'yes' }).error, 'bad_link');
  assert.strictEqual(env.call({ action: 'hk_ask', token, bookId: '99' }).error, 'not_found');
});

test('the receptionist notes the answer himself (the guest answered in WhatsApp), and can undo it', () => {
  const env = env0(STAYS), token = login(env, 'ayu'), key = env.props.HK_FEED_KEY;
  let d = env.call({ action: 'hk_clean', token, bookId: '30', answer: 'no' });
  assert.deepStrictEqual(d.stays.filter(s => s.bookId === '30').map(s => [s.answer, s.answerBy]), [['no', 'Ayu']]);
  assert.strictEqual(env.call({ action: 'hk_moves', key, date: TODAY }).stays.find(s => s.bookId === '30').cleaning, 'no');
  d = env.call({ action: 'hk_clean', token, bookId: '30', answer: 'none' });
  assert.strictEqual(d.stays.find(s => s.bookId === '30').answer, null);
  assert.strictEqual(env.call({ action: 'hk_clean', token, bookId: '30', answer: 'maybe' }).error, 'bad_payload');
  assert.strictEqual(env.call({ action: 'hk_clean', token: login(env, 'gear1'), bookId: '30', answer: 'yes' }).error, 'forbidden');
});

test('the feed lists every unit Beds24 sells (owner 24/11: extra beds are added in Beds24)', () => {
  const env = env0(HOUSE);
  const f = env.call({ action: 'hk_moves', key: env.props.HK_FEED_KEY, date: TODAY });
  assert.ok(Array.isArray(f.units), 'units in the feed');
  assert.deepStrictEqual(f.units.map(u => u.room + '/' + u.unit), ['Double inside building/Passion', 'Double inside building/Bamboo 1', 'Bola Bola/1']);
  assert.ok(/Units from Beds24 3/.test(env.ctx.HK_check()), 'HK_check counts them');
});

// ---------- people with no Beds24 booking (owner 01/12): volunteers in the volunteer centre ----------
const JPEG = 'data:image/jpeg;base64,' + Buffer.from('fake jpeg').toString('base64');
const IN5 = ymd(Date.now() + 5 * 86400000);
function checkInVolunteer(env, token, extra = {}) {
  const o = env.call({ action: 'ci_open', token, name: 'Vera Volunteer', kind: 'volunteer', until: IN5, ...extra });
  assert.ok(o.ok, JSON.stringify(o));
  const sid = o.session.sid, key = 'c'.repeat(64);
  assert.match(o.session.bookId, /^H/);
  assert.deepStrictEqual([o.session.room, o.session.arrival, o.session.departure, o.session.kind], [extra.place || 'Volunteer centre', TODAY, IN5, 'volunteer']);
  env.call({ action: 'ci_hello', key });
  env.call({ action: 'ci_set', key, sid, passport: 'VV1' });
  env.call({ action: 'ci_photo', key, sid, data: JPEG });
  const v = env.call({ action: 'ci_validate', token, sid });
  assert.ok(v.ok, JSON.stringify(v));
  return { bookId: o.session.bookId, key };
}

test('volunteer: a last day is required; checked in, own bill, In today, then a stay', () => {
  const env = env0(HOUSE), token = login(env, 'ayu');
  assert.strictEqual(env.call({ action: 'ci_open', token, name: 'Vera', kind: 'volunteer' }).error, 'bad_until');
  assert.strictEqual(env.call({ action: 'ci_open', token, name: 'Vera', kind: 'volunteer', until: TODAY }).error, 'bad_until');
  const { bookId, key } = checkInVolunteer(env, token);
  assert.ok(env.book['New guest'].data.some(r => r[5] === 'Vera Volunteer'), 'her own bill: she is in the guest list');
  const row = env.book['CI_Guests'].data.find(r => r[2] === bookId);
  assert.strictEqual(row[18], 'Volunteer');
  let d = env.call({ action: 'hk_day', token });
  const a = d.arrivals.find(x => x.bookId === bookId);
  assert.ok(a && a.at, 'In by the check-in itself');
  assert.deepStrictEqual([a.room, a.house], ['Volunteer centre', 'Volunteer']);
  // her phone works for the menu until her last day
  assert.strictEqual(env.call({ action: 'ci_whoami', key }).departure, IN5);
  // the Staff App sees her arrival
  const f = env.call({ action: 'hk_moves', key: env.props.HK_FEED_KEY });
  assert.ok(f.arrivals.some(x => x.bookId === bookId && x.room === 'Volunteer centre' && x.status === 'checked_in'));
  // Guest bills (owner 11/12): her stay says Volunteer, so her bill gets the tag by itself
  const hb = env.call({ action: 'hk_bills', token });
  assert.ok(hb.stays.some(x => x.bookId === bookId && x.house === 'Volunteer' && x.names.includes('Vera Volunteer')), JSON.stringify(hb.stays));
  // Extend refuses her (no Beds24 booking)
  assert.strictEqual(env.call({ action: 'ex_options', token, bookId, nights: 1 }).error, 'no_booking');
});

test('volunteer: last day changed at the desk, then Out any day = leaves today; the Staff App gets the check-out', () => {
  const env = env0(HOUSE), token = login(env, 'ayu');
  const { bookId, key } = checkInVolunteer(env, token);
  // the next days she is a stay (simulate: arrival moved to 2 days ago)
  const row = env.book['CI_Guests'].data.find(r => r[2] === bookId); row[6] = ymd(Date.now() - 2 * 86400000);
  let d = env.call({ action: 'hk_day', token });
  assert.ok(d.stays.some(x => x.bookId === bookId && x.house === 'Volunteer'));
  // a later last day
  const IN9 = ymd(Date.now() + 9 * 86400000);
  let u = env.call({ action: 'ci_house_until', token, bookId, until: IN9 });
  assert.ok(u.ok, JSON.stringify(u));
  assert.strictEqual(env.call({ action: 'ci_whoami', key }).departure, IN9);
  assert.strictEqual(env.call({ action: 'ci_house_until', token, bookId: '1', until: IN9 }).error, 'bad_payload', 'a Beds24 booking: in Beds24');
  assert.strictEqual(env.call({ action: 'ci_house_until', token, bookId, until: YEST }).error, 'bad_until');
  // she leaves early: Out on her stay line
  d = env.call({ action: 'hk_mark', token, bookId, type: 'out' });
  assert.ok(d.ok, JSON.stringify(d));
  const o = d.departures.find(x => x.bookId === bookId);
  assert.ok(o && o.at, 'now in Leaving today, Out done');
  assert.ok(!d.stays.some(x => x.bookId === bookId));
  const f = env.call({ action: 'hk_moves', key: env.props.HK_FEED_KEY });
  assert.ok(f.departures.some(x => x.bookId === bookId && x.status === 'checked_out' && x.room === 'Volunteer centre'));
  assert.strictEqual(row[7], TODAY, 'her last day is today');
  // tomorrow she is gone: her phone no longer opens the menu
  row[7] = YEST;
  assert.strictEqual(env.call({ action: 'ci_whoami', key }).error, 'unknown_device');
});

test('a guest with no booking in a real room (other) and a place typed', () => {
  const env = env0(HOUSE), token = login(env, 'ayu');
  const o = env.call({ action: 'ci_open', token, name: 'Friend Of Seb', kind: 'other', place: 'Bola Bola', until: TOMORROW });
  assert.deepStrictEqual([o.session.room, o.session.kind], ['Bola Bola', 'other']);
  const plain = env.call({ action: 'ci_open', token, name: 'Walk In', replace: true });
  assert.ok(!/^H/.test(plain.session.bookId) && plain.session.kind === '', 'without a kind: as before');
});

test('cleaning question by the WhatsApp API every morning (owner 10/12): test mode, sent, refused, the guest taps', () => {
  const env = env0(STAYS), token = login(env, 'ayu'), key = env.props.HK_FEED_KEY;
  const row = new Array(18).fill('');
  row[2] = '31'; row[3] = 'Dan Couple'; row[4] = 'Eva Partner'; row[12] = 'checked in'; row[13] = 'Ayu'; row[14] = new Date(Date.now() - 3 * 86400000); row[15] = 'fr'; row[17] = '+33611111111';
  env.book['CI_Guests'].appendRow(row);
  Object.assign(env.props, { WA_YCLOUD_KEY: 'k', CI_WA_NUMBER: '+62 881-0370-92855', CI_WA_SECRET: 'gs' });
  const sent = [];
  env.ctx.UrlFetchApp = { fetch: (url, opt) => {
    const b = JSON.parse(opt.payload); sent.push({ url, b, key: opt.headers['X-API-Key'] });
    const refuse = b.to !== '+33611111111';
    return { getResponseCode: () => (refuse ? 422 : 200), getContentText: () => JSON.stringify(refuse ? { error: { message: 'Recipient not on WhatsApp' } } : { id: 'm1', status: 'accepted' }) };
  } };
  assert.match(env.ctx.HK_waMorning(), /Staff App has not sent/, 'no due list: nothing sent');
  env.call({ action: 'hk_moves', key, date: TODAY, due: ['30', '31'] });
  assert.match(env.ctx.HK_waMorning(), /TEST MODE, would send to \+33611111111 \(fr\)/);
  assert.strictEqual(sent.length, 0); assert.strictEqual(env.book['CI_Moves'].data.length, 1);
  env.props.WA_CLEAN_LIVE = 'yes';
  const rep = env.ctx.HK_waMorning();
  assert.match(rep, /31: sent/); assert.match(rep, /30: FAILED Recipient not on WhatsApp/);
  const q = sent.find(x => x.b.to === '+33611111111');
  assert.strictEqual(q.url, 'https://api.ycloud.com/v2/whatsapp/messages/sendDirectly'); assert.strictEqual(q.key, 'k');
  assert.deepStrictEqual([q.b.from, q.b.type, q.b.template.name, q.b.template.language.code], ['+6288103709285' + '5', 'template', 'rt_stay_cleaning', 'fr']);
  assert.deepStrictEqual(q.b.template.components[0].parameters.map(p => p.text), ['Eva', 'Passion']);
  const yes = q.b.template.components[1].parameters[0].payload, no = q.b.template.components[2].parameters[0].payload;
  assert.match(yes, new RegExp('^HKC\\.31\\.' + TODAY + '\\.[a-f0-9]{24}\\.y$')); assert.ok(no.endsWith('.n'));
  let d = env.call({ action: 'hk_day', token });
  const st = id => d.stays.find(s => s.bookId === id);
  assert.deepStrictEqual([!!st('31').askedAt, st('31').askedBy, st('31').waFail], [true, 'WhatsApp (auto)', '']);
  assert.match(st('30').waFail, /WhatsApp failed: Recipient not on WhatsApp/); assert.strictEqual(st('30').askedAt, null);
  assert.strictEqual(env.call({ action: 'hk_moves', key, date: TODAY }).stays.find(s => s.bookId === '31').cleaning, 'asked');
  const n = sent.length;
  assert.match(env.ctx.HK_waMorning(), /31: already asked/); assert.strictEqual(sent.length, n, 'never asked twice the same day');
  // the guest taps under the message: the robot passes the payload
  assert.strictEqual(env.call({ action: 'hk_wa_answer', secret: 'nope', payload: yes }).error, 'forbidden');
  assert.strictEqual(env.call({ action: 'hk_wa_answer', secret: 'gs', payload: yes.replace(/\.[a-f0-9]{24}\./, '.' + 'f'.repeat(24) + '.') }).error, 'bad_link');
  let a = env.call({ action: 'hk_wa_answer', secret: 'gs', payload: yes });
  assert.deepStrictEqual([a.ok, a.answer, a.lang, a.first, !!a.expired], [true, 'yes', 'fr', 'Eva', false]);
  const lines = env.book['CI_Moves'].data.length;
  env.call({ action: 'hk_wa_answer', secret: 'gs', payload: yes });
  assert.strictEqual(env.book['CI_Moves'].data.length, lines, 'the same tap delivered twice writes once');
  assert.strictEqual(env.call({ action: 'hk_moves', key, date: TODAY }).stays.find(s => s.bookId === '31').cleaning, 'yes');
  d = env.call({ action: 'hk_day', token });
  assert.deepStrictEqual([st('31').answer, st('31').answerBy], ['yes', 'guest']);
  a = env.call({ action: 'hk_wa_answer', secret: 'gs', payload: no });
  assert.strictEqual(env.call({ action: 'hk_moves', key, date: TODAY }).stays.find(s => s.bookId === '31').cleaning, 'no', 'he may change his mind');
  // the trigger around 9:30
  env.ctx.HK_waSetup(); env.ctx.HK_waSetup();
  assert.deepStrictEqual(env.triggers.filter(t => t.fn === 'HK_waMorning').map(t => [t.hour, t.minute, t.every]), [[9, 30, 1]]);
});

test('owner 11/12: hk_bills gives every booking here with its names, last day and Out, plus the staff', () => {
  const env = env0(HOUSE), token = login(env, 'ayu');
  let r = env.call({ action: 'hk_bills', token });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual(r.stays.map(s => [s.names[0], s.departure, s.out]).sort(), [['Anna Out', TODAY, false], ['Ben In', TOMORROW, false], ['Cleo Stay', TOMORROW, false]]);
  env.call({ action: 'hk_mark', token, bookId: '1', type: 'out' });
  r = env.call({ action: 'hk_bills', token });
  assert.strictEqual(r.stays.find(s => s.bookId === '1').out, true);
  assert.ok(Array.isArray(r.staff));
  assert.deepStrictEqual(env.call({ action: 'hk_day', token }).departures[0].names, ['Anna Out'], 'hk_day lines carry the names too (Out warning)');
  assert.strictEqual(env.call({ action: 'hk_bills', token: login(env, 'gear1') }).error, 'forbidden');
  // the bar POS gets the same with the guest names (pos_guests): its open bills in the same groups
  env.book['UI_Users'].appendRow(['bar-pos', 'Bar POS', 'manager', 'bar@x', 'pw', '', '', '']);
  const pg = env.call({ action: 'pos_guests', token: login(env, 'bar-pos') });
  assert.ok(pg.ok && Array.isArray(pg.guests), JSON.stringify(pg).slice(0, 200));
  assert.deepStrictEqual(pg.stays.stays.map(s => [s.names[0], s.departure, s.out]).sort(), [['Anna Out', TODAY, true], ['Ben In', TOMORROW, false], ['Cleo Stay', TOMORROW, false]]);
  assert.ok(Array.isArray(pg.stays.staff) && pg.stays.today === TODAY);
});

test('owner 13/12: a stay on an extension booking carries the people checked in on the first booking (Clara and Lucy)', () => {
  const env = env0([{ bookId: '80000030', name: 'Clara moreau', room: 'Double inside building', roomId: '353330', unitId: '1', kind: 'stay', arrival: TODAY, departure: TOMORROW, guests: 2 }]);
  const token = login(env, 'ayu');
  const ci = (pid, name) => env.book['CI_Guests'].appendRow([new Date(), 'CI1', '80000031', 'Clara moreau', name, 'Double inside building', AGO3, TOMORROW, '', 'X', 'ph', '', 'checked in', 'Ayu', new Date(), 'en', pid, '']);
  ci('P1', 'Clara moreau'); ci('P2', 'Lucy anne harper');
  let r = env.call({ action: 'hk_bills', token });
  assert.deepStrictEqual(r.stays[0].names, ['Clara moreau'], 'no chain known yet');
  // the chain made by Extend: 80000031 → 80000037 → 80000030
  env.call({ action: 'ex_recent', token }); // creates EX_Log
  const log = env.book['EX_Log'];
  log.appendRow([new Date(), 'reception', 'Surya', '80000031', '80000037', 'Clara moreau', 'Double inside building', 'Passion', YEST, TODAY, 1, 297000, 'live']);
  log.appendRow([new Date(), 'reception', 'Surya', '80000037', '80000030', 'Clara moreau', 'Double inside building', 'Passion', TODAY, TOMORROW, 1, 297000, 'live']);
  r = env.call({ action: 'hk_bills', token });
  assert.deepStrictEqual(r.stays[0].names, ['Clara moreau', 'Lucy anne harper']);
});

test('owner 14/12: Lucy has her own booking: off Clara\'s line, on her own; Out ends her check-in today; WhatsApp from the check-in', () => {
  const env = env0([
    { bookId: '80000030', name: 'Clara moreau', room: 'Double inside building', roomId: '353330', unitId: '1', kind: 'departure', arrival: YEST, departure: TODAY, guests: 2 },
    { bookId: '80000066', name: 'Lucy anne harper', room: 'Single Room', roomId: '353950', unitId: '1', kind: 'departure', arrival: YEST, departure: TODAY, guests: 1 }]);
  const token = login(env, 'ayu');
  const ci = (pid, name, dep, wa) => env.book['CI_Guests'].appendRow([new Date(), 'CI1', '80000031', 'Clara moreau', name, 'Double inside building', AGO3, dep, '', 'X', 'ph', '', 'checked in', 'Ayu', new Date(Date.now() - 4 * 86400000), 'en', pid, wa]);
  ci('P1', 'Clara moreau', TODAY, '+61400000001'); ci('P2', 'Lucy anne harper', TOMORROW, '+61400000002');
  env.call({ action: 'ex_recent', token });
  const log = env.book['EX_Log'];
  log.appendRow([new Date(), 'reception', 'K', '80000031', '80000030', 'Clara moreau', 'Double inside building', 'Passion', YEST, TODAY, 1, 297000, 'live']);
  // booked "from tomorrow" then moved by hand in Beds24 to last night: the booking in the house wins
  log.appendRow([new Date(), 'room change', 'K', '80000031', '80000066', 'Lucy anne harper', 'Single Room', '', TOMORROW, TOMORROW, 1, 131220, 'live']);
  let r = env.call({ action: 'hk_day', token, fresh: true });
  assert.deepStrictEqual(r.departures.map(x => [x.name, x.names]), [['Clara moreau', ['Clara moreau']], ['Lucy anne harper', ['Lucy anne harper']]]);
  assert.deepStrictEqual(r.departures.map(x => x.guests), [1, 1], 'Clara\'s booking counts one guest once Lucy has her own');
  const b = env.call({ action: 'hk_bills', token });
  assert.deepStrictEqual(b.stays.map(x => x.names), [['Clara moreau'], ['Lucy anne harper']], 'two bills, each under her own booking');
  r = env.call({ action: 'hk_mark', token, type: 'out', bookId: '80000066' });
  assert.ok(r.ok, JSON.stringify(r));
  const rows = env.book['CI_Guests'].data;
  assert.deepStrictEqual([String(rows[1][7]), String(rows[2][7])], [TODAY, TODAY], 'Lucy\'s check-in ends today, not tomorrow');
});

test('owner 14/12: a room change is one line (Changing room today), not a departure plus an arrival', () => {
  const env = env0([
    { bookId: '300', name: 'Tom Berg', room: 'Double inside building', roomId: '353330', unitId: '1', kind: 'departure', arrival: AGO3, departure: TODAY, guests: 2 },
    { bookId: '901', name: 'Tom Berg', room: 'Tree House', roomId: '460595', unitId: '2', kind: 'arrival', arrival: TODAY, departure: TOMORROW, guests: 2 },
    { bookId: '700', name: 'Ana Lopez', room: 'Bola Bola', roomId: '1', unitId: '1', kind: 'stay', arrival: AGO3, departure: TOMORROW, guests: 2 },
    { bookId: '902', name: 'Marco De Luca', room: 'Tree House', roomId: '460595', unitId: '3', kind: 'arrival', arrival: TODAY, departure: TOMORROW, guests: 1 }]);
  const token = login(env, 'ayu');
  env.book['CI_Guests'].appendRow([new Date(), 'CI1', '300', 'Tom Berg', 'Tom Berg', 'Double', AGO3, TOMORROW, '', 'X', 'ph', '', 'checked in', 'Ayu', new Date(Date.now() - 4 * 86400000), 'en', 'P1', '']);
  env.book['CI_Guests'].appendRow([new Date(), 'CI2', '700', 'Ana Lopez', 'Ana Lopez', 'Bola', AGO3, TOMORROW, '', 'X', 'ph', '', 'checked in', 'Ayu', new Date(Date.now() - 4 * 86400000), 'en', 'P2', '']);
  env.book['CI_Guests'].appendRow([new Date(), 'CI2', '902', 'Marco De Luca', 'Marco De Luca', 'Tree House', AGO3, TOMORROW, '', 'X', 'ph', '', 'checked in', 'Ayu', new Date(Date.now() - 4 * 86400000), 'en', 'P3', '']);
  env.call({ action: 'ex_recent', token });
  env.book['EX_Log'].appendRow([new Date(), 'booking moved', 'K', '300', '901', 'Tom Berg', 'Tree House', '2', TODAY, TOMORROW, 1, 0, 'live']);
  env.book['EX_Log'].appendRow([new Date(), 'room change', 'K', '700', '902', 'Marco De Luca', 'Tree House', '', TODAY, TOMORROW, 1, 100000, 'live']);
  const r = env.call({ action: 'hk_day', token, fresh: true });
  assert.deepStrictEqual(r.departures.map(x => x.name), [], 'the booking Tom leaves is not a departure');
  assert.deepStrictEqual(r.changes.map(x => [x.name, x.fromRoom, x.room, x.oldBookId || '', x.person, x.fromName]),
    [['Marco De Luca', 'Bola Bola', 'Tree House', '', true, 'Ana Lopez'], ['Tom Berg', 'Double inside building', 'Tree House', '300', false, 'Tom Berg']]);
  assert.deepStrictEqual(r.stays.map(x => x.names), [['Ana Lopez']]);
  const m = env.call({ action: 'hk_mark', token, type: 'out', bookId: '300' }); // old room empty
  assert.ok(m.ok, JSON.stringify(m));
  assert.ok(m.changes.find(x => x.name === 'Tom Berg').at);
  assert.strictEqual(String(env.book['CI_Guests'].data[1][7]), TOMORROW, 'Tom stays: his check-in is not ended');
});

test('owner 28/12: Check-in › ⋯ › Change name: B24.renameBooking with who did it, then the day read fresh; checks first', () => {
  const house = JSON.parse(JSON.stringify(HOUSE).replace(/"bookId":"(\d)"/g, '"bookId":"9700000$1"'));
  const env = env0(house), token = login(env, 'ayu');
  env.ctx.B24.renameBooking = (id, to, by) => { env.renamed = [id, to, by]; house.find(x => x.bookId === id).name = to; return { from: 'Cleo Stay', to, lines: 2 }; };
  const r = env.call({ action: 'hk_rename', token, bookId: '97000003', name: '  Cleo   Steyn ' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual(env.renamed, ['97000003', 'Cleo Steyn', 'Ayu']);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.renamed)), { from: 'Cleo Stay', to: 'Cleo Steyn', lines: 2 });
  assert.ok(r.stays.some(x => x.name === 'Cleo Steyn'), 'the day comes back fresh');
  assert.strictEqual(env.call({ action: 'hk_rename', token, bookId: '97000003', name: 'X' }).error, 'bad_payload');
  assert.strictEqual(env.call({ action: 'hk_rename', token, bookId: 'walkin-1', name: 'Cleo Steyn' }).error, 'bad_payload');
  assert.strictEqual(env.call({ action: 'hk_rename', token, bookId: '97000003', name: '=HYPERLINK("x")' }).error, 'bad_payload');
  assert.strictEqual(env.call({ action: 'hk_rename', token: login(env, 'gear1'), bookId: '97000003', name: 'Cleo Steyn' }).error, 'forbidden');
  env.ctx.B24.renameBooking = () => { throw new Error('Beds24 did not take the new name'); };
  const bad = env.call({ action: 'hk_rename', token, bookId: '97000003', name: 'Cleo Stone' });
  assert.match(bad.message || bad.error, /did not take|beds24/);
});

test('owner 28/12 (Mirza, free stay): everybody in the house today is in the guest lists, even with no line in Entries', () => {
  const env = env0(HOUSE), token = login(env, 'ayu');
  const names = JSON.parse(JSON.stringify(env.ctx.HK.houseNames()));
  assert.ok(names.length > 0 && names.every(n => typeof n === 'string' && n));
  const r = env.call({ action: 'pull', token });
  assert.ok(r.ok, JSON.stringify(r).slice(0, 200));
  for (const n of names) assert.ok(r.guests.includes(n), n + ' in the Sell list');
  env.ctx.B24.house = () => { throw new Error('Beds24 down'); };
  env.call({ action: 'hk_day', token, fresh: true });
  assert.ok(env.call({ action: 'pull', token }).ok, 'Beds24 down: the list still comes');
});

test('owner 02/01/2027: a guest leaving today who never checked in: nothing for the housekeeping until the desk says', () => {
  const ghost = { bookId: '5', name: 'Gina Ghost', room: 'Bola Bola', roomId: '460592', unitId: '1', kind: 'departure', arrival: AGO3, departure: TODAY, guests: 1, noCheckin: true };
  const env = env0(HOUSE.concat([ghost])), token = login(env, 'ayu'), key = env.props.HK_FEED_KEY;
  let d = env.call({ action: 'hk_day', token });
  assert.strictEqual(d.departures.find(x => x.name === 'Gina Ghost').neverIn, true);
  assert.ok(!d.departures.find(x => x.name === 'Anna Out').neverIn, 'checked in: a normal departure');
  let f = env.call({ action: 'hk_moves', key, date: TODAY });
  assert.strictEqual(f.departures.find(x => x.guest === 'Gina Ghost').status, 'never_in', 'no late card, no cleaning, no bags at 12:00');
  assert.strictEqual(f.departures.find(x => x.guest === 'Anna Out').status, 'expected');
  // "Never came"
  d = env.call({ action: 'hk_mark', token, bookId: '5', type: 'noshow' });
  const g = d.departures.find(x => x.name === 'Gina Ghost');
  assert.ok(g.noshow && g.at && g.by === 'Ayu');
  assert.strictEqual(env.call({ action: 'hk_moves', key, date: TODAY }).departures.find(x => x.guest === 'Gina Ghost').status, 'no_stay');
  // undo, then "Stayed · Out" (the check-in was forgotten): a normal Out, the room is cleaned
  env.call({ action: 'hk_mark', token, bookId: '5', type: 'noshow', undo: true });
  assert.strictEqual(env.call({ action: 'hk_moves', key, date: TODAY }).departures.find(x => x.guest === 'Gina Ghost').status, 'never_in');
  env.call({ action: 'hk_mark', token, bookId: '5', type: 'out' });
  assert.strictEqual(env.call({ action: 'hk_moves', key, date: TODAY }).departures.find(x => x.guest === 'Gina Ghost').status, 'checked_out');
  assert.strictEqual(env.call({ action: 'hk_mark', token, bookId: '5', type: 'noshow' }).error, 'bad_payload', 'already Out');
  // an In tapped on the arrival day counts as a check-in
  const env2 = env0([Object.assign({}, ghost)]);
  env2.book['CI_Moves'].appendRow([new Date(), 'in', '5', 'Gina Ghost', 'Bola Bola', '1', 'Ayu', AGO3]);
  assert.strictEqual(env2.call({ action: 'hk_moves', key: env2.props.HK_FEED_KEY, date: TODAY }).departures[0].status, 'expected');
});

test('owner 02/01/2027 (semut): a phone past its departure: longer stay in Beds24 followed, known until the Out, 2 days more at most', () => {
  const k = 'd'.repeat(64), AGO2 = ymd(Date.now() - 2 * 86400000), IN2 = ymd(Date.now() + 2 * 86400000);
  const crypto = require('crypto');
  const setup = (house, dep) => {
    const env = env0(house), r = new Array(18).fill('');
    r[2] = '77'; r[3] = 'semut'; r[4] = 'semut'; r[5] = 'Single Room'; r[6] = AGO3; r[7] = dep; r[12] = 'checked in'; r[16] = 'Psemut';
    r[8] = crypto.createHash('sha256').update('ci:' + k).digest('hex');
    env.book['CI_Guests'].appendRow(r);
    return env;
  };
  const who = env => env.call({ action: 'ci_whoami', key: k });
  const move = (env, type, day) => env.book['CI_Moves'].appendRow([new Date(), type, '77', 'semut', 'Single Room', '1', 'Ayu', day]);
  const stay = { bookId: '77', name: 'semut', room: 'Single Room', roomId: '353950', unitId: '1', kind: 'stay', arrival: AGO3, departure: IN2, guests: 1 };
  // the stay was made longer by hand in Beds24
  let env = setup([stay], AGO2);
  assert.strictEqual(who(env).departure, IN2);
  assert.strictEqual(env.book['CI_Guests'].data.find(r => r[2] === '77')[7], IN2, 'written: the next scans do not ask Beds24');
  // left early (Out), the nights still in Beds24: unknown
  env = setup([stay], YEST); move(env, 'out', YEST);
  assert.strictEqual(who(env).error, 'unknown_device');
  // not in Beds24 any more, no Out recorded: still known; not after an Out (an undone Out does not count)
  env = setup([], YEST); assert.strictEqual(who(env).guest, 'semut');
  move(env, 'out', YEST); assert.strictEqual(who(env).error, 'unknown_device');
  move(env, 'undo_out', YEST); assert.strictEqual(who(env).guest, 'semut');
  env = setup([], AGO2); assert.strictEqual(who(env).guest, 'semut', 'two days, no Out: still known');
  const p = env.call({ action: 'ci_menu_pass', key: k, table: '5' });
  assert.strictEqual(JSON.parse(env.props['CI_P_' + p.pass]).d, TODAY, 'the POS gets a date it accepts');
  assert.strictEqual(who(setup([], AGO3)).error, 'unknown_device', 'three days: no more');
  // leaves today: known until the Out, unknown right after it, known again when it is undone
  const leaving = { ...stay, kind: 'departure', departure: TODAY };
  env = setup([leaving], TODAY); assert.strictEqual(who(env).guest, 'semut');
  move(env, 'out', TODAY); assert.strictEqual(who(env).error, 'unknown_device', 'the Out day too');
  // the table menu keeps the name, marked out: the POS opens an outside bill in that name; an older POS is refused
  const out = () => env.call({ action: 'ci_menu_pass', key: k, table: '5' }).pass;
  const pos = env.call({ action: 'login', username: 'boss', password: 'boss123', deviceId: 'pos' }).token || (env.book['UI_Users'].appendRow(['bar-pos', 'Bar', 'manager', 'Bar POS', 'pw', '', '', '']), login(env, 'bar-pos'));
  const v = env.call({ action: 'ci_menu_verify', token: pos, pass: out(), outs: true });
  assert.deepStrictEqual([v.guest, v.out], ['semut', true], JSON.stringify(v));
  assert.strictEqual(env.call({ action: 'ci_menu_verify', token: pos, pass: out() }).error, 'checked_out');
  move(env, 'undo_out', TODAY); assert.strictEqual(who(env).guest, 'semut');
  // Beds24 does not answer: the Out alone decides
  env = setup([], YEST); env.ctx.B24.house = () => { throw new Error('down'); };
  assert.strictEqual(who(env).guest, 'semut');
});

test('owner 02/01/2027: a forgotten Out stays at the desk the days after; the late Out keeps the day of departure and who tapped it', () => {
  const AGO2 = ymd(Date.now() - 2 * 86400000), IN2 = ymd(Date.now() + 2 * 86400000);
  const row = (book, name, dep) => { const r = new Array(18).fill(''); r[2] = book; r[3] = name; r[4] = name; r[5] = 'Monk'; r[6] = AGO3; r[7] = dep; r[12] = 'checked in'; r[16] = 'P' + book; return r; };
  const longer = { bookId: '93', name: 'Longer', room: 'Single Room', roomId: '353950', unitId: '1', kind: 'stay', arrival: AGO3, departure: IN2, guests: 1 };
  const env = env0([longer]);
  [row('91', 'Forgotten', YEST), row('92', 'Tapped', YEST), row('93', 'Longer', YEST), row('94', 'Leaves today', TODAY), row('95', 'Old', '2026-12-20')].forEach(r => env.book['CI_Guests'].appendRow(r));
  env.book['CI_Moves'].appendRow([new Date(), 'out', '92', 'Tapped', 'Monk', '1', 'Ayu', YEST]);
  const token = login(env, 'ayu'), d = env.call({ action: 'hk_day', token });
  assert.deepStrictEqual(d.forgotten.map(x => [x.bookId, x.name, x.departure]), [['91', 'Forgotten', YEST]]);
  assert.strictEqual(env.book['CI_Guests'].data.find(r => r[2] === '93')[7], IN2, 'made longer in Beds24: followed, not forgotten');
  assert.strictEqual(env.call({ action: 'hk_late_out', token, bookId: '92' }).error, 'not_found');
  assert.strictEqual(env.call({ action: 'hk_late_out', token: login(env, 'gear1'), bookId: '91' }).error, 'forbidden');
  const r = env.call({ action: 'hk_late_out', token, bookId: '91' });
  assert.ok(r.ok, JSON.stringify(r)); assert.deepStrictEqual(r.forgotten, []);
  const m = env.book['CI_Moves'].data.slice(-1)[0];
  assert.deepStrictEqual([m[1], m[2], m[6], String(m[7])], ['out', '91', 'Ayu', YEST]); assert.strictEqual(ymd(m[0].getTime()), TODAY);
  // the bar POS hears of it too
  const b = env.ctx.HK.billsInfo().stays.filter(x => x.out && x.bookId === '91');
  assert.strictEqual(b.length, 1); assert.strictEqual(b[0].names[0], 'Forgotten');
});
