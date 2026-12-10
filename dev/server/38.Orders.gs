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
 * Desk (session token):  ord_open {token}  →  {orders: {on, error, orders:[{id, station, label, place, at, waitSeconds}]}}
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
    return /\/api\/hooks\/orders$/.test(url) && key ? { url: url, key: key } : null;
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
      var res = fetch_(link.url, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { Authorization: 'Bearer ' + link.key }, payload: JSON.stringify({}) });
      var body = null;
      try { body = JSON.parse(res.getContentText() || ''); } catch (e) { body = null; }
      if (res.getResponseCode() === 200 && body && body.ok && Array.isArray(body.orders)) {
        var list = body.orders.slice(0, 50).map(function (o) { return clean_(o, 0); });
        try { cache_().put(CACHE, JSON.stringify({ t: now, orders: list }), 600); } catch (e) { /* no cache: read each time */ }
        return view_(list, 0, '');
      }
      error = res.getResponseCode() === 403 ? 'The Staff App refused the key' : 'The Staff App did not answer (' + res.getResponseCode() + ')';
    } catch (e) {
      error = 'No link to the Staff App';
    }
    // Failed: the last list (up to 2 minutes old) rather than silence, and say so.
    if (kept && age >= 0 && age <= KEEP_S) return view_(kept.orders, age, error);
    return { on: true, error: error, orders: [] };
  }
  function view_(list, age, error) {
    var want = stations_();
    return { on: true, error: error, orders: (list || []).filter(function (o) { return want.indexOf(o.station) >= 0; }).map(function (o) { return clean_(o, age); }) };
  }

  function openCall(body, ctx) { ctx.user(body.token); return { orders: open() }; }

  var DESK = { ord_open: openCall };
  function handle(body, ctx) {
    var fn = DESK[body.action];
    if (!fn) throw err_('unknown_action', 'Unknown action');
    return fn(body, ctx);
  }
  return { handle: handle, open: open,
    _clock: function (f) { clock_ = f; }, _fetch: function (f) { fetch_ = f; }, _cache: function (c) { cacheStore_ = c; } };
})();
