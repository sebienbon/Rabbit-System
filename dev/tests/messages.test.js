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
  env.b24 = { messages: [], bookings: {}, calls: [], posts: [], postReply: null, templates: {}, propPosts: [], propReply: null };
  // A fake Claude (api.anthropic.com): env.ai.reply = the JSON drafts, or env.ai.status / env.ai.stop to fail
  env.ai = { calls: [], reply: { suggestions: [{ label: 'Late arrival OK', text: 'Hi Anna, no problem, we will wait for you!' }] }, status: 200, stop: 'end_turn' };
  env.ctx.MESSAGES._doc(() => 'Check-in is guaranteed from 2pm.');
  env.ctx.MESSAGES._fetch((url, opt) => {
    if (url.startsWith('https://api.anthropic.com/')) {
      env.ai.calls.push({ headers: opt.headers, body: JSON.parse(opt.payload) });
      const body = { stop_reason: env.ai.stop, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(typeof env.ai.reply === 'function' ? env.ai.reply(JSON.parse(opt.payload)) : env.ai.reply) }] };
      return { getResponseCode: () => env.ai.status, getContentText: () => JSON.stringify(env.ai.status === 200 ? body : { error: { type: 'authentication_error' } }) };
    }
    env.b24.calls.push(url);
    const u = new URL(url); let body;
    if (u.pathname.endsWith('/authentication/setup')) body = opt.headers.code === 'GOOD' ? { refreshToken: 'RT' } : { error: 'bad' };
    else if (u.pathname.endsWith('/authentication/token')) body = { token: 'AT', expiresIn: 86400 };
    else if (u.pathname.endsWith('/bookings/messages') && opt.method === 'POST') { const p = JSON.parse(opt.payload); env.b24.posts.push({ token: opt.headers.token, p }); body = env.b24.postReply || [{ success: true, new: { id: 900 + env.b24.posts.length } }]; }
    else if (u.pathname.endsWith('/bookings/messages')) body = { success: true, data: env.b24.messages, pages: { nextPageExists: false } };
    else if (u.pathname.endsWith('/properties') && opt.method === 'POST') { const p = JSON.parse(opt.payload); env.b24.propPosts.push(p); body = env.b24.propReply || [{ success: true }]; if (!env.b24.propReply) Object.assign(env.b24.templates, p[0].templates); }
    else if (u.pathname.endsWith('/properties')) body = { success: true, data: u.searchParams.get('id') === '160163' ? [{ id: 160163, templates: env.b24.templates }] : [] };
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

test('quick replies of the tab UI_Replies come with the messages; no AI key: no suggestion, no call', () => {
  const env = env0();
  env.b24.bookings['111'] = { id: 111, firstName: 'Anna', channel: 'airbnb' };
  env.b24.messages = [{ id: 1, bookingId: 111, time: '2026-12-10T10:00:00Z', source: 'guest', message: 'Hi', read: false }];
  env.ctx.MSG_connect('GOOD');
  const r = env.ctx.SpreadsheetApp.getActiveSpreadsheet().insertSheet('UI_Replies');
  r.appendRow(['Label', 'Text']); r.appendRow(['Late arrival', 'No problem, the night staff will welcome you.']); r.appendRow(['', 'no label']);
  const st = env.call({ action: 'msg_state', token: login(env, 'ayu') }).messages;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(st.replies)), [{ label: 'Late arrival', text: 'No problem, the night staff will welcome you.' }]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(st.threads[0].suggestions)), []);
  assert.strictEqual(env.ai.calls.length, 0);
});

// ---------- automatic suggestions (Claude Haiku 5.5, owner 11/12) ----------
function aiEnv() {
  const env = env0();
  env.props.AI_KEY = 'sk-test';
  env.b24.bookings['111'] = { id: 111, firstName: 'Anna', lastName: 'Berg', channel: 'booking', arrival: '2026-12-12', departure: '2026-12-14' };
  env.b24.messages = [{ id: 1, bookingId: 111, time: '2026-12-10T10:00:00Z', source: 'guest', message: 'Can we arrive at 23:00?', read: false }];
  return env;
}

test('AI: a new guest message gets drafts at the poll, built from the Doc, shown until someone answers', () => {
  const env = aiEnv();
  assert.match(env.ctx.MSG_connect('GOOD'), /AI: 1 conversation/);
  assert.strictEqual(env.ai.calls.length, 1);
  const c = env.ai.calls[0];
  assert.deepStrictEqual([c.headers['x-api-key'], c.headers['anthropic-version'], c.body.model], ['sk-test', '2026-10-21', 'claude-haiku-5-5']);
  assert.match(c.body.system, /Check-in is guaranteed from 2pm/);
  assert.match(c.body.messages[0].content, /GUEST .*Can we arrive at 23:00\?/);
  assert.match(c.body.messages[0].content, /first name: Anna\n/, 'first name only');
  assert.doesNotMatch(JSON.stringify(c.body), /Berg/, 'the last name is not sent');
  assert.strictEqual(c.body.temperature, undefined);
  const ayu = login(env, 'ayu');
  let t = env.call({ action: 'msg_state', token: ayu }).messages.threads[0];
  assert.deepStrictEqual(JSON.parse(JSON.stringify(t.suggestions)), [{ label: 'Late arrival OK', text: 'Hi Anna, no problem, we will wait for you!' }]);
  // asked once: the next polls do not ask again
  env.ctx.MSG_poll(); env.ctx.MSG_poll();
  assert.strictEqual(env.ai.calls.length, 1);
  // answered → the drafts disappear
  t = env.call({ action: 'msg_send', token: ayu, bookingId: '111', text: 'Yes, see you!' }).messages.threads[0];
  assert.deepStrictEqual(JSON.parse(JSON.stringify(t.suggestions)), []);
  // the guest writes again → new drafts for the new message
  env.b24.messages.push({ id: 5, bookingId: 111, time: '2026-12-10T12:30:00Z', source: 'guest', message: 'And towels?', read: false });
  env.ctx.MSG_poll();
  assert.strictEqual(env.ai.calls.length, 2);
  assert.match(env.ai.calls[1].body.messages[0].content, /HOSTEL .*Yes, see you![\s\S]*GUEST .*And towels\?/);
});

