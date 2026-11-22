# 온결 매니저 제품 리서치·전략·디자인 기준

이 디렉터리는 앱 실행 코드(`web/`)와 독립적인 **제품 의사결정 근거**다. Codex 등 개발 에이전트가 기능을 추가하기 전에 확인할 수 있도록 소스와 함께 버전 관리한다.

- `research/` — 국내외 서비스 비교, 공식 제품 문서 및 UX 연구, 출처와 한계
- `strategy/` — 온결의 차별화 포지셔닝·측정 KPI·기능별 로드맵
- `design/` — 모바일/태블릿/PC 적응형 레이아웃, 용어사전, UX 수용 기준
- `skills/` — 향후 AI 마케팅·상담 스킬 데이터 설계 예시 (**실제 모델 호출은 아직 미연결**)

## 개발 전에 읽을 순서
1. `design/UX_PRINCIPLES_V15_KO.md`
2. `design/COPY_GLOSSARY_V15_KO.md`
3. `strategy/DIFFERENTIATION_AND_KPIS_KO.md`
4. `design/QA_CHECKLIST_V15_KO.md`
5. 세부 기능 구현 시 `research/`의 출처 링크 재확인

법률/개인정보 자료는 별도로 `docs/privacy/`에도 있다. 운영 정보는 `/web/config.js`와 Supabase 설정으로 관리한다. 실고객 데이터를 넣기 전 보안·동의·권한 점검이 필요하다.
