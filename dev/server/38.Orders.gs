/**
 * 38.Orders.gs — Food orders nobody has taken yet, on the reception screen (owner 10/12/2026).
 *
 * The Staff App knows every order the POS sends and who tapped "I take it". The desk screen asks this script
 * every ~15 s (ord_open); this script asks the Staff App (POST <Staff App>/api/hooks/orders) at most once every
 * 10 s for all the screens together, and gives back the kitchen orders still waiting. The screen shows a red band
 * at the top and rings faster and faster (js/orders.js) until somebody takes the order in the Staff App or the
 * POS says it is done / cancelled.
 *
 * Settings (Script Properties, nothing new to type when the In / Out push is set):
 *   ORD_URL      optional: the full address; by default HK_PUSH_URL with /api/hooks/moves → /api/hooks/orders
 *   ORD_KEY      optional: by default HK_PUSH_KEY, else HK_FEED_KEY (the Staff App accepts the key it reads with)
 *   ORD_STATIONS optional: "kitchen" (default), or "kitchen,bar"
 *
 * Desk (session token):  ord_open {token}  →  {orders: {on, error, orders:[{id, station, label, place, at, waitSeconds}], desk}}
 *
 * Owner 22/12: the desk takes the staff app's work itself (Staff App /api/hooks/desk, same key, same 10 s read):
 *   desk = {bar:[orders nobody took], taken:[…, byUser, byName], serve:[ready to serve, clear:[places]], rounds:[table rounds]}
 *   (null when the Staff App has no /api/hooks/desk yet: then only the old band). Bar orders go there, never in the band.
 *   desk.buys = shopping on Gili Meno finished (the task stopped) with no expense photographed since it started (BUYS.recent):
 *   "photograph the bill" card; ord_later {token, kind: buy, id} = back in 20 min; ord_done kind buy {note} = nothing bought (the comment is needed).
 *   ord_take {token, kind: order|serve|round, id} / ord_done {…}: done in the Staff App as this receptionist (their
 *   reception login = the staff app account that follows it), so it counts for them there and leaves every screen.
 */
