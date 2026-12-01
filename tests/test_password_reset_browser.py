"""Real-browser check of login errors, password reset and offline start-up.
The app is served from web/ at https://app.test and Supabase is faked; the hosted Auth server is not contacted."""
import json
import os
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SHOTS = Path(os.environ.get('SHOT_DIR', '')) if os.environ.get('SHOT_DIR') else None
CONFIG = "window.ONGEOL_CONFIG={apiMode:'supabase',supabaseUrl:'https://demo.supabase.co',supabasePublishableKey:'sb_publishable_test_key',phoneAuthEnabled:false};"
KEY = 'ongeol_supabase_session_v07'
USER = {'id': 'bb0ac294-cccc-4f48-955a-908bd270cee2', 'email': 'owner@test.example'}
MIME = {'.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json'}

log = []
errors = []


def serve_app(route):
    path = urlparse(route.request.url).path.lstrip('/') or 'index.html'
    if path == 'config.js':
        return route.fulfill(status=200, content_type='text/javascript', body=CONFIG)
    f = ROOT / 'web' / path
    if not f.is_file():
        return route.fulfill(status=404, body='not found')
    route.fulfill(status=200, content_type=MIME.get(f.suffix, 'application/octet-stream'), body=f.read_bytes())


def fake_supabase(offline=False):
    def handler(route):
        req = route.request
        url = urlparse(req.url)
        body = json.loads(req.post_data) if req.post_data else {}
        log.append((req.method, url.path, url.query, body))
        if offline:
            return route.abort('internetdisconnected')
        def reply(data, status=200):
            route.fulfill(status=status, content_type='application/json', body=json.dumps(data, ensure_ascii=False))
        if url.path == '/auth/v1/token' and 'grant_type=password' in url.query:
            if body.get('password') != 'right-password':
                return reply({'code': 400, 'error_code': 'invalid_credentials', 'msg': 'Invalid login credentials'}, 400)
            return reply({'access_token': 'AT', 'refresh_token': 'RT', 'expires_in': 3600, 'user': USER})
        if url.path == '/auth/v1/recover':
            return reply({})
        if url.path == '/auth/v1/user':
            return reply(USER)
        if url.path == '/auth/v1/logout':
            return reply({})
        if url.path.startswith('/rest/v1/'):
            return reply([])
        errors.append('unexpected ' + req.method + ' ' + req.url)
        return reply({})
    return handler


def new_page(browser, offline=False, init_script=None):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
    if init_script:
        ctx.add_init_script(init_script)
    page = ctx.new_page()
    page.set_default_timeout(5000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('https://app.test/**', serve_app)
    page.route('https://demo.supabase.co/**', fake_supabase(offline))
    return ctx, page


def shot(page, name):
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.wait_for_timeout(700)  # let the card's fade-in finish
        page.screenshot(path=str(SHOTS / f'{name}.png'))


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'), args=['--no-sandbox'])

    # 1) Wrong password: a Korean sentence with the next step, not "Invalid login credentials".
    ctx, page = new_page(browser)
    page.goto('https://app.test/')
    page.locator('#authEmail').fill('owner@test.example')
    page.locator('#authPassword').fill('wrong-password')
    page.get_by_role('button', name='로그인', exact=True).click()
    page.get_by_text('이메일 또는 비밀번호가 맞지 않아요', exact=False).wait_for()
    assert 'Invalid login credentials' not in page.locator('#authMessage').inner_text()
    shot(page, 'login_wrong_password')

    # 2) Forgot password: the reset request carries the e-mail and returns to this app.
    page.get_by_role('button', name='비밀번호를 잊으셨나요?').click()
    page.get_by_role('heading', name='비밀번호 재설정').wait_for()
    assert page.locator('#authEmail').input_value() == 'owner@test.example'
    shot(page, 'forgot_password')
    page.get_by_role('button', name='재설정 링크 받기').click()
    page.get_by_role('heading', name='메일을 확인해 주세요').wait_for()
    rec = [e for e in log if e[1] == '/auth/v1/recover']
    assert len(rec) == 1, rec
    assert rec[0][3] == {'email': 'owner@test.example'}, rec
    assert parse_qs(rec[0][2])['redirect_to'] == ['https://app.test/'], rec
    shot(page, 'forgot_password_sent')
    page.get_by_role('button', name='로그인으로 돌아가기').click()
    page.get_by_role('heading', name='매장 계정 로그인').wait_for()
    ctx.close()

    # 3) Reset link (Supabase default template): tokens arrive in the hash with type=recovery.
    log.clear()
    ctx, page = new_page(browser)
    page.goto('https://app.test/#access_token=AT&refresh_token=RT&expires_in=3600&token_type=bearer&type=recovery')
    page.get_by_role('heading', name='새 비밀번호 정하기').wait_for()
    assert 'access_token' not in page.url, page.url
    shot(page, 'new_password')
    page.locator('#newPassword').fill('new-password-123')
    page.locator('#newPasswordConfirm').fill('different-123')
    page.get_by_role('button', name='비밀번호 바꾸기').click()
    page.get_by_text('일치하지 않아요', exact=False).wait_for()
    assert not [e for e in log if e[0] == 'PUT'], 'mismatch must not call the server'
    page.locator('#newPasswordConfirm').fill('new-password-123')
    page.get_by_role('button', name='비밀번호 바꾸기').click()
    page.get_by_role('heading', name='새 비밀번호 정하기').wait_for(state='detached')
    put = [e for e in log if e[0] == 'PUT' and e[1] == '/auth/v1/user']
    assert put and put[0][3] == {'password': 'new-password-123'}, put
    assert any(e[1] == '/auth/v1/logout' and e[2] == 'scope=others' for e in log), log
    ctx.close()

    # 4) Expired or already-used link: explain in Korean and offer the login form.
    ctx, page = new_page(browser)
    page.goto('https://app.test/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired')
    page.get_by_text('링크가 만료됐거나 이미 사용됐어요', exact=False).wait_for()
    assert 'error_code' not in page.url
    ctx.close()

    # 5) Offline start-up with a saved session: keep the session and offer a retry instead of the login form.
    stale = json.dumps({'access_token': 'old', 'refresh_token': 'R1', 'expires_at': 1, 'user': USER})
    ctx, page = new_page(browser, offline=True, init_script=f"localStorage.setItem({json.dumps(KEY)}, {json.dumps(stale)})")
    page.goto('https://app.test/')
    page.get_by_role('heading', name='서버에 연결할 수 없어요').wait_for()
    assert json.loads(page.evaluate(f"localStorage.getItem({json.dumps(KEY)})"))['refresh_token'] == 'R1'
    shot(page, 'offline_start')
    ctx.close()

    browser.close()

real_errors = [e for e in errors if 'internetdisconnected' not in e.lower()]
if real_errors:
    print('ERRORS', real_errors)
    sys.exit(1)
print('PASSWORD_RESET_UI_OK: Korean login errors, reset request, recovery link, expired link, offline start keeps session')
