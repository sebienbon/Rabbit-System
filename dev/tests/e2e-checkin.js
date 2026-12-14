// End-to-end (owner 18/11): check-in on the guest's phone, live on the desk.
// Desk opens a session from the Beds24 arrivals; two phones scan the desk QR (checkin.html), one is the
// booking name, the other a companion; passport photos (number read on the phone), desk validates.
// Run: node dev/tests/e2e-checkin.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);
const PHOTO = __dirname + '/fixtures/passport-specimen.jpg';
const ymd = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);

(async () => {
  const srv = await start();
  srv.env.ctx.CI_setup();
  srv.env.ctx.B24 = { arrivals: () => [
    { bookId: '96026082', name: 'Giulia Varcasia', room: 'Twin Room', arrival: ymd(Date.now()), departure: ymd(Date.now() + 2 * 86400000), guests: 2, channel: 'Booking.com' },
    { bookId: '96071677', name: 'Annika Kirsch', room: 'Tree House', arrival: ymd(Date.now() + 86400000), departure: ymd(Date.now() + 3 * 86400000), guests: 1, channel: 'Hostelworld.com' },
  ] };
  const base = `http://localhost:${srv.port}/`;
  // CHROME_PATH: another Chrome to drive (a Mac: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
  const chrome = process.env.CHROME_PATH || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : '');
  const browser = await chromium.launch(chrome ? { executablePath: chrome, args: ['--no-sandbox'] } : {});
  const desk = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  require('./ci-menu')(desk); await desk.addInitScript(() => localStorage.setItem('rt_ci_open_all', '1')); // Check-in lists all open (folded since owner 15/12; the folds are tested in e2e-staycleaning.js)
  const phone = (locale) => browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' }).then(c => c.newPage());
  const errors = [];
  desk.on('pageerror', e => errors.push('desk: ' + e.message));
  try {
    // a phone scanning with no check-in open
    const p0 = await phone('en-GB');
    p0.on('pageerror', e => errors.push('p0: ' + e.message));
    await p0.goto(base + 'checkin.html');
    await p0.waitForSelector('text=Please ask the reception');
    step('no check-in open: the phone is told to ask the reception');

    await desk.goto(base);
    await desk.fill('#u', 'boss'); await desk.fill('#p', 'boss123'); await desk.check('#reg'); await desk.click('button.primary'); await desk.click('button.primary');
    await desk.waitForSelector('#openForm');
    await desk.click('#logout');
    await desk.click('[data-user="ayu"]'); await desk.fill('#p', 'ayu123'); await desk.click('button.primary');
    await desk.fill('#cash', '1387750'); await desk.click('#openForm button.primary');
    await desk.waitForSelector('.sell');
    await desk.click('[data-tab="checkin"]');
    await desk.waitForSelector('[data-book="96026082"]');
    await desk.screenshot({ path: shots + '/checkin-desk-1.png' });
    step('Check-in tab lists the Beds24 arrivals');
    await desk.click('[data-book="96026082"]');
    await desk.waitForSelector('text=Waiting for the first phone');
    step('session opened for Giulia Varcasia');

    // phone 1, French: the booking name is already chosen
    const p1 = await phone('fr-FR');
    p1.on('pageerror', e => errors.push('p1: ' + e.message));
    p1.on('console', m => { if (m.type() === 'warning' || m.type() === 'error') console.log('    p1 console:', m.text()); });
    await p1.goto(base + 'checkin.html');
    await p1.waitForSelector('#form');
    assert.ok(await p1.isChecked('input[value=booking]'));
    assert.match(await p1.textContent('h1'), /Check-in/);
    assert.match(await p1.textContent('body'), /Je suis Giulia Varcasia/);
    step('phone 1 (French) joins, "Je suis Giulia Varcasia" already chosen');
    // owner 08/12: "Connecter mon WhatsApp" once the reception number is set; the robot fills the number
    srv.env.props.CI_WA_NUMBER = '6281234567890'; srv.env.props.CI_WA_SECRET = 'robot-secret-123';
    // owner 14/12: the guests' group. Its link goes through group.html (here the local one), which notes the opening.
    srv.env.props.CI_WA_GROUP = 'https://chat.whatsapp.com/e2eGroup123'; srv.env.props.CI_GROUP_PAGE = base + 'group.html';
    const whatsapp = `<html><body><h1 id="wa">WhatsApp group (stub)</h1></body></html>`;
    await p1.reload(); await p1.waitForSelector('#waConnect');
    const href = await p1.getAttribute('#waConnect', 'href');
    const pid = /RT-(P[a-z0-9]+)/.exec(decodeURIComponent(href))[1];
    assert.ok(href.startsWith('https://wa.me/6281234567890?text='), href);
    await p1.context().route('https://wa.me/**', r => r.abort());
    await p1.evaluate(() => { const a = document.querySelector('#waConnect'); a.removeAttribute('target'); a.addEventListener('click', e => e.preventDefault()); });
    await p1.click('#waConnect');
    assert.strictEqual(srv.env.call({ action: 'ci_wa_link', secret: 'robot-secret-123', code: 'Code: RT-' + pid, phone: '+33612345678' }).found, true);
    await p1.waitForFunction(() => document.querySelector('#whatsapp').value === '+33612345678' && !document.querySelector('#waOk').hidden, null, { timeout: 15000 });
    await p1.waitForFunction(() => /Il manque encore/.test(document.querySelector('#missing')?.textContent || ''), null, { timeout: 15000 });
    assert.match(await p1.textContent('#missing'), /photo du passeport/);
    step('"Connecter mon WhatsApp": the robot fills the number; back on the page it says what is still missing');
    await p1.setInputFiles('#file', PHOTO);
    const t0 = Date.now();
    await p1.waitForFunction(() => /Numéro lu|Impossible de lire/.test(document.querySelector('#ocr')?.textContent || ''), null, { timeout: 120000 });
    const num = await p1.inputValue('#passport');
    const ocrText = await p1.textContent('#ocr');
    console.log(`    OCR in ${Math.round((Date.now() - t0) / 1000)} s: ${ocrText.trim()} → "${num}"`);
    await p1.screenshot({ path: shots + '/checkin-phone-1.png', fullPage: true });
    // The check digit cannot tell L from 1 (same value modulo 10): the guest checks and corrects.
    assert.ok(!num || /^[L1]898902C3$/.test(num), num);
    if (num !== 'L898902C3') await p1.fill('#passport', 'L898902C3');
    step('passport photo sent; number ' + (num === 'L898902C3' ? 'read from the photo' : num ? `read as ${num}, corrected by the guest` : 'typed (OCR failed)'));
    await p1.waitForTimeout(1200);
    // owner 14/12: everything is filled but the group invitation was not opened: the page does not finish
    await p1.click('#done');
    await p1.waitForFunction(() => /groupe WhatsApp/.test(document.querySelector('#missing')?.textContent || ''));
    assert.ok(await p1.isHidden('#groupOk'));
    await p1.locator('#groupCard').scrollIntoViewIfNeeded();
    await p1.screenshot({ path: shots + '/checkin-phone-group.png' });
    assert.match(await p1.textContent('#groupCard'), /Pas de WhatsApp \? Dites-le à la réception/);
    await desk.waitForFunction(() => /invitation not opened/.test(document.querySelector('.cipeople')?.textContent || ''), null, { timeout: 15000 });
    step('phone 1: all filled, group invitation not opened → "Il manque encore : le groupe WhatsApp"; the desk sees "invitation not opened"');
    // the guest taps the link of the robot's WhatsApp message: another page (WhatsApp's browser), same link as the button
    const link1 = await p1.getAttribute('#groupJoin', 'href');
    const robot = srv.env.call({ action: 'ci_wa_link', secret: 'robot-secret-123', code: 'RT-' + pid, phone: '+33612345678' });
    assert.strictEqual(robot.group, link1, 'the robot sends the same link as the page');
    assert.ok(link1.startsWith(base + 'group.html?c=' + pid + '.'), link1);
    const g1 = await p1.context().newPage();
    g1.on('pageerror', e => errors.push('g1: ' + e.message));
    await g1.context().route('https://chat.whatsapp.com/**', r => r.fulfill({ contentType: 'text/html', body: whatsapp }));
    await g1.goto(link1);
    await g1.waitForURL('https://chat.whatsapp.com/e2eGroup123', { timeout: 15000 });
    await g1.close();
    // back on the check-in page: it finishes by itself
    await p1.waitForSelector('text=La réception vérifie vos informations', { timeout: 15000 });
    await desk.waitForFunction(() => /invitation opened ✓/.test(document.querySelector('.cipeople')?.textContent || ''), null, { timeout: 15000 });
    step('link of the WhatsApp message opened → sent to the group, noted by the server; phone 1 finishes by itself: "Merci !"');
    // a link that is not this guest's: no group, a word to ask the reception
    const gBad = await p1.context().newPage();
    await gBad.goto(base + 'group.html?c=' + pid + '.0000000000000000');
    await gBad.waitForSelector('text=Ce lien ne fonctionne plus');
    await gBad.close();
    step('a wrong group link: "Ce lien ne fonctionne plus", nothing opened');

    // phone 2, Chinese: a companion
    const p2 = await phone('zh-CN');
    p2.on('pageerror', e => errors.push('p2: ' + e.message));
    await p2.goto(base + 'checkin.html');
    await p2.waitForSelector('#form');
    assert.ok(!(await p2.isChecked('input[value=booking]')) && !(await p2.isChecked('input[value=other]')));
    await p2.check('input[value=other]');
    await p2.fill('#name', 'Jessica Rossi');
    await p2.click('#done');
    await p2.waitForSelector('text=还缺少');
    step('phone 2 (Chinese) is told what is missing');
    await p2.setInputFiles('#pick', PHOTO);
    await p2.waitForFunction(() => /已从照片读取号码|无法读取号码/.test(document.querySelector('#ocr')?.textContent || ''), null, { timeout: 120000 });
    await p2.fill('#passport', 'yb1234567');
    await p2.waitForTimeout(1200);
    // everything filled, then WhatsApp: back on the page it finishes by itself (Seb 09/12)
    await p2.evaluate(() => { const a = document.querySelector('#waConnect'); a.removeAttribute('target'); a.addEventListener('click', e => e.preventDefault()); });
    await p2.click('#waConnect');
    const pid2 = /RT-(P[a-z0-9]+)/.exec(decodeURIComponent(await p2.getAttribute('#waConnect', 'href')))[1];
    assert.strictEqual(srv.env.call({ action: 'ci_wa_link', secret: 'robot-secret-123', code: 'RT-' + pid2, phone: '+8613800138000' }).found, true);
    // owner 14/12: WhatsApp connected, but the group is still asked
    await p2.waitForFunction(() => /WhatsApp 群/.test(document.querySelector('#missing')?.textContent || ''), null, { timeout: 15000 });
    await p2.screenshot({ path: shots + '/checkin-phone-2.png', fullPage: true });
    // the desk's way out (a guest with no WhatsApp): it is asked before checking in someone who did not open the invitation
    await desk.waitForFunction(() => /YB1234567/.test(document.querySelector('.cipeople')?.textContent || ''), null, { timeout: 15000 });
    let asked = '';
    desk.once('dialog', d => { asked = d.message(); d.dismiss(); });
    await desk.click('#ciValidate');
    await desk.waitForTimeout(500);
    assert.match(asked, /Jessica Rossi: the WhatsApp group invitation was not opened/);
    assert.match(asked, /Check in anyway \(no WhatsApp\)\?/);
    assert.ok(!/Checked in:/.test(await desk.textContent('body')), 'dismissed: nobody is checked in');
    await desk.screenshot({ path: shots + '/checkin-desk-group.png', fullPage: true });
    step('desk: "Jessica Rossi: the WhatsApp group invitation was not opened… Check in anyway (no WhatsApp)?" — dismissed, nobody checked in');
    // the button of the page: a new tab goes through group.html to WhatsApp; back here it finishes by itself
    await p2.context().route('https://chat.whatsapp.com/**', r => r.fulfill({ contentType: 'text/html', body: whatsapp }));
    const [tab] = await Promise.all([p2.context().waitForEvent('page'), p2.click('#groupJoin')]);
    await tab.waitForURL('https://chat.whatsapp.com/e2eGroup123', { timeout: 15000 });
    await tab.close();
    await p2.waitForSelector('text=前台正在核对您的信息', { timeout: 15000 });
    step('phone 2: another name, photo, number typed, WhatsApp connected; "Join the group" button → group opened → finished by itself');

    // the desk sees both, with photos
    await desk.waitForFunction(() => document.querySelectorAll('.cipeople img').length === 2 && /YB1234567/.test(document.querySelector('.cipeople').textContent), null, { timeout: 15000 });
    assert.match(await desk.textContent('.cipeople'), /L898902C3/);
    assert.match(await desk.textContent('.cipeople'), /YB1234567/);
    await desk.screenshot({ path: shots + '/checkin-desk-2.png', fullPage: true });
    step('desk sees both people live, numbers and photos');
    await desk.click('#ciValidate');
    await desk.waitForSelector('text=Checked in: Giulia Varcasia, Jessica Rossi');
    await desk.waitForSelector('.cidone');
    step('desk validates: both checked in');

    await p1.waitForSelector('text=Check-in terminé', { timeout: 10000 });
    await p2.waitForSelector('text=入住登记完成', { timeout: 10000 });
    await p1.screenshot({ path: shots + '/checkin-phone-3.png' });
    step('both phones show they are checked in');
    const rows = srv.env.book['CI_Guests'].data.slice(1).filter(r => r[12] === 'checked in');
    assert.deepStrictEqual(rows.map(r => [r[4], r[9]]), [['Giulia Varcasia', 'L898902C3'], ['Jessica Rossi', 'YB1234567']]);
    assert.ok(srv.env.book['New guest'].data.some(r => r[5] === 'Jessica Rossi'));
    const photo = Object.values(srv.env.drive.files)[0];
    assert.ok(photo.bytes.length > 30000 && photo.bytes.length < 250000, 'photo size ' + photo.bytes.length);
    step(`CI_Guests filled; the companion has her own bill; photo ${Math.round(photo.bytes.length / 1024)} KB`);
    // the menu (later) recognises the phone
    const key = await p1.evaluate(() => localStorage.getItem('rt_device_key'));
    assert.strictEqual(srv.env.call({ action: 'ci_whoami', key }).guest, 'Giulia Varcasia');
    step('the phone key identifies Giulia (for the menu)');
    // the table QR: menu.html gets a pass and sends the phone to the POS (here a fake POS address)
    srv.env.book['UI_Users'].appendRow(['bar-pos', 'Bar POS', 'manager', 'pos@x', 'pos123', '', '', '']);
    const posTok = srv.env.call({ action: 'login', username: 'bar-pos', password: 'pos123', deviceId: 'pos' }).token;
    srv.env.call({ action: 'pos_address', token: posTok, url: `http://127.0.0.1:${srv.port}` });
    // a phone that does not say it is on Wi-Fi (an iPhone, or mobile data); a desktop browser says "ethernet" and goes straight
    for (const pg of [p1, p0]) await pg.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { type: 'cellular' }, configurable: true }));
    await p1.goto(base + 'menu.html?t=5');
    // owner 11/12: said before leaving (off the Wi-Fi the phone only showed the browser's error page)
    await p1.waitForSelector('#openMenu');   // in the language the guest chose at check-in
    await p1.screenshot({ path: shots + '/menu-wifi.png' });
    await p1.click('#openMenu');
    await p1.waitForURL(/127\.0\.0\.1:\d+\/guest\?/, { timeout: 15000, waitUntil: "commit" });
    const u = new URL(p1.url());
    assert.strictEqual(u.searchParams.get('table'), '5');
    const v = srv.env.call({ action: 'ci_menu_verify', token: posTok, pass: u.searchParams.get('pass') });
    assert.deepStrictEqual([v.guest, v.table], ['Giulia Varcasia', '5']);
    step('table QR → menu.html → POS /guest with a one-time pass the POS can check');
    await p0.goto(base + 'menu.html?t=2');
    await p0.waitForSelector('text=Your phone is not registered yet');
    step('a phone that never checked in is sent to the reception');
    // someone from outside (no check-in key) with the POS address on the sticker: the same Wi-Fi screen; an address that
    // does not answer (not on the Wi-Fi) brings the screen back saying it is still not opening
    await p0.goto(base + 'menu.html?t=2&pos=http://10.255.255.1:9&k=abc');
    await p0.waitForSelector('text=You need to be connected to the Wi-Fi of The Rabbit Tree');
    await p0.click('#openMenu').catch(() => {});
    await p0.waitForTimeout(6500);
    // the address answers nothing: either the phone waits (this page says "Still not opening") or the browser shows its
    // own error page at once, and Back brings this screen again
    const failedFast = !/menu\.html/.test(p0.url());
    if (failedFast) await p0.goBack().catch(() => {});
    await p0.waitForSelector(failedFast ? '#openMenu' : 'text=Still not opening', { timeout: 15000 });
    step(`table QR off the Wi-Fi: "You need to be connected to the Wi-Fi" before leaving; after a failed try ${failedFast ? 'Back shows it again' : '"Still not opening"'}`);
    // the QR page
    const q = await desk.context().newPage();
    await q.goto(base + 'checkin-qr.html');
    await q.screenshot({ path: shots + '/checkin-qr.png' });
    assert.deepStrictEqual(errors, []);
    console.log('OK');
  } catch (e) { await desk.screenshot({ path: shots + '/checkin-fail.png', fullPage: true }); console.error(e); console.error(errors); process.exitCode = 1; }
  finally { await browser.close(); srv.server.close(); }
})();