test('AI: drafts with a link, @ or * are dropped; max 2; a refusal gives no draft and is not asked again', () => {
  const env = aiEnv();
  env.ai.reply = { suggestions: [
    { label: 'Link', text: 'Book on therabbittree.com' }, { label: 'Mail', text: 'write to us @ the desk' },
    { label: 'Good', text: 'We wait for you!' }, { label: 'Extra', text: 'A third one' }] };
  env.ctx.MSG_connect('GOOD');
  let s = env.call({ action: 'msg_state', token: login(env, 'ayu') }).messages.threads[0].suggestions;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(s)).map(x => x.label), ['Good', 'Extra']);
  const env2 = aiEnv(); env2.ai.stop = 'refusal';
  env2.ctx.MSG_connect('GOOD'); env2.ctx.MSG_poll();
  assert.strictEqual(env2.ai.calls.length, 1);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env2.call({ action: 'msg_state', token: login(env2, 'ayu') }).messages.threads[0].suggestions)), []);
});

test('AI: a wrong key is tried again at the next poll; at most 60 calls a day; no Doc → no call', () => {
  const env = aiEnv(); env.ai.status = 401;
  assert.match(env.ctx.MSG_connect('GOOD'), /Claude answered 401/);
  env.ctx.MSG_poll();
  assert.strictEqual(env.ai.calls.length, 2, 'tried again');
  env.props.AI_USED = '60';
  assert.match(env.ctx.MSG_poll(), /daily limit/);
  assert.strictEqual(env.ai.calls.length, 2);
  const env2 = aiEnv();
  env2.ctx.MESSAGES._doc(() => { throw new Error('Authorization is required'); });
  assert.match(env2.ctx.MSG_connect('GOOD'), /cannot read the info document/);
  assert.strictEqual(env2.ai.calls.length, 0);
});

test('AI_test: says when the key is missing, otherwise shows the drafts', () => {
  const env = env0();
  assert.match(env.ctx.AI_test(), /No AI_KEY/);
  env.props.AI_KEY = 'sk-test';
  assert.match(env.ctx.AI_test(), /Info document read \(32 characters\)[\s\S]*\[Late arrival OK\]/);
});

test('cleanup: once a day, messages older than 90 days leave UI_Messages; recent ones stay', () => {
  const env = env0();
  env.b24.bookings['1'] = { id: 1, firstName: 'Old', channel: 'airbnb' };
  env.b24.bookings['2'] = { id: 2, firstName: 'New', channel: 'airbnb' };
  env.b24.messages = [{ id: 1, bookingId: 1, time: '2026-08-01T10:00:00Z', source: 'guest', message: 'old', read: true },
    { id: 2, bookingId: 2, time: '2026-12-09T10:00:00Z', source: 'guest', message: 'new', read: true },
    { id: 3, bookingId: 1, time: '2026-08-02T10:00:00Z', source: 'host', message: 'old answer', read: true }];
  assert.match(env.ctx.MSG_connect('GOOD'), /2 old message\(s\) deleted/);
  const sh = env.book['UI_Messages'];
  assert.deepStrictEqual(sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0])), ['2']);
  assert.strictEqual(sh.getRange(1, 15).getValue(), 'AI suggestions');
  // the same day: no second cleanup (Beds24 still gives them back within 7 days in real life; here they come back)
  env.ctx.MSG_poll();
  assert.strictEqual(sh.getLastRow(), 4);
});

// ---------- Boat price: "Data activities" -> Beds24 property template (12/12) ----------
function envPrice() {
  const env = env0();
  const da = env.book['Data activities'];
  da.appendRow(['Snorkeling Mask', 30000]);
  da.appendRow(['-Wijaya bali(no pick,mn boat)', '450,000Rp']);
  da.appendRow(['-Semaya Bali (no pick up)', '430,000Rp']);
  da.appendRow(['-Semaya Bali + Pick up', '530,000Rp']);
  env.ctx.MSG_connect('GOOD');
  return env;
}

test('price: test mode writes nothing; sync writes 430.000rp into template8; again = nothing to do', () => {
  const env = envPrice();
  assert.match(env.ctx.PRICE_test(), /Would write 430\.000rp .*\[PROPERTYTEMPLATE8\].*now: empty/);
  assert.strictEqual(env.b24.propPosts.length, 0);
  assert.match(env.ctx.PRICE_sync(), /430\.000rp written into \[PROPERTYTEMPLATE8\]/);
  assert.deepStrictEqual(env.b24.propPosts[0], [{ id: 160163, templates: { template8: '430.000rp' } }], 'only template8 is sent');
  assert.match(env.ctx.PRICE_sync(), /already in/);
  assert.strictEqual(env.b24.propPosts.length, 1);
});

test('price: a new price in the sheet replaces the one the script wrote', () => {
  const env = envPrice();
  env.ctx.PRICE_sync();
  env.book['Data activities'].getRange(4, 2).setValue(475000);
  assert.match(env.ctx.PRICE_sync(), /475\.000rp written .*was: 430\.000rp/);
});

test('price: never overwrites a template that holds something else', () => {
  const env = envPrice();
  env.b24.templates.template8 = 'Our wifi password is on the wall';
  assert.match(env.ctx.PRICE_sync(), /NOT CHANGED/);
  assert.strictEqual(env.b24.propPosts.length, 0);
  assert.strictEqual(env.b24.templates.template8, 'Our wifi password is on the wall');
});

test('price: missing row, empty price, bad slot, Beds24 refusal -> clear errors, nothing kept', () => {
  let env = envPrice();
  env.props.PRICE_ROW = 'Nope';
  assert.throws(() => env.ctx.PRICE_sync(), /No row "Nope"/);
  env = envPrice();
  env.book['Data activities'].getRange(4, 2).setValue('');
  assert.throws(() => env.ctx.PRICE_sync(), /No selling price/);
  env = envPrice();
  env.props.PRICE_TEMPLATE = 'template9';
  assert.throws(() => env.ctx.PRICE_sync(), /template1 \.\.\. template8/);
  env = envPrice();
  env.b24.propReply = [{ success: false, errors: [{ message: 'no scope' }] }];
  assert.throws(() => env.ctx.PRICE_sync(), /Beds24 refused.*no scope/);
  assert.strictEqual(env.props.PRICE_LAST, undefined);
});

