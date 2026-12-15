// End-to-end TEMPORARY bar cash-out: Chrome + real server code on a fake sheet, with an Internet cut.
// Run: node tests/e2e-bar.js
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
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource: net::ERR_(EMPTY_RESPONSE|INTERNET_DISCONNECTED|CONNECTION_RESET)/.test(m.text())) errors.push(m.text()); });
  const book = srv.env.book;
  const strip = () => page.textContent('#sync');
  const waitStrip = async (re, ms = 30000) => {
    const t = Date.now();
    while (Date.now() - t < ms) { if (re.test(await strip())) return; await page.waitForTimeout(250); }
    throw new Error('strip never matched ' + re + ', got: ' + (await strip()));
  };
  const waitNotice = re => page.waitForFunction(r => new RegExp(r).test(document.querySelector('.notice')?.textContent || ''), re.source, { timeout: 15000 });
  const figure = async i => (await page.$$eval('.figures.row4 dd', els => els.map(e => e.textContent)))[i];
  // owner 15/12: 7 tabs — Partners is a button of Sell; This shift, Card and Bar cash-out are in the Shift tab ('close')
  const tab = async k => {
    if (k === 'partners') { await page.click('[data-tab="sell"]'); await page.waitForSelector('[data-tab="sell"][aria-selected="true"]'); await page.click('.selltools .partners'); await page.waitForSelector('#pBack'); return; }
    const t = ({ shift: 'close', card: 'close', bar: 'close' })[k] || k;
    if (t === 'close' && await page.$(`[data-tab=\"${t}\"][aria-selected=\"true\"]`)) { if (k === 'bar' && !(await page.$eval('details.spbar', e => e.open))) await page.click('details.spbar > summary'); return; } // already there
    await page.click(`[data-tab="${t}"]`); await page.waitForSelector(`[data-tab="${t}"][aria-selected="true"]`);
    if (k === 'bar' && !(await page.$eval('details.spbar', e => e.open))) await page.click('details.spbar > summary');
  };
  const expenses = () => book['Entries'].data.slice(1).filter(r => r[1] === 'Expense');

  try {
    await page.goto(base);
    await page.fill('#u', 'boss'); await page.fill('#p', 'boss123'); await page.check('#reg'); await page.click('button.primary'); await page.click('button.primary');
    await page.waitForSelector('#openForm');
    await page.click('#logout');
    await page.click('[data-user="ayu"]'); await page.fill('#p', 'ayu123'); await page.click('button.primary');
    await page.fill('#cash', '1000000'); await page.click('#openForm button.primary');
    await page.waitForSelector('.sell');
    await waitStrip(/Connected/);

    await tab('bar');
    await page.fill('#barAmount', '600000');
    await page.click('#barForm button[type=submit]');
    await page.waitForSelector('#barForm .inline.warn');
    await page.screenshot({ path: `${shots}/b01-bar.png`, fullPage: true });
    await page.click('#barForm button[type=submit]');
    await waitNotice(/Bar cash-out recorded: Rp 600\.000/);
    await waitStrip(/Connected/);
    const row = book['Entries Manual'].data.find(r => r[1] === 'BAR Cash-out');
    assert.deepStrictEqual([row[7], row[13], row[14]], [600000, 'Extern cash', 'r1@x']);
    assert.strictEqual(await figure(3), 'Rp 1.000.000');
    step('bar cash-out written in Entries Manual like the old sheet; reception box unchanged');

    // owner 02/12: the same amount again today = "Already recorded?" first
    await page.fill('#barAmount', '600000');
    await page.click('#barForm button[type=submit]');
    await page.waitForSelector('#barForm .dupwarn');
    assert.match(await page.innerText('#barForm .dupwarn'), /Already recorded\? A bar cash-out of the same amount is already noted today: Rp 600\.000 at \d\d:\d\d/);
    await page.screenshot({ path: `${shots}/b02-bar-duplicate.png`, fullPage: true });
    await page.click('#barForm [data-barcancel]');
    await page.waitForSelector('#barForm .dupwarn', { state: 'detached' });
    assert.strictEqual(book['Entries Manual'].data.filter(r => r[1] === 'BAR Cash-out').length, 1, 'Cancel: nothing written');
    await page.click('#barForm button[type=submit]');
    await page.waitForSelector('#barForm .dupwarn');
    await page.click('#barForm [data-anyway]');
    for (let i = 0; i < 60 && book['Entries Manual'].data.filter(r => r[1] === 'BAR Cash-out').length < 2; i++) await page.waitForTimeout(500);
    assert.strictEqual(book['Entries Manual'].data.filter(r => r[1] === 'BAR Cash-out').length, 2, 'Record anyway: written');
    // another amount: no warning, the usual confirmation
    await page.fill('#barAmount', '250000');
    await page.click('#barForm button[type=submit]');
    await page.waitForSelector('#barForm .inline.warn');
    assert.strictEqual(await page.locator('#barForm .dupwarn').count(), 0);
    await page.click('#barForm [data-barcancel]');
    step('same amount the same day: "Already recorded?", Cancel writes nothing, "Record anyway" writes it');

    // expenses: the same
    await tab('expenses');
    const expense = async () => {
      await page.click('[data-item]');
      await page.fill('#expAmount', '75000');
      await page.click('[data-epay="Cash"]');
      await page.click('#expForm button[type=submit]');
    };
    await expense();
    for (let i = 0; i < 60 && expenses().filter(r => r[11] === 75000).length < 1; i++) await page.waitForTimeout(500);
    await expense();
    await page.waitForSelector('#expForm .dupwarn');
    assert.match(await page.innerText('#expForm .dupwarn'), /Already recorded\? An expense of the same amount is already noted today: .*Rp 75\.000 at \d\d:\d\d by /);
    await page.click('#expForm [data-dupcancel]');
    assert.strictEqual(expenses().filter(r => r[11] === 75000).length, 1);
    await page.click('#expForm button[type=submit]');
    await page.waitForSelector('#expForm .dupwarn');
    await page.click('#expForm button[type=submit]');
    for (let i = 0; i < 60 && expenses().filter(r => r[11] === 75000).length < 2; i++) await page.waitForTimeout(500);
    assert.strictEqual(expenses().filter(r => r[11] === 75000).length, 2);
    step('expense: same warning, Cancel / Record anyway');
    assert.deepStrictEqual(errors, []);
    console.log('\nE2E BAR OK');
  } catch (e) {
    console.error('E2E BAR FAILED:', e.message, '\nconsole errors:', errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    srv.server.close();
  }
})();
