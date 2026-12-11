// The table QR code (menu.html?t=5): recognises the phone by the key it got at check-in (only this
// site can read it), asks the server a one-time pass and sends the phone to the bar POS on the hostel
// Wi-Fi: <POS address>/guest?pass=…&table=…. The POS checks the pass (ci_menu_verify) and knows the guest.
import { api } from './api.js';

const T = {
  en: { wifi: 'You need to be connected to the Wi-Fi of The Rabbit Tree', wifiHow: 'The menu only opens on our Wi-Fi. The password is written under the QR code.', wifiGo: 'I am connected · Open the menu', wifiStill: 'Still not opening: your phone is not on the Wi-Fi of The Rabbit Tree yet.',
    opening: 'Opening the menu…', slow: 'Menu not opening? Connect your phone to the Wi-Fi of The Rabbit Tree, then scan the QR code again.',
    unknown: 'Your phone is not registered yet.', checkin: 'Please check in at the reception: scan the QR code on the desk with your phone camera.',
    off: 'The menu is not available right now. Please order at the bar.', retry: 'Try again', hi: 'Hello {name}!' },
  id: { wifi: 'Ponsel Anda harus tersambung ke Wi-Fi The Rabbit Tree', wifiHow: 'Menu hanya terbuka lewat Wi-Fi kami. Kata sandinya tertulis di bawah kode QR.', wifiGo: 'Sudah tersambung · Buka menu', wifiStill: 'Masih belum terbuka: ponsel Anda belum tersambung ke Wi-Fi The Rabbit Tree.',
    opening: 'Membuka menu…', slow: 'Menu tidak terbuka? Sambungkan ponsel ke Wi-Fi The Rabbit Tree, lalu pindai kode QR lagi.',
    unknown: 'Ponsel Anda belum terdaftar.', checkin: 'Silakan check-in di resepsionis: pindai kode QR di meja resepsionis dengan kamera ponsel.',
    off: 'Menu belum tersedia saat ini. Silakan pesan di bar.', retry: 'Coba lagi', hi: 'Halo {name}!' },
  fr: { wifi: 'Vous devez être connecté au Wi-Fi du Rabbit Tree', wifiHow: 'Le menu ne s\'ouvre que sur notre Wi-Fi. Le mot de passe est écrit sous le QR code.', wifiGo: 'Je suis connecté · Ouvrir le menu', wifiStill: 'Toujours rien : votre téléphone n\'est pas encore sur le Wi-Fi du Rabbit Tree.',
    opening: 'Ouverture du menu…', slow: 'Le menu ne s\'ouvre pas ? Connectez votre téléphone au Wi-Fi du Rabbit Tree, puis scannez à nouveau le QR code.',
    unknown: 'Votre téléphone n\'est pas encore enregistré.', checkin: 'Faites votre check-in à la réception : scannez le QR code du comptoir avec l\'appareil photo.',
    off: 'Le menu n\'est pas disponible pour le moment. Commandez au bar.', retry: 'Réessayer', hi: 'Bonjour {name} !' },
  es: { wifi: 'Tienes que estar conectado al Wi-Fi de The Rabbit Tree', wifiHow: 'El menú solo se abre con nuestro Wi-Fi. La contraseña está escrita debajo del código QR.', wifiGo: 'Estoy conectado · Abrir el menú', wifiStill: 'Sigue sin abrirse: tu teléfono aún no está en el Wi-Fi de The Rabbit Tree.',
    opening: 'Abriendo el menú…', slow: '¿No se abre el menú? Conecta tu teléfono al Wi-Fi de The Rabbit Tree y vuelve a escanear el código QR.',
    unknown: 'Tu teléfono aún no está registrado.', checkin: 'Haz el check-in en recepción: escanea el código QR del mostrador con la cámara.',
    off: 'El menú no está disponible ahora. Pide en el bar.', retry: 'Reintentar', hi: '¡Hola, {name}!' },
  zh: { wifi: '需要先连接 The Rabbit Tree 的 Wi-Fi', wifiHow: '菜单只能通过我们的 Wi-Fi 打开。密码写在二维码下方。', wifiGo: '已连接 · 打开菜单', wifiStill: '仍然打不开：您的手机还没有连上 The Rabbit Tree 的 Wi-Fi。',
    opening: '正在打开菜单…', slow: '菜单打不开？请将手机连接到 The Rabbit Tree 的 Wi-Fi，然后再次扫描二维码。',
    unknown: '您的手机尚未登记。', checkin: '请到前台办理入住：用手机相机扫描前台的二维码。',
    off: '菜单暂时不可用，请到吧台点单。', retry: '重试', hi: '{name}，您好！' },
};
const pick = () => {
  let saved = null; try { saved = localStorage.getItem('rt_lang'); } catch { /* ignore */ }
  const nav = (navigator.languages || [navigator.language || 'en']).map(l => String(l).slice(0, 2).toLowerCase());
  return [saved, ...nav].find(l => T[l]) || 'en';
};
let lang = pick();
const t = (k, v = {}) => (T[lang][k] || T.en[k]).replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const main = document.querySelector('#main');
const qs = new URLSearchParams(location.search);
const table = (qs.get('t') || '').slice(0, 20);
// Owner 09/12: the table QR printed by the POS also carries the POS address (pos) and its ordering key (k). A phone with
// no check-in key (someone from outside) goes straight to the POS menu, where it writes a name; a checked-in phone
// is still recognised and its order goes on its own bill. pos is also used when the server has no POS address yet.
const posParam = /^https?:\/\/[\w.-]+(:\d+)?$/.test(qs.get('pos') || '') ? qs.get('pos') : '';
const kParam = (qs.get('k') || '').replace(/[^\w-]/g, '').slice(0, 40);
function asOutsider() {
  if (!posParam || !kParam) return false;
  const q = new URLSearchParams({ key: kParam }); if (table) q.set('table', table);
  leave(`${posParam}/menu.html?${q}`);
  return true;
}

