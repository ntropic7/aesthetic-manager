# 온결 매니저 v1.7 적용 안내

## Git 자동 배포
1. 변경파일 ZIP의 `aesthetic-manager/` 폴더 내용을 Git 프로젝트에 같은 상대 경로로 반영.
2. `web/config.js`는 ZIP에 넣지 않음. 서울 Supabase URL/Publishable key는 기존 설정 유지.
3. `npm run test:all-local` 실행 후 Git Push하면 기존 Cloudflare Pages 주소에 자동 배포.
4. 신 버전 확인: 상단 `● 연결됨 / ● 저장 중 / ✓ 서버 저장됨 / ! 저장 실패` 상태 표시. 저장 실패는 무시하지 말 것.

## Supabase SQL 추가(별도 작업)
- **코드 Push만으로 SQL은 실행되지 않음.**
- 신규 Supabase: `supabase/INSTALL_NEW_PROJECT.sql` = 001~006 통합.
- 기존 Supabase: 001~005가 설치된 프로젝트는 `supabase/migrations/006_state_integrity_guard.sql`만.
- 006은 실제 PostgreSQL 서버 실행 미검증. 운영 DB에 바로 적용하지 말고 별도 테스트 환경에서 충돌·권한 테스트 후 적용.
- 데이터가 없는 초기 프로젝트라면 상대적으로 간단하지만, SQL 성공 여부를 반드시 확인할 것.

## 변경 내용
- 예약·회원권·결제·재고 예외값 검증 강화
- 서버 ACK에 근거한 영구 저장 상태 표시와 실패 경고
- DB 레벨 중복 예약/금액 방어 트리거(추가 SQL)
- Cloudflare CSP 헤더 개선
- 검사 결과: `docs/qa/FULL_AUDIT_V17_KO.md`

## 운영 주의
이 앱은 여전히 JSONB 파일럿이고 실고객 개인정보 투입용 상용 인증이 아님. 정상 저장/타인 접근 제한/백업·복구/법적 동의가 증명되기 전까지 가상 정보만 사용.
