// Food orders nobody took yet, from the Staff App (38.Orders.gs, owner 10/12).
// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const { makeEnv } = require('./gas-shim');

function env0({ link = true } = {}) {
  const env = makeEnv({ sheets: {
    'Cashouts&Cor': [['Column 1', 'Time ', 'Cashout', 'Difference', 'Cash in box', 'Change suply', 'Author', 'Comment', 'Type']],
    'Entries': [['Date']], 'Entries Manual': [['']], 'Data activities': [['Activity']],
    '24datafeed': [['Guest Name', 'First Name', 'Full']], 'New guest': [['', '', '', '', '', 'Bob Sample']],
  } });
  env.ctx.UI_setup();
  const users = env.book['UI_Users'];
  users.appendRow(['ayu', 'Ayu', 'staff', 'r1@x', 'pw', '', '', '']);
  users.appendRow(['made', 'Made', 'gear', 'made@x', 'pw', '', '', '']);
  if (link) {
    const p = env.ctx.PropertiesService.getScriptProperties();
    p.setProperty('HK_PUSH_URL', 'https://staff.example/api/hooks/moves');
    p.setProperty('HK_FEED_KEY', 'FEEDKEY');
  }
  env.t = new Date('2026-12-10T12:00:00Z').getTime();
  env.ctx.ORDERS._clock(() => new Date(env.t));
  const store = new Map();
  env.ctx.ORDERS._cache({ get: k => (store.has(k) ? store.get(k) : null), put: (k, v) => { store.set(k, v); } });
  env.staff = { status: 200, orders: [], calls: [] };
  env.staff.deskCalls = [];
  env.ctx.ORDERS._fetch((url, opt) => {
    if (/\/desk$/.test(url)) {
      // Owner 22/12: the Staff App's desk view (absent = an older Staff App, 404).
      const b = JSON.parse(opt.payload || '{}');
      env.staff.deskCalls.push({ url, auth: opt.headers.Authorization, body: b });
      if (env.staff.down) throw new Error('DNS');
      if (!env.staff.desk) return { getResponseCode: () => 404, getContentText: () => 'Not found' };
      const out = b.action === 'list' ? { ok: true, list: env.staff.desk } : env.staff.act(b);
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(out) };
    }
    env.staff.calls.push({ url, auth: opt.headers.Authorization });
    if (env.staff.down) throw new Error('DNS');
    const body = env.staff.status === 200 ? { ok: true, orders: env.staff.orders } : { ok: false, error: 'forbidden' };
    return { getResponseCode: () => env.staff.status, getContentText: () => JSON.stringify(body) };
  });
  return env;
}
const login = (env, u) => env.call({ action: 'login', username: u, password: 'pw', deviceId: 'dev-' + u }).token;
const ord = (id, station, wait) => ({ id, station, label: '1 × Nasi goreng', place: 'Pillow', at: '2026-12-10T11:58:00Z', waitSeconds: wait });

test('no Staff App link: off, nothing read', () => {
  const env = env0({ link: false });
  const r = env.call({ action: 'ord_open', token: login(env, 'ayu') }).orders;
  assert.deepStrictEqual(r, { on: false, error: '', orders: [], billQueue: [] });
  assert.strictEqual(env.staff.calls.length, 0);
});

test('kitchen orders only, read with the In / Out key at the orders address', () => {
  const env = env0();
  env.staff.orders = [ord('1-kitchen', 'kitchen', 130), ord('2-bar', 'bar', 40)];
  const r = env.call({ action: 'ord_open', token: login(env, 'ayu') }).orders;
  assert.strictEqual(r.on, true);
  assert.deepStrictEqual(r.orders.map(o => o.id), ['1-kitchen']);
  assert.strictEqual(r.orders[0].waitSeconds, 130);
  assert.strictEqual(env.staff.calls[0].url, 'https://staff.example/api/hooks/orders');
  assert.strictEqual(env.staff.calls[0].auth, 'Bearer FEEDKEY');
  env.ctx.PropertiesService.getScriptProperties().setProperty('ORD_STATIONS', 'kitchen,bar');
  env.t += 11000;
  assert.strictEqual(env.call({ action: 'ord_open', token: login(env, 'ayu') }).orders.orders.length, 2, 'ORD_STATIONS can add the bar');
});

