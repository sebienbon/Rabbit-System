/**
 * Rabbit Tree — WhatsApp robot (owner 08/12/2026), a Cloudflare Worker.
 *
 * The guest's check-in page has "Connect on WhatsApp": one tap sends the reception's WhatsApp a ready message with
 * "Code: RT-<person id>". The reception's number is on YCloud in coexistence (the phone keeps working), and YCloud's
 * webhook brings every incoming message here. When a message holds a check-in code, this robot:
 *   1. asks the reception sheet (Apps Script, action ci_wa_link) to write the sender's number on that guest;
 *   2. answers the guest on WhatsApp with a welcome and the hostel's group link.
 * Cleaning of a stay (owner 10/12): every morning the reception script sends the question by the API (a template with
 * two buttons). When the guest taps Yes / No, this robot passes the button's payload to the script (action
 * hk_wa_answer, same GAS_SECRET), which writes the answer for the housekeeping, and thanks the guest.
 * Room message (owner 19/12): ~20 min after the check-in the script sends a message about the guest's room with buttons
 * (ids "RBK.…"); a tap goes to the script (action rb_wa_answer), which writes it for the desk and gives the thanks to send.
 * Every other message (owner 27/12) goes to the script (action msg_wa_in), which shows it in the reception's messages; an
 * answer written on the reception phone goes there too, so the conversation is complete. Until the script property
 * MSG_WA_LIVE = yes the script writes nothing. Nothing is answered by this robot. YCloud's webhook must send the events
 * whatsapp.inbound_message.received, whatsapp.smb.message.echoes (answers from the phone) and whatsapp.message.updated.
 *
 * Settings of the Worker (Cloudflare › the Worker › Settings › Variables and secrets), never in this file:
 *   YCLOUD_API_KEY         secret  YCloud › Developers › API Keys
 *   YCLOUD_WEBHOOK_SECRET  secret  YCloud › Developers › Webhooks › the endpoint's signing secret (optional but advised)
 *   GAS_URL                text    the reception web app address (…/exec)
 *   GAS_SECRET             secret  same value as the script property CI_WA_SECRET of the reception script
 * The group link and the reception number are script properties of the reception script (CI_WA_GROUP, CI_WA_NUMBER).
 */
const CODE = /RT-(P[a-z0-9]{6,20})/i;