test('price: the 5-minute poll does it once a day, only when PRICE_ON = yes', () => {
  const env = envPrice();
  env.ctx.MSG_poll();
  assert.strictEqual(env.b24.propPosts.length, 0, 'off by default');
  env.props.PRICE_ON = 'yes';
  assert.match(env.ctx.MSG_poll(), /430\.000rp written/);
  env.book['Data activities'].getRange(4, 2).setValue(475000);
  env.ctx.MSG_poll();
  assert.strictEqual(env.b24.propPosts.length, 1, 'once a day');
  env.ctx.MESSAGES._clock(() => new Date('2026-12-11T12:00:00Z'));
  assert.match(env.ctx.MSG_poll(), /475\.000rp written/);
});

test('AI: the room booked is given by name (Data activities S/U), "unknown" when not found', () => {
  let env = aiEnv();
  env.book['Data activities'].getRange(2, 19, 2, 3).setValues([['Tree House', 'Card', '460595'], ['Bola Bola', 'Wise', '460592']]);
  env.b24.bookings['111'].roomId = 460595;
  env.ctx.MSG_connect('GOOD');
  assert.match(env.ai.calls[0].body.messages[0].content, /\nRoom booked: Tree House \(Tree House: fan dorm, 5 single beds[^\n]*ladder staircase\. Less comfortable \(fan only\)[^\n]*\)\n/);
  assert.match(env.ai.calls[0].body.system, /give both cases/);
  env = aiEnv();
  env.b24.bookings['111'].roomId = 999;
  env.ctx.MSG_connect('GOOD');
  assert.match(env.ai.calls[0].body.messages[0].content, /\nRoom booked: unknown\n/);
});

test('AI_examples: one call per example, with its room; AI_test still works without arguments', () => {
  const env = aiEnv();
  env.book['Data activities'].getRange(2, 19, 2, 3).setValues([['Tree House', 'Card', '460595'], ['Bird Nest', 'Card', '460596']]);
  const out = env.ctx.AI_examples();
  assert.strictEqual(env.ai.calls.length, 6);
  assert.match(out, /=== GUEST \(Tree House\): Hi, do you provide towels\?\n\[Late arrival OK\]/);
  assert.match(env.ai.calls[1].body.messages[0].content, /Room booked: Tree House/);
  assert.match(env.ai.calls[2].body.messages[0].content, /Room booked: Bird Nest/);
  assert.match(env.ai.calls[4].body.messages[0].content, /nous arrivons vers minuit/);
  assert.match(env.ctx.AI_test(), /Info document read/);
});

// ---------- Emails of the hostel mailbox (owner 12/12) ----------
const mail = (id, over) => Object.assign({ id: id, thread: 'aa11bb22cc33', at: '2026-12-10T09:00:00Z', fromMe: false, name: 'Julia Paz',
  subject: 'Room for 2 nights?', text: 'Hello, do you have a room on 20 December?' }, over || {});
function mailEnv() {
  const env = env0();
  env.props.MAIL_SECRET = 'S3CRET-phrase';
  return env;
}
const sync = (env, over) => env.call(Object.assign({ action: 'msg_mail_sync', secret: 'S3CRET-phrase', mails: [], sent: [] }, over || {}));

test('email: a wrong secret is refused; no secret set → refused too', () => {
  const env = env0();
  assert.strictEqual(sync(env).error, 'forbidden');
  env.props.MAIL_SECRET = 'S3CRET-phrase';
  assert.strictEqual(sync(env, { secret: 'S3CRET-phrasX' }).error, 'forbidden');
  assert.strictEqual(sync(env).ok, true);
});

test('email from a guest: shown NEW with subject, sorted by Claude; not twice; drafts like the other channels', () => {
  const env = mailEnv();
  env.props.AI_KEY = 'k';
  const isGuestQ = b => 'guest' in b.output_config.format.schema.properties;
  env.ai.reply = b => isGuestQ(b) ? { guest: true } : { suggestions: [{ label: 'Room free', text: 'Hi Julia, yes we have a room!' }] };
  const r = sync(env, { mails: [mail('a1b2c3d4e5')] });
  assert.strictEqual(r.added, 1);
  assert.strictEqual(env.ai.calls.length, 3, 'is it a guest? which dates? then the drafts at once (owner 12/12)');
  assert.ok(isGuestQ(env.ai.calls[0].body)); assert.ok(!isGuestQ(env.ai.calls[2].body));
  assert.doesNotMatch(env.ai.calls[2].body.messages[0].content, /<availability>/, 'no clear dates: no availability');
  assert.match(env.ai.calls[0].body.messages[0].content, /Room for 2 nights/);
  assert.match(String(env.book['UI_Messages'].getRange(2, 15).getValue()), /Room free/, 'drafts written by the sync itself');
  sync(env, { mails: [mail('a1b2c3d4e5')] });
  assert.strictEqual(env.book['UI_Messages'].getLastRow(), 2, 'not twice');
  assert.strictEqual(env.ai.calls.length, 3, 'not asked again');
  const st = env.call({ action: 'msg_state', token: login(env, 'ayu') }).messages;
  assert.strictEqual(st.on, true); assert.strictEqual(st.mailOn, true); assert.ok(st.mailLastSync);
  const t = st.threads[0];
  assert.deepStrictEqual([t.bookingId, t.channel, t.guest, t.mail, t.isNew], ['maa11bb22cc33', 'email', 'Julia Paz', true, true]);
  assert.match(t.messages[0].text, /^Subject: Room for 2 nights\?\n\nHello/);
  assert.deepStrictEqual(t.suggestions.map(x => x.label), ['Room free']);
  // the 5-minute poll does not ask again (drafts already there)
  env.props.MSG_REFRESH = 'RT';
  env.ctx.MSG_poll();
  assert.strictEqual(env.ai.calls.length, 3);
});

test('email: no drafts asked when nothing new from a guest; a failing Claude does not stop the sync', () => {
  const env = mailEnv();
  env.props.AI_KEY = 'k';
  sync(env, { mails: [mail('c1c2c3c4c5', { fromMe: true, thread: '0123456789ab' })] });
  assert.strictEqual(env.ai.calls.length, 0);
  env.ai.status = 500;
  const r = sync(env, { mails: [mail('a1b2c3d4e5')] });
  assert.strictEqual(r.ok, true); assert.strictEqual(r.added, 1, 'kept even if Claude fails (in doubt: a guest)');
});

