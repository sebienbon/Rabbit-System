// End-to-end (owner 10/12): food orders nobody took yet — red band at the top of the reception, not clickable,
// a sound that cannot be switched off and rings faster after 1, 5 and 10 minutes; gone when the order is taken.
// Run: node dev/tests/e2e-orders.js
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
  O._cache({ get: () => null, put: () => {} });   // read the fake Staff App each time (no 10 s wait in the test)
  const staff = { orders: [] };
  O._fetch(() => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true, orders: staff.orders }) }));
  const order = (id, station, wait) => ({ id, station, label: '1 × Nasi goreng · 1 × Fries', place: 'Pillow · Anna', at: new Date().toISOString(), waitSeconds: wait });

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
    const mod = () => p.evaluate(async () => { const m = await import('./js/orders.js'); await m._orders.poll(); });
    const band = () => p.evaluate(() => { const b = document.getElementById('ordband'); return b ? { shown: b.style.display === 'block', cls: b.className, text: b.innerText, pe: getComputedStyle(b).pointerEvents, top: b.getBoundingClientRect().top } : null; });

    // The rule of the sound, as Seb asked: faster after 1, 5 and 10 minutes.
    const lv = await p.evaluate(async () => { const m = await import('./js/orders.js'); return [20, 90, 400, 700].map(s => m.ringLevel(s)); });
    assert.deepStrictEqual(lv.map(l => l.level), [0, 1, 2, 3]);
    assert.ok(lv[0].every > lv[1].every && lv[1].every > lv[2].every && lv[2].every > lv[3].every, 'every level rings more often');
    step(`sound: every ${lv.map(l => l.every / 1000 + ' s').join(' → ')} (new → 1 min → 5 min → 10 min)`);

    staff.orders = [order('1-kitchen', 'kitchen', 20), order('2-bar', 'bar', 400)];
    await mod();
    let b = await band();
    assert.ok(b && b.shown, 'the band is shown');
    assert.match(b.text, /FOOD ORDER WAITING \(1\)/);
    assert.match(b.text, /Pillow · Anna: 1 × Nasi goreng/);
    assert.ok(!/2-bar/.test(b.text) && (b.text.match(/🍳/g) || []).length === 1, 'bar orders are not shown (food only)');
    assert.strictEqual(b.cls, 'l0'); assert.strictEqual(b.pe, 'none', 'not clickable: clicks go through');
    assert.strictEqual(b.top, 0, 'at the very top');
    assert.ok(await p.evaluate(() => parseInt(document.body.style.paddingTop, 10) > 20), 'the page moves down under the band');
    step('a food order: band at the top, not clickable, bar orders left out');

    // A click anywhere lets the browser play sound; then it rings.
    await p.mouse.click(640, 600);
    await p.waitForFunction(async () => (await import('./js/orders.js'))._orders.ring() > 0, null, { timeout: 5000 });
    b = await band();
    assert.ok(!/Click anywhere/.test(b.text), 'sound allowed after a click');
    step('it rings (no button to switch the sound off)');

    staff.orders = [order('1-kitchen', 'kitchen', 400)];
    await mod();
    assert.strictEqual((await band()).cls, 'l2');
    const r0 = await p.evaluate(async () => (await import('./js/orders.js'))._orders.ring());
    await p.waitForTimeout(3600);
    const r1 = await p.evaluate(async () => (await import('./js/orders.js'))._orders.ring());
    assert.ok(r1 > r0, 'after 5 min: rang again within 3.6 s');
    staff.orders = [order('1-kitchen', 'kitchen', 700)];
    await mod();
    b = await band();
    assert.strictEqual(b.cls, 'l3'); assert.match(b.text, /🍳 11 min/);
    await p.screenshot({ path: shots + '/orders-band-10min.png' });
    step('after 5 min: red, rings every 3 s; after 10 min: blinking, every 1.2 s');

    staff.orders = [];
    await mod();
    b = await band();
    assert.ok(!b.shown, 'taken: the band goes');
    const r2 = await p.evaluate(async () => (await import('./js/orders.js'))._orders.ring());
    await p.waitForTimeout(2500);
    assert.strictEqual(await p.evaluate(async () => (await import('./js/orders.js'))._orders.ring()), r2, 'and the sound stops');
    step('taken in the Staff App: band and sound gone');

    staff.orders = [order('3-kitchen', 'kitchen', 30)];
    await mod();
    assert.ok((await band()).shown);
    await p.click('#logout');
    await p.waitForFunction(() => document.getElementById('ordband').style.display === 'none');
    step('logged out: nothing shown');
    assert.deepStrictEqual(errors, []);
    console.log('e2e-orders: all good');
  } finally { await browser.close(); srv.server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
