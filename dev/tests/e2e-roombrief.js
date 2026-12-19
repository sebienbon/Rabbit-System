// End-to-end (owner 19/12): a guest answered the WhatsApp room message; the Check-in tab shows it to act on, Done closes it.
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');
const step = m => console.log('  ✓ ' + m);
(async () => {
  const srv = await start();
  const env = srv.env;
  env.ctx.CI_setup(); env.ctx.HK_setup && env.ctx.HK_setup();
  env.ctx.B24 = { arrivals: () => [], house: () => [], units: () => [], booking: () => null, roomNights: () => [] };
  env.ctx.RB_setup();
  env.props.RB_LIVE = 'yes';
  const now = new Date();
  env.book['RB_Log'].appendRow([now, "'102", 'Fred Boat', 'Flying Boat', 'flying_boat', "'+33611111111", 'fr', 'ac tree', 'sent', 'tree', now, '', '', '']);
  env.book['RB_Log'].appendRow([now, "'101", 'Tina Tree', 'Tree House', 'tree_house', "'+33622222222", 'en', 'ac', 'sent', '', '', '', '', '']);
  env.book['RB_Log'].appendRow([now, "'103", 'Nora Nest', 'Bird Nest', 'bird_nest', "'+33633333333", 'en', '', 'failed', '', '', '', '', 'Re-engagement message']);
  const base = `http://localhost:${srv.port}/`;
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : {});
  const errors = [];
  try {
    const desk = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage();
    desk.on('pageerror', e => errors.push(e.message));
    await desk.goto(base);
    await desk.fill('#u', 'boss'); await desk.fill('#p', 'boss123'); await desk.check('#reg'); await desk.click('button.primary'); await desk.click('button.primary');
    await desk.fill('#cash', '1387750'); await desk.click('#openForm button.primary');
    await desk.waitForSelector('.sell');
    await desk.click('[data-tab="checkin"]');
    await desk.waitForSelector('.rbtodo');
    assert.match(await desk.textContent('.rbtodo'), /Fred Boat.*Flying Boat.*wants the Tree House/s);
    assert.ok(!/Tina/.test(await desk.textContent('.rbtodo')), 'no answer yet: nothing to do');
    await desk.click('details[data-fold="rb"] summary');
    const fold = await desk.textContent('details[data-fold="rb"]');
    assert.match(fold, /Tina Tree.*Tree House.*sent, no answer yet/s); assert.match(fold, /Nora Nest.*Bird Nest.*not delivered/s);
    await desk.screenshot({ path: __dirname + '/shots/roombrief-desk.png' });
    step('the guest who answered shows on top; the list of the messages in its own fold');
    await desk.click('[data-rbdone]');
    await desk.waitForSelector('.rbtodo', { state: 'detached' });
    assert.ok(String(env.book['RB_Log'].data[1][11]).length > 0, 'who');
    step('"Done" takes it away and notes who did it');
    assert.deepStrictEqual(errors, []);
    console.log('\nE2E ROOM BRIEF OK');
  } catch (e) {
    console.error('E2E ROOM BRIEF FAILED:', e.message, errors); process.exitCode = 1;
  } finally { await browser.close(); srv.server.close(); }
})();