test('email asking for dates: the free rooms and our direct prices from Beds24 go to Claude; Booking.com: never', () => {
  const env = mailEnv();
  env.props.AI_KEY = 'k';
  const kind = b => Object.keys(b.output_config.format.schema.properties).join();
  env.ai.reply = b => kind(b) === 'guest' ? { guest: true }
    : kind(b) === 'asks,checkIn,checkOut,people' ? { asks: true, checkIn: '2026-12-11', checkOut: '2026-12-13', people: 2 }
    : { suggestions: [{ label: 'Beds free', text: 'Bonjour, oui nous avons de la place !' }] };
  const asked = [];
  env.ctx.MESSAGES._offer((first, last, people) => {
    asked.push([first, last, people]);
    return people === 1 ? { 460592: { avail: 3, price: 300000 }, 353328: { avail: 1, price: 280000 }, 353330: { avail: 1, price: 700000 } }
      : { 353330: { avail: 1, price: 800000 }, 460596: { avail: 0, price: 0 } };
  });
  sync(env, { mails: [mail('a1b2c3d4e5', { text: 'Bonjour, il y a des lits pour 2 demain soir, 2 nuits ?' })] });
  assert.deepStrictEqual(asked, [['2026-12-11', '2026-12-12', 1], ['2026-12-11', '2026-12-12', 2]], 'last night = the night before check-out');
  const datesQ = env.ai.calls[1].body, draftQ = env.ai.calls[2].body;
  assert.match(datesQ.system, /Today is 2026-12-10/);
  const u = draftQ.messages[0].content;
  assert.match(u, /<availability>[\s\S]*for 2 person\(s\), check-in 2026-12-11, check-out 2026-12-13 \(2 night\(s\)\)/);
  assert.match(u, /Room 460592 \(dorm\): 3 bed\(s\) free, 300000 IDR in total per bed \(150000 IDR per night\)/);
  assert.match(u, /Room 353328 \(dorm, female only\): full/, 'one bed left: not enough for 2');
  assert.match(u, /Room 353330 \(private room\): 1 room\(s\) free, 800000 IDR in total \(400000 IDR per night\)/, 'the price for 2 people');
  assert.match(u, /Room 460596 \(private room\): full/);
  assert.match(draftQ.system, /10 % lower than on the booking websites/);
  assert.match(String(env.book['UI_Messages'].getRange(2, 15).getValue()), /Beds free/);
  // Booking.com conversation: no dates question, no Beds24 availability
  const n = env.ai.calls.length;
  env.book['UI_Messages'].appendRow(['555', '777', '2026-12-10T11:00:00Z', 'guest', 'Can I stay 2 more nights?', false, 'Anna', 'booking', '460592', '', '', '', '', '', '', '']);
  env.ctx.MESSAGES.summary();
  env.props.MSG_REFRESH = 'RT';
  env.ctx.MSG_poll();
  assert.strictEqual(env.ai.calls.length, n + 1, 'only the drafts');
  assert.doesNotMatch(env.ai.calls[n].body.messages[0].content, /<availability>/);
  assert.match(env.ai.calls[n].body.system, /QR code in the room/);
  assert.strictEqual(asked.length, 2);
});

test('email asking for dates: Beds24 failing or dates in the past → no availability, drafts still written', () => {
  const env = mailEnv();
  env.props.AI_KEY = 'k';
  const kind = b => Object.keys(b.output_config.format.schema.properties).join();
  let dates = { asks: true, checkIn: '2026-12-01', checkOut: '2026-12-03', people: 1 };
  env.ai.reply = b => kind(b) === 'guest' ? { guest: true } : kind(b).startsWith('asks') ? dates : { suggestions: [{ label: 'We check', text: 'We will check!' }] };
  let calls = 0;
  env.ctx.MESSAGES._offer(() => { calls++; throw new Error('Beds24 down'); });
  sync(env, { mails: [mail('a1b2c3d4e5')] });
  assert.strictEqual(calls, 0, 'past dates: Beds24 not asked');
  assert.match(String(env.book['UI_Messages'].getRange(2, 15).getValue()), /We check/);
  dates = { asks: true, checkIn: '2026-12-20', checkOut: '2026-12-22', people: 1 };
  sync(env, { mails: [mail('a1b2c3d4e6', { thread: 'bb11bb22cc33' })] });
  assert.strictEqual(calls, 1);
  assert.doesNotMatch(env.ai.calls[env.ai.calls.length - 1].body.messages[0].content, /<availability>/);
  assert.match(String(env.book['UI_Messages'].getRange(3, 15).getValue()), /We check/);
});

