// Reception guides: every screen, English and Bahasa Indonesia; nothing recorded, no error.
// Prints the steps shown in the middle (element not on the screen) so a wrong selector is seen.
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');
const shots = __dirname + '/shots/desk'; fs.mkdirSync(shots, { recursive: true });
(async () => {
  const srv = await start();
  const base = `http://localhost:${srv.port}/`;
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : {});
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const centred = {};
  const guide = async (name, lang, m = lang === 'en' ? 0 : 1) => {
    await p.click('#who [data-help]');
    await p.waitForSelector('.tour-menu');
    await p.click(`.tour-menu [data-m="${m}"]`);
    let n = 0;
    for (;;) {
      await p.waitForSelector('.tour-card:not(.busy) .tour-n'); await p.waitForTimeout(120);
      n++;
      const title = await p.textContent('.tour-title');
      if (!(await p.$eval('.tour-spot', s => !s.hidden)) && n > 1) (centred[name] = centred[name] || new Set()).add(title);
      if (n === 2) await p.screenshot({ path: `${shots}/${name}-${lang}.png` });
      const last = /Finish|Selesai/.test(await p.textContent('[data-tour="next"]'));
      await p.click('[data-tour="next"]');
      if (last) break;
    }
    await p.waitForSelector('.tour', { state: 'detached' });
    await p.waitForTimeout(700); // the refresh after the guide
    return n;
  };
  const both = async name => { const a = await guide(name, 'en'), b = await guide(name, 'id'); assert.strictEqual(a, b); console.log(`  ✓ ${name}: ${a} steps`); };
  const tab = async k => { await p.click(`[data-tab="${k}"]`); await p.waitForSelector(`[data-tab="${k}"][aria-selected="true"]`); await p.waitForTimeout(400); };
  // Check-in tab (owner 01/12): one guest leaving, one staying with a cleaning due, one arriving, a volunteer
  const ymd = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
  const T = ymd(Date.now()), Y = ymd(Date.now() - 86400000), TM = ymd(Date.now() + 86400000), A3 = ymd(Date.now() - 3 * 86400000);
  srv.env.ctx.CI_setup();
  const arr = [{ bookId: '96026082', name: 'Giulia Varcasia', room: 'Twin Room', arrival: T, departure: TM, guests: 2, channel: 'Booking.com' }];
  srv.env.ctx.B24 = { arrivals: () => arr, units: () => [], house: () => [
    { bookId: '96026082', name: 'Giulia Varcasia', room: 'Twin Room', roomId: '460594', unitId: '1', kind: 'arrival', arrival: T, departure: TM, guests: 2 },
    { bookId: '95817014', name: 'Sophie James', room: 'Tree House', roomId: '460595', unitId: '2', kind: 'departure', arrival: Y, departure: T, guests: 1 },
    { bookId: '95811650', name: 'Calum Hull', room: 'Double inside building', roomId: '353330', unitId: '1', kind: 'stay', arrival: A3, departure: TM, guests: 2, phone: '+447700900123' },
  ] };
  srv.env.ctx.HK_setup();
  try {
    await p.goto(base);
    await p.fill('#u', 'boss'); await p.fill('#p', 'boss123'); await p.check('#reg'); await p.click('button.primary'); await p.click('button.primary');
    await p.waitForSelector('#openForm');
    await both('open');
    await p.fill('#cash', '1387750'); await p.click('#openForm button.primary');
    await p.waitForSelector('[data-tab="sell"]');
    { const a = await guide('app', 'en', 2), b = await guide('app', 'id', 3); assert.strictEqual(a, b); console.log(`  ✓ app (whole app): ${a} steps`); }
    await tab('checkin'); await p.waitForSelector('text=Leaving today'); await p.waitForSelector('[data-book]');
    await both('checkin');
    await p.click('[data-book]'); await p.waitForSelector('#ciValidate');
    srv.env.call({ action: 'ci_hello', key: 'e'.repeat(64) });
    await p.waitForSelector('.cipeople [data-fix]', { timeout: 15000 });
    await both('checkinsession');
    p.once('dialog', d => d.accept()); await p.click('#ciCancel'); await p.waitForSelector('[data-book]');
    await tab('cash'); await p.click('#scCard [data-safeopen]'); await p.waitForSelector('[data-sc="start"]'); await both('safe');
    await tab('sell');
    // A sale and an expense so "This shift" has lines.
    await p.click('#guestIn'); await p.keyboard.type('ali'); await p.click('[data-sug="Alice Example"]');
    await p.click('button.prod:has-text("Towel")'); await p.click('[data-pay="Cash"]'); await p.click('#recordSale');
    await p.waitForTimeout(800);
    const before = srv.env.book['UI_Log'] ? srv.env.book['UI_Log'].data.length : 0;
    await p.click('#guestIn'); await p.keyboard.type('ali'); await p.click('[data-sug="Alice Example"]'); await p.click('button.prod:has-text("Laundry")');
    await both('sell');
    await p.click('[data-sellview="comm"]'); await p.waitForTimeout(400); await both('sellcomm');
    await p.click('[data-sellback]'); await p.waitForTimeout(300);
    await p.click('[data-sellview="acts"]'); await p.waitForTimeout(400); await both('sellacts');
    await p.click('[data-sellback]'); await p.waitForTimeout(300);
    assert.ok(await p.$('#cart [data-rm]'), 'the cart is still there after the guides');
    await tab('bills'); await both('bills');
    await p.click('[data-open="Alice Example"]'); await p.waitForTimeout(500); await both('bill');
    for (const t of ['expenses', 'cash']) { await tab(t); await both(t); }
    // owner 15/12: Partners = a button of Sell
    assert.strictEqual(await p.locator('[data-tab="partners"], [data-tab="card"], [data-tab="bar"], [data-tab="shift"]').count(), 0, '7 tabs');
    await tab('sell'); await p.click('.selltools .partners'); await p.waitForSelector('#pBack'); await p.waitForTimeout(400); await both('partners');
    await p.click('[data-pobj^="-Horse"]'); await p.waitForTimeout(400); await both('partners+picked');
    await p.click('#pBack'); await p.waitForTimeout(300);
    await tab('gear'); await both('gear');
    // owner 15/12: Shift = lines + card settlement + bar cash-out + close
    await tab('close');
    assert.ok(await p.$('#shiftPage #cardForm') && await p.$('#shiftPage details.spbar') && await p.$('#closeForm'));
    await p.fill('#cash', '1500000'); await p.fill('#comment', 'typed before the guide');
    await both('close');
    assert.strictEqual(await p.inputValue('#cash'), '1.500.000', 'what was typed stays after the guide');
    assert.strictEqual(await p.inputValue('#comment'), 'typed before the guide'); await p.click('#closeForm button.primary'); await p.waitForSelector('#confirmClose');
    await both('closing');
    const after = srv.env.book['UI_Log'] ? srv.env.book['UI_Log'].data.length : 0;
    assert.strictEqual(after, before, 'nothing recorded by the guides');
    assert.ok(await p.$('#confirmClose'), 'still on the closing screen, nothing closed');
    assert.deepStrictEqual(errors, []);
    console.log('\nshown in the middle (element not on screen):');
    for (const [k, v] of Object.entries(centred)) console.log(`  ${k}: ${[...v].join(' | ')}`);
    console.log('\nE2E DESK GUIDES OK');
  } catch (e) {
    console.error('E2E DESK GUIDES FAILED:', e.message, errors);
    await p.screenshot({ path: `${shots}/fail.png` }).catch(() => {});
    process.exitCode = 1;
  } finally { await browser.close(); srv.server.close(); }
})();
