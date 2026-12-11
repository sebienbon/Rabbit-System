// Guest messages of Booking.com / Airbnb / Expedia read in Beds24 (37.Messages.gs, owner 10/12).
// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const { makeEnv } = require('./gas-shim');

function env0() {
  const env = makeEnv({ sheets: {
    'Cashouts&Cor': [['Column 1', 'Time ', 'Cashout', 'Difference', 'Cash in box', 'Change suply', 'Author', 'Comment', 'Type']],
    'Entries': [['Date']], 'Entries Manual': [['']], 'Data activities': [['Activity']],
    '24datafeed': [['Guest Name', 'First Name', 'Full']], 'New guest': [['', '', '', '', '', 'Bob Sample']],
  } });
  env.ctx.UI_setup();
  const users = env.book['UI_Users'];
  users.appendRow(['ayu', 'Ayu', 'staff', 'r1@x', 'pw', '', '', '']);
  users.appendRow(['made', 'Made', 'gear', 'made@x', 'pw', '', '', '']);
  env.ctx.MESSAGES._clock(() => new Date('2026-12-10T12:00:00Z'));
  // A fake Beds24
  env.b24 = { messages: [], bookings: {}, calls: [], posts: [], postReply: null };
  env.ctx.MESSAGES._fetch((url, opt) => {
    env.b24.calls.push(url);
    const u = new URL(url); let body;
    if (u.pathname.endsWith('/authentication/setup')) body = opt.headers.code === 'GOOD' ? { refreshToken: 'RT' } : { error: 'bad' };
    else if (u.pathname.endsWith('/authentication/token')) body = { token: 'AT', expiresIn: 86400 };
    else if (u.pathname.endsWith('/bookings/messages') && opt.method === 'POST') { const p = JSON.parse(opt.payload); env.b24.posts.push({ token: opt.headers.token, p }); body = env.b24.postReply || [{ success: true, new: { id: 900 + env.b24.posts.length } }]; }
    else if (u.pathname.endsWith('/bookings/messages')) body = { success: true, data: env.b24.messages, pages: { nextPageExists: false } };
    else if (u.pathname.endsWith('/bookings')) body = { success: true, data: u.searchParams.getAll('id').map(id => env.b24.bookings[id]).filter(Boolean) };
    const status = body && body.error ? 400 : 200;
    return { getResponseCode: () => status, getContentText: () => JSON.stringify(body) };
  });
  return env;
}
const login = (env, u) => env.call({ action: 'login', username: u, password: 'pw', deviceId: 'dev-' + u }).token;

test('not connected: nothing read, the desk sees "off"', () => {
  const env = env0();
  assert.match(env.ctx.MSG_poll(), /not connected/);
  const st = env.call({ action: 'msg_state', token: login(env, 'ayu') }).messages;
  assert.strictEqual(st.on, false); assert.strictEqual(st.newCount, 0);
});

test('a bad invite code is refused and nothing is kept', () => {
  const env = env0();
  assert.throws(() => env.ctx.MSG_connect('WRONG'), /refused/);
  assert.strictEqual(env.props.MSG_REFRESH, undefined);
});

test('new guest message: NEW at the desk, with guest, channel and room; opened → seen with the name', () => {
  const env = env0();
  env.b24.bookings['111'] = { id: 111, firstName: 'Anna', lastName: 'Berg', channel: 'booking', roomId: 460592, arrival: '2026-12-12', departure: '2026-12-14' };
  env.b24.messages = [{ id: 1, bookingId: 111, time: '2026-12-10T10:00:00Z', source: 'guest', message: 'Hi, can we arrive at 23:00?', read: false },
    { id: 2, bookingId: 111, time: '2026-12-10T10:01:00Z', source: 'system', message: 'auto', read: true }];
  assert.match(env.ctx.MSG_connect('GOOD'), /1 new message/);
  assert.strictEqual(env.props.MSG_REFRESH, 'RT');
  const ayu = login(env, 'ayu');
  let st = env.call({ action: 'msg_state', token: ayu }).messages;
  assert.strictEqual(st.on, true); assert.strictEqual(st.newCount, 1);
  const t = st.threads[0];
  assert.deepStrictEqual([t.guest, t.channel, t.roomId, t.arrival, t.isNew], ['Anna Berg', 'booking', '460592', '2026-12-12', true]);
  assert.deepStrictEqual(t.messages.map(m => m.from), ['guest'], 'system messages are not shown');
  // the pull carries the same summary
  assert.strictEqual(env.call({ action: 'pull', token: ayu }).messages.newCount, 1);
  st = env.call({ action: 'msg_seen', token: ayu, bookingId: '111' }).messages;
  assert.strictEqual(st.newCount, 0); assert.strictEqual(st.threads[0].seen.by, 'Ayu');
  // polling again does not duplicate
  env.ctx.MSG_poll();
  assert.strictEqual(env.book['UI_Messages'].getLastRow(), 2);
});

