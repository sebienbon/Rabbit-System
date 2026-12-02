// End-to-end (owner 02/12): kasbon from the Cash box tab (limit, receipt), an exception, cash supply from the main safe.
// Run: node dev/tests/e2e-kasbon.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);

(async () => {
  const srv = await start();
  const hostel = new Date(Date.now() + 8 * 3600000);
  const day16 = new Date(Date.UTC(hostel.getUTCFullYear(), hostel.getUTCMonth(), 16, 2, 0, 0));
  srv.env.ctx.SAFE._clock(() => day16);
  const base = `http://localhost:${srv.port}/`;
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : {});
  const errors = [];
  try {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    p.on('pageerror', e => errors.push(e.message));
    await p.addInitScript(() => { window.__prints = []; window.print = () => window.__prints.push(document.getElementById('printArea')?.innerText || ''); });
    await p.goto(base);
    await p.fill('#u', 'boss'); await p.fill('#p', 'boss123'); await p.check('#reg'); await p.click('button.primary'); await p.click('button.primary');
    await p.waitForSelector('#openForm');
    await p.click('#logout');
    await p.click('[data-user="dewa"]'); await p.fill('#p', 'dewa123'); await p.click('button.primary');
    await p.fill('#cash', '1000000'); await p.click('#openForm button.primary');
    await p.waitForSelector('[data-tab="cash"]');
    await p.click('[data-tab="cash"]');
    await p.waitForSelector('#kbStaff');
    const opts = await p.$$eval('#kbStaff option', os => os.map(o => [o.textContent, o.disabled]));
    assert.ok(opts.some(([t, dis]) => /Dewa Ketut Sutama — not to yourself/.test(t) && dis), JSON.stringify(opts));
    assert.ok(!opts.some(([t]) => /Boss|Food|Kos kosan/.test(t)));
    step('the list: staff of Data activities, not Boss; Dewa cannot give one to himself');
    await p.selectOption('#kbStaff', 'Pak Haji Mugeni');
    await p.fill('#kbAmount', '900000');
    await p.waitForSelector('text=can receive Rp 800.000 now');
    await p.fill('#kbAmount', '500000');
    await p.click('#kbForm button[type=submit]');
    await p.waitForSelector('text=Give Rp 500.000 to Pak Haji Mugeni from the safe?');
    await p.click('#kbForm button[type=submit]');
    await p.waitForSelector('text=Kasbon given: Rp 500.000 to Pak Haji Mugeni');
    const prints = await p.evaluate(() => window.__prints);
    assert.strictEqual(prints.length, 1);
    assert.match(prints[0], /KASBON/); assert.match(prints[0], /Pak Haji Mugeni/); assert.match(prints[0], /Rp 500\.000/); assert.match(prints[0], /Received by/);
    assert.strictEqual(prints[0].match(/KASBON/g).length, 1, 'one copy'); assert.ok(!/Diterima|Jumlah/.test(prints[0]), 'English only');
    const row = srv.env.book['Entries Manual'].data.find(r => /^Kasbon/.test(String(r[15] || '')));
    assert.ok(row && row[3] === 'Pak Haji Mugeni' && row[11] === 500000 && row[13] === 'Extern Cash');
    await p.screenshot({ path: shots + '/kasbon.png' });
    await p.emulateMedia({ media: 'print' }); await p.screenshot({ path: shots + '/kasbon-receipt.png', fullPage: true }); await p.emulateMedia({ media: 'screen' });
    step('kasbon given: written on the safe, receipt printed with the two signatures');
    await p.selectOption('#kbStaff', 'Pak Haji Mugeni');
    await p.fill('#kbAmount', '400000');
    await p.waitForSelector('text=can receive Rp 300.000 now');
    assert.strictEqual(await p.locator('[data-kballow]').count(), 0, 'staff cannot write an exception');
    step('the limit: Rp 300.000 left this month');
    // the manager writes an exception
    await p.waitForSelector('text=Everything is in the sheet', { timeout: 30000 });
    await p.click('#logout');
    await p.click('[data-act="typed"]'); await p.fill('#u', 'boss'); await p.fill('#p', 'boss123'); await p.click('button.primary');
    await p.click('[data-tab="cash"]');
    await p.waitForSelector('[data-kballow]');
    await p.click('[data-kballow]');
    await p.selectOption('#kaStaff', 'Pak Haji Mugeni');
    await p.fill('#kaAmount', '200000');
    await p.fill('#kaUntil', day16.toISOString().slice(0, 10).replace(/-\d\d$/, '-28'));
    await p.fill('#kaReason', 'boat ticket home');
    await p.click('#kbAllow button[type=submit]');
    await p.waitForSelector('text=Exception written');
    await p.selectOption('#kbStaff', 'Pak Haji Mugeni');
    const t = await p.$eval('#kbStaff', s => s.selectedOptions[0].textContent);
    assert.match(t, /Rp 500\.000 left · had Rp 500\.000 · exception/);
    step('exception by the manager: 300 000 + 200 000 left');
    await p.fill('#kbCapIn', '1000000');
    await p.click('#kbCap button');
    await p.waitForSelector('text=New limit: Rp 1.000.000');
    await p.selectOption('#kbStaff', 'Pak Haji Mugeni');
    assert.match(await p.$eval('#kbStaff', s => s.selectedOptions[0].textContent), /Rp 700\.000 left/);
    step('the manager changes the limit to 1 000 000');
    // cash supply from the main safe
    await p.fill('#supAmount', '250000');
    await p.check('#supMain');
    await p.click('#supForm button[type=submit]');
    await p.waitForSelector('text=from the MAIN safe?');
    await p.click('#supForm button[type=submit]');
    await p.waitForSelector('text=from the main safe: Seb gets an email');
    for (let i = 0; i < 30 && !srv.env.book['Entries Manual'].data.some(r => r[3] === 'Cash Supply'); i++) await p.waitForTimeout(500);
    const sup = srv.env.book['Entries Manual'].data.filter(r => r[3] === 'Cash Supply');
    assert.deepStrictEqual(sup.map(r => r[15]), ['Main safe', 'Main safe']);
    step('cash supply from the main safe: noted, email sent');
    assert.deepStrictEqual(errors, []);
    console.log('e2e-kasbon: OK');
  } finally { await browser.close(); srv.server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
