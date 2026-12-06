// The mapping between app objects and DB rows must be lossless, or a freshly loaded shop would look
// modified and be re-sent forever; and the diff must send exactly what changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canonical, TYPED, desiredRows, diffRows, buildState, mergeRows, revertToBase, serverRowToWritable, rowKey }
  from '../web/rowsync.js';

const serverRows = {
  customers: [{ id: 'C1', name: '김고객', phone: '010-1', extra: { tags: ['VIP'], history: [], marketingConsent: false }, version: 3, deleted: false }],
  reservations: [{ id: 'R1', customer_id: 'C1', date: '2026-12-10', start_time: '10:00', minutes: 60, service: '수분', staff: '원장',
    room: '관리실 A', status: 'CONFIRMED', archived: false, extra: { parking: true }, version: 1, deleted: false }],
  membership_passes: [{ id: 'PS1', customer_id: 'C1', name: '10회권', kind: 'COUNT', total_count: 10, total_amount: null,
    paid_amount: 900000, bonus_amount: 0, sold_on: '2026-12-01', expires_on: null, status: 'ACTIVE', extra: {}, version: 1, deleted: false }],
  treatments: [
    { id: 'T1', reservation_id: 'R1', customer_id: 'C1', date: '2026-12-10', service: '수분', staff: '원장', pay_type: 'membership',
      amount: 0, pass_id: 'PS1', voided: false, extra: { note: '좋음', inventoryMoves: [] }, version: 1, deleted: false },
    { id: 'T0', reservation_id: 'R1', customer_id: 'C1', date: '2026-12-09', service: '수분', staff: '원장', pay_type: 'CARD',
      amount: 50000, pass_id: null, voided: true, extra: { voidedAt: '2026-12-09', membershipId: 'OLD' }, version: 2, deleted: false },
  ],
  membership_ledger: [
    { id: 'L1', pass_id: 'PS1', customer_id: 'C1', type: 'ISSUE', count_delta: 10, amount_delta: 0, treatment_id: null,
      reservation_id: null, reverses_id: null, date: '2026-12-01', extra: { note: '10회권' }, version: 1, deleted: false },
    { id: 'L2', pass_id: 'PS1', customer_id: 'C1', type: 'CONSUME', count_delta: -1, amount_delta: 0, treatment_id: 'T1',
      reservation_id: 'R1', reverses_id: null, date: '2026-12-10', extra: {}, version: 1, deleted: false },
  ],
  payments: [{ id: 'PY1', customer_id: null, amount: 1000, method: 'CASH', reservation_id: null, pass_id: null, date: '2026-12-01',
    voided: false, extra: { memo: '' }, version: 1, deleted: false }],
  shop_records: [
    { kind: 'settings', id: 'rooms', data: { value: ['관리실 A'] }, version: 1, deleted: false },
    { kind: 'settings', id: 'shopConfig', data: { value: { name: '샵', cancelHours: 24 } }, version: 1, deleted: false },
    { kind: 'consultations', id: 'CO-1', data: { cid: 'C1', note: 'a' }, version: 1, deleted: false },
    { kind: 'consultations', id: 'CO-2', data: { cid: 'C1', note: 'b' }, version: 1, deleted: false },
    { kind: 'photos', id: 'PH1', data: { cid: 'C1', storagePath: 'x/y.jpg' }, version: 1, deleted: false },
    { kind: 'shopTasks', id: 'TS0', data: { title: 'gone' }, version: 2, deleted: true },
  ],
};
const load = () => buildState({ staff: ['원장'], tables: structuredClone(serverRows) });

test('every server row survives the round trip to an app object and back', () => {
  for (const m of TYPED) {
    for (const r of serverRows[m.table] || []) {
      const writable = Object.fromEntries(Object.entries(r).filter(([k]) => !['id', 'version', 'deleted'].includes(k)));
      assert.equal(canonical(serverRowToWritable(m.table, r)), canonical(writable), `${m.table}/${r.id}`);
    }
  }
});

test('a freshly loaded shop has nothing to send', () => {
  const { state, base } = load();
  assert.deepEqual(diffRows(state, base), []);
  assert.deepEqual(state.staffNames, ['원장']);
  assert.deepEqual(state.rooms, ['관리실 A']);
  assert.equal(state.shopTasks.length, 0, 'deleted rows are not loaded');
  assert.deepEqual(state.consultations.map(c => c.id), ['CO-2', 'CO-1'], 'newest first, as the app adds them');
  // Display-only fields the app adds do not count as changes.
  state.photos[0].dataUrl = 'https://signed.example/x';
  state.customers[0].membership = { name: '10회권', total: 10, used: 1 };
  assert.deepEqual(diffRows(state, base), []);
});

