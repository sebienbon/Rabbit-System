/**
 * Rabbit Tree — WhatsApp robot (owner 08/12/2026), a Cloudflare Worker.
 *
 * The guest's check-in page has "Connect on WhatsApp": one tap sends the reception's WhatsApp a ready message with
 * "Code: RT-<person id>". The reception's number is on YCloud in coexistence (the phone keeps working), and YCloud's
 * webhook brings every incoming message here. When a message holds a check-in code, this robot:
 *   1. asks the reception sheet (Apps Script, action ci_wa_link) to write the sender's number on that guest;
 *   2. answers the guest on WhatsApp with a welcome and the hostel's group link.
 * Every other message is left alone: the staff answer it on the phone as usual.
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

async function handle(request, env) {
  if (request.method !== 'POST') return new Response('Rabbit Tree WhatsApp robot', { status: 200 });
  const raw = await request.text();
  if (env.YCLOUD_WEBHOOK_SECRET && !(await signatureOk(request.headers.get('YCloud-Signature'), raw, env.YCLOUD_WEBHOOK_SECRET))) {
    console.log('refused: bad signature');
    return new Response('bad signature', { status: 401 });
  }
  let event; try { event = JSON.parse(raw); } catch { return new Response('ok'); }
  const msg = codeMessage(event);
  if (!msg) return new Response('ok'); // a normal message: for the staff, on the phone
  const res = await fetch(env.GAS_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow',
    body: JSON.stringify({ action: 'ci_wa_link', secret: env.GAS_SECRET, code: msg.code, phone: msg.from, profileName: msg.profileName }),
  });
  const link = await res.json().catch(() => null);
  if (!link || link.ok === false) { console.log('sheet refused', JSON.stringify(link)); return new Response('sheet error', { status: 502 }); } // YCloud tries again
  if (link.already) return new Response('ok'); // a second delivery of the same message: answered already
  const text = replyText(link);
  if (text) {
    const s = await fetch('https://api.ycloud.com/v2/whatsapp/messages/sendDirectly', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': env.YCLOUD_API_KEY },
      body: JSON.stringify({ from: msg.to, to: msg.from, type: 'text', text: { body: text, preview_url: true } }),
    });
    if (!s.ok) console.log('reply not sent', s.status, await s.text());
  }
  return new Response('ok');
}

export default { fetch: handle };
