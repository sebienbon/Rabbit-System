// End-to-end (owner 01/12): extend a stay from the desk (Check-in tab, "Extend") and from the guest's phone
// (extend.html, recognised by its check-in key); an unknown phone is sent to the reception. Beds24 is faked.
// Run: node dev/tests/e2e-extend.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);
const DAY = 86400000;
const ymd = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
const TODAY = ymd(Date.now()), TOMORROW = ymd(Date.now() + DAY), AGO2 = ymd(Date.now() - 2 * DAY);
const KEY = 'c'.repeat(64);

(async () => {
  const srv = await start();
  const env = srv.env;
  env.ctx.CI_setup(); env.ctx.HK_setup && env.ctx.HK_setup();
  env.props.EX_LIVE = 'yes';
  const db = {
    '200': { bookId: '200', propId: '160163', roomId: '460592', unitId: '2', firstNight: AGO2, lastNight: TODAY, numAdult: 1, guestFirstName: 'Ana', guestName: 'Lopez', guestEmail: 'ana@x.com', status: '1' },
    '300': { bookId: '300', propId: '160163', roomId: '353330', unitId: '1', firstNight: AGO2, lastNight: ymd(Date.now() + 2 * DAY), numAdult: 1, guestFirstName: 'Tom', guestName: 'Berg', guestEmail: 't@x.com', status: '1' },
  };
  const created = [];
  const units = [{ roomId: '460592', room: 'Bola Bola', unitId: '2', unit: '2' }, { roomId: '353330', room: 'Double inside building', unitId: '1', unit: 'Passion' },
    { roomId: '460595', room: 'Tree House', unitId: '1', unit: '1' }];
  env.ctx.B24 = {
    house: () => [
      { bookId: '200', name: 'Ana Lopez', room: 'Bola Bola', roomId: '460592', unitId: '2', kind: 'departure', arrival: AGO2, departure: TOMORROW, guests: 1, phone: '' },
      { bookId: '300', name: 'Tom Berg', room: 'Double inside building', roomId: '353330', unitId: '1', kind: 'stay', arrival: AGO2, departure: ymd(Date.now() + 3 * DAY), guests: 1, phone: '+33612345678' },
    ].map(x => ({ ...x, kind: x.bookId === '200' ? 'stay' : x.kind })),
    units: () => units, arrivals: () => [],
    booking: id => (db[id] ? JSON.parse(JSON.stringify(db[id])) : null),
    // Passion (Double) is taken after Tom's stay: he is offered the other rooms
    roomNights: (roomId, f, l) => (roomId === '353330' ? [{ bookId: '999', unitId: '1', firstNight: f, lastNight: l, email: 'o@x', name: 'Other' }] : []),
    offer: (propId, f, l, a) => ({ rooms: { '460592': { avail: a > 1 ? 0 : 2, price: 144000 * (Date.parse(l) - Date.parse(f) + DAY) / DAY },
      '353330': { avail: 1, price: 297000 }, '460595': { avail: 3, price: 117000 } }, raw: {} }),
    create: f => { created.push(f); const id = String(9000 + created.length); db[id] = { ...f, bookId: id, propId: '160163', status: '1', unitId: f.unitId || '1' }; return id; },
    charges: () => 144000, addCharge: () => {},
  };
  // Ana's phone was checked in at the desk
  env.book['CI_Guests'].appendRow([new Date(), 'CI1', '200', 'Ana Lopez', 'Ana Lopez', 'Bola Bola', AGO2, TOMORROW,
    crypto.createHash('sha256').update('ci:' + KEY, 'utf8').digest('hex'), 'X1', 'ph', '', 'checked in', 'Ayu', new Date(), 'en', 'P1', '']);

  const base = `http://localhost:${srv.port}/`;
  const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : fs.existsSync(MAC_CHROME) ? { executablePath: MAC_CHROME } : {});
  const phone = async key => {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'en-GB' });
    if (key) await c.addInitScript(k => localStorage.setItem('rt_device_key', k), key);
    return c.newPage();
  };
  const errors = [];
  try {
    // 1. unknown phone
    const p0 = await phone(null);
    p0.on('pageerror', e => errors.push('p0: ' + e.message));
    await p0.goto(base + 'extend.html');
    await p0.waitForSelector('text=To stay longer, please see the reception.');
    step('a phone with no check-in is sent to the reception');

    // 2. Ana's phone: 2 more nights in the same bed
    const p1 = await phone(KEY);
    p1.on('pageerror', e => errors.push('p1: ' + e.message));
    await p1.goto(base + 'extend.html');
    await p1.waitForSelector('text=Hello Ana!');
    await p1.click('[data-n="2"]');
    await p1.waitForSelector('#go:not([disabled])');
    assert.match(await p1.textContent('#go'), /Stay 2 more nights · Rp 288\.000/);
    await p1.screenshot({ path: shots + '/extend-phone-1.png', fullPage: true });
    await p1.click('#go');
    await p1.waitForSelector('text=Done! You now stay until');
    assert.match(await p1.textContent('body'), /Please pay Rp 288\.000 at the reception/);
    await p1.screenshot({ path: shots + '/extend-phone-2.png', fullPage: true });
    assert.strictEqual(created.length, 1);
    assert.deepStrictEqual([created[0].roomId, created[0].unitId, created[0].firstNight, created[0].price], ['460592', '2', TOMORROW, '288000']);
    step('Ana extends 2 nights from her phone: same bed, Rp 288.000, booking created');

    // 3. desk: Tom (Double) — his room is taken, another room is offered with its price
    const desk = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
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
    await desk.waitForSelector('text=Extensions · last 24 h');
    assert.match(await desk.textContent('.ci'), /Ana Lopez.*by the guest \(phone\)/s);
    step('the desk sees the extension made by the guest');
    await desk.click('#ciStays summary').catch(() => {});
    await desk.click('[data-ex="300"]');
    await desk.click('[data-exn="1"]');
    await desk.waitForSelector('text=The bed is taken for these nights');
    const txt = await desk.textContent('.ciex');
    assert.match(txt, /Tree House/); assert.match(txt, /Double inside building/);
    await desk.check('input[name=exch][value="room460595"]');
    await desk.screenshot({ path: shots + '/extend-desk-1.png' });
    await desk.click('[data-exgo]');
    await desk.waitForSelector('text=Booked in Beds24 (booking 9002)');
    assert.strictEqual(created[1].roomId, '460595');
    assert.match(created[1].notes, /reception, Ayu/);
    await desk.screenshot({ path: shots + '/extend-desk-2.png' });
    step('desk: Tom\'s room taken, Tree House chosen with its price, booked by Ayu');
    assert.deepStrictEqual(errors, []);
    console.log('e2e-extend: all good');
  } catch (e) {
    console.error('FAILED:', e.message, errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    srv.server.close();
  }
})();
