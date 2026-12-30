// End-to-end (owner 30/12): the reception password is saved in Chrome, so opening, closing or taking over
// a shift asks the person's own PIN (the bar POS one), and closing one's shift logs out at once.
// Run: node tests/e2e-shiftpin.js  (CHROME=/path/to/chrome to use another browser)
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');
const shots = __dirname + '/shots'; fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);
(async () => {
  const srv = await start();
  // ayu has a PIN (typed in column J of UI_Users, hashed by the sheet); dewa has none
  srv.env.book['UI_Users'].data.find(r => r[0] === 'ayu')[9] = '2468';
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  p.on('pageerror', e => errors.push(e.message));
  const S = () => srv.env.book['UI_Shifts'].data;
  try {
    await p.goto(`http://localhost:${srv.port}/`);
    await p.fill('#u', 'boss'); await p.fill('#p', 'boss123'); await p.check('#reg'); await p.click('button.primary'); await p.click('button.primary');
    await p.waitForSelector('#openForm');
    assert.strictEqual(await p.$('[data-shift-pin]'), null);
    step('a manager is not asked a PIN');
    await p.click('#logout');
    await p.click('[data-user="ayu"]'); await p.fill('#p', 'ayu123'); await p.click('button.primary');
    await p.waitForSelector('#openForm [data-shift-pin]');
    assert.match(await p.textContent('[data-whoami]'), /Logged in as Ayu/);
    step('ayu: the opening count asks her PIN and says whose account it is');
    await p.fill('#cash', '0'); await p.fill('#shiftPin', '1111'); await p.click('#openForm button.primary');
    await p.waitForSelector('#openForm .error');
    assert.match(await p.textContent('#openForm .error'), /Wrong PIN/);
    assert.strictEqual(S().length, 1);
    step('a wrong PIN opens nothing');
    await p.fill('#shiftPin', '2468'); await p.click('#openForm button.primary');
    await p.waitForSelector('.shift');
    await p.screenshot({ path: shots + '/shiftpin-open.png' });
    step('her PIN opens her shift');
    await p.click('[data-tab="close"]');
    await p.waitForSelector('#closeForm [data-shift-pin]');
    await p.fill('#cash', '0'); await p.fill('#shiftPin', '9999'); await p.click('#closeForm button.primary');
    await p.waitForSelector('#closeForm .error');
    assert.match(await p.textContent('#closeForm .error'), /Wrong PIN/);
    await p.fill('#shiftPin', '2468'); await p.click('#closeForm button.primary');
    await p.click('#confirmClose');
    await p.waitForSelector('[data-user="ayu"]', { timeout: 20000 });
    const until = async f => { const t = Date.now(); while (Date.now() - t < 20000) { if (f()) return; await p.waitForTimeout(250); } throw new Error('sheet not updated'); };
    await until(() => S().length === 2 && S()[1][10] === 'Closed');
    await p.screenshot({ path: shots + '/shiftpin-closed.png' });
    step('closing asks the PIN too, then the computer is logged out at once');
    await p.click('[data-user="dewa"]'); await p.fill('#p', 'dewa123'); await p.click('button.primary');
    await p.waitForSelector('#openForm');
    assert.strictEqual(await p.$('[data-shift-pin]'), null);
    step('someone with no PIN yet is not blocked');
    assert.deepStrictEqual(errors, []);
    console.log('OK');
  } catch (e) { await p.screenshot({ path: shots + '/shiftpin-fail.png' }).catch(() => {}); console.error(e); process.exitCode = 1; }
  await browser.close(); (srv.close || srv.stop || (() => {}))(); process.exit(process.exitCode || 0);
})();
