// Reception tab "Check-in" (owner 18/11): the day's arrivals from Beds24, then a live check-in
// session: the guest scans the QR code on the desk with the phone camera and fills in the page on
// the phone; this screen shows each phone as it fills (name, passport number, photo) every 2 s.
// Online only: nothing here is stored on the computer.
import { api } from './api.js';
import { tokenFor, logout } from './auth.js';
import { cooling } from './rooms.js';
import { billOf } from './billgroups.js';
import { money } from './shift.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = ymd => { if (!ymd) return ''; const [y, m, d] = ymd.split('-'); return `${d}/${m}`; };
const POLL_MS = 2000;
const rp = n => 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
const hm = iso => { if (!iso) return ''; const t = new Date(iso); return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`; };
// Owner 26/12: check-out time, hostel time (Lombok). From then a guest leaving today and not marked Out is asked about.
const CHECKOUT_H = 11, CHECKOUT_HM = '11:00';
const hostelParts = (t = new Date()) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Makassar', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(t).map(p => [p.type, p.value]));
const hostelDay = (t) => { const p = hostelParts(t); return `${p.year}-${p.month}-${p.day}`; };
const coLate = (t) => Number(hostelParts(t).hour) >= CHECKOUT_H;
// 0 before 11:00 · 1 from 11:00 (the box) · 2 from 11:30 (a WhatsApp message ready) · 3 from 12:00 (the room, if needed)
const coStage = (t) => { const p = hostelParts(t), m = Number(p.hour) * 60 + Number(p.minute); return m < 660 ? 0 : m < 690 ? 1 : m < 720 ? 2 : 3; };
// Owner 26/12: the message sent from the desk's WhatsApp at 11:30 to a guest not marked Out (his language, else English)
const CO_MSG = {
  en: 'Hi {first}! 🐰 Check-out time was 11:00. Are you still in your room? Please come to the reception to hand back the key, or tell us if you would like to stay another night. Thank you!',
  fr: 'Bonjour {first} ! 🐰 Le check-out était à 11h00. Êtes-vous encore dans votre chambre ? Merci de passer à la réception pour rendre la clé, ou dites-nous si vous voulez rester une nuit de plus. Merci !',
  id: 'Halo {first}! 🐰 Waktu check-out jam 11:00. Apakah Anda masih di kamar? Silakan ke resepsionis untuk mengembalikan kunci, atau beri tahu kami kalau ingin menginap satu malam lagi. Terima kasih!',
  es: '¡Hola {first}! 🐰 La hora del check-out era a las 11:00. ¿Sigues en tu habitación? Pasa por la recepción para devolver la llave, o dinos si quieres quedarte una noche más. ¡Gracias!' };
const coWa = (x, p) => `https://wa.me/${encodeURIComponent(p.number)}?text=${encodeURIComponent((CO_MSG[p.lang] || CO_MSG.en).replace('{first}', String(x.name || '').split(' ')[0]))}`;
const STATUS = { filling: ['Filling in…', 'wait'], ready: ['Ready', 'ok'] };

const ciStart = new WeakMap(); // the check-in's start(), shared with the staff part
export const checkinBusy = ui => ui.tab === 'checkin' && !!(ui.ci && (ui.ci.sid || ui.ci.walkin));

export async function renderCheckin(root, d) {
  const { ui } = d;
  const ci = ui.ci = ui.ci || { arrivals: null, loading: false, error: '', sid: null, people: [], photos: {}, walkin: '' };
  const token = await tokenFor(d.user.username);
  // A new login (new session) starts the lists again: an error of the old session never stays on screen.
  if (ci.token !== token) {
    Object.assign(ci, { token, arrivals: null, error: '', errCode: '', hk: null, hkError: '', exRecent: null, exOff: false, exFailed: false, st: null, stOff: false, stError: '' });
  }
  const call = (action, body = {}) => api(action, { token, ...body }, 30000).catch(e => {
    if (e.code === 'no_session') ci.errCode = 'no_session';
    throw e;
  });
  // The answer may come after the whole app was drawn again (sync, clock): then the tab is drawn in its new place.
  const rerender = () => {
    if (root.isConnected) renderCheckin(root, d);
    else if (d.ui.tab === 'checkin' && d.render) d.render();
  };

  if (ci.sid) return renderSession(root, d, ci, call, rerender);

  if (!ci.arrivals && !ci.loading && !ci.error) {
    ci.loading = true;
    call('ci_arrivals').then(r => { ci.arrivals = r.arrivals; ci.today = r.today; }).catch(e => { ci.error = e.message; })
      .finally(() => { ci.loading = false; rerender(); });
  }
  // Guests in and out (owner 24/11): In = arrived, Out = left (bags out). The housekeeping app reads it to
  // know which room to clean first. Asked with the arrivals; a failure here never hides the check-in list.
  if (!ci.hk && !ci.hkLoading && !ci.hkError) {
    ci.hkLoading = true;
    call('hk_day', ci.fresh ? { fresh: true } : {}).then(r => { ci.hk = r; ci.fresh = false; }).catch(e => { ci.hkError = e.code === 'unknown_action' ? 'off' : e.message; })
      .finally(() => { ci.hkLoading = false; rerender(); });
  }
  // Extensions (owner 01/12, 34.Extend.gs): made here or by the guest from the room QR; the last 24 h are listed.
  if (!ci.exRecent && !ci.exLoading && !ci.exOff && !ci.exFailed) {
    ci.exLoading = true;
    call('ex_recent').then(r => { ci.exRecent = r; }).catch(e => { if (e.code === 'unknown_action') ci.exOff = true; else ci.exFailed = true; })
      .finally(() => { ci.exLoading = false; rerender(); });
  }
  // Room messages (owner 19/12, 39.RoomBrief.gs): ~20 min after the check-in the guest gets a WhatsApp about the room
  // (AC + vent, an AC bed for 30 000 a night, the Tree House, the Bird Nest); an answer to act on shows here.
  if (!ci.rb && !ci.rbLoading && !ci.rbOff && !ci.rbFailed) {
    ci.rbLoading = true;
    call('rb_list').then(r => { ci.rb = r; ci.rbAt = Date.now(); }).catch(e => { if (e.code === 'unknown_action') ci.rbOff = true; else ci.rbFailed = true; })
      .finally(() => { ci.rbLoading = false; rerender(); });
  } else if (ci.rb && Date.now() - (ci.rbAt || 0) > 120000 && !ci.rbLoading) { ci.rb = null; } // answers come in by themselves: read again every 2 min
  // Staff phones (owner 12/12, 32.Checkin.gs): who has a phone that orders on their own bill, their limit at the bar.
  if (!ci.st && !ci.stLoading && !ci.stOff && !ci.stError) {
    ci.stLoading = true;
    call('ci_staff_list').then(r => { ci.st = r; }).catch(e => { if (e.code === 'unknown_action') ci.stOff = true; else if (e.code !== 'no_session') ci.stError = e.message; else ci.stOff = true; }) // no session: "Log in again" says it
      .finally(() => { ci.stLoading = false; rerender(); });
  }
  // a guest's answer (clean.html) shows by itself: looked for every minute while this list is on screen
  if (!ci.hkTimer) ci.hkTimer = setInterval(() => {
    // owner 26/12: the "check-out time has passed" box shows by itself at 11:00, even with nothing new from the sheet
    if (document.querySelector('.ci') && coStage() !== ci.coLateShown) { ci.coLateShown = coStage(); rerender(); }
    if (ci.sid || !document.querySelector('.ci') || document.hidden || ci.waSent || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || '')) return;
    call('hk_day').then(r => { const k = JSON.stringify(r); if (k !== JSON.stringify(ci.hk)) { ci.hk = r; rerender(); } }).catch(() => {});
  }, 60000);
  const hk = ci.hk || { arrivals: [], departures: [] };
  const inOf = id => hk.arrivals.find(a => a.bookId === id);
  // "Single Room n°1", "Tree House n°2" (a bare number was not understood, owner 14/12); a named room stays "· Passion"
  const unitOf = u => !u && u !== 0 ? '' : /^\d+$/.test(String(u)) ? ' n°' + esc(u) : ' · ' + esc(u);
  const where = x => `${esc(x.room)}${unitOf(x.unit)}`;
  const lc = v => String(v || '').toLowerCase();
  // what was booked for this line in the last 24 h (extension), and a person's own booking that starts later: on the line itself
  const shownEx = new Set();
  const recent = (ci.exRecent && ci.exRecent.extensions) || [];
  const exTags = x => {
    const names = [x.name].concat(x.names || []).map(lc);
    const mine = recent.filter(e => e.source !== 'room change' && e.source !== 'booking moved' && names.includes(lc(e.guest)) && (e.bookId === x.bookId || e.extended === x.bookId || e.departure === x.departure));
    mine.forEach(e => shownEx.add(e));
    const ext = mine.length ? ` <span class="badge">Extended ${mine.reduce((n, e) => n + (e.nights || 0), 0)} night${mine.reduce((n, e) => n + (e.nights || 0), 0) > 1 ? 's' : ''} · ${mine[0].source === 'guest QR' ? 'by the guest' : esc(mine[0].by)} ${hm(mine[0].at)}</span>` : '';
    recent.filter(e => e.source === 'room change' && e.bookId === x.bookId).forEach(e => shownEx.add(e)); // her own booking: this line is it
    const next = (x.next || []).map(n => {
      const e = recent.find(r => r.bookId === n.bookId); if (e) shownEx.add(e);
      return ` <span class="badge">${esc(n.name)}: own booking from ${day(n.first)}${e ? ' · ' + esc(e.room) + ' until ' + day(e.departure) : ''}</span>`;
    }).join('');
    return ext + next;
  };
  // "2 guests" only says something when not everybody is on the check-in
  const guestsNote = x => { const n = (x.names || [x.name]).length; return x.guests > n ? ` · ${x.guests} guests, ${n} checked in` : ''; };
  // volunteers and other people with no Beds24 booking (owner 01/12): no Extend; Out any day; the last day changes here
  const tag = x => x.house ? ` <span class="badge">${esc(x.house)}</span>` : '';
  const untilBtn = x => x.house ? `<button type="button" class="ghost small" data-until="${esc(x.bookId)}" data-dep="${esc(x.departure)}">Change last day</button>` : '';
  const exBtn = x => ci.exOff || x.house ? '' : `<button type="button" class="ghost small" data-ex="${esc(x.bookId)}">Extend</button>`;
  // owner 13/12: one person of a booking with 2+ people changes room, without a new check-in (34.Extend.gs, ex_move)
  // On the day the stay ends one person is enough (owner 13/12: she stays on alone in another room).
  const mvBtn = (x, n, min = 1) => ci.exOff || x.house || n < min ? '' : `<button type="button" class="ghost small" data-mv="${esc(x.bookId)}">Change room</button>`;
  // owner 11/12: a guest leaving with something unpaid: red "owes" next to Out, and Out asks first
  const owes = x => d.unpaid ? billOf(d.unpaid, x.names || [x.name]) : null;
  const owesTag = x => { const o = owes(x); return o ? `<span class="badge bad" title="${esc(o.who.join(', '))}">Owes Rp ${money(o.total)}</span> ` : ''; };
  // Owner 02/01/2027: a guest leaving today who never checked in (a paid no-show kept as a stay) is not told to the
  // housekeeping: the desk says whether the guest stayed (the check-in was forgotten: Out, the room is cleaned) or never came.
  const neverBtns = x => `<span class="badge unpaid" title="No check-in was ever made for this booking">Never checked in</span>
    <button type="button" class="ghost small" data-hk="out" data-forgot="1" data-id="${esc(x.bookId)}">Stayed · Out</button>
    <button type="button" class="primary small" data-hk="noshow" data-id="${esc(x.bookId)}">Never came</button>`;
  const markBtn = (x, type) => x.at && x.noshow
    ? `<span class="cidone">✓ Never came · ${hm(x.at)}${x.by ? ' · ' + esc(x.by) : ''}</span> <button type="button" class="tool" data-hk="noshow" data-id="${esc(x.bookId)}" data-undo="1">Undo</button>`
    : x.at
    ? `<span class="cidone">✓ ${type === 'in' ? 'In' : 'Out'} ${hm(x.at)}${x.by ? ' · ' + esc(x.by) : ''}</span> <button type="button" class="tool" data-hk="${type}" data-id="${esc(x.bookId)}" data-undo="1">Undo</button>`
    : type === 'out' && x.neverIn ? neverBtns(x)
    : `${type === 'out' ? owesTag(x) : ''}<button type="button" class="${type === 'out' ? 'primary' : 'ghost'} small" data-hk="${type}" data-id="${esc(x.bookId)}">${type === 'in' ? 'In' : 'Out'}</button>`;
  // Guests who stay: the cleaning of every 3 days is offered first (owner 24/11). The message leaves from the hostel's
  // own WhatsApp (wa.me link); the guest answers on his page (clean.html) or in WhatsApp, then the desk notes it.
  // Since 10/12 the question leaves by itself around 9:30 (WhatsApp API, 33.Housekeeping.gs): the button stays for the rest.
  const stays = hk.stays || [];
  const waText = (x, link) => `Hello ${x.name.split(' ')[0]}! 🐇 This is The Rabbit Tree. Today we can clean your room (${/[a-z]/i.test(String(x.unit)) ? x.unit : x.room}). Would you like that? Please tap to answer: ${link}`;
  const stayState = x => x.answer === 'yes' ? `<span class="cidone">✓ Yes, clean${x.answerBy === 'guest' ? ' · the guest answered' : x.answerBy ? ' · ' + esc(x.answerBy) : ''}</span>`
    : x.answer === 'no' ? `<span class="badge noshow">No cleaning${x.answerBy === 'guest' ? ' · the guest answered' : ''}</span>`
    : x.askedAt ? `<span class="muted">Asked ${hm(x.askedAt)}${x.askedBy ? ' · ' + esc(x.askedBy) : ''} · no answer yet</span>`
    : x.waFail ? `<span class="badge noshow" title="${esc(x.waFail)}">Automatic WhatsApp failed: send it by hand</span>` : '';
  const houseRow = x => `<li><div><b>${esc(x.name)}</b>${tag(x)} <span class="muted">· ${where(x)} · until ${day(x.departure)}</span></div>
    <span>${untilBtn(x)} <button type="button" class="ghost small" data-hk="out" data-id="${esc(x.bookId)}" data-early="1">Check out</button></span></li>`;
  // the other people checked in on the booking (owner 13/12: Nina with Natasha), shown on every line
  // owner 13/12: every name of a booking is a button: tap it to extend that person alone or change her room
  const nameBtn = (x, n, bold) => ci.exOff || x.house || (x.names || x.checkedIn || []).length < 2 ? (bold ? `<b>${esc(n)}</b>` : esc(n))
    : `<button type="button" class="linkname" style="background:none;border:0;padding:0;font:inherit;color:inherit;cursor:pointer;text-decoration:underline dotted;${bold ? 'font-weight:700' : ''}" data-mvname="${esc(n)}" data-mvb="${esc(x.bookId)}" title="Change room or extend for ${esc(n)} alone">${esc(n)}</button>`;
  const withNames = x => { const o = (x.names || []).filter(n => n && n.toLowerCase() !== String(x.name || '').toLowerCase()); return o.length ? ` <span class="muted">· with ${o.map(n => nameBtn(x, n)).join(', ')}</span>` : ''; };
  // An open "⋯" stays open when the screen is redrawn under it (a sync, the minute check); picking an action closes it.
  // Owner 27/12: "📞 Contact" in the "⋯" of every guest: the numbers known for the booking (each person checked in on his
  // phone, then Beds24's), each with WhatsApp and Call. Read from the sheet (CI_Guests column R) and Beds24.
  const contact = x => { const ps = (x && x.phones) || [];
    return ps.length ? `<div class="cicontact"><b>📞 Contact</b>${ps.map(p => `<div class="cicline"><span>${esc(p.label)}<br><b class="num">+${esc(p.number)}</b></span>
      <span><a class="ghost small" target="_blank" rel="noopener" href="https://wa.me/${encodeURIComponent(p.number)}">WhatsApp</a> <a class="ghost small" href="tel:+${encodeURIComponent(p.number)}">Call</a></span></div>`).join('')}</div>`
      : x && !x.house ? `<div class="cicontact muted">📞 No phone number known yet</div>` : ''; };
  // Owner 28/12: a name typed wrong is changed here, in Beds24, on the guest's Unpaid lines (room + bar: one bill) and
  // on the bar POS's open bill. Only for a guest with a Beds24 booking.
  const renBtn = x => x && !x.house && /^\d{5,12}$/.test(String(x.bookId || '')) ? `<button type="button" class="tool" data-rename="${esc(x.bookId)}" data-oldname="${esc(x.name || '')}">✏️ Change name</button>` : '';
  const more = (key, btns) => { const b = btns.filter(x => x && x.trim()).join(' ');
    return b ? `<details class="cimore" data-more="${esc(key)}" ${ci.moreOpen === key ? 'open' : ''}><summary aria-label="More actions" title="More actions">⋯</summary><div class="cimenu">${b}</div></details>` : ''; };
  const stayRow = x => x.house ? houseRow(x) : `<li><div>${nameBtn(x, x.name, true)}${withNames(x)} <span class="muted">· ${where(x)} · until ${day(x.departure)}${guestsNote(x)}</span>${exTags(x)}
      ${x.due ? ' <span class="badge">Cleaning day</span>' : ''} ${stayState(x)}
      ${ci.waSent === x.bookId ? `<div class="cinote">Did the message leave? <button type="button" class="primary small" data-wasent="${esc(x.bookId)}">Yes, sent</button>
        <button type="button" class="ghost small" data-wafail="1">No</button></div>` : ''}
      ${ci.waFail === x.bookId ? `<div class="cinote">WhatsApp Web is probably not connected on this computer. Open <b>web.whatsapp.com</b>, connect it with the hostel's phone (Linked devices), then tap WhatsApp again.</div>` : ''}</div>
    <span>${more('st' + x.bookId, [contact(x), renBtn(x)])} ${x.phones.length > 1 ? `<select class="tool" data-waphone="${esc(x.bookId)}">${x.phones.map(p => `<option value="${esc(p.number)}">${esc(p.label)}</option>`).join('')}</select> ` : ''}
      ${x.phones.length ? `<button type="button" class="${x.due && !x.askedAt && !x.answer ? 'primary' : 'ghost'} small" data-wa="${esc(x.bookId)}">WhatsApp</button>` : `<button type="button" class="ghost small" data-wanum="${esc(x.bookId)}">+ Number</button>`}
      ${exBtn(x)} ${mvBtn(x, Math.max((x.names || []).length, x.guests || 0))}
      ${x.answer ? `<button type="button" class="tool" data-clean="none" data-id="${esc(x.bookId)}">Undo</button>`
        : `<button type="button" class="ghost small" data-clean="yes" data-id="${esc(x.bookId)}">Yes</button> <button type="button" class="ghost small" data-clean="no" data-id="${esc(x.bookId)}">No</button>`}</span></li>`;
  const dueStays = stays.filter(x => !x.house && (x.due || x.askedAt || x.answer)), otherStays = stays.filter(x => !x.house && !(x.due || x.askedAt || x.answer));
  const guestStays = stays.filter(x => !x.house), houseArr = hk.arrivals.filter(x => x.house), houseStays = stays.filter(x => x.house);
  // Owner 15/12: the tab was hard to read. Only today's arrivals and departures stay open; every other list is a
  // title with its count, opened by a tap (remembered while the tab is used). "Open all" keeps them all open on
  // this computer. A list where something waits today says so beside its count.
  let openAll = false; try { openAll = localStorage.getItem('rt_ci_open_all') === '1'; } catch { /* private mode */ }
  ci.folds = ci.folds || {};
  const fold = (key, title, badge, hint, body, auto) => !body ? '' : `<details class="cifold" data-fold="${key}" ${(key in ci.folds ? ci.folds[key] : (openAll || !!auto)) ? 'open' : ''}>
    <summary><h3>${title}${badge || ''}</h3></summary>${hint ? `<p class="muted small">${hint}</p>` : ''}${body}</details>`;
  const count = (n, todo) => ` <span class="badge">${n}</span>${todo ? ` <span class="badge unpaid">${esc(todo)}</span>` : ''}`;
  const toAsk = dueStays.filter(x => x.due && !x.askedAt && !x.answer).length;
  const stayBody = guestStays.length ? `
    ${dueStays.length ? `<ul class="cilist">${dueStays.map(stayRow).join('')}</ul>` : `<p class="muted">${hk.dueKnown ? 'No room is due for its cleaning today.' : 'The housekeeping app has not said yet which rooms are due.'}</p>`}
    ${otherStays.length ? `<details ${ci.staysOpen !== false ? 'open' : ''} id="ciStays"><summary class="muted">Other guests staying · ${otherStays.length}</summary><ul class="cilist">${otherStays.map(stayRow).join('')}</ul></details>` : ''}` : '';
  const houseBody = houseArr.length || houseStays.length ? `
      <ul class="cilist">${houseArr.map(x => `<li><div><b>${esc(x.name)}</b>${tag(x)} <span class="muted">· ${where(x)} · arrived today · until ${day(x.departure)}</span></div>
        <span>${untilBtn(x)} ${markBtn(x, 'in')}</span></li>`).join('')}${houseStays.map(houseRow).join('')}</ul>` : '';
  const staying = fold('staying', 'Staying · room cleaning', count(guestStays.length, toAsk ? toAsk + ' to ask' : ''), 'Ask the guest before the cleaning of every 3 days.', stayBody)
    + fold('house', 'Volunteers and guests without a booking', count(houseArr.length + houseStays.length), 'Tap Check out when one leaves, any day: the housekeeping is told.', houseBody);
  const ex = ci.ex;
  const coolTag = roomId => { const c = cooling(roomId); return c === 'fan' ? ' <span class="badge noshow">🌀 fan only</span>' : c === 'ac' ? ' <span class="muted">· AC</span>' : ''; };
  const exSel = ex && ex.options && ex.options.choices.find(c => c.id === ex.choice);
  const exMove = exSel && exSel.kind === 'other_room';
  const exPanel = ex ? `<div class="ciex"><b>Extend · ${esc(ex.name)}</b> <span class="muted">· ${where(ex)} · leaving ${day(ex.departure)}</span>
      ${ex.done ? `<div class="cidone">✓ ${ex.done.live ? `Booked in Beds24 (booking ${esc(ex.done.bookId)})` : 'TEST MODE: nothing booked in Beds24'} ·
          ${esc(ex.done.room)}${ex.done.unit ? ' · ' + esc(ex.done.unit) : ''} · ${ex.done.nights} night${ex.done.nights > 1 ? 's' : ''} · until ${day(ex.done.departure)} · ${rp(ex.done.total)}
          ${ex.done.chargeWarning ? '<br><b>Check the price line of this booking in Beds24.</b>' : ''}</div>
        <button type="button" class="ghost small" data-exclose="1">Close</button>`
      : `${(ex.names || []).length > 1 ? `<div>Who? <button type="button" class="primary small">Everyone</button> ${ex.names.map(n => `<button type="button" class="ghost small" data-exone="${esc(n)}">${esc(n)} alone</button>`).join(' ')}</div>` : ''}
        <div>Nights: ${[1, 2, 3, 4, 5, 6, 7].map(n => `<button type="button" class="${ex.nights === n ? 'primary' : 'ghost'} small" data-exn="${n}">${n}</button>`).join(' ')}
          <button type="button" class="tool" data-exclose="1">Cancel</button></div>
        ${ex.busy && !ex.options ? '<p class="muted">Looking in Beds24…</p>' : ''}
        ${ex.options ? (ex.options.choices.length ? `<div>${ex.options.choices[0].kind === 'other_room' ? '<p class="cinote"><b>⚠️ The bed is taken for these nights: the guest must change room.</b> Free rooms:</p>' : ex.options.choices.length > 1 ? '<p class="muted">Same room first; the other free rooms below if the guests want to change.</p>' : ''}
            ${ex.options.choices.map(c => `<label class="exchoice"><input type="radio" name="exch" value="${esc(c.id)}" ${ex.choice === c.id ? 'checked' : ''}>
              <span><b>${c.kind === 'same' ? 'Same bed / room' + (c.unit ? ' (' + esc(c.unit) + ')' : '') : c.kind === 'same_room_other_bed' ? 'Same room, another bed (Beds24 chooses)' : esc(c.room)}</b>${coolTag(c.roomId)}
              · ${rp(c.total)} <span class="muted">(${rp(c.perNight)} / night, direct price)</span></span></label>`).join('')}
            <div class="muted">${day(ex.options.firstNight)} → ${day(ex.options.departure)} · a new booking in Beds24, Unpaid at the reception on its day</div>
            ${exMove ? `<p class="cinote"><b>⚠️ Room change: ${esc(ex.options.room)}${cooling(ex.options.roomId) === 'ac' ? ' (AC)' : ''} → ${esc(exSel.room)}${cooling(exSel.roomId) === 'fan' ? ' (FAN ONLY, no AC)' : cooling(exSel.roomId) === 'ac' ? ' (AC)' : ''}.</b> Tell the guest.</p>` : ''}
            <button type="button" class="primary small" data-exgo="1" ${ex.choice && !ex.busy ? '' : 'disabled'}>${ex.busy ? 'Booking…' : exMove ? 'Book the extension in ' + esc(exSel.room) : 'Book the extension'}</button></div>`
          : `<p>${ex.options.why === 'group' ? 'Several people on a dorm booking: extend in Beds24 (one booking per bed).' : ex.options.why === 'already' ? 'These nights are already booked for this guest in Beds24.' : 'No free bed for these nights: see Beds24.'}</p>`) : ''}`}
      ${ex.error ? `<p class="cinote">${esc(ex.error)}</p>` : ''}</div>` : '';
  const mv = ci.mv, mo = mv && mv.options;
  const mvSel = mo && mo.choices.find(c => c.id === mv.choice);
  const addDay = (ymd, n) => { const t = new Date(ymd + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const mvAll = mv && mv.pid === 'all';
  const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + rp(Math.abs(n));
  const mvDone = d => d.kind === 'booking_moved'
    ? `<div class="cidone">✓ ${d.live ? 'Done in Beds24' : 'TEST MODE: nothing changed in Beds24'} · ${esc(mv.name)} and the people of the booking → ${esc(d.room)}${d.unit ? ' · ' + esc(d.unit) : ''} · until ${day(d.departure)}
        ${d.shortened ? `<br>Booking ${esc(d.shortened)} now ends today (old room free tonight); new booking ${d.newBookId ? esc(d.newBookId) + ' ' : ''}from tonight in ${esc(d.room)}.` : '<br>The booking was moved as it is (no night before tonight).'}
        ${(d.movedIds || []).filter(x => x !== d.shortened).length && d.shortened ? ' Its extension moved too.' : ''}
        <br>${d.price === 'new' ? `New price: difference ${signed(d.diff)}.` : 'Same price: what is due stays where it was.'}
        ${d.live ? ' No new check-in.' : ''}
        ${d.chargeWarning ? '<br><b>The price line could not be written: add it in Beds24.</b>' : ''}</div>`
    : `<div class="cidone">✓ ${d.live ? `Booked in Beds24 (booking ${esc(d.bookId)})` : 'TEST MODE: nothing booked in Beds24'} ·
          ${esc(d.guest)} → ${esc(d.room)} · ${d.kind === 'extension_alone' ? 'from ' + day(d.firstNight) + ' · ' : ''}${d.nights} night${d.nights > 1 ? 's' : ''} · until ${day(d.departure)} · ${rp(d.total)}
          ${d.kind === 'extension_alone' ? `<br>${esc(d.guest)} stays with the booking until ${day(d.firstNight)}, then her own booking starts.` : ''}
          ${d.live ? '<br>Already checked in: no new check-in. Unpaid at the reception on the bill of ' + esc(d.guest) + '.' : ''}
          ${d.chargeWarning ? '<br><b>Check the price line of this booking in Beds24.</b>' : ''}
          ${d.live && d.othersAdults > 1 && !(mo && mo.endsToday) ? `<br>⚠️ The booking of ${esc(mv.name)} still counts ${d.othersAdults} adults in Beds24 for its nights: change the price there only if you agreed it.` : ''}</div>`;
  const whoRow = mo && !mo.endsToday || (mo && mo.people.length) ? `<div>1. Who? ${mo.people.map(p => `<button type="button" class="${mv.pid === p.pid ? 'primary' : 'ghost'} small" data-mvp="${esc(p.pid)}">${esc(p.name)}</button>`).join(' ')}
      ${mo.canAll ? `<button type="button" class="${mvAll ? 'primary' : 'ghost'} small" data-mvp="all">Everyone (the whole booking)</button>` : ''}</div>` : '';
  const roomRow = c => `<label class="exchoice"><input type="radio" name="mvch" value="${esc(c.id)}" ${mv.choice === c.id ? 'checked' : ''}>
      <span><b>${esc(c.room)}</b>${c.kind === 'same_type_other_room' ? ' <span class="muted">(another one)</span>' : c.kind === 'same_type' ? ' <span class="muted">(same type of room)</span>' : ''}${c.female ? ' <span class="badge">women only</span>' : ''}${c.dorm ? ' <span class="muted">· a bed in a dorm</span>' : ''}${coolTag(c.roomId)}
      · ${mvAll ? `new price ${rp(c.total)} <span class="muted">(${signed(c.diff)} vs now)</span>` : `${rp(c.total)} <span class="muted">(${rp(c.perNight)} / night, direct price)</span>`}</span></label>`;
  const mvOne = mo && mo.pid && !mvAll;
  const mvLater = mvOne && mo.firstNight > mo.today0;
  const mvPanel = mv ? `<div class="ciex"><b>Change room</b> <span class="muted">· booking of ${esc(mv.name)} · ${esc(mv.room)} · ${mo && mo.endsToday ? 'leaves <b>today</b>' : 'leaving ' + day(mo ? mo.stayDeparture : mv.departure)}</span>
      ${mv.done ? mvDone(mv.done) + '<button type="button" class="ghost small" data-mvclose="1">Close</button>'
      : `${mv.busy && !mo ? '<p class="muted">Looking…</p>' : ''}
        ${mo && mo.why === 'nobody' && !mo.canAll ? '<p>Nobody is checked in on this booking: do it in Beds24.</p>' : ''}
        ${mo && mo.why === 'over' ? '<p>This stay is over.</p>' : ''}
        ${mo && mo.why === 'use_extend' ? '<p>The stay ends today: for everyone, use <b>Extend</b> (it shows the other free rooms).</p>' : ''}
        ${mo && mo.why !== 'over' ? whoRow : ''}
        ${mo && mo.why === 'alone' ? `<p class="muted">${esc(mo.name || 'This person')} is alone on this booking: tap <b>Everyone</b> to change the room, or <b>Extend</b> for more nights.</p>` : ''}
        ${mvOne && (!mo.why || mo.why === 'full') ? `<div>2. From <input type="date" id="mvFirst" style="width:auto" value="${esc(mo.firstNight)}" min="${esc(mo.today0)}" max="${esc(mo.stayDeparture)}" ${mo.endsToday ? 'disabled' : ''}>
            until <input type="date" id="mvUntil" style="width:auto" value="${esc(mo.departure)}" min="${esc(addDay(mo.firstNight, 1))}" max="${esc(addDay(mo.firstNight, mo.maxNights || 30))}">
            <span class="muted">${mvLater ? `(not tonight: ${esc(mo.name)} stays where she is until ${day(mo.firstNight)}${mo.firstNight === mo.stayDeparture ? ', the end of the stay: an extension alone' : ''})` : '(from tonight)'}</span></div>` : ''}
        ${mo && mo.pid && mvAll && !mo.why ? `<div class="muted">2. The whole booking moves from tonight to ${day(mo.departure)} (${mo.nights} night${mo.nights > 1 ? 's' : ''}, ${mo.adults} adult${mo.adults > 1 ? 's' : ''}); the price of these nights is ${rp(mo.oldLeft)} now.</div>` : ''}
        ${mo && mo.pid && mo.why === 'full' ? '<p>No free room for these nights: see Beds24.</p>' : ''}
        ${mo && mo.pid && mo.choices.length ? `<div>3. Room: ${mo.choices.map(roomRow).join('')}
            ${mvAll && mvSel ? `<div>4. Price: <label class="exchoice"><input type="radio" name="mvprice" value="kept" ${mv.price !== 'new' ? 'checked' : ''}><span><b>Keep the same price</b> <span class="muted">(nothing changes on the bill)</span></span></label>
              <label class="exchoice"><input type="radio" name="mvprice" value="new" ${mv.price === 'new' ? 'checked' : ''}><span><b>New price of ${esc(mvSel.room)}</b> · ${rp(mvSel.total)} <span class="muted">(${signed(mvSel.diff)} on the booking)</span></span></label></div>`
              : !mvAll ? `<div class="muted">${esc(mo.name)} · ${day(mo.firstNight)} → ${day(mo.departure)} (${mo.nights} night${mo.nights > 1 ? 's' : ''}) · a new booking in Beds24 for this person, own bill, no new check-in; the other booking does not change</div>` : ''}
            <button type="button" class="primary small" data-mvgo="1" ${mv.choice && !mv.busy ? '' : 'disabled'}>${mv.busy ? 'Booking…' : mvSel ? (mvAll ? 'Move the whole booking to ' + esc(mvSel.room) : 'Move ' + esc(mo.name) + ' to ' + esc(mvSel.room) + (mvLater ? ' on ' + day(mo.firstNight) : ' tonight')) : 'Choose a room'}</button></div>` : ''}
        ${mv.busy && mo ? '<p class="muted">Looking for free rooms…</p>' : ''}
        <button type="button" class="tool" data-mvclose="1">Cancel</button>`}
      ${mv.error ? `<p class="cinote">${esc(mv.error)}</p>` : ''}</div>` : '';
  const outToday = id => { const x = hk.departures.find(k => k.bookId === id); return !!(x && x.at); };
  // Owner 15/12 ("C compacte"): arrivals on the left, departures on the right. One line per guest with its main
  // button; the rare actions (Extend, Change room, In…) are behind "⋯"; what is done goes grey to the bottom of
  // its column, and the title says "n to do · m done".
  const withIn = x => { const o = (x.names || []).filter(n => n && n.toLowerCase() !== String(x.name || '').toLowerCase()); return o.length ? `with ${o.map(n => nameBtn(x, n)).join(', ')} · ` : ''; };
  const blk = (cls, title, todo, done, hint, body) => `<section class="ciblk ${cls}"><header><span class="ico"></span><h3>${title}</h3>${todo + done ? `<span class="n">${todo} to do${done ? ` · ${done} done` : ''}</span>` : ''}</header>
    ${hint ? `<p class="hint">${hint}</p>` : ''}${body}</section>`;
  const twoParts = (rows, isDone, row, doneTitle) => { const a = rows.filter(x => !isDone(x)), z = rows.filter(isDone);
    return `<ul class="cilist">${a.map(row).join('')}${z.length ? `<li class="cidonehead">${doneTitle} · ${z.length}</li>${z.map(row).join('')}` : ''}</ul>`; };
  const depRow = x => `<li class="${x.at ? 'done' : ''}"><div>${nameBtn(x, x.name, true)}${tag(x)}<div class="cimeta">${withIn(x)}${where(x)}${guestsNote(x)}${exTags(x)}</div></div>
      <span>${more('dep' + x.bookId, [exBtn(x), x.at ? '' : mvBtn(x, (x.names || [x.name]).length, 1), x.at ? '' : untilBtn(x), contact(x), renBtn(x)])} ${markBtn(x, 'out')}</span></li>`;
  const outN = hk.departures.filter(x => x.at).length;
  const leaving = !ci.hk ? '' : blk('dep', 'Leaving today', hk.departures.length - outN, outN,
    hk.departures.length ? `Tap Out when the guest has left with the bags${hk.late ? ' · check-out time has passed' : ''}` : '',
    hk.departures.length ? twoParts(hk.departures, x => !!x.at, depRow, 'Left') : '<p class="muted">Nobody leaves today.</p>');
  // owner 14/12: a room change is one line, not a departure plus an arrival
  const changes = hk.changes || [];
  const toEmpty = changes.filter(x => x.oldBookId && !x.at).length;
  const changing = fold('changing', 'Changing room today', count(changes.length, toEmpty ? toEmpty + ' old room to empty' : ''), 'Already checked in: nothing to scan.', !changes.length ? '' : `
    <ul class="cilist">${changes.map(x => { const e = recent.find(r => r.bookId === x.bookId); if (e) shownEx.add(e); return `<li><div>${nameBtn(x, x.name, true)}${withNames(x)} <span class="muted">· ${x.fromRoom ? esc(x.fromRoom) + unitOf(x.fromUnit) + (x.person && x.fromName ? ' (with ' + esc(x.fromName) + ')' : '') + ' → ' : ''}<b>${where(x)}</b> · until ${day(x.departure)}${e ? ' · by ' + esc(e.by) + ' ' + hm(e.at) : ''}</span></div>
      <span>${x.oldBookId ? (x.at ? `<span class="cidone">✓ Old room empty ${hm(x.at)}${x.by ? ' · ' + esc(x.by) : ''}</span> <button type="button" class="tool" data-hk="out" data-id="${esc(x.oldBookId)}" data-undo="1">Undo</button>`
        : `<button type="button" class="primary small" data-hk="out" data-id="${esc(x.oldBookId)}">Old room empty</button>`) : ''}</span></li>`; }).join('')}</ul>`);
  // Arrivals: only people who still have something to do here. An extension or a room change is a new Beds24 booking
  // but not an arrival (shown on the person's line); a booking already Out today is not listed again.
  // …and a booking that arrived before today with everybody checked in has nothing left to do here (it is on its own line above)
  const onLine = id => stays.concat(hk.departures, changes).some(x => x.bookId === id);
  // No "Arrived yesterday" list (owner 14/12): a booking of yesterday is only shown while somebody still has to check in,
  // with a mention, among today's arrivals. Checked in, it is on its line above (Staying / Leaving today).
  const list = (ci.arrivals || []).filter(b => !(b.extensionOf && b.checkedIn.length) && !outToday(b.bookId)
    && !(b.arrival < ci.today && (b.checkedIn.length >= (b.guests || 1) || b.noShow)));
  const isIn = b => b.checkedIn.length >= (b.guests || 1); // everybody of the booking is checked in
  const left = b => Math.max(0, (b.guests || 1) - b.checkedIn.length); // people of the booking still to check in
  const arrRow = b => { const full = isIn(b), mk = inOf(b.bookId);
    const start = `<button type="button" class="${full ? 'ghost' : 'primary'} small" data-book="${esc(b.bookId)}">${b.checkedIn.length ? 'Add a person' : 'Start check-in'}</button>`;
    return `<li class="${full ? 'done' : ''}">
      <div><b>${esc(b.name)}</b>${b.noShow ? ' <span class="badge noshow">No-show</span>' : ''}${b.arrival < ci.today ? ` <span class="badge">Arrived ${day(b.arrival)} · ${b.checkedIn.length ? `${b.checkedIn.length} of ${b.guests || 1} checked in · ${left(b)} more to check in` : 'no check-in yet'}</span>` : ''}
        <div class="cimeta">${esc(b.room)} · ${day(b.arrival)} → ${day(b.departure)} · ${b.guests} guest${b.guests > 1 ? 's' : ''}${b.channel ? ' · ' + esc(b.channel) : ''}${mk && mk.at && !full ? ` · <span class="cidone">✓ In ${hm(mk.at)}</span>` : ''}</div>
        ${b.checkedIn.length ? `<div class="cidone">✓ Checked in: ${b.checkedIn.map(n => nameBtn(b, n)).join(', ')}</div>` : ''}</div>
      <span>${more('arr' + b.bookId, [b.arrival === ci.today ? mvBtn(b, 1) : '', mk ? markBtn(mk, 'in') : '', full ? start : '', contact(mk), renBtn(mk)])} ${full ? '' : start}</span>
    </li>`; };
  // Owner 15/12: "Arriving today" is today's bookings only. A booking of an earlier day that still has somebody to
  // check in is under its own title, folded; tomorrow's too.
  const arrToday = list.filter(b => b.arrival === ci.today), arrLate = list.filter(b => b.arrival < ci.today), arrNext = list.filter(b => b.arrival > ci.today);
  const inN = arrToday.filter(isIn).length;
  const arriving = !ci.arrivals ? '' : blk('arr', 'Arriving today', arrToday.length - inN, inN, '',
    arrToday.length ? twoParts(arrToday, isIn, arrRow, 'Checked in') : '<p class="muted">Nobody left to check in today.</p>');
  // owner 28/12: one badge = the people still to check in; once somebody of a booking is in, never "not done"
  const arrOther = fold('late', 'Arrived before today', (n => ` <span class="badge unpaid">${n} check-in${n > 1 ? 's' : ''} to do</span>`)(arrLate.reduce((t, b) => t + left(b), 0)), '', arrLate.length ? `<ul class="cilist">${arrLate.map(arrRow).join('')}</ul>` : '')
    + fold('tomorrow', 'Arriving tomorrow', count(arrNext.length), '', arrNext.length ? `<ul class="cilist">${arrNext.map(arrRow).join('')}</ul>` : '');
  const leavingHtml = leaving, changingHtml = changing, stayingHtml = staying; // drawn first: they mark the extensions they show
  const restEx = recent.filter(e => !shownEx.has(e));
  const exList = fold('ex', 'Other extensions and room changes · last 24 h', count(restEx.length) + (!restEx.length || ci.exRecent.live ? '' : ' <span class="badge noshow">Test mode</span>'), '', !restEx.length ? '' : `
    <ul class="cilist">${restEx.map(x => `<li><div><b>${esc(x.guest)}</b> <span class="muted">· ${esc(x.room)}${unitOf(x.unit)} · ${x.source === 'booking moved' ? `whole booking moved, until ${day(x.departure)} · ${x.total ? 'price ' + (x.total > 0 ? '+' : '−') + rp(Math.abs(x.total)) : 'same price'}` : `${x.source === 'room change' ? 'own booking ' + day(x.firstNight) + ' → ' + day(x.departure) : '+' + x.nights + ' night' + (x.nights > 1 ? 's' : '') + ' → until ' + day(x.departure)} · ${rp(x.total)}`}
      · ${x.source === 'guest QR' ? 'by the guest (phone)' : 'by ' + esc(x.by)} ${hm(x.at)}${x.bookId ? ' · booking ' + esc(x.bookId) : ''}</span></div></li>`).join('')}</ul>`);
  // Owner 26/12: the staff forget to tap Out. From 11:00 (check-out time, hostel time) every guest leaving today and
  // not marked Out gets a box at the top: already checked out (= Out) · still here (= Extend?) · not seen yet (= go to
  // the room and ask the guest to free it, or to extend).
  ci.coLateShown = coStage();
  const coTodo = ci.coLateShown && hk.today === hostelDay() ? hk.departures.filter(x => !x.at) : [];
  const coMore = x => {
    const wa = ci.coLateShown >= 2 && (x.phones || []).length ? `<p class="cowa">Still not sorted at 11:30: send the guest a message ${(x.phones || []).map(p => `<a class="ghost small" target="_blank" rel="noopener" href="${esc(coWa(x, p))}">💬 WhatsApp ${esc(p.label)}</a>`).join(' ')}</p>` : '';
    const room = !x.needed ? (ci.coLateShown >= 3 ? `<p class="muted">No one arrives on this bed today: nothing happens by itself. The room is cleaned once you tap <b>Already checked out</b>.</p>` : '')
      : ci.coLateShown >= 3 ? `<p class="coneed">🛏️ Someone arrives on this bed today: from 12:00 the housekeeping packs the guest's things and brings them to the reception, then cleans.</p>`
        : `<p class="coneed">🛏️ Someone arrives on this bed today: at 12:00 the housekeeping will pack the guest's things.</p>`;
    return wa + room;
  };
  ci.coSeen = ci.coSeen || {};
  const coPanel = !coTodo.length ? '' : `<div class="cinote cotodo"><b>⏰ Check-out time (${CHECKOUT_HM}) has passed · ${coTodo.length} guest${coTodo.length > 1 ? 's' : ''} not marked as left</b>
    <p class="muted">For each one: has the guest left?</p>
    <ul class="cilist">${coTodo.map(x => x.neverIn ? `<li><div><b>${esc(x.name)}</b> <span class="muted">· ${where(x)}</span>
      <p class="coneed">This guest never checked in. Did the guest come? <b>Never came</b>: nothing to clean, nobody to wake up. <b>Stayed · Out</b>: the check-in was forgotten, the room is cleaned.</p></div>
      <span class="cochoice">${neverBtns(x)}</span></li>` : `<li><div><b>${esc(x.name)}</b>${tag(x)} <span class="muted">· ${where(x)}</span>${owes(x) ? ' ' + owesTag(x) : ''}
      ${coMore(x)}
      ${ci.coSeen[x.bookId] ? `<p class="cogo">🚪 Please go to <b>${where(x)}</b> and ask the guest to free the room (check-out was at ${CHECKOUT_HM}), or to extend the stay. Then tap <b>Already checked out</b> or <b>Still here · Extend?</b></p>` : ''}</div>
      <span class="cochoice"><button type="button" class="primary small" data-hk="out" data-id="${esc(x.bookId)}">Already checked out</button>
        ${x.house || ci.exOff ? '' : `<button type="button" class="ghost small" data-ex="${esc(x.bookId)}">Still here · Extend?</button>`}
        ${ci.coSeen[x.bookId] ? '' : `<button type="button" class="ghost small" data-cosee="${esc(x.bookId)}">Not seen the guest yet</button>`}</span></li>`).join('')}</ul></div>`;
  // Owner 02/01/2027: a check-out nobody tapped stays here the days after, until it is done.
  const forgot = hk.forgotten || [];
  const forgotPanel = !forgot.length ? '' : `<div class="cinote cotodo coforgot"><b>⚠ Check-out forgotten · ${forgot.length} guest${forgot.length > 1 ? 's' : ''}</b>
    <p class="muted">The departure day has passed and nobody tapped Out. It counts as a forgotten check-out for the reception.</p>
    <ul class="cilist">${forgot.map(x => `<li><div><b>${esc(x.name)}</b> <span class="muted">· ${esc(x.room)} · should have left ${day(x.departure)}</span>${owes(x) ? ' ' + owesTag(x) : ''}
      <p class="muted">Still here? Make the stay longer in Beds24: this line goes away by itself.</p></div>
      <span class="cochoice"><button type="button" class="primary small" data-lateout="${esc(x.bookId)}">The guest left · Out</button></span></li>`).join('')}</ul></div>`;
  const rbList = (ci.rb && ci.rb.list) || [], rbTodo = rbList.filter(x => x.todo);
  const RBK = { tree_house: 'Tree House', flying_boat: 'Flying Boat', bird_nest: 'Bird Nest', monk: 'Monk', twin: 'Twin' };
  const rbStatus = x => x.status === 'failed' ? `<span class="badge noshow" title="${esc(x.detail)}">not delivered</span>`
    : x.answer ? `<b>${esc(x.label)}</b>${x.doneBy ? ` <span class="cidone">✓ done by ${esc(x.doneBy)}</span>` : ''}` : '<span class="muted">sent, no answer yet</span>';
  const rbPanel = !rbTodo.length ? '' : `<div class="cinote rbtodo"><b>WhatsApp room message · the guest answered:</b>
    <ul class="cilist">${rbTodo.map(x => `<li><div><b>${esc(x.guest)}</b> <span class="muted">· ${esc(x.room)}</span> — ${esc(x.label)}
      ${/^(ac|tree)$/.test(x.answer) ? `<ol class="rbsteps"><li>Change room (in this tab) when the guest comes.</li><li>Help with the bags and <b>walk the guest to the new bed</b>: they may not know where it is.</li><li>Then ask the guest: <i>“Is everything OK with your new bed?”</i></li></ol>` : ''}</div>
      <span><button type="button" class="primary small" data-rbdone="${x.row}" title="The guest is moved (Change room) or shown the room">${/^(ac|tree)$/.test(x.answer) ? 'Done, the guest is happy' : 'Done'}</button></span></li>`).join('')}</ul></div>`;
  const rbFold = ci.rbOff || !rbList.length ? '' : fold('rb', 'WhatsApp room messages · last 3 days', count(rbList.length) + (ci.rb.live ? '' : ' <span class="badge noshow">Test mode</span>'),
    'Sent by itself ~20 min after the check-in (Monk, Twin, Tree House, Flying Boat, Bird Nest). The texts are in the sheet, tab RB_Texts.',
    `<ul class="cilist">${rbList.map(x => `<li><div><b>${esc(x.guest)}</b> <span class="muted">· ${esc(RBK[x.kind] || x.room)} · ${hm(x.at)}</span> — ${rbStatus(x)}</div></li>`).join('')}</ul>`);
  const staffHtml = ci.stOff || ci.errCode === 'no_session' ? '' : fold('staff', 'Staff phones', ci.st ? count(ci.st.phones.length) : '',
    'Staff order at the bar with their phone, on their own bill (paid from the salary at the end of the month, or cash).', staffPart(ci), ci.stCode || ci.stError || ci.stDone);
  root.innerHTML = `<section class="card ci">
    <div class="cihead"><h2>Check-in</h2>
      <span class="citools"><button type="button" class="tool" id="ciOpenAll" title="Show every list open, or only their titles">${openAll ? 'Fold the lists' : 'Open all the lists'}</button>
        <a class="tool" href="checkin-qr.html" target="_blank" rel="noopener">Print the desk QR code</a></span></div>
    <p class="muted">Pick the booking, then ask the guest to scan the QR code on the desk <b>with the phone camera</b>. Each person of the booking scans with their own phone.</p>
    ${ci.loading ? '<p class="muted">Loading the arrivals from Beds24…</p>' : ''}
    ${ci.errCode === 'no_session' ? `<p class="cinote">The connection to the sheet has ended on this computer. <button type="button" class="primary small" id="ciRelog">Log in again</button></p>`
      : `${ci.error ? `<p class="cinote">${esc(ci.error)} <button type="button" class="ghost small" id="ciRetry">Try again</button></p>` : ''}
    ${ci.hkError && ci.hkError !== 'off' ? `<p class="cinote">In / Out: ${esc(ci.hkError)}</p>` : ''}`}
    ${exPanel}
    ${mvPanel}
    ${coPanel}${forgotPanel}
    ${rbPanel}
    <div class="citoday">${arriving}${leavingHtml}</div>
    <p class="cilabel">Other lists · tap to open</p>
    <div class="cifolds">
    ${arrOther}
    ${changingHtml}
    ${stayingHtml}
    ${exList}
    ${rbFold}
    ${staffHtml}
    <details class="cifold" data-fold="walk" ${('walk' in ci.folds ? ci.folds.walk : (openAll || !!ci.wkKind || !!ci.walkin)) ? 'open' : ''}><summary><h3>Guest without a booking in the list · volunteer</h3></summary>
    <form id="ciWalk" class="ciwalk">
      <select id="ciKind" aria-label="Who">
        <option value="" ${!ci.wkKind ? 'selected' : ''}>Walk-in guest (booking made in Beds24)</option>
        <option value="volunteer" ${ci.wkKind === 'volunteer' ? 'selected' : ''}>Volunteer (sleeps in the volunteer centre)</option>
        <option value="other" ${ci.wkKind === 'other' ? 'selected' : ''}>Other guest with no Beds24 booking</option></select>
      <input type="text" id="ciName" placeholder="Name" maxlength="60" value="${esc(ci.walkin)}">
      ${ci.wkKind ? `<input type="text" id="ciPlace" placeholder="${ci.wkKind === 'volunteer' ? 'Volunteer centre' : 'Where (room, tent…)'}" maxlength="60" value="${esc(ci.wkPlace || '')}">
        <label class="muted">Last day <input type="date" id="ciUntil" min="${esc(ci.today || '')}" value="${esc(ci.wkUntil || '')}" required></label>` : ''}
      <button type="submit" class="ghost">Start check-in</button></form>
    ${ci.wkKind ? '<p class="muted">Not in Beds24: the check-in, the guest list (own bill) and the housekeeping (In / Out) know this person until the last day. Tap Check out when the person leaves, even earlier.</p>' : ''}
    </details>
    </div>
  </section>`;
  root.querySelectorAll('[data-cosee]').forEach(b => b.onclick = () => { ci.coSeen[b.dataset.cosee] = true; rerender(); });
  root.querySelectorAll('[data-rbdone]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { await call('rb_done', { row: Number(b.dataset.rbdone) }); } catch (e) { alert(e.message); }
    ci.rb = null; rerender();
  });
  // Extend (34.Extend.gs)
  const exOpts = async n => {
    const e = ci.ex; e.nights = n; e.options = null; e.choice = ''; e.error = ''; e.busy = true; rerender();
    try {
      const r = await call('ex_options', { bookId: e.bookId, nights: n });
      if (ci.ex !== e || e.nights !== n) return;
      e.options = r.options; e.choice = r.options.choices.length && r.options.choices[0].kind !== 'other_room' ? r.options.choices[0].id : ''; // another room is chosen by hand
    } catch (err) { e.error = err.message; }
    e.busy = false; rerender();
  };
  root.querySelectorAll('[data-ex]').forEach(b => b.onclick = () => {
    const x = stays.concat(hk.departures).find(s => s.bookId === b.dataset.ex);
    ci.mv = null;
    ci.ex = { bookId: x.bookId, name: x.name, names: x.names || [], room: x.room, unit: x.unit, departure: x.departure, nights: 0, options: null, choice: '', busy: false, error: '', rid: '' };
    rerender(); root.querySelector('.ciex')?.scrollIntoView({ block: 'nearest' });
  });
  root.querySelectorAll('[data-exn]').forEach(b => b.onclick = () => { if (!ci.ex.busy || !ci.ex.options) exOpts(Number(b.dataset.exn)); });
  root.querySelectorAll('[data-exclose]').forEach(b => b.onclick = () => { ci.ex = null; rerender(); });
  root.querySelectorAll('input[name=exch]').forEach(r => r.onchange = () => { ci.ex.choice = r.value; rerender(); });
  const exGo = root.querySelector('[data-exgo]');
  if (exGo) exGo.onclick = async () => {
    const e = ci.ex, c = e.options.choices.find(x => x.id === e.choice);
    if (!c || !confirm(`Book ${e.nights} more night${e.nights > 1 ? 's' : ''} for ${e.name}: ${c.kind === 'other_room' ? `ROOM CHANGE to ${c.room}${cooling(c.roomId) === 'fan' ? ' (fan only, no AC)' : ''}` : e.room}, ${rp(c.total)}?`)) return;
    e.busy = true; e.error = ''; e.rid = e.rid || (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)); rerender();
    try { const r = await call('ex_book', { bookId: e.bookId, nights: e.nights, choice: c.id, rid: e.rid }); e.done = r.booked; e.rid = ''; ci.exRecent = null; ci.hk = null; ci.arrivals = null; ci.fresh = true; }
    catch (err) { e.error = err.message; if (!err.network) e.rid = ''; }
    e.busy = false; rerender();
  };
  // Change room, one person (34.Extend.gs)
  const mvOpts = async pid => {
    const m = ci.mv; m.pid = pid || ''; m.choice = ''; m.price = 'kept'; m.error = ''; m.busy = true; if (pid && m.options) m.options = Object.assign({}, m.options, { choices: [], pid: '' }); rerender();
    try {
      const r = await call('ex_move_options', { bookId: m.bookId, pid: m.pid, until: m.pid === 'all' ? '' : (m.until || ''), first: m.pid === 'all' ? '' : (m.first || '') });
      if (ci.mv !== m || m.pid !== (pid || '')) return;
      m.options = r.options; m.options.today0 = ci.today || (ci.hk && ci.hk.today) || new Date().toLocaleDateString('en-CA');
      // opened by tapping a name: pick that person (extend alone by default, when the stay goes on after tonight)
      if (!pid && m.wantName) {
        const want = m.wantName.toLowerCase(); m.wantName = '';
        const p = (r.options.people || []).find(x => x.name.toLowerCase() === want);
        if (p) { m.busy = false; return mvOpts(p.pid); }
        m.error = 'This person is not on the check-in of this booking: use Everyone, or check her in first.';
      }
    } catch (err) { m.error = err.code === 'unknown_action' ? 'Not installed on the server yet (34.Extend.gs): change the room in Beds24 for now.' : err.message; }
    m.busy = false; rerender();
  };
  // first: the first night in the new room ('' = tonight; the day the stay ends = an extension for that person alone)
  const mvOpen = (id, who, first) => {
    const x = stays.find(s => s.bookId === id) || hk.departures.find(s => s.bookId === id) || changes.find(s => s.bookId === id) || (ci.arrivals || []).find(s => s.bookId === id);
    if (!x) return;
    ci.ex = null;
    ci.mv = { bookId: x.bookId, name: x.name, room: x.room, departure: x.departure, pid: '', options: null, choice: '', busy: false, error: '', rid: '', wantName: who || '', first: first || '', until: '' };
    mvOpts(''); root.querySelector('.ciex')?.scrollIntoView({ block: 'nearest' });
  };
  root.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => mvOpen(b.dataset.mv));
  root.querySelectorAll('[data-mvname]').forEach(b => b.onclick = () => mvOpen(b.dataset.mvb, b.dataset.mvname));
  root.querySelectorAll('[data-exone]').forEach(b => b.onclick = () => { const e = ci.ex; mvOpen(e.bookId, b.dataset.exone, e.departure); });
  const mvF = root.querySelector('#mvFirst');
  if (mvF) mvF.onchange = () => { if (!mvF.value || ci.mv.busy) return; ci.mv.first = mvF.value; ci.mv.until = ''; mvOpts(ci.mv.pid); };
  root.querySelectorAll('[data-mvp]').forEach(b => b.onclick = () => { if (!ci.mv.busy) mvOpts(b.dataset.mvp); });
  const mvU = root.querySelector('#mvUntil');
  if (mvU) mvU.onchange = () => { if (!mvU.value || ci.mv.busy) return; ci.mv.until = mvU.value; mvOpts(ci.mv.pid); };
  root.querySelectorAll('[data-mvclose]').forEach(b => b.onclick = () => { ci.mv = null; rerender(); });
  root.querySelectorAll('input[name=mvch]').forEach(r => r.onchange = () => { ci.mv.choice = r.value; rerender(); });
  root.querySelectorAll('input[name=mvprice]').forEach(r => r.onchange = () => { ci.mv.price = r.value; rerender(); });
  const mvGo = root.querySelector('[data-mvgo]');
  if (mvGo) mvGo.onclick = async () => {
    const m = ci.mv, o = m.options, c = o.choices.find(x => x.id === m.choice);
    const fan = cooling(c.roomId) === 'fan' ? ' (fan only, no AC)' : '';
    const q = m.pid === 'all'
      ? `Move the WHOLE booking of ${m.name} to ${c.room}${fan} in Beds24, until ${day(o.departure)}, ${m.price === 'new' ? `new price (${signed(c.diff)} on the booking)` : 'same price'}?`
      : o.firstNight > o.today0 ? `Move ${o.name} to ${c.room}${fan} on ${day(o.firstNight)} (NOT tonight), until ${day(o.departure)} (${o.nights} night${o.nights > 1 ? 's' : ''}), ${rp(c.total)} on ${o.name}'s own bill? Until ${day(o.firstNight)} she stays where she is.`
      : `Move ${o.name} to ${c.room}${fan} from tonight until ${day(o.departure)} (${o.nights} night${o.nights > 1 ? 's' : ''}), ${rp(c.total)} on ${o.name}'s own bill?`;
    if (!c || !confirm(q)) return;
    m.busy = true; m.error = ''; m.rid = m.rid || (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)); rerender();
    try { const r = await call('ex_move', { bookId: m.bookId, pid: m.pid, until: m.pid === 'all' ? '' : o.departure, first: m.pid === 'all' ? '' : o.firstNight, choice: c.id, price: m.price === 'new' ? 'new' : 'kept', rid: m.rid }); m.done = r.moved; m.rid = ''; ci.exRecent = null; ci.hk = null; ci.arrivals = null; ci.fresh = true; }
    catch (err) { m.error = err.message; if (!err.network) m.rid = ''; }
    m.busy = false; rerender();
  };
  const sd = root.querySelector('#ciStays'); if (sd) sd.ontoggle = () => { ci.staysOpen = sd.open; };
  root.querySelectorAll('details[data-fold]').forEach(d => { d.ontoggle = () => { ci.folds[d.dataset.fold] = d.open; }; });
  // "⋯" of a line: one open at a time, closed by a tap anywhere else
  root.querySelectorAll('details.cimore').forEach(d => {
    d.ontoggle = () => {
      if (!d.isConnected) return;   // redrawn meanwhile: its late event must not close the one now on the screen
      if (d.open) { ci.moreOpen = d.dataset.more; root.querySelectorAll('details.cimore[open]').forEach(o => { if (o !== d) o.open = false; }); }
      else if (ci.moreOpen === d.dataset.more) ci.moreOpen = null;
    };
    d.querySelectorAll('.cimenu button').forEach(b => b.addEventListener('click', () => { ci.moreOpen = null; }, true));
  });
  if (!ci.menuClose) { ci.menuClose = true; document.addEventListener('click', e => { if (!(e.target.closest && e.target.closest('details.cimore'))) document.querySelectorAll('.ci details.cimore[open]').forEach(o => { o.open = false; }); }); }
  const oa = root.querySelector('#ciOpenAll');
  if (oa) oa.onclick = () => { try { localStorage.setItem('rt_ci_open_all', openAll ? '0' : '1'); } catch { /* private mode */ } ci.folds = {}; rerender(); };
  const hkCall = async (action, body) => { try { ci.hk = await call(action, body); ci.hkError = ''; } catch (e) { ci.hkError = e.message; } rerender(); };
  root.querySelectorAll('[data-wa]').forEach(b => b.onclick = async () => {
    const x = stays.find(s => s.bookId === b.dataset.wa);
    const sel = root.querySelector(`[data-waphone="${CSS.escape(x.bookId)}"]`);
    const number = (ci.waNum && ci.waNum[x.bookId]) || (sel ? sel.value : x.phones[0].number);
    b.disabled = true;
    try {
      const a = await call('hk_ask', { bookId: x.bookId });
      const link = new URL(`clean.html#b=${encodeURIComponent(a.bookId)}&d=${a.day}&t=${a.t}`, location.href).href;
      window.open(`https://wa.me/${number}?text=${encodeURIComponent(waText(x, link))}`, 'rabbitwhatsapp');
      ci.waSent = x.bookId; ci.waFail = null; ci.hkError = '';
    } catch (e) { ci.hkError = e.message; }
    rerender();
  });
  root.querySelectorAll('[data-wasent]').forEach(b => b.onclick = () => { const id = b.dataset.wasent; ci.waSent = null; hkCall('hk_asked', { bookId: id }); });
  root.querySelectorAll('[data-wafail]').forEach(b => b.onclick = () => { ci.waFail = ci.waSent; ci.waSent = null; rerender(); });
  root.querySelectorAll('[data-wanum]').forEach(b => b.onclick = () => {
    const v = prompt('WhatsApp number of the guest, with the country code (for example +33 6 12 34 56 78):', '');
    const d = String(v || '').replace(/[^0-9]/g, '').replace(/^00/, '');
    if (d.length < 8) return;
    const x = stays.find(s => s.bookId === b.dataset.wanum);
    x.phones = [{ label: 'typed', number: d }]; (ci.waNum = ci.waNum || {})[x.bookId] = d;
    rerender();
  });
  root.querySelectorAll('[data-clean]').forEach(b => b.onclick = () => { b.disabled = true; hkCall('hk_clean', { bookId: b.dataset.id, answer: b.dataset.clean }); });
  root.querySelectorAll('[data-until]').forEach(b => b.onclick = async () => {
    const v = prompt('New last day (the day the person leaves), as year-month-day, for example 2026-12-24:', b.dataset.dep || '');
    if (!v) return;
    b.disabled = true;
    try { await call('ci_house_until', { bookId: b.dataset.until, until: v.trim() }); ci.hk = await call('hk_day'); ci.hkError = ''; } catch (e) { ci.hkError = e.message; }
    rerender();
  });
  root.querySelectorAll('[data-hk]').forEach(b => b.onclick = async () => {
    const type = b.dataset.hk, undo = !!b.dataset.undo;
    if (undo && !confirm(`Undo this ${type === 'in' ? 'In' : type === 'noshow' ? '"Never came"' : 'Out'}?`)) return;
    if (type === 'noshow' && !undo && !confirm('This guest never came?\n\nThe housekeeping is not asked to clean the room or to knock. Nothing changes in Beds24 or in the bills.')) return;
    if (b.dataset.forgot && !confirm('The guest stayed and the check-in was forgotten?\n\nOut: the housekeeping cleans the room.')) return;
    if (type === 'out' && !undo) {
      const x = [...(hk.departures || []), ...(hk.stays || [])].find(y => y.bookId === b.dataset.id);
      const o = x && owes(x);
      if (o && !confirm(`⚠ ${o.who.join(', ')} still owe${o.who.length > 1 ? '' : 's'} Rp ${money(o.total)} (${o.count} item${o.count > 1 ? 's' : ''}).\n\nCollect it first in Guest bills.\n\nCheck out anyway?`)) return;
    }
    if (b.dataset.early && !confirm('Check out now? The last day becomes today and the housekeeping is told to clean.')) return;
    b.disabled = true;
    try { ci.hk = await call('hk_mark', { bookId: b.dataset.id, type, undo }); ci.hkError = ''; } catch (e) { ci.hkError = e.message; }
    rerender();
  });
  root.querySelectorAll('[data-lateout]').forEach(b => b.onclick = async () => {
    const x = (hk.forgotten || []).find(y => y.bookId === b.dataset.lateout), o = x && owes(x);
    if (!confirm(`${o ? `⚠ ${o.who.join(', ')} still owe${o.who.length > 1 ? '' : 's'} Rp ${money(o.total)} (${o.count} item${o.count > 1 ? 's' : ''}).\n\nCollect it first in Guest bills.\n\n` : ''}${x ? x.name : 'This guest'} has left? Check out now?`)) return;
    b.disabled = true;
    try { ci.hk = await call('hk_late_out', { bookId: b.dataset.lateout }); ci.hkError = ''; } catch (e) { ci.hkError = e.message; }
    rerender();
  });
  root.querySelectorAll('[data-rename]').forEach(b => b.onclick = async () => {
    const old = b.dataset.oldname, to = (prompt(`New name for ${old}, as on the passport.\n\nIt changes in Beds24, on this guest's bills (room and bar) and on the open bar bill.`, old) || '').replace(/\s+/g, ' ').trim();
    if (!to || to === old) return;
    b.disabled = true;
    try {
      const r = await call('hk_rename', { bookId: b.dataset.rename, name: to });
      ci.hk = r; ci.hkError = ''; ci.arrivals = null; ci.moreOpen = '';
      const n = r.renamed ? r.renamed.lines : 0;
      alert(`✓ ${old} → ${to}\n\nChanged in Beds24` + (n ? ` and on ${n} line${n > 1 ? 's' : ''} still to pay (Guest bills).` : '.') + ' The bar POS takes the new name within 5 minutes.');
    } catch (e) { alert(e.message); b.disabled = false; }
    rerender();
  });
  const rt = root.querySelector('#ciRetry'); if (rt) rt.onclick = () => { ci.error = ''; ci.hkError = ''; ci.hk = null; rerender(); };
  // Same as "Log in again to send" (app.js): the person types the password, a new session follows.
  const rl = root.querySelector('#ciRelog');
  if (rl) rl.onclick = async () => {
    const ui = d.ui, who = ui.user || d.user;
    await logout(who); ui.user = null; ui.pickedUser = who.username; ui.typedUser = false;
    ui.notice = 'Type your password to connect this computer to the sheet again.';
    Object.assign(ci, { token: null, errCode: '', error: '' });
    if (d.render) d.render(); else location.reload();
  };
  const start = async (body, btn) => {
    if (btn) btn.disabled = true;
    try {
      let r;
      try { r = await call('ci_open', body); } catch (e) {
        if (e.code !== 'desk_busy' || !confirm(e.message + '.\n\nClose it and start this one?')) throw e;
        r = await call('ci_open', { ...body, replace: true });
      }
      if (body.kind && r.session.kind !== body.kind) { // the server is not updated yet (owner 01/12): never a volunteer without a last day
        try { await call('ci_cancel', { sid: r.session.sid }); } catch { /* closed anyway */ }
        throw new Error((body.kind === 'staff' ? 'Staff phones' : 'Volunteers') + ' are not ready yet on the server (it must be updated). Please ask Seb.');
      }
      ci.sid = r.session.sid; ci.session = r.session; ci.people = []; ci.photos = {}; ci.walkin = ''; ci.wkKind = ''; ci.wkPlace = ''; ci.wkUntil = ''; ci.hk = null;
      if (body.kind === 'staff') { ci.st = null; ci.stPick = ''; ci.stNew = ''; }
      rerender();
    } catch (e) { ci.error = e.message; rerender(); }
  };
  ciStart.set(ci, start);
  bindStaff(root, ci, call, rerender);
  root.querySelectorAll('[data-book]').forEach(b => b.onclick = () => {
    const x = list.find(a => a.bookId === b.dataset.book);
    start({ bookId: x.bookId, name: x.name, room: x.room, arrival: x.arrival, departure: x.departure, guests: x.guests }, b);
  });
  const nm = root.querySelector('#ciName');
  nm.oninput = () => { ci.walkin = nm.value; };
  const kd = root.querySelector('#ciKind'), pl = root.querySelector('#ciPlace'), un = root.querySelector('#ciUntil');
  kd.onchange = () => { ci.wkKind = kd.value; rerender(); };
  if (pl) pl.oninput = () => { ci.wkPlace = pl.value; };
  if (un) un.oninput = () => { ci.wkUntil = un.value; };
  root.querySelector('#ciWalk').onsubmit = e => {
    e.preventDefault();
    const name = nm.value.trim();
    if (!name) return;
    if (!ci.wkKind) return start({ name }, e.submitter);
    start({ name, kind: ci.wkKind, place: (ci.wkPlace || '').trim(), until: ci.wkUntil }, e.submitter);
  };
}

