# Teameet v1 코딩 패턴 · 가이드라인 (배포 표준)

> v1 스택(`apps/v1_web` + `apps/v1_api`)의 **기본 개발 방식**. 신규 코드·리뷰·서브에이전트 작업은
> 이 패턴을 따른다. CLAUDE.md(전역 규칙)·DESIGN.md(디자인 시스템)을 v1 관점에서 구체화·강제한다.
> 위반은 리뷰에서 **Critical**(범위 내 기술부채는 즉시 해결, 이연 금지).

## 1. 상태(enum) 라벨 — 단일 소스
- 백엔드 status는 영문 코드(`requested`, `active`, `left`…). UI에서 `status === 'x' ? '한글' : status`
  삼항으로 직접 렌더 **금지** — 매핑 안 된 값이 영문 그대로 노출된다(WS11 Rank6 사고).
- 모든 상태 표시는 라벨 모듈 경유: `lib/v1-status-labels.ts`(consumer), `lib/admin-labels.ts`(admin).
  미매핑 값도 안전한 한글 fallback(`'처리됨'`/`'—'`)으로 떨어지게 한다. 새 status는 모듈에만 추가.

## 2. 디자인 토큰 — 하드코딩 색/사이즈 금지
- 색: `var(--blue500)` 등 토큰. 하드코딩 hex/rgba 금지(정당한 OAuth 브랜드색은 명명 토큰화).
  알파 오버레이/스크림도 `--scrim`·`--overlay-text` 류 토큰으로(값 동일하게 정의 후 var() 참조).
  모달 배경 요소의 `tm-modal-scrim`은 페이드만 정의한다. 새 창에는 `bg-[var(--scrim-dark-32)]`를 함께 넣는다. `--scrim-*` 토큰이나 기존 `bg-gray-900/숫자`가 없으면 `v1-pattern-check.mjs`가 막는다.
- 폰트: `globals.css` `:root`의 `--font-size-*` 토큰(치수 토큰은 `tokens.css` `@theme` — `DESIGN.md` §1). `text-[Npx]`/`font-size:Npx` 임의값 금지.
- 텍스트 입력·textarea 의 폰 폭 글자 크기는 16px 이상이다(iOS 는 16px 미만 입력에 포커스하면 화면을 확대한다). Tailwind 는 데스크톱 크기를 `md:` 로 되돌려 폰 폭만 올리고(`text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)]`), `tm-*` 클래스는 `globals.css` 폰 폭 블록(`@media (max-width: 767px)`)에 올리고, `.tm-text-*` 같은 글자 클래스와 같이 쓰는 입력에는 `tm-field-text` 를 함께 붙인다. 놓치면 `v1-pattern-check.mjs`가 막는다(부모에서 상속받거나 다른 파일에서 오는 클래스는 판단하지 않는다).
- 컴포넌트 CSS가 참조하는 토큰은 반드시 `:root`에 정의(미정의 var는 런타임 silent fail — WS1 사고).
- 다크모드(2026-08-10 도입, `bb9600797`): 사용자가 라이트/다크/시스템을 고른다. 기본값은 light이고 OS 설정을 자동으로
  따르지 않는다(`lib/theme.ts`, 서버 enum `V1ThemePreference`). `components/providers/theme-provider.tsx`가
  `<html>`에 `.dark` 클래스를 토글한다.
  - 컴포넌트 CSS(`tm-*` 등)는 색 토큰을 쓰면 `globals.css`의 `:root.dark` 재정의로 따라온다. 필요한 보정만
    `:root.dark .tm-…` 셀렉터로 추가한다.
  - Tailwind 유틸리티는 `dark:` variant를 쓴다 — `@custom-variant dark`가 같은 `.dark` 클래스를 기준으로 한다.
  - `@media (prefers-color-scheme: dark)`를 직접 쓰지 않는다 — 수동 토글과 상태가 어긋난다.
  - 하드코딩 색·Tailwind `gray-*` 원시값은 다크에서 대비가 깨진다. 다크를 지원하는 화면은 양쪽 모두 4.5:1.

## 3. 접근성(a11y) — WCAG 2.1 AA + 프로젝트 44px
- 인터랙티브 요소 **min 44×44px**(`.tm-chip`/버튼 등). 키보드 `focus-visible` ring(blue500 2px).
- 아이콘/무텍스트 버튼 `aria-label`, 토글 `role="switch" aria-checked`, 칩 `aria-pressed`,
  전송중 `aria-busy`. 장식 `aria-hidden`.
- **정적 하드코딩 id 금지** — 같은 컴포넌트가 다중 렌더되면 `aria-labelledby`/`htmlFor`가 깨진다.
  `useId()` 사용(WS11 Rank5).
- 모달: `role="dialog"` + `aria-modal` + ESC + focus-trap(공유 Modal 컴포넌트 사용).
- 탭·라디오 묶음(`role="tablist"`·`role="radiogroup"`): 탭 정지는 묶음당 하나(선택된 항목), 방향키·Home·End 로 이동한다.
  `SegmentedTabs` 를 쓰고, 손으로 만든 묶음은 `components/v1-ui/roving-focus.ts`(`rovingTabIndexes` + `onRadioGroupKeyDown`/`onTabListKeyDown`)를 붙인다.
- 필수·선택 표시: 생성 폼은 필수에 `RequiredMark`(별표, `aria-required`), 선택에 `OptionalMark`("(선택)")를 둔다 — `components/v1-ui/required-mark.tsx`, `CreateField`의 `requirement`.
- 컬러만으로 정보 전달 금지(아이콘/텍스트 병행).

