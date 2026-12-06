// A local stand-in for Supabase, for end-to-end browser tests: real Postgres (PGlite) with every
// migration production runs plus 008/009, behind the subset of the Auth and PostgREST HTTP API the app
// uses. Functions and tables run as the signed-in user exactly like PostgREST does (SET ROLE
// authenticated + request.jwt.claims), and database errors map to the HTTP statuses PostgREST uses.
//
// Usage: node tests/db/pgrest_server.mjs <port>      prints "READY <port>" when listening.
// Test hooks: POST /__sql {"sql": "..."} runs SQL as the database owner and returns the rows.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { createDb, APPLIED_MIGRATIONS } from './harness.mjs';

const port = Number(process.argv[2] || 54329);
const db = await createDb({ migrations: [...APPLIED_MIGRATIONS,
  'supabase/migrations/008_row_storage.sql', 'supabase/migrations/009_staff_refs_rows.sql'] });
const tokens = new Map(); // access or refresh token -> user id

const httpStatus = (code, signedIn) => {
  if (code === '42501') return signedIn ? 403 : 401;
  if (code === '23503' || code === '23505') return 409;
  if (code === 'P0001') return 400;
  if (code === '42883' || code === '42P01') return 404;
  if (/^08/.test(code)) return 503;
  if (/^(09|25|2D|38|39|3B|40|54|55|57|58|F0|HV|P0|XX)/.test(code) || code === '42P17' || code === '53400') return 500;
  if (/^53/.test(code)) return 503;
  if (/^(0L|0P|28)/.test(code)) return 403;
  return 400;
};

async function asUser(userId, fn) {
  return db.transaction(async tx => {
    const role = userId ? 'authenticated' : 'anon';
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(userId ? { sub: userId, role } : { role })]);
    await tx.exec(`set local role ${role}`);
    return fn(tx);
  });
}

async function issueSession(userId, email) {
  const access = 'at-' + randomUUID(), refresh = 'rt-' + randomUUID();
  tokens.set(access, userId); tokens.set(refresh, userId);
  return { access_token: access, refresh_token: refresh, token_type: 'bearer', expires_in: 3600,
    user: { id: userId, email, user_metadata: {} } };
}

async function callFunction(userId, name, args) {
  const { rows } = await db.query(
    `select p.proargnames as names, array(select format_type(t, null) from unnest(p.proargtypes) t) as types
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [name]);
  if (!rows.length) return [404, { code: 'PGRST202', message: `Could not find the function public.${name}` }];
  const fn = rows.find(r => Object.keys(args).every(k => (r.names || []).includes(k))) || rows[0];
  const params = [], parts = [];
  for (const [k, v] of Object.entries(args)) {
    const i = (fn.names || []).indexOf(k);
    if (i < 0) return [404, { code: 'PGRST202', message: `Could not find the function public.${name}(${k})` }];
    params.push(v === null || v === undefined ? null : (typeof v === 'object' ? JSON.stringify(v) : String(v)));
    parts.push(`${k} => $${params.length}::${fn.types[i]}`);
  }
  return asUser(userId, async tx => {
    const r = await tx.query(`select to_jsonb(public.${name}(${parts.join(', ')})) as r`, params);
    return [200, r.rows[0].r];
  });
}

async function selectRows(userId, table, query) {
  const cols = (query.get('select') || '*').split(',').map(c => c.trim()).filter(Boolean);
  if (!/^[a-z_]+$/.test(table) || cols.some(c => c !== '*' && !/^[a-z_]+$/.test(c))) return [400, { message: 'bad query' }];
  const where = [], params = [];
  let order = '', limit = '';
  for (const [k, v] of query) {
    if (k === 'select') continue;
    if (k === 'order') { const [c, dir] = v.split('.'); if (/^[a-z_]+$/.test(c)) order = ` order by ${c} ${dir === 'desc' ? 'desc' : 'asc'}`; continue; }
    if (k === 'limit') { limit = ` limit ${Number(v) | 0}`; continue; }
    if (!/^[a-z_]+$/.test(k) || !v.startsWith('eq.')) return [400, { message: 'unsupported filter ' + k }];
    params.push(v.slice(3)); where.push(`${k}::text = $${params.length}`);
  }
  const sql = `select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as r from (select ${cols.join(', ')} from public.${table}` +
    (where.length ? ' where ' + where.join(' and ') : '') + order + limit + ') t';
  return asUser(userId, async tx => [200, (await tx.query(sql, params)).rows[0].r]);
}

async function handle(req, body) {
  const url = new URL(req.url, 'http://local');
  const path = url.pathname;
  const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
  const userId = tokens.get(bearer) || null;
  const json = body ? JSON.parse(body) : {};

  if (path === '/__sql') return [200, (await db.query(json.sql)).rows];
  if (path === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
    const email = String(json.email || '').toLowerCase();
    let { rows } = await db.query('select id from auth.users where email = $1', [email]);
    if (!rows.length) rows = (await db.query('insert into auth.users(email) values ($1) returning id', [email])).rows;
    return [200, await issueSession(rows[0].id, email)];
  }
  if (path === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token') {
    const id = tokens.get(json.refresh_token);
    if (!id) return [400, { error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' }];
    const { rows } = await db.query('select email from auth.users where id = $1', [id]);
    return [200, await issueSession(id, rows[0].email)];
  }
  if (path === '/auth/v1/user') {
    if (!userId) return [401, { message: 'invalid JWT' }];
    const { rows } = await db.query('select id, email, raw_user_meta_data from auth.users where id = $1', [userId]);
    if (req.method === 'PUT' && json.data) await db.query('update auth.users set raw_user_meta_data = $2 where id = $1', [userId, json.data]);
    return [200, { id: rows[0].id, email: rows[0].email, user_metadata: json.data || rows[0].raw_user_meta_data }];
  }
  if (path.startsWith('/auth/v1/logout')) return [204, null];
  if (path.startsWith('/rest/v1/rpc/')) return callFunction(userId, path.slice('/rest/v1/rpc/'.length), json);
  if (path.startsWith('/rest/v1/') && req.method === 'GET') return selectRows(userId, path.slice('/rest/v1/'.length), url.searchParams);
  return [404, { message: 'not implemented in test server: ' + req.method + ' ' + path }];
}

http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', async () => {
    const started = Date.now();
    let status, data;
    try { [status, data] = await handle(req, body); }
    catch (e) {
      const code = e.code || 'XX000';
      status = httpStatus(code, !!tokens.get((req.headers.authorization || '').replace(/^Bearer /, '')));
      data = { code, message: e.message, details: e.detail ?? null, hint: e.hint ?? null };
    }
    if (process.env.PGREST_LOG_ALL) console.log(`${status} ${req.method} ${req.url.slice(0, 80)} ${Date.now() - started}ms ${req.url.includes('ongeol_apply') ? body.slice(0, 200) + ' => ' + JSON.stringify(data).slice(0, 300) : ''}`);
    else if (status >= 400) console.log(`${status} ${req.method} ${req.url} ${JSON.stringify(data).slice(0, 300)}`);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(data === null ? '' : JSON.stringify(data));
  });
}).listen(port, '127.0.0.1', () => console.log('READY ' + port));