test('monthly review: team answers of last month → mail to the owner; his reply by the hostel mailbox → UI_AIUpdates, read before the Doc', () => {
  const env = mailEnv();
  env.props.AI_KEY = 'k';
  const kind = b => Object.keys(b.output_config.format.schema.properties).join();
  sync(env);   // creates the tab
  const msgs = env.book['UI_Messages'];
  // November: a guest question, an answer typed at the desk, an AI draft sent unchanged, an automatic message
  msgs.appendRow(['1', '700', '2026-11-05T02:00:00Z', 'guest', 'Is there a dryer?', false, 'Anna', 'booking', '', '', '', '', '', '', '[{"label":"x","text":"Same text"}]', '']);
  msgs.appendRow(['2', '700', '2026-11-05T03:00:00Z', 'host', 'No dryer, but laundry is ready in 12 hours now.', true, 'Anna', 'booking', '', '', '', '', '', 'Ayu', '', '']);
  msgs.appendRow(['3', '701', '2026-11-06T02:00:00Z', 'guest', 'Towels?', false, 'Bob', 'booking', '', '', '', '', '', '', '[{"label":"x","text":"Same text"}]', '']);
  msgs.appendRow(['4', '701', '2026-11-06T03:00:00Z', 'host', 'Same text', true, 'Bob', 'booking', '', '', '', '', '', 'Ayu', '', '']);
  msgs.appendRow(['5', '702', '2026-11-07T03:00:00Z', 'host', 'Welcome to the Rabbit Tree!', true, 'Cy', 'booking', '', '', '', '', '', '', '', '']);
  msgs.appendRow(['6', '703', '2026-10-07T03:00:00Z', 'host', 'October answer', true, 'Di', 'booking', '', '', '', '', '', 'Ayu', '', '']);
  env.ai.reply = b => kind(b) === 'items' ? { items: [{ fact: 'Laundry is ready in about 12 hours.', docSays: 'Ready in about 24 hours.' }, { fact: 'Bikes have baskets.', docSays: '' }] }
    : kind(b) === 'updates' ? { updates: [{ n: 1, text: 'Laundry is ready in about 12 hours.' }, { n: 9, text: 'bad number' }] }
    : { suggestions: [{ label: 'Laundry', text: 'Ready in 12 hours.' }] };
  // not before 9am on the 1st, then once
  env.ctx.MESSAGES._clock(() => new Date('2026-12-01T00:30:00Z'));   // 8.30am hostel time
  env.props.MSG_REFRESH = 'RT';
  env.ctx.MSG_poll();
  assert.strictEqual(env.mails.length, 0);
  env.ctx.MESSAGES._clock(() => new Date('2026-12-01T02:00:00Z'));
  assert.match(env.ctx.MSG_poll(), /review: 2 item\(s\) mailed to the owner \(1 answer\(s\) read\)/);
  const q = env.ai.calls.filter(c => kind(c.body) === 'items')[0].body.messages[0].content;
  assert.match(q, /TEAM: No dryer, but laundry is ready in 12 hours now/);
  assert.doesNotMatch(q, /Same text|Welcome to|October answer/, 'AI draft sent as it was, automatic message, other month: left out');
  const m = env.mails[0];
  assert.deepStrictEqual([m.to, m.replyTo], ['sebien.legoff@gmail.com', 'therabbittreegilimeno@gmail.com']);
  assert.match(m.subject, /2026-11 \[RT-REVIEW [0-9a-f]{8}\]$/);
  assert.match(m.body, /1\. Laundry is ready in about 12 hours\.\n   \(Le Doc dit : Ready in about 24 hours\.\)/);
  env.ctx.MSG_poll();
  assert.strictEqual(env.mails.length, 1, 'once a month');
  const code = /RT-REVIEW (\w+)/.exec(m.subject)[1];
  // a stranger using the subject: ignored, not a guest mail either
  let r = sync(env, { mails: [mail('e1e2e3e4e5', { thread: 'cc00cc00cc00', email: 'x@evil.com', subject: 'Re: ' + m.subject, text: '1 oui' })] });
  assert.strictEqual(r.added, 0); assert.strictEqual(r.review, 'ignored');
  assert.strictEqual(env.book['UI_AIUpdates'], undefined);
  // the owner's reply
  r = sync(env, { mails: [mail('e1e2e3e4e6', { thread: 'cc00cc00cc01', email: 'sebien.legoff@gmail.com', name: 'Seb', subject: 'Re: ' + m.subject, text: '1 oui, 2 non' })] });
  assert.strictEqual(r.added, 0, 'not shown as a guest mail');
  assert.strictEqual(r.review, '1 update(s)');
  const a = env.ai.calls.filter(c => kind(c.body) === 'updates')[0].body.messages[0].content;
  assert.match(a, /1\. Laundry[\s\S]*2\. Bikes have baskets[\s\S]*<owner_reply>\n1 oui, 2 non/);
  const up = env.book['UI_AIUpdates'];
  assert.strictEqual(up.getLastRow(), 2);
  assert.deepStrictEqual(up.getRange(2, 2, 1, 3).getValues()[0], ['2026-11', 1, 'Laundry is ready in about 12 hours.']);
  assert.match(env.mails[1].subject, /1 ajout/);
  // answered once only
  sync(env, { mails: [mail('e1e2e3e4e7', { thread: 'cc00cc00cc01', email: 'sebien.legoff@gmail.com', subject: 'Re: ' + m.subject, text: '2 oui' })] });
  assert.strictEqual(up.getLastRow(), 2);
  // the drafts read the updates before the Doc
  msgs.appendRow(['9', '704', '2026-12-01T01:00:00Z', 'guest', 'When is my laundry ready?', false, 'Eve', 'booking', '', '', '', '', '', '', '', '']);
  env.ctx.MSG_poll();
  const d = env.ai.calls[env.ai.calls.length - 1].body.system;
  assert.match(d, /Updates validated by the owner[^\n]*\n- Laundry is ready in about 12 hours\.\n\nCheck-in is guaranteed from 2pm/);
});

test('Flying Boat is a dorm: priced by the bed for an email', () => {
  const env = mailEnv();
  env.props.AI_KEY = 'k';
  const kind = b => Object.keys(b.output_config.format.schema.properties).join();
  env.ai.reply = b => kind(b) === 'guest' ? { guest: true } : kind(b).startsWith('asks') ? { asks: true, checkIn: '2026-12-20', checkOut: '2026-12-22', people: 2 }
    : { suggestions: [{ label: 'x', text: 'y' }] };
  env.ctx.MESSAGES._offer((f, l, people) => people === 1 ? { 353329: { avail: 4, price: 210600 } } : {});
  sync(env, { mails: [mail('a1b2c3d4e5')] });
  assert.match(env.ai.calls[2].body.messages[0].content, /Room 353329 \(dorm\): 4 bed\(s\) free, 210600 IDR in total per bed/);
  assert.match(env.ai.calls[2].body.messages[0].content, /per night\)\n  About it: Flying Boat: bamboo boat-shaped room[^\n]*no window/, 'short room card next to the free room (owner 12/12)');
  assert.match(env.ai.calls[2].body.system, /greeting alone on the first line[\s\S]*one item per line[\s\S]*"The Rabbit Tree team" alone on the last line/, 'drafts laid out with line breaks (owner 12/12)');
});

test('email not from a guest (Claude says no): not kept; without AI key everything is kept', () => {
  const env = mailEnv();
  env.props.AI_KEY = 'k';
  env.ai.reply = { guest: false };
  const r = sync(env, { mails: [mail('a1b2c3d4e5', { name: 'Supplier', subject: 'Invoice' })] });
  assert.strictEqual(r.added, 0); assert.strictEqual(r.skipped, 1);
  delete env.props.AI_KEY;
  assert.strictEqual(sync(env, { mails: [mail('b1b2c3d4e5', { thread: 'ff00ff00ff00' })] }).added, 1);
});

