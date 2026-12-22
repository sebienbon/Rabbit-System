// End-to-end (owner 22/12): the desk takes the staff app's work on its own screen — bar orders, servings, table
// rounds — with buttons; kitchen orders stay in the red band only. Run: node dev/tests/e2e-desk.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);

(async () => {
  const srv = await start();
  const O = srv.env.ctx.ORDERS;
  const props = srv.env.ctx.PropertiesService.getScriptProperties();
  props.setProperty('HK_PUSH_URL', 'https://staff.example/api/hooks/moves');
  props.setProperty('HK_FEED_KEY', 'FEEDKEY');
  O._cache({ get: () => null, put: () => {} });
  const now = () => new Date().toISOString();
  const desk = {
    orders: [{ id: 'k1', station: 'kitchen', label: '1 × Burger', place: 'Upstairs', at: now(), waitSeconds: 30 },
      { id: 'b1', station: 'bar', label: '2 × Iced coffee', place: 'Outside · Anna', at: now(), waitSeconds: 70 }],
    taken: [], serve: [{ id: 's1', station: 'kitchen', label: '1 × Nasi goreng', place: 'Pillow', at: now(), waitSeconds: 20, clear: ['Pillow', 'Outside'] }],
    rounds: [{ id: 'r1', kind: 'tables', places: ['Upstairs', 'Ground floor'], at: now(), byUser: '', byName: '' }],
  };
  const acts = [];
  O._fetch((url, opt) => {
    const b = JSON.parse(opt.payload || '{}');
    let out;
    if (b.action === 'list') out = { ok: true, list: desk };
    else {
      acts.push(b);
      if (b.action === 'take' && b.kind === 'order') { desk.orders = desk.orders.filter(o => o.id !== b.id); desk.taken.push({ id: b.id, station: 'bar', label: '2 × Iced coffee', place: 'Outside · Anna', at: now(), byUser: b.user, byName: b.name }); }
      if (b.action === 'done' && b.kind === 'order') desk.taken = [];
      if (b.kind === 'serve') desk.serve = [];
      if (b.action === 'take' && b.kind === 'round') desk.rounds[0].byUser = b.user;
      if (b.action === 'done' && b.kind === 'round') desk.rounds = [];
      out = { ok: true };
    }
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify(out) };
  });

  const base = `http://localhost:${srv.port}/`;
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : {});
  const errors = [];
  try {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(base);
    await p.fill('#u', 'boss'); await p.fill('#p', 'boss123'); await p.check('#reg'); await p.click('button.primary'); await p.click('button.primary');
    await p.waitForSelector('#openForm');
    await p.click('#logout');
    await p.click('[data-user="ayu"]'); await p.fill('#p', 'ayu123'); await p.click('button.primary');
    await p.waitForSelector('#openForm');
    const poll = () => p.evaluate(async () => { const m = await import('./js/orders.js'); await m._orders.poll(); });
    const panel = () => p.evaluate(() => { const d = document.getElementById('deskpanel'); return d && d.style.display === 'block' ? d.innerText : ''; });
    const band = () => p.evaluate(() => { const b = document.getElementById('ordband'); return b && b.style.display === 'block' ? b.innerText : ''; });

    await poll();
    let t = await panel();
    assert.match(t, /Bar order/); assert.match(t, /Outside · Anna: 2 × Iced coffee/);
    assert.match(t, /Ready to serve/); assert.match(t, /On the way, clear: Outside/);
    assert.match(t, /Table round/); assert.match(t, /Upstairs · Ground floor/);
    const bt = await band();
    assert.match(bt, /1 × Burger/); assert.ok(!/Iced coffee/.test(bt), 'the bar order is not in the band');
    await p.screenshot({ path: shots + '/desk-panel.png' });
    step('panel: bar order, serving, table round; kitchen order in the band only');

    await p.mouse.click(400, 500);
    await p.waitForFunction(async () => (await import('./js/orders.js'))._orders.ring() > 0, null, { timeout: 5000 });
    step('the bar order rings');

    await p.click('button[data-kind="order"][data-act="take"]');
    await p.waitForFunction(() => /Your bar order/.test(document.getElementById('deskpanel').innerText), null, { timeout: 8000 });
    assert.deepStrictEqual(acts[0], { action: 'take', kind: 'order', id: 'b1', user: 'ayu', name: 'Ayu' });
    step('"I take it" → taken in the Staff App as ayu; it becomes "Your bar order" with Done');

    await p.click('button[data-kind="order"][data-act="done"]');
    await p.click('button[data-kind="serve"]');
    await p.waitForFunction(() => !/Ready to serve/.test(document.getElementById('deskpanel').innerText), null, { timeout: 8000 });
    await p.click('button[data-kind="round"][data-act="take"]');
    await p.waitForFunction(() => /Your table round/.test(document.getElementById('deskpanel').innerText), null, { timeout: 8000 });
    await p.click('button[data-kind="round"][data-act="done"]');
    await p.waitForFunction(() => document.getElementById('deskpanel').style.display === 'none', null, { timeout: 8000 });
    assert.deepStrictEqual(acts.map(a => a.action + ' ' + a.kind), ['take order', 'done order', 'take serve', 'take round', 'done round']);
    step('Done, I serve it, table round taken then done: the panel empties');

    // A refusal from the Staff App is said on the panel.
    desk.serve = [{ id: 's2', station: 'bar', label: '1 × Beer', place: 'Bar', at: now(), waitSeconds: 5, clear: [] }];
    O._fetch((url, opt) => {
      const b = JSON.parse(opt.payload || '{}');
      const out = b.action === 'list' ? { ok: true, list: desk } : { ok: false, error: 'clock', message: 'Clock in in the Staff App first · Absen masuk dulu di Staff App' };
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(out) };
    });
    await poll();
    await p.click('button[data-kind="serve"]');
    await p.waitForFunction(() => /Clock in in the Staff App first/.test(document.getElementById('deskpanel').innerText), null, { timeout: 8000 });
    await p.screenshot({ path: shots + '/desk-refused.png' });
    step('not clocked in: the Staff App says why, on the panel');

    // Owner 22/12: shopping on Gili Meno, no bill photographed → the card; "Note it now" opens Expenses; Later.
    desk.serve = [];
    desk.buys = [{ id: 'g1', byName: 'Angga', startedAt: new Date(Date.now() - 80 * 60000).toISOString(), finishedAt: new Date(Date.now() - 40 * 60000).toISOString() }];
    const bills = [];
    O._fetch((url, opt) => {
      const b = JSON.parse(opt.payload || '{}');
      if (b.action !== 'list') { bills.push(b); if (b.action === 'later') desk.buys[0].laterUntil = new Date(Date.now() + 20 * 60000).toISOString(); if (b.action === 'done') desk.buys = []; }
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(b.action === 'list' ? { ok: true, list: desk } : { ok: true }) };
    });
    await poll();
    t = await panel();
    assert.match(t, /Photograph the bill/); assert.match(t, /Angga bought something on Gili Meno \(back at \d\d:\d\d\)/);
    await p.screenshot({ path: shots + '/desk-bill.png' });
    if (await p.$('#openForm')) { await p.fill('#cash', '1000000'); await p.click('#openForm button.primary'); await p.waitForSelector('nav [data-tab="expenses"]'); }
    await p.click('button[data-openexp]');
    await p.waitForTimeout(800);
    assert.ok(await p.evaluate(() => !!document.querySelector('nav [data-tab="expenses"][aria-selected="true"]')), 'Expenses is open');
    await p.click('button[data-kind="buy"][data-act="later"]');
    await p.waitForFunction(() => document.getElementById('deskpanel').style.display === 'none', null, { timeout: 8000 });
    assert.deepStrictEqual(bills.map(b => b.action + ' ' + b.kind + ' ' + b.id), ['later buy g1']);
    step('bill to photograph: "Note it now" opens Expenses, "Later" hides it (back in 20 min)');
    await p.click('nav [data-tab="close"]');
    await p.waitForSelector('#billFirst');
    assert.match(await p.innerText('#billFirst'), /Angga bought something on Gili Meno/);
    await p.fill('#cash', '1000000'); await p.click('#closeForm button.primary');
    await p.waitForFunction(() => /Bill to note first/.test((document.querySelector('#closeForm .error') || {}).textContent || ''), null, { timeout: 5000 });
    await p.screenshot({ path: shots + '/desk-bill-close.png', fullPage: true });
    step('put off with Later, the bill still holds the shift close');
    // Back after Later: nothing was bought (rare) → the reason is needed.
    desk.buys[0].laterUntil = '';
    await poll();
    await p.click('button[data-nobuy]');
    await p.click('button[data-nobuy-ok]');
    await p.waitForFunction(() => /Write why nothing was bought/.test(document.getElementById('deskpanel').innerText), null, { timeout: 5000 });
    await p.fill('#nobuy', 'the shop had no eggs');
    await p.click('button[data-nobuy-ok]');
    await p.waitForFunction(() => document.getElementById('deskpanel').style.display === 'none', null, { timeout: 8000 });
    await p.click('nav [data-tab="sell"]'); await p.click('nav [data-tab="close"]');
    await p.waitForSelector('#closeForm');
    assert.ok(!(await p.$('#billFirst')), 'nothing to note: the shift can close');
    assert.deepStrictEqual(bills.map(b => b.action + ' ' + (b.note || '')), ['later ', 'done the shop had no eggs']);
    step('"Nothing bought" needs the reason; then the shift close is free again');

    assert.deepStrictEqual(errors, [], 'no page error');
    console.log('desk e2e: all OK');
  } finally {
    await browser.close();
    srv.server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