// Owner 11/12: off the hostel Wi-Fi the POS address leads nowhere and the phone only showed the browser's own error
// page. This page (on the internet) cannot test an address of the Wi-Fi itself (browsers forbid it from an https page),
// so it says it BEFORE leaving: "You need to be connected to the Wi-Fi", with one button. A phone that says it is on
// Wi-Fi (Android tells; an iPhone does not) skips that screen. Coming back with the Back button, or still here a few
// seconds after leaving = it did not open: the same screen, saying so.
let confirmed = false, tried = false;
const onWifi = () => { const c = navigator.connection; return !!c && (c.type === 'wifi' || c.type === 'ethernet'); };
function wifiScreen() {
  main.innerHTML = `<div class="card big"><div class="icon">📶</div><h1>${esc(t('wifi'))}</h1><p>${esc(t(tried ? 'wifiStill' : 'wifiHow'))}</p>
    ${tried ? `<p>${esc(t('wifiHow'))}</p>` : ''}<button class="btn go" id="openMenu" style="margin-top:14px">${esc(t('wifiGo'))}</button></div>`;
  document.querySelector('#openMenu').onclick = () => { confirmed = true; go(); };
}
function leave(url) {
  tried = true; confirmed = false;
  location.href = url;   // not replace: Back from the browser's error page comes back here
  setTimeout(wifiScreen, 5000);
}
window.addEventListener('pageshow', e => { if (e.persisted && tried) wifiScreen(); });

/** The key given at check-in (never created here: an unknown phone stays unknown). */
function deviceKey() {
  let k = null;
  try { k = localStorage.getItem('rt_device_key'); } catch { /* private mode */ }
  if (!k) { const m = document.cookie.match(/(?:^|; )rt_device_key=([a-f0-9]{64})/); if (m) k = m[1]; }
  return k && /^[a-f0-9]{64}$/.test(k) ? k : null;
}
function screen(icon, title, text, retry) {
  main.innerHTML = `<div class="card big"><div class="icon">${icon}</div>${title ? `<h1>${esc(title)}</h1>` : ''}${text ? `<p>${esc(text)}</p>` : ''}
    ${retry ? `<button class="btn soft" id="retry" style="margin-top:14px">${esc(t('retry'))}</button>` : ''}</div>`;
  const r = document.querySelector('#retry'); if (r) r.onclick = go;
}
async function go() {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
  document.querySelector('#lang').value = lang;
  const key = deviceKey();
  const ask = !confirmed && !onWifi();   // said before leaving, see above
  if (!key) { if (posParam && kParam && ask) wifiScreen(); else if (!asOutsider()) screen('🐰', t('unknown'), t('checkin')); return; }
  screen('<span class="spin"></span>', '', t('opening'));
  try {
    const r = await api('ci_menu_pass', { key, table }, 20000);
    const posUrl = posParam || r.posUrl;   // the sticker's address first: the server's may be the reception PC's own localhost
    if (!posUrl) { screen('🍹', t('hi', { name: r.guest }), t('off'), true); return; }
    if (ask) return wifiScreen();   // the pass lives 2 minutes: a fresh one is asked when the guest taps the button
    screen('<span class="spin"></span>', t('hi', { name: r.guest }), t('opening'));
    const q = new URLSearchParams({ pass: r.pass, lang }); if (r.table) q.set('table', r.table);
    leave(`${posUrl}/guest?${q}`);
  } catch (e) {
    if (e.code === 'unknown_device' || e.code === 'bad_key') { if (posParam && kParam && ask) wifiScreen(); else if (!asOutsider()) screen('🐰', t('unknown'), t('checkin')); }
    else screen('📶', '', e.message, true);
  }
}
document.querySelector('#lang').onchange = e => { lang = e.target.value; try { localStorage.setItem('rt_lang', lang); } catch { /* ignore */ } go(); };
go();