const REPLY = {
  en: (n, g) => `Hi${n ? ' ' + n : ''}, welcome to The Rabbit Tree! 🐰 Your WhatsApp is now linked to your check-in.` + (g ? `\n\nJoin our guests' group for events, Family Dinner and boat trips: ${g}` : ''),
  id: (n, g) => `Halo${n ? ' ' + n : ''}, selamat datang di The Rabbit Tree! 🐰 WhatsApp Anda sudah terhubung dengan check-in Anda.` + (g ? `\n\nGabung grup tamu kami untuk acara, Family Dinner dan trip perahu: ${g}` : ''),
  fr: (n, g) => `Bonjour${n ? ' ' + n : ''}, bienvenue au Rabbit Tree ! 🐰 Votre WhatsApp est maintenant relié à votre check-in.` + (g ? `\n\nRejoignez le groupe des voyageurs pour les événements, le Family Dinner et les sorties en bateau : ${g}` : ''),
  es: (n, g) => `¡Hola${n ? ' ' + n : ''}, bienvenido a The Rabbit Tree! 🐰 Tu WhatsApp ya está vinculado a tu check-in.` + (g ? `\n\nÚnete al grupo de huéspedes para eventos, Family Dinner y salidas en barco: ${g}` : ''),
  zh: (n, g) => `你好${n ? ' ' + n : ''}，欢迎来到 The Rabbit Tree！🐰 您的 WhatsApp 已与入住信息关联。` + (g ? `\n\n欢迎加入住客群，获取活动、Family Dinner 和乘船信息：${g}` : ''),
};
// Thanks after a tap on the cleaning question (answer: yes | no; expired: a button of another day).
const CLEAN = {
  en: { yes: 'Thank you! 🐰 We will clean your room today from 10:00. If you have a room key, please leave it at the reception.', no: "Thank you! 🐰 We won't come in today. Have a lovely day!", expired: 'Thank you! This question was for another day: please tell the reception. 🐰' },
  id: { yes: 'Terima kasih! 🐰 Kami akan membersihkan kamar Anda hari ini mulai pukul 10:00. Jika Anda membawa kunci kamar, mohon titipkan di resepsionis.', no: 'Terima kasih! 🐰 Kami tidak akan masuk hari ini. Selamat menikmati hari Anda!', expired: 'Terima kasih! Pertanyaan ini untuk hari lain: silakan beri tahu resepsionis. 🐰' },
  fr: { yes: 'Merci ! 🐰 Nous ferons le ménage de votre chambre aujourd’hui à partir de 10 h. Si vous avez une clé de chambre, merci de la laisser à la réception.', no: 'Merci ! 🐰 Nous n’entrerons pas aujourd’hui. Belle journée !', expired: 'Merci ! Cette question était pour un autre jour : dites-le à la réception. 🐰' },
  es: { yes: '¡Gracias! 🐰 Limpiaremos tu habitación hoy a partir de las 10:00. Si tienes una llave de la habitación, déjala en recepción, por favor.', no: '¡Gracias! 🐰 Hoy no entraremos. ¡Que tengas un buen día!', expired: '¡Gracias! Esta pregunta era para otro día: díselo a recepción. 🐰' },
  zh: { yes: '谢谢！🐰 我们今天 10:00 以后为您打扫房间。如果您有房间钥匙，请交到前台。', no: '谢谢！🐰 我们今天不会进入您的房间。祝您愉快！', expired: '谢谢！这个问题是另一天的，请告诉前台。🐰' },
};
export function cleanTap(event) {
  if (!event || event.type !== 'whatsapp.inbound_message.received') return null;
  const m = event.whatsappInboundMessage || {};
  const payload = m.type === 'button' && m.button ? String(m.button.payload || '') : '';
  return /^HKC\./.test(payload) && m.from && m.to ? { payload, from: m.from, to: m.to } : null;
}
export function cleanText(r) {
  const t = CLEAN[r && r.lang] || CLEAN.en;
  return !r ? '' : r.expired ? t.expired : r.answer === 'yes' ? t.yes : t.no;
}
/** A tap under the room message (39.RoomBrief.gs, owner 19/12): an interactive button whose id starts with RBK. */
export function roomTap(event) {
  if (!event || event.type !== 'whatsapp.inbound_message.received') return null;
  const m = event.whatsappInboundMessage || {};
  const i = m.type === 'interactive' && m.interactive ? m.interactive : null;
  const id = i && i.type === 'button_reply' && i.button_reply ? String(i.button_reply.id || '') : '';
  return /^RBK\./.test(id) && m.from && m.to ? { payload: id, from: m.from, to: m.to } : null;
}
const NOT_FOUND = "Hi! We couldn't find this check-in code. Please show this message at the reception, we'll help you. 🐰";

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function hmac(secret, text) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(text)));
}
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
/** YCloud-Signature: t=<unix seconds>,s=<hex HMAC-SHA256 of "<t>.<raw body>"> with the endpoint's secret. */
export async function signatureOk(header, raw, secret, nowSec = Date.now() / 1000) {
  const m = /t=(\d+),\s*s=([a-f0-9]{64})/i.exec(header || '');
  if (!m) return false;
  if (Math.abs(nowSec - Number(m[1])) > 600) return false; // older than 10 minutes: replay
  return sameText(await hmac(secret, `${m[1]}.${raw}`), m[2].toLowerCase());
}

/** What to do with one webhook event: {code, from, to} when it is a check-in code message, else null. */
export function codeMessage(event) {
  if (!event || event.type !== 'whatsapp.inbound_message.received') return null;
  const m = event.whatsappInboundMessage || {};
  if (m.type !== 'text' || !m.text || !m.from || !m.to) return null;
  const c = CODE.exec(String(m.text.body || ''));
  return c ? { code: 'RT-' + c[1], from: m.from, to: m.to, profileName: (m.customerProfile && m.customerProfile.name) || '' } : null;
}
export function replyText(link) {
  if (!link || !link.found) return link && link.old ? '' : NOT_FOUND;
  const first = String(link.guest || '').split(' ')[0];
  return (REPLY[link.lang] || REPLY.en)(first, link.group || '');
}

async function say(env, from, to, body) {
  const s = await fetch('https://api.ycloud.com/v2/whatsapp/messages/sendDirectly', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': env.YCLOUD_API_KEY },
    body: JSON.stringify({ from, to, type: 'text', text: { body, preview_url: true } }),
  });
  if (!s.ok) console.log('reply not sent', s.status, await s.text());
}
/** Yes / No tapped under the cleaning question: the sheet writes it, the guest is thanked. */
async function cleaning(tap, env) {
  const res = await fetch(env.GAS_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow',
    body: JSON.stringify({ action: 'hk_wa_answer', secret: env.GAS_SECRET, payload: tap.payload, from: tap.from }),
  });
  const r = await res.json().catch(() => null);
  if (!r || r.ok === false) { console.log('sheet refused', JSON.stringify(r)); return new Response('sheet error', { status: 502 }); } // YCloud tries again
  const text = cleanText(r);
  if (text) await say(env, tap.to, tap.from, text);
  return new Response('ok');
}

