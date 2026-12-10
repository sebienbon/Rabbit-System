// "Stay longer" on the guest's phone (owner 01/12): the room QR opens the staff app page, its "Stay longer" button
// opens this page. The phone is recognised by the key it got at check-in (the same proof as for the POS menu):
// an unknown phone is sent to the reception. The guest picks 1 to 7 nights, sees the price (direct price, −10 %)
// and confirms; the server creates the extension in Beds24 (34.Extend.gs). The nights are paid at the reception.
import { api } from './api.js';
import { cooling } from './rooms.js';

const T = {
  en: { unknown: 'Your phone is not registered yet.', desk: 'To stay longer, please see the reception.', retry: 'Try again',
    hi: 'Hello {name}!', stay: 'Your stay', room: 'Room', until: 'Leaving', how: 'How many more nights?', night: 'night', nights: 'nights',
    looking: 'Looking for free beds…', same: 'Same bed', sameRoom: 'Same room', sameBed: 'Same room, another bed',
    taken: 'Your bed is taken for these nights. Free rooms:', perNight: '{price} / night', confirm: 'Stay {n} more {nights} · {price}',
    full: 'No free bed for these nights.', group: 'Your booking has several people.', already: 'These nights are already booked for you.',
    booking: 'Booking…', done: 'Done! You now stay until {date}.', pay: 'Please pay {price} at the reception.', moved: 'New room: {room}.',
    newBed: 'You may get another bed in the same room: the reception will tell you.', test: 'Test mode: nothing was booked yet. Please see the reception.',
    direct: 'Best price, only here (10 % less than on booking websites).',
    takenBig: 'Your bed is not free for these nights.', otherRooms: 'You can stay longer in another room:',
    fan: 'Fan only, no air con', ac: 'Air conditioning', moveTitle: 'You will change room', moveText: 'From {from} to {to}.',
    noAc: '{room} has a fan only: no air conditioning.', moveBtn: 'Move to {room} · {n} {nights} · {price}', pick: 'Choose a room to continue.' },
  id: { unknown: 'Ponsel Anda belum terdaftar.', desk: 'Untuk memperpanjang, silakan ke resepsionis.', retry: 'Coba lagi',
    hi: 'Halo {name}!', stay: 'Menginap Anda', room: 'Kamar', until: 'Check-out', how: 'Tambah berapa malam?', night: 'malam', nights: 'malam',
    looking: 'Mencari tempat tidur kosong…', same: 'Tempat tidur yang sama', sameRoom: 'Kamar yang sama', sameBed: 'Kamar sama, tempat tidur lain',
    taken: 'Tempat tidur Anda sudah dipesan untuk malam itu. Kamar kosong:', perNight: '{price} / malam', confirm: 'Tambah {n} {nights} · {price}',
    full: 'Tidak ada tempat tidur kosong untuk malam itu.', group: 'Pemesanan Anda untuk beberapa orang.', already: 'Malam ini sudah dipesan untuk Anda.',
    booking: 'Memesan…', done: 'Selesai! Anda menginap sampai {date}.', pay: 'Silakan bayar {price} di resepsionis.', moved: 'Kamar baru: {room}.',
    newBed: 'Mungkin tempat tidur lain di kamar yang sama: resepsionis akan memberi tahu.', test: 'Mode uji: belum ada yang dipesan. Silakan ke resepsionis.',
    direct: 'Harga terbaik, hanya di sini (10 % lebih murah dari situs pemesanan).',
    takenBig: 'Tempat tidur Anda tidak kosong untuk malam itu.', otherRooms: 'Anda bisa menginap lebih lama di kamar lain:',
    fan: 'Hanya kipas, tanpa AC', ac: 'AC', moveTitle: 'Anda akan pindah kamar', moveText: 'Dari {from} ke {to}.',
    noAc: '{room} hanya pakai kipas: tidak ada AC.', moveBtn: 'Pindah ke {room} · {n} {nights} · {price}', pick: 'Pilih kamar untuk lanjut.' },
  fr: { unknown: 'Votre téléphone n\'est pas encore enregistré.', desk: 'Pour prolonger, passez à la réception.', retry: 'Réessayer',
    hi: 'Bonjour {name} !', stay: 'Votre séjour', room: 'Chambre', until: 'Départ', how: 'Combien de nuits en plus ?', night: 'nuit', nights: 'nuits',
    looking: 'Recherche de lits libres…', same: 'Même lit', sameRoom: 'Même chambre', sameBed: 'Même chambre, autre lit',
    taken: 'Votre lit est pris ces nuits-là. Chambres libres :', perNight: '{price} / nuit', confirm: 'Rester {n} {nights} de plus · {price}',
    full: 'Aucun lit libre pour ces nuits.', group: 'Votre réservation compte plusieurs personnes.', already: 'Ces nuits sont déjà réservées pour vous.',
    booking: 'Réservation…', done: 'C\'est fait ! Vous restez jusqu\'au {date}.', pay: 'Merci de régler {price} à la réception.', moved: 'Nouvelle chambre : {room}.',
    newBed: 'Vous aurez peut-être un autre lit dans la même chambre : la réception vous le dira.', test: 'Mode test : rien n\'est réservé. Passez à la réception.',
    direct: 'Meilleur prix, seulement ici (10 % de moins que sur les sites de réservation).',
    takenBig: 'Votre lit n\'est pas libre ces nuits-là.', otherRooms: 'Vous pouvez rester dans une autre chambre :',
    fan: 'Ventilateur seulement, pas de clim', ac: 'Climatisation', moveTitle: 'Vous allez changer de chambre', moveText: 'De {from} à {to}.',
    noAc: '{room} n\'a qu\'un ventilateur : pas de climatisation.', moveBtn: 'Aller en {room} · {n} {nights} · {price}', pick: 'Choisissez une chambre pour continuer.' },
  es: { unknown: 'Tu teléfono aún no está registrado.', desk: 'Para quedarte más, ve a recepción.', retry: 'Reintentar',
    hi: '¡Hola, {name}!', stay: 'Tu estancia', room: 'Habitación', until: 'Salida', how: '¿Cuántas noches más?', night: 'noche', nights: 'noches',
    looking: 'Buscando camas libres…', same: 'Misma cama', sameRoom: 'Misma habitación', sameBed: 'Misma habitación, otra cama',
    taken: 'Tu cama está ocupada esas noches. Habitaciones libres:', perNight: '{price} / noche', confirm: 'Quedarme {n} {nights} más · {price}',
    full: 'No hay camas libres para esas noches.', group: 'Tu reserva es para varias personas.', already: 'Esas noches ya están reservadas para ti.',
    booking: 'Reservando…', done: '¡Listo! Te quedas hasta el {date}.', pay: 'Paga {price} en recepción.', moved: 'Nueva habitación: {room}.',
    newBed: 'Puede que tengas otra cama en la misma habitación: recepción te lo dirá.', test: 'Modo de prueba: no se reservó nada. Ve a recepción.',
    direct: 'Mejor precio, solo aquí (10 % menos que en las webs de reservas).',
    takenBig: 'Tu cama no está libre esas noches.', otherRooms: 'Puedes quedarte en otra habitación:',
    fan: 'Solo ventilador, sin aire acondicionado', ac: 'Aire acondicionado', moveTitle: 'Vas a cambiar de habitación', moveText: 'De {from} a {to}.',
    noAc: '{room} solo tiene ventilador: sin aire acondicionado.', moveBtn: 'Cambiar a {room} · {n} {nights} · {price}', pick: 'Elige una habitación para continuar.' },
  zh: { unknown: '您的手机尚未登记。', desk: '如需续住，请到前台。', retry: '重试',
    hi: '{name}，您好！', stay: '您的住宿', room: '房间', until: '退房', how: '再住几晚？', night: '晚', nights: '晚',
    looking: '正在查找空床位…', same: '同一床位', sameRoom: '同一房间', sameBed: '同一房间，其他床位',
    taken: '这几晚您的床位已被预订。可选房间：', perNight: '{price} / 晚', confirm: '续住 {n} {nights} · {price}',
    full: '这几晚没有空床位。', group: '您的预订包含多人。', already: '这几晚已为您预订。',
    booking: '正在预订…', done: '完成！您将住到 {date}。', pay: '请在前台支付 {price}。', moved: '新房间：{room}。',
    newBed: '您可能会换到同一房间的其他床位，前台会告诉您。', test: '测试模式：尚未预订。请到前台。',
    direct: '最优价格，仅限此处（比订房网站便宜 10%）。',
    takenBig: '这几晚您的床位不空。', otherRooms: '您可以换到其他房间续住：',
    fan: '仅风扇，无空调', ac: '空调', moveTitle: '您将更换房间', moveText: '从 {from} 换到 {to}。',
    noAc: '{room} 只有风扇，没有空调。', moveBtn: '换到 {room} · {n} {nights} · {price}', pick: '请选择房间以继续。' },
};
const pick = () => {
  let saved = null; try { saved = localStorage.getItem('rt_lang'); } catch { /* ignore */ }
  const nav = (navigator.languages || [navigator.language || 'en']).map(l => String(l).slice(0, 2).toLowerCase());
  return [saved, ...nav].find(l => T[l]) || 'en';
};
let lang = pick();
const t = (k, v = {}) => (T[lang][k] || T.en[k]).replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rp = n => 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
const when = ymd => { if (!ymd) return ''; const d = new Date(ymd + 'T12:00:00'); return d.toLocaleDateString(lang === 'zh' ? 'zh-CN' : lang, { weekday: 'short', day: 'numeric', month: 'short' }); };
const main = document.querySelector('#main');
const st = { stay: null, nights: 0, options: null, choice: '', busy: false, error: '', done: null, rid: '' };

