// End-to-end (owner 10/12): guest messages of Booking.com / Airbnb / Expedia at the TOP of the reception — banner with
// the number of new messages, conversations to read, "seen" when opened, alert again when a new one arrives.
// Run: node dev/tests/e2e-messages.js
const { chromium } = (() => { try { return require('playwright-core'); } catch { return require('playwright'); } })();
const assert = require('assert');
const fs = require('fs');
const { start } = require('./dev-server');

const shots = __dirname + '/shots';
fs.mkdirSync(shots, { recursive: true });
const step = m => console.log('  ✓ ' + m);

(async () => {
  const srv = await start();
  const M = srv.env.ctx.MESSAGES;
  M._clock(() => new Date());
  const b24 = { messages: [], bookings: {
    111: { id: 111, firstName: 'Anna', lastName: 'Berg', channel: 'booking', roomId: 460592, arrival: '2026-12-12', departure: '2026-12-14' },
    222: { id: 222, firstName: 'Tom', lastName: 'Lee', channel: 'airbnb', roomId: 460595, arrival: '2026-12-11', departure: '2026-12-13' } } };
  const now = Date.now(), ago = min => new Date(now - min * 60000).toISOString();
  b24.messages = [
    { id: 1, bookingId: 111, time: ago(50), source: 'guest', message: 'Hi! Can we arrive at 23:00 with the last boat?', read: false },
    { id: 2, bookingId: 222, time: ago(300), source: 'guest', message: 'Do you have towels?', read: false },
    { id: 3, bookingId: 222, time: ago(290), source: 'host', message: 'Yes, towels are free.', read: true }];
  const posts = [];
  M._fetch((url, opt) => {
    const u = new URL(url); let body;
    if (u.pathname.endsWith('/authentication/setup')) body = { refreshToken: 'RT' };
    else if (u.pathname.endsWith('/authentication/token')) body = { token: 'AT', expiresIn: 86400 };
    else if (u.pathname.endsWith('/bookings/messages') && opt.method === 'POST') { posts.push(JSON.parse(opt.payload)); body = [{ success: true, new: { id: 500 + posts.length } }]; }
    else if (u.pathname.endsWith('/bookings/messages')) body = { success: true, data: b24.messages, pages: { nextPageExists: false } };
    else body = { success: true, data: u.searchParams.getAll('id').map(id => b24.bookings[id]).filter(Boolean) };
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify(body) };
  });
  srv.env.ctx.MSG_connect('CODE');
  const rep = srv.env.ctx.SpreadsheetApp.getActiveSpreadsheet().insertSheet('UI_Replies');
  rep.appendRow(['Label', 'Text']); rep.appendRow(['Late arrival', 'No problem, the night staff will welcome you.']);
  const base = `http://localhost:${srv.port}/`;
  const browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } : {});
  const errors = [];
  try {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await p.addInitScript(() => { globalThis.RABBIT_MSG_MS = 2000; });   // WhatsApp read every 2 s here (30 s for real)
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(base);
    await p.fill('#u', 'boss'); await p.fill('#p', 'boss123'); await p.check('#reg'); await p.click('button.primary'); await p.click('button.primary');
    await p.waitForSelector('#openForm');
    await p.click('#logout');
    await p.click('[data-user="ayu"]'); await p.fill('#p', 'ayu123'); await p.click('button.primary');
    await p.waitForSelector('.msgbanner');
    assert.match(await p.innerText('.msgbanner'), /1 new guest message \(Booking\.com\)/);
    assert.strictEqual(await p.innerText('#who .msgicon .msgbadge'), '1', 'the ✉ icon of the top bar shows 1 unread');
    const firstBox = await p.$eval('.msgbanner', el => el.getBoundingClientRect().top);
    const openBox = await p.$eval('#openForm', el => el.getBoundingClientRect().top);
    assert.ok(firstBox < openBox, 'the banner is above the screen of the shift');
    assert.ok(await p.evaluate(() => JSON.parse(localStorage.getItem('rabbitMsgAlerted') || '[]').includes('1')), 'alert given once for message 1');
    await p.screenshot({ path: shots + '/messages-banner.png' });
    step('new Booking.com message: blue banner at the top, alert given');

    await p.click('.msgbanner');
    await p.waitForSelector('.msgpanel');
    const panel = await p.innerText('.msgpanel');
    assert.match(panel, /Anna Berg/); assert.match(panel, /Tom Lee/); assert.match(panel, /Airbnb/);
    await p.click('.msgthread.new .msghead');
    await p.waitForSelector('.msgchat');
    assert.match(await p.innerText('.msgchat'), /arrive at 23:00/);
    await p.waitForFunction(() => !document.querySelector('.msgthread.new'));
    assert.match(await p.innerText('.msgpanel'), /Opened here by Ayu/);
    await p.screenshot({ path: shots + '/messages-panel.png' });
    step('the list: both conversations; opened → not new any more, "Opened here by Ayu"');

    // answer Anna (Booking.com): a link is refused before sending, then a quick reply + a few words, Send
    await p.fill('[data-msgtext="111"]', 'Yes! See www.therabbittree.com');
    await p.click('[data-msg="send"]');
    await p.waitForSelector('.msgpanel .error');
    assert.match(await p.innerText('.msgpanel .error'), /does not accept links/);
    assert.strictEqual(posts.length, 0);
    assert.strictEqual(await p.inputValue('[data-msgtext="111"]'), 'Yes! See www.therabbittree.com', 'the text is kept');
    await p.fill('[data-msgtext="111"]', '');
    await p.click('[data-msg="chip"]');
    await p.waitForFunction(() => document.querySelector('[data-msgtext="111"]').value.startsWith('No problem'));
    await p.focus('[data-msgtext="111"]'); await p.keyboard.press('End');
    await p.keyboard.type(' See you tonight!');
    await p.click('[data-msg="send"]');
    await p.waitForSelector('.msgpanel .note.ok');
    assert.deepStrictEqual(posts, [[{ bookingId: 111, message: 'No problem, the night staff will welcome you. See you tonight!' }]]);
    const chat = await p.innerText('.msgchat');
    assert.match(chat, /Rabbit Tree \(Ayu\)/); assert.match(chat, /See you tonight!/);
    assert.strictEqual(await p.inputValue('[data-msgtext="111"]'), '', 'box emptied after sending');
    await p.screenshot({ path: shots + '/messages-answered.png' });
    step('answer from the desk: link refused before sending, quick reply + text sent, shown with the name of the sender');

    await p.click('[data-msg="close"]');
    await p.waitForSelector('.msgpanel', { state: 'detached' });
    assert.strictEqual(await p.$('.msgbanner'), null, 'nothing new: no banner');
    assert.strictEqual(await p.$('#who .msgicon .msgbadge'), null, 'nothing new: the icon has no number');
    await p.click('#who .msgicon');
    await p.waitForSelector('.msgpanel');
    await p.click('[data-msg="close"]');
    await p.waitForSelector('.msgpanel', { state: 'detached' });
    step('nothing new: no banner, the ✉ icon without number still opens the messages');

    b24.messages.push({ id: 4, bookingId: 222, time: new Date().toISOString(), source: 'guest', message: 'Thanks! And the ferry time?', read: false });
    srv.env.ctx.MSG_poll();
    await p.click('#refreshBtn');
    await p.waitForSelector('.msgbanner');
    assert.match(await p.innerText('.msgbanner'), /1 new guest message \(Airbnb\)/);
    assert.strictEqual(await p.innerText('#who .msgicon .msgbadge'), '1');
    assert.ok(await p.evaluate(() => JSON.parse(localStorage.getItem('rabbitMsgAlerted') || '[]').includes('4')));
    await p.screenshot({ path: shots + '/messages-new-again.png' });
    step('a new Airbnb message after the refresh: the banner comes back with an alert');

    // owner 12/12: an email from a company got through → "Not a guest" takes it out, for good
    srv.env.props.MAIL_SECRET = 'S3CRET-phrase';
    const r = srv.env.call({ action: 'msg_mail_sync', secret: 'S3CRET-phrase', sent: [], mails: [{ id: 'a1b2c3d4e5', thread: 'aa11bb22cc33',
      at: new Date().toISOString(), fromMe: false, name: 'Kadek Supplies', email: 'sales@kadek.example', subject: 'Price list 2027', text: 'Dear partner, our new prices.' }] });
    assert.strictEqual(r.added, 1);
    await p.click('#refreshBtn');
    await p.click('#who .msgicon');
    await p.waitForSelector('[data-msg="thread"][data-book="maa11bb22cc33"]');
    await p.click('[data-msg="thread"][data-book="maa11bb22cc33"]');
    await p.waitForSelector('[data-msg="notguest"]');
    assert.match(await p.innerText('.msgpanel'), /Email conversation with sales@kadek\.example/);
    await p.waitForFunction(() => /Opened here by/.test(document.querySelector('.msgthread:has([data-msg="notguest"])').innerText));
    await p.screenshot({ path: shots + '/messages-notguest.png' });
    p.once('dialog', d => d.accept());
    await p.click('[data-msg="notguest"]');
    await p.waitForSelector('.msgpanel .note.ok');
    assert.match(await p.innerText('.msgpanel .note.ok'), /Kadek Supplies: not a guest, taken out of the list/);
    assert.strictEqual(await p.$('[data-book="maa11bb22cc33"]'), null, 'gone from the list');
    assert.strictEqual(srv.env.call({ action: 'msg_mail_sync', secret: 'S3CRET-phrase', sent: [], mails: [{ id: 'b1b2c3d4e5', thread: 'bb11bb22cc33',
      at: new Date().toISOString(), fromMe: false, name: 'Kadek', email: 'sales@kadek.example', subject: 'Reminder', text: 'Hello again' }] }).added, 0);
    step('email from a company: address shown, "Not a guest" takes it out and its next emails stay out');
    // owner 27/12: WhatsApp in the same list, read every 30 s (faster here), answered from the desk
    assert.match(await p.innerText('.msgpanel'), /WhatsApp messages are not here/);
    Object.assign(srv.env.props, { MSG_WA_LIVE: 'yes', CI_WA_SECRET: 'gs', WA_YCLOUD_KEY: 'k', CI_WA_NUMBER: '+6281234567890' });
    const wa = [];
    M._fetch((url, opt) => { wa.push(JSON.parse(opt.payload)); return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ id: 'y1', wamid: 'wamid.OUT', status: 'accepted' }) }; });
    const waIn = o => srv.env.call({ action: 'msg_wa_in', secret: 'gs', kind: 'in', ...o });
    waIn({ id: 'wamid.1', contact: '+33612345678', name: 'Giulia', at: ago(4), text: 'Hello! Do you still have two beds for tonight?' });
    waIn({ id: 'wamid.2', contact: '+4915112345678', name: 'Jonas', at: ago(30 * 60), text: 'Can we leave our bags?' });
    waIn({ id: 'wamid.3', contact: '+34611222333', name: 'Lucia', at: ago(12), text: 'Thank you!' });
    await p.click('#refreshBtn');
    await p.waitForSelector('[data-book="w33612345678"]');
    assert.match(await p.innerText('.msgthread:has([data-book="w33612345678"])'), /WhatsApp\s*Giulia\s*To answer · 4 min/);
    await p.screenshot({ path: shots + '/messages-whatsapp-list.png' });
    await p.click('[data-msg="thread"][data-book="w34611222333"]'); await p.click('[data-msg="noanswer"]');
    await p.waitForFunction(() => /No answer needed: Ayu/.test(document.querySelector('.msgpanel').innerText));
    await p.click('[data-msg="thread"][data-book="w4915112345678"]');
    await p.waitForSelector('.msglate'); assert.strictEqual(await p.$('[data-msg="send"]'), null, 'after 24 h: the phone only');
    await p.click('[data-msg="thread"][data-book="w33612345678"]');
    await p.waitForFunction(() => /Opened here by/.test(document.querySelector('.msgthread:has([data-book="w33612345678"])').innerText));
    await p.fill('[data-msgtext="w33612345678"]', 'Yes, two beds are free tonight. See you soon!');
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.screenshot({ path: shots + '/messages-whatsapp-open.png' });
    await p.click('[data-msg="send"]');
    await p.waitForSelector('.msgpanel .note.ok');
    assert.strictEqual(wa[0].to, '+33612345678');
    assert.match(await p.innerText('.msgchat'), /Rabbit Tree \(Ayu\)/);
    // a new message while the desk is typing: it comes by itself and the typing is kept
    await p.fill('[data-msgtext="w33612345678"]', 'I also want to say');
    waIn({ id: 'wamid.4', contact: '+33612345678', name: 'Giulia', at: new Date().toISOString(), text: 'Great, what time is dinner?' });
    await p.waitForFunction(() => /what time is dinner/.test(document.querySelector('.msgchat').innerText), null, { timeout: 15000 });
    assert.strictEqual(await p.inputValue('[data-msgtext="w33612345678"]'), 'I also want to say');
    assert.strictEqual(await p.evaluate(() => document.activeElement.dataset.msgtext), 'w33612345678', 'the cursor stays in the box');
    await p.screenshot({ path: shots + '/messages-whatsapp-answered.png' });
    step('WhatsApp: arrives by itself, "To answer", no answer needed, 24 h limit, answered with the name, typing kept');
    // owner 27/12: "Send to Manager" (the Staff App's Telegram robot is pretended here)
    const given = []; M._hook(x => { given.push(x); return { code: 200, body: { ok: true } }; });
    await p.click('#refreshBtn');
    await p.waitForSelector('[data-msg="manager"]');
    await p.screenshot({ path: shots + '/messages-manager-button.png', fullPage: true });
    await p.click('[data-msg="manager"]');
    await p.waitForSelector('.msgmgr');
    assert.match(await p.innerText('.msgmgr'), /Sent to the manager by Ayu/);
    assert.strictEqual(given[0].thread, 'w33612345678');
    await p.screenshot({ path: shots + '/messages-manager.png', fullPage: true });
    step('Send to Manager: given once, shown with the name of the receptionist');
    // owner 30/12: "Not appropriate", the owner and the managers only
    const flagged = []; M._flagHook(x => { flagged.push(x); return { code: 200, body: { ok: true, told: true } }; });
    assert.strictEqual(await p.locator('[data-msg="flag"]').count(), 0, 'nothing for the staff');
    await p.click('#logout');
    await p.waitForSelector('#loginForm'); await p.screenshot({ path: shots + '/messages-login.png' });
    if (await p.locator('[data-act="typed"]').count()) await p.click('[data-act="typed"]');
    await p.fill('#u', 'boss'); await p.fill('#p', 'boss123'); await p.click('button.primary');
    await p.waitForSelector('#who .msgicon'); await p.click('#refreshBtn');
    if (!await p.locator('.msgpanel').count()) await p.click('#who .msgicon');
    await p.waitForSelector('.msgpanel');
    if (!await p.locator('.msgchat').count()) await p.click('[data-msg="thread"][data-book="w33612345678"]');
    await p.waitForSelector('[data-msg="flag"]');
    await p.click('[data-msg="flag"]');
    await p.click('[data-msg="flagyes"]');
    await p.waitForSelector('.msgpanel .error'); assert.strictEqual(flagged.length, 0, 'no reason, nothing sent');
    await p.fill('.msgwhy textarea', 'Tell the guest the price too, and say which beds.');
    await p.screenshot({ path: shots + '/messages-flag-why.png', fullPage: true });
    await p.click('[data-msg="flagyes"]');
    await p.waitForSelector('.msgbad');
    assert.match(await p.innerText('.msgbad'), /Tell the guest the price too/);
    assert.match(await p.innerText('.msgpanel .note.ok'), /told in the Staff App/);
    assert.deepStrictEqual([flagged[0].user, flagged[0].name, flagged[0].undo], ['ayu', 'Ayu', false]);
    await p.screenshot({ path: shots + '/messages-flagged.png', fullPage: true });
    await p.click('[data-msg="unflag"]');
    await p.waitForSelector('[data-msg="flag"]'); assert.strictEqual(flagged[1].undo, true);
    step('Not appropriate: owner only, reason needed, the person told, taken back');
    assert.deepStrictEqual(errors, []);
    console.log('e2e-messages: all good');
  } finally { await browser.close(); srv.server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