/** A button of the room message: the sheet writes the answer and gives the thanks to send (its RB_Texts tab). */
async function roomAnswer(tap, env) {
  const res = await fetch(env.GAS_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow',
    body: JSON.stringify({ action: 'rb_wa_answer', secret: env.GAS_SECRET, payload: tap.payload, from: tap.from }),
  });
  const r = await res.json().catch(() => null);
  if (!r || r.ok === false) { console.log('sheet refused', JSON.stringify(r)); return new Response('sheet error', { status: 502 }); }
  if (r.reply) await say(env, tap.to, tap.from, String(r.reply));
  return new Response('ok');
}

const MEDIA = { image: 'Photo', video: 'Video', audio: 'Voice message', voice: 'Voice message', document: 'Document', sticker: 'Sticker', contacts: 'Contact card' };
/** What a message says, as text: a photo, a voice message… stays on the phone, a line says it. '' = nothing to show (a 👍 reaction). */
export function messageText(m) {
  if (!m || m.type === 'reaction') return '';
  if (m.type === 'text') return String((m.text && m.text.body) || '');
  if (m.type === 'button') return String((m.button && m.button.text) || '');
  if (m.type === 'interactive') { const i = m.interactive || {}, r = i.button_reply || i.list_reply; return String((r && r.title) || (i.body && i.body.text) || '[Message: see the reception phone]'); }
  if (m.type === 'location') { const l = m.location || {}; return `[Location] ${[l.name, l.address].filter(Boolean).join(', ')} https://maps.google.com/?q=${l.latitude},${l.longitude}`; }
  const c = m[m.type] || {}, more = c.caption || c.filename;
  return `[${MEDIA[m.type] || 'Message'}: see the reception phone]${more ? ' ' + more : ''}`;
}
/** The event as the reception's messages want it, or null when it is not for them. */
export function deskMessage(event) {
  const type = event && event.type, w = (event && event.whatsappMessage) || {};
  if (type === 'whatsapp.message.updated') {
    return w.status === 'failed' && w.type === 'text' && (w.wamid || w.id) ? { kind: 'failed', id: w.wamid || w.id, id2: w.id || '', text: String(w.errorMessage || w.errorCode || '') } : null;
  }
  const inbound = type === 'whatsapp.inbound_message.received';
  if (!inbound && type !== 'whatsapp.smb.message.echoes') return null;
  const m = inbound ? event.whatsappInboundMessage || {} : w;
  const contact = inbound ? m.from || m.fromUserId : m.to || m.toUserId || m.recipientUserId;
  const text = messageText(m), id = m.wamid || m.id;
  if (!text || !contact || !id) return null;
  return { kind: inbound ? 'in' : 'out', id, contact, name: (inbound && m.customerProfile && m.customerProfile.name) || '', at: m.sendTime || m.createTime || event.createTime || '', text: text.slice(0, 1500) };
}
async function toDesk(d, env) {
  const res = await fetch(env.GAS_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow',
    body: JSON.stringify({ action: 'msg_wa_in', secret: env.GAS_SECRET, ...d }),
  });
  const r = await res.json().catch(() => null);
  if (!r || r.ok === false) { console.log('sheet refused', JSON.stringify(r)); return new Response('sheet error', { status: 502 }); } // YCloud tries again
  return new Response('ok');
}

async function handle(request, env) {
  if (request.method !== 'POST') return new Response('Rabbit Tree WhatsApp robot', { status: 200 });
  const raw = await request.text();
  if (env.YCLOUD_WEBHOOK_SECRET && !(await signatureOk(request.headers.get('YCloud-Signature'), raw, env.YCLOUD_WEBHOOK_SECRET))) {
    console.log('refused: bad signature');
    return new Response('bad signature', { status: 401 });
  }
  let event; try { event = JSON.parse(raw); } catch { return new Response('ok'); }
  const tap = cleanTap(event);
  if (tap) return cleaning(tap, env);
  const room = roomTap(event);
  if (room) return roomAnswer(room, env);
  const msg = codeMessage(event);
  if (!msg) { const d = deskMessage(event); return d ? toDesk(d, env) : new Response('ok'); } // a normal message: for the reception
  const res = await fetch(env.GAS_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow',
    body: JSON.stringify({ action: 'ci_wa_link', secret: env.GAS_SECRET, code: msg.code, phone: msg.from, profileName: msg.profileName }),
  });
  const link = await res.json().catch(() => null);
  if (!link || link.ok === false) { console.log('sheet refused', JSON.stringify(link)); return new Response('sheet error', { status: 502 }); } // YCloud tries again
  if (link.already) return new Response('ok'); // a second delivery of the same message: answered already
  const text = replyText(link);
  if (text) await say(env, msg.to, msg.from, text);
  return new Response('ok');
}

export default { fetch: handle };