test('answered in Beds24 (host message after) or read in Beds24 → not NEW', () => {
  const env = env0();
  env.b24.bookings['5'] = { id: 5, firstName: 'Tom', channel: 'airbnb', roomId: 1 };
  env.b24.bookings['6'] = { id: 6, firstName: 'Lea', channel: 'expedia', roomId: 1 };
  env.b24.messages = [
    { id: 10, bookingId: 5, time: '2026-12-10T08:00:00Z', source: 'guest', message: 'Towels?', read: false },
    { id: 11, bookingId: 5, time: '2026-12-10T08:05:00Z', source: 'host', message: 'Yes!', read: true },
    { id: 12, bookingId: 6, time: '2026-12-10T09:00:00Z', source: 'guest', message: 'Ferry time?', read: false }];
  env.ctx.MSG_connect('GOOD');
  const ayu = login(env, 'ayu');
  let st = env.call({ action: 'msg_state', token: ayu }).messages;
  assert.deepStrictEqual(st.threads.map(t => [t.bookingId, t.isNew]), [['6', true], ['5', false]]);
  env.b24.messages[2].read = true;   // someone read it in Beds24
  env.ctx.MSG_poll();
  st = env.call({ action: 'msg_state', token: ayu }).messages;
  assert.strictEqual(st.newCount, 0);
});

test('a message that looks like a formula is written as text; gear accounts do not see messages', () => {
  const env = env0();
  env.b24.bookings['7'] = { id: 7, firstName: '=HYPERLINK("x")', channel: 'booking' };
  env.b24.messages = [{ id: 20, bookingId: 7, time: '2026-12-10T09:00:00Z', source: 'guest', message: '=IMPORTXML("http://x")', read: false }];
  env.ctx.MSG_connect('GOOD');
  const sh = env.book['UI_Messages'];
  assert.strictEqual(sh.kind(2, 5), 'text'); assert.strictEqual(sh.kind(2, 7), 'text');
  assert.strictEqual(env.call({ action: 'msg_state', token: login(env, 'ayu') }).messages.threads[0].messages[0].text, '=IMPORTXML("http://x")', 'shown as typed');
  const made = env.call({ action: 'login', username: 'made', password: 'pw', deviceId: 'dev-made' });
  if (made.token) assert.strictEqual(env.call({ action: 'msg_state', token: made.token }).error, 'forbidden');
  assert.strictEqual(env.call({ action: 'msg_seen', token: login(env, 'ayu'), bookingId: 'x;1' }).error, 'bad_request');
});

test('MSG_setup installs one 5-minute trigger', () => {
  const env = env0();
  env.ctx.MSG_setup(); env.ctx.MSG_setup();
  assert.deepStrictEqual(env.triggers.filter(t => t.fn === 'MSG_poll').map(t => t.minutes), [5]);
});

