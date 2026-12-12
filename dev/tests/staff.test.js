// Staff phones (owner 12/12, 32.Checkin.gs): a staff member's phone checked in at the desk with a short form,
// one bill per person, "Change phone" (the old one stops at once), Stop, and the limit at the bar with a code.
const test = require('node:test');
const assert = require('node:assert');
const { makeEnv } = require('./gas-shim');

function env0() {
  const env = makeEnv({ sheets: {
    'Entries': [['Date']], 'Entries Manual': [['Date']],
    'New guest': [['', '', '', '', '', 'Bob Sample']],
  } });
  env.ctx.UI_setup();
  const users = env.book['UI_Users'];
  users.appendRow(['ayu', 'Ayu', 'staff', 'r1@x', 'pw', '', '', '']);
  users.appendRow(['putu', 'Putu', 'gear', 'g@x', 'pw', '', '', '']);
  users.appendRow(['bar-pos', 'Bar POS', 'manager', 'pos@x', 'pw', '', '', '']);
  env.ctx.CI_setup();
  return env;
}
const login = (env, u) => env.call({ action: 'login', username: u, password: 'pw', deviceId: 'dev-' + u }).token;
const key = c => c.repeat(64);
const JPEG = 'data:image/jpeg;base64,' + Buffer.from('fake ktp').toString('base64');
const rows = env => env.book['CI_Guests'].data.slice(1).filter(r => r[16]);

/** Opens a staff check-in for `name`, a phone joins, the desk validates. */
function checkStaffIn(env, token, name, k, extra = {}) {
  const o = env.call({ action: 'ci_open', token, name, kind: 'staff' });
  assert.ok(o.ok, JSON.stringify(o));
  const sid = o.session.sid;
  const h = env.call({ action: 'ci_hello', key: k });
  assert.strictEqual(h.mode, 'session');
  if (extra.set) env.call({ action: 'ci_set', key: k, sid, ...extra.set });
  const v = env.call({ action: 'ci_validate', token, sid });
  assert.ok(v.ok, JSON.stringify(v));
  return { sid, hello: h, validated: v };
}

test('staff check-in: short form, the name is fixed by the desk, no ID card needed, own bill, no departure', () => {
  const env = env0();
  const ayu = login(env, 'ayu');
  const o = env.call({ action: 'ci_open', token: ayu, name: 'Putu', kind: 'staff' });
  assert.deepStrictEqual([o.session.kind, o.session.room, o.session.departure, o.session.guests], ['staff', 'Staff', '', 1]);
  assert.ok(/^S/.test(o.session.bookId), 'never an H id: staff are not in the In / Out lists');
  const sid = o.session.sid;
  let h = env.call({ action: 'ci_hello', key: key('a') });
  assert.deepStrictEqual([h.mode, h.me.name, h.me.status], ['session', 'Putu', 'ready'], 'ready at once: only the name is needed');
  // the phone cannot change the name of the bill
  h = env.call({ action: 'ci_set', key: key('a'), sid, who: 'other', name: 'Somebody Else', whatsapp: '0812 3456 7890' });
  assert.deepStrictEqual([h.me.name, h.me.status, h.me.whatsapp], ['Putu', 'ready', '6281234567890']);
  assert.strictEqual(env.call({ action: 'ci_edit', token: ayu, sid, pid: h.me.pid, name: 'Other' }).error, 'bad_payload');
  // a second phone does not join a staff check-in
  assert.strictEqual(env.call({ action: 'ci_hello', key: key('b') }).mode, 'removed');
  const v = env.call({ action: 'ci_validate', token: ayu, sid });
  assert.deepStrictEqual([v.checkedIn, v.staff, v.replaced], [['Putu'], true, 0]);
  const r = rows(env)[0];
  assert.deepStrictEqual([r[12], r[18], r[7], r[11]], ['checked in', 'Staff', '', '']);
  // own bill: the name is in the guest list
  assert.ok(env.book['New guest'].data.some(x => x[5] === 'Putu'));
  // the phone is known, with no end date; the menu pass says it is staff
  const w = env.call({ action: 'ci_whoami', key: key('a') });
  assert.deepStrictEqual([w.guest, w.staff, w.departure], ['Putu', true, '']);
  const pass = env.call({ action: 'ci_menu_pass', key: key('a'), table: 'Bar' });
  const pos = login(env, 'bar-pos');
  const mv = env.call({ action: 'ci_menu_verify', token: pos, pass: pass.pass });
  assert.deepStrictEqual([mv.guest, mv.staff], ['Putu', true]);
  // no stay to extend, and not in the volunteers' list
  assert.strictEqual(env.ctx.CHECKIN.house(new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)).length, 0);
  assert.throws(() => env.ctx.CHECKIN.stayOf(key('a')));
});

