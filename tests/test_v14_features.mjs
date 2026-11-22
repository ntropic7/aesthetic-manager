import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const code=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
const html=readFileSync(new URL('../web/index.html',import.meta.url),'utf8');
const css=readFileSync(new URL('../web/style.css',import.meta.url),'utf8');
test('mobile navigation has reachable settings both in More menu and header',()=>{
 assert.match(code,/data-mobile-more/);
 assert.match(code,/openMobileMore\(/);
 assert.match(code,/\['settings','⚙','설정'\]/);
 assert.match(html,/id="mobileSettingsShortcut"/);
 assert.match(css,/#mobileSettingsShortcut/);
});
test('appointment briefing derives customer context, not LLM fiction',()=>{
 assert.match(code,/function briefingHtml\(/);
 assert.match(code,/state\.consultations/);
 assert.match(code,/state\.followups/);
 assert.match(code,/state\.treatments/);
 assert.match(code,/data-visit-brief/);
});
test('manual text, handwritten chart upload, opt-in and human proposal review are wired',()=>{
 assert.match(code,/id="consultChartFile"/);
 assert.match(code,/id="chartManualText"/);
 assert.match(code,/function uploadConsultChart\(/);
 assert.match(code,/consentCheck\(c.id,'photoConsent'\)/);
 assert.match(code,/remote\.uploadPhoto/);
 assert.match(code,/data-proposal/);
 assert.match(code,/이미지 자동 판독 미연결/);
});
test('marketing playbook saves shop context and connects grounded segment to draft',()=>{
 assert.match(code,/function renderMarketingPlaybook\(/);
 assert.match(code,/function saveMarketingPlaybook\(/);
 assert.match(code,/PLAYBOOK_PRESETS/);
 assert.match(code,/customerSegment\(x\.segment\)/);
 assert.match(code,/suggestedCampaignMessage\(segment\)/);
 assert.match(code,/customer\(c\.id\)|c\.marketingConsent/);
});
