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
      { bookId: '800070', name: 'Kate Moreno', room: 'Bola Bola', arrival: Y, departure: IN4, guests: 2, channel: 'Booking.com' }, // yesterday, 1 of 2 checked in (owner 28/12)
      { bookId: '800060', name: 'Vanessa Sierra', room: 'Flying Boat', arrival: TM, departure: IN4, guests: 1, channel: 'Booking.com' },
    ],
    house: () => [
      { bookId: '800003', name: 'Clara Moreau', room: DBL, roomId: '353330', unitId: '1', kind: 'departure', arrival: Y, departure: T, guests: 2, phone: '' },
      { bookId: '800004', name: 'Lucy anne harper', room: 'Single Room', roomId: '353950', unitId: '1', kind: 'departure', arrival: Y, departure: T, guests: 1, phone: '' },
      { bookId: '800030', name: 'Holly Parker', room: 'White House', roomId: '460597', unitId: '2', kind: 'departure', arrival: AGO3, departure: T, guests: 2, phone: '' },
      { bookId: '800090', name: 'Nina Ghost', room: 'White House', roomId: '460597', unitId: '1', kind: 'departure', arrival: AGO3, departure: T, guests: 1, phone: '' }, // paid, never came (owner 02/01/2027)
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
  ci('800070', 'Kate Moreno', 'Kate Moreno', 'Bola Bola', Y, IN4, 'P7');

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
    require('./ci-menu')(desk);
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
    const text = sel => desk.locator(sel).innerText();
    const arriving = await text('.ci .ciblk.arr'), leaving = await text('.ci .ciblk.dep'), all = await text('.ci');
    assert.match(arriving, /Greta Lindqvist/);
    assert.doesNotMatch(arriving, /Clara|tomas|Lucy|Marco|Vanessa/, 'only the booking of today is under Arriving today');
    assert.match(arriving, /Arriving today\s*1 to do/);
    step('Arriving today (left): Greta only — not the extension, not the guest of yesterday, not the room change — "1 to do"');
    assert.match(leaving, /Clara Moreau/); assert.match(leaving, /Lucy anne harper/); assert.match(leaving, /Holly Parker/);
    assert.doesNotMatch(leaving, /tomas|Jonas/);
    assert.match(leaving, /Leaving today\s*4 to do/);
    const box = s => desk.locator(s).boundingBox();
    const [ba, bd] = [await box('.ci .ciblk.arr'), await box('.ci .ciblk.dep')];
    assert.ok(bd.x > ba.x + ba.width - 2 && Math.abs(bd.y - ba.y) < 2, 'arrivals on the left, departures on the right, side by side');
    step('Leaving today (right, beside the arrivals): Clara, Lucy, Holly, Nina — "4 to do"');
    assert.doesNotMatch(all, /Arrived yesterday/, 'no "Arrived yesterday" anywhere');
    assert.doesNotMatch(all, /Marco Bianchi|Vanessa Sierra|Jonas Weber/, 'the other lists show their title only');
    const titles = await desk.locator('details.cifold > summary').allInnerTexts();
    const t = s => titles.map(x => x.replace(/\s+/g, ' ').trim()).find(x => x.startsWith(s));
    assert.strictEqual(t('Arrived before today'), 'Arrived before today 2 check-ins to do');
    assert.strictEqual(t('Arriving tomorrow'), 'Arriving tomorrow 1');
    assert.strictEqual(t('Staying'), 'Staying · room cleaning 2');
    assert.ok(t('Guest without a booking'), 'walk-in / volunteer form folded too');
    assert.strictEqual(await desk.locator('details.cifold[open]').count(), 0, 'every other list is folded');
    step('the other lists are tiles with their count: Arrived before today (2 check-ins to do: Marco, and the 2nd person of Kate) · Arriving tomorrow (1) · Staying (2) · Staff phones · Guest without a booking');
    await desk.screenshot({ path: shots + '/checkin-day-folded.png', fullPage: true });

    // one line per guest: the main button shows, the rare actions are behind "⋯"
    const clara = desk.locator('.ci .ciblk.dep li', { hasText: 'Clara Moreau' });
    assert.ok(await clara.locator('[data-hk="out"]').isVisible(), 'Out is on the line');
    assert.strictEqual(await clara.locator('[data-ex]').isVisible(), false, 'Extend is behind ⋯');
    await clara.locator('.cimore > summary').click();
    assert.ok(await clara.locator('[data-ex]').isVisible() && await clara.locator('[data-mv]').isVisible(), '⋯ shows Extend and Change room');
    await desk.screenshot({ path: shots + '/checkin-day-menu.png', fullPage: true });
    await desk.evaluate(() => { document.querySelector('#refreshBtn').onclick(); }); // the screen is read again and redrawn, with no tap
    await desk.waitForTimeout(1500); await desk.waitForSelector('.ci .ciblk.dep [data-hk="out"]');
    assert.ok(await clara.locator('[data-ex]').isVisible(), '⋯ stays open when the screen is redrawn under it');
    await desk.locator('.ci .ciblk.dep li', { hasText: 'Holly Parker' }).locator('.cimore > summary').click();
    await clara.locator('[data-ex]').waitFor({ state: 'hidden', timeout: 5000 }); // opening another ⋯ closes the first
    assert.strictEqual(await desk.locator('.ci details.cimore[open]').count(), 1);
    await desk.click('.ci .cihead h2');
    await desk.waitForFunction(() => !document.querySelector('.ci details.cimore[open]'), null, { timeout: 5000 }); // a tap elsewhere closes ⋯
    step('⋯ on a line: Extend and Change room; one open at a time, closed by a tap elsewhere');

    // Out: the line goes grey to the bottom of the column, the title counts
    await clara.locator('[data-hk="out"]').click();
    await desk.waitForSelector('.ci .ciblk.dep li.done');
    const dep2 = await text('.ci .ciblk.dep');
    assert.match(dep2, /Leaving today\s*3 to do · 1 done/);
    assert.match(dep2, /Holly Parker[\s\S]*LEFT · 1[\s\S]*Clara Moreau[\s\S]*✓ Out/i, 'Clara is under "Left", below the guests still to go');
    await desk.locator('.ci .ciblk.dep li.done [data-undo]').click();
    await desk.waitForSelector('.ci .ciblk.dep li.done', { state: 'detached' });
    assert.match(await text('.ci .ciblk.dep'), /Leaving today\s*4 to do/);
    step('Out: the guest goes under "Left · 1" at the bottom, the title says "3 to do · 1 done"; Undo puts the line back');

    // owner 02/01/2027: never checked in → "Never checked in", Stayed · Out / Never came
    const nina = desk.locator('.ci .ciblk.dep li', { hasText: 'Nina Ghost' });
    assert.match(await nina.innerText(), /Never checked in[\s\S]*Stayed · Out[\s\S]*Never came/);
    assert.strictEqual(await desk.locator('.ci .ciblk.dep li', { hasText: 'Holly Parker' }).locator('text=Never checked in').count(), 0, 'checked in: the usual Out');
    await nina.locator('[data-hk="noshow"]').first().click();
    await desk.waitForSelector('.ci .ciblk.dep li.done');
    assert.match(await text('.ci .ciblk.dep'), /Nina Ghost[\s\S]*✓ Never came/);
    await desk.screenshot({ path: shots + '/checkinday-never-came.png' });
    await desk.locator('.ci .ciblk.dep li.done [data-undo]').click();
    await desk.waitForSelector('.ci .ciblk.dep li.done', { state: 'detached' });
    step('never checked in: "Never checked in" with Stayed · Out / Never came; Never came puts the line under Left ("✓ Never came"), Undo brings it back');

    await desk.locator('details.cifold[data-fold="late"] > summary').click();
    await desk.waitForSelector('[data-book="800050"]', { state: 'visible' });
    assert.match(await desk.locator('details.cifold[data-fold="late"]').innerText(), /Marco Bianchi[\s\S]*Arrived \d+\/\d+ · no check-in yet/);
    const late = await desk.locator('details.cifold[data-fold="late"]').innerText();
    assert.match(late, /Kate Moreno[\s\S]*Arrived \d+\/\d+ · 1 of 2 checked in · 1 more to check in/);
    assert.doesNotMatch(late, /not done|not complete/, 'somebody is in: never "not done"');
    const [bl, bc] = [await box('details.cifold[data-fold="late"]'), await box('.ci .cifolds')];
    assert.ok(Math.abs(bl.width - bc.width) < 2, 'an open tile takes the whole width');
    await desk.locator('details.cifold[data-fold="staying"] > summary').click();
    await desk.waitForSelector('[data-ex="800010"]', { state: 'visible' });
    assert.match(await desk.locator('details.cifold[data-fold="staying"]').innerText(), /tomas[\s\S]*Jonas Weber|Jonas Weber[\s\S]*tomas/);
    step('a tap on a tile opens it over the whole width: Marco (arrived yesterday, no check-in yet); tomas and Jonas under Staying');
    await desk.waitForTimeout(400); // the arrows have turned
    await desk.screenshot({ path: shots + '/checkin-day-open.png', fullPage: true });

    // a narrow screen: one column, arrivals first
    await desk.setViewportSize({ width: 700, height: 1000 });
    const [na, nd] = [await box('.ci .ciblk.arr'), await box('.ci .ciblk.dep')];
    assert.ok(nd.y > na.y + na.height - 2 && Math.abs(nd.x - na.x) < 2, 'narrow screen: departures under the arrivals');
    assert.strictEqual(await desk.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'nothing sticks out sideways');
    step('narrow screen (700 px): one column, arrivals first, nothing sticks out');
    assert.deepStrictEqual(errors, []);
    console.log('e2e-checkinday: all good');
  } catch (e) { console.error('FAILED:', e.message, errors); process.exitCode = 1; } finally { await browser.close(); srv.server.close(); }
})();
