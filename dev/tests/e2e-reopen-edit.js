// Seb 06/12: a staff whose first opening was refused (manager shift still open), then opened again,
// must still see "Edit" on a sale of his own shift.
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const { start } = require('./dev-server');
const step = m => console.log('  ✓ ' + m);
(async () => {
  const srv = await start();
  const base = `http://localhost:${srv.port}/`;
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const desk = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const mgr = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errors = [];
  for (const p of [desk, mgr]) p.on('pageerror', e => errors.push(e.message));
  const until = async (fn, what, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return; await new Promise(r => setTimeout(r, 300)); } throw new Error('timeout: ' + what); };
  const idle = p => until(async () => /Connected/.test(await p.textContent('#sync')) && !/Sending/.test(await p.textContent('#sync')), 'synced');
  try {
    // the manager opens a shift on his own computer
    await mgr.goto(base);
    await mgr.fill('#u', 'boss'); await mgr.fill('#p', 'boss123'); await mgr.click('button.primary');
    await mgr.waitForSelector('#openForm'); await mgr.fill('#cash', '1387750'); await mgr.click('#openForm button.primary');
    await mgr.waitForSelector('.sell'); await idle(mgr);
    step('manager shift open');
    await mgr.click('#guestIn'); await mgr.keyboard.type('ali'); await mgr.click('[data-sug="Alice Example"]');
    await mgr.click('button.prod:has-text("Laundry")');
    await mgr.click('[data-pay="Unpaid"]'); await mgr.click('#recordSale'); await idle(mgr);
    step('manager sells an unpaid laundry to Alice');
    // staff tries to open on the desk: refused by the sheet
    let blockPull = true;
    await desk.route('**/api', async route => {
      const b = JSON.parse(route.request().postData() || '{}');
      if (blockPull && b.action === 'pull') return route.abort();
      return route.continue();
    });
    await desk.goto(base);
    await desk.waitForTimeout(3000);
        await desk.fill('#u', 'ayu'); await desk.fill('#p', 'ayu123'); await desk.click('button.primary');
    await desk.waitForSelector('#openForm, .sell', { timeout: 15000 });


    if (await desk.$('#openForm')) { await desk.fill('#cash', '1387750'); await desk.click('#openForm button.primary'); }
    await desk.waitForTimeout(3000);
    blockPull = false;
    await desk.evaluate(async () => { const m = await import('./js/sync.js'); for (const f of ['syncNow', 'syncAll', 'pullNow']) if (m[f]) { await m[f]().catch(() => {}); break; } });
    await desk.waitForTimeout(6000);

    // manager closes his shift
    await mgr.click('[data-tab="shift"]').catch(() => {});
    const closeBtn = await mgr.$('button:has-text("Close shift")') || await mgr.$('[data-act="close"]');

    await mgr.evaluate(async () => {
      const S = await import('./js/shift.js'); const A = await import('./js/db.js');
      const user = await A.db.get('currentUser'); const sh = await S.currentShift();
      const exp = await S.expectedCash(sh); await S.closeShift(user, sh, { cashCounted: exp, cashout: 0, comment: '' });
      (await import('./js/sync.js')).syncNow && (await import('./js/sync.js')).syncNow();
    });
    await mgr.waitForTimeout(6000);
    step('manager shift closed');
    await desk.reload(); await desk.waitForTimeout(6000);

    if (await desk.$('#openForm')) { await desk.fill('#cash', '1387750'); await desk.click('#openForm button.primary'); }
    await desk.waitForSelector('.sell', { timeout: 20000 }); await idle(desk);
    step('staff shift open');
    await desk.click('#guestIn'); await desk.keyboard.type('ali'); await desk.click('[data-sug="Alice Example"]');
    await desk.click('button.prod:has-text("Towel")');
    await desk.click('[data-pay="Unpaid"]'); await desk.click('#recordSale');
    await idle(desk);
    await desk.click('[data-tab="shift"]'); await desk.waitForSelector('li.line:has-text("Towel") [data-edit]');
    step('Edit shown on the staff\'s own sale in This shift');
    // Guest bills: Edit on her own unpaid line, not on the manager's
    await desk.click('[data-tab="bills"]'); await desk.click('[data-open="Alice Example"]');
    await desk.waitForSelector('#payForm');
    const billRows = await desk.$$eval('#payForm li.line', ls => ls.map(l => [l.textContent.replace(/\s+/g, ' ').trim(), !!l.querySelector('[data-billedit]')]));
    assert.ok(billRows.some(([t, e]) => /Towel/.test(t) && e), JSON.stringify(billRows));
    assert.ok(billRows.some(([t, e]) => /Laundry/.test(t) && !e), JSON.stringify(billRows));
    await desk.click('#payForm li.line:has-text("Towel") [data-billedit]');
    await desk.waitForSelector('[data-tab="shift"][aria-selected="true"]');
    await desk.waitForSelector('form[data-editform]:not([data-payonly])');
    await desk.click('form[data-editform] [data-cancel]');
    step('guest bill: Edit on her own unpaid line opens it in This shift; none on a colleague\'s line');
    // she collects the manager's laundry by card, then fixes it to cash
    await desk.click('[data-tab="bills"]');
    await desk.waitForSelector('#payForm, [data-open="Alice Example"]');
    if (!(await desk.$('#payForm'))) await desk.click('[data-open="Alice Example"]');
    await desk.waitForSelector('#payForm');
    await desk.uncheck('#payForm li.line:has-text("Towel") input[type=checkbox]');
    await desk.click('[data-bpay="Credit / Debit Card"]'); await desk.click('#payForm button[type=submit]');
    await idle(desk);
    await desk.click('[data-tab="shift"]');
    const payLine = desk.locator('li.line', { hasText: 'Laundry' }).filter({ hasText: /Card/ });
    await payLine.locator('[data-edit]').first().click();
    await desk.waitForSelector('form[data-editform][data-payonly]');
    assert.ok(await desk.$eval('form[data-editform] input[name=unit]', i => i.disabled));
    assert.ok(await desk.$eval('form[data-editform] input[name=guest]', i => i.disabled));
    assert.ok(!(await desk.$$eval('form[data-editform] select[name=payment] option', o => o.map(x => x.textContent))).includes('Unpaid'));
    await desk.selectOption('form[data-editform] select[name=payment]', 'Cash');
    await desk.click('form[data-editform] button[type=submit]');
    await desk.waitForFunction(() => /Line updated/.test(document.querySelector('.notice')?.textContent || ''));
    await until(() => srv.env.book['Entries'].data.some(r => r[3] === 'Laundry' && r[13] === 'Cash'), 'change in the sheet');
    const e = srv.env.book['Entries'].data.find(r => r[3] === 'Laundry' && r[12] === 'Alice Example' && r[13] === 'Cash');
    assert.ok(e, JSON.stringify(e));
    assert.ok(srv.env.book['UI_Log'].data.slice(1).filter(r => r[4] === 'line_update').every(r => r[7] === 'applied'));
    step('a bill payment she recorded: only the way it was paid can change (card → cash), accepted by the sheet');
    assert.deepStrictEqual(errors, []);
    console.log('\nE2E REOPEN EDIT OK');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { await browser.close(); srv.stop && srv.stop(); process.exit(process.exitCode || 0); }
})();