test('one read every 10 s for all the screens; the wait keeps counting in between', () => {
  const env = env0();
  env.staff.orders = [ord('1-kitchen', 'kitchen', 60)];
  const tok = login(env, 'ayu');
  env.call({ action: 'ord_open', token: tok });
  env.t += 6000;
  const r = env.call({ action: 'ord_open', token: tok }).orders;
  assert.strictEqual(env.staff.calls.length, 1, 'served from the cache');
  assert.strictEqual(r.orders[0].waitSeconds, 66);
  env.t += 5000;
  env.call({ action: 'ord_open', token: tok });
  assert.strictEqual(env.staff.calls.length, 2, 'read again after 10 s');
});

test('Staff App down: the last list (wait still counting) and the reason; later nothing', () => {
  const env = env0();
  env.staff.orders = [ord('1-kitchen', 'kitchen', 60)];
  const tok = login(env, 'ayu');
  env.call({ action: 'ord_open', token: tok });
  env.staff.down = true;
  env.t += 30000;
  let r = env.call({ action: 'ord_open', token: tok }).orders;
  assert.strictEqual(r.error, 'No link to the Staff App');
  assert.strictEqual(r.orders[0].waitSeconds, 90);
  env.t += 200000;
  r = env.call({ action: 'ord_open', token: tok }).orders;
  assert.deepStrictEqual(r.orders, []);
  env.staff.down = false; env.staff.status = 403;
  assert.strictEqual(env.call({ action: 'ord_open', token: tok }).orders.error, 'The Staff App refused the key');
});

test('a session is needed; gear accounts are refused', () => {
  const env = env0();
  assert.strictEqual(env.call({ action: 'ord_open', token: 'nope' }).ok, false);
  const gear = env.call({ action: 'login', username: 'made', password: 'pw', deviceId: 'dev-made' });
  if (gear.token) assert.strictEqual(env.call({ action: 'ord_open', token: gear.token }).error, 'forbidden');
  assert.strictEqual(env.staff.calls.length, 0);
});

test('owner 22/12: the desk view — bar orders to take (never in the band), servings, table rounds; take / done as this receptionist', () => {
  const env = env0();
  env.ctx.PropertiesService.getScriptProperties().setProperty('ORD_STATIONS', 'kitchen,bar');
  env.staff.desk = {
    orders: [ord('k1', 'kitchen', 200), ord('b1', 'bar', 30)],
    taken: [{ id: 'b0', station: 'bar', label: '1 × Coffee', place: 'Bar', at: 'x', byUser: 'AYU', byName: 'Ayu' }],
    serve: [{ id: 's1', station: 'kitchen', label: '1 × Burger', place: 'Upstairs', at: 'x', waitSeconds: 50, clear: ['Upstairs', 'Outside'] }],
    rounds: [{ id: 'r1', kind: 'tables', places: ['Outside'], at: 'x', byUser: '', byName: '' }],
  };
  const acts = [];
  env.staff.act = b => { acts.push(b); return b.id === 'gone' ? { ok: false, error: 'taken', message: 'Somebody already took it.' } : { ok: true }; };
  const tok = login(env, 'ayu');
  const r = env.call({ action: 'ord_open', token: tok }).orders;
  assert.deepStrictEqual(r.orders.map(o => o.id), ['k1'], 'the band: kitchen only, even with ORD_STATIONS = kitchen,bar');
  assert.deepStrictEqual(r.desk.bar.map(o => o.id), ['b1']);
  assert.strictEqual(r.desk.taken[0].byUser, 'ayu');
  assert.deepStrictEqual(r.desk.serve[0].clear, ['Upstairs', 'Outside']);
  assert.deepStrictEqual(r.desk.rounds.map(x => x.id), ['r1']);
  assert.strictEqual(env.staff.calls.length, 0, 'one read: the desk view');
  assert.strictEqual(env.staff.deskCalls[0].url, 'https://staff.example/api/hooks/desk');
  assert.strictEqual(env.staff.deskCalls[0].auth, 'Bearer FEEDKEY');
  // take a bar order: sent with the reception login and name
  assert.deepStrictEqual(env.call({ action: 'ord_take', token: tok, kind: 'order', id: 'b1' }), { ok: true });
  assert.deepStrictEqual(acts[0], { action: 'take', kind: 'order', id: 'b1', user: 'ayu', name: 'Ayu' });
  env.call({ action: 'ord_done', token: tok, kind: 'round', id: 'r1' });
  assert.deepStrictEqual([acts[1].action, acts[1].kind], ['done', 'round']);
  const no = env.call({ action: 'ord_take', token: tok, kind: 'serve', id: 'gone' });
  assert.strictEqual(no.ok, false);
  assert.match(no.message, /already took/);
  assert.strictEqual(env.call({ action: 'ord_take', token: tok, kind: 'room', id: 'x' }).ok, false, 'only order / serve / round');
  assert.strictEqual(env.call({ action: 'ord_take', token: login(env, 'made'), kind: 'order', id: 'b1' }).ok, false, 'not the gear app');
});