test('answer from the desk: sent to Beds24, shown with the sender, the conversation is not new any more', () => {
  const env = env0();
  env.b24.bookings['111'] = { id: 111, firstName: 'Anna', channel: 'airbnb', roomId: 1 };
  env.b24.messages = [{ id: 1, bookingId: 111, time: '2026-12-10T10:00:00Z', source: 'guest', message: 'Late check-in ok?', read: false }];
  env.ctx.MSG_connect('GOOD');
  const ayu = login(env, 'ayu');
  const st = env.call({ action: 'msg_send', token: ayu, bookingId: '111', text: '  Yes, no problem!  ' }).messages;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.b24.posts)), [{ token: 'AT', p: [{ bookingId: 111, message: 'Yes, no problem!' }] }]);
  const t = st.threads[0];
  assert.strictEqual(t.isNew, false); assert.strictEqual(st.newCount, 0);
  assert.deepStrictEqual(t.messages.slice(-1).map(m => [m.from, m.text, m.by]), [['host', 'Yes, no problem!', 'Ayu']]);
  // Beds24 gives the same message back at the next reading: not twice
  env.b24.messages.push({ id: 901, bookingId: 111, time: '2026-12-10T12:00:00Z', source: 'host', message: 'Yes, no problem!', read: true });
  env.ctx.MSG_poll();
  assert.strictEqual(env.book['UI_Messages'].getLastRow(), 3);
});

test('Beds24 gives no id back: the answer is matched at the next reading (no double)', () => {
  const env = env0();
  env.b24.bookings['5'] = { id: 5, firstName: 'Tom', channel: 'expedia' };
  env.b24.messages = [{ id: 10, bookingId: 5, time: '2026-12-10T08:00:00Z', source: 'guest', message: 'Ferry?', read: false }];
  env.ctx.MSG_connect('GOOD');
  env.b24.postReply = [{ success: true }];
  env.call({ action: 'msg_send', token: login(env, 'ayu'), bookingId: '5', text: 'At 9:00' });
  env.b24.messages.push({ id: 77, bookingId: 5, time: '2026-12-10T12:00:00Z', source: 'host', message: 'At 9:00', read: true });
  env.ctx.MSG_poll();
  const ids = env.book['UI_Messages'].getRange(2, 1, env.book['UI_Messages'].getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  assert.deepStrictEqual(ids, ['10', '77']);
});

test('Booking.com rules checked before sending; a refusal of Beds24 is shown; nothing written', () => {
  const env = env0();
  env.b24.bookings['7'] = { id: 7, firstName: 'Lea', channel: 'booking' };
  env.b24.messages = [{ id: 20, bookingId: 7, time: '2026-12-10T09:00:00Z', source: 'guest', message: 'Hi', read: false }];
  env.ctx.MSG_connect('GOOD');
  const ayu = login(env, 'ayu');
  const send = text => env.call({ action: 'msg_send', token: ayu, bookingId: '7', text });
  assert.match(send('See https://therabbittree.com/welcome').message, /links/);
  assert.match(send('see therabbittree.com').message, /links/);
  assert.match(send('mail me @ x').message, /\* and @/);
  assert.match(send('   ').message, /Write an answer/);
  assert.strictEqual(send('x'.repeat(2001)).error, 'bad_request');
  assert.strictEqual(env.call({ action: 'msg_send', token: ayu, bookingId: '999', text: 'hi' }).error, 'bad_request', 'unknown conversation');
  assert.strictEqual(env.b24.posts.length, 0, 'nothing sent');
  env.b24.postReply = [{ success: false, errors: [{ message: 'messaging not enabled' }] }];
  const r = send('Welcome!');
  assert.strictEqual(r.error, 'beds24_refused'); assert.match(r.message, /messaging not enabled/);
  assert.strictEqual(env.book['UI_Messages'].getLastRow(), 2, 'a refused answer is not written');
});

test('quick replies of the tab UI_Replies come with the messages; suggestions: none yet', () => {
  const env = env0();
  env.b24.bookings['111'] = { id: 111, firstName: 'Anna', channel: 'airbnb' };
  env.b24.messages = [{ id: 1, bookingId: 111, time: '2026-12-10T10:00:00Z', source: 'guest', message: 'Hi', read: false }];
  env.ctx.MSG_connect('GOOD');
  const r = env.ctx.SpreadsheetApp.getActiveSpreadsheet().insertSheet('UI_Replies');
  r.appendRow(['Label', 'Text']); r.appendRow(['Late arrival', 'No problem, the night staff will welcome you.']); r.appendRow(['', 'no label']);
  const st = env.call({ action: 'msg_state', token: login(env, 'ayu') }).messages;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(st.replies)), [{ label: 'Late arrival', text: 'No problem, the night staff will welcome you.' }]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(st.threads[0].suggestions)), []);
});
