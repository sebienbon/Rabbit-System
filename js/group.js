// The link of the guests' WhatsApp group (owner 14/12). The robot's WhatsApp answer and the check-in page do not give
// the group's own link any more: they give this page, with the guest's code (?c=<person id>.<proof>). It tells the
// server the invitation was opened (ci_group), gets the real link back and sends the phone there. WhatsApp then shows
// the group with its "Join group" button: that last tap is the guest's, and nobody is told whether it was made.
import { api } from './api.js';

const T = {
  en: { opening: 'Opening our WhatsApp group…', join: 'Open the group in WhatsApp', then: 'In WhatsApp, tap "Join group".',
    bad: 'This link does not work any more.', desk: 'Please ask the reception for the group link.', net: 'No connection. Check your internet and try again.', retry: 'Try again' },
  id: { opening: 'Membuka grup WhatsApp kami…', join: 'Buka grup di WhatsApp', then: 'Di WhatsApp, ketuk "Gabung ke grup".',
    bad: 'Tautan ini sudah tidak berlaku.', desk: 'Silakan minta tautan grup di resepsionis.', net: 'Tidak ada koneksi. Periksa internet Anda lalu coba lagi.', retry: 'Coba lagi' },
  fr: { opening: 'Ouverture de notre groupe WhatsApp…', join: 'Ouvrir le groupe dans WhatsApp', then: 'Dans WhatsApp, appuyez sur « Rejoindre le groupe ».',
    bad: 'Ce lien ne fonctionne plus.', desk: 'Demandez le lien du groupe à la réception.', net: 'Pas de connexion. Vérifiez votre internet et réessayez.', retry: 'Réessayer' },
  es: { opening: 'Abriendo nuestro grupo de WhatsApp…', join: 'Abrir el grupo en WhatsApp', then: 'En WhatsApp, toca «Unirme al grupo».',
    bad: 'Este enlace ya no funciona.', desk: 'Pide el enlace del grupo en recepción.', net: 'Sin conexión. Revisa tu internet e inténtalo de nuevo.', retry: 'Reintentar' },
  zh: { opening: '正在打开我们的 WhatsApp 群…', join: '在 WhatsApp 中打开群', then: '在 WhatsApp 中点按“加入群组”。',
    bad: '此链接已失效。', desk: '请向前台索取群链接。', net: '没有网络连接，请检查网络后重试。', retry: '重试' },
};
const pick = () => {
  let saved = null; try { saved = localStorage.getItem('rt_lang'); } catch { /* ignore */ }
  const nav = (navigator.languages || [navigator.language || 'en']).map(l => String(l).slice(0, 2).toLowerCase());
  return [saved, ...nav].find(l => T[l]) || 'en';
};
let lang = pick();
const t = k => T[lang][k] || T.en[k];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const main = document.querySelector('#main');
const code = (new URLSearchParams(location.search).get('c') || '').slice(0, 60);
/** Only a WhatsApp address is ever opened from here, whatever the server answers. */
export const groupOk = url => /^https:\/\/(chat\.whatsapp\.com|whatsapp\.com|wa\.me)\/[\w\-./?=&%+]+$/.test(String(url || ''));

let url = '';
function screen(icon, title, text, extra = '') {
  main.innerHTML = `<div class="card big"><div class="icon">${icon}</div>${title ? `<h1>${esc(title)}</h1>` : ''}${text ? `<p>${esc(text)}</p>` : ''}${extra}</div>`;
}
/** The phone did not leave by itself (some browsers want a real tap to open another app): a button. */
function button() {
  screen('💬', '', t('then'), `<a class="btn wabtn" id="join" href="${esc(url)}">${esc(t('join'))}</a>`);
}
async function go() {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
  document.querySelector('#lang').value = lang;
  if (url) return button();
  screen('<span class="spin"></span>', '', t('opening'));
  try {
    const r = await api('ci_group', { c: code }, 20000);
    if (!groupOk(r.url)) throw Object.assign(new Error('bad link'), { code: 'bad_request' });
    url = r.url;
    location.href = url;
    setTimeout(button, 2500);
  } catch (e) {
    if (e.network) {
      screen('📶', '', t('net'), `<button class="btn soft" id="retry" style="margin-top:14px">${esc(t('retry'))}</button>`);
      document.querySelector('#retry').onclick = go;
    } else screen('🐰', t('bad'), t('desk'));
  }
}
document.querySelector('#lang').onchange = e => { lang = e.target.value; try { localStorage.setItem('rt_lang', lang); } catch { /* ignore */ } go(); };
go();
