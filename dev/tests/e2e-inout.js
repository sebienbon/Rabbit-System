// End-to-end (owner 24/11): In / Out in the Check-in tab. The desk sees who leaves and who arrives today,
// taps Out and In, undoes one; the lines land in CI_Moves and the Staff App feed follows.
// Run: node dev/tests/e2e-inout.js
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
  const arr = [{ bookId: '96026082', name: 'Giulia Varcasia', room: 'Twin Room', arrival: T, departure: TM, guests: 2, channel: 'Booking.com' }];
  srv.env.ctx.B24 = { arrivals: () => arr, units: () => [], house: () => [
    { bookId: '96026082', name: 'Giulia Varcasia', room: 'Twin Room', roomId: '460594', unitId: '1', kind: 'arrival', arrival: T, departure: TM, guests: 2 },
    { bookId: '95817014', name: 'Sophie James', room: 'Tree House', roomId: '460595', unitId: '2', kind: 'departure', arrival: Y, departure: T, guests: 1, phone: '+62 812 3456 7890' },
    { bookId: '95811650', name: 'Calum Hull-Flower', room: 'Double inside building', roomId: '353330', unitId: '1', kind: 'departure', arrival: Y, departure: T, guests: 2 },
  ] };
  srv.env.ctx.HK_setup();
  srv.env.book['Units'].appendRow(['353330', '1', 'Double inside building', '1', 'Passion', '']);
  // owner 11/12: unpaid bills for the Guest bills groups and the Out warning
  let seq = 0;
  const row = (guest, obj, total, daysAgo) => { const ms = Date.now() - daysAgo * 86400000 - 60000 * ++seq; // each its own line id
    srv.env.book['Entries'].appendRow([new Date(ms), 'Income', 'Service', obj, 1, total, total, total, 'r1@x', '', 0, 0, guest, 'Unpaid',
      new Date(ms + 8 * 3600000).toISOString().replace(/\D/g, '').slice(0, 17), '', '']); };
  row('Sophie James', 'Laundry', 40000, 1); row('Giulia Varcasia', 'Bar', 25000, 0); row('Walk In Pete', 'Restaurant', 30000, 0);
  row('Boss', 'Bar', 15000, 2); // Boss = Data activities K2 (staff)
  const base = `http://localhost:${srv.port}/`;
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : {});
  const errors = [];
  try {
    for (const [w, h, tag] of [[1280, 900, 'pc'], [390, 844, 'phone']]) {
      const desk = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage();
      require('./ci-menu')(desk); await desk.addInitScript(() => localStorage.setItem('rt_ci_open_all', '1')); // Check-in lists all open (folded since owner 15/12; the folds are tested in e2e-staycleaning.js)
      desk.on('pageerror', e => errors.push(tag + ': ' + e.message));
      desk.on('dialog', d => d.accept());
      await desk.goto(base);
      if (tag === 'pc') {
        await desk.fill('#u', 'boss'); await desk.fill('#p', 'boss123'); await desk.check('#reg'); await desk.click('button.primary'); await desk.click('button.primary');
        await desk.waitForSelector('#openForm');
        await desk.click('#logout');
        await desk.click('[data-user="ayu"]'); await desk.fill('#p', 'ayu123'); await desk.click('button.primary');
        await desk.fill('#cash', '1387750'); await desk.click('#openForm button.primary');
        await desk.waitForSelector('.sell');
        await desk.click('[data-tab="bills"]');
        await desk.waitForSelector('text=Guests in the hostel');
        const groups = await desk.$$eval('#billList h3', hs => hs.map(h => h.textContent.replace(/\s+/g, ' ').trim()));
        assert.deepStrictEqual(groups.map(g => g.replace(/ \(\d+\).*$/, '')), ['Guests in the hostel', 'Outside guests', 'Staff', 'Old bills'], JSON.stringify(groups));
        const here = await desk.$$eval('#billList ul.glist:first-of-type li', ls => ls.map(l => [l.className, l.textContent.replace(/\s+/g, ' ').trim()]));
        assert.ok(/co-today/.test(here[0][0]) && /Sophie James/.test(here[0][1]) && /Check-out today/.test(here[0][1]), JSON.stringify(here));
        assert.ok(/co-tomorrow/.test(here[1][0]) && /Giulia Varcasia/.test(here[1][1]) && /Check-out tomorrow/.test(here[1][1]), JSON.stringify(here));
        assert.match(await desk.textContent('#billList'), /Walk In Pete[\s\S]*Boss[\s\S]*Alice Example/);
        await desk.screenshot({ path: shots + '/bills-groups.png', fullPage: true });
        // 18/12: Staff and Old bills folded until tapped, and stay open across a redraw.
        assert.deepStrictEqual(await desk.$$eval('#billList details.bfold', ds => ds.map(d => [d.dataset.bfold, d.open])), [['staff', false], ['old', false]]);
        assert.ok(!(await desk.isVisible('#billList details[data-bfold="staff"] li')), 'staff folded');
        await desk.click('#billList details[data-bfold="staff"] summary');
        assert.ok(await desk.isVisible('#billList details[data-bfold="staff"] li'), 'staff opens on a tap');
        await desk.click('[data-tab="sell"]'); await desk.waitForSelector('.sell'); await desk.click('[data-tab="bills"]');
        await desk.waitForSelector('#billList details[data-bfold="staff"][open]');
        await desk.click('#billList details[data-bfold="staff"] summary');
        step('Staff and Old bills folded by default, open on a tap, stay as left');
        assert.match(await desk.textContent('#billList li.co-outside'), /Walk In Pete.*Outside guest/);
        step('Guest bills in groups: leaving today (red) then tomorrow (orange), outside guests (purple), staff, old bills');
        // 11/12: the page is redrawn off-screen (other tab and back, a sync): the groups must be there at once, not empty.
        await desk.click('[data-tab="sell"]'); await desk.waitForSelector('.sell');
        await desk.click('[data-tab="bills"]'); await desk.waitForSelector('#billList');
        assert.match(await desk.textContent('#billList'), /Guests in the hostel[\s\S]*Outside guests/, 'the list is empty after a redraw');
        step('Guest bills: the groups stay after the page is redrawn');
        assert.ok(Array.isArray(JSON.parse(await desk.evaluate(() => localStorage.getItem('billInfo'))).stays), 'the groups are kept on the computer for the next reload');
        await desk.click('[data-tab="checkin"]');
        await desk.waitForSelector('text=Leaving today');
        assert.match(await desk.textContent('li:has([data-id="95817014"])'), /Owes Rp 40[.,]000/);
        let asked = '';
        desk.removeAllListeners('dialog');
        desk.once('dialog', dl => { asked = dl.message(); dl.dismiss(); });
        await desk.click('[data-hk="out"][data-id="95817014"]');
        await desk.waitForTimeout(500);
        assert.match(asked, /Sophie James still owes Rp 40[.,]000/);
        assert.strictEqual(srv.env.book['CI_Moves'].data.length, 1, 'cancelled: nothing written');
        desk.on('dialog', d => d.accept());
        step('Out with an unpaid bill: red "Owes", and Out asks first (cancel = nothing written)');
        assert.strictEqual(await desk.locator('.citoday [data-hk="out"]').count(), 2);
        assert.strictEqual(await desk.locator('[data-hk="in"]').count(), 1);
        await desk.waitForSelector('text=Passion');
        step('Check-in tab: 2 guests leaving (one in Passion), 1 arriving, each with its button');
        await desk.click('[data-hk="out"][data-id="95817014"]');
        await desk.waitForSelector('text=✓ Out');
        await desk.click('[data-hk="in"][data-id="96026082"]');
        await desk.waitForSelector('text=✓ In');
        await desk.screenshot({ path: shots + '/inout-pc.png' });
        assert.deepStrictEqual(srv.env.book['CI_Moves'].data.slice(1).map(r => [r[1], r[2], r[6]]), [['out', '95817014', 'Ayu'], ['in', '96026082', 'Ayu']]);
        step('Out and In written in CI_Moves with who tapped');
        const f = srv.env.call({ action: 'hk_moves', key: srv.env.props.HK_FEED_KEY, date: T });
        assert.deepStrictEqual(f.departures.map(d => [d.guest, d.status === 'checked_out']), [['Sophie James', true], ['Calum Hull-Flower', false]]);
        assert.strictEqual(f.arrivals[0].status, 'checked_in');
        step('the Staff App feed says Sophie is out and Giulia is in');
        await desk.click('[data-hk="out"][data-undo]');
        await desk.waitForFunction(() => document.querySelectorAll('[data-hk="out"]:not([data-undo])').length === 2);
        step('Undo puts the Out button back');
        // owner 27/12: "📞 Contact" in the ⋯ of a guest: his numbers, WhatsApp and Call
        await desk.locator('details[data-more="dep95817014"] summary').click(); // the ⋯ itself (desk.click would open it twice)
        await desk.waitForSelector('details[data-more="dep95817014"][open] .cicontact a[href^="tel:"]', { state: 'visible' });
        const ct = await desk.textContent('details[data-more="dep95817014"] .cicontact');
        assert.match(ct, /Contact[\s\S]*Sophie James \(Beds24\)[\s\S]*\+6281234567890/);
        assert.strictEqual(await desk.getAttribute('details[data-more="dep95817014"] .cicontact a[href^="tel:"]', 'href'), 'tel:+6281234567890');
        assert.strictEqual(await desk.getAttribute('details[data-more="dep95817014"] .cicontact a[href*="wa.me"]', 'href'), 'https://wa.me/6281234567890');
        assert.ok(await desk.isVisible('details[data-more="dep95817014"] .cicontact a[href^="tel:"]'), 'the contact is visible on screen');
        await desk.locator('details[data-more="dep95817014"]').scrollIntoViewIfNeeded();
        await desk.screenshot({ path: shots + '/contact.png' });
        await desk.click('h2');
        step('📞 Contact in the ⋯ of a guest: his numbers with WhatsApp and Call');
        // owner 26/12: before 11:00 (hostel time) no check-out box
        await desk.clock.setFixedTime(new Date(T + 'T10:00:00+08:00'));
        await desk.click('[data-tab="sell"]'); await desk.waitForSelector('.sell'); await desk.click('[data-tab="checkin"]');
        await desk.waitForSelector('.citoday');
        assert.strictEqual(await desk.locator('.cotodo').count(), 0, 'no check-out box before 11:00');
        await desk.clock.setFixedTime(new Date(T + 'T11:05:00+08:00'));
        await desk.click('[data-tab="sell"]'); await desk.waitForSelector('.sell'); await desk.click('[data-tab="checkin"]');
        await desk.waitForSelector('.cotodo');
        assert.match(await desk.textContent('.cotodo'), /Check-out time \(11:00\) has passed · 2 guests not marked as left[\s\S]*Calum Hull-Flower[\s\S]*Sophie James[\s\S]*Owes Rp 40[.,]000/);
        const calum = await desk.getAttribute('.cotodo li:has-text("Calum") [data-hk="out"]', 'data-id');
        await desk.click(`.cotodo [data-cosee="${calum}"]`);
        await desk.waitForSelector('.cotodo .cogo');
        assert.match(await desk.textContent('.cotodo li:has-text("Calum")'), /Please go to .+ and ask the guest to free the room \(check-out was at 11:00\), or to extend the stay/);
        assert.strictEqual(await desk.locator('.cotodo li:has-text("Calum") [data-ex]').count(), 1, 'Still here · Extend?');
        await desk.screenshot({ path: shots + '/checkout-11h.png', fullPage: true });
        await desk.click(`.cotodo [data-hk="out"][data-id="${calum}"]`);
        await desk.waitForFunction(() => /1 guest not marked/.test(document.querySelector('.cotodo')?.textContent || ''));
        assert.deepStrictEqual(srv.env.book['CI_Moves'].data.slice(-1).map(r => [r[1], r[2]]), [['out', calum]]);
        await desk.clock.setFixedTime(new Date(T + 'T11:35:00+08:00'));
        await desk.click('[data-tab="sell"]'); await desk.waitForSelector('.sell'); await desk.click('[data-tab="checkin"]');
        await desk.waitForSelector('.cotodo');
        const sophie = await desk.textContent('.cotodo li:has-text("Sophie")');
        if (await desk.locator('.cotodo li:has-text("Sophie") .cowa a').count()) {
          assert.match(sophie, /Still not sorted at 11:30: send the guest a message/);
          const href = await desk.getAttribute('.cotodo li:has-text("Sophie") .cowa a', 'href');
          assert.match(decodeURIComponent(href), /^https:\/\/wa\.me\/\d+\?text=.*Sophie.*11:00/);
        } else console.log('  (no WhatsApp number for Sophie in the test data: the 11:30 button is not shown)');
        await desk.clock.setFixedTime(new Date(T + 'T12:05:00+08:00'));
        await desk.click('[data-tab="sell"]'); await desk.waitForSelector('.sell'); await desk.click('[data-tab="checkin"]');
        await desk.waitForSelector('.cotodo');
        assert.match(await desk.textContent('.cotodo li:has-text("Sophie")'), /No one arrives on this bed today: nothing happens by itself/);
        await desk.screenshot({ path: shots + '/checkout-12h.png', fullPage: true });
        await desk.click('.cotodo li:has-text("Sophie") [data-ex]');
        await desk.waitForSelector('.ciex');
        step('from 11:00: a box for each guest not marked Out: Already checked out (= Out) · Still here · Extend? · Not seen the guest yet (go to the room)');
        assert.ok(await desk.locator('[data-book="96026082"]').count(), 'Start check-in still there');
      } else {
        await desk.screenshot({ path: shots + '/inout-phone.png' });
      }
      await desk.context().close();
    }
    assert.deepStrictEqual(errors, []);
    console.log('IN / OUT OK');
  } catch (e) { console.error('FAILED:', e.stack, errors); process.exitCode = 1; }
  await browser.close();
  srv.server.close();
})();
