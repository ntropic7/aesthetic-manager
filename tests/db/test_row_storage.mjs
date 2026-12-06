// Row storage (migration 008) against a real Postgres (PGlite), signed in as different users the
// way PostgREST would run the functions. Covers the guarantees the roadmap promises: concurrent
// devices, double deduction, overlapping bookings, retries, permissions and access logs.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDb, createUser, asUser, APPLIED_MIGRATIONS } from './harness.mjs';

const MIGRATIONS = [...APPLIED_MIGRATIONS, 'supabase/migrations/008_row_storage.sql', 'supabase/migrations/009_staff_refs_rows.sql'];

async function rpc(db, uid, sql, params = []) {
  return asUser(db, uid, async tx => (await tx.query(sql, params)).rows[0]?.r);
}
const apply = (db, uid, shop, changes, op = randomUUID()) =>
  rpc(db, uid, 'select public.ongeol_apply($1, $2, $3::jsonb) as r', [shop, op, JSON.stringify(changes)]);
const pull = (db, uid, shop, since = 0) =>
  rpc(db, uid, 'select public.ongeol_pull($1, $2) as r', [shop, since]);
async function rejects(promise, expected) {
  if (typeof expected === 'function') return assert.rejects(promise, expected);
  await assert.rejects(promise, e => { assert.equal(e.message, expected); return true; });
}

const customer = (id, extra = {}) => ({ name: '김고객', phone: '010-0000-0000', extra });
const reservation = (cid, over = {}) => ({
  customer_id: cid, date: '2026-12-10', start_time: '10:00', minutes: 60, service: '수분관리',
  staff: '원장', room: '관리실 A', status: 'CONFIRMED', archived: false, extra: {}, ...over });
const pass = (cid, total = 2) => ({
  customer_id: cid, name: '수분 2회권', kind: 'COUNT', total_count: total, total_amount: null,
  paid_amount: 180000, bonus_amount: 0, sold_on: '2026-12-01', expires_on: '2027-06-01', status: 'ACTIVE', extra: {} });
const ledger = (passId, cid, type, delta, over = {}) => ({
  pass_id: passId, customer_id: cid, type, count_delta: delta, amount_delta: 0, treatment_id: null,
  reservation_id: null, reverses_id: null, date: '2026-12-10', extra: {}, ...over });
const treatment = (rid, cid, over = {}) => ({
  reservation_id: rid, customer_id: cid, date: '2026-12-10', service: '수분관리', staff: '원장',
  pay_type: 'membership', amount: 0, pass_id: 'PS1', voided: false, extra: { note: '' }, ...over });
const payment = (cid, over = {}) => ({
  customer_id: cid, amount: 180000, method: 'CARD', reservation_id: null, pass_id: null,
  date: '2026-12-01', voided: false, extra: { memo: '' }, ...over });

// Starting Postgres in WASM takes seconds, so all tests share one database. Each test gets its own
// shop and users, and every query below is scoped to that shop.
let shared;
before(async () => { shared = await createDb({ migrations: MIGRATIONS }); });
const newUser = (db, role) => createUser(db, `${role}-${randomUUID()}@test.example`);

// One shop with an owner, a manager, a therapist and an outsider, on row storage, with one
// customer who has the recorded legal basis.
async function setup() {
  const db = shared;
  const owner = await newUser(db, 'owner');
  const manager = await newUser(db, 'manager');
  const therapist = await newUser(db, 'therapist');
  const outsider = await newUser(db, 'outsider');
  const shop = await rpc(db, owner, `select public.aesthetic_create_shop_v3('테스트샵', '원장') as r`);
  await db.query(`insert into public.shop_members(shop_id, user_id, role) values ($1, $2, 'manager'), ($1, $3, 'therapist')`,
    [shop, manager, therapist]);
  await rpc(db, owner, `select public.aesthetic_accept_shop_doc($1, 'processing_agreement', 'v1') as r`, [shop]);
  await rpc(db, owner, `select public.aesthetic_accept_shop_doc($1, 'shop_privacy_responsibility', 'v1') as r`, [shop]);
  const evidence = (cid, purpose, basis = 'consent') => rpc(db, owner,
    `select public.aesthetic_privacy_evidence($1, 'customer', $2, $3, $4, $5, 'v1') as r`,
    [shop, cid, purpose, basis, basis === 'contract' ? 'contract_necessity' : 'signed_paper']);
  await evidence('C1', 'customer_basic', 'contract');
  await rpc(db, owner, 'select public.ongeol_migrate_to_rows($1) as r', [shop]);
  await apply(db, owner, shop, [{ t: 'customers', id: 'C1', op: 'put', v: null, row: customer('C1') }]);
  return { db, owner, manager, therapist, outsider, shop, evidence };
}

