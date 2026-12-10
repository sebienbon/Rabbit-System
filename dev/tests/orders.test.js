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
  env.ctx.ORDERS._fetch((url, opt) => {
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
  assert.deepStrictEqual(r, { on: false, error: '', orders: [] });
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
