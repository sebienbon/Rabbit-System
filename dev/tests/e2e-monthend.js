// End-to-end (owner 08/12): the month-end tasks of the reception — orange banner on the last day, the list ticked with
// the name and the time, red banner the next days until everything is ticked, the safe count ticks itself.
// Run: node dev/tests/e2e-monthend.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);
const at = (y, m, d, h = 10, min = 0) => new Date(Date.UTC(y, m - 1, d, h - 8, min)); // hostel time

(async () => {
  const srv = await start();
  const setDay = d => srv.env.ctx.MONTHEND._clock(() => d);
  setDay(at(2026, 12, 31, 10));
  const base = `http://localhost:${srv.port}/`;
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : {});
  const errors = [];
  try {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(base);
    await p.fill('#u', 'boss'); await p.fill('#p', 'boss123'); await p.check('#reg'); await p.click('button.primary'); await p.click('button.primary');
    await p.waitForSelector('#openForm');
    // the manager sees it too
    await p.waitForSelector('.mebanner[data-tone="orange"]');
    await p.click('#logout');
    await p.click('[data-user="ayu"]'); await p.fill('#p', 'ayu123'); await p.click('button.primary');
    await p.waitForSelector('#openForm');
    const banner = await p.innerText('.mebanner');
    assert.match(banner, /Last day of December 2026: 4 month-end tasks to do today/);
    await p.screenshot({ path: shots + '/monthend-banner-orange.png' });
    step('last day: orange banner at the top, for every account, before the shift is open');

    await p.click('.mebanner');
    await p.waitForSelector('.monthend');
    const panel = await p.innerText('.monthend');
    assert.match(panel, /Month-end tasks · December 2026/);
    assert.match(panel, /Unpaid guests \(rooms and bar\)/); assert.match(panel, /Alice Example/, 'the unpaid list is ready');
    // owner 12/12 (T-20261212-01): the bar notes are in the list, no more "open the bar POS"; staff = nothing to do.
    assert.doesNotMatch(panel, /open the bar POS/i); assert.match(panel, /bar notes still open/);
    assert.match(panel, /Staff: nothing to do/); assert.match(panel, /Sheet: N waiting/);
    assert.match(panel, /Custom report/); assert.match(panel, /balance must be 0/);
    assert.match(panel, /Open your shift first/);
    assert.strictEqual(await p.locator('[data-me="tick"][data-task="safe"]').count(), 0, 'the safe count waits for the 1st');
    await p.screenshot({ path: shots + '/monthend-list.png', fullPage: true });
    await p.click('[data-me="lang"]');
    await p.waitForSelector('text=Tugas akhir bulan · December 2026');
    assert.match(await p.innerText('.monthend'), /Tamu belum bayar/);
    await p.click('[data-me="lang"]');
    await p.waitForSelector('text=Month-end tasks · December 2026');
    step('the list: what to do for each task (EN / ID), the unpaid guests listed');

    await p.fill('[data-menote="unpaid"]', 'Alice still here, pays tomorrow');
    await p.click('[data-me="tick"][data-task="unpaid"]');
    await p.waitForSelector('.metask.done[data-key="unpaid"]');
    assert.match(await p.innerText('.metask[data-key="unpaid"]'), /Ayu 31\/12 \d\d:\d\d · Alice still here, pays tomorrow/);
    const row = srv.env.book['UI_MonthEnd'].data[1];
    assert.deepStrictEqual([row[0], row[1], row[3], row[4], row[5]], ['2026-12', 'unpaid', 'ayu', 'Ayu', 'Alice still here, pays tomorrow']);
    step('ticked with the name, the time and the note (tab UI_MonthEnd)');

    // open the shift: the tasks open their tab
    await p.click('[data-me="close"]');
    await p.waitForFunction(() => !document.querySelector('.monthend'));
    await p.fill('#cash', '1387750'); await p.click('#openForm button.primary');
    await p.waitForSelector('[data-tab="sell"]');
    assert.match(await p.innerText('.mebanner'), /3 month-end tasks/);
    await p.click('.mebanner');
    await p.waitForSelector('.monthend');
    await p.click('[data-me="go"][data-task="partners"]');
    await p.waitForSelector('[data-tab="sell"][aria-selected="true"]'); await p.waitForSelector('#pBack');
    step('"Open Partners" goes to Sell › Partners (owner 15/12: no Partners tab)');

    await p.click('.mebanner');
    await p.waitForSelector('.monthend');
    for (const k of ['beds24', 'commissions']) { await p.click(`[data-me="tick"][data-task="${k}"]`); await p.waitForSelector(`.metask.done[data-key="${k}"]`); }
    // nothing ticked without Internet
    await p.evaluate(u => fetch(u + '__net?down=1'), base);
    await p.click('[data-me="tick"][data-task="partners"]');
    await p.waitForSelector('text=No Internet: nothing ticked');
    await p.evaluate(u => fetch(u + '__net?down=0'), base);
    await p.click('[data-me="tick"][data-task="partners"]');
    await p.waitForSelector('.metask.done[data-key="partners"]');
    await p.click('[data-me="close"]');
    await p.waitForFunction(() => !document.querySelector('.monthend'));
    assert.strictEqual(await p.locator('.mebanner').count(), 0, 'all four done: no banner on the last day');
    step('offline tick refused with a clear message; the four done: the banner goes');

    // the 2nd: the safe count is missing → red
    setDay(at(2027, 1, 2, 9));
    await p.click('#refreshBtn');
    await p.waitForSelector('.mebanner[data-tone="red"]');
    assert.match(await p.innerText('.mebanner'), /1 month-end task of December 2026 not done yet!/);
    await p.screenshot({ path: shots + '/monthend-banner-red.png' });
    // a count of the safe finished on the 1st ticks it
    const sc = srv.env.book['Safe_Count'] || srv.env.ctx.SpreadsheetApp.getActiveSpreadsheet().insertSheet('Safe_Count');
    if (!sc.data.length) sc.data.push(['Id', 'Status']);
    const r = Array(19).fill(''); r[0] = 'SC1'; r[1] = 'done'; r[5] = 'Ayu'; r[7] = 'Dewa'; r[17] = at(2027, 1, 1, 14, 30).toISOString(); sc.data.push(r);
    await p.click('#refreshBtn');
    await p.waitForFunction(() => !document.querySelector('.mebanner'));
    step('the 2nd: red banner while the safe is not counted; the finished count ticks it, the banner goes');

    // the e-mail of the 2nd
    assert.strictEqual(srv.env.ctx.ME_morningMail(), 'sent');
    const mail = srv.env.mails.find(m => /month-end tasks/.test(m.subject));
    assert.match(mail.subject, /December 2026 — all done/);
    assert.match(mail.body, /Count of the safe: Ayu \+ Dewa/);
    step('e-mail to Seb: done / by whom');
    assert.deepStrictEqual(errors, []);
    console.log('e2e-monthend: OK');
  } catch (e) {
    console.error(e); process.exitCode = 1;
  } finally { await browser.close(); srv.server.close(); }
})();