test('a guest menu pass is not staff', () => {
  const env = env0();
  const ayu = login(env, 'ayu');
  const sid = env.call({ action: 'ci_open', token: ayu, name: 'Vera Guest', kind: 'volunteer', until: new Date(Date.now() + 5 * 86400000 + 8 * 3600000).toISOString().slice(0, 10) }).session.sid;
  env.call({ action: 'ci_hello', key: key('c') });
  env.call({ action: 'ci_set', key: key('c'), sid, passport: 'AB123' });
  // a guest still needs the passport photo
  assert.strictEqual(env.call({ action: 'ci_validate', token: ayu, sid }).error, 'nothing_ready');
  env.call({ action: 'ci_photo', key: key('c'), sid, data: JPEG });
  assert.ok(env.call({ action: 'ci_validate', token: ayu, sid }).ok);
  assert.strictEqual(env.call({ action: 'ci_whoami', key: key('c') }).staff, false);
});

test('change phone: the old phone stops at once, the ID card and WhatsApp move to the new one, the bill name stays', () => {
  const env = env0();
  const ayu = login(env, 'ayu');
  const first = env.call({ action: 'ci_open', token: ayu, name: 'Putu', kind: 'staff' }).session.sid;
  env.call({ action: 'ci_hello', key: key('a') });
  env.call({ action: 'ci_set', key: key('a'), sid: first, passport: '5201 0123 4567 0001', whatsapp: '+62 812 0000 1111' }); // a KTP number
  const ph = env.call({ action: 'ci_photo', key: key('a'), sid: first, data: JPEG });
  env.call({ action: 'ci_validate', token: ayu, sid: first });
  assert.strictEqual(ph.me.passport, '5201012345670001');
  // the phone breaks: a new staff check-in for the same person
  const { validated } = checkStaffIn(env, ayu, 'Putu', key('b'));
  assert.strictEqual(validated.replaced, 1);
  assert.strictEqual(env.call({ action: 'ci_whoami', key: key('a') }).error, 'unknown_device');
  assert.strictEqual(env.call({ action: 'ci_menu_pass', key: key('a'), table: 'Bar' }).error, 'unknown_device');
  assert.strictEqual(env.call({ action: 'ci_whoami', key: key('b') }).guest, 'Putu');
  const all = rows(env);
  const old = all.find(r => r[12] === 'replaced'), now = all.find(r => r[12] === 'checked in');
  assert.deepStrictEqual([old[8], old[9], old[10], old[17]], ['', '', '', '']);
  assert.deepStrictEqual([now[9], now[10] === ph.me.photo, now[17]], ['5201012345670001', true, '+6281200001111']);
  assert.ok(!env.drive.files[ph.me.photo].trashed, 'the ID photo is kept with the new phone');
  // one name in the guest list, one bill
  assert.strictEqual(env.book['New guest'].data.filter(x => x[5] === 'Putu').length, 1);
  const list = env.call({ action: 'ci_staff_list', token: ayu });
  assert.deepStrictEqual(list.phones.map(p => [p.name, p.idCard, p.whatsapp]), [['Putu', true, true]]);
});

test('stop a staff phone: it cannot order, the ID card is deleted 60 days later', () => {
  const env = env0();
  const ayu = login(env, 'ayu');
  checkStaffIn(env, ayu, 'Ayu', key('a'));
  assert.strictEqual(env.call({ action: 'ci_staff_stop', token: ayu, name: 'Nobody' }).error, 'not_found');
  const r = env.call({ action: 'ci_staff_stop', token: ayu, name: 'ayu' });
  assert.strictEqual(r.phones.length, 0);
  assert.strictEqual(env.call({ action: 'ci_whoami', key: key('a') }).error, 'unknown_device');
  const row = rows(env)[0];
  assert.strictEqual(row[12], 'stopped');
  assert.ok(row[11] instanceof Date, 'photo deletion date set');
});

test('a new staff name that is a guest\'s is refused (the phone would order on the guest\'s bill)', () => {
  const env = env0();
  const ayu = login(env, 'ayu');
  env.book['New guest'].appendRow(['', '', 'Bob Sample', '', '', 'Bob Sample']);
  assert.strictEqual(env.call({ action: 'ci_open', token: ayu, name: 'bob  sample', kind: 'staff' }).error, 'name_taken');
  assert.ok(env.call({ action: 'ci_open', token: ayu, name: 'Bob Sample staff', kind: 'staff' }).ok);
  // a name of the staff list is fine even if it is in the guest list too (it is their bill already)
  checkStaffIn(env, ayu, 'Putu', key('a'));
  assert.ok(env.call({ action: 'ci_open', token: ayu, name: 'Putu', kind: 'staff', replace: true }).ok);
});

test('the gear account cannot check a staff phone in; the list of names comes from Data activities K and UI_Users', () => {
  const env = env0();
  const gear = login(env, 'putu');
  assert.strictEqual(env.call({ action: 'ci_open', token: gear, name: 'Putu', kind: 'staff' }).error, 'forbidden');
  const ayu = login(env, 'ayu');
  const names = env.call({ action: 'ci_staff_list', token: ayu }).names;
  assert.ok(names.includes('Ayu') && names.includes('Putu'));
  assert.ok(!names.includes('Bar POS'), 'the POS account is not a person');
});

