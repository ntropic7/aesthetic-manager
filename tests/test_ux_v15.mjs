import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const app=fs.readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
const css=fs.readFileSync(new URL('../web/style.css',import.meta.url),'utf8');
const index=fs.readFileSync(new URL('../web/index.html',import.meta.url),'utf8');

test('dashboard stays operational and removes prototype pitch',()=>{
 assert.match(app,/function renderToday\(/);
 assert.match(app,/방문 준비/);
 assert.match(app,/지금 할 일/);
 assert.doesNotMatch(app,/stat\('완료',completed\.length/);
 assert.doesNotMatch(index,/Supabase 연결판 v1\.4/);
});
test('settings and navigation remain discoverable on phones',()=>{
 assert.match(app,/function openMobileMore/);
 assert.match(app,/data-more-logout/);
 assert.match(index,/mobileSettingsShortcut/);
 assert.match(css,/grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.match(css,/\.settings-side\{display:grid/);
});
test('product research and differentiation live in source tree',()=>{
 for(const name of ['../product/research/UX_REFERENCES_2026-10-27_KO.md','../product/strategy/DIFFERENTIATION_AND_KPIS_KO.md','../product/design/UX_PRINCIPLES_V15_KO.md','../product/design/COPY_GLOSSARY_V15_KO.md'])assert.ok(fs.existsSync(new URL(name,import.meta.url)),name);
});
test('remote app config is not embedded into UX assets',()=>{
 assert.doesNotMatch(index,/sb_secret_|service_role/);
 assert.doesNotMatch(css,/sb_secret_|service_role/);
});