// Owner 19/12: at the check-in of a Tree House / Flying Boat guest, the desk sees what to offer (the beds really free).
function rbOfferHtml(ci) {
  const o = ci.rbOffer;
  if (!o || !o.show) return '';
  const ac = o.ac.length, list = a => a.join(', ');
  const show = (o.tree ? ['Tree House'] : []).concat(o.ac).concat(o.women || []);
  return `<div class="cinote rboffer"><b>🗣️ Tell the guest now — ${esc(o.room)} is a fan room:</b>
    <ul>
      ${o.kind === 'flying_boat' ? `<li>The Flying Boat is <b>lively</b>: right in the heart of the hostel, they will hear its life, especially in the evening. If they prefer quiet nights, they can ask to change room.</li>` : ''}
      ${o.tree ? `<li>A <b>Tree House</b> bed is free for the whole stay — <b>quieter</b>, away from the buzz (also a fan room, same price): offer to move there.</li>` : ''}
      ${ac ? `<li>Their bed has a <b>fan</b>. An <b>AC bed</b> is possible for <b>${rp(o.price)} more per night</b> (free now: ${esc(list(o.ac))}).</li>` : (o.women || []).length ? '' : '<li>Their bed has a fan (no AC bed free for these nights).</li>'}
      ${(o.women || []).length ? `<li>For a woman: a bed in the <b>women-only dorm</b> (AC) is <b>${rp(o.womenPrice)} more per night</b> (free now: ${esc(list(o.women))}).</li>` : ''}
      ${show.length ? `<li>Ask the volunteer to <b>show them ${esc(list(show))}</b> during the tour.</li>` : ''}
    </ul>
    ${ci.rbTold ? '<span class="cidone">✓ Told the guest</span>' : '<button type="button" class="ghost small" id="rbTold">Done, I told the guest</button>'}</div>`;
}