test('the new schema applies on top of what production runs', async () => {
  const db = shared;
  const { rows } = await db.query(`select count(*)::int as n from pg_tables where schemaname = 'public'
    and tablename in ('customers','reservations','treatments','membership_passes','membership_ledger','payments',
                      'shop_records','audit_events','access_logs','applied_ops')`);
  assert.equal(rows[0].n, 10);
});

test('cut-over copies shop settings, and the old whole-document save is refused afterwards', async () => {
  const db = shared;
  const owner = await newUser(db, 'owner');
  const shop = await rpc(db, owner, `select public.aesthetic_create_shop_v3('테스트샵', '원장') as r`);
  await db.query(`update public.shops set storage_mode = 'document' where id = $1`, [shop]); // an existing shop
  const doc = await db.query('select revision, data from public.shop_states where shop_id = $1', [shop]);
  await rpc(db, owner, 'select public.ongeol_migrate_to_rows($1) as r', [shop]);
  const first = await pull(db, owner, shop);
  assert.equal(first.mode, 'rows');
  const settings = Object.fromEntries(first.tables.shop_records.map(r => [r.id, r.data.value]));
  assert.deepEqual(settings.rooms, doc.rows[0].data.rooms);
  assert.deepEqual(settings.shopConfig, doc.rows[0].data.shopConfig);
  assert.deepEqual(first.staff, ['원장']);
  await rejects(rpc(db, owner, `select public.ongeol_save_state($1, $2, $3::jsonb) as r`,
    [shop, doc.rows[0].revision, JSON.stringify(doc.rows[0].data)]), 'app_update_required');
  // Running the cut-over twice is harmless.
  await rpc(db, owner, 'select public.ongeol_migrate_to_rows($1) as r', [shop]);
});

test('a document that already holds customers is not migrated silently', async () => {
  const db = shared;
  const owner = await newUser(db, 'owner');
  const shop = await rpc(db, owner, `select public.aesthetic_create_shop_v3('테스트샵', '원장') as r`);
  await db.query(`update public.shops set storage_mode = 'document' where id = $1`, [shop]);
  await db.query(`update public.shop_states set data = jsonb_set(data, '{customers}', '[{"id":"C1","name":"x"}]') where shop_id = $1`, [shop]);
  await rejects(rpc(db, owner, 'select public.ongeol_migrate_to_rows($1) as r', [shop]), 'manual_migration_required');
});

test('customers still need the recorded legal basis, including separate consent for sensitive notes', async () => {
  const { db, owner, shop, evidence } = await setup();
  await rejects(apply(db, owner, shop, [{ t: 'customers', id: 'C2', op: 'put', v: null, row: customer('C2') }]),
    'customer_lawful_basis_missing');
  const v = (await pull(db, owner, shop)).tables.customers.find(c => c.id === 'C1').version;
  await rejects(apply(db, owner, shop, [{ t: 'customers', id: 'C1', op: 'put', v, row: customer('C1', { allergies: ['견과류'] }) }]),
    'separate_sensitive_consent_evidence_required');
  await evidence('C1', 'customer_sensitive');
  await apply(db, owner, shop, [{ t: 'customers', id: 'C1', op: 'put', v, row: customer('C1', { allergies: ['견과류'] }) }]);
});

