// End-to-end (owner 28/12): Check-in › ⋯ › "Change name" on a guest staying; the server renames (Beds24, the bills, the
// bar POS); the list shows the new name. What changes in the sheet is tested in b24sync.test.js.
// Run: node dev/tests/e2e-rename.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);
const ymd = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
const T = ymd(Date.now()), Y = ymd(Date.now() - 86400000), TM = ymd(Date.now() + 86400000);

(async () => {
  const srv = await start();
  srv.env.ctx.CI_setup();
  const house = [{ bookId: '97000005', name: 'Jon Smit', room: 'Bola Bola', roomId: '460592', unitId: '1', kind: 'stay', arrival: Y, departure: TM, guests: 1 }];
  let asked = null;
  srv.env.ctx.B24 = { arrivals: () => [], units: () => [], house: () => JSON.parse(JSON.stringify(house)),
    renameBooking: (id, to, by) => { asked = [id, to, by]; house[0].name = to; return { from: 'Jon Smit', to, lines: 3 }; } };
  srv.env.ctx.HK_setup();
  const base = `http://localhost:${srv.port}/`;
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : {});
  const errors = [], dialogs = [];
  try {
    const desk = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await desk.addInitScript(() => localStorage.setItem('rt_ci_open_all', '1'));
    desk.on('pageerror', e => errors.push(e.message));
    desk.on('dialog', d => { dialogs.push([d.type(), d.message()]); d.type() === 'prompt' ? d.accept('  Jon   Smith ') : d.accept(); });
    await desk.goto(base);
    await desk.fill('#u', 'boss'); await desk.fill('#p', 'boss123'); await desk.check('#reg'); await desk.click('button.primary'); await desk.click('button.primary');
    await desk.waitForSelector('#openForm');
    await desk.click('#logout');
    await desk.click('[data-user="ayu"]'); await desk.fill('#p', 'ayu123'); await desk.click('button.primary');
    await desk.fill('#cash', '1387750'); await desk.click('#openForm button.primary');
    await desk.waitForSelector('.sell');
    await desk.click('[data-tab="checkin"]');
    await desk.waitForSelector('details[data-more="st97000005"]');
    await desk.locator('details[data-more="st97000005"] summary').click();
    await desk.waitForSelector('details[data-more="st97000005"][open] [data-rename]', { state: 'visible' });
    step('✏️ Change name in the ⋯ of a guest staying');
    await desk.locator('details[data-more="st97000005"] [data-rename]').click();
    await desk.waitForFunction(() => /Jon Smith/.test(document.body.textContent) && !/Jon Smit\b(?! h)/.test(document.body.textContent.replace(/Jon Smith/g, '')));
    assert.deepStrictEqual(asked, ['97000005', 'Jon Smith', 'Ayu']);
    assert.strictEqual(dialogs[0][0], 'prompt'); assert.match(dialogs[0][1], /New name for Jon Smit, as on the passport/);
    assert.match(dialogs[1][1], /Jon Smit → Jon Smith[\s\S]*3 lines still to pay[\s\S]*bar POS/);
    await desk.screenshot({ path: shots + '/rename.png' });
    step('the name typed (spaces cleaned) goes to the server with who did it; the list shows the new name; the desk is told what changed');
    assert.deepStrictEqual(errors, []);
    console.log('RENAME OK');
  } catch (e) { console.error('FAILED:', e.stack, errors, dialogs); process.exitCode = 1; }
  await browser.close();
  srv.server.close();
})();