test('email: our own mail outside a guest conversation is not kept; inside one it is shown as an answer', () => {
  const env = mailEnv();
  assert.strictEqual(sync(env, { mails: [mail('c1c2c3c4c5', { fromMe: true, thread: '0123456789ab' })] }).added, 0);
  sync(env, { mails: [mail('a1b2c3d4e5'), mail('a1b2c3d4e6', { fromMe: true, at: '2026-12-10T10:00:00Z', text: 'Yes we have!' })] });
  const t = env.call({ action: 'msg_state', token: login(env, 'ayu') }).messages.threads[0];
  assert.deepStrictEqual(t.messages.map(m => [m.from, m.by]), [['guest', ''], ['host', 'Gmail']]);
  assert.strictEqual(t.isNew, false, 'answered in Gmail');
});

test('email answer from the desk: waits in the outbox, the mailbox takes it, sends it, gives the Gmail id back', () => {
  const env = mailEnv();
  sync(env, { mails: [mail('a1b2c3d4e5')] });
  const ayu = login(env, 'ayu');
  let st = env.call({ action: 'msg_send', token: ayu, bookingId: 'maa11bb22cc33', text: 'Hi Julia, see therabbittree.page/rooms' }).messages;
  assert.strictEqual(env.b24.posts.length, 0, 'nothing to Beds24');
  let t = st.threads[0];
  assert.deepStrictEqual([t.isNew, t.messages[1].pending, t.messages[1].by], [false, true, 'Ayu']);
  const r = sync(env);
  assert.strictEqual(r.outbox.length, 1);
  assert.deepStrictEqual([r.outbox[0].thread, r.outbox[0].text], ['aa11bb22cc33', 'Hi Julia, see therabbittree.page/rooms']);
  // the mailbox sent it: next call gives the id; the same mail comes back from the Sent folder → not twice
  const r2 = sync(env, { sent: [{ out: r.outbox[0].out, id: 'd1d2d3d4d5' }], mails: [mail('d1d2d3d4d5', { fromMe: true, at: '2026-12-10T12:00:00Z', text: 'Hi Julia' })] });
  assert.strictEqual(r2.outbox.length, 0);
  assert.strictEqual(env.book['UI_Messages'].getLastRow(), 3);
  t = env.call({ action: 'msg_state', token: ayu }).messages.threads[0];
  assert.strictEqual(t.messages[1].pending, undefined);
  assert.strictEqual(t.messages[1].id, 'mail-d1d2d3d4d5');
});

test('email answer the mailbox could not send: shown NOT SENT, out of the outbox; bad ids refused', () => {
  const env = mailEnv();
  sync(env, { mails: [mail('a1b2c3d4e5')] });
  const ayu = login(env, 'ayu');
  env.call({ action: 'msg_send', token: ayu, bookingId: 'maa11bb22cc33', text: 'Hello' });
  const out = sync(env).outbox[0].out;
  assert.strictEqual(sync(env, { sent: [{ out, error: 'conversation not found' }] }).outbox.length, 0);
  const t = env.call({ action: 'msg_state', token: ayu }).messages.threads[0];
  assert.match(t.messages[1].by, /NOT SENT: conversation not found/);
  assert.strictEqual(sync(env, { mails: [mail('../x', {})] }).added, 0);
  assert.strictEqual(env.call({ action: 'msg_send', token: ayu, bookingId: 'mZZ', text: 'x' }).error, 'bad_request');
});

// ---------- Individuals only (owner 12/12) ----------
test('email sorting: Claude sees the sender address and is told agencies and companies are not guests', () => {
  const env = mailEnv();
  env.props.AI_KEY = 'k';
  env.ai.reply = { guest: false };
  const r = sync(env, { mails: [mail('a1b2c3d4e5', { name: 'Sunny Tours', email: 'Booking@SunnyTours.co.id', subject: 'Group of 12 in March' })] });
  assert.deepStrictEqual([r.added, r.skipped], [0, 1]);
  const ask = env.ai.calls[0].body;
  assert.match(ask.messages[0].content, /From: Sunny Tours <booking@sunnytours\.co\.id>/);
  assert.match(ask.system, /individual/); assert.match(ask.system, /travel agencies, tour operators/);
  // a broken address is not passed on
  sync(env, { mails: [mail('b1b2c3d4e5', { thread: 'ff00ff00ff00', email: 'x@y" onclick=1' })] });
  assert.match(env.ai.calls[1].body.messages[0].content, /From: Julia Paz\n/);
});

test('"Not a guest": the email conversation leaves the list, the next emails of that address are left out; undo = delete the row', () => {
  const env = mailEnv();
  env.props.AI_KEY = 'k';
  env.ai.reply = { guest: true };
  sync(env, { mails: [mail('a1b2c3d4e5', { name: 'Kadek Supplies', email: 'sales@kadek.example', subject: 'Price list' })] });
  const ayu = login(env, 'ayu');
  let st = env.call({ action: 'msg_state', token: ayu }).messages;
  assert.strictEqual(st.threads[0].email, 'sales@kadek.example');
  st = env.call({ action: 'msg_notguest', token: ayu, bookingId: 'maa11bb22cc33' }).messages;
  assert.strictEqual(st.threads.length, 0, 'hidden for everybody');
  const tab = env.book['UI_MailNotGuest'];
  assert.deepStrictEqual(tab.getRange(2, 2, 1, 3).getValues()[0], ['maa11bb22cc33', 'sales@kadek.example', 'Ayu']);
  const calls = env.ai.calls.length;
  // a later mail in the same conversation, and a new conversation from the same address: not kept, Claude not asked
  const r = sync(env, { mails: [mail('a1b2c3d4e6', { email: 'sales@kadek.example', at: '2026-12-10T10:00:00Z' }),
    mail('c1c2c3c4c5', { thread: '0123456789ab', email: 'SALES@kadek.example', at: '2026-12-10T11:00:00Z' })] });
  assert.strictEqual(r.added, 0); assert.strictEqual(env.ai.calls.length, calls);
  // another person still comes
  assert.strictEqual(sync(env, { mails: [mail('d1d2d3d4d5', { thread: 'abcdef012345', email: 'julia@gmail.com' })] }).added, 1);
  // a Booking.com conversation cannot be marked
  assert.strictEqual(env.call({ action: 'msg_notguest', token: ayu, bookingId: '111' }).error, 'bad_request');
  // undo: the owner deletes the row in the tab
  tab.deleteRow(2);
  st = env.call({ action: 'msg_state', token: ayu }).messages;
  assert.ok(st.threads.some(t => t.bookingId === 'maa11bb22cc33'), 'back in the list');
});

