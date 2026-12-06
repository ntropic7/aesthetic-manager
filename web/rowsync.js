/**
 * Maps the app's in-memory state (arrays of plain objects, as app.js has always used) to the row
 * tables of supabase/migrations/008_row_storage.sql, and works out which rows changed.
 *
 * The app keeps mutating `state` and calling save(). Instead of uploading the whole document, the
 * sync layer diffs the state against the last version it knows the server has (the "base") and
 * sends only the changed rows, each with the version it was based on.
 *
 * Invariant the tests check: toRow(fromRow(row)) equals row for every row the server can return,
 * so a freshly loaded state never looks modified.
 */

const omit = (obj, keys) => { const out = { ...obj }; for (const k of keys) delete out[k]; return out; };
const orNull = v => (v === undefined || v === '' ? null : v);

/** JSON with sorted keys and without undefined values, for comparing rows. */
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(v => (v === undefined ? 'null' : canonical(v))).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().filter(k => value[k] !== undefined)
      .map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  return JSON.stringify(value === undefined ? null : value);
}

/** Collections stored in typed tables: app key -> table, mapping. Order matters: it is the write order
 *  inside a batch (a ledger row is checked against its pass as it is inserted). */
export const TYPED = [
  {
    key: 'customers', table: 'customers',
    toRow: c => ({ name: c.name ?? '', phone: c.phone ?? '', extra: omit(c, ['id', 'name', 'phone', 'membership']) }),
    fromRow: r => ({ ...r.extra, id: r.id, name: r.name, phone: r.phone }),
  },
  {
    key: 'reservations', table: 'reservations',
    toRow: r => ({
      customer_id: r.cid, date: r.date, start_time: r.time, minutes: Number(r.minutes),
      service: r.service ?? '', staff: r.staff ?? '', room: r.room ?? '', status: r.status, archived: !!r.archived,
      extra: omit(r, ['id', 'cid', 'date', 'time', 'minutes', 'service', 'staff', 'room', 'status', 'archived']),
    }),
    fromRow: r => ({
      ...r.extra, id: r.id, cid: r.customer_id, date: r.date, time: r.start_time, minutes: r.minutes,
      service: r.service, staff: r.staff, room: r.room, status: r.status, archived: r.archived,
    }),
  },
  {
    key: 'membershipPasses', table: 'membership_passes',
    toRow: p => {
      const amount = p.kind === 'AMOUNT';
      return {
        customer_id: p.cid, name: p.name ?? '', kind: amount ? 'AMOUNT' : 'COUNT',
        total_count: amount ? null : Number(p.total), total_amount: amount ? Number(p.total) : null,
        paid_amount: Number(p.paidAmount || 0), bonus_amount: Number(p.bonusAmount || 0),
        sold_on: p.soldOn, expires_on: orNull(p.expire), status: p.status || 'ACTIVE',
        extra: omit(p, ['id', 'cid', 'name', 'kind', 'total', 'paidAmount', 'bonusAmount', 'soldOn', 'expire', 'status']),
      };
    },
    fromRow: r => ({
      ...r.extra, id: r.id, cid: r.customer_id, name: r.name, kind: r.kind,
      total: r.kind === 'AMOUNT' ? r.total_amount : r.total_count, paidAmount: r.paid_amount, bonusAmount: r.bonus_amount,
      soldOn: r.sold_on, expire: r.expires_on, status: r.status,
    }),
  },
  {
    key: 'treatments', table: 'treatments',
    toRow: t => {
      const viaPass = t.payType === 'membership';
      const extra = omit(t, ['id', 'reservationId', 'cid', 'date', 'service', 'staff', 'payType', 'amount', 'voided',
        ...(viaPass ? ['membershipId'] : [])]);
      return {
        reservation_id: t.reservationId, customer_id: t.cid, date: t.date, service: t.service ?? '', staff: t.staff ?? '',
        pay_type: t.payType, amount: Number(t.amount || 0), pass_id: viaPass ? (t.membershipId ?? null) : null,
        voided: !!t.voided, extra,
      };
    },
    fromRow: r => ({
      ...r.extra, id: r.id, reservationId: r.reservation_id, cid: r.customer_id, date: r.date, service: r.service,
      staff: r.staff, payType: r.pay_type, amount: r.amount, voided: r.voided,
      ...(r.pass_id !== null ? { membershipId: r.pass_id } : {}),
    }),
  },
  {
    key: 'membershipUsages', table: 'membership_ledger',
    toRow: u => ({
      pass_id: u.membershipId, customer_id: u.cid, type: u.type, count_delta: Number(u.delta || 0),
      amount_delta: Number(u.amountDelta || 0), treatment_id: u.treatmentId ?? null,
      reservation_id: u.reservationId ?? null, reverses_id: u.reversesId ?? null, date: u.date,
      extra: omit(u, ['id', 'membershipId', 'cid', 'type', 'delta', 'amountDelta', 'treatmentId', 'reservationId',
        'reversesId', 'date']),
    }),
    fromRow: r => ({
      ...r.extra, id: r.id, membershipId: r.pass_id, cid: r.customer_id, type: r.type, delta: r.count_delta,
      amountDelta: r.amount_delta, treatmentId: r.treatment_id, reservationId: r.reservation_id,
      reversesId: r.reverses_id, date: r.date,
    }),
  },
  {
    key: 'payments', table: 'payments',
    toRow: p => ({
      customer_id: p.cid || null, amount: Number(p.amount), method: p.type, reservation_id: p.reservationId ?? null,
      pass_id: p.membershipId ?? null, date: p.date, voided: !!p.voided,
      extra: omit(p, ['id', 'cid', 'amount', 'type', 'reservationId', 'membershipId', 'date', 'voided']),
    }),
    fromRow: r => ({
      ...r.extra, id: r.id, cid: r.customer_id, amount: r.amount, type: r.method, reservationId: r.reservation_id,
      membershipId: r.pass_id, date: r.date, voided: r.voided,
    }),
  },
];

