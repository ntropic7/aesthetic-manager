# 온결 매니저: 플랫폼 제약과 외부 연동 조사 (파일럿 전 점검)

조사일: **2026-12-02**
대상: Supabase Free(서울), Supabase Auth 메일(SMTP), 카카오 알림톡, supabase-js 없이 쓰는 Auth REST, Cloudflare Pages Free
방법: 공급사 공식 문서와 가격 페이지를 직접 열어 확인했다. 문서가 모호한 부분은 오픈소스 원문(`supabase/auth`, `supabase/supabase-js`의 master 브랜치, 조사일 기준)으로 확인했다.

근거 표기:
- **[공식]** 공급사 공식 문서, 가격 페이지, 공지
- **[코드]** 공개 소스코드 원문
- **[제3자]** 파트너사, 블로그, 비교 글 (참고용)
- **[미확인]** 공식 근거를 찾지 못함

대부분의 공급사 페이지에는 게시일이나 수정일이 없다. 날짜가 표시된 경우에만 적고, 나머지는 "확인일 2026-12-02"로 간주한다. 가격은 조사일 기준이며 VAT 포함 여부를 함께 적었다.

---

## 0. 결론 요약

### 0.1 실제 파일럿을 막는 항목

| # | 차단 요인 | 이유 | 해결 |
|---|---|---|---|
| B1 | **Custom SMTP 미설정** | Supabase 기본 발송기는 프로젝트가 속한 조직(Team)의 멤버 주소로만 메일을 보내고, 시간당 2통으로 제한된다 [공식]. 외부 사용자가 가입하면 `/auth/v1/signup`이 **HTTP 400 `email_address_not_authorized`**("Email address "…" cannot be used as it is not authorized")로 실패한다. 확인 메일 발송이 가입 DB 트랜잭션 안에서 실행되므로 **계정 자체가 만들어지지 않는다** [코드]. 같은 검사가 재발송과 비밀번호 재설정 메일에도 적용된다 [코드]. | 자체 도메인을 준비하고, SMTP 공급자에서 도메인을 인증한 뒤 Supabase에 Custom SMTP를 설정한다 (2장) |
| B2 | 인증 메일 문구를 바꿀 수 없음 | **2026-06-03 이후 생성된 Free 프로젝트**는 기본 발송기를 쓰는 동안 메일 템플릿을 수정할 수 없다 [공식]. 서울 프로젝트가 여기에 해당할 가능성이 높다 (`docs/EMAIL_AUTH_SETUP_KO_V12.md`의 판단). | Custom SMTP를 켜면 템플릿을 수정할 수 있다 [공식] |
| B3 | 백업이 없고 일시정지됨 | Free 플랜에는 자동 백업과 PITR이 없다. 7일간 활동이 적으면 프로젝트가 일시정지된다 [공식]. 실고객 정보를 넣은 뒤에는 복구 수단이 없다. | Pro($25/월, 일일 백업 7일 보관)로 올리거나, 자체 백업(GitHub Actions + 암호화)을 만들고 복원 리허설을 한다. **Storage 사진은 어느 플랜에서도 DB 백업에 포함되지 않는다** [공식]. |
| B4 | 비밀번호 재설정 기능이 없음 | 현재 `web/` 코드에는 `/auth/v1/recover` 호출이 없다(grep으로 확인). 사용자가 비밀번호를 잊으면 운영자가 수동으로 처리해야 한다. | 4.3절의 흐름을 구현한다 |
| B5 | 다중 탭 세션 경합 (높은 위험) | `web/sync.js`는 탭마다 메모리에 든 refresh token을 쓰고, 공유 `localStorage`를 다시 읽지 않는다. 갱신에 실패하면 원인이 네트워크 오류여도 공유 세션을 지운다(48~53행). 한 탭이 토큰을 두 번 이상 회전시킨 뒤 다른 탭이 옛 토큰으로 갱신하면, 서버는 이를 **재사용으로 보고 세션 전체를 종료**한다 [코드]. | 4.7절 방식: 저장소 재확인, Web Locks, storage 이벤트를 쓰고 일시 오류에서는 세션을 유지한다 |

알림톡을 파일럿에서 약속하지 않았다면 차단 요인은 아니다. 다만 준비 기간이 길다. 카카오 채널 비즈니스 심사에 수일이 걸리고, 템플릿 심사는 카카오 기준 2영업일 이내다(딜러사 안내로는 1~5영업일). 그래서 다른 작업과 병행해서 시작하는 것이 좋다.

### 0.2 추천

| 영역 | 추천 | 비용 (조사일 기준) | 근거 |
|---|---|---|---|
| Auth SMTP | **Resend 무료 플랜**과 자체 도메인의 서브도메인(예: `mail.<도메인>`) | 무료: 월 3,000통, 일 100통. 초과 시 Pro $20/월(5만 통) [공식] | Supabase 공식 추천 목록에 있고, Supabase SMTP 연동 가이드가 있다. Postmark나 Brevo처럼 별도 계정 승인 절차가 공식 문서에 안내되어 있지 않고, 도쿄(ap-northeast-1) 발송 리전을 고를 수 있다. 파일럿 물량은 무료로 충분하다. |
| SMTP 대안 | NHN Cloud Email (국내, 원화 결제) | 0.4~0.5원/통 [제3자: NHN 파트너 표기, 공식 요금표 수치 미확인] | 국내 지원과 원화 결제가 장점이다. 무료 구간은 확인하지 못했다. |
| 알림톡 (파일럿) | **솔라피(SOLAPI)** | 알림톡 13원, SMS 18원, LMS 45원, MMS 110원 (VAT 별도). 기본료와 API 이용료는 무료 [공식] | 가격, 문서, HMAC 인증 방식이 공개되어 있고 개인 계정으로 가입할 수 있다. 카카오 발송 실패 시 문자 대체발송이 기본 설정이다. 파일럿 물량에서는 단가 차이가 월 수천 원 수준이다. |
| 알림톡 (확장 시) | NHN Cloud(카카오 공식 딜러) 또는 알리고 | NHN: 알림톡 약 7.9원, SMS 9.9원, LMS 30원 [제3자]. 알리고: 알림톡 6.5원, SMS 8.4원, LMS 25.9원 [공식 홈페이지] | 물량이 늘면 단가를 비교해 전환을 검토한다 |

### 0.3 운영자(오너)가 가입하고 준비할 것

1. **도메인 1개.** 등록기관은 어디든 된다. DNS는 Cloudflare 무료 DNS로 관리할 수 있다. SMTP 공급자는 모두 자체 도메인 인증을 요구하는데, `pages.dev`에는 DNS 레코드를 추가할 수 없다.
2. **Resend 계정(무료).** 도메인을 추가하면서 리전을 Tokyo로 고르고, DNS에 DKIM과 Return-Path 레코드, `_dmarc` TXT(처음에는 `p=none`)를 등록한 뒤 API 키를 발급한다.
3. **Supabase 대시보드 설정.** SMTP, 한국어 메일 템플릿(가입 확인, 비밀번호 재설정), URL Configuration, Rate Limits를 설정한다. Pro 업그레이드는 선택이다.
4. **알림톡 (파일럿 매장 명의 권장).**
   1. 카카오비즈니스 통합 가입
   2. 매장 카카오톡 채널 개설
   3. 비즈니스 정보 심사 (개인사업자 대표는 카카오톡 전자증명서, 법인은 사업자등록증과 대표자 휴대폰 본인인증)
   4. 채널 홈 공개와 고객센터 정보 입력
   5. 솔라피 가입과 채널 연동
   6. 템플릿 심사 요청
   7. SMS 대체발송용 발신번호 등록
   8. 충전
5. **백업 보관처 (Free를 유지하는 경우).** 비공개 저장소나 버킷과 암호화 키를 준비한다. 덤프 파일을 Git에 커밋하지 않는다.
6. **Cloudflare Pages 설정.** 테스트 도구를 devDependency로 추가할 계획이라면 `SKIP_DEPENDENCY_INSTALL=1`과 Build watch paths를 미리 설정한다 (5장).

---

## 1. Supabase Free 플랜 (확인일 2026-12-02)

### 1.1 한도 비교 [공식: 가격 페이지, 문서]

| 항목 | Free ($0) | Pro ($25/월부터) |
|---|---|---|
| DB | 500 MB (공유 CPU, 500 MB RAM) | 프로젝트당 8 GB 디스크, 초과 시 $0.125/GB |
| Storage | 1 GB. 파일 1개 최대 **50 MB** | 100 GB, 초과 시 $0.0213/GB. 파일 크기 한도는 최대 500 GB까지 설정 가능 |
| Egress | 5 GB, 캐시 Egress 5 GB 별도 | 250 GB와 캐시 250 GB. 초과 시 $0.09/GB, 캐시는 $0.03/GB |
| MAU | 50,000 | 100,000, 초과 시 $0.00325/MAU |
| Edge Function 호출 | 500,000회 | 2,000,000회, 초과 시 100만 회당 $2 |
| Edge Function 수 / wall clock | 100개 / 150초 | 1,000개 / 400초 (메모리 256 MB, CPU 2초는 공통) |
| Realtime | 동시 접속 200, 월 200만 메시지 | 동시 접속 500, 월 500만 메시지 |
| 프로젝트 수 | 활성 프로젝트 2개 | 첫 프로젝트 포함. 추가 프로젝트는 약 $10/월. 조직당 컴퓨트 크레딧 $10/월로 Micro 1개를 충당 |
| 일시정지 | 1주 비활성 시 일시정지 | 없음 |
| 백업 | **없음** | 일일 백업 7일 보관. PITR은 애드온(7일 보관 약 $100/월) |
| 로그 보존 | 1일 | 7일 |
| 지원 | 커뮤니티 | 이메일 |
| 유출 비밀번호 차단 | 불가 | 가능 (Pro 이상) |
| 세션 time-box, 비활성 타임아웃, 단일 세션 | 불가 | 가능 (Pro 이상) |
| 비용 상한(Spend cap) | 해당 없음 | 기본으로 켜져 있음 |

