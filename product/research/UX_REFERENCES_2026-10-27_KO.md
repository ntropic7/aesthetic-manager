# 온결 매니저 v1.5 UX 벤치마크 — 출처 기반

조사일: **2026-10-27**. 기존 v1.3/v1.4 경쟁제품 샘플링 자료는 이 폴더에 원본 보존했다. 아래 표는 이번 개선의 직접 근거만 추렸다. 온라인 공개 문서에 대한 비교이지 타사 앱의 최신 실제 스크린 전수 검증은 아니다.

| 공개 자료 | 관찰 내용 | 온결 구현 결정 | 출처 |
|---|---|---|---|
| Vagaro Calendar Configuration | 휴대폰/PC에서 일정 보기·직원 필터와 표시 설정을 구분하며, 직원 순서·시간 해상도 조정 가능 | 시간표 컨트롤은 예약 화면 안에 두고, 표시 크기와 직원 필터를 분리 | https://support.vagaro.com/hc/en-us/articles/204347700-Set-Calendar-Configuration-Settings |
| Square Appointments | 예약·대기·팀·고객문서·노쇼·공간 예약이 하나의 운영 도메인에 묶임 | 직원·서비스·공간을 설정으로, 현업 조작은 예약/고객/오늘로 분리 | https://squareup.com/us/en/appointments |
| Square Support | 실제 예약 수락/거절, 대기예약, 일정, 고객 프로필이 업무 단위로 안내됨 | 상단 기능 홍보보다 실제 '다음 행동' 버튼 강조 | https://squareup.com/help/us/en/topic/appointments |
| Android Responsive Navigation | 좁은 폭에는 하단 내비게이션, 넓은 폭에는 레일/드로어 등 적응형 패턴 권고 | 모바일 하단 5개, 기타 업무는 더보기, 데스크톱은 사이드바 | https://developer.android.com/develop/ui/views/layout/build-responsive-navigation |
| Flutter adaptive | 화면의 논리 픽셀 폭을 기준으로 UI 분기, 기기명보다 사용 가능한 공간에 따라 선택 | 360/390/430/768/1024/1366px 테스트 | https://docs.flutter.dev/ui/adaptive-responsive/general |
| W3C WCAG 2.2 | 320px 콘텐츠 reflow, 200% 텍스트 확대, 조작 타깃 기준, 드래그 대체수단 | 카드/폼 겹침 방지·44px 권장 타깃·예약 드래그 외 상세 편집 제공 | https://www.w3.org/TR/WCAG22/ |
| W3C Reflow Understanding | 모바일에서 불필요한 양방향 스크롤 금지(특수 시간표 예외) | 시간표만 의도적 내부 스크롤, 나머지 카드/설정은 한 축 | https://www.w3.org/WAI/WCAG22/Understanding/reflow.html |
| Baymard mobile forms | 필드 설명이 입력 근처에 없거나 레이블이 사라지면 입력 실패 증가 | 필수 라벨 보존, 조건부 설명, 단일 열 폼 | https://baymard.com/research-articles/mobile-ecommerce-checkout-forms |
| Baymard single column forms | 다열 입력은 해석·검토 부담 증가 | 좁은 화면 폼을 단일 열로 변환 | https://baymard.com/research-articles/avoid-multi-column-forms |

## 기존 경쟁제품 조사 범위

`COMPETITOR_SURVEY_V14_ARCHIVE.md`에 공비서, 콜라보살롱, 헤어짱·뷰티짱, 반반노트, 뽀숑로그 비즈, 에스테라, ClientNote, Fresha, Square, Vagaro, Phorest, Zenoti, Booksy, GlossGenius, Mangomint, Mindbody 등 약 16종의 **공개 자료 기반 비교**와 앱스토어 링크를 보존했다.

## 신뢰도와 주의

- **공식 문서**는 제공한다고 명시한 기능의 근거이지 UX 품질 우수성을 독립적으로 입증하는 자료는 아니다.
- **스토어 리뷰**는 개별 사용 사례·시점·버전에 한정되므로 일반화하지 않는다.
- **규범적 UX 가이드**는 온결의 구현 목표이며 지금 이 코드가 WCAG 인증을 받았다는 의미가 아니다.
- 타 제품 화면 디자인을 그대로 복제하지 않고 동선과 컴포넌트 원칙만 학습한다.
- 가격, API 제공, 검색 순위는 운영 전 다시 확인한다.