test('owner 22/12: an older Staff App (no desk view) = the band as before', () => {
  const env = env0();
  env.staff.orders = [ord('1-kitchen', 'kitchen', 130)];
  const r = env.call({ action: 'ord_open', token: login(env, 'ayu') }).orders;
  assert.deepStrictEqual(r.orders.map(o => o.id), ['1-kitchen']);
  assert.strictEqual(r.desk, null);
  assert.strictEqual(env.call({ action: 'ord_take', token: login(env, 'ayu'), kind: 'order', id: 'x' }).ok, false);
});

test('owner 22/12: shopping on Gili Meno with no expense photographed since → "photograph the bill"; Later / nothing to note go to the Staff App', () => {
  const env = env0();
  const t0 = env.t;
  env.staff.desk = { orders: [], taken: [], serve: [], rounds: [], buys: [
    { id: 'buy1', byName: 'Angga', startedAt: new Date(t0 - 90 * 60000).toISOString(), finishedAt: new Date(t0 - 50 * 60000).toISOString() },
    { id: 'buy2', byName: 'Rama', startedAt: new Date(t0 - 45 * 60000).toISOString(), finishedAt: new Date(t0 - 31 * 60000).toISOString() }] };
  const acts = [];
  env.staff.act = b => { acts.push(b); return { ok: true }; };
  const tok = login(env, 'ayu');
  let r = env.call({ action: 'ord_open', token: tok }).orders;
  assert.deepStrictEqual(r.desk.buys.map(b => b.id), ['buy1', 'buy2']);
  // An expense photographed / with lines, written after the first shopping started: it is noted (one expense, one shopping).
  env.ctx.BUYS.save('20261210195000000', { buyLines: [{ id: '', name: 'telur', qty: 30, unit: 'pcs', price: 60000 }] }, { username: 'ayu' }, 'Restaurant', new Date(t0 - 40 * 60000));
  env.t += 11000;
  r = env.call({ action: 'ord_open', token: tok }).orders;
  assert.deepStrictEqual(r.desk.buys.map(b => b.id), ['buy2'], 'the first one is noted, the second still waits');
  assert.deepStrictEqual(env.call({ action: 'ord_later', token: tok, kind: 'buy', id: 'buy2' }), { ok: true });
  env.staff.desk.buys[1].laterUntil = new Date(env.t + 20 * 60000).toISOString();
  env.t += 11000;
  r = env.call({ action: 'ord_open', token: tok }).orders;
  assert.deepStrictEqual([r.desk.buys.length, r.desk.billsDue.map(b => b.id)], [0, ['buy2']], 'Later: off the panel, still due for the shift close');
  env.t += 20 * 60000;
  assert.deepStrictEqual(env.call({ action: 'ord_open', token: tok }).orders.desk.buys.map(b => b.id), ['buy2'], 'back after 20 min');
  assert.deepStrictEqual(acts[0], { action: 'later', kind: 'buy', id: 'buy2', user: 'ayu', name: 'Ayu' });
  env.call({ action: 'ord_done', token: tok, kind: 'buy', id: 'buy2', note: 'shop closed' });
  assert.deepStrictEqual([acts[1].action, acts[1].kind, acts[1].note], ['done', 'buy', 'shop closed']);
  assert.strictEqual(env.call({ action: 'ord_later', token: tok, kind: 'order', id: 'x' }).ok, false, 'Later is for the bill only');
});
