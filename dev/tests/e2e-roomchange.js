// End-to-end (owner 13/12): two people in a double, one of them changes room from the desk (Check-in tab,
// "Change room (1 person)"): the person is picked among the people checked in, a free room is chosen, a new Beds24
// booking is made for that person and the check-in row follows it (no new check-in). Beds24 is faked.
// Run: node dev/tests/e2e-roomchange.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);
const DAY = 86400000;
const ymd = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
const TODAY = ymd(Date.now()), AGO2 = ymd(Date.now() - 2 * DAY), DEP = ymd(Date.now() + 3 * DAY);

(async () => {
  const srv = await start();
  const env = srv.env;
  env.ctx.CI_setup(); env.ctx.HK_setup && env.ctx.HK_setup();
  env.props.EX_LIVE = 'yes';
  const YEST = ymd(Date.now() - DAY), TOMORROW = ymd(Date.now() + DAY);
  const db0 = { '300': [{ type: '8', qty: '1', price: '1200000', description: 'Double inside building Friday' }] };
  const db = { '500': { bookId: '500', propId: '160163', roomId: '353330', unitId: '2', firstNight: AGO2, lastNight: YEST, numAdult: 2,
    guestFirstName: 'Natasha', guestName: 'Screpante', guestEmail: 'n@x.com', status: '1' }, '300': { bookId: '300', propId: '160163', roomId: '353330', unitId: '1', firstNight: AGO2, lastNight: ymd(Date.now() + 2 * DAY), numAdult: 2,
    guestFirstName: 'Tom', guestName: 'Berg', guestEmail: 't@x.com', guestCountry: 'SE', status: '1' } };
  const created = [];
  env.ctx.B24 = {
    house: () => [{ bookId: '500', name: 'Natasha Screpante', room: 'Double inside building', roomId: '353330', unitId: '2', kind: 'departure', arrival: AGO2, departure: TODAY, guests: 2, phone: '' },
      { bookId: '300', name: 'Tom Berg', room: 'Double inside building', roomId: '353330', unitId: '1', kind: (env.short || []).length ? 'departure' : 'stay', arrival: AGO2, departure: (env.short || []).length ? TODAY : DEP, guests: 2, phone: '+46700000000' }]
      // the bookings made here show up in Beds24 as arrivals of today
      .concat(created.filter(f => f.firstNight === TODAY).map(f => ({ bookId: String(9001 + created.indexOf(f)), name: (f.guestFirstName + ' ' + f.guestName).trim(), room: 'Tree House', roomId: f.roomId, unitId: '1',
        kind: 'arrival', arrival: TODAY, departure: ymd(Date.parse(f.lastNight + 'T04:00:00Z') + DAY), guests: Number(f.numAdult), phone: '' }))),
    units: () => [{ roomId: '353330', room: 'Double inside building', unitId: '1', unit: 'Passion' }, { roomId: '460595', room: 'Tree House', unitId: '1', unit: '1' },
      { roomId: '353328', room: 'Gd Ma Female Dorm', unitId: '1', unit: 'Gd mother 1' }],
    arrivals: () => [],
    booking: id => (db[id] ? JSON.parse(JSON.stringify(Object.assign({ invoice: db0[id] || [] }, db[id]))) : null),
    roomNights: () => [],
    offer: () => ({ rooms: { '460595': { avail: 3, price: 351000 }, '353328': { avail: 1, price: 450000 }, '353330': { avail: 0, price: 900000 } }, raw: {} }),
    create: f => { created.push(f); const id = String(9000 + created.length); db[id] = { ...f, bookId: id, propId: '160163', status: '1', unitId: '1' }; return id; },
    charges: () => 351000, addCharge: (id, d, a) => { (env.added = env.added || []).push({ id, d, a }); },
    shorten: (id, lastNight) => { (env.short = env.short || []).push({ id, lastNight }); db[id].lastNight = lastNight; return JSON.parse(JSON.stringify(Object.assign({ invoice: db0[id] || [] }, db[id]))); },
    moveRoom: (id, roomId, unitId) => { (env.movedAll = env.movedAll || []).push({ id, roomId }); db[id].roomId = roomId; return { roomId, unitId }; },
  };
  // Tom and Sara were checked in together on booking 300
  const row = (pid, name) => [new Date(), 'CI1', '300', 'Tom Berg', name, 'Double inside building', AGO2, DEP, '', 'X' + pid, 'ph', '', 'checked in', 'Ayu', new Date(), 'en', pid, ''];
  env.book['CI_Guests'].appendRow(row('P1', 'Tom Berg'));
  env.book['CI_Guests'].appendRow(row('P2', 'Sara Nilsson'));
  // Natasha and Nina leave today (booking 500); Nina stays on alone in another room (owner 13/12)
  env.book['CI_Guests'].appendRow([new Date(), 'CI2', '500', 'Natasha Screpante', 'Natasha Screpante', 'Double inside building', AGO2, TODAY, '', 'N1', 'ph', '', 'checked in', 'Ayu', new Date(), 'en', 'P5', '']);
  env.book['CI_Guests'].appendRow([new Date(), 'CI2', '500', 'Natasha Screpante', 'Nina Serena Downes', 'Double inside building', AGO2, TODAY, '', 'N2', 'ph', '', 'checked in', 'Ayu', new Date(), 'en', 'P6', '']);

  const base = `http://localhost:${srv.port}/`;
  const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : fs.existsSync(MAC_CHROME) ? { executablePath: MAC_CHROME } : {});
  const errors = [];
  try {
    const desk = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    require('./ci-menu')(desk); await desk.addInitScript(() => localStorage.setItem('rt_ci_open_all', '1')); // Check-in lists all open (folded since owner 15/12; the folds are tested in e2e-staycleaning.js)
    desk.on('pageerror', e => errors.push('desk: ' + e.message));
    desk.on('dialog', d => d.accept());
    await desk.goto(base);
    await desk.fill('#u', 'boss'); await desk.fill('#p', 'boss123'); await desk.check('#reg'); await desk.click('button.primary'); await desk.click('button.primary');
    await desk.waitForSelector('#openForm');
    await desk.click('#logout');
    await desk.click('[data-user="ayu"]'); await desk.fill('#p', 'ayu123'); await desk.click('button.primary');
    await desk.fill('#cash', '1387750'); await desk.click('#openForm button.primary');
    await desk.waitForSelector('.sell');
    await desk.click('[data-tab="checkin"]');
    await desk.waitForSelector('[data-mv="300"]');
    assert.match(await desk.textContent('.ci'), /Natasha Screpante\s*with Nina Serena Downes/, 'the people checked in show on the line');
    assert.match(await desk.textContent('.ci'), /Tom Berg · with Sara Nilsson/);
    // tap Sara's name: Change room for her alone, from tonight by default; the first night can be any day up to the end of the stay
    await desk.click('[data-mvname="Sara Nilsson"]');
    await desk.waitForSelector('input[name=mvch]');
    assert.match(await desk.textContent('.ciex'), /^Change room/);
    assert.deepStrictEqual([await desk.inputValue('#mvFirst'), await desk.inputValue('#mvUntil')], [TODAY, DEP]);
    assert.match(await desk.textContent('.ciex'), /from tonight/);
    await desk.fill('#mvFirst', DEP); await desk.dispatchEvent('#mvFirst', 'change');
    await desk.waitForSelector('text=an extension alone');
    assert.strictEqual(await desk.inputValue('#mvUntil'), ymd(Date.now() + 4 * DAY));
    await desk.screenshot({ path: shots + '/roomchange-0.png' });
    await desk.click('[data-mvclose]');
    // Extend on a booking with two people offers "Sara alone": the same panel, from the end of the stay
    await desk.click('[data-ex="300"]');
    await desk.click('[data-exone="Sara Nilsson"]');
    await desk.waitForSelector('text=an extension alone');
    await desk.click('[data-mvclose]');
    step('a name opens Change room for that person from tonight; the first night can be chosen; Extend offers "alone"');
    await desk.click('[data-mv="300"]');
    await desk.waitForSelector('text=1. Who?');
    assert.match(await desk.textContent('.ciex'), /Tom Berg.*Sara Nilsson/s);
    step('the desk sees the two people checked in on the booking');
    await desk.click('[data-mvp="P2"]');
    await desk.waitForSelector('input[name=mvch]');
    const txt = await desk.textContent('.ciex');
    assert.match(txt, /Tree House/); assert.match(txt, /women only/); assert.doesNotMatch(txt, /Rp 900/);
    assert.strictEqual(await desk.$eval('[data-mvgo]', b => b.disabled), true, 'the room is chosen by hand');
    await desk.check('input[name=mvch][value="room460595"]');
    await desk.waitForSelector('text=Move Sara Nilsson to Tree House');
    await desk.screenshot({ path: shots + '/roomchange-1.png' });
    step('Sara picked, free rooms listed with their price, Tree House chosen');
    await desk.click('[data-mvgo]');
    await desk.waitForSelector('text=Booked in Beds24 (booking 9001)');
    assert.deepStrictEqual([created[0].roomId, created[0].guestFirstName, created[0].guestName, created[0].numAdult, created[0].firstNight], ['460595', 'Sara', 'Nilsson', '1', TODAY]);
    assert.match(created[0].notes, /Already checked in/);
    const ci = env.book['CI_Guests'].data;
    assert.deepStrictEqual([String(ci[1][2]), String(ci[2][2]), ci[2][5]], ['300', '9001', 'Tree House']);
    await desk.click('[data-mvclose]');
    const after = await desk.textContent('.ci');
    assert.match(after, /Changing room today/); assert.match(after, /Sara Nilsson · Double inside building.*\(with Tom Berg\) → Tree House/s);
    assert.doesNotMatch(after, /Tom Berg · with Sara/, 'Sara is on her own line only');
    assert.doesNotMatch(after, /Other extensions and room changes/);
    await desk.screenshot({ path: shots + '/roomchange-2.png' });
    step('booked for Sara alone, her check-in follows the new booking, Tom stays on 300');
    // Tom is alone on his booking now: the whole booking moves (Everyone), with the new price
    await desk.click('[data-mv="300"]');
    await desk.waitForSelector('text=1. Who?');
    await desk.click('[data-mvp="all"]');
    await desk.waitForSelector('input[name=mvch]');
    assert.match(await desk.textContent('.ciex'), /The whole booking moves from tonight/);
    await desk.check('input[name=mvch][value="room460595"]');
    await desk.waitForSelector('text=4. Price:');
    await desk.check('input[name=mvprice][value="new"]');
    await desk.waitForSelector('text=Move the whole booking to Tree House');
    await desk.screenshot({ path: shots + '/roomchange-4.png' });
    await desk.click('[data-mvgo]');
    await desk.waitForSelector('text=Done in Beds24');
    assert.deepStrictEqual(env.short, [{ id: '300', lastNight: ymd(Date.now() - DAY) }]);
    const nb = created[created.length - 1];
    assert.deepStrictEqual([nb.roomId, nb.firstNight, nb.guestName], ['460595', TODAY, 'Berg']);
    assert.match(await desk.textContent('.ciex'), /Booking 300 now ends today/);
    step('Tom alone: Everyone ends booking 300 tonight and books him in Tree House from tonight, new price');
    // the day the booking ends: from "Leaving today", Nina stays on alone in Tree House for 2 nights
    await desk.click('[data-mvclose]');
    await desk.click('[data-mv="500"]');
    await desk.waitForSelector('text=1. Who?');
    assert.match(await desk.textContent('.ciex'), /leaves today/);
    await desk.click('[data-mvp="P6"]');
    await desk.waitForSelector('input[name=mvch]');
    assert.strictEqual(await desk.inputValue('#mvUntil'), TOMORROW, 'by default one night');
    await desk.fill('#mvUntil', ymd(Date.now() + 2 * DAY)); await desk.dispatchEvent('#mvUntil', 'change');
    await desk.waitForSelector('text=(2 nights)');
    await desk.check('input[name=mvch][value="room460595"]');
    await desk.waitForSelector('text=Move Nina Serena Downes to Tree House');
    await desk.screenshot({ path: shots + '/roomchange-3.png' });
    await desk.click('[data-mvgo]');
    await desk.waitForSelector('text=Booked in Beds24 (booking 9003)');
    const nina = created[created.length - 1];
    assert.deepStrictEqual([nina.guestFirstName, nina.guestName, nina.firstNight, nina.lastNight], ['Nina Serena', 'Downes', TODAY, TOMORROW]);
    step('leaving today: Nina stays on alone 2 nights in Tree House, full passport name, no new check-in');
    await desk.click('[data-mvclose]');
    await desk.waitForSelector('text=Changing room today');
    const end = await desk.textContent('.ci');
    assert.match(end, /Nina Serena Downes · Double inside building.*\(with Natasha Screpante\) → Tree House/s);
    assert.match(end, /Tom Berg · Double inside building.*→ Tree House/s);
    assert.match(end, /Old room empty/);
    assert.doesNotMatch(end, /Natasha Screpante\s*with Nina/, 'Nina is not counted with Natasha any more');
    await desk.screenshot({ path: shots + '/roomchange-5.png', fullPage: true });
    step('one line per person: three room changes of today, nobody listed twice');
    assert.deepStrictEqual(errors, []);
    console.log('e2e-roomchange: all good');
  } catch (e) {
    console.error('FAILED:', e.message, errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    srv.server.close();
  }
})();
