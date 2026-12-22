// End-to-end (owner 22/12): a bill photographed on the reception phone, read by the AI (faked), checked on the reception
// computer — photo left, table right, orange / red, one category per line — validated as one expense per category,
// the stock lines to the POS, the choices learnt; an open bill holds the shift close. Run: node dev/tests/e2e-bills.js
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
  const pos = call({ action: 'login', username: 'boss', password: 'boss123', deviceId: 'pos' }).token;
  call({ action: 'by_items', token: pos, items: [
    { id: 'telur', name: 'telur', en: 'eggs', unit: 'pcs', kind: 'restaurant', packs: [{ id: 'telur-tray-30', name: 'Telur 1 tray (30 butir)' }] },
    { id: 'tomat', name: 'tomat', en: 'tomatoes', unit: 'g', kind: 'restaurant', packs: [] },
    { id: 'sunlight', name: 'sunlight', en: 'dish soap', unit: 'ml', kind: 'cleaning', packs: [] }] });
  env.props.AI_KEY = 'sk-test';
  env.ctx.UrlFetchApp = { fetch: () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({
    readable: true, shop: 'Toko Meno', total: 145000, lines: [
      { written: 'telor 1 tray', name: 'Eggs', qty: 1, unit: 'pack', pack_id: 'telur-tray-30', price: 70000, category: 'Restaurant', item_id: 'telur', sure: true, legible: true },
      { written: 'gas', name: 'Gas refill', qty: 1, unit: 'pcs', pack_id: '', price: 25000, category: 'Restaurant', item_id: '', sure: true, legible: true },
      { written: 'sunlite', name: 'Dish soap', qty: 2, unit: 'pcs', pack_id: '', price: 30000, category: 'Cleaning', item_id: '', sure: false, legible: true },
      { written: 'xx??', name: '', qty: 1, unit: 'pcs', pack_id: '', price: 20000, category: '', item_id: '', sure: false, legible: false }] }) }] }) }) };

  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const login = async (page) => {
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base);
    await page.fill('#u', 'boss'); await page.fill('#p', 'boss123'); await page.check('#reg'); await page.click('button.primary'); await page.click('button.primary');
    await page.waitForSelector('#openForm, .sell');
    await page.click('#logout');
    await page.click('[data-user="ayu"]'); await page.fill('#p', 'ayu123'); await page.click('button.primary');
    await page.waitForSelector('#openForm, .sell');
  };
  try {
    // the phone: only the photo
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
    await login(phone);
    await phone.fill('#cash', '1000000'); await phone.click('#openForm button.primary');
    await phone.waitForSelector('.sell');
    await phone.click('[data-tab="expenses"]'); await phone.waitForSelector("#billSlot .bills");
    await phone.setInputFiles('[data-billcam]', __dirname + '/../../icon-192.png');
    await phone.waitForFunction(() => /Sent ✓ 4 line\(s\) read/.test(document.querySelector("#billSlot").innerText), null, { timeout: 15000 }).catch(async e => { console.log("SLOT", await phone.innerText("#billSlot")); throw e; });
    await phone.screenshot({ path: `${shots}/bill01-phone.png`, fullPage: true });
    step('phone: "📷 New bill" → sent, 4 lines read, waits for the computer');

    // the computer: the check
    const pc = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
    await login(pc);
    await pc.waitForSelector('.sell');
    await pc.click('[data-tab="expenses"]');
    await pc.waitForSelector('[data-billopen]', { timeout: 15000 });
    await pc.click('[data-billopen]');
    await pc.waitForSelector('.billcheck .btab');
    const flags = await pc.$$eval('.btab tbody tr', trs => trs.map(tr => [tr.className.trim(), [...tr.querySelectorAll('td.bad')].length]));
    assert.deepStrictEqual(flags, [['', 0], ['', 0], ['', 1], ['unread', 2]], JSON.stringify(flags));
    assert.ok(await pc.$('.billphoto img'), 'the photo on the left');
    assert.ok(await pc.$eval('[data-billsave]', b => b.disabled), 'red boxes: cannot validate');
    await pc.screenshot({ path: `${shots}/bill02-check.png` });
    step('computer: photo left, table right; sunlite orange with no stock item (red), the unreadable line red; Validate disabled');

    // fix: sunlite = sunlight; the unreadable line is tomatoes
    await pc.selectOption('[data-bl="2"][data-k="item"]', 'sunlight');
    await pc.selectOption('[data-bl="3"][data-k="category"]', 'Restaurant');
    await pc.selectOption('[data-bl="3"][data-k="item"]', 'tomat');
    await pc.fill('[data-bl="3"][data-k="qty"]', '0.5'); await pc.dispatchEvent('[data-bl="3"][data-k="qty"]', 'change');
    await pc.selectOption('[data-bl="3"][data-k="unit"]', 'kg');
    await pc.click('[data-bpay="Cash"]');
    assert.match(await pc.innerText('.billcheck'), /Will write 2 expense\(s\): Restaurant Rp 115\.000 \(2 to the stock\) · Cleaning Rp 30\.000 \(1 to the stock\)/);
    await pc.screenshot({ path: `${shots}/bill03-fixed.png` });
    assert.ok(!(await pc.$eval('[data-billsave]', b => b.disabled)));
    await pc.click('[data-billsave]');
    await pc.waitForFunction(() => /Recorded ✓ 2 expense/.test(document.querySelector('#billSlot').innerText), null, { timeout: 15000 });
    for (let i = 0; i < 80 && !(book['Buy_Lines'] && book['Buy_Lines'].data.length >= 4 && book['Entries'].data.filter(r => r[1] === 'Expense').length >= 2); i++) await pc.waitForTimeout(250);
    const exp = book['Entries'].data.filter(r => r[1] === 'Expense').map(r => [r[3], r[11]]);
    assert.deepStrictEqual(exp.sort(), [['Cleaning', 30000], ['Restaurant', 115000]].sort(), JSON.stringify(exp));
    const bl = book['Buy_Lines'].data.slice(1).map(r => [r[3], r[4], r[6], r[7]]);
    assert.deepStrictEqual(bl, [['Restaurant', 'telur', 1, 'pack:telur-tray-30'], ['Restaurant', 'tomat', 0.5, 'kg'], ['Cleaning', 'sunlight', 2, 'pcs']], JSON.stringify(bl));
    assert.ok(book['Buy_Words'].data.some(r => r[0] === 'sunlite' && r[1] === 'Cleaning' && r[2] === 'sunlight'), 'sunlite learnt');
    assert.strictEqual(book['Bill_Queue'].data[1][4], 'done');
    step('validated: 2 expenses (Restaurant 115.000, Cleaning 30.000), 3 lines to the POS stock (gas not), "sunlite" learnt, bill closed');
    assert.deepStrictEqual(errors, [], 'no page error');
    console.log('e2e-bills: all OK');
  } finally { await browser.close(); srv.server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