test('two devices editing the same record: the second gets a conflict, not a silent overwrite', async () => {
  const { db, owner, manager, shop } = await setup();
  const v = (await pull(db, owner, shop)).tables.customers[0].version;
  await apply(db, owner, shop, [{ t: 'customers', id: 'C1', op: 'put', v, row: { ...customer('C1'), name: '김고객A' } }]);
  await rejects(apply(db, manager, shop, [{ t: 'customers', id: 'C1', op: 'put', v, row: { ...customer('C1'), name: '김고객B' } }]),
    'version_conflict');
  const rows = (await pull(db, owner, shop)).tables.customers;
  assert.equal(rows[0].name, '김고객A');
  assert.equal(rows[0].version, v + 1);
});

test('apply answers with one entry per change, in order, carrying the new versions', async () => {
  const { db, owner, shop } = await setup();
  const r = await apply(db, owner, shop, [
    { t: 'reservations', id: 'R1', op: 'put', v: null, row: reservation('C1') },
    { t: 'shop_records', id: 'TS1', op: 'put', v: null, row: { kind: 'shopTasks', data: { title: 'x' } } },
    { t: 'customers', id: 'C1', op: 'put', v: 1, row: { ...customer('C1'), phone: '010-9' } },
  ]);
  assert.deepEqual(r.rows, [
    { t: 'reservations', id: 'R1', version: 1 },
    { t: 'shop_records', id: 'TS1', kind: 'shopTasks', version: 1 },
    { t: 'customers', id: 'C1', version: 2 },
  ]);
  assert.equal(typeof r.seq, 'number');
});

test('two devices editing different records both succeed', async () => {
  const { db, owner, manager, shop } = await setup();
  await apply(db, owner, shop, [{ t: 'reservations', id: 'R1', op: 'put', v: null, row: reservation('C1') }]);
  await apply(db, manager, shop, [{ t: 'reservations', id: 'R2', op: 'put', v: null,
    row: reservation('C1', { start_time: '11:00' }) }]);
  assert.equal((await pull(db, owner, shop)).tables.reservations.length, 2);
});

test('a retried save with the same op id is applied once', async () => {
  const { db, owner, shop } = await setup();
  const op = randomUUID();
  const changes = [{ t: 'reservations', id: 'R1', op: 'put', v: null, row: reservation('C1') }];
  const first = await apply(db, owner, shop, changes, op);
  const second = await apply(db, owner, shop, changes, op);
  assert.deepEqual(second, first);
  const { rows } = await db.query(`select version from public.reservations where shop_id = $1 and id = 'R1'`, [shop]);
  assert.equal(rows[0].version, 1);
  const seq = await db.query('select change_seq from public.shops where id = $1', [shop]);
  assert.equal(Number(seq.rows[0].change_seq), first.seq);
});

test('a failed batch writes nothing', async () => {
  const { db, owner, shop } = await setup();
  await rejects(apply(db, owner, shop, [
    { t: 'reservations', id: 'R1', op: 'put', v: null, row: reservation('C1') },
    { t: 'reservations', id: 'R2', op: 'put', v: null, row: reservation('C1') }, // same staff, same time
  ]), 'reservation_conflict');
  const { rows } = await db.query('select count(*)::int as n from public.reservations where shop_id = $1', [shop]);
  assert.equal(rows[0].n, 0);
});

test('bookings cannot overlap for the same staff member or room', async () => {
  const { db, owner, shop } = await setup();
  await apply(db, owner, shop, [{ t: 'reservations', id: 'R1', op: 'put', v: null, row: reservation('C1') }]);
  await rejects(apply(db, owner, shop, [{ t: 'reservations', id: 'R2', op: 'put', v: null,
    row: reservation('C1', { start_time: '10:30', room: '관리실 B' }) }]), 'reservation_conflict');
  await rejects(apply(db, owner, shop, [{ t: 'reservations', id: 'R2', op: 'put', v: null,
    row: reservation('C1', { start_time: '10:30', staff: '실장' }) }]), 'reservation_conflict');
  // Back to back, a different day, or a cancelled booking do not block.
  await apply(db, owner, shop, [
    { t: 'reservations', id: 'R2', op: 'put', v: null, row: reservation('C1', { start_time: '11:00' }) },
    { t: 'reservations', id: 'R3', op: 'put', v: null, row: reservation('C1', { date: '2026-12-11' }) },
    { t: 'reservations', id: 'R4', op: 'put', v: null, row: reservation('C1', { status: 'CANCELLED' }) },
  ]);
});

