// End-to-end, on a phone screen: photo of the note read by the AI (fake Claude), lines checked and corrected, one more
// line found by searching the POS items, the expense recorded → Buy_Lines in the sheet → pos_guests gives it to the POS.
// Run: node tests/e2e-buys.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);

(async () => {
  const srv = await start();
  const env = srv.env, book = env.book;
  const base = `http://localhost:${srv.port}/`;
  const call = b => JSON.parse(env.ctx.doPost({ postData: { contents: JSON.stringify(b) } }).text);
  // the POS sends its items (its account = a manager)
  const pos = call({ action: 'login', username: 'boss', password: 'boss123', deviceId: 'pos' }).token;
  assert.strictEqual(call({ action: 'by_items', token: pos, items: [
    { id: 'telur', name: 'telur', en: 'eggs', unit: 'pcs', kind: 'restaurant', packs: [{ id: 'telur-tray-30', name: 'Telur 1 tray (30 butir)' }] },
    { id: 'tomat', name: 'tomat', en: 'tomatoes', unit: 'g', kind: 'restaurant', packs: [] },
    { id: 'timun', name: 'timun', en: 'cucumber', unit: 'g', kind: 'restaurant', packs: [] },
    { id: 'sunlight', name: 'sunlight', en: 'dish soap', unit: 'ml', kind: 'cleaning', packs: [] }] }).n, 4);
  // Claude, faked: what it reads on the note
  env.props.AI_KEY = 'sk-test';
  env.ctx.UrlFetchApp = { fetch: () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({
    readable: true, shop: 'Toko Meno', total: 95000, lines: [
      { written: 'telor 1 tray', item_id: 'telur', qty: 1, unit: 'pack', pack_id: 'telur-tray-30', price: 60000 },
      { written: 'tomat 1kg', item_id: 'tomat', qty: 1, unit: 'kg', pack_id: '', price: 20000 }] }) }] }) }) };

  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const notice = re => page.waitForFunction(r => new RegExp(r).test(document.querySelector('.notice')?.textContent || ''), re.source, { timeout: 15000 });
  try {
    await page.goto(base);
    await page.fill('#u', 'boss'); await page.fill('#p', 'boss123'); await page.check('#reg'); await page.click('button.primary'); await page.click('button.primary');
    await page.waitForSelector('#openForm');
    await page.click('#logout');
    await page.click('[data-user="ayu"]'); await page.fill('#p', 'ayu123'); await page.click('button.primary');
    await page.fill('#cash', '1000000'); await page.click('#openForm button.primary');
    await page.waitForSelector('.sell');
    await page.click('[data-tab="expenses"]'); await page.waitForSelector('#expForm');
    await page.click('[data-item="Restaurant"]');
    await page.waitForSelector('.b-lines');
    await page.screenshot({ path: `${shots}/b01-restaurant-phone.png`, fullPage: true });
    step('Restaurant on a phone: the photo button and "What was bought"');

    await page.setInputFiles('[data-bcam]', __dirname + '/../../icon-192.png');
    await page.waitForFunction(() => document.querySelectorAll('.bline').length === 2, null, { timeout: 15000 });
    assert.match(await page.textContent('.b-msg'), /read 2 line\(s\) from Toko Meno/);
    assert.strictEqual(await page.inputValue('#expAmount'), '95.000', 'the total read fills the amount');
    assert.strictEqual(await page.$eval('[data-bunit="0"]', s => s.value), 'pack:telur-tray-30');
    assert.ok(Object.values(env.drive.files).some(f => /Restaurant \(Ayu\)\.jpg$/.test(f.name)), 'the photo is in Drive');
    await page.screenshot({ path: `${shots}/b02-read-by-ai.png`, fullPage: true });
    step('photo taken: kept in Drive, 2 lines proposed, total in the amount');

    // correct: tomat was 0.5 kg; add timun by searching "cucum"
    await page.fill('[data-bqty="1"]', '0.5');
    await page.click('[data-badd]');
    await page.type('[data-bq="2"]', 'cucum');
    await page.waitForSelector('[data-bsug="2"]:not([hidden]) button');
    await page.click('[data-bsug="2"] button');
    await page.fill('[data-bqty="2"]', '2');
    await page.selectOption('[data-bunit="2"]', 'pcs');
    await page.fill('[data-bprice="2"]', '15000');
    await page.check('[data-brare="2"]');
    assert.match(await page.textContent('[data-bl="2"] .bl-tag'), /in the POS/);
    await page.click('[data-epay="Cash"]');
    await page.screenshot({ path: `${shots}/b03-before-record.png`, fullPage: true });
    await page.click('#expForm button[type=submit]');
    await notice(/Expense recorded: Restaurant, Rp 95\.000, Cash\. 3 line\(s\) go to the bar POS stock/);
    await page.waitForFunction(() => /Connected/.test(document.querySelector('#sync')?.textContent || ''), null, { timeout: 30000 });
    for (let i = 0; i < 40 && !book['Buy_Lines']; i++) await page.waitForTimeout(250);
    const rows = book['Buy_Lines'].data.slice(1);
    assert.deepStrictEqual(rows.map(r => [r[4], r[6], r[7], r[8], r[9], r[11]]), [
      ['telur', 1, 'pack:telur-tray-30', 60000, '', 'Toko Meno'], ['tomat', 0.5, 'kg', 20000, '', 'Toko Meno'], ['timun', 2, 'pcs', 15000, 'yes', 'Toko Meno']]);
    const buys = call({ action: 'pos_guests', token: pos }).buys;
    assert.deepStrictEqual(buys.map(b => [b.object, b.lines.length, b.gone]), [['Restaurant', 3, false]]);
    step('recorded: 3 lines in Buy_Lines, the bar POS can read them');

    // another expense (Maintenance): photo kept, no lines asked
    await page.click('[data-item="Maintenance"]');
    assert.strictEqual(await page.$('.b-lines'), null, 'no lines for Maintenance');
    assert.ok(await page.$('[data-bcam]'), 'the photo button stays');
    await page.screenshot({ path: `${shots}/b04-maintenance.png`, fullPage: true });
    step('Maintenance: photo button only');
    assert.deepStrictEqual(errors, []);
    console.log('e2e-buys: all OK');
  } catch (e) {
    await page.screenshot({ path: `${shots}/b-fail.png`, fullPage: true }).catch(() => {});
    console.error(e); console.error('page errors:', errors); process.exitCode = 1;
  } finally { await browser.close(); srv.server.close(); }
})();
