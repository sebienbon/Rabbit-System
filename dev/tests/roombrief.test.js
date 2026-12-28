// A WhatsApp message about the guest's own room ~20 min after the check-in (39.RoomBrief.gs, owner 19/12):
// who gets what, test mode, the free beds, the price of the double, the tap, the desk's list.
const test = require('node:test');
const assert = require('node:assert');
const { makeEnv } = require('./gas-shim');

const ymd = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
const TODAY = ymd(Date.now()), PLUS2 = ymd(Date.now() + 2 * 86400000), PLUS3 = ymd(Date.now() + 3 * 86400000);
const MIN = 60000;

function env0({ rooms = {}, charges = 0 } = {}) {
  const env = makeEnv({ sheets: { 'Entries': [['Date']], 'Entries Manual': [['Date']], 'New guest': [['']] } });
  env.ctx.UI_setup();
  env.book['UI_Users'].appendRow(['ayu', 'Ayu', 'staff', 'r1@x', 'pw', '', '', '']);
  env.book['UI_Users'].appendRow(['gear1', 'Gear', 'gear', 'g@x', 'pw', '', '', '']);
  env.db = {
    '101': { bookId: '101', roomId: '460595', propId: 'P', firstNight: TODAY, lastNight: PLUS2, numAdult: 1, guestFirstName: 'Tina' }, // Tree House
    '102': { bookId: '102', roomId: '353329', propId: 'P', firstNight: TODAY, lastNight: PLUS2, numAdult: 1, guestFirstName: 'Fred' }, // Flying Boat
    '103': { bookId: '103', roomId: '460596', propId: 'P', firstNight: TODAY, lastNight: PLUS2, numAdult: 2, guestFirstName: 'Nora' }, // Bird Nest, 3 nights
    '104': { bookId: '104', roomId: '353950', propId: 'P', firstNight: TODAY, lastNight: PLUS2, numAdult: 1, guestFirstName: 'Mo' },   // Single (Monk)
    '105': { bookId: '105', roomId: '460592', propId: 'P', firstNight: TODAY, lastNight: PLUS2, numAdult: 1, guestFirstName: 'Bo' },   // Bola Bola
  };
  env.rooms = rooms; env.offers = [];
  env.ctx.B24 = {
    booking: id => env.db[id] || null,
    offer: (propId, f, l) => { env.offers.push({ f, l }); return { rooms: JSON.parse(JSON.stringify(env.rooms)), raw: {} }; },
    charges: () => charges,
  };
  env.ctx.CI_setup();
  Object.assign(env.props, { WA_YCLOUD_KEY: 'k', CI_WA_NUMBER: '+62 881-0370-92855', CI_WA_SECRET: 'gs' });
  env.sent = [];
  env.ctx.UrlFetchApp = { fetch: (url, opt) => {
    const b = JSON.parse(opt.payload); env.sent.push({ url, b });
    const refuse = b.to === '+33699999999';
    return { getResponseCode: () => (refuse ? 400 : 200), getContentText: () => JSON.stringify(refuse ? { error: { message: 'Re-engagement message' } } : { id: 'm1', status: 'accepted' }) };
  } };
  env.ctx.RB_setup();
  return env;
}
const login = (env, u) => env.call({ action: 'login', username: u, password: 'pw', deviceId: 'dev-' + u }).token;
/** A person checked in `ago` ms ago on booking `id`, with WhatsApp `wa` and language `lang`. */
function guest(env, id, name, room, ago, wa = '+33611111111', lang = 'en', kind = '') {
  const row = new Array(20).fill('');
  row[2] = id; row[3] = name; row[4] = name; row[5] = room; row[12] = 'checked in'; row[13] = 'Ayu'; row[14] = new Date(Date.now() - ago);
  row[15] = lang; row[17] = wa; row[18] = kind;
  env.book['CI_Guests'].appendRow(row);
}
const log = env => env.book['RB_Log'].data.slice(1);

test('RB_setup: the texts tab (one column per language) and the log; written once', () => {
  const env = env0();
  const texts = env.book['RB_Texts'].data;
  assert.deepStrictEqual(texts[0], ['Piece', 'en', 'fr', 'id', 'es', 'zh']);
  const n = texts.length;
  assert.ok(texts.some(r => r[0] === 'nest' && /toilets are a little walk away/.test(r[1])));
  env.ctx.RB_setup();
  assert.strictEqual(env.book['RB_Texts'].data.length, n, 'not added twice');
});

