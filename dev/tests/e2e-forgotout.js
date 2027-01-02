// End-to-end (owner 02/01/2027): a check-out nobody tapped yesterday stays at the top of the Check-in tab, with the
// money still owed; "The guest left · Out" writes it and the box goes away.  Run: node dev/tests/e2e-forgotout.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert'), fs = require('fs');
const { start } = require('./dev-server');
const shots = __dirname + '/shots'; fs.mkdirSync(shots, { recursive: true });
const ymd = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10), Y = ymd(Date.now() - 86400000), A = ymd(Date.now() - 4 * 86400000);
(async () => {
  const srv = await start(), book = srv.env.book;
  srv.env.ctx.CI_setup(); srv.env.ctx.B24 = { arrivals: () => [], units: () => [], house: () => [] }; srv.env.ctx.HK_setup();
  const r = new Array(18).fill(''); r[2] = '91'; r[3] = r[4] = 'Lena Meyer'; r[5] = 'Monk'; r[6] = A; r[7] = Y; r[12] = 'checked in'; r[16] = 'P91';
  book['CI_Guests'].appendRow(r);
  const ms = Date.now() - 86400000;
  book['Entries'].appendRow([new Date(ms), 'Income', 'Service', 'Laundry', 1, 40000, 40000, 40000, 'r1@x', '', 0, 0, 'Lena Meyer', 'Unpaid', new Date(ms + 8 * 3600000).toISOString().replace(/\D/g, '').slice(0, 17), '', '']);
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : {});
  const errors = [], asked = [];
  try {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    require('./ci-menu')(p);
    p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => { asked.push(d.message()); d.accept(); });
    await p.goto(`http://localhost:${srv.port}/`);
    await p.fill('#u', 'boss'); await p.fill('#p', 'boss123'); await p.check('#reg'); await p.click('button.primary'); await p.click('button.primary');
    await p.waitForSelector('#openForm'); await p.click('#logout');
    await p.click('[data-user="ayu"]'); await p.fill('#p', 'ayu123'); await p.click('button.primary');
    await p.fill('#cash', '1387750'); await p.click('#openForm button.primary'); await p.waitForSelector('.sell');
    await p.click('[data-tab="checkin"]'); await p.waitForSelector('.coforgot');
    const txt = (await p.textContent('.coforgot')).replace(/\s+/g, ' ');
    assert.match(txt, /Check-out forgotten · 1 guest .*Lena Meyer · Monk · should have left .*Owes Rp 40/);
    await p.screenshot({ path: shots + '/forgot-out.png' });
    await p.click('[data-lateout="91"]'); await p.waitForSelector('.coforgot', { state: 'detached' });
    assert.match(asked.join('\n'), /still owes Rp 40.*Guest bills/s);
    const m = book['CI_Moves'].data.slice(-1)[0]; assert.deepStrictEqual([m[1], m[2], String(m[7])], ['out', '91', Y]);
    assert.deepStrictEqual(errors, []); console.log('OK');
  } finally { await browser.close(); srv.close ? srv.close() : srv.server?.close(); }
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
