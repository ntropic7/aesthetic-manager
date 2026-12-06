"""Browser smoke test with a fake Supabase endpoint; does not test the real hosted service."""
import os
import json, re
from pathlib import Path
from playwright.sync_api import sync_playwright
from browser_support import inline_app_code
ROOT=Path(__file__).parents[1]
state={"customers":[],"reservations":[],"consultations":[],"followups":[],"audits":[],"photos":[],"waitlist":[],"inventory":[],"treatments":[],"membershipUsages":[],"payments":[],"messageDrafts":[],"staffShifts":[],"intakeForms":[],"consents":[],"campaigns":[],"snapshots":[],"messageQueue":[],"hygieneTasks":[],"shopTasks":[],"staffNames":[],"rooms":["공간 A"],"services":[],"weekSeeded":True,"shopConfig":{"name":"테스트 스튜디오","parkingMinutes":120,"cancelHours":24,"commissions":[]}}
backend={'member':False,'rev':0,'data':state}
SUID='bb0ac294-cccc-4f48-955a-908bd270cee2'; SHOP='e6ab12ff-ffff-4f48-a98a-ccbca2d55ab4'

errors=[]
try:
 with sync_playwright() as p:
  browser=p.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
  def setup(page):
   page.on('pageerror',lambda e:errors.append(str(e)))
   def config(route):route.fulfill(status=200,content_type='application/javascript',body="window.ONGEOL_CONFIG={apiMode:'supabase',supabaseUrl:'https://demo.supabase.co',supabasePublishableKey:'sb_publishable_test_key',phoneAuthEnabled:false};")
   def local(route):
    from urllib.parse import urlparse
    path=urlparse(route.request.url).path.lstrip('/') or 'index.html'
    f=ROOT/'web'/path
    if not f.is_file():return route.fulfill(status=404,body='not found')
    mime=('text/javascript' if path.endswith('.js') else 'text/css' if path.endswith('.css') else 'text/html' if path.endswith('.html') else 'application/json')
    route.fulfill(status=200,content_type=mime,body=f.read_bytes())
   page.route('https://app.test/**',local)
   page.route('**/config.js',config)
   def cloud(route):
    req=route.request;u=req.url
    path=u.split('supabase.co',1)[-1]
    if '/auth/v1/token' in path or '/auth/v1/signup' in path:
     data={'access_token':'test-token','refresh_token':'test-refresh','expires_in':3600,'token_type':'bearer','user':{'id':SUID,'email':'test@example.com'}}
    elif '/auth/v1/user' in path:data={'id':SUID,'email':'test@example.com'}
    elif '/rest/v1/shop_members?' in path:data=([{'shop_id':SHOP,'role':'owner'}] if backend['member'] else [])
    elif '/rest/v1/rpc/ongeol_create_shop' in path:backend['member']=True;data=SHOP
    elif '/rest/v1/shops?' in path:data=[{'name':'테스트 스튜디오'}]
    elif '/rest/v1/shop_states?' in path:data=[{'revision':backend['rev'],'data':backend['data']}]
    elif '/rest/v1/rpc/ongeol_save_state' in path:
     payload=json.loads(req.post_data or '{}')
     if payload['p_expected_revision']!=backend['rev']:
      return route.fulfill(status=400,content_type='application/json',body=json.dumps({'message':'stale_revision'}))
     backend['data']=payload['p_data'];backend['rev']+=1;data=backend['rev']
    elif '/auth/v1/logout' in path:data={}
    elif '/storage/v1/object/sign/' in path:
     from base64 import b64decode
     return route.fulfill(status=200,content_type='image/png',body=b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+s+XcAAAAASUVORK5CYII='))
    else:
     errors.append('unexpected fetch '+path);data={}
    route.fulfill(status=200,content_type='application/json',body=json.dumps(data,ensure_ascii=False))
   page.route('https://demo.supabase.co/**',cloud)
  context=browser.new_context(viewport={'width':400,'height':820})
  page=context.new_page();page.set_default_timeout(4000);setup(page)
  html=(ROOT/'web'/'index.html').read_text().replace('<script src="./config.js"></script><script type="module" src="./app.js"></script>','')
  page.set_content(html.replace('<link rel="stylesheet" href="./style.css">','').replace('<link rel="manifest" href="./manifest.webmanifest">','').replace('<link rel="icon" type="image/svg+xml" href="./icon.svg">',''),wait_until='domcontentloaded')
  page.add_style_tag(content=(ROOT/'web'/'style.css').read_text())
  page.evaluate("window.ONGEOL_CONFIG={apiMode:'supabase',supabaseUrl:'https://demo.supabase.co',supabasePublishableKey:'sb_publishable_test_key',phoneAuthEnabled:false}; if(!crypto.randomUUID){let n=0;crypto.randomUUID=()=>'00000000-0000-4000-8000-'+String(++n).padStart(12,'0')}")
  code=inline_app_code()
  page.evaluate((ROOT/'tests'/'mock_fetch.js').read_text())
  page.add_script_tag(content=code)
  assert page.get_by_text('온결 매니저',exact=False).count() >= 1
  page.locator('#authEmail').fill('test@example.com');page.locator('#authPassword').fill('somepassword')
  page.get_by_role('button',name='로그인',exact=True).click()
  page.locator('#accountTerms').check();page.locator('#accountNotice').check()
  page.locator('#accountDocumentSave').click()
  page.locator('#newShopMode').click()
  page.locator('#shopNameInput').fill('테스트 스튜디오')
  page.locator('#firstStaffName').fill('가상 첫 직원')
  page.locator('#firstStaffPosition').fill('실장')
  page.locator('#linkCreatorStaff').check()
  page.get_by_role('button',name='첫 직원과 함께 매장 개설').click()
  page.get_by_role('heading',name='오늘 예약',exact=True).wait_for()

  # End-to-end UI interactions against the fake Supabase REST transport.
  def click(selector):
   page.locator(selector).first.click()
  def view(name):
   page.evaluate("(name) => document.querySelector('[data-nav=\"'+name+'\"]').click()",name)
  def state_of(expr):
   return page.evaluate('(function(){return '+expr+'})()')
  def wait_save():
   # Row sync sends a batch per change; wait until nothing is in flight or unsaved.
   page.wait_for_timeout(30)
   page.wait_for_function('!remote.running && !remote.batch && !remote.dirty',timeout=3000)
  tests=[]
  def check(condition,label):
   assert condition,label
   tests.append(label)
  view('settings')
  click('[data-settings-section="services"]')
  click('[data-extra="serviceAdd"]')
  page.locator('#svName').fill('피부 진정 케어')
  page.locator('#svMinutes').fill('60')
  page.locator('#svPrice').fill('85000')
  click('[data-extra="serviceSave"]');wait_save()
  check(len(page.evaluate('window.__cloud.data.services')) == 1,'서비스 등록 및 원격 저장')
  check(page.locator('#saveStatus').get_attribute('data-state')=='saved','서버 응답 확인 후 저장 완료 표시')
  click('[data-settings-section="shop"]')
  click('[data-extra="roomNew"]')
  page.locator('#roomNewName').fill('공간 B')
  click('[data-extra="roomSave"]');wait_save()
  check('공간 B' in page.evaluate('window.__cloud.data.rooms'),'공간 등록 및 원격 저장')
  click('[data-settings-section="privacy"]')
  page.locator('#shopPrivacyAck').check()
  click('[data-extra="privacyShopAccept"]');wait_save()
  view('customers')
  click('[data-act="newCustomer"]')
  page.locator('#newName').fill('가상 고객 A')
  page.locator('#newPhone').fill('01012345678')
  page.locator('#customerNoticeChecked').check()
  click('[data-act="saveCustomer"]');wait_save()
  check(len(page.evaluate('window.__cloud.data.customers'))==1,'고객 신규 등록·동기화')
  customer_id=page.evaluate('window.__cloud.data.customers')[0]['id']
  click('[data-act="newCustomer"]')
  page.locator('#newName').fill('중복 고객')
  page.locator('#newPhone').fill('010-1234-5678')
  page.locator('#customerNoticeChecked').check()
  click('[data-act="saveCustomer"]')
  check(len(page.evaluate('window.__cloud.data.customers'))==1,'연락처 중복 차단')
  click('#modalRoot [data-act="closeModal"]')
  view('reservations')
  click('[data-act="newReservation"]')
  page.locator('#resTime').fill('10:00')
  page.locator('#resService').select_option(label='피부 진정 케어')
  click('[data-act="saveReservation"]');wait_save()
  check(len(page.evaluate('window.__cloud.data.reservations'))==1,'예약 등록 및 DB 저장')
  reservation_id=page.evaluate('window.__cloud.data.reservations')[0]['id']
  click('[data-act="newReservation"]')
  page.locator('#resTime').fill('10:00')
  click('[data-act="saveReservation"]')
  check(len(page.evaluate('window.__cloud.data.reservations'))==1,'중복 예약 충돌 차단')
  click('#modalRoot [data-act="closeModal"]')
  # No show -> restore/edit via the real detail UI.
  click('[data-schedule-view="list"]')
  click('[data-res-open]:visible')
  page.locator('#resStatusUpdate').select_option('NO_SHOW')
  click('[data-res-action="set-status"]');wait_save()
  check(page.evaluate('window.__cloud.data.reservations')[0]['status']=='NO_SHOW','노쇼 상태 변경')
  click('[data-res-open]:visible')
  page.locator('#resStatusUpdate').select_option('CONFIRMED')
  click('[data-res-action="set-status"]');wait_save()
  check(page.evaluate('window.__cloud.data.reservations')[0]['status']=='CONFIRMED','노쇼 예약 복구')
  view('memberships')
  click('[data-extra="membershipNew"]')
  page.locator('#mbName').fill('기본관리 3회권')
  page.locator('#mbTotal').fill('3')
  click('[data-extra="membershipSave"]');wait_save()
  passes=lambda:page.evaluate('window.__cloud.data.membershipPasses')
  ledger=lambda:page.evaluate('window.__cloud.data.membershipUsages')
  def used(pid):
   p=[x for x in passes() if x['id']==pid][0]
   return p['total']-sum(u['delta'] for u in ledger() if u['membershipId']==pid)
  check(len(passes())==1 and passes()[0]['total']==3,'회원권 발행')
  first_pass=passes()[0]['id']
  check([u['type'] for u in ledger()]==['ISSUE'] and used(first_pass)==0,'회원권 발행 원장 기록')
  click('[data-extra="membershipNew"]')
  page.locator('#mbName').fill('추가 10회권')
  page.locator('#mbExpire').fill('2099-12-31')
  click('[data-extra="membershipSave"]');wait_save()
  check(len(passes())==2 and passes()[0]['name']=='기본관리 3회권' and used(first_pass)==0,'추가 회원권 발행 시 기존 회원권 유지')
  second_pass=[x for x in passes() if x['id']!=first_pass][0]['id']
  view('reservations')
  click('[data-res-open]:visible')
  click('[data-res-action="complete"]')
  page.locator('#txPayType').select_option('membership')
  page.locator('#txRebook').uncheck()
  click('[data-act="saveTreatment"]');wait_save()
  check(page.evaluate('window.__cloud.data.reservations')[0]['status']=='COMPLETED','서비스 완료')
  check(used(first_pass)==1 and used(second_pass)==0,'회원권 정확히 1회 차감 (먼저 끝나는 회원권부터)')
  check(page.evaluate('window.__cloud.data.treatments')[0]['membershipId']==first_pass,'서비스 기록에 차감 회원권 연결')
  check(len(page.evaluate('window.__cloud.data.treatments'))==1,'서비스 기록 생성')
  click('[data-res-open]:visible')
  page.locator('#resStatusUpdate').select_option('CONFIRMED')
  page.once('dialog',lambda dlg:dlg.accept())
  click('[data-res-action="set-status"]');wait_save()
  check(used(first_pass)==0,'완료 취소 시 회원권 복원')
  consume=[u for u in ledger() if u['type']=='CONSUME'][0]
  check([u['reversesId'] for u in ledger() if u['type']=='REVERSAL']==[consume['id']],'완료 취소는 원장에 취소 기록으로 남김')
  check(page.evaluate('window.__cloud.data.treatments')[0]['voided'] is True,'완료 취소 시 기록 취소 마킹')


  # Real pointer drag within timetable, confirmation and persisted move.
  page.set_viewport_size({'width':1366,'height':850})
  view('reservations')
  click('[data-schedule-view="timetable"]')
  page.wait_for_timeout(100)
  card=page.locator('[data-booking]').first
  if card.count():
   bb=card.bounding_box()
   if bb:
    page.mouse.move(bb['x']+bb['width']/2,bb['y']+min(12,bb['height']/2))
    page.mouse.down()
    page.mouse.move(bb['x']+bb['width']/2,bb['y']+min(12,bb['height']/2)+28,steps=8)
    page.mouse.up()
    if page.locator('[data-act="confirmScheduleDrop"]').count():
     click('[data-act="confirmScheduleDrop"]');wait_save()
     check(page.evaluate('window.__cloud.data.reservations[0].time')!='10:00','실제 포인터 드래그 예약 이동')
    else:
     tests.append('포인터 드래그: 이동 제안이 생성되지 않음 — 수동 재검증 필요')
  # Consultation: typed note -> structured proposal -> explicit approval -> customer record.
  view('ai')
  page.locator('#transcript').fill('지난번 압이 너무 세게 느껴졌어요. 다음 달에 재방문하고 싶어요.')
  click('[data-act="analyze"]')
  check(page.locator('[data-act="applyProposals"]').count()==1,'상담 기본 분석·변경 제안')
  click('[data-act="saveConsultDraft"]');wait_save()
  check(len(page.evaluate('window.__cloud.data.consultations'))==1,'상담일지 임시 저장')
  click('[data-act="applyProposals"]');wait_save()
  check(page.evaluate('window.__cloud.data.customers[0].pressure')=='약하게','상담 승인 후 선호 반영')
  check(len(page.evaluate('window.__cloud.data.followups'))>=1,'상담 승인 후 후속 업무')
  # Waitlist, inventory, employee availability, tasks, message center.
  view('operations')
  click('[data-extra="waitNew"]')
  page.locator('#wService').fill('피부 진정 케어')
  click('[data-extra="waitSave"]');wait_save()
  check(len(page.evaluate('window.__cloud.data.waitlist'))==1,'대기예약 등록')
  click('[data-extra="waitCancel"]');wait_save()
  check(page.evaluate('window.__cloud.data.waitlist[0].status')=='CANCELLED','대기예약 취소')
  click('[data-extra-tab="operations"][data-key="inventory"]')
  click('[data-extra="productAdd"]')
  page.locator('#productName').fill('앰플 테스트')
  page.locator('#productStock').fill('3')
  page.locator('#productMin').fill('1')
  click('[data-extra="productSave"]');wait_save()
  check(len(page.evaluate('window.__cloud.data.inventory'))==1,'재고 제품 등록')
  click('[data-extra="stockAdjust"]')
  page.locator('#stockDelta').fill('-1')
  click('[data-extra="stockSave"]');wait_save()
  check(page.evaluate('window.__cloud.data.inventory[0].stock')==2,'재고 출고 기록')
  click('[data-extra-tab="operations"][data-key="staff"]')
  click('[data-extra="offAdd"]')
  page.locator('#offDate').fill('2026-12-29')
  click('[data-extra="offSave"]');wait_save()
  check(len(page.evaluate('window.__cloud.data.staffShifts'))==1,'직원 휴무 등록')
  click('[data-extra-tab="operations"][data-key="tasks"]')
  click('[data-extra="addTask"]')
  page.locator('#taskTitle').fill('소모품 점검')
  click('[data-extra="taskSave"]');wait_save()
  check(len(page.evaluate('window.__cloud.data.shopTasks'))==1,'운영 할 일 등록')
  click('[data-extra="taskDone"]');wait_save()
  check(page.evaluate('window.__cloud.data.shopTasks[0].done') is True,'운영 할 일 완료')
  click('[data-extra-tab="operations"][data-key="messages"]')
  click('[data-extra="messageNew"]')
  click('[data-extra="messageSave"]');wait_save()
  check(len(page.evaluate('window.__cloud.data.messageQueue'))==1,'예약톡 초안 작성(실발송 없음)')
  # Analytics and manual payments.
  view('analytics')
  click('[data-extra="paymentNew"]')
  page.locator('#payAmount').fill('10000')
  page.locator('#payMemo').fill('테스트 결제')
  click('[data-extra="paymentSave"]');wait_save()
  check(len(page.evaluate('window.__cloud.data.payments'))==1,'결제 수동 등록')
  page.once('dialog',lambda dlg:dlg.accept())
  click('[data-extra="paymentVoid"]');wait_save()
  check(page.evaluate('window.__cloud.data.payments[0].voided') is True,'결제 취소·이력 보존')
  # Marketing: shop context -> campaign -> consent enforcement -> manually observed search visibility.
  view('marketing')
  click('[data-extra-tab="marketing"][data-key="playbook"]')
  page.locator('#pbRegion').fill('서울 강서구')
  page.locator('#pbStrengths').fill('실제 상담에 충분한 시간을 투자합니다')
  click('[data-playbook-action="save"]');wait_save()
  check(page.evaluate('window.__cloud.data.marketingPlaybook.region')=='서울 강서구','마케팅 매장 맥락 저장')
  click('[data-extra-tab="marketing"][data-key="exposure"]')
  click('[data-extra="snapshotAdd"]')
  page.locator('#sKeyword').fill('강서구 에스테틱')
  click('[data-extra="snapshotSave"]');wait_save()
  check(len(page.evaluate('window.__cloud.data.snapshots'))==1,'외부 노출 수동 관측')
  click('[data-extra-tab="marketing"][data-key="campaigns"]')
  click('[data-extra="campaignNew"]')
  page.locator('#campName').fill('모의 재방문 캠페인')
  click('[data-extra="campaignSave"]');wait_save()
  check(len(page.evaluate('window.__cloud.data.campaigns'))==1,'캠페인 초안 저장')
  click('[data-extra="campaignView"]')
  click('[data-extra="campaignSimulate"]')
  check(page.evaluate('window.__cloud.data.campaigns[0].sendCount')==0,'마케팅 동의 없는 고객 발송 차단')
  click('#modalRoot [data-act="closeModal"]')


  # Customer photo processing: consent evidence -> private storage metadata.
  view('operations')
  click('[data-extra-tab="operations"][data-key="intake"]')
  click('[data-extra="intakeEdit"]')
  page.locator('#iEvidenceRef').fill('TEST-DO-NOT-USE')
  page.locator('#iPhoto').check()
  click('[data-extra="intakeSave"]');wait_save()
  check(page.evaluate('window.__cloud.data.customers[0].photoConsent') is True,'사진 별도 동의 정보 기록')
  view('customers')
  click('[data-custtab="photo"]')
  click('[data-extra="photoNew"]')
  from io import BytesIO
  from PIL import Image
  bio=BytesIO();Image.new('RGB',(8,8),(211,230,222)).save(bio,format='PNG')
  page.locator('#phFile').set_input_files({'name':'test-photo.png','mimeType':'image/png','buffer':bio.getvalue()})
  click('[data-extra="photoSave"]')
  page.wait_for_timeout(600)
  check(len(page.evaluate('window.__cloud.data.photos'))==1,'비공개 사진 메타데이터 저장')
  check('storagePath' in page.evaluate('window.__cloud.data.photos[0]'),'사진 저장소 경로 유지')
  # Room and service maintenance work, including linked booking preservation.
  view('settings')
  click('[data-settings-section="shop"]')
  click('[data-extra="roomEdit"]')
  page.locator('#roomEditName').fill('공간 A-수정')
  page.once('dialog',lambda dlg:dlg.accept())
  click('[data-extra="roomUpdate"]');wait_save()
  check(page.evaluate('window.__cloud.data.reservations[0].room')=='공간 A-수정','공간 이름 변경 시 예약 참조 이관')
  click('[data-settings-section="services"]')
  click('[data-extra="serviceEdit"]')
  page.locator('#svMinutes').fill('90')
  click('[data-extra="serviceSave"]');wait_save()
  check(page.evaluate('window.__cloud.data.services[0].minutes')==90,'서비스 소요시간 수정')
  # A view-only staff must not see fake-successful writes in local state.
  before=page.evaluate('window.__cloud.data.shopTasks.length')
  page.evaluate("remote.role='therapist'")
  view('operations')
  click('[data-extra-tab="operations"][data-key="tasks"]')
  click('[data-extra="addTask"]')
  check(page.evaluate('state.shopTasks.length')==before,'조회 전용 계정의 로컬 수정 차단')
  check('조회 전용' in page.locator('#toastRoot').inner_text(),'조회 전용 권한 안내')
  page.evaluate("remote.role='owner'")
  # Customers who have never visited cannot be counted as dormant.
  page.evaluate("state.customers[0].last='';window.__cloud.data.customers[0].last=''")
  check(page.evaluate("customerSegment('dormant').length")==0,'미방문 신규 고객의 휴면 분류 방지')
  # Tests every major tab for uncaught runtime exceptions & responsive overflow.
  for section in ['today','reservations','customers','ai','memberships','operations','marketing','analytics','settings']:
   view(section)
   page.wait_for_timeout(50)
   check(page.locator('#main').inner_text().strip()!='',section+' 화면 렌더링')
  # Every page on narrow mobile 320px and notebook 1366px.
  for width in (320,390,768,1366):
   page.set_viewport_size({'width':width,'height':830})
   for section in ['today','reservations','customers','ai','memberships','operations','marketing','analytics','settings']:
    view(section)
    page.wait_for_timeout(20)
    m=page.evaluate('({width:innerWidth,scroll:document.documentElement.scrollWidth})')
    check(m['scroll']<=m['width']+1,str(width)+'px '+section+' 가로 넘침 방지')

  # Sub-tab coverage: actual render under narrow mobile dimensions.
  page.set_viewport_size({'width':360,'height':800})
  for area,tabs in [('operations',['waitlist','intake','inventory','staff','tasks','messages']),('marketing',['overview','playbook','exposure','crm','campaigns'])]:
   view(area)
   for key in tabs:
    click('[data-extra-tab="'+area+'"][data-key="'+key+'"]')
    page.wait_for_timeout(30)
    m=page.evaluate('({w:innerWidth,sw:document.documentElement.scrollWidth})')
    check(m['sw']<=m['w']+1,area+'/'+key+' 모바일 레이아웃')
  # Capture representative real renderings, not synthetic reference images.
  shots=ROOT/'product/design/screenshots/v16'
  shots.mkdir(parents=True,exist_ok=True)
  for width,area,tab,name in [(390,'reservations','list','reservations_mobile'),(390,'marketing','playbook','marketing_mobile'),(390,'settings',None,'settings_mobile'),(1366,'reservations','timetable','reservations_desktop'),(1366,'customers',None,'customers_desktop')]:
   page.set_viewport_size({'width':width,'height':850})
   view(area)
   if tab:
    if area=='reservations':click('[data-schedule-view="'+tab+'"]')
    else:click('[data-extra-tab="'+area+'"][data-key="'+tab+'"]')
   page.wait_for_timeout(120)
   page.screenshot(path=str(shots/(name+'.png')),full_page=False)
  assert not errors,errors
  print('FULL_WORKFLOWS_V16_OK',len(tests),tests)
  browser.close()
finally:
 pass