function renderSession(root, d, ci, call, rerender) {
  const s = ci.session || {};
  if (s.bookId && /^\d+$/.test(String(s.bookId)) && ci.rbOfferFor !== s.bookId) {
    ci.rbOfferFor = s.bookId; ci.rbOffer = null; ci.rbTold = false;
    call('rb_desk_offer', { bookId: s.bookId }).then(r => { if (ci.rbOfferFor === s.bookId) { ci.rbOffer = r; rerender(); } }).catch(() => { /* not on the server yet: nothing shown */ });
  }
  const ready = ci.people.filter(p => p.status === 'ready');
  const staff = s.kind === 'staff', idLabel = staff ? 'ID card (optional)' : 'Passport';
  root.innerHTML = `<section class="card ci">
    <div class="cihead"><h2>Check-in · ${esc(s.name)}</h2><span class="citools"><button type="button" class="tool" id="ciCancel">Cancel</button></span></div>
    <p class="muted">${esc(s.room || '')}${s.arrival ? ` · ${day(s.arrival)} → ${day(s.departure)}` : ''}${s.guests ? ` · ${s.guests} guest${s.guests > 1 ? 's' : ''}` : ''}</p>
    ${staff ? '<p class="muted">Staff phone: only the name is needed. The phone orders at the bar on this bill; a phone checked in before for this person stops.</p>' : ''}
    ${rbOfferHtml(ci)}
    <div class="ciscan">📷 Ask ${staff ? 'the staff member' : s.guests > 1 ? 'each guest' : 'the guest'} to scan the QR code on the desk <b>with the phone camera</b> (not from WhatsApp or Instagram).</div>
    ${ci.state && ci.state !== 'open' ? `<p class="cinote">This check-in is ${esc(ci.state)}.</p>` : ''}
    ${ci.error ? `<p class="cinote">${esc(ci.error)}</p>` : ''}
    <ul class="cipeople">${ci.people.length ? ci.people.map(p => {
      const [label, tone] = STATUS[p.status] || [p.status, 'wait'];
      return `<li><div class="ciphoto">${ci.photos[p.pid] ? `<a href="${ci.photos[p.pid]}" target="_blank" rel="noopener"><img src="${ci.photos[p.pid]}" alt="${idLabel} of ${esc(p.name)}"></a>` : p.photo ? '<span class="muted">Loading the photo…</span>' : `<span class="muted">${staff ? 'No ID photo (optional)' : 'No photo yet'}</span>`}</div>
        <div class="ciwho"><b>${esc(p.name || 'Name not chosen yet')}</b>${p.who === 'other' && p.name ? ' <span class="muted">(another person)</span>' : ''}
          <div>WhatsApp: <b class="num">${p.whatsapp ? '+' + esc(p.whatsapp) : '—'}</b></div>
          ${ci.groupStep ? `<div data-group="${p.group ? 'opened' : 'no'}">WhatsApp group: ${p.group ? '<b>invitation opened ✓</b>' : '<b class="cinote" style="display:inline;padding:1px 6px">invitation not opened</b>'}</div>` : ''}
          <div>${idLabel}: <b class="num">${esc(p.passport || '—')}</b> <button type="button" class="tool" data-fix="${esc(p.pid)}" title="Compare with the photo and correct">Correct</button></div>
          <span class="state ${tone}">${label}</span>
          <button type="button" class="ghost small" data-remove="${esc(p.pid)}">Remove</button></div></li>`;
    }).join('') : '<li class="muted">Waiting for the first phone…</li>'}</ul>
    <button type="button" class="primary wide" id="ciValidate" ${ready.length ? '' : 'disabled'}>Check in ${ready.length ? ready.map(p => esc(p.name)).join(', ') : ''}</button>
    <p class="muted small">${staff ? 'Check that it is the right person.' : 'Check that each photo matches the person in front of you. A companion gets their own bill.'}</p>
  </section>`;
  const told = root.querySelector('#rbTold');
  if (told) told.onclick = async () => {
    told.disabled = true;
    const o = ci.rbOffer || {};
    try { await call('rb_desk_told', { bookId: s.bookId, guest: s.name, room: o.room, offers: (o.tree ? 'tree ' : '') + (o.ac.length ? 'ac ' : '') + ((o.women || []).length ? 'acw' : '') }); ci.rbTold = true; } catch (e) { told.disabled = false; alert(e.message); }
    rerender();
  };
  root.querySelector('#ciCancel').onclick = async () => {
    if (!confirm('Cancel this check-in? Photos already sent are deleted.')) return;
    try { await call('ci_cancel', { sid: ci.sid }); } catch { /* closed anyway */ }
    stop(ci); ui0(ci); rerender();
  };
  root.querySelectorAll('[data-remove]').forEach(b => b.onclick = async () => {
    if (!confirm('Take this phone out of the check-in?')) return;
    try { const r = await call('ci_remove', { sid: ci.sid, pid: b.dataset.remove }); ci.people = r.people; } catch (e) { ci.error = e.message; }
    rerender();
  });
  root.querySelectorAll('[data-fix]').forEach(b => b.onclick = async () => {
    const p = ci.people.find(x => x.pid === b.dataset.fix);
    const v = prompt('Passport number as printed on the photo (an L read as 1, an O read as 0…):', p ? p.passport : '');
    if (v === null) return;
    try { const r = await call('ci_edit', { sid: ci.sid, pid: b.dataset.fix, passport: v }); ci.people = r.people; } catch (e) { ci.error = e.message; }
    rerender();
  });
  root.querySelector('#ciValidate').onclick = async e => {
    const notReady = ci.people.filter(p => p.status !== 'ready');
    if (notReady.length && !confirm(`${notReady.length} person(s) not finished. Check in only the others?`)) return;
    // Owner 14/12: the guests' WhatsApp group. The desk may still check in someone with no WhatsApp, knowingly.
    const noGroup = ci.groupStep ? ci.people.filter(p => p.status === 'ready' && !p.group) : [];
    if (noGroup.length && !confirm(`${noGroup.map(p => p.name).join(', ')}: the WhatsApp group invitation was not opened.\n\nAsk the guest to tap "Join the group on WhatsApp" on their phone.\n\nCheck in anyway (no WhatsApp)?`)) return;
    e.target.disabled = true;
    try {
      const r = await call('ci_validate', { sid: ci.sid, partial: notReady.length > 0 });
      stop(ci);
      d.ui.notice = r.staff ? `Staff phone checked in: ${r.checkedIn.join(', ')}${r.replaced ? ' (the old phone is stopped)' : ''}.` : `Checked in: ${r.checkedIn.join(', ')}.`;
      ui0(ci); ci.arrivals = null;
      if (d.render) d.render(); else rerender(); // full render: shows the notice
    } catch (err) { ci.error = err.message; rerender(); }
  };
  if (!ci.polling) poll(ci, call, rerender);
}
function ui0(ci) { Object.assign(ci, { sid: null, session: null, people: [], photos: {}, state: null, error: '' }); }
function stop(ci) { clearTimeout(ci.timer); ci.timer = null; ci.polling = false; }
/** Every 2 s while this screen is open: who joined, what they filled in; a new photo is fetched once. */
function poll(ci, call, rerender) {
  ci.polling = true;
  const tick = async () => {
    ci.timer = null;
    if (!ci.sid || !document.querySelector('.ci')) { ci.polling = false; return; } // left the tab: the next render starts again
    try {
      const r = await call('ci_status', { sid: ci.sid });
      const key = JSON.stringify([r.people, r.state]);
      ci.state = r.state; ci.error = ''; ci.groupStep = !!r.groupStep;
      for (const p of r.people) {
        if (p.photo && ci.photoIds?.[p.pid] !== p.photo) {
          (ci.photoIds = ci.photoIds || {})[p.pid] = p.photo;
          call('ci_photo_get', { sid: ci.sid, pid: p.pid }).then(x => { ci.photos[p.pid] = x.data; rerender(); }).catch(() => { delete ci.photoIds[p.pid]; });
        }
      }
      if (key !== ci.last) { ci.last = key; ci.people = r.people; rerender(); }
    } catch (e) { if (!e.network) { ci.error = e.message; rerender(); } }
    if (ci.sid && ci.polling && ci.state !== 'checked in' && ci.state !== 'cancelled' && ci.state !== 'replaced') ci.timer = setTimeout(tick, POLL_MS);
    else ci.polling = false;
  };
  ci.timer = setTimeout(tick, 300);
}