var ORDERS = (function () {
  var EVERY_S = 10;        // one read of the Staff App for all the screens
  var KEEP_S = 120;        // after a failed read, the last list is shown up to 2 minutes (the wait keeps counting)
  var CACHE = 'ORD_OPEN';

  var clock_ = function () { return new Date(); };
  var fetch_ = function (url, opt) { return UrlFetchApp.fetch(url, opt); };   // tests replace it
  var cacheStore_ = null;                                                        // tests replace it
  function err_(code, message) { var e = new Error(message || code); e.apiCode = code; return e; }
  function props_() { return PropertiesService.getScriptProperties(); }
  function cache_() { return cacheStore_ || CacheService.getScriptCache(); }

  function link_() {
    var p = props_();
    var url = p.getProperty('ORD_URL') || String(p.getProperty('HK_PUSH_URL') || '').replace(/\/api\/hooks\/moves\/?$/, '/api/hooks/orders');
    var key = p.getProperty('ORD_KEY') || p.getProperty('HK_PUSH_KEY') || p.getProperty('HK_FEED_KEY');
    return /\/api\/hooks\/orders$/.test(url) && key ? { url: url, key: key, desk: url.replace(/\/orders$/, '/desk') } : null;
  }
  function post_(url, key, payload) {
    var res = fetch_(url, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + key }, payload: JSON.stringify(payload || {}) });
    var body = null;
    try { body = JSON.parse(res.getContentText() || ''); } catch (e) { body = null; }
    return { code: res.getResponseCode(), body: body };
  }
  function txt_(v, n) { return String(v == null ? '' : v).slice(0, n || 120); }
  function cleanDesk_(l) {
    if (!l || typeof l !== 'object') return null;
    var arr = function (a) { return Array.isArray(a) ? a.slice(0, 50) : []; };
    return {
      bar: arr(l.orders).filter(function (o) { return o && o.station === 'bar'; }).map(function (o) { return clean_(o, 0); }),
      taken: arr(l.taken).map(function (o) { return { id: txt_(o.id), station: o.station === 'bar' ? 'bar' : 'kitchen', label: txt_(o.label, 300),
        place: txt_(o.place), at: txt_(o.at, 40), byUser: txt_(o.byUser, 80).toLowerCase(), byName: txt_(o.byName, 80) }; }),
      serve: arr(l.serve).map(function (o) { var c = clean_(o, 0);
        c.clear = (Array.isArray(o.clear) ? o.clear : []).slice(0, 10).map(function (x) { return txt_(x, 60); }); return c; }),
      rounds: arr(l.rounds).map(function (r) { return { id: txt_(r.id), kind: r.kind === 'family' ? 'family' : 'tables',
        places: (Array.isArray(r.places) ? r.places : []).slice(0, 20).map(function (x) { return txt_(x, 60); }), at: txt_(r.at, 40),
        byUser: txt_(r.byUser, 80).toLowerCase(), byName: txt_(r.byName, 80) }; }),
      buys: arr(l.buys).map(function (b) { return { id: txt_(b.id), byName: txt_(b.byName, 80), startedAt: txt_(b.startedAt, 40), finishedAt: txt_(b.finishedAt, 40), laterUntil: b.laterUntil ? txt_(b.laterUntil, 40) : '' }; })
    };
  }
  /**
   * Owner 22/12: a shopping is "noted" once an expense with lines or a photo (Buy_Lines, 40.Buys.gs) was written after it
   * started (10 min of margin): one expense for one shopping, oldest first. Read at each view: the card leaves at once.
   */
  function billsLeft_(buys) {
    if (!buys || !buys.length) return [];
    var notes = [];
    try {
      if (typeof BUYS !== 'undefined') {
        notes = BUYS.recent(function () { return true; }).map(function (x) { return Date.parse(x.at); });
        // owner 22/12: a bill photographed with "📷 New bill" notes the shopping too (it is checked later on the computer)
        if (BUYS.billTimes) notes = notes.concat(BUYS.billTimes());
        notes = notes.filter(function (t) { return t > 0; }).sort(function (a, b) { return a - b; });
      }
    }
    catch (e) { notes = []; }
    var left = [];
    buys.slice().sort(function (a, b) { return Date.parse(a.startedAt) - Date.parse(b.startedAt); }).forEach(function (b) {
      var from = Date.parse(b.startedAt) - 10 * 60000;
      for (var i = 0; i < notes.length; i++) if (notes[i] >= from) { notes.splice(i, 1); return; }
      left.push(b);
    });
    return left;
  }
  function stations_() {
    return String(props_().getProperty('ORD_STATIONS') || 'kitchen').toLowerCase().split(/[\s,]+/).filter(Boolean);
  }
  function clean_(o, extra) {
    return { id: String(o.id || '').slice(0, 120), station: o.station === 'bar' ? 'bar' : 'kitchen', label: String(o.label || '').slice(0, 300),
      place: o.place ? String(o.place).slice(0, 120) : '', at: String(o.at || ''), waitSeconds: Math.max(0, Math.round(Number(o.waitSeconds) || 0) + (extra || 0)) };
  }

  /** The list for the screens: read from the Staff App at most every 10 s, shared by every screen. */
  function open() {
    var link = link_();
    if (!link) return { on: false, error: '', orders: [] };
    var now = clock_().getTime(), kept = null;
    try { kept = JSON.parse(cache_().get(CACHE) || 'null'); } catch (e) { kept = null; }
    var age = kept ? Math.round((now - kept.t) / 1000) : null;
    if (kept && age >= 0 && age < EVERY_S && !kept.error) return view_(kept.orders, age, '');
    var error = '';
    try {
      // Owner 22/12: the desk's view first (orders + servings + table rounds); an older Staff App → the orders alone.
      var d = post_(link.desk, link.key, { action: 'list' });
      if (d.code === 200 && d.body && d.body.ok && d.body.list) {
        var all = (Array.isArray(d.body.list.orders) ? d.body.list.orders : []).slice(0, 50).map(function (o) { return clean_(o, 0); });
        var desk = cleanDesk_(d.body.list);
        try { cache_().put(CACHE, JSON.stringify({ t: now, orders: all, desk: desk }), 600); } catch (e) { /* no cache: read each time */ }
        return view_(all, 0, '', desk);
      }
      if (d.code === 403) throw err_('refused', 'The Staff App refused the key');
      var r = post_(link.url, link.key, {});
      if (r.code === 200 && r.body && r.body.ok && Array.isArray(r.body.orders)) {
        var list = r.body.orders.slice(0, 50).map(function (o) { return clean_(o, 0); });
        try { cache_().put(CACHE, JSON.stringify({ t: now, orders: list }), 600); } catch (e) { /* no cache: read each time */ }
        return view_(list, 0, '', null);
      }
      error = r.code === 403 ? 'The Staff App refused the key' : 'The Staff App did not answer (' + r.code + ')';
    } catch (e) {
      error = e.apiCode === 'refused' ? e.message : 'No link to the Staff App';
    }
    // Failed: the last list (up to 2 minutes old) rather than silence, and say so.
    if (kept && age >= 0 && age <= KEEP_S) return view_(kept.orders, age, error, kept.desk || null);
    return { on: true, error: error, orders: [], desk: null };
  }
  function view_(list, age, error, desk) {
    var want = stations_();
    // With the desk's view the bar orders are taken from the desk itself (desk.bar): never in the band too.
    if (desk) want = want.filter(function (s) { return s !== 'bar'; });
    var out = { on: true, error: error, orders: (list || []).filter(function (o) { return want.indexOf(o.station) >= 0; }).map(function (o) { return clean_(o, age); }), desk: null };
    if (desk) out.desk = { bar: desk.bar.map(function (o) { return clean_(o, age); }), taken: desk.taken, rounds: desk.rounds, billsDue: billsLeft_(desk.buys || []),
      serve: desk.serve.map(function (o) { var c = clean_(o, age); c.clear = o.clear; return c; }) };
    // Owner 22/12: billsDue = every bill still to note (they hold the shift close); buys = the ones shown now (not put off with Later).
    if (desk) { var nowT = clock_().getTime(); out.desk.buys = out.desk.billsDue.filter(function (b) { return !(b.laterUntil && Date.parse(b.laterUntil) > nowT); }); }
    return out;
  }

  /** ord_take / ord_done: done in the Staff App as this receptionist. */
  function act_(action, body, ctx) {
    var me = ctx.user(body.token);
    var kind = String(body.kind || '');
    if (kind !== 'order' && kind !== 'serve' && kind !== 'round' && kind !== 'buy') throw err_('bad_request', 'Unknown kind');
    if (action === 'later' && kind !== 'buy') throw err_('bad_request', 'Later is for the bill only');
    var link = link_();
    if (!link) throw err_('no_link', 'No link to the Staff App');
    var r;
    var payload = { action: action, kind: kind, id: txt_(body.id, 60), user: me.username, name: me.name };
    if (body.note) payload.note = txt_(body.note, 200);
    try { r = post_(link.desk, link.key, payload); }
    catch (e) { throw err_('offline', 'No link to the Staff App'); }
    try { cache_().remove ? cache_().remove(CACHE) : cache_().put(CACHE, 'null', 1); } catch (e) { /* the next read is at most 10 s later */ }
    if (r.code === 404) throw err_('old_staff_app', 'The Staff App is not up to date yet');
    if (!r.body || !r.body.ok) throw err_((r.body && r.body.error) || 'refused', (r.body && r.body.message) || 'The Staff App refused');
    return { ok: true };
  }

  function openCall(body, ctx) {
    ctx.user(body.token);
    var o = open();
    // owner 22/12: the bills waiting to be checked on the reception computer (they hold the shift close)
    o.billQueue = [];
    try { if (typeof BUYS !== 'undefined' && BUYS.bills) o.billQueue = BUYS.bills(); } catch (e) { o.billQueue = []; }
    return { orders: o };
  }

  var DESK = { ord_open: openCall,
    ord_take: function (b, ctx) { return act_('take', b, ctx); }, ord_later: function (b, ctx) { return act_('later', b, ctx); }, ord_done: function (b, ctx) { return act_('done', b, ctx); } };
  function handle(body, ctx) {
    var fn = DESK[body.action];
    if (!fn) throw err_('unknown_action', 'Unknown action');
    return fn(body, ctx);
  }
  /** The Staff App's /api/hooks/<name>, same key (37.Messages.gs "Send to Manager", owner 27/12). null = not linked. */
  function hook(name, payload) { var l = link_(); return l ? post_(l.url.replace(/\/orders$/, '/' + name), l.key, payload) : null; }
  function linked() { return !!link_(); }
  return { hook: hook, linked: linked, handle: handle, open: open,
    _clock: function (f) { clock_ = f; }, _fetch: function (f) { fetch_ = f; }, _cache: function (c) { cacheStore_ = c; } };
})();