// Sells a 2-visit pass to C1: the pass, its ISSUE row and the card payment in one batch.
async function sellPass(db, uid, shop, total = 2) {
  await apply(db, uid, shop, [
    { t: 'membership_passes', id: 'PS1', op: 'put', v: null, row: pass('C1', total) },
    { t: 'membership_ledger', id: 'L1', op: 'put', v: null, row: ledger('PS1', 'C1', 'ISSUE', total) },
    { t: 'payments', id: 'PY1', op: 'put', v: null, row: payment('C1', { pass_id: 'PS1' }) },
  ]);
}
async function complete(db, uid, shop, rid, tid, lid, rv, at = {}) {
  return apply(db, uid, shop, [
    { t: 'reservations', id: rid, op: 'put', v: rv, row: reservation('C1', { ...at, status: 'COMPLETED' }) },
    { t: 'treatments', id: tid, op: 'put', v: null, row: treatment(rid, 'C1') },
    { t: 'membership_ledger', id: lid, op: 'put', v: null,
      row: ledger('PS1', 'C1', 'CONSUME', -1, { treatment_id: tid, reservation_id: rid }) },
  ]);
}
async function balance(db, shop) {
  const { rows } = await db.query(`select coalesce(sum(count_delta), 0)::int as n from public.membership_ledger
    where shop_id = $1 and pass_id = 'PS1'`, [shop]);
  return rows[0].n;
}

test('membership: a completed visit deducts once, even when two devices complete it', async () => {
  const { db, owner, manager, shop } = await setup();
  await sellPass(db, owner, shop);
  await apply(db, owner, shop, [{ t: 'reservations', id: 'R1', op: 'put', v: null, row: reservation('C1') }]);
  await complete(db, owner, shop, 'R1', 'T1', 'L2', 1);
  await rejects(complete(db, manager, shop, 'R1', 'T2', 'L3', 1), 'version_conflict');
  // Even a client that skips the reservation update cannot add a second treatment or deduction.
  await rejects(apply(db, manager, shop, [
    { t: 'treatments', id: 'T2', op: 'put', v: null, row: treatment('R1', 'C1') },
    { t: 'membership_ledger', id: 'L3', op: 'put', v: null,
      row: ledger('PS1', 'C1', 'CONSUME', -1, { treatment_id: 'T2', reservation_id: 'R1' }) },
  ]), e => /treatments_one_active_per_reservation|duplicate key/.test(e.message));
  assert.equal(await balance(db, shop), 1);
});

test('membership: the balance can never go below zero', async () => {
  const { db, owner, shop } = await setup();
  await sellPass(db, owner, shop, 1);
  await apply(db, owner, shop, [
    { t: 'reservations', id: 'R1', op: 'put', v: null, row: reservation('C1') },
    { t: 'reservations', id: 'R2', op: 'put', v: null, row: reservation('C1', { start_time: '12:00' }) },
  ]);
  await complete(db, owner, shop, 'R1', 'T1', 'L2', 1);
  await rejects(complete(db, owner, shop, 'R2', 'T2', 'L3', 1, { start_time: '12:00' }), 'membership_balance_insufficient');
  assert.equal(await balance(db, shop), 0);
});

