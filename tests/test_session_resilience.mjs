// Session and save resilience: a flaky connection or a second tab must never log the owner out
// or silently drop edits. Mocked fetch only; the real Supabase Auth server is not contacted.
import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
globalThis.window = { ONGEOL_CONFIG: { apiMode: 'supabase', supabaseUrl: 'https://test123.supabase.co', supabasePublishableKey: 'sb_publishable_test123' } };
const { RemoteState, ApiFailure, isSessionRejected, isTransientFailure } = await import('../web/sync.js');

const KEY = 'ongeol_supabase_session_v07';
const now = () => Math.floor(Date.now() / 1000);
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const seed = s => store.set(KEY, JSON.stringify(s));
const stored = () => JSON.parse(store.get(KEY) || 'null');
const expired = () => ({ access_token: 'old-access', refresh_token: 'R1', expires_at: now() - 10, user: { id: 'u1' } });
const fresh = (token = 'A', refresh = 'R') => ({ access_token: token, refresh_token: refresh, expires_at: now() + 3600, user: { id: 'u1' } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(check, ms = 2000) { const end = Date.now() + ms; while (!check()) { if (Date.now() > end) throw new Error('timeout'); await sleep(5); } }

let calls = [];
let handler = () => json({});
globalThis.fetch = async (url, opts = {}) => { calls.push({ url: String(url), opts }); return handler(String(url), opts); };
const reset = () => { store.clear(); calls = []; handler = () => json({}); };
const refreshCalls = () => calls.filter(c => c.url.includes('grant_type=refresh_token'));

test('failure classification: only a definitive 4xx ends the session', () => {
  assert.equal(isSessionRejected(new ApiFailure('Invalid Refresh Token: Already Used', 400, 'refresh_token_already_used')), true);
  assert.equal(isSessionRejected(new ApiFailure('unauthorized', 401)), true);
  for (const status of [0, 408, 429, 500, 503]) {
    assert.equal(isSessionRejected(new ApiFailure('x', status)), false, String(status));
    assert.equal(isTransientFailure(new ApiFailure('x', status)), true, String(status));
  }
  assert.equal(isTransientFailure(new ApiFailure('stale_revision', 400)), false);
});

test('a network error while refreshing keeps the stored session', async () => {
  reset(); seed(expired());
  handler = () => { throw new TypeError('Failed to fetch'); };
  const r = new RemoteState(() => {});
  await assert.rejects(r.restore(), e => e instanceof ApiFailure && e.status === 0);
  assert.equal(stored().refresh_token, 'R1');
  assert.equal(r.session.refresh_token, 'R1');
});

test('a 5xx from the auth server keeps the stored session', async () => {
  reset(); seed(expired());
  handler = u => (u.includes('grant_type=refresh_token') ? json({ message: 'upstream unavailable' }, 503) : json({}));
  const r = new RemoteState(() => {});
  await assert.rejects(r.restore(), e => e.status === 503);
  assert.equal(stored().refresh_token, 'R1');
});

test('a revoked refresh token signs out cleanly instead of erroring', async () => {
  reset(); seed(expired());
  handler = u => (u.includes('grant_type=refresh_token')
    ? json({ code: 400, error_code: 'refresh_token_already_used', msg: 'Invalid Refresh Token: Already Used' }, 400)
    : json({ id: 'u1' }));
  const r = new RemoteState(() => {});
  assert.equal(await r.restore(), false);
  assert.equal(store.has(KEY), false);
  assert.equal(r.session, null);
});

test('a token already rotated by another tab is adopted, not replayed', async () => {
  reset(); seed(expired());
  const r = new RemoteState(() => {}); // holds R1
  seed(fresh('A2', 'R2')); // another tab refreshed meanwhile
  handler = u => { if (u.includes('grant_type=refresh_token')) throw new Error('must not refresh'); return json({ id: 'u1' }); };
  await r.ensureSession();
  assert.equal(r.token, 'A2');
  r.session = expired(); // even a direct refresh() must prefer the newer stored session
  await r.refresh();
  assert.equal(r.token, 'A2');
  assert.equal(refreshCalls().length, 0);
});

test('refresh uses the newest stored refresh token when both copies are expiring', async () => {
  reset(); seed(expired());
  const r = new RemoteState(() => {});
  seed({ ...expired(), refresh_token: 'R2' });
  handler = (u, opts) => (u.includes('grant_type=refresh_token')
    ? json({ access_token: 'A3', refresh_token: 'R3', expires_in: 3600, user: { id: 'u1' } })
    : json({}));
  await r.refresh();
  assert.equal(JSON.parse(refreshCalls()[0].opts.body).refresh_token, 'R2');
  assert.equal(stored().refresh_token, 'R3');
  assert.equal(r.token, 'A3');
});

test('logout ends only this browser session', async () => {
  reset(); seed(fresh());
  const r = new RemoteState(() => {});
  await r.logout();
  assert.ok(calls.some(c => c.url.endsWith('/auth/v1/logout?scope=local')), calls.map(c => c.url).join(','));
  assert.equal(store.has(KEY), false);
});

// A shop already loaded with one customer (row storage, migration 008).
function loaded(r) {
  r.shopId = 'shop-1'; r.role = 'owner';
  r.state = { customers: [{ id: 'C1', name: '김고객', phone: '' }], reservations: [] };
  r.rowBase = new Map([['customers/C1', { version: 1, json: JSON.stringify({ extra: {}, name: '김고객', phone: '' }), deleted: false }]]);
  return r.state;
}
const applyCalls = () => calls.filter(c => c.url.includes('/rpc/ongeol_apply')).map(c => JSON.parse(c.opts.body));

test('saves survive a dropped connection and retry the same batch without losing edits', async () => {
  reset(); seed(fresh());
  const statuses = [], errors = [];
  const r = new RemoteState(m => errors.push(m), s => statuses.push(s));
  const state = loaded(r);
  let attempts = 0;
  handler = (u, opts) => {
    if (u.includes('/rpc/ongeol_apply')) {
      attempts++;
      if (attempts === 1) throw new TypeError('Failed to fetch');
      const body = JSON.parse(opts.body);
      return json({ seq: attempts, rows: body.p_changes.map(c => ({ t: c.t, id: c.id, version: (c.v || 0) + 1 })) });
    }
    return json({});
  };
  state.customers.push({ id: 'C2', name: '이고객', phone: '' });
  assert.equal(r.write(state), true);
  await waitFor(() => statuses.includes('retrying'));
  assert.equal(r.failed, false);
  assert.equal(r.dirty, true);
  // An edit made while waiting is sent after the retried batch, which keeps its op id.
  state.customers[0].phone = '010-1';
  r.write(state);
  await waitFor(() => statuses.at(-1) === 'saved');
  const sent = applyCalls();
  assert.equal(sent.length, 3);
  assert.equal(sent[1].p_op, sent[0].p_op, 'a retry reuses the op id, so the server can recognise it');
  assert.deepEqual(sent[1].p_changes, [{ t: 'customers', id: 'C2', op: 'put', v: null, row: { name: '이고객', phone: '', extra: {} } }]);
  assert.notEqual(sent[2].p_op, sent[0].p_op);
  assert.deepEqual(sent[2].p_changes.map(c => [c.id, c.v, c.row.phone]), [['C1', 1, '010-1']]);
  assert.equal(r.rowBase.get('customers/C1').version, 2);
  assert.equal(r.batch, null);
  assert.equal(r.dirty, false);
  assert.deepEqual(errors, []);
});

test('a change the server refuses is undone locally, the owner is told, and saving continues', async () => {
  reset(); seed(fresh());
  const statuses = [], errors = [], notices = [];
  const r = new RemoteState(m => errors.push(m), s => statuses.push(s));
  r.onNotice = m => notices.push(m);
  let remoteChanges = 0; r.onRemoteChange = () => remoteChanges++;
  const state = loaded(r);
  handler = u => {
    if (u.includes('/rpc/ongeol_apply')) return json({ code: '40001', message: 'version_conflict', details: 'customers:C1' }, 400);
    if (u.includes('/rpc/ongeol_pull')) return json({ mode: 'rows', seq: 7, staff: [], tables: {
      customers: [{ id: 'C1', name: '김고객', phone: '010-other', extra: {}, version: 2, deleted: false }] } });
    return json({});
  };
  state.customers[0].phone = '010-mine';
  r.write(state);
  await waitFor(() => statuses.at(-1) === 'saved');
  assert.equal(r.failed, false);
  assert.equal(state.customers[0].phone, '010-other', "the other device's change is kept");
  assert.match(notices.join(' '), /다른 기기에서 먼저/);
  assert.equal(remoteChanges, 1);
  assert.equal(r.seq, 7);
  assert.deepEqual(errors, []);
  assert.equal(r.write(state), true, 'saving still works');
});

test('a booking refused for overlapping is removed again', async () => {
  reset(); seed(fresh());
  const notices = [];
  const r = new RemoteState(() => {}, () => {});
  r.onNotice = m => notices.push(m);
  const state = loaded(r);
  handler = u => {
    if (u.includes('/rpc/ongeol_apply')) return json({ code: '23P01', message: 'reservation_conflict', details: 'R2:R1' }, 409);
    if (u.includes('/rpc/ongeol_pull')) return json({ mode: 'rows', seq: 1, staff: [], tables: {} });
    return json({});
  };
  state.reservations.push({ id: 'R2', cid: 'C1', date: '2026-12-10', time: '10:00', minutes: 60, service: '', staff: '원장', room: '', status: 'CONFIRMED', archived: false });
  r.write(state);
  await waitFor(() => notices.length > 0);
  assert.deepEqual(state.reservations, []);
  assert.match(notices[0], /같은 시간에 이미 다른 예약/);
});

test('a server error that keeps repeating is given up on after a few tries instead of retrying forever', async () => {
  reset(); seed(fresh());
  const notices = [];
  const r = new RemoteState(() => {}, () => {});
  r.onNotice = m => notices.push(m);
  const state = loaded(r);
  handler = u => {
    if (u.includes('/rpc/ongeol_apply')) return json({ code: 'XX000', message: 'internal error' }, 500);
    if (u.includes('/rpc/ongeol_pull')) return json({ mode: 'rows', seq: 1, staff: [], tables: {} });
    return json({});
  };
  state.customers[0].phone = '010-1';
  r.write(state);
  // Retries wait 2s then 4s; skip the waiting.
  for (let i = 0; i < 3 && !notices.length; i++) { await waitFor(() => r.retryTimer || notices.length, 3000); if (r.retryTimer) { clearTimeout(r.retryTimer); r.retryTimer = null; await r.flush(); } }
  await waitFor(() => notices.length > 0, 3000);
  assert.equal(applyCalls().length, 3);
  assert.equal(new Set(applyCalls().map(c => c.p_op)).size, 1, 'all tries used the same op id');
  assert.equal(state.customers[0].phone, '', 'the unsaved edit is rolled back');
  assert.equal(r.failed, false);
});

test('losing edit rights stops saving', async () => {
  reset(); seed(fresh());
  const statuses = [], errors = [];
  const r = new RemoteState(m => errors.push(m), s => statuses.push(s));
  const state = loaded(r);
  handler = u => (u.includes('/rpc/ongeol_apply') ? json({ code: '42501', message: 'edit_access_denied' }, 403) : json({}));
  state.customers[0].phone = '010-1';
  r.write(state);
  await waitFor(() => statuses.includes('failed'));
  assert.equal(r.failed, true);
  assert.equal(r.retryTimer, null);
  assert.match(errors[0], /서버 저장 실패/);
});

test('polling merges changes from other devices only when nothing is unsaved', async () => {
  reset(); seed(fresh());
  const r = new RemoteState(() => {}, () => {});
  const state = loaded(r);
  let changes = 0; r.onRemoteChange = () => changes++;
  handler = u => (u.includes('/rpc/ongeol_pull') ? json({ mode: 'rows', seq: 3, staff: ['원장'], tables: {
    reservations: [{ id: 'R9', customer_id: 'C1', date: '2026-12-10', start_time: '15:00', minutes: 30, service: '', staff: '원장',
      room: '', status: 'CONFIRMED', archived: false, extra: {}, version: 1, deleted: false }] } }) : json({}));
  state.customers[0].phone = 'unsaved';
  assert.equal(await r.poll(), false, 'does not pull over unsaved edits');
  state.customers[0].phone = '';
  assert.equal(await r.poll(), true);
  assert.equal(changes, 1);
  assert.deepEqual(state.reservations.map(x => [x.id, x.time]), [['R9', '15:00']]);
  assert.deepEqual(state.staffNames, ['원장']);
  assert.equal(JSON.parse(calls.filter(c => c.url.includes('ongeol_pull')).at(-1).opts.body).p_since, 0);
  assert.equal(r.seq, 3);
});

test('password reset requests and password change use the documented REST calls', async () => {
  reset(); seed(fresh('A', 'R'));
  handler = u => json(u.includes('/auth/v1/user') ? { id: 'u1', email: 'owner@test.example' } : {});
  const r = new RemoteState(() => {});
  await r.recoverPassword('owner@test.example', 'https://app.test/');
  const rec = calls.find(c => c.url.includes('/auth/v1/recover'));
  assert.equal(rec.url, 'https://test123.supabase.co/auth/v1/recover?redirect_to=' + encodeURIComponent('https://app.test/'));
  assert.deepEqual(JSON.parse(rec.opts.body), { email: 'owner@test.example' });
  assert.equal(rec.opts.headers.Authorization, 'Bearer sb_publishable_test123');
  await r.updatePassword('new-password-123');
  const put = calls.find(c => c.url.endsWith('/auth/v1/user') && c.opts.method === 'PUT');
  assert.equal(JSON.parse(put.opts.body).password, 'new-password-123');
  assert.equal(put.opts.headers.Authorization, 'Bearer A');
  assert.equal(await r.logoutOtherDevices(), true);
  assert.ok(calls.some(c => c.url.endsWith('/auth/v1/logout?scope=others')));
});

test('auth error codes from Supabase are kept for Korean messages', async () => {
  reset();
  handler = () => json({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
  const r = new RemoteState(() => {});
  await assert.rejects(r.login('owner@test.example', 'wrong'), e => e.code === 'invalid_credentials' && e.status === 400);
});
