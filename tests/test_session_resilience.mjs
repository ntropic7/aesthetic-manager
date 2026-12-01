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

test('saves survive a dropped connection and retry without losing edits', async () => {
  reset(); seed(fresh());
  const statuses = [], errors = [];
  const r = new RemoteState(m => errors.push(m), s => statuses.push(s));
  r.shopId = 'shop-1'; r.revision = 4;
  let attempts = 0;
  handler = u => {
    if (u.includes('/rpc/ongeol_save_state')) { attempts++; if (attempts === 1) throw new TypeError('Failed to fetch'); return json(5); }
    return json({});
  };
  assert.equal(r.write({ customers: [{ id: 'C1' }], reservations: [] }), true);
  await waitFor(() => statuses.includes('retrying'));
  assert.equal(r.failed, false);
  assert.deepEqual(r.pending.customers, [{ id: 'C1' }]);
  assert.equal(r.dirty, true);
  // A newer edit while waiting is saved immediately and replaces the queued snapshot.
  r.write({ customers: [{ id: 'C1' }, { id: 'C2' }], reservations: [] });
  await waitFor(() => statuses.at(-1) === 'saved');
  assert.equal(r.revision, 5);
  assert.equal(r.pending, null);
  assert.equal(r.retryTimer, null);
  assert.deepEqual(errors, []);
  const body = JSON.parse(calls.filter(c => c.url.includes('ongeol_save_state')).at(-1).opts.body);
  assert.equal(body.p_data.customers.length, 2);
});

test('a revision conflict still stops saving and tells the owner to reload', async () => {
  reset(); seed(fresh());
  const statuses = [], errors = [];
  const r = new RemoteState(m => errors.push(m), s => statuses.push(s));
  r.shopId = 'shop-1'; r.revision = 4;
  handler = u => (u.includes('/rpc/ongeol_save_state') ? json({ message: 'stale_revision', code: 'P0001' }, 400) : json({}));
  r.write({ customers: [], reservations: [] });
  await waitFor(() => statuses.includes('failed'));
  assert.equal(r.failed, true);
  assert.equal(r.retryTimer, null);
  assert.match(errors[0], /다른 기기/);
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