test('membership: a membership treatment needs its deduction, and undoing it needs the reversal', async () => {
  const { db, owner, shop } = await setup();
  await sellPass(db, owner, shop);
  await apply(db, owner, shop, [{ t: 'reservations', id: 'R1', op: 'put', v: null, row: reservation('C1') }]);
  await rejects(apply(db, owner, shop, [
    { t: 'reservations', id: 'R1', op: 'put', v: 1, row: reservation('C1', { status: 'COMPLETED' }) },
    { t: 'treatments', id: 'T1', op: 'put', v: null, row: treatment('R1', 'C1') },
  ]), 'membership_treatment_needs_one_deduction');
  await complete(db, owner, shop, 'R1', 'T1', 'L2', 1);
  await rejects(apply(db, owner, shop, [
    { t: 'treatments', id: 'T1', op: 'put', v: 1, row: treatment('R1', 'C1', { voided: true }) },
  ]), 'voided_treatment_deduction_not_reversed');
  await apply(db, owner, shop, [
    { t: 'reservations', id: 'R1', op: 'put', v: 2, row: reservation('C1', { status: 'ARRIVED' }) },
    { t: 'treatments', id: 'T1', op: 'put', v: 1, row: treatment('R1', 'C1', { voided: true }) },
    { t: 'membership_ledger', id: 'L3', op: 'put', v: null,
      row: ledger('PS1', 'C1', 'REVERSAL', 1, { treatment_id: 'T1', reservation_id: 'R1', reverses_id: 'L2' }) },
  ]);
  assert.equal(await balance(db, shop), 2);
  // The same deduction cannot be reversed twice.
  await rejects(apply(db, owner, shop, [{ t: 'membership_ledger', id: 'L4', op: 'put', v: null,
    row: ledger('PS1', 'C1', 'REVERSAL', 1, { treatment_id: 'T1', reservation_id: 'R1', reverses_id: 'L2' }) }]),
  e => /membership_ledger_one_reversal|duplicate key/.test(e.message));
  // The visit can be completed again afterwards.
  await complete(db, owner, shop, 'R1', 'T2', 'L5', 3);
  assert.equal(await balance(db, shop), 1);
});

test('money records cannot be edited, deleted or un-voided', async () => {
  const { db, owner, shop } = await setup();
  await sellPass(db, owner, shop);
  await rejects(apply(db, owner, shop, [{ t: 'payments', id: 'PY1', op: 'put', v: 1,
    row: payment('C1', { pass_id: 'PS1', amount: 1000 }) }]), 'money_record_is_immutable');
  await rejects(apply(db, owner, shop, [{ t: 'payments', id: 'PY1', op: 'del', v: 1 }]), 'money_records_cannot_be_deleted');
  await rejects(apply(db, owner, shop, [{ t: 'membership_ledger', id: 'L1', op: 'put', v: 1,
    row: ledger('PS1', 'C1', 'ISSUE', 5) }]), 'money_record_is_immutable');
  await rejects(apply(db, owner, shop, [{ t: 'membership_passes', id: 'PS1', op: 'put', v: 1,
    row: { ...pass('C1'), total_count: 10 } }]), 'money_record_is_immutable');
  await apply(db, owner, shop, [{ t: 'payments', id: 'PY1', op: 'put', v: 1, row: payment('C1', { pass_id: 'PS1', voided: true }) }]);
  await rejects(apply(db, owner, shop, [{ t: 'payments', id: 'PY1', op: 'put', v: 2,
    row: payment('C1', { pass_id: 'PS1', voided: false }) }]), 'void_cannot_be_undone');
  // Notes on a pass can change; its name and expiry too.
  await apply(db, owner, shop, [{ t: 'membership_passes', id: 'PS1', op: 'put', v: 1,
    row: { ...pass('C1'), name: '수분 2회권 (연장)', expires_on: '2027-12-01', extra: { note: '연장' } } }]);
});

test('a deduction must match its pass and an issue must match the pass size', async () => {
  const { db, owner, shop } = await setup();
  await rejects(apply(db, owner, shop, [
    { t: 'membership_passes', id: 'PS1', op: 'put', v: null, row: pass('C1', 2) },
    { t: 'membership_ledger', id: 'L1', op: 'put', v: null, row: ledger('PS1', 'C1', 'ISSUE', 3) },
  ]), 'membership_issue_must_match_pass');
  await rejects(apply(db, owner, shop, [
    { t: 'membership_passes', id: 'PS1', op: 'put', v: null, row: pass('C1', 2) },
    { t: 'membership_ledger', id: 'L1', op: 'put', v: null, row: ledger('PS1', 'C1', 'ADJUST', 1) },
  ]), 'membership_not_issued');
});