test('an edit sends only the changed row, with the version it was based on', () => {
  const { state, base } = load();
  state.reservations[0].status = 'ARRIVED';
  state.shopConfig.cancelHours = 12;
  state.followups.push({ id: 'F1', cid: 'C1', title: '연락', status: 'OPEN' });
  const changes = diffRows(state, base);
  assert.deepEqual(changes.map(c => [c.t, c.kind ?? null, c.id, c.op, c.v]), [
    ['reservations', null, 'R1', 'put', 1],
    ['shop_records', 'followups', 'F1', 'put', null],
    ['shop_records', 'settings', 'shopConfig', 'put', 1],
  ]);
  assert.equal(changes[0].row.status, 'ARRIVED');
  assert.equal(changes[0].row.start_time, '10:00');
  assert.deepEqual(changes[1].row, { kind: 'followups', data: { cid: 'C1', title: '연락', status: 'OPEN' } });
});

test('removing a record deletes it, but money records are never deleted', () => {
  const { state, base } = load();
  state.consultations.splice(0, 1);
  state.payments.splice(0, 1);
  const changes = diffRows(state, base);
  assert.deepEqual(changes.map(c => [c.t, c.kind, c.id, c.op, c.v]), [['shop_records', 'consultations', 'CO-2', 'del', 1]]);
  assert.deepEqual(changes[0].row, { kind: 'consultations' });
});

test('a pass is written before its ledger rows inside one batch', () => {
  const { state, base } = load();
  state.membershipUsages.push({ id: 'L3', membershipId: 'PS2', cid: 'C1', type: 'ISSUE', delta: 5, date: '2026-12-11' });
  state.membershipPasses.push({ id: 'PS2', cid: 'C1', name: '5회권', kind: 'COUNT', total: 5, paidAmount: 0, bonusAmount: 0,
    soldOn: '2026-12-11', expire: '', status: 'ACTIVE' });
  const order = diffRows(state, base).map(c => c.t);
  assert.deepEqual(order, ['membership_passes', 'membership_ledger']);
  assert.equal(diffRows(state, base)[0].row.expires_on, null);
});

test('pulled changes from another device are merged in', () => {
  const { state, base } = load();
  const r = mergeRows(state, base, {
    reservations: [{ ...serverRows.reservations[0], status: 'ARRIVED', version: 2 }],
    customers: [{ id: 'C2', name: '이고객', phone: '', extra: {}, version: 1, deleted: false }],
    shop_records: [{ kind: 'consultations', id: 'CO-1', data: {}, version: 2, deleted: true },
      { kind: 'consultations', id: 'CO-3', data: { cid: 'C2' }, version: 1, deleted: false }],
  });
  assert.equal(r.changed, true);
  assert.deepEqual(r.overwritten, []);
  assert.equal(state.reservations[0].status, 'ARRIVED');
  assert.deepEqual(state.customers.map(c => c.id), ['C1', 'C2']);
  assert.deepEqual(state.consultations.map(c => c.id), ['CO-3', 'CO-2']);
  assert.deepEqual(diffRows(state, base), []);
  // Our own write coming back with a version we already know changes nothing.
  assert.equal(mergeRows(state, base, { reservations: [{ ...serverRows.reservations[0], status: 'ARRIVED', version: 2 }] }).changed, false);
});

test('when the server changed a row this device also changed, the server wins and it is reported', () => {
  const { state, base } = load();
  state.customers[0].phone = '010-local';
  const r = mergeRows(state, base, { customers: [{ ...serverRows.customers[0], phone: '010-other', version: 4 }] });
  assert.deepEqual(r.overwritten, ['customers/C1']);
  assert.equal(state.customers[0].phone, '010-other');
  assert.deepEqual(diffRows(state, base), []);
});

test('a refused change is rolled back without touching other rows', () => {
  const { state, base } = load();
  state.photos[0].dataUrl = 'https://signed.example/x';
  state.reservations[0].time = '11:00';
  state.reservations.push({ id: 'R2', cid: 'C1', date: '2026-12-10', time: '10:00', minutes: 60, service: '', staff: '원장',
    room: '', status: 'CONFIRMED', archived: false });
  state.rooms = ['관리실 A', '관리실 B'];
  const keys = diffRows(state, base).map(c => c.key);
  revertToBase(state, base, keys);
  assert.deepEqual(state.reservations.map(r => [r.id, r.time]), [['R1', '10:00']]);
  assert.deepEqual(state.rooms, ['관리실 A']);
  assert.equal(state.photos[0].dataUrl, 'https://signed.example/x');
  assert.deepEqual(diffRows(state, base), []);
});

test('keys are unique per table and record kind', () => {
  assert.notEqual(rowKey('shop_records', 'X', 'followups'), rowKey('shop_records', 'X', 'waitlist'));
  assert.equal(desiredRows({ followups: [{ id: 'X' }], waitlist: [{ id: 'X' }] }).size, 2);
});
