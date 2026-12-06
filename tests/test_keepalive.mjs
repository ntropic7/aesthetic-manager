// The keep-alive workflow and the SQL function it calls must stay in sync, and the
// function must stay harmless for anonymous callers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const migration = read('supabase/migrations/007_keepalive_ping.sql');
const install = read('supabase/INSTALL_NEW_PROJECT.sql');
const workflow = read('.github/workflows/supabase-keepalive.yml');

test('ongeol_ping is a read-only function that touches no table', () => {
  for (const sql of [migration, install]) {
    const body = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.ongeol_ping()'));
    assert.ok(body.length < sql.length, 'ongeol_ping is defined');
    const fn = body.slice(0, body.indexOf('REVOKE ALL'));
    assert.match(fn, /STABLE/);
    assert.match(fn, /SET search_path = ''/);
    assert.doesNotMatch(fn, /SECURITY DEFINER/i);
    assert.match(fn, /AS \$\$ SELECT pg_catalog\.now\(\) \$\$;/);
    assert.match(body, /GRANT EXECUTE ON FUNCTION public\.ongeol_ping\(\) TO anon, authenticated;/);
  }
});

test('the scheduled workflow calls the function that exists', () => {
  assert.match(workflow, /schedule:\s*\n\s*- cron:/);
  assert.match(workflow, /\/rest\/v1\/rpc\/ongeol_ping/);
  assert.match(workflow, /permissions:\s*\n\s*contents: read/);
  assert.doesNotMatch(workflow, /secrets\./, 'needs only the public publishable key');
});

test('the workflow can find the URL and key in web/config.js the way it parses them', () => {
  const config = read('web/config.js');
  assert.match(config, /https:\/\/[a-z0-9]*\.supabase\.co/);
  const keys = config.match(/sb_publishable_[A-Za-z0-9_]{10,}/g) || [];
  assert.ok(keys.length >= 1);
  assert.notEqual(keys.at(-1), 'sb_publishable_REPLACE_ME');
});