/** Collections stored one record per row in shop_records (kind = the app key). */
export const RECORD_KINDS = ['consultations', 'followups', 'waitlist', 'inventory', 'staffShifts', 'shopTasks',
  'messageQueue', 'messageDrafts', 'campaigns', 'intakeForms', 'consents', 'photos', 'snapshots', 'services', 'hygieneTasks'];
/** Whole values stored as shop_records kind 'settings', id = the app key. */
export const SETTINGS_KEYS = ['rooms', 'shopConfig', 'marketingPlaybook'];
/** Newest-first collections (the app adds to the front of these). */
const NEWEST_FIRST = new Set(['consultations']);

const recordToRow = (kind, item) => ({ kind, data: omit(item, kind === 'photos' ? ['id', 'dataUrl'] : ['id']) });
const recordFromRow = r => ({ ...r.data, id: r.id });

export const rowKey = (table, id, kind) => (table === 'shop_records' ? `shop_records/${kind}/${id}` : `${table}/${id}`);

/** Every row the local state wants the server to hold: Map key -> {t, id, kind, row}. */
export function desiredRows(state) {
  const out = new Map();
  for (const m of TYPED) {
    for (const obj of state[m.key] || []) {
      if (!obj || obj.id == null) continue;
      out.set(rowKey(m.table, obj.id), { t: m.table, id: String(obj.id), row: m.toRow(obj) });
    }
  }
  for (const kind of RECORD_KINDS) {
    for (const item of state[kind] || []) {
      if (!item || item.id == null) continue;
      out.set(rowKey('shop_records', item.id, kind), { t: 'shop_records', id: String(item.id), kind, row: recordToRow(kind, item) });
    }
  }
  for (const id of SETTINGS_KEYS) {
    if (state[id] === undefined) continue;
    out.set(rowKey('shop_records', id, 'settings'),
      { t: 'shop_records', id, kind: 'settings', row: { kind: 'settings', data: { value: state[id] } } });
  }
  return out;
}

/** Writable part of a row as the server returned it, in the shape toRow produces. */
export function serverRowToWritable(table, r) {
  if (table === 'shop_records') return { kind: r.kind, data: r.data };
  const m = TYPED.find(x => x.table === table);
  return m.toRow(m.fromRow(r));
}

/**
 * Rows to send: new, changed or removed relative to base (Map key -> {version, json, deleted}).
 * Returns changes in table order, then in state order, so passes precede their ledger rows.
 */
export function diffRows(state, base) {
  const desired = desiredRows(state);
  const changes = [];
  for (const [key, d] of desired) {
    const b = base.get(key);
    const json = canonical(d.row);
    if (!b) changes.push({ key, json, t: d.t, id: d.id, ...(d.kind ? { kind: d.kind } : {}), op: 'put', v: null, row: d.row });
    else if (b.deleted || b.json !== json) {
      changes.push({ key, json, t: d.t, id: d.id, ...(d.kind ? { kind: d.kind } : {}), op: 'put', v: b.version, row: d.row });
    }
  }
  for (const [key, b] of base) {
    if (b.deleted || desired.has(key)) continue;
    const [t, ...rest] = key.split('/');
    const kind = t === 'shop_records' ? rest[0] : undefined;
    const id = t === 'shop_records' ? rest.slice(1).join('/') : rest.join('/');
    // Money and ledger rows are never deleted; the server would refuse. Their removal from local
    // state can only be a bug, so it is not sent.
    if (['treatments', 'payments', 'membership_passes', 'membership_ledger'].includes(t)) continue;
    changes.push({ key, t, id, ...(kind ? { kind, row: { kind } } : {}), op: 'del', v: b.version });
  }
  return changes;
}