## 4. 카피 — 해요체 단일 어조
- 모든 UI/에러 문구 **해요체**(`~해요`·`~돼요`·`~예요`). 합니다체(`~입니다`·`~습니다`·`~됩니다`) 금지.
- 파괴적 작업의 정확 입력 계약처럼 문구 자체가 검증값인 `확인했습니다`는 예외로 허용한다.
- 영문 enum/raw 코드 사용자 노출 금지(§1). placeholder 영문 예시 금지. 용어 일관(대회/매치/팀…).
- 에러 메시지는 `extractErrorMessage(err, '…해요')` 사용, 직접 타입단언 금지. 서버의 영어 문장은 이 함수가 가려 코드별 공통 문구(`lib/error-code-messages.ts`)나 화면 fallback 으로 바꾼다.
- **운영자 화면**(어드민·대회 운영 콘솔·경기 기록 콘솔·결과 검토)은 거절 사유를 읽어야 하므로 `extractOperatorErrorMessage`(`UnlessGated` 판 포함)를 쓴다 — 서버의 4xx 문장을 언어와 상관없이 그대로 보이고, 5xx·`INTERNAL_ERROR` 의 영어 기본 문구만 fallback 으로 바꾼다. 일반 사용자가 닿는 화면에는 쓰지 않는다(영어가 그대로 보인다). 두 종류 사용자가 함께 쓰는 공용 모듈은 호스트가 정책을 넘긴다(예: 경기 콘솔의 `OperateConsoleRuntime.errorMessage`).

## 5. 컴포넌트 패턴
- 인라인 마크업 전 공유 컴포넌트 확인·재사용: `EmptyState`/`Card`/`ListItem`/`Modal`/`StateCard`.
- 중복 컴포넌트(예: 필터시트 3중 복제)는 공유 추출. view-model ↔ view 분리 유지.
- React 19.2: `forwardRef` 금지, `ref`를 Props에 직접 포함.

## 6. 데이터 상태 — loading/error/ready
- API 의존 화면은 loading(skeleton)/error(재시도 카드)/ready 3상태 모두 처리.
- **실패 시 mock/fallback을 실데이터처럼 노출 금지**(WS11 Rank4) — ready일 때만 fallback.
- 비가역 액션은 `window.confirm` 대신 모달 ConfirmDialog.
- 검색에 싣는 공개 화면을 `loading.tsx` 아래에 새로 두면 `src/app/crawler-html/` 같은 경로에서 page 를 다시 내보내고 `src/proxy.ts` matcher 에 주소를 더한다. 빠지면 로봇이 받는 본문이 숨은 조각으로 밀리고 `src/app/crawler-html.test.tsx` 가 실패한다.

## 7. 주석(가이드라인) — "왜"를 남긴다
- 비자명한 분기·가드·계약·회피책에는 **이유 주석**(무엇이 아니라 왜). 예시는 이 세션 커밋 참조:
  토큰 정의 의도, a11y 터치타깃 사유, status fallback 이유, urgent 라벨 정정 배경.
- WIP/미완 주석은 배포 전 제거 또는 영문 `TODO:`로 정리(합니다체 WIP 주석 금지).
- dead code·임시 우회는 같은 변경에서 완전 제거(이연 금지).

## 8. 테스트 — 진짜 테스트만
- "이 테스트가 깨지면 실제 버그를 잡는가"를 만족. mock-verifying-mock·정적 문자열 통과용 금지.
- v1_web=Vitest+TL+MSW, v1_api=Jest(PrismaService mock). 서비스 계약·상태전이·가드·멱등·계산 검증.
- e2e: `e2e/v1-tests/` + `e2e/v1.config.ts` (`pnpm test:e2e:v1`, Playwright, :3013, 헤더 dev-auth fixture) — 실제 사용자 플로우. (구앱 `:3003` 스위트와 별도)

## 9. 관측성 — 에러 로깅 / GA 이벤트 유틸 (2026-07-18 관측성 스켈레톤 추가)
- 사용자에게 노출되는 에러는 `lib/client-error-reporter.ts`의 `reportClientError({ message, stack?, level?, context? })`가 BE `POST /logs/client-error`(pino 구조화 로그)에 적재한다. `v1Api()` 실패·`window.onerror`/`unhandledrejection`·`global-error.tsx` 3곳에 이미 연결돼 있으니 신규 진입점을 또 만들 필요는 거의 없다 — 필요하면 이 3곳과 동일하게 fire-and-forget으로 호출.
- 의미 있는 사용자 행동(가입/로그인/매치·팀·대회 신청 등)에는 `lib/analytics.ts`의 `trackEvent(name, params?)`를 mutation 성공 콜백/클릭 핸들러에 부수효과로 추가한다. `NEXT_PUBLIC_GA_MEASUREMENT_ID` 미설정 시 완전 no-op이라 항상 안전하게 호출 가능. 이벤트 카탈로그·네이밍 컨벤션(snake_case, `_click`/`_complete` 구분)은 `docs/superpowers/specs/2026-07-18-logging-ga-analytics-design.md` 참조.
- `context`/이벤트 파라미터에 PII(이메일·실명·전화번호·메시지 본문) 절대 포함 금지 — id/sportType/method/step 같은 식별자만.

---
> 이 문서는 이번 배포 준비(2026-06-23) 세션에서 확립·적용한 패턴을 codify한 것이다.
> 진행·결정 ledger: `docs/ops/deploy-2026-06-23-readiness.md`. 화면 감사 backlog: `docs/ops/ws11-audit-findings.md`.
