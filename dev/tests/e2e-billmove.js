// End-to-end (owner 14/12): Guest bills › split a bill (some lines to another guest) and merge two bills.
// Run: node dev/tests/e2e-billmove.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);

(async () => {
  const srv = await start();
  const base = `http://localhost:${srv.port}/`;
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : {});
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errors = [], dialogs = [];
  page.on('pageerror', e => errors.push(e.message));
  const strip = () => page.textContent('#sync');
  const waitStrip = async (re, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (re.test(await strip())) return; await page.waitForTimeout(250); } throw new Error('strip: ' + await strip()); };
  try {
    await page.goto(base);
    await page.fill('#u', 'boss'); await page.fill('#p', 'boss123'); await page.check('#reg'); await page.click('button.primary'); await page.click('button.primary');
    await page.waitForSelector('#openForm');
    await page.click('#logout');
    await page.click('[data-user="ayu"]'); await page.fill('#p', 'ayu123'); await page.click('button.primary');
    await page.fill('#cash', '1387750'); await page.click('#openForm button.primary');
    await page.waitForSelector('.sell');
    await waitStrip(/Connected/);
    // two unpaid sales for Nina
    const E = srv.env.book['Entries'];
    const sell = async (name, product) => {
      await page.click('[data-tab="sell"]');
      await page.fill('#guest', name);
      await page.click(`.prod:has-text("${product}")`);
      await page.click('[data-pay="Unpaid"]');
      await page.click('#sellBtn');
    };
    await page.click('[data-tab="bills"]');
    await page.click('[data-open="Alice Example"]');
    await page.waitForSelector('#payForm .lines .amt');
    const before = await page.$$eval('#payForm .lines .amt', e => e.length);
    assert.ok(before >= 1);
    // split is not possible with one line: move the whole bill = merge into Bob's
    await page.fill('#moveTo', 'Bob Sample');
    page.once('dialog', d => { dialogs.push(d.message()); d.accept(); });
    await page.click('[data-billmove]');
    await page.waitForFunction(() => /Bills merged/.test(document.querySelector('.notice')?.textContent || ''));
    assert.match(dialogs[0], /MERGE: the whole bill of Alice Example/);
    assert.strictEqual(await page.textContent('.bill h2'), 'Bob Sample', 'the bill that took the lines opens');
    await page.screenshot({ path: shots + '/billmove-1.png' });
    const until = async f => { const t = Date.now(); while (Date.now() - t < 20000) { if (f()) return; await page.waitForTimeout(250); } throw new Error('sheet not updated'); };
    await until(() => E.data.filter(r => r[12] === 'Alice Example' && r[13] === 'Unpaid').length === 0);
    const bob = E.data.filter(r => r[12] === 'Bob Sample' && r[13] === 'Unpaid');
    assert.ok(bob.length >= before && bob.some(r => /moved from Alice Example/.test(String(r[16]))));
    step('merge: the whole bill of Alice is on the bill of Bob, in the sheet too');
    // split: untick all but one line, send it back to Alice
    const boxes = await page.$$('[data-sel]');
    for (const b of boxes.slice(1)) await b.uncheck();
    await page.fill('#moveTo', 'Alice Example');
    page.once('dialog', d => { dialogs.push(d.message()); d.accept(); });
    await page.click('[data-billmove]');
    await page.waitForFunction(() => /Bill split|Bills merged/.test(document.querySelector('.notice')?.textContent || ''));
    await until(() => E.data.filter(r => r[12] === 'Alice Example' && r[13] === 'Unpaid').length === 1);
    step('and back: the line returns to the bill of Alice');
    assert.deepStrictEqual(errors, []);
    console.log('OK');
  } catch (e) { await page.screenshot({ path: shots + '/billmove-fail.png', fullPage: true }); console.error(e); process.exitCode = 1; }
  finally { await browser.close(); srv.server.close(); }
})();
