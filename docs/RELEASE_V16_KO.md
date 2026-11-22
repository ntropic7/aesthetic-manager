# 온결 매니저 v1.6 업데이트 적용 가이드

이번 릴리스는 v1.5 소스를 기반으로 업무 로직을 수정하고 전체 브라우저 회귀 테스트를 추가한 변경이다. 기존 Supabase SQL/테이블 스키마 변경 없음.

## Git 자동배포
1. Git 업데이트용 ZIP을 압축 해제한다.
2. 기존 `aesthetic-manager` Git 저장소의 상대 경로에 맞춰 파일을 덮어쓴다.
3. **`web/config.js`는 덮어쓰지 않는다.** 서울 Supabase URL/Publishable key는 기존 설정 유지.
4. 브랜치에 commit/push하면 Cloudflare Pages가 기존 Production URL에 자동 배포한다.
5. PWA를 설치한 기기는 완전히 닫았다가 다시 열어 최신 캐시 사용을 확인한다.
6. 테스트: 로그인 → 설정 공간/서비스 → 고객/예약 → 서비스 완료 → 회원권 → 상담 → 마케팅.

## 유의
- SQL 추가 실행은 불필요.
- 데이터 포맷 변경은 기존 회원권에 선택적 `id`를 추가하는 하위 호환 변경이다.
- 운영 SQL 및 실고객 동작까지 검증한 버전이 아니므로 실제 고객 데이터는 넣지 않는다.
- `npm run test:all-local`을 위한 Python Playwright/Chromium 의존성은 별도 설치가 필요하다.
