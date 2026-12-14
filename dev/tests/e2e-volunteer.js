// End-to-end (owner 01/12): a volunteer (volunteer centre, not in Beds24) checked in at the desk, then checked out early.
// Run: node dev/tests/e2e-volunteer.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);
const ymd = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
const IN5 = ymd(Date.now() + 5 * 86400000);
const JPEG = 'data:image/jpeg;base64,' + Buffer.from('fake jpeg').toString('base64');

(async () => {
  const srv = await start();
  srv.env.ctx.CI_setup();
  srv.env.ctx.B24 = { arrivals: () => [], units: () => [], house: () => [] };
  srv.env.ctx.HK_setup();
  const base = `http://localhost:${srv.port}/`;
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : {});
  const errors = [];
  try {
    const desk = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    require('./ci-menu')(desk); await desk.addInitScript(() => localStorage.setItem('rt_ci_open_all', '1')); // Check-in lists all open (folded since owner 15/12; the folds are tested in e2e-staycleaning.js)
    desk.on('pageerror', e => errors.push(e.message));
    desk.on('dialog', d => d.type() === 'prompt' ? d.accept(ymd(Date.now() + 9 * 86400000)) : d.accept());
    await desk.goto(base);
    await desk.fill('#u', 'boss'); await desk.fill('#p', 'boss123'); await desk.check('#reg'); await desk.click('button.primary'); await desk.click('button.primary');
    await desk.waitForSelector('#openForm');
    await desk.click('#logout');
    await desk.click('[data-user="ayu"]'); await desk.fill('#p', 'ayu123'); await desk.click('button.primary');
    await desk.fill('#cash', '1387750'); await desk.click('#openForm button.primary');
    await desk.waitForSelector('.sell');
    await desk.click('[data-tab="checkin"]');
    await desk.waitForSelector('#ciKind');
    await desk.selectOption('#ciKind', 'volunteer');
    await desk.waitForSelector('#ciUntil');
    await desk.fill('#ciName', 'Vera Volunteer');
    await desk.fill('#ciUntil', IN5);
    await desk.screenshot({ path: shots + '/volunteer-form.png' });
    await desk.click('#ciWalk button[type=submit]');
    await desk.waitForSelector('text=Check-in · Vera Volunteer');
    await desk.waitForSelector('text=Volunteer centre');
    step('the desk starts a volunteer check-in: Volunteer centre, until her last day');
    // her phone (as in e2e-checkin, without the page)
    const key = 'd'.repeat(64);
    const h = srv.env.call({ action: 'ci_hello', key });
    const sessId = h.session && h.session.sid;
    assert.ok(sessId, JSON.stringify(h));
    srv.env.call({ action: 'ci_set', key, sid: sessId, passport: 'VV1', whatsapp: '6281234567890' });
    srv.env.call({ action: 'ci_photo', key, sid: sessId, data: JPEG });
    await desk.waitForSelector('#ciValidate:not([disabled])', { timeout: 15000 });
    await desk.click('#ciValidate');
    await desk.waitForSelector('text=Volunteers and guests without a booking', { timeout: 15000 }).catch(() => {});
    const row = srv.env.book['CI_Guests'].data.find(r => r[5] === 'Vera Volunteer' || r[3] === 'Vera Volunteer');
    assert.ok(row && row[18] === 'Volunteer', 'CI_Guests line, Kind = Volunteer');
    assert.ok(srv.env.book['New guest'].data.some(r => r[5] === 'Vera Volunteer'), 'her own bill');
    step('checked in: her line says Volunteer, and she has her own bill');
    await desk.click('#refreshBtn'); await desk.waitForSelector('#refreshBtn:not(.spin)');
    await desk.waitForSelector('text=✓ In');
    await desk.screenshot({ path: shots + '/volunteer-in.png' });
    step('arrival In shown with the Volunteer badge');
    // the next day she is a stay: simulate by moving her arrival back
    row[6] = ymd(Date.now() - 86400000);
    await desk.click('#refreshBtn'); await desk.waitForSelector('#refreshBtn:not(.spin)');
    await desk.waitForSelector('text=Volunteers and guests without a booking');
    assert.strictEqual(await desk.locator('[data-ex]').count(), 0, 'no Extend for her');
    await desk.click('[data-until]');
    await desk.waitForFunction(d => document.querySelector('[data-until]')?.dataset.dep === d, ymd(Date.now() + 9 * 86400000));
    assert.strictEqual(row[7], ymd(Date.now() + 9 * 86400000));
    step('Change last day: written');
    await desk.click('[data-early]');
    await desk.waitForSelector('text=✓ Out');
    await desk.screenshot({ path: shots + '/volunteer-out.png' });
    assert.strictEqual(row[7], ymd(Date.now()));
    const f = srv.env.call({ action: 'hk_moves', key: srv.env.props.HK_FEED_KEY });
    assert.ok(f.departures.some(x => x.guest === 'Vera Volunteer' && x.status === 'checked_out' && x.room === 'Volunteer centre'));
    step('early Check out: Leaving today, Out, the Staff App is told, last day = today');
    assert.deepStrictEqual(errors, []);
    console.log('e2e-volunteer: OK');
  } finally { await browser.close(); srv.server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