test('limit: base 200 000, the code goes to the owner by e-mail only, +100 000 for the month, tries limited', () => {
  const env = env0();
  const ayu = login(env, 'ayu');
  checkStaffIn(env, ayu, 'Putu', key('a'));
  // 150 000 unpaid on Putu's bill in Entries (2 lines) + a paid one + another person's
  const E = env.book['Entries'];
  const line = (guest, total, pay) => { const r = new Array(20).fill(''); r[6] = total; r[7] = total; r[12] = guest; r[13] = pay; r[14] = String(Date.now()) + Math.floor(Math.random() * 1e4); E.appendRow(r); };
  line('Putu', 100000, 'Unpaid'); line('Putu', 50000, 'Unpaid'); line('Putu', 70000, 'Cash'); line('Bob Sample', 30000, 'Unpaid');
  let list = env.call({ action: 'ci_staff_list', token: ayu });
  assert.deepStrictEqual([list.base, list.step, list.phones[0].cap, list.phones[0].unpaid], [200000, 100000, 200000, 150000]);
  const pos = login(env, 'bar-pos');
  let cap = env.call({ action: 'ci_staff_cap', token: pos, name: 'Putu' });
  assert.deepStrictEqual([cap.staff, cap.cap, cap.unpaid, cap.dev.length], [true, 200000, 150000, 1]);
  assert.strictEqual(env.call({ action: 'ci_staff_cap', token: ayu, name: 'Putu' }).error, 'forbidden', 'only the POS account');
  // ask a code: by e-mail to the owner, never in the answer
  const P = env.ctx.PropertiesService.getScriptProperties();
  P.setProperty('ST_OWNER_WA', '620000000000'); P.setProperty('WA_YCLOUD_KEY', 'test'); P.setProperty('CI_WA_NUMBER', '62111');
  const before = env.mails.length;
  const ask = env.call({ action: 'ci_staff_code_ask', token: ayu, name: 'Putu' });
  assert.ok(ask.ok, JSON.stringify(ask));
  assert.ok(ask.sent.includes('e-mail'));
  const mail = env.mails[before];
  const code = /Code: (\d{6})/.exec(mail.body)[1];
  assert.ok(!JSON.stringify(ask).includes(code), 'the code is not shown at the desk');
  assert.ok(env.fetches.some(f => /ycloud/.test(f.url) && String(f.opt.payload).includes('in your e-mail')), 'WhatsApp tells the owner to look');
  // no WhatsApp has the code (it would show on the reception's phone)
  assert.ok(!env.fetches.some(f => String(f.opt && f.opt.payload).includes(code)));
  // wrong code, then the right one
  assert.strictEqual(env.call({ action: 'ci_staff_code', token: ayu, name: 'Putu', code: '000000' === code ? '111111' : '000000' }).error, 'bad_code');
  const ok = env.call({ action: 'ci_staff_code', token: ayu, name: 'Putu', code });
  assert.deepStrictEqual([ok.ok, ok.cap], [true, 300000]);
  assert.strictEqual(env.call({ action: 'ci_staff_code', token: ayu, name: 'Putu', code }).error, 'no_code', 'a code works once');
  assert.strictEqual(env.call({ action: 'ci_staff_cap', token: pos, name: 'Putu' }).cap, 300000);
  // too many wrong tries: the code is gone
  env.call({ action: 'ci_staff_code_ask', token: ayu, name: 'Putu' });
  const code2 = /Code: (\d{6})/.exec(env.mails[env.mails.length - 1].body)[1];
  const wrong = code2 === '999999' ? '888888' : '999999';
  for (let i = 0; i < 4; i++) assert.strictEqual(env.call({ action: 'ci_staff_code', token: ayu, name: 'Putu', code: wrong }).error, 'bad_code');
  assert.strictEqual(env.call({ action: 'ci_staff_code', token: ayu, name: 'Putu', code: wrong }).error, 'bad_code');
  assert.strictEqual(env.call({ action: 'ci_staff_code', token: ayu, name: 'Putu', code: code2 }).error, 'no_code');
  // a person without a staff phone gets no code
  assert.strictEqual(env.call({ action: 'ci_staff_code_ask', token: ayu, name: 'Bob Sample' }).error, 'not_found');
});

test('the bar POS gets the staff phones and limits with the guest names; Guest bills puts them in Staff', () => {
  const env = env0();
  const ayu = login(env, 'ayu');
  checkStaffIn(env, ayu, 'Putu', key('a'));
  const pos = login(env, 'bar-pos');
  const g = env.call({ action: 'pos_guests', token: pos });
  assert.ok(g.guests.includes('Putu'));
  assert.strictEqual(g.staffPhones.people.Putu.cap, 200000);
  assert.strictEqual(g.staffPhones.people.Putu.unpaid, 0);
  assert.strictEqual(g.staffPhones.people.Putu.dev[0].length, 16);
  if (g.stays) assert.ok(g.stays.staff.includes('Putu')); // (no Beds24 in the test sheet: stays may be missing)
  // the device prefix the pass carries is the one the POS gets
  const pass = env.call({ action: 'ci_menu_pass', key: key('a'), table: 'Bar' });
  const mv = env.call({ action: 'ci_menu_verify', token: pos, pass: pass.pass });
  assert.strictEqual(mv.device, g.staffPhones.people.Putu.dev[0]);
});