// ---------- WhatsApp of the reception (owner 27/12) ----------
function envWa() {
  const env = env0();
  Object.assign(env.props, { CI_WA_SECRET: 'gs', WA_YCLOUD_KEY: 'k', CI_WA_NUMBER: '+62 881-0370-92855', MSG_WA_LIVE: 'yes' });
  env.wa = { sent: [], status: 200, reply: { id: 'y1', wamid: 'wamid.OUT1', status: 'accepted' } };
  env.ctx.MESSAGES._fetch((url, opt) => {
    assert.strictEqual(url, 'https://api.ycloud.com/v2/whatsapp/messages/sendDirectly');
    env.wa.sent.push({ key: opt.headers['X-API-Key'], b: JSON.parse(opt.payload) });
    return { getResponseCode: () => env.wa.status, getContentText: () => JSON.stringify(env.wa.reply) };
  });
  env.in = o => env.call({ action: 'msg_wa_in', secret: 'gs', kind: 'in', id: 'wamid.A', contact: '+33612345678', name: 'Giulia', at: '2026-12-10T11:50:00Z', text: 'Is there a room tonight?', ...o });
  return env;
}
test('WhatsApp: off = nothing written, nothing shown; a wrong secret is refused', () => {
  const env = envWa(); delete env.props.MSG_WA_LIVE;
  assert.strictEqual(env.in().off, true);
  assert.strictEqual(env.in({ secret: 'no' }).error, 'forbidden');
  const st = env.call({ action: 'msg_state', token: login(env, 'ayu') }).messages;
  assert.deepStrictEqual([st.on, st.waOn, st.threads.length], [false, false, 0]);
});
test('WhatsApp: a message arrives once, waits, is answered from the desk with the name and the time', () => {
  const env = envWa(), ayu = login(env, 'ayu');
  assert.strictEqual(env.in().added, 1); assert.strictEqual(env.in().added, 0, 'YCloud sends it twice: written once');
  env.in({ id: 'wamid.B', at: '2026-12-10T11:55:00Z', text: '=HYPERLINK("x")' });
  let t = env.call({ action: 'msg_state', token: ayu }).messages.threads[0];
  assert.deepStrictEqual([t.bookingId, t.guest, t.channel, t.wa, t.phone, t.isNew, t.waiting], ['w33612345678', 'Giulia', 'whatsapp', true, '+33612345678', true, '2026-12-10T11:50:00.000Z']);
  assert.strictEqual(t.until, '2026-12-11T11:55:00.000Z');
  t = env.call({ action: 'msg_send', token: ayu, bookingId: 'w33612345678', text: 'Yes! See therabbittree.com *now*' }).messages.threads[0];
  assert.deepStrictEqual(env.wa.sent[0], { key: 'k', b: { from: '+62881037092855', type: 'text', text: { body: 'Yes! See therabbittree.com *now*', preview_url: true }, to: '+33612345678' } });
  assert.deepStrictEqual([t.waiting, t.isNew, t.messages[2].by, t.messages[2].at], ['', false, 'Ayu', '2026-12-10T12:00:00.000Z']);
  env.in({ kind: 'failed', id: 'wamid.OUT1', id2: 'y1', text: 'blocked' });
  assert.match(env.call({ action: 'msg_state', token: ayu }).messages.threads[0].messages[2].by, /^Ayu — NOT SENT: blocked$/);
});
test('WhatsApp: refused by WhatsApp, or more than 24 h = nothing written, answer on the phone', () => {
  const env = envWa(), ayu = login(env, 'ayu'); env.in();
  env.wa.status = 400; env.wa.reply = { error: { message: 'No funds' } };
  const send = () => env.call({ action: 'msg_send', token: ayu, bookingId: 'w33612345678', text: 'Hi' });
  assert.match(send().message, /No funds.*reception phone/);
  env.ctx.MESSAGES._clock(() => new Date('2026-12-11T11:50:00Z'));
  assert.strictEqual(send().error, 'too_late');
  assert.strictEqual(env.wa.sent.length, 1); assert.strictEqual(env.book['UI_Messages'].getLastRow(), 2);
});
test('WhatsApp: answered on the phone = shown without a name; a conversation the team starts is not brought', () => {
  const env = envWa(), ayu = login(env, 'ayu');
  assert.strictEqual(env.in({ kind: 'out', id: 'wamid.P0', contact: '+62811111111' }).added, 0);
  env.in(); env.in({ kind: 'out', id: 'wamid.P1', at: '2026-12-10T11:56:00Z', text: 'Yes we have' });
  const t = env.call({ action: 'msg_state', token: ayu }).messages.threads[0];
  assert.deepStrictEqual([t.waiting, t.isNew, t.messages[1].from, t.messages[1].by, t.messages[1].at], ['', false, 'host', 'Phone', '2026-12-10T11:56:00.000Z']);
});
test('WhatsApp: "no answer needed" keeps the name and the time; the next message waits again', () => {
  const env = envWa(), ayu = login(env, 'ayu'); env.in();
  let t = env.call({ action: 'msg_noanswer', token: ayu, bookingId: 'w33612345678' }).messages.threads[0];
  assert.deepStrictEqual([t.waiting, t.noAnswer, t.isNew], ['', { at: '2026-12-10T12:00:00.000Z', by: 'Ayu' }, false]);
  env.in({ id: 'wamid.C', at: '2026-12-10T12:05:00Z', text: 'One more thing' });
  t = env.call({ action: 'msg_state', token: ayu }).messages.threads[0];
  assert.strictEqual(t.waiting, '2026-12-10T12:05:00.000Z');
});
test('WhatsApp: hidden number = answered by the user id; "not a guest" stops the conversation; checked-in guest = name and dates', () => {
  const env = envWa(), ayu = login(env, 'ayu');
  env.in({ contact: 'US.1349120865530274' });
  env.call({ action: 'msg_send', token: ayu, bookingId: 'wuUS1349120865530274', text: 'Hi' });
  assert.strictEqual(env.wa.sent[0].b.recipient, 'US.1349120865530274'); assert.ok(!('to' in env.wa.sent[0].b));
  assert.strictEqual(env.call({ action: 'msg_notguest', token: ayu, bookingId: 'wuUS1349120865530274' }).messages.threads.length, 0);
  assert.strictEqual(env.in({ id: 'wamid.Z', contact: 'US.1349120865530274' }).notGuest, true);
  env.ctx.CI_setup();
  const row = new Array(20).fill(''); row[4] = 'Giulia Varcasia'; row[6] = '2026-12-09'; row[7] = '2099-01-01'; row[12] = 'checked in'; row[17] = '+33612345678';
  env.book['CI_Guests'].appendRow(row);
  const got = env.in({ id: 'wamid.D' }); assert.strictEqual(got.added, 1, JSON.stringify(got));
  const t = env.call({ action: 'msg_state', token: ayu }).messages.threads[0];
  assert.deepStrictEqual([t.guest, t.arrival, t.departure], ['Giulia Varcasia', '2026-12-09', '2099-01-01']);
});