/** The key given at check-in (never created here: an unknown phone stays unknown). */
function deviceKey() {
  let k = null;
  try { k = localStorage.getItem('rt_device_key'); } catch { /* private mode */ }
  if (!k) { const m = document.cookie.match(/(?:^|; )rt_device_key=([a-f0-9]{64})/); if (m) k = m[1]; }
  return k && /^[a-f0-9]{64}$/.test(k) ? k : null;
}
const KEY = deviceKey();
function screen(icon, title, text, retry) {
  main.innerHTML = `<div class="card big"><div class="icon">${icon}</div>${title ? `<h1>${esc(title)}</h1>` : ''}${text ? `<p>${esc(text)}</p>` : ''}
    ${retry ? `<button class="btn soft" id="retry" style="margin-top:14px">${esc(t('retry'))}</button>` : ''}</div>`;
  const r = document.querySelector('#retry'); if (r) r.onclick = start;
}
const failed = e => {
  if (e.code === 'unknown_device' || e.code === 'bad_key' || e.code === 'too_many' || e.code === 'stay_over' || e.code === 'no_booking') screen('🐰', t('unknown'), t('desk'));
  else screen('📶', '', e.message, true);
};

async function start() {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
  document.querySelector('#lang').value = lang;
  if (!KEY) { screen('🐰', t('unknown'), t('desk')); return; }
  if (st.done) return render();
  screen('<span class="spin"></span>', '', '');
  try { st.stay = await api('ex_hello', { key: KEY }, 20000); render(); } catch (e) { failed(e); }
}
async function choose(n) {
  st.nights = n; st.options = null; st.choice = ''; st.error = ''; st.busy = true; render();
  try {
    const r = await api('ex_options', { key: KEY, nights: n }, 30000);
    if (st.nights !== n) return; // another number tapped meanwhile
    st.options = r.options; st.choice = r.options.choices[0] && r.options.choices[0].kind !== 'other_room' ? r.options.choices[0].id : ''; // another room is never chosen for the guest
  } catch (e) { if (e.code === 'unknown_device' || e.code === 'bad_key') return failed(e); st.error = e.message; }
  st.busy = false; render();
}
async function confirmIt() {
  const c = st.options.choices.find(x => x.id === st.choice);
  if (!c) return;
  st.busy = true; st.error = ''; st.rid = st.rid || (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)); render();
  try {
    const r = await api('ex_book', { key: KEY, nights: st.nights, choice: c.id, rid: st.rid }, 45000);
    st.done = r.booked; st.rid = '';
  } catch (e) {
    if (e.network) st.error = e.message; // same rid kept: trying again never books twice
    else { st.rid = ''; if (e.code === 'gone') { st.error = e.message; st.options = null; choose(st.nights); return; } st.error = e.message; }
  }
  st.busy = false; render();
}

