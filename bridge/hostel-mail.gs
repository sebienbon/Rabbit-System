/**
 * hostel-mail.gs — the hostel mailbox in the reception (owner 12/12/2026).
 *
 * This small script lives in the Google account of the HOSTEL mailbox (not in the reception script). Every 5 minutes it:
 *   1. reads the mails of the last 3 days, keeps the ones a person wrote (no Booking.com / Beds24 / Airbnb / Expedia /
 *      Hostelworld mail: those are already in the reception through Beds24; no newsletter, no robot, no promotion);
 *      each with the sender address, so that the reception can tell a person from a company (owner 12/12);
 *   2. sends them to the reception (action msg_mail_sync, secret MAIL_SECRET). The reception keeps only the mails of
 *      guests (and the answers written in Gmail in those conversations), shows them in the Messages window with
 *      the AI drafts;
 *   3. takes back the answers written at the desk and sends them from the hostel address, as a reply in the same
 *      Gmail conversation. They are in the "Sent" folder of the mailbox like any other mail.
 * Nothing is deleted, moved or marked read in the mailbox.
 *
 * Set up (owner, once, logged in to the hostel Google account):
 *   - script.google.com › New project, name it "Hostel mail → reception", paste this file;
 *   - Project Settings › Script properties: RECEPTION_URL = the reception web app address (…/exec),
 *     MAIL_SECRET = the same secret phrase as the script property MAIL_SECRET of the reception script;
 *   - run MAIL_setup once and accept the Google permissions (read and send mail of this account, connect to the
 *     reception). It installs the 5-minute trigger and does a first sync.
 */
var DAYS = 3, MAX_THREADS = 50, MAX_TEXT = 3000;
var ROBOTS = /(^|[.@])(booking\.com|beds24\.com|airbnb\.[a-z.]+|expedia\.[a-z.]+|expediapartnercentral\.com|hostelworld\.com|agoda\.com|trip\.com|google\.com|facebookmail\.com|facebook\.com|instagram\.com|meta\.com|paypal\.[a-z.]+|wise\.com)$|^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|notifications?|info-?noreply)@/i;

function props_() { return PropertiesService.getScriptProperties(); }
function address_(from) { var m = /<([^>]+)>/.exec(String(from || '')); return String(m ? m[1] : from || '').trim().toLowerCase(); }
function name_(from) {
  var m = /^\s*"?([^"<]*?)"?\s*</.exec(String(from || ''));
  return (m && m[1].trim()) || address_(from).split('@')[0];
}
/** The new text of a mail, without the quoted older mails. */
function clean_(text) {
  var out = [];
  var lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i];
    if (/^\s*(On .+wrote:|Le .+a écrit\s*:|Am .+schrieb.*:|El .+escribió:|-{2,}\s*Original Message|_{10,}|From:\s.+)$/i.test(l)) break;
    if (/^\s*>/.test(l)) continue;
    out.push(l);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT);
}
function isRobot_(m, email) {
  if (ROBOTS.test(email)) return true;
  if (m.getHeader('List-Unsubscribe') || m.getHeader('List-Id')) return true;
  var auto = String(m.getHeader('Auto-Submitted') || '').toLowerCase();
  return !!auto && auto !== 'no';
}

/** Trigger, every 5 minutes. */
function MAIL_sync() {
  var p = props_(), url = p.getProperty('RECEPTION_URL'), secret = p.getProperty('MAIL_SECRET');
  if (!url || !secret) return 'Script properties RECEPTION_URL and MAIL_SECRET are needed';
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return 'already running';
  try {
    var me = String(Session.getEffectiveUser().getEmail() || '').toLowerCase();
    var since = Number(p.getProperty('LAST') || 0) || Date.now() - DAYS * 86400000, newest = since, mails = [];
    GmailApp.search('newer_than:' + DAYS + 'd -in:spam -in:trash -in:drafts -category:promotions -category:social -category:forums', 0, MAX_THREADS)
      .forEach(function (t) {
        t.getMessages().forEach(function (m) {
          var at = m.getDate().getTime();
          if (at <= since || m.isDraft()) return;
          if (at > newest) newest = at;
          var email = address_(m.getFrom()), fromMe = email === me;
          if (!fromMe && isRobot_(m, email)) return;
          mails.push({ id: m.getId(), thread: t.getId(), at: m.getDate().toISOString(), fromMe: fromMe,
            name: fromMe ? '' : name_(m.getFrom()), email: fromMe ? '' : email, subject: String(m.getSubject() || '').slice(0, 150), text: clean_(m.getPlainBody()) });
        });
      });
    var sent = JSON.parse(p.getProperty('SENT') || '[]');
    var res = UrlFetchApp.fetch(url, { method: 'post', contentType: 'text/plain;charset=utf-8', muteHttpExceptions: true, followRedirects: true,
      payload: JSON.stringify({ action: 'msg_mail_sync', secret: secret, mails: mails, sent: sent }) });
    var body = {};
    try { body = JSON.parse(res.getContentText()); } catch (e) { /* not JSON: an error page */ }
    if (!body.ok) throw new Error('Reception answered ' + res.getResponseCode() + ': ' + (body.message || String(res.getContentText()).slice(0, 200)));
    p.setProperty('LAST', String(newest));
    var done = [];
    (body.outbox || []).forEach(function (o) {   // the answers written at the desk
      var r = { out: o.out };
      try {
        var t = GmailApp.getThreadById(o.thread);
        if (!t) throw new Error('conversation not found');
        var guestMails = t.getMessages().filter(function (m) { return address_(m.getFrom()) !== me; });
        if (!guestMails.length) throw new Error('no guest mail in the conversation');
        guestMails[guestMails.length - 1].reply(o.text);
        var mine = GmailApp.getThreadById(o.thread).getMessages().filter(function (m) { return address_(m.getFrom()) === me; });
        r.id = mine.length ? mine[mine.length - 1].getId() : '';
      } catch (e) { r.error = String(e.message).slice(0, 150); }
      done.push(r);
      p.setProperty('SENT', JSON.stringify(sent.concat(done)));   // kept at once: never sent twice
    });
    p.setProperty('SENT', JSON.stringify(done));   // the reception has the older ones
    return mails.length + ' mail(s) given to the reception, ' + done.length + ' answer(s) sent';
  } finally { lock.releaseLock(); }
}

/** Run once by the owner: the 5-minute trigger, then a first sync. */
function MAIL_setup() {
  var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'MAIL_sync'; });
  if (!has) ScriptApp.newTrigger('MAIL_sync').timeBased().everyMinutes(5).create();
  var r = MAIL_sync();
  Logger.log('Trigger ' + (has ? 'already there' : 'installed') + '. ' + r);
  return r;
}
