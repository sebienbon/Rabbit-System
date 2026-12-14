// End-to-end (owner 01/12): the Check-in tab after the session ended on the server. It offers "Log in again";
// after the new login the lists come back by themselves (no old error left, no Refresh needed).
// Run: node dev/tests/e2e-checkin-session.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const step = m => console.log('  ✓ ' + m);
const DAY = 86400000;
const ymd = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

(async () => {
  const srv = await start();
  const env = srv.env;
  env.ctx.CI_setup(); env.ctx.HK_setup && env.ctx.HK_setup();
  env.ctx.B24 = {
    arrivals: () => [{ bookId: '1', name: 'Giulia Varcasia', room: 'Twin Room', arrival: ymd(Date.now()), departure: ymd(Date.now() + 2 * DAY), guests: 1, channel: '' }],
    house: () => [{ bookId: '2', name: 'Sophie Stay', room: 'Tree House', roomId: '460595', unitId: '1', kind: 'stay', arrival: ymd(Date.now() - DAY), departure: ymd(Date.now() + DAY), guests: 1, phone: '' }],
    units: () => [],
  };
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : fs.existsSync(MAC_CHROME) ? { executablePath: MAC_CHROME } : {});
  const errors = [];
  try {
    const desk = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    require('./ci-menu')(desk); await desk.addInitScript(() => localStorage.setItem('rt_ci_open_all', '1')); // Check-in lists all open (folded since owner 15/12; the folds are tested in e2e-staycleaning.js)
    desk.on('pageerror', e => errors.push(e.message));
    await desk.goto(`http://localhost:${srv.port}/`);
    await desk.fill('#u', 'boss'); await desk.fill('#p', 'boss123'); await desk.check('#reg'); await desk.click('button.primary'); await desk.click('button.primary');
    await desk.waitForSelector('#openForm');
    await desk.click('#logout');
    await desk.click('[data-user="ayu"]'); await desk.fill('#p', 'ayu123'); await desk.click('button.primary');
    await desk.fill('#cash', '1387750'); await desk.click('#openForm button.primary');
    await desk.waitForSelector('.sell');
    await desk.click('[data-tab="checkin"]');
    await desk.waitForSelector('text=Giulia Varcasia');
    await desk.waitForSelector('text=Other guests staying', { timeout: 15000 });
    step('the lists (arrivals and staying) show without tapping Refresh');

    // the session ends on the server (expired, or closed elsewhere)
    Object.keys(env.props).filter(k => k.startsWith('UIS_')).forEach(k => delete env.props[k]);
    await desk.click('#refreshBtn'); await desk.waitForSelector('#refreshBtn:not(.spin)');
    await desk.waitForSelector('#ciRelog');
    assert.doesNotMatch(await desk.textContent('.ci'), /Session expired/);
    step('session ended: "Log in again" instead of an error that stays');

    await desk.click('#ciRelog');
    await desk.waitForSelector('#p');
    await desk.fill('#p', 'ayu123'); await desk.click('button.primary');
    await desk.waitForSelector('[data-tab="checkin"]');
    await desk.click('[data-tab="checkin"]');
    await desk.waitForSelector('text=Giulia Varcasia');
    await desk.waitForSelector('text=Other guests staying', { timeout: 15000 });
    assert.strictEqual(await desk.$('#ciRelog'), null);
    assert.doesNotMatch(await desk.textContent('.ci'), /Session expired|In \/ Out:/);
    step('after the new login the Check-in tab works again, no old message left');
    assert.deepStrictEqual(errors, []);
    console.log('e2e-checkin-session: all good');
  } catch (e) {
    console.error('FAILED:', e.message, errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    srv.server.close();
  }
})();
