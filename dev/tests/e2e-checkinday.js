// End-to-end (owner 15/12): the Check-in tab on a real kind of day (modelled on 14/12, invented names). Only "Arriving today" and
// "Leaving today" are open; every other list is a title with an arrow. A guest who arrived yesterday and is checked
// in (tomas), an extension of an extension (Clara) and a room change (Lucy) are NOT arrivals. Beds24 is faked.
// Run: node dev/tests/e2e-checkinday.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);
const DAY = 86400000;
const ymd = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
const T = ymd(Date.now()), Y = ymd(Date.now() - DAY), TM = ymd(Date.now() + DAY), AGO3 = ymd(Date.now() - 3 * DAY), AGO5 = ymd(Date.now() - 5 * DAY), IN4 = ymd(Date.now() + 4 * DAY);

(async () => {
  const srv = await start();
  const env = srv.env;
  env.ctx.CI_setup(); env.ctx.HK_setup && env.ctx.HK_setup();
  env.props.EX_LIVE = 'yes';
  const DBL = 'Double inside building';
  env.ctx.B24 = {
    // Beds24, yesterday → tomorrow
    arrivals: () => [
      { bookId: '800003', name: 'Clara Moreau', room: DBL, arrival: Y, departure: T, guests: 2, channel: '' },          // extension of an extension
      { bookId: '800010', name: 'tomas', room: DBL, arrival: Y, departure: TM, guests: 1, channel: '' },                       // arrived yesterday, checked in, a night added by hand
      { bookId: '800004', name: 'Lucy anne harper', room: 'Single Room', arrival: Y, departure: T, guests: 1, channel: '' }, // her own booking (room change)
      { bookId: '800020', name: 'Greta Lindqvist', room: 'Familly Rabbit Cave (female)', arrival: T, departure: TM, guests: 1, channel: 'Hostelworld' },
      { bookId: '800050', name: 'Marco Bianchi', room: 'Tree House', arrival: Y, departure: TM, guests: 1, channel: 'Booking.com' }, // yesterday, never checked in
      { bookId: '800060', name: 'Vanessa Sierra', room: 'Flying Boat', arrival: TM, departure: IN4, guests: 1, channel: 'Booking.com' },
    ],
    house: () => [
      { bookId: '800003', name: 'Clara Moreau', room: DBL, roomId: '353330', unitId: '1', kind: 'departure', arrival: Y, departure: T, guests: 2, phone: '' },
      { bookId: '800004', name: 'Lucy anne harper', room: 'Single Room', roomId: '353950', unitId: '1', kind: 'departure', arrival: Y, departure: T, guests: 1, phone: '' },
      { bookId: '800030', name: 'Holly Parker', room: 'White House', roomId: '460597', unitId: '2', kind: 'departure', arrival: AGO3, departure: T, guests: 2, phone: '' },
      { bookId: '800010', name: 'tomas', room: DBL, roomId: '353330', unitId: '2', kind: 'stay', arrival: Y, departure: TM, guests: 1, phone: '' },
      { bookId: '800040', name: 'Jonas Weber', room: 'White House', roomId: '460597', unitId: '1', kind: 'stay', arrival: AGO3, departure: IN4, guests: 1, phone: '+43 660 0000000' },
      { bookId: '800020', name: 'Greta Lindqvist', room: 'Familly Rabbit Cave (female)', roomId: '353054', unitId: '1', kind: 'arrival', arrival: T, departure: TM, guests: 1, phone: '' },
    ],
    units: () => [{ roomId: '353330', room: DBL, unitId: '1', unit: 'Passion' }, { roomId: '353330', room: DBL, unitId: '2', unit: 'Bamboo 1' },
      { roomId: '460597', room: 'White House', unitId: '1', unit: 'Bamboo 2' }, { roomId: '460597', room: 'White House', unitId: '2', unit: 'Rabbit Dream' },
      { roomId: '353950', room: 'Single Room', unitId: '1', unit: '1' }, { roomId: '353054', room: 'Familly Rabbit Cave (female)', unitId: '1', unit: 'Rabbit Cave 1' }],
    booking: () => null, roomNights: () => [],
  };
  const ci = (book, bookName, name, room, arr, dep, pid) => env.book['CI_Guests'].appendRow([new Date(), 'CI' + pid, book, bookName, name, room, arr, dep, '', 'X' + pid, 'ph', '', 'checked in', 'Ayu', new Date(), 'en', pid, '']);
  ci('800001', 'Clara Moreau', 'Clara Moreau', DBL, AGO5, T, 'P1');
  ci('800001', 'Clara Moreau', 'Lucy anne harper', DBL, AGO5, T, 'P2');
  ci('800010', 'tomas', 'tomas', DBL, Y, T, 'P3');
  ci('800040', 'Jonas Weber', 'Jonas Weber', 'White House', AGO3, IN4, 'P4');
  ci('800030', 'Holly Parker', 'Holly Parker', 'White House', AGO3, T, 'P5');
  ci('800030', 'Holly Parker', 'Sam Reilly', 'White House', AGO3, T, 'P6');

  [['353330', '1', DBL, 'Passion'], ['353330', '2', DBL, 'Bamboo 1'], ['460597', '1', 'White House', 'Bamboo 2'], ['460597', '2', 'White House', 'Rabbit Dream'],
    ['353054', '1', 'Familly Rabbit Cave (female)', 'Rabbit Cave 1']].forEach(u => env.book['Units'].appendRow(u.concat(['', ''])));
  // the extensions made at the desk the days before (as written by 34.Extend.gs)
  env.ctx.EXTEND.rootMap(); // creates EX_Log
  const old = new Date(Date.now() - 2 * DAY);
  env.book['EX_Log'].appendRow([old, 'reception', 'Ayu', '800001', '800002', 'Clara Moreau', DBL, 'Passion', AGO3, Y, 1, 297000, 'live']);
  env.book['EX_Log'].appendRow([old, 'reception', 'Ayu', '800002', '800003', 'Clara Moreau', DBL, 'Passion', Y, T, 1, 297000, 'live']);
  env.book['EX_Log'].appendRow([old, 'room change', 'Ayu', '800001', '800004', 'Lucy anne harper', 'Single Room', '', Y, T, 1, 131220, 'live']);
  const base = `http://localhost:${srv.port}/`;
  const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : fs.existsSync(MAC_CHROME) ? { executablePath: MAC_CHROME } : {});
  const errors = [];
  try {
    const desk = await (await browser.newContext({ viewport: { width: 1280, height: 1100 } })).newPage();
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
    await desk.waitForSelector('[data-book="800020"]');
    await desk.waitForSelector('text=Leaving today');
    const open = async () => desk.evaluate(() => { // the text really on the screen (a folded list shows its title only)
      const el = document.querySelector('.ci'); return el.innerText; });
    const txt = await open();
    const part = (from, to) => { const a = txt.indexOf(from), b = to ? txt.indexOf(to, a + 1) : txt.length; assert.ok(a >= 0, from + ' is on the screen'); return txt.slice(a, b < 0 ? txt.length : b); };
    const arriving = part('Arriving today', 'Leaving today');
    assert.match(arriving, /Greta Lindqvist/);
    assert.doesNotMatch(arriving, /Clara|tomas|Lucy|Marco|Vanessa/, 'only the booking of today is under Arriving today');
    step('Arriving today: Greta only (not the extension, not the guest of yesterday, not the room change)');
    const leaving = part('Leaving today', 'Arrived before today');
    assert.match(leaving, /Clara Moreau/); assert.match(leaving, /Lucy anne harper/); assert.match(leaving, /Holly Parker/);
    assert.doesNotMatch(leaving, /tomas|Jonas/);
    step('Leaving today: Clara, Lucy, Holly — open, right under the arrivals');
    assert.doesNotMatch(txt, /Arrived yesterday/, 'no "Arrived yesterday" anywhere');
    const rest = part('Arrived before today');
    assert.doesNotMatch(rest, /Marco Bianchi|Vanessa Sierra|Jonas Weber|Start check-in/, 'the other lists show their title only');
    const titles = await desk.locator('details.cifold > summary').allInnerTexts();
    const t = s => titles.map(x => x.replace(/\s+/g, ' ').trim()).find(x => x.startsWith(s));
    assert.strictEqual(t('Arrived before today'), 'Arrived before today · check-in not done 1 check-in to do');
    assert.strictEqual(t('Arriving tomorrow'), 'Arriving tomorrow 1');
    assert.strictEqual(t('Staying'), 'Staying · room cleaning 2');
    assert.ok(t('Guest without a booking'), 'walk-in / volunteer form folded too');
    assert.strictEqual(await desk.locator('details.cifold[open]').count(), 0, 'every other list is folded');
    step('folded with their count: Arrived before today (1, check-in to do) · Arriving tomorrow (1) · Staying (2) · Staff phones · Guest without a booking');
    await desk.screenshot({ path: shots + '/checkin-day-folded.png', fullPage: true });

    await desk.locator('details.cifold[data-fold="late"] > summary').click();
    await desk.waitForSelector('[data-book="800050"]', { state: 'visible' });
    assert.match(await desk.locator('details.cifold[data-fold="late"]').innerText(), /Marco Bianchi[\s\S]*Arrived \d+\/\d+ · no check-in yet/);
    await desk.locator('details.cifold[data-fold="staying"] > summary').click();
    await desk.waitForSelector('[data-ex="800010"]', { state: 'visible' });
    assert.match(await desk.locator('details.cifold[data-fold="staying"]').innerText(), /tomas[\s\S]*Jonas Weber|Jonas Weber[\s\S]*tomas/);
    step('a tap on a title opens it: Marco (arrived yesterday, no check-in yet); tomas and Jonas under Staying');
    await desk.waitForTimeout(400); // the arrows have turned
    await desk.screenshot({ path: shots + '/checkin-day-open.png', fullPage: true });
    await desk.locator('details.cifold[data-fold="late"] > summary').screenshot({ path: shots + '/checkin-day-arrow.png' });
    assert.deepStrictEqual(errors, []);
    console.log('e2e-checkinday: all good');
  } catch (e) { console.error('FAILED:', e.message, errors); process.exitCode = 1; } finally { await browser.close(); srv.server.close(); }
})();