test('pull returns only what changed since the last pull, including deletions', async () => {
  const { db, owner, shop } = await setup();
  const first = await pull(db, owner, shop);
  await apply(db, owner, shop, [{ t: 'shop_records', id: 'TS1', op: 'put', v: null,
    row: { kind: 'shopTasks', data: { title: '재고 확인', done: false } } }]);
  const second = await pull(db, owner, shop, first.seq);
  assert.equal(second.tables.customers.length, 0);
  assert.deepEqual(second.tables.shop_records.map(r => [r.kind, r.id, r.deleted]), [['shopTasks', 'TS1', false]]);
  await apply(db, owner, shop, [{ t: 'shop_records', id: 'TS1', op: 'del', v: 1, row: { kind: 'shopTasks' } }]);
  const third = await pull(db, owner, shop, second.seq);
  assert.deepEqual(third.tables.shop_records.map(r => [r.id, r.deleted, r.version]), [['TS1', true, 2]]);
  assert.equal((await pull(db, owner, shop, third.seq)).tables.shop_records.length, 0);
});

test('who may read and write', async () => {
  const { db, owner, manager, therapist, outsider, shop } = await setup();
  await sellPass(db, owner, shop);
  await apply(db, manager, shop, [{ t: 'reservations', id: 'R1', op: 'put', v: null, row: reservation('C1') }]);
  await rejects(apply(db, therapist, shop, [{ t: 'reservations', id: 'R2', op: 'put', v: null,
    row: reservation('C1', { start_time: '15:00' }) }]), 'edit_access_denied');
  await rejects(apply(db, outsider, shop, [{ t: 'reservations', id: 'R2', op: 'put', v: null,
    row: reservation('C1', { start_time: '15:00' }) }]), 'edit_access_denied');
  await rejects(pull(db, outsider, shop), 'access_denied');
  await assert.rejects(pull(db, null, shop), /permission denied for function ongeol_pull/);
  const seen = await pull(db, therapist, shop);
  assert.equal(seen.role, 'therapist');
  assert.equal(seen.tables.reservations.length, 1);
  assert.equal(seen.tables.payments, undefined);
  // The tables themselves are closed to the REST API; only the functions above can reach them.
  await assert.rejects(asUser(db, owner, tx => tx.query('select * from public.customers')), /permission denied/);
  await assert.rejects(asUser(db, owner, tx => tx.query(`delete from public.membership_ledger`)), /permission denied/);
});

test('loads of customer data are logged, and changes are audited without copying personal values', async () => {
  const { db, owner, manager, shop } = await setup();
  await pull(db, manager, shop);
  const logs = await db.query(`select user_id, action, detail from public.access_logs where shop_id = $1 order by id`, [shop]);
  assert.equal(logs.rows.at(-1).user_id, manager);
  assert.equal(logs.rows.at(-1).action, 'LOAD_ALL');
  assert.equal(logs.rows.at(-1).detail.counts.customers, 1);
  // An empty poll is not logged.
  const before = logs.rows.length;
  const { seq } = await pull(db, manager, shop);
  await pull(db, manager, shop, seq);
  assert.equal((await db.query('select count(*)::int as n from public.access_logs where shop_id = $1', [shop])).rows[0].n, before + 1);

  await apply(db, owner, shop, [{ t: 'customers', id: 'C1', op: 'put', v: 1,
    row: { ...customer('C1'), phone: '010-1234-5678', extra: { notes: '주차 필요' } } }]);
  const audit = await db.query(`select actor, action, changed, detail from public.audit_events
    where shop_id = $1 and table_name = 'customers' order by id`, [shop]);
  const last = audit.rows.at(-1);
  assert.equal(last.actor, owner);
  assert.equal(last.action, 'UPDATE');
  assert.deepEqual(last.changed, ['extra.notes', 'phone']);
  assert.doesNotMatch(JSON.stringify(last.detail), /1234|주차/);
  await sellPass(db, owner, shop);
  const money = await db.query(`select detail from public.audit_events where shop_id = $1 and table_name = 'payments'`, [shop]);
  assert.equal(money.rows[0].detail.amount, 180000);
});

