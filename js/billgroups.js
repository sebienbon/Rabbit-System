// Guest bills in groups (owner 11/12): the guests who sleep here first, the ones leaving today (red) or tomorrow
// (orange) on top; then people with no booking found (walk-ins…), the staff, and at the bottom the old bills of people
// who already left (to settle). The stays and the staff come from the sheet (action hk_bills, Beds24 kept 2 min there).

/** Same key for "Le Goff Sébastien" and "sebastien le goff". */
export const nameKey = n => String(n || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z]+/g, ' ').trim().split(' ').filter(Boolean).sort().join(' ');

const addDays = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** yyyyMMdd… line id → yyyy-MM-dd */
const tsDay = ts => { const s = String(ts || ''); return s.length >= 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : ''; };

/**
 * bills: [{guest, total, count, oldest, newest}], info: {today, stays:[{names, departure, room, out}], staff:[names]}.
 * → {here:[{u, dep, room, when:'today'|'tomorrow'|''}], others:[u], staff:[u], old:[u]}
 * "others" = no booking found but something bought in the last 2 days (walk-in, food, boat…); older ones = old.
 */
export function groupBills(bills, info, todayYmd) {
  const today = (info && info.today) || todayYmd;
  const staff = new Set(((info && info.stays) ? info.staff || [] : []).map(nameKey));
  const stays = new Map();
  for (const s of (info && info.stays) || []) for (const n of s.names || []) {
    const k = nameKey(n), prev = stays.get(k);
    if (k && (!prev || (prev.out && !s.out) || (!prev.out === !s.out && s.departure > prev.departure))) stays.set(k, s); // still here wins
  }
  const out = { here: [], others: [], staff: [], old: [] };
  const recent = addDays(today, -1);
  for (const u of bills) {
    const k = nameKey(u.guest), s = stays.get(k);
    if (staff.has(k)) out.staff.push(u);
    else if (s && !s.out) out.here.push({ u, dep: s.departure, room: s.room, house: s.house || (/^H/.test(String(s.bookId || '')) && /volunteer/i.test(s.room || '') ? 'Volunteer' : ''), when: s.departure <= today ? 'today' : s.departure === addDays(today, 1) ? 'tomorrow' : '' });
    else if (!s && tsDay(u.newest || u.oldest) >= recent) out.others.push(u);
    else out.old.push(u);
  }
  out.here.sort((a, b) => (a.dep < b.dep ? -1 : a.dep > b.dep ? 1 : a.u.guest.localeCompare(b.u.guest)));
  const byName = (a, b) => a.guest.localeCompare(b.guest);
  out.others.sort(byName); out.staff.sort(byName);
  out.old.sort((a, b) => (a.oldest < b.oldest ? -1 : 1));
  return out;
}

/** The unpaid bill of a guest leaving (Out button): by any name of the booking. */
export function billOf(unpaid, names) {
  const keys = new Set((names || []).map(nameKey).filter(Boolean));
  let total = 0, count = 0; const who = [];
  for (const u of unpaid.values()) if (keys.has(nameKey(u.guest))) { total += u.total; count += u.count; who.push(u.guest); }
  return count ? { total, count, who } : null;
}