// ---------- staff phones (owner 12/12) ----------
// A staff member's phone is checked in like a guest's (short form: the name is chosen here, ID card and WhatsApp
// optional); it then orders at the bar on that person's own bill. "Change phone" checks a new phone in: the old one
// stops at once. Above the limit (200 000 unpaid) the bar refuses the phone's orders: "Allow more" sends a code to Seb,
// typed here it gives 100 000 more for the month.
function staffPart(ci) {
  const st = ci.st;
  const opts = st ? st.names.filter(n => !st.phones.some(p => p.name.toLowerCase() === n.toLowerCase())) : [];
  return `
    ${ci.stError ? `<p class="cinote">${esc(ci.stError)}</p>` : ''}
    ${ci.stDone ? `<p class="cidone">✓ ${esc(ci.stDone)}</p>` : ''}
    ${!st ? (ci.stLoading ? '<p class="muted">Loading the staff phones…</p>' : '') : `
    ${st.phones.length ? `<ul class="cilist">${st.phones.map(p => {
      const over = p.unpaid != null && p.unpaid >= p.cap;
      return `<li><div><b>${esc(p.name)}</b> <span class="muted">· phone since ${esc(p.since ? new Date(p.since).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' }) : '?')}${p.idCard ? ' · ID card ✓' : ''}${p.whatsapp ? ' · WhatsApp ✓' : ''}</span>
        <div class="${over ? 'cinote' : 'muted'}">Unpaid ${p.unpaid == null ? '?' : rp(p.unpaid)} · limit ${rp(p.cap)}${over ? ' · the phone cannot order any more' : ''}</div>
        ${ci.stCode === p.name ? `<div class="cinote">${ci.stSent ? `A code was sent to Seb (${esc(ci.stSent)}). Ask him, then type it:` : 'Type the code Seb received:'}
          <input type="text" inputmode="numeric" maxlength="6" id="stCodeIn" placeholder="6 digits" size="8"> <button type="button" class="primary small" data-stcodego="${esc(p.name)}">OK</button>
          <button type="button" class="tool" data-stcodex="1">Cancel</button></div>` : ''}</div>
        <span><button type="button" class="ghost small" data-stchange="${esc(p.name)}">Change phone</button>
          <button type="button" class="ghost small" data-stmore="${esc(p.name)}">Allow ${rp(st.step)} more</button>
          ${ci.stCode === p.name ? '' : `<button type="button" class="tool" data-stcodeopen="${esc(p.name)}" title="The code can be typed on any screen, also when it was asked from another phone">Type the code</button>`}
          <button type="button" class="tool" data-ststop="${esc(p.name)}">Stop</button></span></li>`;
    }).join('')}</ul>` : '<p class="muted">No staff phone yet.</p>'}
    <form id="stForm" class="ciwalk">
      <select id="stPick" aria-label="Staff member">
        <option value="">Choose the staff member…</option>
        ${opts.map(n => `<option value="${esc(n)}" ${ci.stPick === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}
        <option value="+" ${ci.stPick === '+' ? 'selected' : ''}>+ New person (not in the list)</option></select>
      ${ci.stPick === '+' ? `<input type="text" id="stNew" placeholder="Name (the name of the bill)" maxlength="60" value="${esc(ci.stNew || '')}">` : ''}
      <button type="submit" class="ghost">Check the phone in</button></form>
    <p class="muted small">The person scans the QR code on the desk with the phone camera. Only the name is needed; the ID card (KTP or passport) and WhatsApp are optional. A new person here has a bill and a phone only: no access to the apps.</p>`}`;
}
function bindStaff(root, ci, call, rerender) {
  const pick = root.querySelector('#stPick');
  if (!pick) return;
  pick.onchange = () => { ci.stPick = pick.value; rerender(); };
  const nw = root.querySelector('#stNew'); if (nw) nw.oninput = () => { ci.stNew = nw.value; };
  root.querySelector('#stForm').onsubmit = e => {
    e.preventDefault();
    const name = (ci.stPick === '+' ? (ci.stNew || '') : ci.stPick).trim().replace(/\s+/g, ' ');
    if (!name) return;
    if (ci.stPick === '+' && ci.st.names.some(n => n.toLowerCase() === name.toLowerCase()) && !confirm(`${name} is already in the list. Use this name?`)) return;
    ciStart.get(ci)?.({ name, kind: 'staff' }, e.submitter);
  };
  root.querySelectorAll('[data-stchange]').forEach(b => b.onclick = () => {
    const name = b.dataset.stchange;
    if (!confirm(`Check a new phone in for ${name}? The old phone stops ordering as soon as the new one is checked in. The bill stays the same.`)) return;
    ciStart.get(ci)?.({ name, kind: 'staff' }, b);
  });
  root.querySelectorAll('[data-ststop]').forEach(b => b.onclick = async () => {
    const name = b.dataset.ststop;
    if (!confirm(`Stop the phone of ${name}? It cannot order any more (the bill stays). Use it when the phone is lost or the person left.`)) return;
    b.disabled = true;
    try { ci.st = await call('ci_staff_stop', { name }); ci.stError = ''; } catch (e) { ci.stError = e.message; }
    rerender();
  });
  root.querySelectorAll('[data-stmore]').forEach(b => b.onclick = async () => {
    const name = b.dataset.stmore;
    if (!confirm(`Ask Seb for a code to allow ${rp(ci.st.step)} more for ${name}?`)) return;
    b.disabled = true;
    try { const r = await call('ci_staff_code_ask', { name }); ci.stCode = name; ci.stSent = r.sent.join(' + '); ci.stError = ''; } catch (e) { ci.stError = e.message; }
    rerender();
  });
  root.querySelectorAll('[data-stcodex]').forEach(b => b.onclick = () => { ci.stCode = null; rerender(); });
  // owner 27/12: the code may have been asked from another screen (Seb's phone) or before a reload: type it anyway
  root.querySelectorAll('[data-stcodeopen]').forEach(b => b.onclick = () => { ci.stCode = b.dataset.stcodeopen; ci.stSent = ''; ci.stError = ''; rerender(); });
  root.querySelectorAll('[data-stcodego]').forEach(b => b.onclick = async () => {
    const code = (root.querySelector('#stCodeIn')?.value || '').trim();
    if (!/^\d{6}$/.test(code)) { ci.stError = 'Type the 6 digits of the code'; return rerender(); }
    b.disabled = true;
    try {
      const r = await call('ci_staff_code', { name: b.dataset.stcodego, code });
      ci.stCode = null; ci.st = null; ci.stError = ''; ci.stDone = `${r.name}: new limit ${rp(r.cap)}.`;
    } catch (e) { ci.stError = e.message; }
    rerender();
  });
}
