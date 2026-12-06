"""End to end: the real app (ES modules from web/) in Chromium, talking to real Postgres.

tests/db/pgrest_server.mjs runs PGlite with every production migration plus 008/009 behind the
Supabase Auth/PostgREST paths the app uses. Two browser contexts play two devices of one shop.
Covers what the row storage promises: data survives reload, a membership is deducted once and
restored on undo, another device's change shows up, and refused changes are rolled back on screen.
"""
import json
import os
import socket
import subprocess
import threading
import sys
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, urlopen
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CONFIG = "window.ONGEOL_CONFIG={apiMode:'supabase',supabaseUrl:'https://demo.supabase.co',supabasePublishableKey:'sb_publishable_test_key',phoneAuthEnabled:false};"
MIME = {'.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json'}
errors, checks = [], []


def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


PORT = free_port()
server = subprocess.Popen(['node', str(ROOT / 'tests/db/pgrest_server.mjs'), str(PORT)], cwd=ROOT,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
line = server.stdout.readline()
assert line.startswith('READY'), 'test server did not start: ' + line
server_log = []
threading.Thread(target=lambda: [server_log.append(l.rstrip()) for l in server.stdout], daemon=True).start()


def sql(query):
    req = Request(f'http://127.0.0.1:{PORT}/__sql', data=json.dumps({'sql': query}).encode(), headers={'Content-Type': 'application/json'})
    return json.loads(urlopen(req).read())


def check(condition, label):
    assert condition, label
    checks.append(label)


def serve_app(route):
    path = urlparse(route.request.url).path.lstrip('/') or 'index.html'
    if path == 'config.js':
        return route.fulfill(status=200, content_type='text/javascript', body=CONFIG)
    f = ROOT / 'web' / path
    if not f.is_file():
        return route.fulfill(status=404, body='not found')
    body = f.read_bytes()
    if path == 'app.js':
        # Test hook: expose the module's state, sync object and save() so the test can act as a second user.
        body += b"\nObject.defineProperty(window,'state',{get(){return state}});Object.assign(window,{remote,save});\n"
    route.fulfill(status=200, content_type=MIME.get(f.suffix, 'application/octet-stream'), body=body)


def to_server(route):
    url = urlparse(route.request.url)
    target = f'http://127.0.0.1:{PORT}{url.path}' + (f'?{url.query}' if url.query else '')
    route.fulfill(response=route.fetch(url=target))


def device(browser):
    ctx = browser.new_context(viewport={'width': 1280, 'height': 900}, service_workers='block')
    page = ctx.new_page()
    page.set_default_timeout(15000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    page.on('requestfailed', lambda r: server_log.append('BROWSER requestfailed ' + r.method + ' ' + r.url[:90] + ' ' + str(r.failure)))
    page.on('console', lambda m: server_log.append('CONSOLE ' + m.type + ' ' + m.text[:200]) if m.type in ('error', 'warning') else None)
    page.route('https://app.test/**', serve_app)
    page.route('https://demo.supabase.co/**', to_server)
    page.goto('https://app.test/')
    return page


def login(page):
    page.locator('#authEmail').fill('owner@test.example')
    page.locator('#authPassword').fill('any-password')
    page.get_by_role('button', name='로그인', exact=True).click()


def click(page, selector):
    page.locator(selector).first.click()


def view(page, name):
    page.evaluate("(name) => document.querySelector('[data-nav=\"'+name+'\"]').click()", name)


def wait_saved(page):
    page.wait_for_timeout(50)
    page.wait_for_function('!remote.running && !remote.batch && !remote.dirty', timeout=15000)


def balance(pass_id):
    return sql(f"select coalesce(sum(count_delta),0)::int as n from public.membership_ledger where id is not null and pass_id = '{pass_id}'")[0]['n']


try:
    with sync_playwright() as p:
      browser = p.chromium.launch(headless=True, executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'), args=['--no-sandbox'])
      try:

        # Device A: sign up, open a shop, set it up.
        a = device(browser)
        login(a)
        a.locator('#accountTerms').check(); a.locator('#accountNotice').check(); a.locator('#accountDocumentSave').click()
        a.locator('#newShopMode').click()
        a.locator('#shopNameInput').fill('행복 피부관리실')
        a.locator('#firstStaffName').fill('원장')
        a.locator('#linkCreatorStaff').check()
        a.get_by_role('button', name='첫 직원과 함께 매장 개설').click()
        a.get_by_role('heading', name='오늘 예약', exact=True).wait_for()
        shop = sql('select id, storage_mode from public.shops')[0]
        check(shop['storage_mode'] == 'rows', '새 매장은 행 저장 방식으로 시작')

        view(a, 'settings')
        click(a, '[data-settings-section="services"]')
        click(a, '[data-extra="serviceAdd"]')
        a.locator('#svName').fill('수분 관리'); a.locator('#svMinutes').fill('60'); a.locator('#svPrice').fill('90000')
        click(a, '[data-extra="serviceSave"]'); wait_saved(a)
        check(sql("select count(*)::int as n from public.shop_records where kind = 'services'")[0]['n'] == 1, '서비스가 DB 행으로 저장')
        click(a, '[data-settings-section="privacy"]')
        a.locator('#shopPrivacyAck').check()
        click(a, '[data-extra="privacyShopAccept"]'); wait_saved(a)

        view(a, 'customers')
        click(a, '[data-act="newCustomer"]')
        a.locator('#newName').fill('김하늘'); a.locator('#newPhone').fill('01012345678')
        a.locator('#customerNoticeChecked').check()
        click(a, '[data-act="saveCustomer"]'); wait_saved(a)
        customers = sql('select id, name from public.customers')
        check([c['name'] for c in customers] == ['김하늘'], '고객이 근거 기록과 함께 DB에 저장')
        cid = customers[0]['id']

        view(a, 'reservations')
        click(a, '[data-act="newReservation"]')
        a.locator('#resTime').fill('10:00')
        a.locator('#resService').select_option(label='수분 관리')
        click(a, '[data-act="saveReservation"]'); wait_saved(a)
        rid = sql('select id from public.reservations')[0]['id']

        view(a, 'memberships')
        click(a, '[data-extra="membershipNew"]')
        a.locator('#mbName').fill('수분 3회권'); a.locator('#mbTotal').fill('3'); a.locator('#mbAmount').fill('240000')
        click(a, '[data-extra="membershipSave"]'); wait_saved(a)
        pass_id = sql('select id from public.membership_passes')[0]['id']
        check(balance(pass_id) == 3, '회원권 발행: 원장 잔여 3회')
        check(sql('select amount, pass_id from public.payments') == [{'amount': 240000, 'pass_id': pass_id}], '판매 결제가 회원권과 연결')

        view(a, 'reservations')
        click(a, '[data-schedule-view="list"]')
        click(a, '[data-res-open]:visible')
        click(a, '[data-res-action="complete"]')
        a.locator('#txPayType').select_option('membership')
        a.locator('#txRebook').uncheck()
        click(a, '[data-act="saveTreatment"]'); wait_saved(a)
        check(balance(pass_id) == 2, '서비스 완료: 서버 원장에서 정확히 1회 차감')
        check(sql(f"select status from public.reservations where id = '{rid}'")[0]['status'] == 'COMPLETED', '예약 완료 상태 저장')

        # A second completion of the same visit is refused by the database itself.
        dup = a.evaluate("""async () => { const r = state.reservations[0], c = state.customers[0], p = state.membershipPasses[0];
            const t = {id:'T-dup', reservationId:r.id, cid:c.id, date:r.date, service:r.service, staff:r.staff, payType:'membership', amount:0, voided:false, membershipId:p.id};
            state.treatments.push(t);
            state.membershipUsages.push({id:'MU-dup', reservationId:r.id, treatmentId:'T-dup', cid:c.id, membershipId:p.id, delta:-1, type:'CONSUME', date:r.date});
            save(); return true }""")
        wait_saved(a)
        check(balance(pass_id) == 2, '같은 예약 이중 완료 시도는 서버가 거절 (잔여 그대로)')
        check(a.evaluate("state.treatments.filter(t=>t.id==='T-dup').length") == 0, '거절된 이중 차감은 화면에서도 되돌림')

        # Undo the completion: the deduction is reversed with a ledger entry.
        click(a, '[data-res-open]:visible')
        a.locator('#resStatusUpdate').select_option('CONFIRMED')
        click(a, '[data-res-action="set-status"]'); wait_saved(a)
        check(balance(pass_id) == 3, '완료 취소: 회원권 1회 복원')
        types = [r['type'] for r in sql(f"select type from public.membership_ledger where pass_id = '{pass_id}' order by created_at, id")]
        check(sorted(types) == ['CONSUME', 'ISSUE', 'REVERSAL'], '원장에 발행·사용·사용취소가 모두 남음')

        # Device B: same account on another device sees everything after loading.
        b = device(browser)
        login(b)
        b.get_by_role('heading', name='오늘 예약', exact=True).wait_for()
        check(b.evaluate('state.customers.map(c=>c.name)') == ['김하늘'], '다른 기기에서 고객 보임')
        check(b.evaluate('state.customers[0].membership?.used') == 0 and b.evaluate('state.customers[0].membership?.total') == 3,
              '다른 기기에서 회원권 잔여가 원장 기준으로 계산됨')

        # B changes a note; A picks it up on its next poll.
        b.evaluate("state.customers[0].notes='B에서 메모'; save()"); wait_saved(b)
        changed = a.evaluate('remote.poll()')
        check(changed is True and a.evaluate('state.customers[0].notes') == 'B에서 메모', 'A가 B의 변경을 자동으로 받아옴')

        # Both edit the same customer before syncing: the second one is refused and shown the server copy.
        b.evaluate("state.customers[0].notes='B 두 번째'; save()"); wait_saved(b)
        a.evaluate("state.customers[0].notes='A 동시 수정'; save()"); wait_saved(a)
        check(sql(f"select extra->>'notes' as n from public.customers where id = '{cid}'")[0]['n'] == 'B 두 번째', '동시 수정: 먼저 저장된 내용 유지')
        check(a.evaluate('state.customers[0].notes') == 'B 두 번째', '동시 수정: 늦은 기기 화면이 서버 내용으로 맞춰짐')
        check('다른 기기' in a.locator('#toastRoot').inner_text(), '동시 수정 안내 메시지')

        # Two devices book the same staff member at the same time: the second booking is refused.
        a.evaluate("""() => { const r = state.reservations[0]; state.reservations.push({...r, id:'R-a', time:'14:00', status:'CONFIRMED'}); save() }""")
        wait_saved(a)
        b.evaluate("""() => { const r = state.reservations[0]; state.reservations.push({...r, id:'R-b', time:'14:30', status:'CONFIRMED'}); save() }""")
        wait_saved(b)
        check(sorted(r['id'] for r in sql("select id from public.reservations where start_time in ('14:00','14:30')")) == ['R-a'],
              '같은 시간 중복 예약은 서버가 거절')
        check(b.evaluate("state.reservations.some(r=>r.id==='R-b')") is False, '거절된 예약은 화면에서 제거')
        check('같은 시간' in b.locator('#toastRoot').inner_text(), '중복 예약 안내 메시지')

        # Reload: what the server has is exactly what the app shows.
        a.reload(); a.get_by_role('heading', name='오늘 예약', exact=True).wait_for()
        check(sorted(a.evaluate('state.reservations.map(r=>r.id)')) == sorted([rid, 'R-a']), '새로고침 후 서버 데이터 그대로')
        check(a.evaluate('remote.dirty') is False, '새로 불러온 화면은 저장할 변경 없음')

        logs = sql("select action from public.access_logs")
        check(any(l['action'] == 'LOAD_ALL' for l in logs), '고객정보 조회가 접속기록에 남음')
        audits = sql("select count(*)::int as n from public.audit_events where table_name = 'membership_ledger'")[0]['n']
        check(audits >= 3, '회원권 원장 변경이 감사기록에 남음')
      except Exception:
        shots = os.environ.get('SHOT_DIR')
        for name in ('a', 'b'):
            pg = globals().get(name)
            if pg and shots:
                pg.screenshot(path=f'{shots}/e2e_fail_{name}.png')
            if pg:
                print('SERVER LOG', server_log[-14:])
                print('STATE', name, 'toast:', pg.locator('#toastRoot').inner_text(), '| banner:', pg.locator('#cloudError').all_inner_texts(),
                      '| sync:', pg.evaluate('({running:remote.running,batch:remote.batch&&remote.batch.changes.map(c=>c.t+"/"+(c.kind||"")+"/"+c.id+"/"+c.op+"/"+c.v),dirty:remote.dirty,failed:remote.failed,error:String(remote.lastError?.message),status:remote.lastError?.status})'))
        raise
      browser.close()
finally:
    server.terminate()

if errors:
    print('PAGE ERRORS', errors)
    sys.exit(1)
print('E2E_ROWS_OK', len(checks), checks)
