// End-to-end (owner 12/12): a staff member's phone checked in at the desk (short form, ID card optional), then
// "Change phone" (the old phone stops), "Allow 100 000 more" with the code from Seb's e-mail, and "Stop".
// Run: node dev/tests/e2e-staff.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);

(async () => {
  const srv = await start();
  srv.env.ctx.CI_setup();
  srv.env.ctx.B24 = { arrivals: () => [], units: () => [], house: () => [] };
  srv.env.ctx.HK_setup();
  const base = `http://localhost:${srv.port}/`;
  const opts = fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }
    : fs.existsSync('/Applications/Google Chrome.app') ? { channel: 'chrome' } : {};
  const browser = await chromium.launch(opts);
  const errors = [];
  let answer = null; // what the next prompt / confirm gets
  try {
    const desk = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    require('./ci-menu')(desk); await desk.addInitScript(() => localStorage.setItem('rt_ci_open_all', '1')); // Check-in lists all open (folded since owner 15/12; the folds are tested in e2e-staycleaning.js)
    desk.on('pageerror', e => errors.push('desk: ' + e.message));
    desk.on('dialog', d => d.accept(answer == null ? undefined : answer));
    await desk.goto(base);
    await desk.fill('#u', 'boss'); await desk.fill('#p', 'boss123'); await desk.check('#reg'); await desk.click('button.primary'); await desk.click('button.primary');
    await desk.waitForSelector('#openForm');
    await desk.click('#logout');
    await desk.click('[data-user="ayu"]'); await desk.fill('#p', 'ayu123'); await desk.click('button.primary');
    await desk.fill('#cash', '1387750'); await desk.click('#openForm button.primary');
    await desk.waitForSelector('.sell');
    await desk.click('[data-tab="checkin"]');
    await desk.waitForSelector('#stPick');
    const names = await desk.$$eval('#stPick option', o => o.map(x => x.textContent));
    assert.ok(names.includes('Made') && names.includes('Ayu'), names.join(','));
    assert.ok(!names.includes('Sebastien') && !names.includes('Owner'), 'no manager / admin in the list');
    step('Staff phones: the names of the staff (UI_Users) are offered');
    // a new person
    await desk.selectOption('#stPick', '+');
    await desk.fill('#stNew', 'Komang');
    await desk.screenshot({ path: shots + '/staff-desk-form.png' });
    await desk.click('#stForm button[type=submit]');
    await desk.waitForSelector('#ciValidate');
    assert.match(await desk.textContent('.ci'), /Staff phone: only the name is needed/);
    step('the staff check-in opens (Komang, new person)');

    // the phone
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true });
    const phone = await phoneCtx.newPage();
    phone.on('pageerror', e => errors.push('phone: ' + e.message));
    await phone.goto(base + 'checkin.html');
    await phone.waitForSelector('#form');
    const pt = await phone.textContent('#main');
    assert.match(pt, /Staff phone/); assert.match(pt, /Komang/); assert.match(pt, /ID card \(optional\)/);
    assert.ok(!(await phone.$('input[name=who]')), 'no "who are you" for a staff phone');
    await phone.screenshot({ path: shots + '/staff-phone-form.png', fullPage: true });
    await phone.fill('#passport', '5201012345670001');
    await phone.waitForTimeout(1200);
    await phone.click('#done');
    step('phone: short form, only "Done" (KTP typed, no photo)');
    await desk.waitForSelector('#ciValidate:not([disabled])', { timeout: 15000 });
    await desk.click('#ciValidate');
    await desk.waitForSelector('#stPick');
    assert.match(await desk.textContent('.ci'), /Komang/);
    await phone.waitForFunction(() => /staff phone/i.test(document.body.textContent) && /🎉/.test(document.body.textContent), null, { timeout: 15000 });
    await phone.screenshot({ path: shots + '/staff-phone-done.png' });
    const k1 = await phone.evaluate(() => localStorage.getItem('rt_device_key'));
    assert.strictEqual(srv.env.call({ action: 'ci_whoami', key: k1 }).guest, 'Komang');
    await desk.screenshot({ path: shots + '/staff-desk-list.png', fullPage: true });
    step('desk checks it in: Komang in "Staff phones", the phone is known');

    // change phone
    await desk.click('[data-stchange="Komang"]');
    await desk.waitForSelector('#ciValidate');
    const phone2 = await (await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true })).newPage();
    phone2.on('pageerror', e => errors.push('phone2: ' + e.message));
    await phone2.goto(base + 'checkin.html');
    await phone2.waitForSelector('#form');
    await phone2.click('#done');
    await desk.waitForSelector('#ciValidate:not([disabled])', { timeout: 15000 });
    await desk.click('#ciValidate');
    await desk.waitForSelector('#stPick');
    assert.match(await desk.textContent('body'), /old phone is stopped/);
    const k2 = await phone2.evaluate(() => localStorage.getItem('rt_device_key'));
    assert.strictEqual(srv.env.call({ action: 'ci_whoami', key: k1 }).error, 'unknown_device');
    assert.strictEqual(srv.env.call({ action: 'ci_whoami', key: k2 }).guest, 'Komang');
    assert.match(await desk.textContent('.ci'), /ID card ✓/, 'the KTP moved to the new phone');
    step('Change phone: the old phone stops, the new one is Komang, the KTP follows');

    // allow more with the code
    const before = srv.env.mails.length;
    await desk.click('[data-stmore="Komang"]');
    await desk.waitForSelector('#stCodeIn');
    const code = /Code: (\d{6})/.exec(srv.env.mails[before].body)[1];
    assert.ok(!(await desk.textContent('body')).includes(code), 'the code is not on the desk screen');
    await desk.fill('#stCodeIn', code);
    await desk.screenshot({ path: shots + '/staff-desk-code.png' });
    await desk.click('[data-stcodego]');
    await desk.waitForFunction(() => /new limit Rp 300\.000/.test(document.body.textContent), null, { timeout: 15000 });
    step('Allow 100 000 more: code by e-mail, typed at the desk → limit 300 000');

    // owner 27/12: the code asked from another screen (or before a reload) is typed with "Type the code"
    const before2 = srv.env.mails.length;
    await desk.click('[data-stmore="Komang"]');
    await desk.waitForSelector('#stCodeIn');
    const code2 = /Code: (\d{6})/.exec(srv.env.mails[before2].body)[1];
    await desk.reload(); await desk.waitForSelector('nav');
    await desk.click('[data-tab="checkin"]');
    await desk.waitForSelector('[data-stcodeopen="Komang"]', { state: 'attached' });
    assert.strictEqual(await desk.locator('#stCodeIn').count(), 0, 'after a reload no code box until asked');
    await desk.click('[data-stcodeopen="Komang"]');
    await desk.waitForSelector('#stCodeIn');
    assert.match(await desk.textContent('.cinote:has(#stCodeIn)'), /Type the code Seb received/);
    await desk.fill('#stCodeIn', code2);
    await desk.click('[data-stcodego]');
    await desk.waitForFunction(() => /new limit Rp 400\.000/.test(document.body.textContent), null, { timeout: 15000 });
    step('a code asked from another screen or before a reload: "Type the code" → limit 400 000');

    // stop
    await desk.click('[data-ststop="Komang"]');
    await desk.waitForFunction(() => /No staff phone yet/.test(document.body.textContent), null, { timeout: 15000 });
    assert.strictEqual(srv.env.call({ action: 'ci_whoami', key: k2 }).error, 'unknown_device');
    step('Stop: the phone cannot order any more');

    assert.deepStrictEqual(errors, []);
    console.log('e2e-staff: OK');
  } catch (e) {
    console.error(e); console.error(errors); process.exitCode = 1;
  } finally {
    await browser.close(); srv.server.close();
  }
})();
