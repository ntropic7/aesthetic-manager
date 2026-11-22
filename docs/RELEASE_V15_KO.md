# 온결 매니저 v1.5 Git 업데이트 안내

## 적용 순서
1. 기존 Git 저장소에 v1.5 `web/app.js`, `web/index.html`, `web/style.css`, `web/sw.js`를 덮어쓴다.
2. `product/` 폴더와 원하는 문서 및 테스트를 추가한다.
3. 기존 운영 중인 `web/config.js`는 **덮어쓰지 않는다**. 서울 Supabase Project URL·Publishable key가 그대로 있어야 한다.
4. `npm test` 실행. Chromium 설치 환경이라면 `npm run test:browser`도 수행.
5. Git Push 후 기존 Cloudflare Pages 운영 URL에서 새 버전을 확인한다.
6. 기존 설치 PWA가 예전 화면을 보여주면 새로고침·재실행. `sw.js` 캐시 버전 v150으로 갱신했다.

## 서버 관련
- 이번 버전은 화면과 문구 개선이므로 Supabase SQL을 새로 실행하지 않는다.
- `web/config.js`와 `.env`, Supabase SQL 정책/함수를 임의로 초기화하지 않는다.
- RLS, 개인정보, 직원 계정 권한, 온라인 결제, 카카오 발송, AI/이미지 판독은 실서버 별도 검증이 필요하다.

## 확인할 주요 화면
- 모바일 320/390px: 오늘 예약 카드, 하단 메뉴, '더보기', 설정 6개 항목, 마케팅 5탭 표시.
- PC 1366px: 사이드바, 오늘 예약, 설정 화면, 마케팅, 예약 시간표 이동·확대/축소.
- 상담·사진·회원권·주차·고객 데이터 기능은 기존 v1.4 코드 유지.

## 테스트 결과
- 자동 Node 테스트(기존+신규) 통과.
- 모의 Supabase 브라우저 로그인→매장 생성→직원·서비스·고객·예약 저장 통과.
- 7개 너비에서 오늘/설정/마케팅 화면 문서 가로 넘침 없음.
- **실제 Cloudflare / Supabase 운영 연결은 이 환경에서 검증하지 못했음.**