test('unknown tables, fields and malformed ids are rejected', async () => {
  const { db, owner, shop } = await setup();
  await rejects(apply(db, owner, shop, [{ t: 'shop_members', id: 'x', op: 'put', v: null, row: {} }]), 'unknown_table');
  await rejects(apply(db, owner, shop, [{ t: 'customers', id: 'C9', op: 'put', v: null,
    row: { ...customer('C9'), shop_id: randomUUID() } }]), 'unknown_field');
  await rejects(apply(db, owner, shop, [{ t: 'customers', id: "C9'; drop table x; --", op: 'put', v: null,
    row: customer('C9') }]), 'invalid_id');
  await rejects(apply(db, owner, shop, [{ t: 'shop_records', id: 'X1', op: 'put', v: null,
    row: { kind: 'secrets', data: {} } }]), e => /shop_records_kind_check|check constraint/.test(e.message));
});

test('staff: open bookings and records block removal; history does not; reassign moves them', async () => {
  const { db, owner, shop } = await setup();
  const kim = await rpc(db, owner, `select public.aesthetic_create_staff_v2($1, '김실장', null, 'therapist') as r`, [shop]);
  await apply(db, owner, shop, [
    { t: 'reservations', id: 'R1', op: 'put', v: null, row: reservation('C1', { staff: '김실장' }) },
    { t: 'reservations', id: 'R0', op: 'put', v: null, row: reservation('C1', { staff: '김실장', date: '2026-12-01', status: 'COMPLETED' }) },
    { t: 'shop_records', id: 'SF1', op: 'put', v: null, row: { kind: 'staffShifts', data: { staff: '김실장', date: '2026-12-24', type: 'OFF' } } },
  ]);
  assert.deepEqual(await rpc(db, owner, 'select public.aesthetic_staff_dependencies($1, $2) as r', [shop, kim]),
    { reservations: 1, staffShifts: 1 });
  await rejects(rpc(db, owner, 'select public.aesthetic_delete_staff($1, $2) as r', [shop, kim]), 'staff_has_dependencies_reassign_first');
  await rejects(rpc(db, owner, `select public.aesthetic_update_staff_v2($1, $2, '김부장', null, 'therapist', true) as r`, [shop, kim]),
    'staff_name_in_use_reassign_first');

  const boss = (await db.query(`select id from public.staff_profiles where shop_id = $1 and name = '원장'`, [shop])).rows[0].id;
  const before = await pull(db, owner, shop);
  await rpc(db, owner, 'select public.aesthetic_reassign_staff($1, $2, $3) as r', [shop, kim, boss]);
  const moved = await pull(db, owner, shop, before.seq);
  assert.deepEqual(moved.tables.reservations.map(r => [r.id, r.staff, r.version]), [['R1', '원장', 2]]);
  assert.deepEqual(moved.tables.shop_records.map(r => [r.id, r.data.staff]), [['SF1', '원장']]);
  const history = await db.query(`select staff from public.reservations where shop_id = $1 and id = 'R0'`, [shop]);
  assert.equal(history.rows[0].staff, '김실장', 'completed visits keep the name they were done under');
  assert.deepEqual(await rpc(db, owner, 'select public.aesthetic_staff_dependencies($1, $2) as r', [shop, kim]), {});
  assert.equal(await rpc(db, owner, 'select public.aesthetic_delete_staff($1, $2) as r', [shop, kim]), true);
});

test('staff: reassigning onto someone already booked at that time moves nothing', async () => {
  const { db, owner, shop } = await setup();
  const kim = await rpc(db, owner, `select public.aesthetic_create_staff_v2($1, '김실장', null, 'therapist') as r`, [shop]);
  const boss = (await db.query(`select id from public.staff_profiles where shop_id = $1 and name = '원장'`, [shop])).rows[0].id;
  await apply(db, owner, shop, [
    { t: 'reservations', id: 'R1', op: 'put', v: null, row: reservation('C1', { staff: '김실장', room: '관리실 B' }) },
    { t: 'reservations', id: 'R2', op: 'put', v: null, row: reservation('C1', { staff: '원장', room: '관리실 A' }) },
  ]);
  await rejects(rpc(db, owner, 'select public.aesthetic_reassign_staff($1, $2, $3) as r', [shop, kim, boss]), 'reservation_conflict');
  const rows = await db.query(`select id, staff from public.reservations where shop_id = $1 order by id`, [shop]);
  assert.deepEqual(rows.rows.map(r => [r.id, r.staff]), [['R1', '김실장'], ['R2', '원장']]);
});