test('"Send to Manager": given with its origin, the wait stops with the name; the answer from Telegram goes to the guest', () => {
  const env = envWa(), ayu = login(env, 'ayu'), given = []; env.in();
  let answer = { code: 200, body: { ok: true } };
  env.ctx.MESSAGES._hook(x => { given.push(x); return answer; });
  const give = () => env.call({ action: 'msg_manager', token: ayu, bookingId: 'w33612345678' });
  answer = { code: 200, body: { ok: false, error: 'nobody' } };
  assert.match(give().message, /No manager is linked/);
  assert.ok(env.call({ action: 'msg_state', token: ayu }).messages.threads[0].waiting, 'not given: still to answer');
  answer = { code: 200, body: { ok: true } };
  let t = give().messages.threads[0];
  assert.deepStrictEqual([given[1].thread, given[1].channel, given[1].guest, given[1].by, given[1].messages[0].text, given[1].until], ['w33612345678', 'whatsapp', 'Giulia', 'Ayu', 'Is there a room tonight?', '2026-12-11T11:50:00.000Z']);
  assert.deepStrictEqual([t.waiting, t.manager], ['', { at: '2026-12-10T12:00:00.000Z', by: 'Ayu' }]);
  give(); assert.strictEqual(given.length, 2, 'tapped twice: given once');
  env.props.HK_FEED_KEY = 'feed';
  const reply = o => env.call({ action: 'msg_manager_reply', key: 'feed', bookingId: 'w33612345678', text: 'Yes, come!', name: 'Seb', ...o });
  assert.strictEqual(reply({ key: 'no' }).error, 'forbidden'); assert.strictEqual(env.wa.sent.length, 0);
  assert.strictEqual(reply().sent, true); assert.ok(!('messages' in reply({ text: 'And bring a towel' })), 'the other conversations are not given back');
  assert.strictEqual(env.wa.sent[0].b.text.body, 'Yes, come!');
  t = env.call({ action: 'msg_state', token: ayu }).messages.threads[0];
  assert.deepStrictEqual([t.manager, t.messages[1].by], [null, 'Seb (Telegram)']);
});

test('"Not appropriate" (owner 30/12): the owner or a manager only, with a reason; the person is told once; taken back; never shown to the staff', () => {
  const env = envWa(), ayu = login(env, 'ayu'), told = []; env.in();
  env.book['UI_Users'].appendRow(['wulan', 'Wulan', 'manager', 'wulan@x', 'pw', '', '', '']);
  const mgr = login(env, 'wulan');
  let answer = { code: 200, body: { ok: true, told: true } };
  env.ctx.MESSAGES._flagHook(x => { told.push(x); return answer; });
  const book = 'w33612345678';
  env.call({ action: 'msg_send', token: ayu, bookingId: book, text: 'Read the website' });
  const msgs = token => env.call({ action: 'msg_state', token }).messages.threads[0].messages;
  const mine = msgs(mgr).find(m => m.from !== 'guest');
  assert.deepStrictEqual(msgs(mgr).map(m => !!m.canFlag), [false, true], 'the answers of the desk only');
  assert.ok(msgs(ayu).every(m => !m.canFlag && !m.bad), 'nothing for the staff');
  const flag = (token, o) => env.call({ action: 'msg_bad', token, bookingId: book, id: mine.id, why: 'Rude: explain it kindly', ...o });
  assert.strictEqual(flag(ayu).error, 'forbidden');
  assert.match(flag(mgr, { why: ' ' }).message, /Write why/);
  assert.match(flag(mgr, { id: msgs(mgr)[0].id }).message, /cannot be marked/, 'not the words of the guest');
  assert.strictEqual(told.length, 0);
  let r = flag(mgr);
  assert.strictEqual(r.told, true);
  assert.deepStrictEqual([r.messages.threads[0].messages[1].bad.by, r.messages.threads[0].messages[1].bad.why], ['Wulan', 'Rude: explain it kindly']);
  assert.deepStrictEqual([told[0].user, told[0].name, told[0].text, told[0].by, told[0].day, told[0].undo], ['ayu', 'Ayu', 'Read the website', 'Wulan', '2026-12-10', false]);
  flag(mgr); assert.strictEqual(told.length, 1, 'tapped twice: told once');
  assert.ok(msgs(ayu).every(m => !m.bad), 'the mark is not on the shared computer of the staff');
  assert.ok(env.call({ action: 'pull', token: ayu }).messages.threads[0].messages.every(m => !m.bad && !m.canFlag));
  answer = null;
  r = flag(mgr, { undo: true, why: '' });
  assert.deepStrictEqual([r.told, r.messages.threads[0].messages[1].bad, told[1].undo], [false, undefined, true], 'taken back even when the Staff App does not answer');
  // the manager's own words from Telegram are not marked
  env.props.HK_FEED_KEY = 'feed';
  env.call({ action: 'msg_manager_reply', key: 'feed', bookingId: book, text: 'Yes, come!', name: 'Seb' });
  assert.strictEqual(msgs(mgr).filter(m => m.canFlag).length, 1);
});
