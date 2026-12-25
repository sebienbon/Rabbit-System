// End-to-end: "+ New guest" in Guest bills and the Refresh button in the header.
// Run: node tests/e2e-guests.js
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
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const strip = () => page.textContent('#sync');
  const waitStrip = async (re, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (re.test(await strip())) return; await page.waitForTimeout(250); } throw new Error('strip: ' + await strip()); };
  const waitNotice = re => page.waitForFunction(r => new RegExp(r).test(document.querySelector('.notice')?.textContent || ''), re.source, { timeout: 15000 });
  try {
    await page.goto(base);
    await page.fill('#u', 'boss'); await page.fill('#p', 'boss123'); await page.check('#reg'); await page.click('button.primary'); await page.click('button.primary');
    await page.waitForSelector('#openForm');
    await page.click('#logout');
    await page.click('[data-user="ayu"]'); await page.fill('#p', 'ayu123'); await page.click('button.primary');
    await page.fill('#cash', '1387750'); await page.click('#openForm button.primary');
    await page.waitForSelector('.sell');
    await waitStrip(/Connected/);
    assert.ok(await page.isVisible('#refreshBtn'));
    step('Refresh button in the header');

    await page.click('[data-tab="bills"]');
    await page.click('[data-newguest]');
    await page.fill('#ngName', 'Maya Walkin');
    await page.screenshot({ path: shots + '/guests-1-form.png' });
    await page.click('#newGuestForm button[type=submit]');
    await waitNotice(/Guest added: Maya Walkin/);
    assert.ok((await page.textContent('#billList')).includes('Maya Walkin'));
    step('new guest shown in the list at once');
    await waitStrip(/Connected/);
    const ng = srv.env.book['New guest'].data.filter(r => r[2] === 'Maya Walkin');
    assert.strictEqual(ng.length, 1); assert.strictEqual(ng[0][5], 'Maya Walkin');
    step('new guest written to New guest (C and F)');

    await page.click('[data-tab="sell"]');
    await page.fill('#guestIn', 'maya');
    await page.waitForSelector('[data-sug="Maya Walkin"]');
    step('new guest suggested in Sell');

    await page.click('[data-tab="gear"]');
    await page.click('#refreshBtn');
    await waitNotice(/Refreshed/);
    await page.screenshot({ path: shots + '/guests-2-refresh.png' });
    step('Refresh works from any tab');

    // owner 25/12: a bill written "Booking <id>" (booking made with no name) shows the name Beds24 has now, and is found by it
    const r = []; r[0] = '25/12/2026'; r[1] = 'Income'; r[2] = 'Service'; r[3] = 'Restaurant'; r[4] = 1; r[6] = 75000; r[7] = 75000; r[8] = 'Bar POS';
    r[12] = 'Booking 98096509'; r[13] = 'Unpaid'; r[14] = '20261225202800439'; r[16] = 'Tempeh Schnitzel · Bar POS bill #57 (open)';
    srv.env.book['Entries'].data.push(r);
    require('vm').runInContext(fs.readFileSync(__dirname + '/../server/31.Beds24_sync.gs', 'utf8'), srv.env.ctx); // B24.placeholderNames
    srv.env.props.B24_PLACEHOLDER_NAMES = JSON.stringify({ 'Booking 98096509': 'Lisa' });
    await page.click('#refreshBtn'); await waitNotice(/Refreshed/);
    await page.click('[data-tab="bills"]');
    await page.fill('#billQ', '');
    await page.waitForFunction(() => /Lisa \(Booking 98096509\)/.test(document.querySelector('#billList')?.textContent || ''));
    await page.fill('#billQ', 'lisa');
    await page.waitForSelector('#billList [data-open="Booking 98096509"]');
    assert.match(await page.textContent('#billList [data-open="Booking 98096509"]'), /Lisa \(Booking 98096509\)/);
    await page.click('#billList [data-open="Booking 98096509"]');
    assert.strictEqual((await page.textContent('.bill h2')).trim(), 'Lisa (Booking 98096509)');
    assert.match(await page.textContent('.bill'), /Restaurant/);
    await page.screenshot({ path: shots + '/guests-3-placeholder-name.png', fullPage: true });
    assert.strictEqual(srv.env.book['Entries'].data.find(x => x[14] === '20261225202800439')[12], 'Booking 98096509', 'the line keeps its guest');
    await page.click('[data-tab="sell"]');
    await page.fill('#guestIn', 'lisa');
    await page.waitForSelector('[data-sug="Booking 98096509"]');
    assert.match(await page.textContent('[data-sug="Booking 98096509"]'), /Lisa \(Booking 98096509\)/);
    step('"Booking 98096509" shown and found as "Lisa (Booking 98096509)" in Guest bills and Sell; the sheet unchanged');
    assert.deepStrictEqual(errors, []);
    console.log('OK');
  } catch (e) { await page.screenshot({ path: shots + '/guests-fail.png', fullPage: true }); console.error(e); process.exitCode = 1; }
  finally { await browser.close(); srv.server.close(); }
})();