/** Builds app state and base from a full pull. */
export function buildState(pull) {
  const state = { weekSeeded: true, audits: [], staffNames: [...(pull.staff || [])] };
  const base = new Map();
  for (const m of TYPED) state[m.key] = [];
  for (const kind of RECORD_KINDS) state[kind] = [];
  mergeRows(state, base, pull.tables || {});
  return { state, base };
}

/**
 * Merges pulled rows into state and base, the server's version winning. Returns
 * {changed, overwritten}: overwritten lists local edits that had not been saved and were replaced.
 */
export function mergeRows(state, base, tables) {
  let changed = false;
  const overwritten = [];
  const apply = (table, r, collection, toObj, settingsId) => {
    const key = rowKey(table, r.id, r.kind);
    const b = base.get(key);
    if (b && b.version >= r.version) return;
    const writable = serverRowToWritable(table, r);
    if (b && !r.deleted) {
      const local = currentRow(state, table, r.kind, r.id);
      if (local !== undefined && canonical(local) !== b.json && canonical(local) !== canonical(writable)) overwritten.push(key);
    }
    base.set(key, { version: r.version, json: canonical(writable), deleted: !!r.deleted });
    changed = true;
    if (settingsId) {
      if (!r.deleted) state[settingsId] = r.data?.value;
      return;
    }
    const list = state[collection] || (state[collection] = []);
    const i = list.findIndex(x => x && String(x.id) === String(r.id));
    if (r.deleted) { if (i >= 0) list.splice(i, 1); return; }
    const obj = toObj(r);
    if (table === 'shop_records' && r.kind === 'photos' && i >= 0 && list[i].dataUrl) obj.dataUrl = list[i].dataUrl;
    if (i >= 0) list[i] = obj;
    else if (NEWEST_FIRST.has(collection)) list.unshift(obj);
    else list.push(obj);
  };
  for (const m of TYPED) for (const r of tables[m.table] || []) apply(m.table, r, m.key, m.fromRow);
  for (const r of tables.shop_records || []) {
    if (r.kind === 'settings') { if (SETTINGS_KEYS.includes(r.id)) apply('shop_records', r, null, null, r.id); }
    else if (RECORD_KINDS.includes(r.kind)) apply('shop_records', r, r.kind, recordFromRow);
  }
  return { changed, overwritten };
}

function currentRow(state, table, kind, id) {
  if (table === 'shop_records') {
    if (kind === 'settings') return state[id] === undefined ? undefined : { kind, data: { value: state[id] } };
    const item = (state[kind] || []).find(x => x && String(x.id) === String(id));
    return item ? recordToRow(kind, item) : undefined;
  }
  const m = TYPED.find(x => x.table === table);
  const obj = (state[m.key] || []).find(x => x && String(x.id) === String(id));
  return obj ? m.toRow(obj) : undefined;
}

/**
 * Puts local state back to what the server is known to hold, for rows whose unsaved local
 * changes the server refused. Rows without local changes are left untouched (keeping e.g. photo URLs).
 */
export function revertToBase(state, base, keys) {
  for (const key of keys) {
    const [table, ...rest] = key.split('/');
    const kind = table === 'shop_records' ? rest[0] : undefined;
    const id = table === 'shop_records' ? rest.slice(1).join('/') : rest.join('/');
    const b = base.get(key);
    if (table === 'shop_records' && kind === 'settings') {
      if (b && !b.deleted) state[id] = JSON.parse(b.json).data.value;
      continue;
    }
    const m = TYPED.find(x => x.table === table);
    const collection = m ? m.key : kind;
    const list = state[collection] || (state[collection] = []);
    const i = list.findIndex(x => x && String(x.id) === String(id));
    if (!b || b.deleted) { if (i >= 0) list.splice(i, 1); continue; }
    const row = JSON.parse(b.json);
    const obj = m ? m.fromRow({ ...row, id }) : recordFromRow({ id, data: row.data });
    if (i >= 0) list[i] = obj; else list.push(obj);
  }
}