test('who gets what, and when: 20 min after the check-in, rooms with something to say, WhatsApp only, once', () => {
  const env = env0({ rooms: { '460594': { avail: 2, price: 450000 } } }); // an AC dorm bed free
  guest(env, '101', 'Tina Tree', 'Tree House', 25 * MIN);
  guest(env, '105', 'Bo Bola', 'Bola Bola', 25 * MIN);            // an AC room: nothing to say
  guest(env, '102', 'Fred Boat', 'Flying Boat', 5 * MIN);         // too early
  guest(env, '104', 'Mo Monk', 'Single Room', 25 * MIN, '');      // no WhatsApp
  let rep = env.ctx.RB_tick();
  assert.match(rep, /101: TEST MODE, would send tree_house to \+33611111111 \(en\)/);
  assert.strictEqual(env.sent.length, 0, 'test mode sends nothing');
  assert.deepStrictEqual(log(env).map(r => [String(r[1]).replace(/^'/, ''), r[4], r[8]]), [['101', 'tree_house', 'test']]);
  env.ctx.RB_tick();
  assert.strictEqual(log(env).length, 1, 'a booking is noted once in test mode');
  env.props.RB_LIVE = 'yes';
  rep = env.ctx.RB_tick();
  assert.match(rep, /101: sent tree_house/);
  const m = env.sent[0].b;
  assert.deepStrictEqual([m.type, m.interactive.type, m.to], ['interactive', 'button', '+33611111111']);
  assert.match(m.interactive.body.text, /Hi Tina! 🐰 Welcome to the Tree House\. Your bed is cooled by a fan.*air-conditioned beds.*30,000 IDR per night/s);
  assert.deepStrictEqual(m.interactive.action.buttons.map(b => b.reply.title), ['AC bed please', "I'm happy here"]);
  assert.match(m.interactive.action.buttons[0].reply.id, /^RBK\.101\.ac\.[a-f0-9]{16}$/);
  assert.ok(m.interactive.action.buttons.every(b => b.reply.title.length <= 20));
  env.ctx.RB_tick();
  assert.strictEqual(env.sent.length, 1, 'never twice');
});

test('Monk / Twin: the AC through the vent, 24 °C; a text still marked [TO WRITE never goes', () => {
  const env = env0(); env.props.RB_LIVE = 'yes';
  guest(env, '104', 'Mo Monk', 'Single Room', 30 * MIN, '+33611111111', 'fr');
  const row = env.book['RB_Texts'].data.findIndex(r => r[0] === 'monk');
  const keep = env.book['RB_Texts'].data[row].slice();
  env.book['RB_Texts'].data[row] = ['monk', 'Hi {first}! [TO WRITE: the AC]', '', '', '', ''];
  assert.strictEqual(env.ctx.RB_tick(), 'Nothing to send', 'a text marked [TO WRITE is never sent');
  env.book['RB_Texts'].data[row] = keep;
  env.ctx.RB_tick();
  const b = env.sent[0].b.interactive;
  assert.match(b.body.text, /^Bonjour Mo ! 🐰 Un petit secret.*Twin Room.*24 °C/s);
  assert.deepStrictEqual(b.action.buttons.map(x => x.reply.title), ['Compris 👍']);
});

test('Flying Boat: always lively; the Tree House (quieter) only when a bed is free on every night left; no AC bed free = no AC offer', () => {
  const env = env0({ rooms: { '460595': { avail: 1, price: 600000 } } }); env.props.RB_LIVE = 'yes';
  guest(env, '102', 'Fred Boat', 'Flying Boat', 30 * MIN, '+33611111111', 'fr');
  env.ctx.RB_tick();
  assert.deepStrictEqual(env.offers[0], { f: TODAY, l: PLUS2 }, 'free on every night of the stay');
  const b = env.sent[0].b.interactive;
  assert.match(b.body.text, /^Bonjour Fred ! 🐰 Bienvenue au Flying Boat\..*\n\nUne chose à savoir : le Flying Boat est en plein cœur de l'hostel.*animé.*nuits plus calmes.*\n\nBonne nouvelle : un lit est libre dans notre Tree House.*plus calme/s);
  assert.ok(!/climatisés/.test(b.body.text), 'no AC bed free: not offered');
  assert.deepStrictEqual(b.action.buttons.map(x => x.reply.title), ['Lit Tree House', 'Je reste ici']);
  // nothing free at all: still told it is lively (owner 19/12), with "Got it"
  const e2 = env0(); e2.props.RB_LIVE = 'yes';
  guest(e2, '102', 'Fred Boat', 'Flying Boat', 30 * MIN);
  e2.ctx.RB_tick();
  const b2 = e2.sent[0].b.interactive;
  assert.match(b2.body.text, /heart of the hostel, so it's lively.*quieter nights, just tell us/s);
  assert.ok(!/Tree House|air-conditioned/.test(b2.body.text));
  assert.deepStrictEqual(b2.action.buttons.map(x => x.reply.title), ['Got it 👍']);
  // a Tree House guest with no AC bed free: nothing
  const e3 = env0(); e3.props.RB_LIVE = 'yes';
  guest(e3, '101', 'Tina Tree', 'Tree House', 30 * MIN);
  assert.strictEqual(e3.ctx.RB_tick(), 'Nothing to send');
});

test('Bird Nest: the poem always; a free double with AC: + per night and the total', () => {
  // the nest: 3 nights for 360 000 (120 000 a night); the double: 750 000 for the 3 nights (250 000 a night)
  const env = env0({ rooms: { '353330': { avail: 1, price: 750000 } }, charges: 360000 }); env.props.RB_LIVE = 'yes';
  guest(env, '103', 'Nora Nest', 'Bird Nest', 30 * MIN);
  env.ctx.RB_tick();
  const b = env.sent[0].b.interactive;
  assert.match(b.body.text, /little attic in the trees.*wake you up early.*toilets are a little walk away/s);
  assert.match(b.body.text, /\+130,000 IDR per night \(750,000 IDR for your 3 nights\)/);
  assert.deepStrictEqual(b.action.buttons.map(x => x.reply.title), ['Show me the double', 'I love my nest 🪺']);
  assert.strictEqual(log(env)[0][7], 'up:353330:130000');
  const e2 = env0(); e2.props.RB_LIVE = 'yes';
  guest(e2, '103', 'Nora Nest', 'Bird Nest', 30 * MIN);
  e2.ctx.RB_tick();
  assert.ok(!/double/.test(e2.sent[0].b.interactive.body.text), 'no double free: the poem alone');
  assert.deepStrictEqual(e2.sent[0].b.interactive.action.buttons.map(x => x.reply.title), ['I love my nest 🪺']);
});

test('volunteers, staff and house guests get nothing; refused by WhatsApp = "failed" for the desk', () => {
  const env = env0({ rooms: { '460594': { avail: 1, price: 1 } } }); env.props.RB_LIVE = 'yes';
  guest(env, '101', 'Tina Tree', 'Tree House', 30 * MIN, '+33611111111', 'en', 'Volunteer');
  assert.strictEqual(env.ctx.RB_tick(), 'Nothing to send');
  guest(env, '101', 'Tina Tree', 'Tree House', 30 * MIN, '+33699999999');
  assert.match(env.ctx.RB_tick(), /101: FAILED Re-engagement message/);
  assert.deepStrictEqual([log(env)[0][8], log(env)[0][13]], ['failed', 'Re-engagement message']);
});

test('the tap: the robot passes the id, the answer is written once, the thanks in the guest language; the desk sees it and ticks Done', () => {
  const env = env0({ rooms: { '460594': { avail: 1, price: 1 }, '460595': { avail: 1, price: 1 } } }); env.props.RB_LIVE = 'yes';
  guest(env, '102', 'Fred Boat', 'Flying Boat', 30 * MIN, '+33611111111', 'fr');
  env.ctx.RB_tick();
  const ids = env.sent[0].b.interactive.action.buttons.map(x => x.reply.id);
  assert.deepStrictEqual(ids.map(i => i.split('.')[2]), ['ac', 'tree', 'stay']);
  assert.strictEqual(env.call({ action: 'rb_wa_answer', secret: 'nope', payload: ids[1] }).error, 'forbidden');
  assert.strictEqual(env.call({ action: 'rb_wa_answer', secret: 'gs', payload: ids[1].replace(/\.[a-f0-9]{16}$/, '.' + 'a'.repeat(16)) }).error, 'bad_link');
  const a = env.call({ action: 'rb_wa_answer', secret: 'gs', payload: ids[1] });
  assert.deepStrictEqual([a.answer, a.lang], ['tree', 'fr']); assert.match(a.reply, /on vous installe dans la Tree House/);
  env.call({ action: 'rb_wa_answer', secret: 'gs', payload: ids[0] });
  assert.strictEqual(log(env)[0][9], 'tree', 'the first tap counts');
  const token = login(env, 'ayu');
  let d = env.call({ action: 'rb_list', token });
  assert.deepStrictEqual([d.live, d.list.length, d.list[0].guest, d.list[0].label, d.list[0].todo], [true, 1, 'Fred Boat', 'wants the Tree House', true]);
  env.call({ action: 'rb_done', token, row: d.list[0].row });
  d = env.call({ action: 'rb_list', token });
  assert.deepStrictEqual([d.list[0].todo, d.list[0].doneBy], [false, 'Ayu']);
  assert.strictEqual(env.call({ action: 'rb_list', token: login(env, 'gear1') }).error, 'forbidden', 'not for the gear phones');
});

test('at the desk (owner 19/12): starting the check-in of a Flying Boat / Tree House shows what to offer; "told" is noted and the WhatsApp still goes', () => {
  const env = env0({ rooms: { '460595': { avail: 1, price: 1 }, '460592': { avail: 2, price: 1 }, '460593': { avail: 0, price: 1 } } });
  const token = login(env, 'ayu');
  let o = env.call({ action: 'rb_desk_offer', token, bookId: '102' });
  assert.deepStrictEqual([o.show, o.kind, o.room, o.ac, o.tree, o.price, o.nights], [true, 'flying_boat', 'Flying Boat', ['Bola Bola'], true, 30000, 3]);
  o = env.call({ action: 'rb_desk_offer', token, bookId: '101' });
  assert.deepStrictEqual([o.kind, o.tree], ['tree_house', false], 'no Tree House offer to a Tree House guest');
  assert.strictEqual(env.call({ action: 'rb_desk_offer', token, bookId: '105' }).show, false, 'an AC room: nothing');
  assert.strictEqual(env.call({ action: 'rb_desk_offer', token: login(env, 'gear1'), bookId: '102' }).error, 'forbidden');
  env.call({ action: 'rb_desk_told', token, bookId: '102', guest: 'Fred Boat', room: 'Flying Boat', offers: 'tree ac' });
  assert.deepStrictEqual([log(env)[0][8], log(env)[0][11]], ['desk', 'Ayu']);
  assert.strictEqual(env.call({ action: 'rb_list', token }).list.length, 0, 'not in the WhatsApp list');
  env.props.RB_LIVE = 'yes';
  guest(env, '102', 'Fred Boat', 'Flying Boat', 30 * MIN);
  assert.match(env.ctx.RB_tick(), /102: sent flying_boat/, 'told at the desk: the WhatsApp still goes 20 min later');
});

test('owner 28/12: the women-only dorms (+40 000) are offered too; alone, or after the mixed AC beds; the answer and the desk say the right price', () => {
  const env = env0({ rooms: { '353054': { avail: 1, price: 510000 } } }); env.props.RB_LIVE = 'yes';
  guest(env, '101', 'Tina Tree', 'Tree House', 25 * MIN);
  env.ctx.RB_tick();
  let m = env.sent[0].b.interactive;
  assert.match(m.body.text, /air-conditioned beds in our women-only dorm, for 40,000 IDR per night more/);
  assert.ok(!/30,000/.test(m.body.text));
  assert.deepStrictEqual(m.action.buttons.map(b => b.reply.title), ['AC bed please', "I'm happy here"]);
  const a = env.call({ action: 'rb_wa_answer', secret: 'gs', payload: m.action.buttons[0].reply.id });
  assert.match(a.reply, /AC bed \(40,000 IDR per night\)/);
  const list = env.call({ action: 'rb_list', token: login(env, 'ayu') }).list;
  assert.strictEqual(list[0].label, 'wants an AC bed in the women-only dorm (+40 000 / night)');
  // both free: the mixed AC beds first, then the women-only dorm
  const env2 = env0({ rooms: { '460592': { avail: 1, price: 480000 }, '353328': { avail: 2, price: 510000 } } }); env2.props.RB_LIVE = 'yes';
  guest(env2, '102', 'Fred Boat', 'Flying Boat', 25 * MIN, '+33622222222', 'fr');
  env2.ctx.RB_tick();
  m = env2.sent[0].b.interactive;
  assert.match(m.body.text, /lits climatisés.*30,000 IDR de plus par nuit\. Pour les femmes : un lit dans notre dortoir réservé aux femmes \(climatisé aussi\) coûte 40,000 IDR de plus par nuit/s);
  const a2 = env2.call({ action: 'rb_wa_answer', secret: 'gs', payload: m.action.buttons[0].reply.id });
  assert.match(a2.reply, /30,000 \/ 40,000 IDR par nuit/);
  // at the desk, the check-in of a Flying Boat guest shows the women-only dorm too
  const o = env2.call({ action: 'rb_desk_offer', token: login(env2, 'ayu'), bookId: '102' });
  assert.deepStrictEqual([o.ac, o.women, o.womenPrice], [['Bola Bola'], ['Gd Ma Female Dorm'], 40000]);
});
