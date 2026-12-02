// "Already recorded?" (owner 02/12): before recording a bar cash-out or an expense, look for one already noted
// the same day with the same amount (the same expense typed twice, or by two people). Only a warning: the person
// can still record it ("Record anyway"). Pure functions, tested in dev/tests/duplicate.test.js.

/** yyyy-mm-dd in reception time (UTC+8) of a line id (yyyyMMddHHmmssSSS), an ISO date or a yyyy-mm-dd date. */
export function dayOf(v) {
  const s = String(v || '');
  if (/^\d{17}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const t = Date.parse(s);
  return isNaN(t) ? '' : new Date(t + 8 * 3600000).toISOString().slice(0, 10);
}
const hm = ts => /^\d{17}$/.test(String(ts)) ? `${ts.slice(8, 10)}:${ts.slice(10, 12)}` : '';

/** Bar cash-outs of that day with that amount: [{ts, time, amount, who, comment, pos}] (pos = written by the bar POS). */
export function sameBarCashouts(list, day, amount) {
  return (list || []).filter(b => b && Number(b.amount) === Number(amount) && dayOf(b.ts) === day)
    .map(b => {
      const pos = /service #\d+/.test(b.comment || '') || /bar pos/i.test(b.author || '');
      return { ts: b.ts, time: hm(b.ts), amount: Number(b.amount), who: pos ? 'the bar POS' : b.author || '', comment: b.comment || '', pos };
    });
}

/** Expenses of that day (the day of the expense, else the day it was typed) with that amount and, when given, the same thing. */
export function sameExpenses(lines, day, amount, object) {
  return (lines || []).filter(l => l && l.type === 'Expense' && l.object !== 'Cash Supply' && l.comment !== 'Refunding' &&
      Number(l.cost) === Number(amount) && (object == null || l.object === object) && (dayOf(l.date) || dayOf(l.ts)) === day)
    .map(l => ({ ts: l.ts, time: hm(l.ts), amount: Number(l.cost), who: l.author || '', what: l.object || '', comment: l.comment || '', payment: l.payment || '' }));
}

/** The warning text: what was already recorded. */
export function duplicateText(found, label) {
  const one = f => `${f.what ? f.what + ', ' : ''}Rp ${Number(f.amount).toLocaleString('id-ID')}${f.time ? ' at ' + f.time : ''}${f.who ? ' by ' + f.who : ''}${f.comment ? ' (' + f.comment + ')' : ''}`;
  return `Already recorded? ${found.length === 1 ? `${/^[aeiou]/i.test(label) ? 'An' : 'A'} ${label} of the same amount is already noted today: ${one(found[0])}.` :
    `${found.length} ${label}s of the same amount are already noted today: ${found.map(one).join('; ')}.`}${
    found.some(f => f.pos) ? ' The bar POS records it by itself when the bar is closed: do not type it again.' : ''} Record it again only if it is really another one.` +
    ` · Sudah dicatat? Jumlah yang sama sudah tercatat hari ini. Jangan dicatat dua kali.`;
}