출처: [가격](https://supabase.com/pricing), [Edge Functions 한도](https://supabase.com/docs/guides/functions/limits), [Storage 파일 한도](https://supabase.com/docs/guides/storage/uploads/file-limits), [유출 비밀번호 차단](https://supabase.com/docs/guides/auth/password-security), [세션](https://supabase.com/docs/guides/auth/sessions)

**Free 한도를 넘었을 때** [공식, [Billing FAQ](https://supabase.com/docs/guides/platform/billing-faq)]: 먼저 알림이 오고 유예 기간이 주어진다. 이후에도 계속 넘으면 프로젝트 일시정지, DB 읽기 전용 전환, API 402 응답 같은 제한이 걸릴 수 있다. 사용량 때문에 걸린 제한은 다음 청구 주기에 쿼터가 다시 채워지면 풀린다.

파일럿 영향:
- 고객 사진을 서명 URL로 조회하는 트래픽은 Egress 5 GB에 포함된다.
- Free는 로그를 1일만 보존하므로 메일 발송 실패를 조사하려면 당일에 Auth 로그를 확인해야 한다.

### 1.2 일시정지 규칙과 복구 [공식]

**규칙** ([Project Pausing](https://supabase.com/docs/guides/platform/free-project-pausing)):
- Free 프로젝트는 **7일 동안 사용자 DB 활동이 충분하지 않으면** 일시정지된다.
- 문서 표현은 "매일 DB 요청이 몇 건만 있어도 보통 충분하다"이다.
- 일시정지 약 1주 전에 경고 메일이 오고, 정지 후에는 확인 메일이 온다. 수신자는 프로젝트 소유자다.
- 유료 플랜 프로젝트는 비활성 때문에 정지되지 않는다.

**복구:**
- 대시보드에서 조직을 고르고, 정지된 프로젝트를 고른 뒤 **Resume project**를 누른다. 데이터와 설정이 그대로 돌아온다.
- 복구에 걸리는 시간은 문서에 나와 있지 않다.
- Management API에도 `POST /v1/projects/{ref}/restore` 엔드포인트가 있다 [공식: Management API OpenAPI].

**복구 가능 기간:**
- 현재 문서 기준으로 정지 후 **최대 1년**이다.
- 2024년 6월 changelog는 "90일"이었다 ([changelog](https://supabase.com/changelog/27497-paused-free-plan-projects-are-restorable-for-90-days)). 이후 기간이 늘어난 것으로 보인다.

**기간이 지나거나 프로젝트를 삭제하기 전에** ([복구 가이드](https://supabase.com/docs/guides/troubleshooting/restore-project-after-90-days-pause)):
- 정지된 프로젝트 화면에서 DB `.backup` 파일과 Storage 파일을 내려받을 수 있다.
- 이 파일로 새 프로젝트를 만들고 `psql`과 `supabase storage cp`로 옮긴다.
- **프로젝트를 삭제하면 백업까지 영구 삭제된다.**

**판단:**
- 매장이 매일 쓰는 운영 프로젝트는 정지될 가능성이 낮다.
- 스테이징용 Free 프로젝트는 정지된다고 가정한다.
- 운영 데이터 보호를 "keep-alive 핑"에 맡기지 않는다.

### 1.3 무료 프로젝트 수 [공식, [Billing FAQ](https://supabase.com/docs/guides/platform/billing-faq)]

- 사용자 1명당 **활성 무료 프로젝트 2개**까지 만들 수 있다.
- 한도 확인은 조직 단위로 이루어진다. 조직 안의 Owner나 Admin 중 한 명이라도 무료 한도를 다 썼다면, 그 조직에서는 새 무료 프로젝트를 만들 수 없다.
- **일시정지된 프로젝트는 한도에 포함되지 않는다.**
- 현재 운영 중인 서울 프로젝트가 1개이므로, 무료 프로젝트 1개를 더 만들 여유가 있다(복원 리허설용 등). 옛 시드니 프로젝트는 이미 삭제했다.

### 1.4 백업

**Free 플랜 상태** [공식, [Backups](https://supabase.com/docs/guides/platform/backups)]:
- 자동 백업이 없다. 문서는 Free 프로젝트에 대해 "CLI로 정기적으로 내보내고 외부에 보관하라"고 권한다.
- Pro는 최근 7일치 일일 백업, Team은 14일, Enterprise는 최대 30일을 보관한다.
- PITR은 Pro 이상에서 쓰는 애드온이다. 7일 보관 약 $100/월, 14일 약 $200/월, 28일 약 $400/월이다. WAL을 2분 간격으로 올리므로 최악의 경우 RPO는 2분이다. PITR을 켜면 일일 백업은 중단된다.
- **Storage 객체는 어떤 백업에도 포함되지 않는다.**

**자체 백업 방법 비교**

| 방법 | 가능 여부 | 메모 |
|---|---|---|
| `supabase db dump` (공식 CLI) | 가능 [공식] | roles, schema, data를 3개 파일로 나눠 덤프한다. 명령은 `--role-only`, 기본(스키마), `--data-only --use-copy -x storage.buckets_vectors -x storage.vector_indexes` 순서다. **로컬에서 실행하려면 Docker가 필요하다.** 현재 WSL에는 Docker가 없다. ([가이드](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)) |
| GitHub Actions 예약 백업 | 가능, **권장** [공식] | 공식 예제는 `supabase/setup-cli@v1`과 cron `0 0 * * *`로 위 3개 덤프를 실행한다. 연결 문자열은 Secrets의 `SUPABASE_DB_URL`에 넣는다. **GitHub 러너는 IPv4만 지원하므로 Session pooler 문자열**(`postgresql://postgres.<ref>:<pw>@aws-<n>-<region>.pooler.supabase.com:5432/postgres`, Connect 패널에서 복사)을 쓴다. ([가이드](https://supabase.com/docs/guides/deployment/ci/backups)) |
| `pg_dump` 직접 실행 | 가능 | CLI 내부에서도 pg_dump를 쓴다. 공식 문서는 pg_dump나 백업 용도로 **Direct connection**을 권한다. 다만 Free의 Direct 연결은 **IPv6 전용**이므로, IPv4 환경에서는 Session pooler(5432)를 쓴다 ([연결 문서](https://supabase.com/docs/guides/database/connecting-to-postgres)). 클라이언트 버전이 서버 메이저 버전 이상이어야 한다는 것은 일반적인 Postgres 원칙이다. |
| Management API | **백업 수단이 아님** [공식] | 백업 관련 엔드포인트는 플랫폼 백업 목록 조회, 물리 백업과 PITR 복원, restore point 정도다(유료 플랜용). 논리 덤프를 내려받는 엔드포인트는 없다. 프로젝트 pause와 restore는 있다 ([OpenAPI](https://api.supabase.com/api/v1-json)). |
| Storage 파일 | 별도로 백업해야 함 | `supabase storage cp`(복구 가이드에서 사용) 또는 [S3 호환 API](https://supabase.com/docs/guides/storage/s3/compatibility)로 버킷 파일을 주기적으로 내려받는다 |

**주의 사항:**
- 공식 GitHub Actions 예제는 덤프를 **저장소에 커밋**한다. 그런데 `data.sql`에는 `auth.users`의 이메일과 비밀번호 해시가 평문으로 들어간다. 공식 문서도 공개 저장소 금지, Git 히스토리 잔존, 대규모 프로젝트에서는 비공개 버킷 사용을 경고한다.
- 온결에서는 덤프를 커밋하지 말고, **암호화(age 또는 gpg 등)한 뒤 비공개 저장소에 업로드**하는 방식을 권장한다.
- GitHub 같은 국외 저장소에 고객 데이터를 보관하는 것은 개인정보 국외 이전과 처리위탁 고지 문제와 연결된다. `docs/privacy/` 점검 항목에 추가해야 한다.

**복원 리허설:**
- 남은 무료 슬롯으로 임시 프로젝트를 만들고, `psql --single-transaction -v ON_ERROR_STOP=1 -f roles.sql -f schema.sql -c 'SET session_replication_role = replica' -f data.sql`로 복원해 확인한 뒤 프로젝트를 삭제한다.
- Auth 설정, API 키, Edge Functions, auth/storage 스키마의 커스텀 트리거와 RLS는 덤프로 옮겨지지 않는다 [공식].

### 1.5 Pro 비용과 추가 기능, 파일럿 판단

Pro는 조직당 **$25/월**이고, $10 컴퓨트 크레딧이 포함되어 Micro 프로젝트 1개를 충당한다. 추가 프로젝트는 약 $10/월이다.

추가되는 것:
- 일시정지 없음
- 일일 백업 7일 보관
- 1.1절 표의 상향된 한도
- 이메일 지원과 로그 7일 보관
- 유출 비밀번호 차단, 세션 정책
- 비용 상한(기본 켜짐) [공식]

**권고:**
- **실고객 개인정보와 사진을 넣는 시점에는 Pro로 올리는 것**이 가장 단순한 위험 감소책이다. 백업 공백과 일시정지를 함께 해결한다.
- 다만 Pro의 일일 백업도 Storage 사진을 포함하지 않고, 복원은 같은 프로젝트를 덮어쓰며 그동안 다운타임이 생긴다. 따라서 **Pro로 올리더라도 외부 논리 백업과 Storage 백업은 별도로 유지**해야 한다.
- Free로 파일럿을 진행한다면 GitHub Actions 일일 백업(암호화), Storage 주간 백업, 복원 리허설 1회를 파일럿 시작 조건으로 둔다.

---

## 2. Supabase Auth 이메일

### 2.1 기본(내장) 발송기의 제한 [공식, 코드]

| 항목 | 내용 |
|---|---|
| 수신 가능 주소 | 프로젝트가 속한 **조직(Team) 멤버의 주소만** 받을 수 있다. 그 외 주소는 "Email address not authorized" 오류가 난다. 2024-09-26부터 적용됐다 ([changelog 2024-09-18](https://supabase.com/changelog/29370-supabase-auth-changes-to-default-email-provider), [SMTP 문서](https://supabase.com/docs/guides/auth/auth-smtp)). |
| 속도 제한 | **시간당 2통**. 문서는 이 값이 예고 없이 바뀔 수 있다고 적고 있다 ([Rate limits](https://supabase.com/docs/guides/auth/rate-limits)). |
| 성격 | SLA 없는 best-effort 서비스다. 팀원 대상 테스트, 데모, 중요하지 않은 프로젝트용이다. |
| 템플릿 | 2026-06-03 이후 생성된 Free 프로젝트는 기본 발송기를 쓰는 동안 템플릿을 수정할 수 없다. 기존 프로젝트, 유료 플랜, Custom SMTP를 쓰는 프로젝트는 영향이 없다 ([changelog 2026-06-03](https://supabase.com/changelog/46599-changes-to-email-template-customisation-on-free-tier)). |
| 외부인이 가입할 때 | 메일 발송 단계(`sendEmail`)에서 수신 주소 허용 여부를 검사한다. 허용되지 않은 주소면 `400 email_address_not_authorized`를 반환한다. 가입 처리(`signup.go`)는 확인 메일 발송을 DB 트랜잭션 안에서 실행하므로, 발송 오류가 나면 트랜잭션이 롤백되어 **사용자 행이 남지 않는다** [코드: [`internal/api/mail.go`](https://github.com/supabase/auth/blob/master/internal/api/mail.go), [`signup.go`](https://github.com/supabase/auth/blob/master/internal/api/signup.go)]. 지금 앱에서는 "회원가입 실패: Email address … not authorized" 메시지가 보이게 된다. |

이 제한은 **Pro 플랜에서도 똑같이 적용된다.** 즉 플랜과 상관없이 실사용자를 받으려면 Custom SMTP나 Send Email Hook이 필요하다.

### 2.2 Custom SMTP 설정 방법 [공식, [Auth SMTP](https://supabase.com/docs/guides/auth/auth-smtp)]

**대시보드:**
- Authentication > SMTP(Emails 화면의 SMTP Settings)에서 Enable Custom SMTP를 켠다.
- 입력값은 Host, Port, Username, Password, Sender email(예: `no-reply@mail.<도메인>`), Sender name(`온결 매니저`)이다.

**Management API:**
```
PATCH https://api.supabase.com/v1/projects/$PROJECT_REF/config/auth
Authorization: Bearer <계정 access token>
{ "external_email_enabled": true, "mailer_autoconfirm": false,
  "smtp_admin_email": "no-reply@mail.<도메인>", "smtp_host": "smtp.resend.com",
  "smtp_port": 465, "smtp_user": "resend", "smtp_pass": "<RESEND_API_KEY>",
  "smtp_sender_name": "온결 매니저" }
```

**속도 제한:**
- Custom SMTP를 켜면 발송 한도의 기본값이 **시간당 30통**(프로젝트 전체)으로 바뀐다. Rate Limits 화면에서 조정할 수 있다.
- 공급자 한도에 맞춰 설정한다. Resend 무료는 하루 100통이다.

**그 밖의 Auth 기본 한도** [공식]:
- `/signup`, `/recover`, `/resend`, `/otp`, `PUT /user`: IP당 5분에 30회
- `/recover`, `/signup` 확인 메일: 사용자당 60초에 1회
- `/verify`: IP당 5분에 30회
- `/token` (로그인, refresh): IP당 5분에 150회
- 매장 Wi-Fi처럼 여러 기기가 같은 IP를 쓰는 환경에서도 파일럿 규모라면 충분하다.
- `GET /user`에는 이 제한이 걸리지 않는다 [코드: [`api.go`](https://github.com/supabase/auth/blob/master/internal/api/api.go) 라우트].

**공식 권고:** 자체 도메인을 쓰고, SPF·DKIM·DMARC를 설정한다. 인증 메일과 마케팅 메일은 발송 도메인을 분리하고, 예비 SMTP 공급자를 확보해 둔다.

**템플릿에서 쓸 수 있는 변수** ([Email Templates](https://supabase.com/docs/guides/auth/auth-email-templates)):
- `{{ .ConfirmationURL }}`, `{{ .Token }}`(6자리 OTP), `{{ .TokenHash }}`, `{{ .SiteURL }}`, `{{ .RedirectTo }}`, `{{ .Data }}`, `{{ .Email }}`
- 같은 문서는 메일 보안 스캐너가 링크를 미리 열어(prefetch) 일회용 토큰을 소진시킬 수 있다고 경고한다. 해결책으로 OTP 코드를 쓰거나, 링크가 앱 페이지로 가고 사용자가 버튼을 눌러야 확인되도록 만들라고 안내한다.

**봇 방지:**
- Supabase Auth는 hCaptcha와 **Cloudflare Turnstile**을 지원한다 ([CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha)).
- CAPTCHA를 켜면 REST 요청 본문에 `gotrue_meta_security.captcha_token`을 넣어야 한다 [공식: Auth OpenAPI].
- 초대 기반 파일럿에서는 선택 사항이지만, 공개 가입을 열기 전에는 켜는 것을 권장한다. 가입 시도마다 메일이 발송되므로 발송 비용과 도메인 평판에 영향이 있다.

### 2.3 SMTP 공급자 비교 (확인일 2026-12-02)

| 공급자 | 무료 구간 | 유료 시작가 | Supabase SMTP 값 | 자체 도메인 | 가입·승인 | 메모 |
|---|---|---|---|---|---|---|
| **Resend** | 월 3,000통, **일 100통**(UTC 자정 초기화). 도메인 3개, 데이터 30일 보관 [공식] | Pro $20/월(5만 통), $35/월(10만 통). 초과분 $0.90/1,000통 | `smtp.resend.com:465`, 사용자 `resend`, 비밀번호는 API 키 [공식] | **필수.** 공용이나 공유 도메인은 쓸 수 없다. Return-Path는 기본으로 `send.` 서브도메인을 쓴다 | 도메인 인증 후 발송. 별도 계정 승인 절차는 문서에서 찾지 못함 | 발송 리전으로 us-east-1, eu-west-1, sa-east-1, **ap-northeast-1(도쿄)** 중 선택 가능. API는 초당 10요청. 반송률 4% 미만, 스팸 신고율 0.08% 미만을 유지해야 한다 [공식] |
| **Brevo** | **일 300통**. 계정이 발송 승인을 받은 뒤부터 쓸 수 있다 [공식] | Starter $9/월(월 5,000통부터, Brevo 로고 제거) [공식] | `smtp-relay.brevo.com:587/465`, 사용자는 계정 로그인 이메일, 비밀번호는 **SMTP 키**(API 키 아님) [공식] | 인증된 발신자와 도메인(SPF, DKIM) 필요 [공식] | 발송 승인 필요 | 무료 플랜에는 "Sent with Brevo" 표시가 붙는다. 트랜잭션 메일에도 붙는지는 공식 페이지에서 명확하지 않다 [미확인]. 모든 플랜에서 트랜잭션 API와 SMTP를 쓸 수 있다 |
| **Amazon SES** | 고정 무료량은 없다. 신규 AWS 고객에게 최대 $200 크레딧을 주며, 가입 후 12개월 안에 써야 한다 [공식] | 아라카르트 $0.10/1,000통, 첨부 $0.12/GB. **2026-07-21부터 신규 계정은 Essentials 플랜($0.16/1,000통, 기본료 없음)으로 시작**하며 아라카르트로 바꿀 수 있다 [공식] | `email-smtp.ap-northeast-2.amazonaws.com`(**서울 리전**) [공식] | 발신 도메인 또는 주소 검증 필수 | **샌드박스로 시작한다.** 검증된 수신자에게만, 24시간 200통, 초당 1통까지 보낼 수 있다. 프로덕션 접근을 신청하면 96시간 안에 1차 응답이 온다 [공식] | 대량 발송 시 가장 싸다. 설정할 것이 많다(SPF 정렬을 위한 custom MAIL FROM, 반송·수신거부 처리 등) |
| **Postmark** | 월 100통, 초과 불가 [공식] | Basic $15/월(1만 통, 초과분 $1.80/1,000통), Pro $16.50, Platform $18 [공식] | SMTP 지원 | 필수. Gmail 같은 공용 도메인은 쓸 수 없다 | **계정 승인 전에는 인증한 자기 도메인 주소로만 발송할 수 있다.** 승인 심사는 평일 24시간 이내 [공식] | 트랜잭션 메일 전문. 무료 구간이 너무 작아 파일럿에도 부족하다 |
| **NHN Cloud Email** | 확인하지 못함 [미확인] | 일반(콘솔, API)과 SMTP 모두 **0.4~0.5원/통** [제3자: NHN 파트너 hostcenter 표기]. 공식 요금 페이지는 JS로 렌더링되어 수치를 확인하지 못했다 | `smtp-mail.nhncloudservice.com`, STARTTLS 25/587/2587, TLS 465/2465. 사용자는 **AppKey**(뒤에 `#auth`를 붙이면 인증 메일 유형), 비밀번호는 **SecretKey** [공식] | 도메인 인증(SPF, DKIM, DMARC) 필요. 인증하지 않으면 gmail.com과 yahoo.com으로의 발송이 제한된다 [공식] | 개인 회원으로 가입할 수 있다(이메일과 휴대폰 인증, 결제수단 등록) [공식] | 국내 사업자이고 원화로 결제한다. 알림톡과 SMS도 같은 콘솔에서 쓸 수 있다 |
| Mailgun | 일 100통 [공식] | Basic $15/월(1만 통, 초과분 $1.80/1,000통) | SMTP 지원 | 커스텀 도메인 1개 | | |
| Zoho ZeptoMail | 첫 크레딧(1만 통) 무료. 크레딧은 6개월간 유효 [공식] | 크레딧(1만 통)당 $2.50 [공식 Transmail 페이지와 제3자 표기. 메인 가격 페이지는 "영업 문의"] | SMTP 공식 문서를 확인하지 못함 [미확인] | | | 수신자 기준으로 과금된다(CC 포함) |
| Twilio SendGrid | **무료 플랜 폐지**(2025-05-27 changelog). 현재는 60일 체험만 있다 [공식] | Essentials $19.95/월부터 | | | | 신규 도입 시 장점이 적다 |
| 네이버 클라우드 Cloud Outbound Mailer | 무료 구간을 넘는 발송량에 과금 [제3자, 검색 요약] | 단가 미확인 | SMTP 릴레이 지원 여부 미확인 [미확인] | | | 이번 조사로는 비교할 근거가 부족하다 |

출처: [Resend 가격](https://resend.com/pricing), [Resend·Supabase](https://resend.com/docs/send-with-supabase-smtp), [Resend 도메인](https://resend.com/docs/dashboard/domains/introduction), [리전](https://resend.com/docs/dashboard/domains/regions), [Return-Path](https://resend.com/docs/dashboard/domains/custom-return-path), [쿼터](https://resend.com/docs/knowledge-base/account-quotas-and-limits), [Brevo 가격](https://www.brevo.com/pricing/), [Brevo 무료 SMTP](https://www.brevo.com/free-smtp-server/), [Brevo·Supabase](https://developers.brevo.com/docs/supabase-smtp-integration), [SES 가격](https://aws.amazon.com/ses/pricing/), [SES 샌드박스](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html), [SES 엔드포인트](https://docs.aws.amazon.com/general/latest/gr/ses.html), [Postmark 가격](https://postmarkapp.com/pricing), [Postmark 승인](https://postmarkapp.com/support/article/1084-how-does-the-account-approval-process-work), [NHN Email 개요](https://docs.nhncloud.com/ko/Notification/Email/ko/Overview/), [NHN SMTP 가이드](https://docs.nhncloud.com/ko/Notification/Email/ko/smtp-guide/), [NHN 파트너 단가](https://www.hostcenter.co.kr/Solution/Notification), [NHN 가입](https://docs.nhncloud.com/en/quickstarts/en/create-account/), [Mailgun](https://www.mailgun.com/pricing/), [ZeptoMail](https://www.zoho.com/zeptomail/pricing.html), [SendGrid 무료 종료](https://www.twilio.com/en-us/changelog/sendgrid-free-plan)

### 2.4 naver.com, daum.net, gmail.com 도달성

**공급자별 네이버나 다음 받은편지함 도달률은 공식 자료든 독립 측정이든 찾지 못했다** [미확인]. 아래는 수신 측이 공개한 공식 정책이다. 파일럿 전에 실제 주소로 시드 테스트를 해야 한다.

**네이버 메일** ([공지 15568](https://notice.naver.com/notices/mail/15568), 등록 2024-04-17, 수정 2025-11-06, 2024년 7월부터 단계적으로 적용) [공식]
- 네이버가 아닌 서버에서 보내면서 발신 주소(From)를 `@naver.com`으로 쓸 수 없다. naver.com의 DMARC 정책이 `p=none`에서 `p=quarantine`으로 바뀌었기 때문이다.
- 수신자 동의 없는 대량 메일은 스팸으로 판단하고, 스팸 신고가 일정 수를 넘으면 강하게 차단한다.
- 발송 도메인에 **SPF 레코드가 없거나 SPF를 통과하지 못하면 차단될 수 있다.**
- 대량 발송자에게는 PTR과 FCrDNS를 요구한다. 단기간에 스팸 신고가 많으면 도메인 신뢰도가 낮아진다.
- **SPF와 DKIM을 모두 설정하길 권장하고, 대량 발송이면 DMARC도 등록해야 한다.** 여러 발송자가 같은 서버를 공유하는 경우(ESP 사용 시가 여기에 해당) **헤더 도메인 기준으로 SPF나 DKIM 인증이 안 되면 차단될 수 있다.**
- 관련 도움말: [대량 메일 발송 조치](https://help.naver.com/service/30029/contents/21288), [발송 IP와 서버 관리](https://help.naver.com/service/30029/contents/21286). RBL 등록 금지, 동시 다중 연결 자제, SPF와 Reverse DNS 활용을 안내한다.

**다음(카카오) 메일** ([공지 746](https://hanmail-notice.daum.net/notice/746), 작성 2019-12-09) [공식]
- "SPF 레코드와 PTR 레코드 값이 일치하는 대량메일에 대해 수신을 허용"한다.
- 레코드가 정상이어도 스팸 정책에 위배되면 스팸으로 판정할 수 있다.
- 이보다 최근의 공식 정책 문서는 찾지 못했다 [미확인].

**Gmail** ([발신자 가이드라인](https://support.google.com/a/answer/81126), 2024-02-01 시행) [공식]
- 모든 발신자: SPF 또는 DKIM, 유효한 정방향·역방향 DNS(PTR), TLS, 스팸률 0.3% 미만
- 하루 5,000통 이상 대량 발신자: SPF와 DKIM 모두, DMARC(`p=none` 허용), From 도메인 정렬, 마케팅 메일의 원클릭 수신거부

**온결에 적용할 것:**
1. 자체 도메인의 서브도메인(예: `mail.<도메인>`)을 인증 메일 전용 발송 도메인으로 쓴다. From은 `no-reply@mail.<도메인>`으로 한다. `@naver.com`이나 `@gmail.com`은 From으로 절대 쓰지 않는다.
2. **DKIM**을 설정하고, **Return-Path(MAIL FROM)를 자체 도메인의 서브도메인으로** 지정해 SPF 정렬을 맞춘다. Resend는 기본으로 `send.` 서브도메인을 쓴다. SES는 custom MAIL FROM을 별도로 설정해야 한다.
3. `_dmarc`를 `p=none`으로 시작하고 보고서를 받아 본 뒤 단계적으로 강화한다.
4. 인증 메일만 보내고 마케팅 메일은 섞지 않는다.
5. naver.com, daum.net(hanmail.net), kakao.com, gmail.com 계정으로 가입 확인 메일과 재설정 메일을 받아 보고, 받은편지함에 들어오는지와 링크가 동작하는지 확인한다.

### 2.5 Supabase Send Email Hook [공식]

**동작:**
- Auth가 메일을 보내야 할 때 SMTP 대신 **HTTP 훅(Edge Function 등)이나 Postgres 함수**를 호출한다.
- 훅을 켜면 SMTP는 쓰이지 않는다.
- Free와 Pro 모두에서 쓸 수 있다 ([Send Email Hook](https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook), [Auth Hooks](https://supabase.com/docs/guides/auth/auth-hooks)).

**페이로드:**
- `user`
- `email_data`: `token`(6자리), `token_hash`, `redirect_to`, `email_action_type`(signup, recovery, email_change 등), `site_url`, `token_new`, `token_hash_new`

**보안:**
- Standard Webhooks 명세를 따른다. 헤더는 `webhook-id`, `webhook-timestamp`, `webhook-signature`이다.
- 비밀값 형식은 `v1,whsec_<base64>`이다. 반드시 서명을 검증해야 한다.

**제약:**
- **HTTP 훅은 5초 안에 끝나야 하고**, 재시도 시간까지 이 5초에 포함된다. 429나 503에 대해 최대 3회 재시도한다.
- 페이로드는 최대 20 KB다.
- 성공하면 빈 본문에 200을 반환한다.

**Edge Function에서 보낼 때:**
- 아웃바운드 **25번과 587번 포트가 막혀 있다** ([Edge Functions 한도](https://supabase.com/docs/guides/functions/limits)).
- 그래서 SMTP 대신 공급자의 HTTP API(Resend API 등)를 써야 한다.

**장점과 단점:**
- 장점: 메일 문구를 코드에서 관리할 수 있다(한국어, 브랜드). 공급자 장애 시 대체 공급자로 넘기는 로직을 넣을 수 있다. 같은 Edge Function 체계에서 알림톡 발송도 처리할 수 있다.
- 단점: 코드와 운영 부담이 늘어난다. 콜드스타트와 공급자 응답을 합쳐 5초를 넘기면 메일이 나가지 않는다.
- **파일럿 판단: Custom SMTP가 더 단순하다.** 훅은 다국어나 다중 공급자가 필요해질 때 검토한다.

### 2.6 권고

- 파일럿에는 **Resend 무료 플랜과 Custom SMTP**를 쓴다. Rate Limit 화면의 "emails per hour"는 30에서 시작한다. 일 100통 한도를 넘지 않게 조정한다.
- 예비 공급자로 NHN Cloud Email이나 Brevo 계정을 준비해 둔다. Supabase 문서도 예비 SMTP 확보를 권한다.
- 같은 도메인에서 미리 DKIM 인증까지 끝내 두면, 장애가 났을 때 Supabase SMTP 설정값만 바꿔 전환할 수 있다.
- 가입 확인 템플릿(`email-templates/confirm_signup_ongyeol.html`)은 지금처럼 `{{ .ConfirmationURL }}`을 써도 동작한다. 다만 링크 사전 열람(prefetch)에 대비하려면 비밀번호 재설정과 같은 `token_hash` 방식(4.3절)으로 바꾸는 것을 권장한다(가입 확인은 `type=email` 또는 `type=signup`).

---

## 3. 카카오 알림톡

### 3.1 전제 조건 [공식: 카카오비즈니스 가이드]

**누가, 어떻게 보낼 수 있나:**
- 알림톡은 "**카카오와 파트너 계약이 된 공식 딜러사를 통해**" 이용한다. 카카오 가이드는 딜러 15개사를 나열한다: 다우기술, 롯데이노베이트, 블룸에이아이, 비즈톡, 세종네트웍스, 슈어엠, 스윗트래커, CJ올리브네트웍스, **NHN Cloud**, LG CNS, 엠앤와이즈, 엠티에스컴퍼니, 인포뱅크, 디케이테크인, 휴머스온.
- 단가와 계약 조건은 딜러사마다 다르다 ([알림톡 가이드](https://kakaobusiness.gitbook.io/main/ad/bizmessage/notice-friend)).
- 솔라피와 알리고는 이 목록에 없다. 딜러사를 거치는 재판매 구조로 보인다 [추정].

**채널 조건:**
- 카카오톡 채널을 개설하고 **비즈니스 채널로 전환**해야 한다. 채널 홈은 공개 상태여야 하고, 고객센터 정보를 입력해야 한다.
- 비즈니스 정보 심사에 필요한 서류 ([채널 시작하기](https://kakaobusiness.gitbook.io/main/channel/start)):

| 신청자 | 필요 서류 |
|---|---|
| 개인사업자 대표 | 본인 명의 카카오톡 전자증명서 |
| 법인사업자 대표 | 사업자등록증과 대표자 휴대폰 본인인증 |
| 직원 | 사업자등록증과 본인 명의 카카오톡 전자증명서 |
| 대행사 | 광고주와 대행사의 사업자등록증, 업무 대행 계약서 또는 위임장 |

- 솔라피 가이드는 심사 서류를 "**사업자등록증 또는 고유번호증**과 대표자 신분증"(업종에 따라 인허가 서류 추가)으로 안내하고, 심사에 "며칠" 걸린다고 적는다 ([솔라피 가이드](https://solapi.com/guides/kakao-make-channel), 작성 2024-03-06, 수정 2026-05-14).

**수신 대상:** 채널을 추가하지 않은 사용자에게도 보낼 수 있다. 다만 적법한 목적과 절차로 수집한 전화번호만 써야 한다.

**템플릿 심사** ([심사 기준](https://kakaobusiness.gitbook.io/main/ad/bizmessage/notice-friend/audit)):
- 카카오가 내부 심사로 승인한 템플릿만 보낼 수 있다.
- 심사는 **영업일 기준 2일 이내에 순서대로 처리**된다고 카카오가 안내한다. 딜러사 안내는 솔라피 1~3영업일, 알리고 4~5일이다.
- **정보성 메시지만** 허용된다. 정보성에는 수신자가 명시적으로 요청하거나 신청한 정보(본문에 신청 사실을 적어야 함)와 계약 이행 정보가 포함된다. 형식이 정해진 반복 메시지여야 하고, 간헐적인 공지는 보낼 수 없다.
- 일부에라도 광고성 내용이 들어가면 보낼 수 없다. 금지 예: 앱 설치 유도, 쿠폰이나 포인트를 조건으로 한 행동 유도, 동의하지 않은 쿠폰 안내, 뉴스레터.
- 변수는 40개를 넘을 수 없고, 본문을 변수로만 구성할 수 없으며, 버튼명에 변수를 넣으면 반려된다.
- 예약 확인, 변경, 취소 안내와 방문 전 리마인드는 "계약 이행 또는 신청에 따른 정보"에 해당하는 전형적인 사례다. 다만 업종별 발송 가능 예시는 이번에 별도로 확인하지 못했다.

**친구톡:**
- 솔라피에서 친구톡은 2025-12-31에 종료되고 **브랜드 메시지**로 전환됐다 [공식: 솔라피 가격 페이지].
- 홍보성 메시지는 알림톡이 아닌 브랜드 메시지 같은 다른 상품으로 보내야 하며, 광고 동의와 표기 의무가 따른다(KISA 불법스팸 방지 안내서 참고, 네이버 공지에 링크됨).

### 3.2 공급자와 단가 (원/건, VAT 별도, 확인일 2026-12-02)

| 공급자 | 알림톡 | SMS (90바이트, 한글 약 45자) | LMS (2,000바이트) | MMS | 과금 방식 | 근거 |
|---|---|---|---|---|---|---|
| **솔라피** | **13** (유형과 무관) | 18 | 45 | 110 | 충전금에서 차감. 기본료와 API 이용료 무료. 월 발송량에 따라 최대 57.69% 할인 | [공식 가격](https://solapi.com/pricing) |
| **NHN Cloud** | 5~7.9 | 7.9~9.9 | 25~30 | 85~100 | 클라우드 사용량 과금 | [제3자: NHN 파트너](https://www.hostcenter.co.kr/Solution/Notification), [제3자: 비교표 2026-08-24](https://blog.notifly.tech/messaging-vendor-comparison/)는 7.9/9.9/30/100. [공식 요금 페이지](https://www.nhncloud.com/kr/pricing/by-service?c=Notification&s=Email)는 JS 렌더링이라 수치 미확인 |
| **알리고** | **6.5** | 8.4 | 25.9 (100만 원 충전 시 25) | 60 | 선충전. 포인트 5년 유효, 남은 금액 환불 가능. 실패 건은 자동 환불 | [공식 홈페이지](https://smartsms.aligo.in/), [알림톡 소개](https://smartsms.aligo.in/aligoxkakao.html). 문자 단가표에는 "부가세 별도"가 적혀 있고 알림톡 페이지에는 VAT 표기가 없다 |
| 기타 (비교표, 2026-08-24) | NCP 7.5, 비즈엠 8, 비즈고 7.12, 비즈뿌리오 8, 반값문자 6.4 | NCP 9, 비즈엠 12, 비즈고 8.33 | NCP 30, 비즈엠 30, 비즈고 29 | | | [제3자](https://blog.notifly.tech/messaging-vendor-comparison/). VAT 표기 없음 |

**대체발송 비용:**
- 알림톡이 실패하면 문자로 대체 발송하고, 문자 단가가 적용된다.
- 솔라피는 대체발송이 **기본으로 켜져 있다.** API에서는 `disableSms`로 끌 수 있다. 브랜드 메시지 이미지형이 실패하면 LMS 단가로 차감한다 ([솔라피 FAQ](https://solapi.com/guides/kakao-faq)).
- 한글 SMS는 약 45자까지만 들어간다. 그래서 **예약 안내 대체 문자는 대부분 LMS 단가**로 계산해야 한다.

**API 인증 방식:**

| 공급자 | 방식 |
|---|---|
| 솔라피 | `Authorization: HMAC-SHA256 apiKey=…, date=…, salt=…, signature=…`. 서명은 `date + salt`를 API Secret으로 HMAC한 값이다. 서버 시간 ±15분 이내여야 하고, salt는 12~64바이트로 요청마다 달라야 한다. 공식 문서는 "API Secret을 외부에 노출하지 말라"고 경고한다. 공개 문서에서 IP 허용목록 요구는 보이지 않았다 ([인증 문서](https://solapi.com/developers/api/authentication-api-key)). |
| NHN Cloud | `POST /alimtalk/v2.3/appkeys/{appkey}/messages`에 `X-Secret-Key` 헤더를 붙인다. `X-NC-API-IDEMPOTENCY-KEY`가 같은 요청은 10분 동안 중복 거부된다 ([API v2.3, 검색 요약 기반](https://docs.nhncloud.com/en/Notification/KakaoTalk%20Bizmessage/en/alimtalk-api-guide/)). |
| 알리고 | `https://kakaoapi.aligo.in/akv10/...`에 `apikey`와 `userid`를 폼 파라미터로 보낸다. 토큰 API, 채널 인증, 템플릿 등록과 검수 요청, `failover=Y`일 때 대체 문자 필드를 지원한다 ([API 문서](https://smartsms.aligo.in/alimapi.html)). 발송 서버 IP 등록 의무는 공개 문서에서 확인하지 못했다 [미확인]. |

### 3.3 사업자등록이 없는 개인도 쓸 수 있나

**공급사 계정:**
- 솔라피는 가입 시 개인과 사업자 계정 유형을 고를 수 있다.
- NHN Cloud는 한국 개인 회원으로 가입할 수 있다(이메일과 휴대폰 인증, 결제수단 등록) [공식].
- 알리고 계정 유형은 확인하지 못했다.

**알림톡 채널 (실제로 막히는 지점):**
- 카카오 공식 가이드: "사업자 번호가 없는 개인은 **개인 자격으로 비즈니스 심사를 신청할 수 있다**. 다만 업종별 요건과 자격 서류를 갖춰야 한다."
- 솔라피 가이드: 심사 서류로 **사업자등록증이나 고유번호증**을 요구한다.
- 개인 자격으로 심사를 통과한 채널이 딜러사를 통해 알림톡을 보낼 수 있는지는 **공식 근거로 확인하지 못했다** [미확인]. 카카오 데브톡의 비공식 답변들도 "비즈니스 채널은 사업자 정보가 필요하다"는 취지다.

**결론:**
- 운영자 개인 명의로 알림톡을 보내는 방식은 현실적이지 않다.
- 파일럿에서는 **매장(사업자) 명의의 카카오 채널을 발신 프로필로 연동하는 방식**을 권장한다. 수신 고객 입장에서도 매장 이름으로 메시지가 오는 것이 자연스럽다.
- 운영자 명의로 SaaS 공용 채널을 쓰려면 운영자가 사업자등록을 해야 한다.

**SMS 대체발송 조건** (발신번호 사전 등록, [솔라피 발신번호 FAQ](https://solapi.com/guides/senderid-faq)):
- 국내 번호만 등록할 수 있다.
- 개인 명의 번호는 문자 본인인증으로, 그 밖의 번호는 통신서비스 이용증명원으로 등록한다. 대표가 아닌 사람이 등록하면 재직증명이 필요하다.
- 2026-11-11부터 계정당 등록 한도: 개인과 개인사업자는 휴대폰 3개, 유선 5개다.
- 2026-11-12부터 **웹 콘솔**에서 문자를 보낼 때 발신번호 ARS 추가 인증이 도입됐다(근거: 전기통신사업법 제22조의11 전송자격인증). **API와 SDK 발송에는 적용되지 않는다** ([공지](https://solapi.com/notices/20261112-075724)).
- 개인 번호에 통신사 부가서비스 '번호도용문자 차단'이 가입되어 있으면 등록 후에도 발송이 실패할 수 있다(오류 3059) ([솔라피 블로그, 검색 요약 기반](https://solapi.com/blog/message_delivery_failed_3059)).

### 3.4 Supabase Edge Function으로 안전하게 호출하기

```
PWA(브라우저)
  POST https://<ref>.supabase.co/functions/v1/notify-reservation
  headers: apikey=<publishable>, Authorization: Bearer <사용자 access_token>
  body: { reservation_id, kind: "confirm" | "remind" }         ← 자유 문구는 받지 않음
        │
        ▼
Edge Function (verify_jwt = true, 기본값)
  1. 플랫폼이 JWT를 검증한다. 함수는 JWT 클레임에서 user id를 꺼낸다.
  2. 사용자 JWT로 PostgREST를 호출한다(RLS 적용).
     예약이 호출자의 매장 소속인지, 역할이 owner나 manager인지 확인한다.
  3. 수신번호와 템플릿 변수는 서버가 DB에서 만든다.
     클라이언트가 보낸 문자열을 그대로 보내지 않는다(스팸 릴레이 악용 방지).
  4. 멱등키(reservation_id + kind + 날짜)로 중복을 막고, 매장별 일일 발송 한도를 둔다.
  5. Deno.env.get('SOLAPI_API_KEY'), Deno.env.get('SOLAPI_API_SECRET')로
     HMAC 서명을 만든 뒤 솔라피 API를 호출한다.
  6. message_log에 결과를 기록한다(수신번호는 마스킹). 화면에는 결과 코드만 보낸다.

예약 리마인드: Supabase Cron(pg_cron) + pg_net → Edge Function을 주기적으로 호출
발송 결과 웹훅: 별도 함수(verify_jwt = false)를 두고 공유 비밀이나 서명을 검증
```

공식 근거와 주의:
- 비밀값은 `supabase secrets set NAME=…`이나 대시보드의 Edge Function Secrets에 넣고 `Deno.env.get()`으로 읽는다. `SUPABASE_` 접두사는 예약어다. Secret 키는 RLS를 우회하므로 브라우저에서 절대 쓰지 않는다 ([Secrets](https://supabase.com/docs/guides/functions/secrets)).
- `verify_jwt`는 기본값이 `true`다. 플랫폼이 핸들러보다 먼저 JWT를 검증한다 ([Functions Auth](https://supabase.com/docs/guides/functions/auth)).
- **Edge Functions에는 고정 아웃바운드 IP가 없다.** IP 허용목록을 요구하는 공급자라면 고정 IP 프록시를 따로 둬야 한다 ([KB](https://supabase.com/docs/guides/troubleshooting/why-supabase-edge-functions-cannot-provide-static-egress-ips-for-whitelisting-3d78b0)). 공급자를 고를 때 "IP 허용목록이 필수인지"를 확인한다.
- pg_cron과 pg_net으로 함수를 호출할 때, 요청이 대기열에 있는 동안 `net.http_request_queue`에 복호화된 키가 기록되어 DB 역할이 읽을 수 있다는 공식 경고가 있다 ([예약 실행](https://supabase.com/docs/guides/functions/schedule-functions)). 예약 호출에는 권한 범위가 좁은 전용 비밀값을 쓴다.
- 수신 고객 전화번호를 공급자에게 넘기는 것은 개인정보 처리위탁에 해당한다. 처리방침의 수탁자 목록(`web/legal/privacy.html`)에 공급사를 추가해야 한다.

### 3.5 파일럿 비용 예시

가정: 매장 1곳, 하루 예약 20건, 예약 확인과 전날 리마인드 2통, 30일 → **월 1,200통**

| 공급자 | 계산 | 금액 (VAT 별도) |
|---|---|---|
| 솔라피 | 1,200 × 13원 | 15,600원 |
| 알리고 | 1,200 × 6.5원 | 7,800원 |
| NHN Cloud | 1,200 × 약 7.9원 [제3자 단가] | 약 9,480원 |

대체발송이 5%(60통) 생겨 LMS로 나가면 솔라피 기준 2,700원이 더 든다. 파일럿 규모에서는 단가보다 **연동 난이도, 문서 품질, 심사와 운영 지원**이 더 중요하다.

---

## 4. supabase-js 없이 Supabase Auth 쓰기

### 4.1 사용할 엔드포인트 [공식: [Auth OpenAPI](https://github.com/supabase/auth/blob/master/openapi.yaml)] [코드]

모든 요청에 `apikey: <publishable key>`를 붙인다. 사용자 인증이 필요한 요청에는 `Authorization: Bearer <access_token>`을 추가한다.

| 요청 | 내용 |
|---|---|
| `POST /auth/v1/recover?redirect_to=<url>` | 본문은 `{ email, [code_challenge, code_challenge_method], [gotrue_meta_security] }`. 계정이 있든 없든 **항상 200 `{}`**를 반환한다(계정 존재 여부를 숨김). `redirect_to`는 쿼리로 보낸다(supabase-js도 같은 방식, [코드: fetch.ts]). |
| `GET /auth/v1/verify?token=…&type=recovery&redirect_to=…` | 메일 링크가 이 주소를 연다. 303으로 리다이렉트한다. Implicit 흐름이면 `redirect_to#access_token=…&refresh_token=…&expires_in=…&type=recovery`로 보낸다. 토큰이 `pkce_`로 시작하면(PKCE 흐름) `redirect_to?code=<auth_code>`로 보낸다 [코드: verify.go]. |
| `POST /auth/v1/verify` | 본문은 `{ type: "recovery", token_hash }`(이 두 필드만 허용) 또는 `{ type: "recovery", email, token: "6자리" }`. **바로 세션 JSON을 반환한다** [코드]. |
| `POST /auth/v1/token?grant_type=pkce` | 본문은 `{ auth_code, code_verifier }`. 코드는 **5분 동안 유효하고 한 번만 쓸 수 있으며, 흐름을 시작한 같은 브라우저와 기기에서만** 교환할 수 있다 ([PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow)). |
| `PUT /auth/v1/user` | 본문은 `{ password }`. 실패 시 `422 same_password`(이전과 같은 비밀번호), `422 weak_password`를 반환한다. "Secure password change"를 켰을 때는 세션 생성 후 24시간이 지나면 `reauthentication_needed`를 반환한다. **재설정으로 방금 만든 세션은 해당하지 않고**, "현재 비밀번호 요구" 설정에서도 recovery 세션은 예외다 [코드: user.go]. |
| `POST /auth/v1/logout?scope=global\|local\|others` | **scope를 생략하면 `global`이다** [코드: logout.go]. 즉 사용자의 모든 기기 세션이 폐기된다. 현재 `sync.js`의 `logout()`이 이렇게 호출하고 있다. |

**오류 코드** [코드]: `otp_expired`, `refresh_token_already_used`, `refresh_token_not_found`, `session_not_found`, `over_email_send_rate_limit`, `over_request_rate_limit`. 공식 OpenAPI는 `msg`나 HTTP 상태 코드로 오류를 구분하지 말라고 적고 있다(400과 422가 섞여 쓰임). 그래서 응답의 `error_code` 필드로 판별한다.

**유효시간:** OTP와 메일 링크의 기본 유효시간은 1시간이다(Email OTP expiration). 같은 사용자의 재요청은 60초 간격으로 제한된다 ([문서](https://supabase.com/docs/guides/auth/auth-email-passwordless)).

### 4.2 PWA에서 세 가지 흐름 비교

| 흐름 | 동작 | 온결 PWA에서의 문제 |
|---|---|---|
| Implicit (기본 `{{ .ConfirmationURL }}`) | 메일 링크가 Supabase `/verify`를 GET으로 열고, 토큰을 URL fragment에 담아 리다이렉트한다 | 메일 스캐너가 링크를 미리 열면 일회용 토큰이 소진된다(공식 문서 경고). 토큰이 URL과 히스토리에 남는다. 템플릿을 바꿀 필요가 없다는 장점은 있다. |
| PKCE | `/recover`에 code_challenge를 보내고, 링크가 `?code=`로 돌아오면 `/token?grant_type=pkce`로 교환한다 | **code_verifier가 흐름을 시작한 브라우저 저장소에만 있다.** iOS 홈 화면 PWA, Safari, 네이버 메일 앱의 인앱 브라우저는 저장소가 서로 분리되어 있어, 다른 곳에서 링크를 열면 교환에 실패한다. 코드 유효시간도 5분이다. |
| **token_hash 또는 OTP (권장)** | 메일 링크가 **우리 앱 페이지**로 오고, 사용자가 버튼을 누를 때 `POST /verify {type, token_hash}`를 호출한다. 또는 앱에서 6자리 코드를 입력받는다. | 스캐너가 정적 페이지를 GET으로 열어도 토큰이 소진되지 않는다. 어느 브라우저에서 열어도 동작한다. 링크가 Safari에서 열려도 사용자는 설치된 PWA로 돌아와 6자리 코드를 입력할 수 있다. **템플릿을 수정해야 하므로 Custom SMTP가 필요하다(B1, B2).** |

### 4.3 권장 비밀번호 재설정 흐름

**사전 설정 (대시보드):**
- Custom SMTP를 켠다.
- Authentication > URL Configuration을 4.4절대로 설정한다.
- Authentication > Email Templates > Reset Password:
  ```html
  <h2>[온결 매니저] 비밀번호 재설정</h2>
  <p><a href="{{ .RedirectTo }}#recovery_token_hash={{ .TokenHash }}">새 비밀번호 설정하기</a></p>
  <p>앱에서 코드로 입력하려면: <b>{{ .Token }}</b> (1시간 안에 사용)</p>
  <p>요청하지 않았다면 이 메일을 무시하세요.</p>
  ```
  `{{ .RedirectTo }}`에는 허용목록을 통과한 `redirect_to` 값이 들어간다. 허용목록에 없으면 Site URL이 들어가므로[코드: utilities/request.go] 항상 우리 도메인을 가리킨다. 토큰은 fragment(`#`)에 둔다. fragment는 서버(Cloudflare)로 전송되지 않는다.

**클라이언트 단계:**
```
① 요청
POST {SUPABASE_URL}/auth/v1/recover?redirect_to={encodeURIComponent(location.origin + '/')}
apikey: <publishable>        Content-Type: application/json
{"email":"user@naver.com"}                      (CAPTCHA를 쓰면 gotrue_meta_security.captcha_token 추가)
→ 200 {}  계정 유무와 관계없이 "가입된 주소라면 메일을 보냈어요"를 표시
→ 429     "잠시 후 다시 시도" (사용자당 60초, IP당 5분에 30회)

② 메일 링크로 진입 (https://<앱>/#recovery_token_hash=…)
앱 부팅 시 location.hash를 파싱해 token_hash를 메모리에 보관한다.
history.replaceState로 URL에서 fragment를 지운다.
"새 비밀번호" 폼을 띄운다. 이 시점에는 /verify를 호출하지 않는다(사전 열람 대비).
링크 대신 코드를 쓸 수 있게 "이메일과 6자리 코드 입력" 경로도 둔다.

③ 확인 (사용자가 저장 버튼을 누를 때)
POST /auth/v1/verify   apikey: <publishable>
{"type":"recovery","token_hash":"<hash>"}       또는  {"type":"recovery","email":"…","token":"123456"}
→ 200 { access_token, refresh_token, expires_in, expires_at, token_type, user }
→ otp_expired 또는 4xx  "링크가 만료됐어요. 다시 요청해 주세요."

④ 비밀번호 변경
PUT /auth/v1/user   apikey: <publishable>   Authorization: Bearer <③의 access_token>
{"password":"<새 비밀번호>"}
→ 200 user          → 422 same_password 또는 weak_password이면 안내

⑤ 마무리 (권장)
POST /auth/v1/logout?scope=others   Authorization: Bearer <access_token>
    다른 기기의 세션을 폐기한다. 계정이 탈취됐을 가능성에 대비한 조치다.
③의 세션을 저장하고(remote.accept) 다른 탭에 알린 뒤 앱으로 이동한다.
(또는 scope=local로 로그아웃하고 로그인 화면으로 보낸다)
```

현재 `app.js` 1092~1102행은 fragment에 `access_token`이 있을 때만 처리한다. 여기에 `recovery_token_hash` 분기를 추가하면 된다. 템플릿을 바꿀 수 없는 상황에서는(=Custom SMTP가 없어 어차피 메일이 오지 않는 상황) 대안으로 기존 fragment 처리에 `type=recovery` 분기를 넣는 implicit 방식을 쓸 수 있다.

### 4.4 Site URL과 Redirect URL 허용목록 [공식, 코드]

**Site URL:**
- `redirect_to`가 없거나 허용되지 않을 때 쓰는 기본 리다이렉트 주소다. 메일 템플릿의 `{{ .SiteURL }}`에도 들어간다.
- `https://aesthetic-manager.pages.dev`로 설정한다. 커스텀 도메인으로 바꾸면 그 주소로 변경한다.
- **Site URL과 scheme, host, port가 같은 URL은 자동으로 허용된다** [코드].

**Redirect URLs:**
- 프리뷰 배포용: `https://*.aesthetic-manager.pages.dev/**`. Pages 프리뷰 주소는 `<hash>.<project>.pages.dev`이고 브랜치 별칭은 `<branch>.<project>.pages.dev`다 ([Cloudflare](https://developers.cloudflare.com/pages/configuration/preview-deployments/)).
- 로컬 개발용: `http://localhost:*/**`

**와일드카드 문법:**
- `*`는 구분자(`.`, `/`)를 제외한 문자열과 일치한다.
- `**`는 모든 문자열과 일치한다.
- `?`는 구분자가 아닌 한 글자와 일치한다.
- fragment는 비교에서 제외된다.
- 공식 문서는 운영 환경에서는 정확한 경로를 권한다 ([Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)).

**허용목록에 없을 때:** `redirect_to`가 맞지 않으면 Referer 헤더를 검사하고, 그것도 맞지 않으면 Site URL로 보낸다 [공식 OpenAPI, 코드].

**템플릿 주의:** `redirectTo`를 쓴다면 템플릿에서 `{{ .SiteURL }}` 대신 `{{ .RedirectTo }}`를 써야 링크가 그 주소로 간다 [공식].

### 4.5 세션 갱신: 회전, 재사용 간격, 서버 판정 [공식, 코드]

**기본 동작** ([Sessions](https://supabase.com/docs/guides/auth/sessions)):
- access token의 기본 유효시간은 1시간이다. 5분 미만, 특히 2분 미만은 권장하지 않는다.
- refresh token은 만료되지 않지만 **한 번만 쓸 수 있다.** 쓸 때마다 새 access token과 refresh token 쌍을 받는다(회전).
- **재사용 간격(reuse interval)의 기본값은 10초**이고, 공식 문서는 바꾸지 말라고 권한다.
- 이 예외를 벗어난 재사용은 탈취로 간주한다. 이 경우 "세션 전체가 종료되고, 그 세션의 모든 refresh token이 폐기된다." Advanced Settings에서 끌 수 있지만 권장하지 않는다.

**서버의 판정 순서** [코드: [`internal/tokens/service.go`](https://github.com/supabase/auth/blob/master/internal/tokens/service.go)]:
1. 제출된 토큰이 **현재 활성 토큰의 부모**(한 세대 전)이면 허용한다. 새 토큰을 만들지 않고 **현재 활성 토큰을 돌려준다.** 클라이언트가 직전 응답을 저장하지 못한 경우를 위한 처리다.
2. 그 밖의 폐기된 토큰이 재사용 간격(10초) 안에 다시 쓰이면 허용한다.
3. 둘 다 아니면 refresh token 회전 감지가 켜져 있을 때 토큰 계열 전체 또는 세션을 폐기하고 `refresh_token_already_used`를 반환한다.
4. 새 형식(v2, 카운터 방식) 토큰도 같은 원칙을 따른다. 카운터 차이가 1이면 허용하고, 마지막 갱신 후 재사용 간격 안의 동시 갱신이면 허용한다. 그 밖에는 `LogoutSession`으로 세션을 종료한다.

**결론:**
- 두 탭이 **같은 토큰으로 거의 동시에 갱신하는 경우**는 서버가 흡수한다.
- 하지만 한 탭이 **두 세대 이상 뒤처진 토큰**을 쓰면 세션이 종료된다. 예를 들어 다른 탭이 두 번 회전시키는 동안 한 탭이 몇 시간 쉬었다가 갱신하는 경우다. 이때 **모든 탭과 그 기기의 로그인이 끊긴다.**

### 4.6 supabase-js는 갱신 경합을 어떻게 막나 [코드, 공식 changelog]

**v2.106까지:**
- 브라우저에서는 **Web Locks API(`navigator.locks`)** 를 썼다. `lock:<storageKey>`라는 이름의 배타적 잠금으로 인증 작업을 탭 사이에서 직렬화했다.
- 이 방식은 고아 잠금, 교착, iOS Safari에서 `getSession()`이 멈추는 문제 등을 일으켰다.

**v2.107.0 (2026-06-02)** — [PR #2392](https://github.com/supabase/supabase-js/pull/2392) "remove navigator.locks-based mutex; introduce commit guard":
1. **탭 안에서 single-flight:** `refreshingDeferred`로 동시에 들어온 갱신 요청이 하나의 진행 중 요청을 공유한다.
2. **commit guard:** 갱신 전에 저장소를 스냅샷하고 갱신 후에 다시 읽는다. 그 사이 다른 탭의 갱신이나 로그아웃으로 저장소가 바뀌었으면, 방금 받은 토큰을 버린다(`AuthRefreshDiscardedError`).
3. **탭 사이의 경합은 서버의 parent-of-active 처리(4.5절)에 맡긴다.**
4. **BroadcastChannel**(storageKey 이름)로 `TOKEN_REFRESHED`, `SIGNED_IN`, `SIGNED_OUT` 같은 상태 변화를 다른 탭에 전파한다.
5. 갱신이 실패하면 **같은 토큰으로는 60초 동안 재시도하지 않는다**(실패 캐시).
6. access token이 아직 유효한 상태에서 실패한 선제 갱신이면 세션을 지우지 않는다(v2.108.2).
7. 자동 갱신 주기는 30초이고, 만료 90초 전부터 갱신한다(`EXPIRY_MARGIN_MS = 3 × 30초`).

**v2.117.1 (2026-09-23)** — [PR #2698](https://github.com/supabase/supabase-js/pull/2698):
- 다른 탭과의 갱신에서 진 경우 **저장소를 기준으로 삼아**, 저장소에 유효한 세션이 있으면 그것을 반환한다.
- 이전에는 `null`을 반환해 anon 키로 요청이 나가고 RLS 때문에 빈 데이터가 오는 버그가 있었다.
- 현재 최신 버전은 2.120.0(2026-11-30)이다.

**참고:** `lib/locks.ts`의 주석에 따르면 Web Locks는 "2022-03-15 이후 출시된 모든 브라우저에서 사용 가능하며, Safari가 가장 늦게 지원했다."

출처: [`GoTrueClient.ts`](https://github.com/supabase/supabase-js/blob/master/packages/core/auth-js/src/GoTrueClient.ts), [`lib/constants.ts`](https://github.com/supabase/supabase-js/blob/master/packages/core/auth-js/src/lib/constants.ts), [`lib/locks.ts`](https://github.com/supabase/supabase-js/blob/master/packages/core/auth-js/src/lib/locks.ts), [auth-js CHANGELOG](https://github.com/supabase/supabase-js/blob/master/packages/core/auth-js/CHANGELOG.md)

### 4.7 현재 코드와 권장 구현

**현재 `web/sync.js`의 위험:**

| 위치 | 현재 동작 | 위험 |
|---|---|---|
| 생성자 (24행) | 시작할 때 한 번만 `localStorage`를 읽는다 | 다른 탭이 회전시킨 새 토큰을 모르고 옛 토큰으로 갱신한다. 4.5절의 세션 종료로 이어질 수 있다. |
| `refresh()` (48~51행) | 실패하면 **원인과 상관없이** `storeSession(null)`을 호출한다 | 매장 Wi-Fi가 잠깐 끊겨도 로그아웃된다. 공유 저장소를 지우므로 다른 탭이 가진 정상 세션까지 사라진다. |
| `restore()` (53행) | 어떤 오류든 세션을 삭제한다 | 오프라인 상태로 앱을 열면 로그아웃된다. |
| `logout()` (54행) | scope 없이 `/logout`을 호출한다(= global) | 한 기기에서 로그아웃하면 그 사용자의 모든 기기가 로그아웃된다. 의도한 동작인지 결정이 필요하다. 보통 `scope=local`이 맞다. |
| 탭 간 동기화 | 없다 | 다른 탭의 로그아웃이나 갱신을 반영하지 못한다. |

**권장 구현** (바닐라 JS 의사코드, 기존 `KEY = 'ongeol_supabase_session_v07'` 사용):

```js
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
const usable = s => s?.access_token && (s.expires_at || 0) * 1000 > Date.now() + 60_000;

async refresh() {
  if (this.refreshing) return this.refreshing;                       // ① 탭 안 single-flight
  const run = async () => {
    const stored = read();                                           // ② 잠금 안에서 저장소 재확인
    if (stored?.refresh_token && stored.refresh_token !== this.session?.refresh_token && usable(stored)) {
      this.session = stored; return stored;                          //    다른 탭이 이미 갱신함 → 그대로 채택
    }
    const rt = stored?.refresh_token || this.session?.refresh_token;
    const res = await fetch(this.base + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', headers: { apikey: this.apikey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: rt }) });                // 네트워크 예외는 그대로 throw → 세션 유지
    if (res.ok) { this.accept(await res.json()); return this.session; }
    if (res.status >= 500 || res.status === 429) throw new ApiFailure('일시 오류, 잠시 후 재시도', res.status);
    const again = read();                                            // ③ 실패해도 다른 탭의 새 세션이 있으면 채택
    if (again?.refresh_token && again.refresh_token !== rt && usable(again)) { this.session = again; return again; }
    this.storeSession(null);                                         // ④ 진짜 만료(refresh_token_already_used 등)일 때만 삭제
    throw new ApiFailure('로그인 세션이 만료되었습니다. 다시 로그인하세요.', 401);
  };
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 10_000);
  this.refreshing = (navigator.locks                                 // ⑤ 탭 사이 직렬화. 대기 10초가 넘으면 잠금 없이 진행
      ? navigator.locks.request('ongeol-auth-refresh', { signal: ac.signal }, run).catch(e => e?.name === 'AbortError' ? run() : Promise.reject(e))
      : run()).finally(() => { clearTimeout(t); this.refreshing = null; });
  return this.refreshing;
}
// ⑥ 다른 탭의 갱신과 로그아웃을 반영한다 (localStorage storage 이벤트는 다른 탭에서만 발생)
addEventListener('storage', e => { if (e.key === KEY) remote.session = e.newValue ? JSON.parse(e.newValue) : null; });
```

**원칙:**
- 저장소(`localStorage`)를 단일 기준으로 삼는다. 갱신 전과 실패 후에 반드시 다시 읽는다.
- 잠금은 갱신 요청 하나만 감싸고, 타임아웃을 둔다. supabase-js가 잠금을 없앤 이유는 잠금을 넓게 쓰다가 교착이 생겼기 때문이다. 좁은 범위의 잠금은 위험이 낮다.
- 남은 경합은 서버의 parent-of-active 처리가 흡수한다.
- 네트워크 오류, 5xx, 429에서는 세션을 지우지 않는다.
- JWT 만료 1시간, 회전 켜짐, 재사용 간격 10초 같은 서버 기본값은 그대로 둔다.
- 검증: 두 탭을 연 뒤 한 탭을 3시간 쉬게 하고, 다른 탭에서 갱신이 2회 이상 일어난 상황을 재현해 로그아웃되지 않는지 확인한다.

---

## 5. Cloudflare Pages (확인일 2026-12-02)

### 5.1 Free 플랜 한도 [공식]

| 항목 | Free |
|---|---|
| 빌드 | **월 500회**, 동시 1개, 빌드당 **20분** 타임아웃 |
| 파일 | 사이트당 **20,000개**, 파일 1개 **25 MiB** |
| 정적 자산 요청과 대역폭 | **무료, 무제한**(Functions를 호출하지 않는 요청). [Functions 가격](https://developers.cloudflare.com/pages/functions/pricing/), 수정 2026-09-08 |
| Pages Functions | Workers Free의 **하루 10만 요청** 한도에 합산된다(UTC 자정 초기화) |
| 커스텀 도메인 | 프로젝트당 100개 |
| `_headers` | 규칙 100개, 한 줄 2,000자 |
| `_redirects` | 정적 2,000개와 동적 100개 |
| 프로젝트 | 계정당 100개 |
| 프리뷰 배포 | 30일이 지나면 삭제된다. 최근 100개와 현재 운영 배포는 예외 |

출처: [Limits](https://developers.cloudflare.com/pages/platform/limits/) (페이지 수정 2026-11-28)

`web/` 폴더는 파일 십여 개라 어떤 한도에도 가깝지 않다.

### 5.2 루트에 `package.json`이 있으면 npm install이 자동으로 실행되나?

**공식으로 확인된 것:**
- Pages 빌드에는 **"자동 의존성 설치(automatic dependency installation)"** 단계가 있다. 환경변수 **`SKIP_DEPENDENCY_INSTALL=1`(또는 `true`)** 로 끌 수 있다 ([Build image](https://developers.cloudflare.com/pages/configuration/build-image/), 수정 2026-11-28).
- Cloudflare 블로그(2023-05-17): v2 빌드 시스템부터 "`npm ci`와 `yarn --pure-lockfile`을 **빌드 명령보다 먼저** 실행한다" ([블로그](https://blog.cloudflare.com/moderizing-cloudflare-pages-builds-toolbox/)).
- Git 연동 문서: 빌드 로그에 "Pages가 프로젝트 의존성을 설치하고, 빌드하고, 배포하는 과정"이 출력된다 ([Git integration](https://developers.cloudflare.com/pages/get-started/git-integration/)).
- Workers Builds 문서: 어떤 패키지 매니저로 설치할지는 **lockfile이 결정한다**. `npm ci`는 package.json과 lock 파일이 어긋나면 실패한다 ([Workers Builds build image](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/), [troubleshoot](https://developers.cloudflare.com/workers/ci-cd/builds/troubleshoot/)).
- 빌드 명령이 필요 없으면 비워 두거나 `exit 0`을 쓰라고 안내한다 ([Build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)).
- v3 빌드 이미지의 기본값은 Node 22.x와 npm 10.9.x다. v1 이미지 프로젝트는 2026-09-15에 v3로 자동 이전됐고, v2 이미지 프로젝트는 2027-02-23에 자동 이전된다. v3는 `package.json`의 `engines`를 보고 Node 버전을 고르지 않는다.

**공식으로 확인하지 못한 것** [미확인]:
- 빌드 명령이 비어 있을 때도 설치 단계가 실행되는지
- lockfile 없이 `package.json`만 있을 때 `npm install`을 실행하는지, 아니면 건너뛰는지
- 커뮤니티 빌드 로그에는 `Installing project dependencies: npm clean-install --progress=false`가 보인다 [제3자].

**현재 상태:**
- `main` 브랜치 루트에 의존성 없는 `package.json`이 있고 lockfile은 없다. 이 상태로 자동 배포가 정상 동작하고 있으므로, 지금 구성은 무해하다.
- Pages 프로젝트의 Root directory와 Build output 설정은 저장소에서 확인할 수 없다. 대시보드의 Settings > Build에서 확인해야 한다. Root가 `/`이면 루트 `package.json`이 설치 대상이 된다.

**devDependencies를 추가하면 생기는 영향:**
- `npm ci`는 기본으로 devDependencies까지 설치한다. 그래서 테스트 도구(브라우저 자동화 등)를 추가하면 **배포마다 설치 시간이 늘어난다.**
- 다음 경우에는 **배포가 실패할 수 있다:** lockfile이 어긋남, 설치 스크립트(postinstall)가 바이너리를 내려받다 실패함, Node 버전이 맞지 않음.
- 20분 타임아웃과 월 500회 빌드 한도에 걸릴 가능성은 낮다.

**권고 (결정론적으로 안전한 순서):**
1. 테스트 도구를 추가하기 **전에** Pages 프로젝트의 Settings > Variables에 `SKIP_DEPENDENCY_INSTALL=1`을 Production과 Preview 모두에 넣는다. 공식 지원 스위치이고, 이 앱은 빌드 단계가 필요 없다.
2. Settings > Build > **Build watch paths**에서 Include를 `web/*`로 설정한다. 그러면 `tests/`, `docs/`, `product/`만 바뀐 커밋은 빌드를 건너뛰어 빌드 횟수와 시간을 아낀다 ([Build watch paths](https://developers.cloudflare.com/pages/configuration/build-watch-paths/)). `*`는 `/`를 포함해 하위 폴더까지 일치한다. 커밋 20개 이상이나 파일 3,000개 이상인 push는 경로 검사 없이 항상 빌드한다.
3. lockfile을 커밋한다면 로컬 npm 버전과 일치시킨다.

---

## 6. 파일럿 전 실행 순서 (리드타임 기준)

| 시점 | 작업 | 담당 |
|---|---|---|
| D-14 | 도메인 구입과 DNS(Cloudflare) 준비. Resend 가입, 도메인 인증(도쿄 리전, DKIM, Return-Path, DMARC `p=none`) | 오너 |
| D-14 | 파일럿 매장의 카카오 채널 개설과 비즈니스 심사 신청(수일 소요). 솔라피 가입 | 매장 대표, 오너 |
| D-12 | Supabase Custom SMTP, 한국어 템플릿(가입 확인, 재설정), URL Configuration, Rate Limits 설정. naver, daum, kakao, gmail 주소로 시드 테스트 | 개발 |
| D-12 | 비밀번호 재설정(4.3)과 세션 갱신 보완(4.7) 구현. `logout` scope 결정 | 개발 |
| D-10 | 백업: Pro로 업그레이드하거나 GitHub Actions 일일 덤프를 암호화해 비공개 보관. Storage 백업. 임시 프로젝트에서 복원 리허설 | 개발, 오너 |
| D-10 | 채널 심사가 통과되면 솔라피 채널 연동, 템플릿(예약 확인, 리마인드) 심사 요청(카카오 기준 2영업일 이내). 발신번호 등록 | 오너, 매장 |
| D-7 | Edge Function `notify-reservation` 구현(3.4). Secrets 등록. 처리방침에 수탁자 추가 | 개발 |
| D-7 | (테스트 의존성을 추가한다면) Pages에 `SKIP_DEPENDENCY_INSTALL=1`과 Build watch paths 설정 | 개발 |
| D-3 | 끝까지 검증: naver.com 주소로 가입 확인, iOS 홈 화면 PWA에서 비밀번호 재설정(링크와 코드 두 경로), 두 탭을 3시간 방치하는 테스트, 알림톡 실발송과 대체발송 | 개발, 매장 |

---

## 7. 확인하지 못한 것과 한계

- **NHN Cloud 공식 단가:** 요금 페이지가 JS로 렌더링되어 수치를 읽지 못했다. 파트너사와 비교 글 수치만 있으므로 콘솔이나 요금 계산기에서 다시 확인해야 한다.
- **사업자 없는 개인의 알림톡:** 카카오의 "개인 자격 비즈니스 심사"로 통과한 채널을 딜러사가 받아 주는지는 공식 근거가 없다. 솔라피 고객센터에 문의해 확인해야 한다.
- **알리고 정보:** API 키에 IP 허용목록이 필수인지(필수라면 Edge Function에서 쓰기 어렵다), 알림톡 단가의 VAT 포함 여부, 개인 가입 가능 여부를 확인하지 못했다.
- **Brevo 무료 플랜:** 트랜잭션 메일에도 브랜딩 표시가 붙는지 공식 페이지에서 명확하지 않다.
- **공급자별 국내 메일 도달률:** 공급자별 네이버와 다음 받은편지함 도달률은 공개 데이터가 없다. 직접 시드 테스트를 해야 한다.
- **다음 메일 최신 정책:** 2019년 공지보다 새로운 공식 정책을 찾지 못했다.
- **Cloudflare Pages 설치 조건:** 빌드 명령이 비어 있거나 lockfile이 없을 때 설치 단계가 어떻게 동작하는지 공식 문서에 명시되어 있지 않다. 그래서 `SKIP_DEPENDENCY_INSTALL`을 권고했다.
- **Supabase 프로젝트 생성일:** 현재 서울 프로젝트가 2026-06-03 이후 생성되어 템플릿 제한 대상인지 직접 확인하지 않았다. 대시보드에서 확인한다. 다만 B1 때문에 Custom SMTP는 어차피 필요하다.
- **Supabase 일시정지 복구 기간:** 2024년 changelog는 90일, 현재 문서는 1년이다. 문서 기준으로 적었다.
- **가격 변동:** 가격은 모두 조사일 기준이며 바뀔 수 있다. 계약이나 가입 직전에 다시 확인한다.

---

## 8. 출처 목록 (모두 2026-12-02 확인. 문서에 표시된 날짜는 괄호 안에 적음)

**Supabase:**
- 플랜과 플랫폼: [Pricing](https://supabase.com/pricing), [Billing FAQ](https://supabase.com/docs/guides/platform/billing-faq), [Project Pausing](https://supabase.com/docs/guides/platform/free-project-pausing), [Paused 90일 changelog (2024-06)](https://supabase.com/changelog/27497-paused-free-plan-projects-are-restorable-for-90-days), [정지 후 복구](https://supabase.com/docs/guides/troubleshooting/restore-project-after-90-days-pause)
- 백업과 연결: [Backups](https://supabase.com/docs/guides/platform/backups), [CLI 백업과 복원](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore), [GitHub Actions 백업](https://supabase.com/docs/guides/deployment/ci/backups), [DB 연결](https://supabase.com/docs/guides/database/connecting-to-postgres), [Management API OpenAPI](https://api.supabase.com/api/v1-json)
- Storage: [Storage 파일 한도](https://supabase.com/docs/guides/storage/uploads/file-limits), [S3 호환](https://supabase.com/docs/guides/storage/s3/compatibility)
- Edge Functions: [Limits](https://supabase.com/docs/guides/functions/limits), [Secrets](https://supabase.com/docs/guides/functions/secrets), [Auth](https://supabase.com/docs/guides/functions/auth), [Schedule](https://supabase.com/docs/guides/functions/schedule-functions), [고정 IP 불가 KB](https://supabase.com/docs/guides/troubleshooting/why-supabase-edge-functions-cannot-provide-static-egress-ips-for-whitelisting-3d78b0)
- Auth 메일: [Auth SMTP](https://supabase.com/docs/guides/auth/auth-smtp), [Rate limits](https://supabase.com/docs/guides/auth/rate-limits), [템플릿 제한 changelog (2026-06-03)](https://supabase.com/changelog/46599-changes-to-email-template-customisation-on-free-tier), [기본 발송기 변경 changelog (2024-09-18 게시, 2024-09-26 시행)](https://supabase.com/changelog/29370-supabase-auth-changes-to-default-email-provider), [Email Templates](https://supabase.com/docs/guides/auth/auth-email-templates), [Send Email Hook](https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook), [Auth Hooks](https://supabase.com/docs/guides/auth/auth-hooks), [CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha)
- Auth 흐름과 세션: [Passwords](https://supabase.com/docs/guides/auth/passwords), [Password security](https://supabase.com/docs/guides/auth/password-security), [Passwordless email](https://supabase.com/docs/guides/auth/auth-email-passwordless), [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls), [Sessions](https://supabase.com/docs/guides/auth/sessions), [PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow), [Implicit](https://supabase.com/docs/guides/auth/sessions/implicit-flow)
- 코드 (master): [Auth OpenAPI](https://github.com/supabase/auth/blob/master/openapi.yaml), [`signup.go`](https://github.com/supabase/auth/blob/master/internal/api/signup.go), [`mail.go`](https://github.com/supabase/auth/blob/master/internal/api/mail.go), [`verify.go`](https://github.com/supabase/auth/blob/master/internal/api/verify.go), [`user.go`](https://github.com/supabase/auth/blob/master/internal/api/user.go), [`logout.go`](https://github.com/supabase/auth/blob/master/internal/api/logout.go), [`api.go`](https://github.com/supabase/auth/blob/master/internal/api/api.go), [`tokens/service.go`](https://github.com/supabase/auth/blob/master/internal/tokens/service.go), [`utilities/request.go`](https://github.com/supabase/auth/blob/master/internal/utilities/request.go)
- supabase-js: [`GoTrueClient.ts`](https://github.com/supabase/supabase-js/blob/master/packages/core/auth-js/src/GoTrueClient.ts), [auth-js CHANGELOG](https://github.com/supabase/supabase-js/blob/master/packages/core/auth-js/CHANGELOG.md) (v2.107.0 2026-06-02, v2.117.1 2026-09-23, v2.120.0 2026-11-30), [PR #2392](https://github.com/supabase/supabase-js/pull/2392), [PR #2698](https://github.com/supabase/supabase-js/pull/2698)

**메일:**
- 공급자: 2.3절 표 아래 출처 목록 참고
- 수신 측 정책: [네이버 공지 15568 (2024-04-17, 수정 2025-11-06)](https://notice.naver.com/notices/mail/15568), [네이버 도움말 21288](https://help.naver.com/service/30029/contents/21288), [네이버 도움말 21286](https://help.naver.com/service/30029/contents/21286), [다음 공지 746 (2019-12-09)](https://hanmail-notice.daum.net/notice/746), [Gmail 발신자 가이드라인 (2024-02-01 시행)](https://support.google.com/a/answer/81126)

**카카오 알림톡:**
- 카카오: [알림톡 가이드](https://kakaobusiness.gitbook.io/main/ad/bizmessage/notice-friend), [템플릿 심사 기준](https://kakaobusiness.gitbook.io/main/ad/bizmessage/notice-friend/audit), [채널 시작하기](https://kakaobusiness.gitbook.io/main/channel/start)
- 솔라피: [가격](https://solapi.com/pricing), [채널 가이드 (2024-03-06 작성, 2026-05-14 수정)](https://solapi.com/guides/kakao-make-channel), [카카오 FAQ](https://solapi.com/guides/kakao-faq), [API 인증](https://solapi.com/developers/api/authentication-api-key), [발신번호 FAQ](https://solapi.com/guides/senderid-faq), [웹 콘솔 ARS 인증 공지 (2026-11-12)](https://solapi.com/notices/20261112-075724)
- 알리고: [홈](https://smartsms.aligo.in/), [알림톡 소개](https://smartsms.aligo.in/aligoxkakao.html), [알림톡 API](https://smartsms.aligo.in/alimapi.html)
- NHN Cloud: [알림톡 API v2.3](https://docs.nhncloud.com/en/Notification/KakaoTalk%20Bizmessage/en/alimtalk-api-guide/), [파트너 단가 (hostcenter)](https://www.hostcenter.co.kr/Solution/Notification)
- 비교: [노티플라이 비교 (2026-08-24)](https://blog.notifly.tech/messaging-vendor-comparison/)

**Cloudflare:**
- [Pages Limits (2026-11-28)](https://developers.cloudflare.com/pages/platform/limits/), [Build image (2026-11-28)](https://developers.cloudflare.com/pages/configuration/build-image/), [Build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/), [Build watch paths (2026-11-28)](https://developers.cloudflare.com/pages/configuration/build-watch-paths/), [Functions pricing (2026-09-08)](https://developers.cloudflare.com/pages/functions/pricing/), [Preview deployments (2026-11-30)](https://developers.cloudflare.com/pages/configuration/preview-deployments/), [Git integration](https://developers.cloudflare.com/pages/get-started/git-integration/), [Workers Builds build image](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/), [블로그 (2023-05-17)](https://blog.cloudflare.com/moderizing-cloudflare-pages-builds-toolbox/)
