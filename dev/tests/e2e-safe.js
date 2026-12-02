// End-to-end (owner 02/12): the count of the reception safe — blind, differences, the staff fix and explain, finish and print.
// Run: node dev/tests/e2e-safe.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);
const tsAt = ms => new Date(ms + 8 * 3600000).toISOString().replace(/\D/g, '').slice(0, 17);
const dayAt = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);

(async () => {
  const srv = await start();
  const m = srv.env.book['Entries Manual'];
  const H = h => Date.now() - h * 3600000;
  const row = (h, type, obj, real, cost, pay, author, comment) => {
    const r = Array(17).fill(''); r[0] = new Date(H(h)); r[1] = type; r[3] = obj; r[7] = real; r[11] = cost; r[13] = pay; r[14] = author; r[15] = comment; r[16] = tsAt(H(h));
    m.data.push(r);
  };
  row(30, 'Cash-out', '', '', 1200000, '', 'r1@x', '');
  row(28, 'BAR Cash-out', '', 850000, '', 'Extern cash', 'bar@x', 'Bar till service #41: counted 900000, expected 900000, difference 0');
  row(10, 'Expense', 'Cash Supply', '', 500000, 'Extern Cash', 'r2@x', '');
  const base = `http://localhost:${srv.port}/`;
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : {});
  const errors = [];
  try {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    p.on('pageerror', e => errors.push(e.message));
    p.on('dialog', d => d.accept('all good'));
    await p.addInitScript(() => { window.__prints = []; window.print = () => window.__prints.push(document.getElementById('printArea')?.innerText || ''); });
    await p.goto(base);
    await p.fill('#u', 'boss'); await p.fill('#p', 'boss123'); await p.check('#reg'); await p.click('button.primary'); await p.click('button.primary');
    await p.waitForSelector('#openForm');
    await p.click('#logout');
    await p.click('[data-user="ayu"]'); await p.fill('#p', 'ayu123'); await p.click('button.primary');
    await p.fill('#cash', '100000'); await p.click('#openForm button.primary');
    await p.waitForSelector('[data-tab="safe"]');
    await p.click('[data-tab="safe"]');
    await p.waitForSelector('[data-sc="start"]');
    await p.click('[data-sc="start"]');
    await p.waitForSelector('text=Write the name of the receptionist who counts with you');
    assert.match(await p.innerText('.sctip'), /shift handover/);
    await p.fill('#scStartSecond', 'Dewa');
    await p.click('[data-sc="start"]');
    await p.waitForSelector('#scCash');
    assert.strictEqual(await p.locator('text=Expected by the system').count(), 0, 'blind');
    assert.match(await p.innerText('.safe .lead'), /period 01\/\d\d 00:00 →/);
    // tickets: the reception closing written wrong (1 250 000), the bar envelope forgotten, the supply typed twice
    const add = async (kind, day, amount) => {
      const before = await p.locator('.sctickets tbody tr').count();
      await p.click(`[data-sc="add"][data-kind="${kind}"]`);
      await p.waitForFunction(n => document.querySelectorAll('.sctickets tbody tr').length === n + 1, before);
      const n = before + 1;
      const tr = p.locator('.sctickets tbody tr').nth(n - 1);
      await tr.locator('input[type=date]').fill(day);
      await tr.locator('input.amt').fill(String(amount));
    };
    await add('desk', dayAt(H(30)), 1250000);
    await add('supply', dayAt(H(10)), 500000);
    await add('supply', dayAt(H(10)), 500000);
    await p.fill('#scCash', '1000000');
    await p.waitForSelector('text=3 tickets');
    await p.screenshot({ path: shots + '/safe-blind.png' });
    await p.click('[data-sc="send"]');
    await p.waitForSelector('text=Send this count?');
    await p.click('[data-sc="send"]');
    await p.waitForSelector('text=Expected by the system');
    await p.waitForSelector('text=The first count is printing');
    for (let i = 0; i < 20 && !(await p.evaluate(() => window.__prints.length)); i++) await p.waitForTimeout(300);
    const pf = (await p.evaluate(() => window.__prints))[0];
    assert.match(pf, /FIRST COUNT \(as sent\)/); assert.match(pf, /1\.000\.000/); assert.match(pf, /Signed before looking for mistakes/);
    await p.emulateMedia({ media: 'print' }); await p.screenshot({ path: shots + '/safe-print-first.png', fullPage: true }); await p.emulateMedia({ media: 'screen' });
    step('sent: the first count prints at once, to sign even with differences');
    const gaps = await p.locator('.scgaps li').allInnerTexts();
    assert.strictEqual(gaps.length, 4, gaps.join('\n'));
    assert.ok(gaps.some(g => /no ticket found/.test(g) && /Bar POS/.test(g) && /service #41/.test(g)), gaps.join('\n'));
    assert.ok(gaps.some(g => /ticket Rp 1\.250\.000, system Rp 1\.200\.000/.test(g) && /Ayu/.test(g)));
    assert.ok(gaps.some(g => /nothing in the system/.test(g)));
    assert.ok(gaps.some(g => /Cash in the safe: counted Rp 1\.000\.000, expected Rp 1\.550\.000/.test(g)));
    await p.screenshot({ path: shots + '/safe-gaps.png', fullPage: true });
    step('blind count sent: 4 differences with time, person and source');
    // the staff fix: found the bar envelope, remove the double ticket, recount
    await p.click('[data-sc="editopen"]');
    await p.waitForSelector('.sctickets tbody tr');
    await p.locator('.sctickets tbody tr').nth(2).locator('[data-sc="del"]').click();
    await p.waitForFunction(() => document.querySelectorAll('.sctickets tbody tr').length === 2);
    await add('bar', dayAt(H(28)), 850000);
    await p.fill('#scCash', '1550000');
    await p.click('[data-sc="editsave"]');
    await p.waitForSelector('text=1 difference · 1 not explained');
    await p.fill('.scgaps [data-note]', 'Ticket written 1 250 000 by mistake, envelope has 1 200 000');
    await p.click('.scgaps [data-sc="note"]');
    await p.waitForSelector('text=1 difference · 0 not explained');
    step('fixed by the staff, the last difference explained; first count kept');
    assert.match(await p.innerText('.safe'), /First count \(kept\): cash Rp 1\.000\.000, 3 tickets, 4 differences/);
    await p.fill('#scGiven', '1500000');
    await p.waitForSelector('text=Rp 50.000');
    await p.click('[data-sc="finish"]');
    await p.waitForSelector('text=Finish and print the sheet to sign?');
    await p.click('[data-sc="finish"]');
    await p.waitForSelector('text=Count finished');
    for (let i = 0; i < 20 && !(await p.evaluate(() => window.__prints.length)); i++) await p.waitForTimeout(300);
    for (let i = 0; i < 20 && (await p.evaluate(() => window.__prints.length)) < 2; i++) await p.waitForTimeout(300);
    const pr = (await p.evaluate(() => window.__prints))[1];
    assert.match(pr, /CORRECTED COUNT/); assert.match(pr, /In Bar/); assert.match(pr, /Reception 3/); assert.match(pr, /envelope has 1 200 000/);
    await p.emulateMedia({ media: 'print' }); await p.screenshot({ path: shots + '/safe-print.png', fullPage: true }); await p.emulateMedia({ media: 'screen' });
    step('finished: 1 500 000 to Seb, 50 000 left; the sheet prints with the signature boxes');
    // Seb checks it
    await p.waitForSelector('text=Everything is in the sheet', { timeout: 30000 });
    await p.click('#logout');
    await p.click('[data-act="typed"]'); await p.fill('#u', 'boss'); await p.fill('#p', 'boss123'); await p.click('button.primary');
    await p.click('[data-tab="safe"]');
    await p.waitForSelector('[data-sc="review"]');
    const nPrints = await p.evaluate(() => window.__prints.length);
    await p.click('[data-sc="print"][data-which="first"]');
    for (let i = 0; i < 20 && (await p.evaluate(() => window.__prints.length)) <= nPrints; i++) await p.waitForTimeout(300);
    assert.match((await p.evaluate(() => window.__prints)).slice(-1)[0], /FIRST COUNT/);
    assert.match(await p.innerText('.schist'), /1 diff\. · 0 not explained/);
    assert.match(await p.innerText('.schist'), /first count had differences/);
    await p.click('[data-sc="review"]');
    await p.waitForSelector('.schist >> text=Checked');
    assert.match(await p.innerText('.safe'), /Rp 50\.000 \(left at the last count\)/);
    step('Seb sees it, marks it checked; the next count starts with 50 000');
    assert.deepStrictEqual(errors, []);
    console.log('e2e-safe: OK');
  } finally { await browser.close(); srv.server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
