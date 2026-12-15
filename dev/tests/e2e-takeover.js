// End-to-end (owner 15/12): a shift forgotten open since yesterday; the next staff closes it with
// one count and opens their own.  Run: node tests/e2e-takeover.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');
const shots = __dirname + '/shots'; fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);
(async () => {
  const srv = await start();
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const newPage = async () => { const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); p.on('pageerror', e => errors.push(e.message)); return p; };
  const a = await newPage(), b = await newPage();
  const S = () => srv.env.book['UI_Shifts'].data;
  try {
    // computer A: the boss opens a shift and sells a towel in cash, then forgets to close
    await a.goto(`http://localhost:${srv.port}/`);
    await a.fill('#u', 'boss'); await a.fill('#p', 'boss123'); await a.check('#reg'); await a.click('button.primary'); await a.click('button.primary');
    await a.fill('#cash', '1387750'); await a.click('#openForm button.primary');
    await a.waitForSelector('.sell');
    await a.click('#guestIn'); await a.keyboard.type('Ann Cash'); await a.keyboard.press('Enter');
    await a.click('button.prod:has-text("Towel")'); await a.click('[data-pay="Cash"]'); await a.click('#recordSale');
    await a.waitForFunction(() => /Sale recorded/.test(document.querySelector('.notice')?.textContent || ''));
    const until = async f => { const t = Date.now(); while (Date.now() - t < 20000) { if (f()) return; await a.waitForTimeout(250); } throw new Error('sheet not updated'); };
    await until(() => S().length === 2 && srv.env.book['Entries'].data.some(r => r[12] === 'Ann Cash'));
    S()[1][3] = new Date(Date.now() - 13 * 3600000); // opened yesterday evening
    step('the boss shift is open since 13 h, with a cash sale of 50 000');
    // computer B, next morning: ayu logs in
    await b.goto(`http://localhost:${srv.port}/`);
    await b.fill('#u', 'boss'); await b.fill('#p', 'boss123'); await b.check('#reg'); await b.click('button.primary'); await b.click('button.primary');
    await b.waitForSelector('.shift'); await b.click('#logout');
    await b.click('[data-user="ayu"]'); await b.fill('#p', 'ayu123'); await b.click('button.primary');
    await b.waitForSelector('.phwarn:has-text("still open")');
    assert.match(await b.textContent('.phwarn:has-text("still open")'), /What you record now goes into it/);
    step('ayu sees the warning on the first tab');
    await b.click('.phwarn [data-tab="close"]');
    await b.waitForSelector('#takeForm');
    assert.match(await b.textContent('#tkExp'), /1\.437\.750/);
    await b.fill('#cash', '1437750');
    assert.match(await b.textContent('#diff'), /Exact/);
    await b.screenshot({ path: shots + '/takeover-1.png' });
    await b.click('#takeForm button.primary');
    await b.waitForFunction(() => /shift is closed.*Your shift is open/.test(document.querySelector('.notice')?.textContent || ''));
    await until(() => S().length === 3);
    await until(() => S()[2][10] === 'Open');
    assert.deepStrictEqual([S()[1][7], S()[1][9], S()[1][10], S()[1][11]], [1437750, 0, 'Closed', 'ayu']);
    assert.match(String(S()[1][12]), /Closed by Ayu when opening their shift/);
    assert.deepStrictEqual([S()[2][1], S()[2][4], S()[2][5]], ['ayu', 1437750, 0]);
    assert.match(await b.textContent('.shifthead h2'), /Your shift/);
    await b.screenshot({ path: shots + '/takeover-2.png' });
    step('one count: the boss shift is closed (exact), ayu\'s shift is open with the same cash');
    assert.deepStrictEqual(errors, []);
    console.log('OK');
  } catch (e) { await b.screenshot({ path: shots + '/takeover-fail.png', fullPage: true }); console.error(e); process.exitCode = 1; }
  finally { await browser.close(); srv.server.close(); }
})();
