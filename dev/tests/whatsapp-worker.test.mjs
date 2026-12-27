// The WhatsApp robot (bridge/whatsapp-worker.js, owner 08/12): signature, code detection, answer text, full flow.
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import worker, { signatureOk, codeMessage, replyText } from '../../bridge/whatsapp-worker.js';

const sign = (secret, t, raw) => `t=${t},s=${crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
const inbound = text => ({ id: 'evt_1', type: 'whatsapp.inbound_message.received', apiVersion: 'v2',
  whatsappInboundMessage: { id: 'w1', from: '+33612345678', to: '+6281234567890', type: 'text', text: { body: text }, customerProfile: { name: 'Giulia' } } });

test('signature: right, wrong, old', async () => {
  const raw = '{"a":1}', t = Math.floor(Date.now() / 1000);
  assert.ok(await signatureOk(sign('sec', t, raw), raw, 'sec'));
  assert.ok(!(await signatureOk(sign('other', t, raw), raw, 'sec')));
  assert.ok(!(await signatureOk(sign('sec', t - 3600, raw), raw, 'sec')));
  assert.ok(!(await signatureOk('', raw, 'sec')));
});

test('only a text message with a check-in code is for the robot', () => {
  assert.deepStrictEqual(codeMessage(inbound('Hello The Rabbit Tree! Please connect my WhatsApp for my stay. Code: RT-Pmkx9ab12cd')),
    { code: 'RT-Pmkx9ab12cd', from: '+33612345678', to: '+6281234567890', profileName: 'Giulia' });
  assert.strictEqual(codeMessage(inbound('Hi, is the kitchen open?')), null);
  assert.strictEqual(codeMessage({ type: 'whatsapp.message.updated' }), null);
});

test('answer in the guest language, with the group link; unknown code; stay over', () => {
  assert.match(replyText({ found: true, guest: 'Giulia Varcasia', lang: 'fr', group: 'https://chat.whatsapp.com/x' }), /^Bonjour Giulia,.*chat\.whatsapp\.com\/x/s);
  assert.match(replyText({ found: true, guest: '', lang: 'xx', group: '' }), /^Hi, welcome/);
  assert.match(replyText({ found: false }), /couldn't find/);
  assert.strictEqual(replyText({ found: false, old: true }), '');
});

test('full flow: sheet asked with the secret, answer sent from the reception number', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    if (/script\.google/.test(url)) return new Response(JSON.stringify({ ok: true, found: true, already: false, guest: 'Giulia V', lang: 'en', group: 'https://chat.whatsapp.com/x' }));
    return new Response('{}', { status: 200 });
  };
  const env = { YCLOUD_API_KEY: 'k', YCLOUD_WEBHOOK_SECRET: 'whsec', GAS_URL: 'https://script.google.com/macros/s/X/exec', GAS_SECRET: 'gs' };
  const raw = JSON.stringify(inbound('Code: RT-Pabc12345'));
  const req = (h) => new Request('https://w.example/', { method: 'POST', body: raw, headers: h });
  assert.strictEqual((await worker.fetch(req({ 'YCloud-Signature': 't=1,s=' + '0'.repeat(64) }), env)).status, 401);
  assert.strictEqual(calls.length, 0);
  const r = await worker.fetch(req({ 'YCloud-Signature': sign('whsec', Math.floor(Date.now() / 1000), raw) }), env);
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(calls[0].body, { action: 'ci_wa_link', secret: 'gs', code: 'RT-Pabc12345', phone: '+33612345678', profileName: 'Giulia' });
  assert.strictEqual(calls[1].url, 'https://api.ycloud.com/v2/whatsapp/messages/sendDirectly');
  assert.strictEqual(calls[1].headers['X-API-Key'], 'k');
  assert.deepStrictEqual([calls[1].body.from, calls[1].body.to, calls[1].body.type], ['+6281234567890', '+33612345678', 'text']);
  assert.match(calls[1].body.text.body, /^Hi Giulia,.*chat\.whatsapp\.com\/x/s);
});

test('cleaning question (owner 10/12): a tap on Yes / No goes to the sheet, the guest is thanked in his language', async () => {
  const { cleanTap, cleanText } = await import('../../bridge/whatsapp-worker.js');
  const tapEvent = payload => ({ id: 'evt_2', type: 'whatsapp.inbound_message.received', apiVersion: 'v2',
    whatsappInboundMessage: { id: 'w2', from: '+33611111111', to: '+6288103709285', type: 'button', button: { payload, text: 'Oui, merci' }, context: { id: 'wamid.x' } } });
  assert.deepStrictEqual(cleanTap(tapEvent('HKC.31.2026-12-10.' + 'a'.repeat(24) + '.y')), { payload: 'HKC.31.2026-12-10.' + 'a'.repeat(24) + '.y', from: '+33611111111', to: '+6288103709285' });
  assert.strictEqual(cleanTap(tapEvent('other_button')), null);
  assert.strictEqual(cleanTap(inbound('Yes')), null, 'a typed "yes" is for the staff');
  assert.match(cleanText({ answer: 'yes', lang: 'fr' }), /^Merci !.*10 h.*clé/s);
  assert.match(cleanText({ answer: 'no', lang: 'xx' }), /won't come in/);
  assert.match(cleanText({ expired: true, answer: 'yes', lang: 'id' }), /hari lain/);
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    if (/script\.google/.test(url)) return new Response(JSON.stringify({ ok: true, answer: 'yes', lang: 'fr', first: 'Eva' }));
    return new Response('{}', { status: 200 });
  };
  const env = { YCLOUD_API_KEY: 'k', GAS_URL: 'https://script.google.com/macros/s/X/exec', GAS_SECRET: 'gs' };
  const raw = JSON.stringify(tapEvent('HKC.31.2026-12-10.' + 'a'.repeat(24) + '.y'));
  const res = await worker.fetch(new Request('https://w', { method: 'POST', body: raw }), env);
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual([calls[0].body.action, calls[0].body.secret, calls[0].body.payload.slice(0, 7)], ['hk_wa_answer', 'gs', 'HKC.31.']);
  assert.deepStrictEqual([calls[1].body.from, calls[1].body.to, calls[1].body.type], ['+6288103709285', '+33611111111', 'text']);
  assert.match(calls[1].body.text.body, /^Merci/);
});

test('room message (owner 19/12): an interactive button RBK.… is a room tap; anything else is not', async () => {
  const { roomTap } = await import('../../bridge/whatsapp-worker.js');
  const ev = (type, interactive) => ({ type: 'whatsapp.inbound_message.received', whatsappInboundMessage: { from: '+33611111111', to: '+6288103709285', type, interactive } });
  const id = 'RBK.102.tree.' + 'a'.repeat(16);
  assert.deepStrictEqual(roomTap(ev('interactive', { type: 'button_reply', button_reply: { id, title: 'Tree House bed' } })), { payload: id, from: '+33611111111', to: '+6288103709285' });
  assert.strictEqual(roomTap(ev('interactive', { type: 'button_reply', button_reply: { id: 'other' } })), null);
  assert.strictEqual(roomTap(ev('text', null)), null);
});

test('normal messages and answers from the phone go to the reception (owner 27/12); reactions and the robot\'s own events do not', async () => {
  const { deskMessage, messageText } = await import('../../bridge/whatsapp-worker.js');
  const inb = m => ({ type: 'whatsapp.inbound_message.received', whatsappInboundMessage: { id: 'w1', wamid: 'wamid.1', from: '+33611', to: '+62', sendTime: '2026-12-27T01:00:00.000Z', customerProfile: { name: 'Eva' }, ...m } });
  const echo = m => ({ type: 'whatsapp.smb.message.echoes', whatsappMessage: { id: 'e1', wamid: 'wamid.2', from: '+62', to: '+33611', sendTime: '2026-12-27T01:03:00.000Z', type: 'text', text: { body: 'Yes' }, ...m } });
  assert.deepStrictEqual(deskMessage(inb({ type: 'text', text: { body: 'Hello' } })), { kind: 'in', id: 'wamid.1', contact: '+33611', name: 'Eva', at: '2026-12-27T01:00:00.000Z', text: 'Hello' });
  assert.deepStrictEqual(deskMessage(echo({})), { kind: 'out', id: 'wamid.2', contact: '+33611', name: '', at: '2026-12-27T01:03:00.000Z', text: 'Yes' });
  assert.strictEqual(deskMessage(inb({ from: undefined, fromUserId: 'US.12345', type: 'text', text: { body: 'x' } })).contact, 'US.12345');
  assert.strictEqual(deskMessage(inb({ type: 'reaction', reaction: { emoji: '👍' } })), null);
  assert.strictEqual(messageText({ type: 'image', image: { caption: 'my bed' } }), '[Photo: see the reception phone] my bed');
  assert.strictEqual(messageText({ type: 'audio', audio: {} }), '[Voice message: see the reception phone]');
  assert.strictEqual(deskMessage({ type: 'whatsapp.message.updated', whatsappMessage: { id: 'y', type: 'text', status: 'delivered' } }), null);
  assert.strictEqual(deskMessage({ type: 'whatsapp.message.updated', whatsappMessage: { id: 'y', type: 'text', status: 'failed', errorMessage: 'no' } }).kind, 'failed');
  const calls = []; let ok = true;
  globalThis.fetch = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify(ok ? { ok: true, added: 1 } : { ok: false })); };
  const env = { GAS_URL: 'https://script.google.com/x', GAS_SECRET: 'gs' };
  const post = e => worker.fetch(new Request('https://w', { method: 'POST', body: JSON.stringify(e) }), env);
  assert.strictEqual((await post(inbound('Hi, is the kitchen open?'))).status, 200);
  assert.deepStrictEqual([calls.length, calls[0].body.action, calls[0].body.secret, calls[0].body.kind], [1, 'msg_wa_in', 'gs', 'in']);
  ok = false; assert.strictEqual((await post(echo({}))).status, 502, 'the sheet is down: YCloud tries again');
});
