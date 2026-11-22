# 경쟁제품 업무 흐름 대비 온결 v1.6 검수

조사 일자: 2026-10-27. 공식 서비스 문서 기준. 실제 경쟁 제품의 유료 계정에 로그인해 제품 전체를 실습한 결과는 아니며, 제공 기능 안내 및 공개 데모에서 확인 가능한 범위의 비교다.

| 서비스 | 참고한 공식 문서 | 온결에서 확인·개선한 점 |
|---|---|---|
| Fresha | https://www.fresha.com/help-center/knowledge-base/calendar | 일·주·목록, 예약 상태, 직원·공간·충돌, 예약 이동·취소 상태 경로를 각각 점검 |
| Fresha | https://www.fresha.com/help-center/knowledge-base/clients/607-client-forms-overview | 상담표를 예약/고객 프로필에 연결, 고객정보 변경과 동의 증빙은 분리 |
| Fresha | https://www.fresha.com/help-center/academy/run-your-business/schedule-appointments/lessons/100253 | 드래그와 빠른 수정, 노쇼·취소를 동일 상세 화면에서 접근 가능하게 유지 |
| Square Appointments | https://squareup.com/us/en/appointments | 모바일에서 예약 상세·고객 조회·운영 상태를 몇 번의 조작으로 이어가는 구성 참고 |
| Vagaro Pro | https://www.vagaro.com/pro | SOAP notes, 직원 권한·재고·마케팅 항목을 서로 분리하고 운영 데이터 연결 |
| Phorest | https://www.phorest.com/features/ | 마케팅 자동화 자체보다 예약→상담→재예약과 매출 연결의 정확성을 목표로 설정 |
| 네이버 예약 | https://smartplace.naver.com/introduction/solution-market/booking | 국내 사용자의 모바일 예약·실시간 상태 변경 기대치, 검색 노출 연계 중요성 확인 |

## 이번에 확인한 제품 전략
1. **신뢰성 > 기능 숫자:** 예약 중복·완료/환불·회원권 잔여 보존을 최우선으로 검사한다.
2. **현장 작업 최소화:** 방문 준비 카드 → 고객카드 → 상담/서비스 완료/재예약 연결.
3. **AI는 승인을 거친 보조:** 텍스트 분석·프로필 업데이트는 직원 승인 전 자동 확정하지 않는다.
4. **마케팅은 실행 근거가 필요:** 추출 고객 수, 수신동의 수, 채널 상태, 성과의 수동/자동 출처를 분리.
5. **모바일은 별도 사용 환경:** 복잡한 관리표는 목록으로 전환, 더보기/설정이 사라지지 않게 한다.

## 다음 제품 검증 지표
예약 생성 시간, 노쇼/취소 복구 시간, 상담 작성·승인 시간, 고객별 방문 전 정보 확인 시간, 신규/재방문 구분 정확도, 캠페인 대상 정확도, 관리자 승인/직원권한 오류율.

공식 제품 기능 목록이 있다고 동일 수준의 온결 기능 구현이 완료됐다는 뜻은 아니다. 연동 전 기능과 운영 차단 항목은 `docs/qa/RELEASE_QA_V16_KO.md` 참조.