function render() {
  if (st.done) {
    const b = st.done;
    main.innerHTML = `<div class="card big"><div class="icon">${b.live ? '🎉' : '🛠️'}</div>
      ${b.live ? `<h1>${esc(t('done', { date: when(b.departure) }))}</h1>
        ${b.kind === 'other_room' ? `<p class="move"><b>${esc(t('moved', { room: b.room }))}</b></p>` : b.kind === 'same_room_other_bed' ? `<p>${esc(t('newBed'))}</p>` : ''}
        <p class="note ok">${esc(t('pay', { price: rp(b.total) }))}</p>` : `<p class="note warn">${esc(t('test'))}</p>`}</div>`;
    return;
  }
  const s = st.stay, o = st.options;
  const nightsWord = n => n > 1 ? t('nights') : t('night');
  const cool = roomId => { const c = cooling(roomId); return c ? `<span class="cool ${c}">${c === 'fan' ? '🌀' : '❄️'} ${esc(t(c))}</span>` : ''; };
  const roomCool = (name, roomId) => { const c = cooling(roomId); return c === 'fan' ? `${name} (${t('fan')})` : c === 'ac' ? `${name} (${t('ac')})` : name; };
  const choiceRow = c => {
    const label = c.kind === 'same' ? (/[a-z]/i.test(c.unit) ? t('sameRoom') : t('same')) : c.kind === 'same_room_other_bed' ? t('sameBed') : c.room;
    return `<label class="choice${c.kind === 'other_room' ? ' other' : ''}"><input type="radio" name="ch" value="${esc(c.id)}" ${st.choice === c.id ? 'checked' : ''}>
      <span class="what"><b>${esc(label)}</b><br>${cool(c.roomId)}<span class="muted">${esc(t('perNight', { price: rp(c.perNight) }))}</span></span>
      <span class="price">${esc(rp(c.total))}</span></label>`;
  };
  const sel = o && o.choices.find(c => c.id === st.choice);
  const moving = sel && sel.kind === 'other_room';
  const toFan = moving && cooling(sel.roomId) === 'fan' && cooling(o.roomId) !== 'fan';
  const goLabel = moving ? t('moveBtn', { room: sel.room, n: st.nights, nights: nightsWord(st.nights), price: rp(sel.total) })
    : sel ? t('confirm', { n: st.nights, nights: nightsWord(st.nights), price: rp(sel.total) }) : (o && o.choices[0]?.kind === 'other_room' ? t('pick') : '…');
  main.innerHTML = `<h1>${esc(t('hi', { name: s.guest.split(' ')[0] }))}</h1>
    <div class="card"><h2>${esc(t('stay'))}</h2><dl class="stay"><dt>${esc(t('room'))}</dt><dd>${esc(s.room)}</dd>
      <dt>${esc(t('until'))}</dt><dd>${esc(when(s.departure))}</dd></dl></div>
    <div class="card"><h2>${esc(t('how'))}</h2>
      <div class="nights">${Array.from({ length: s.maxNights || 7 }, (_, i) => i + 1).map(n => `<button type="button" data-n="${n}" class="${st.nights === n ? 'on' : ''}">${n}</button>`).join('')}</div>
      ${st.busy && !o ? `<p class="muted"><span class="spin"></span> ${esc(t('looking'))}</p>` : ''}
      ${o && o.choices.length ? `${o.choices[0].kind === 'other_room' ? `<div class="move"><b>⚠️ ${esc(t('takenBig'))}</b><br>${esc(t('otherRooms'))}</div>` : ''}
        ${o.choices.map(choiceRow).join('')}
        ${moving ? `<div class="move" id="move"><b>⚠️ ${esc(t('moveTitle'))}</b><br>${esc(t('moveText', { from: roomCool(o.room, o.roomId), to: roomCool(sel.room, sel.roomId) }))}
          ${toFan ? `<br><b>🌀 ${esc(t('noAc', { room: sel.room }))}</b>` : ''}</div>` : ''}
        <p class="muted">${esc(when(o.firstNight))} → ${esc(when(o.departure))} · ${esc(t('direct'))}</p>
        <button class="btn go" id="go" ${sel && !st.busy ? '' : 'disabled'}>${st.busy ? `<span class="spin"></span> ${esc(t('booking'))}` : esc(goLabel)}</button>` : ''}
      ${o && !o.choices.length ? `<p class="note warn">${esc(t(o.why === 'group' ? 'group' : o.why === 'already' ? 'already' : 'full'))} ${esc(t('desk'))}</p>` : ''}
      ${st.error ? `<p class="note bad">${esc(st.error)}</p>` : ''}
    </div>`;
  main.querySelectorAll('[data-n]').forEach(b => b.onclick = () => { if (!st.busy || !st.options) choose(Number(b.dataset.n)); });
  main.querySelectorAll('input[name=ch]').forEach(r => r.onchange = () => { st.choice = r.value; render(); });
  const go = main.querySelector('#go'); if (go) go.onclick = confirmIt;
}
document.querySelector('#lang').onchange = e => { lang = e.target.value; try { localStorage.setItem('rt_lang', lang); } catch { /* ignore */ } st.stay ? render() : start(); };
start();
