// End-to-end (owner 07/12): Guest bills › "Lost" on unpaid lines, owner only (role admin); a manager does not see it.
// Run: node dev/tests/e2e-lost.js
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
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const strip = () => page.textContent('#sync');
  const waitStrip = async (re, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (re.test(await strip())) return; await page.waitForTimeout(250); } throw new Error('strip: ' + await strip()); };
  const unpaidRows = () => srv.env.book['Entries'].data.filter(r => r[12] === 'Alice Example' && r[13] === 'Unpaid');
  try {
    // a manager: no "Lost" button
    await page.goto(base);
    await page.fill('#u', 'boss'); await page.fill('#p', 'boss123'); await page.check('#reg'); await page.click('button.primary'); await page.click('button.primary');
    await page.waitForSelector('#openForm');
    await page.fill('#cash', '1387750'); await page.click('#openForm button.primary');
    await page.waitForSelector('.sell');
    await waitStrip(/Connected/);
    await page.click('[data-tab="bills"]');
    await page.click('[data-open="Alice Example"]');
    await page.waitForSelector('#payForm');
    assert.strictEqual(await page.$('[data-lost]'), null);
    step('a manager does not see "Lost"');
    const before = unpaidRows().length;
    assert.ok(before >= 1);
    // the owner
    await page.click('#logout');
    await page.click('[data-act="typed"]');
    await page.fill('#u', 'owner'); await page.fill('#p', 'owner123'); await page.click('button.primary');
    await page.waitForSelector('[data-tab="bills"]');
    await page.click('[data-tab="bills"]');
    await page.click('[data-open="Alice Example"]');
    await page.waitForSelector('[data-lost]');
    await page.screenshot({ path: shots + '/lost-1.png' });
    page.once('dialog', d => d.accept('left without paying'));
    await page.click('[data-lost]');
    await page.waitForFunction(() => /Marked as lost/.test(document.querySelector('.notice')?.textContent || ''));
    await waitStrip(/Connected/);
    await page.screenshot({ path: shots + '/lost-2.png' });
    assert.strictEqual(unpaidRows().length, 0);
    const lost = srv.env.book['Entries'].data.filter(r => r[12] === 'Alice Example' && r[13] === 'Lost');
    assert.strictEqual(lost.length, before);
    assert.match(String(lost[0][16]), /Lost: never collected \(Owner, .*\) left without paying/);
    step('the owner marks the ticked lines as lost: Entries says Lost, with who, when and why');
    assert.strictEqual(await page.$('[data-open="Alice Example"]'), null);
    step('the guest leaves the list of unpaid bills');
    assert.deepStrictEqual(errors, []);
    console.log('OK');
  } catch (e) { await page.screenshot({ path: shots + '/lost-fail.png', fullPage: true }); console.error(e); process.exitCode = 1; }
  finally { await browser.close(); srv.server.close(); }
})();
