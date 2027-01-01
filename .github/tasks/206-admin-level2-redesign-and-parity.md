# Task 206: 어드민 전면 Level 2 개편(KRDS·2025 신형 홈택스) 및 105개 운영 라우트 정합성 통일

Status: In Progress
**Owner**: Planning team → Admin Modernization Wave (PR 1–6)
**Created**: 2026-12-31

## Context
최신 `origin/dev`(`15682445a`~`dd6907b29`) 기준 실시간 `alpha` 어드민 전수조사 결과, 플랫폼 내 4중 테마 분열(신형 사용자 순백 / 신규 구장주 `--erp-navy` / 현행 어드민 순백+16px+대관 pill 혼재 / 현장 라이브 `AdminScopeWrapper` 누락)과 12건의 잔존 P0·P1 결함, 16항목 평면 사이드바 잘림, 목록↔상세 왕복 핑퐁, 통합 신청·입금 심사함 부재, 대회↔정규 리그 상세 Parity 불일치가 확인됐다.
2026-12-31 대화형 비교·승인 보드(A·B·C / Level 1·2·3 + 42장 Retina 실화면 비교)에서 사용자가 **Level 2 (~40% · KRDS·2025 신형 홈택스)** 와 **PR 1–6 전 항목(19/19)** 을 일괄 승인했다.

## Goal
6개 순차 PR(PR 1–6)로 최신 `origin/dev` 어드민의 P0·P1 결함 12건을 선제 봉합하고, Level 2 디자인 토큰·5대분류 셸·공용 프리미티브·통합 신청·입금 심사함·대회↔리그 Parity·엔티티 핑퐁 해소·구장 코트 통합까지 105개 운영 라우트 전체의 UX/기능/권한 정합성을 완성한다.

## Original Conditions (must all be satisfied)
- [x] **M-THEME**: Level 2 (~40% · KRDS·2025 신형 홈택스) 적용 (`globals.css` 시맨틱 토큰·다크모드 100% 계승 + `#f4f6f8` 캔버스 + 12px Quiet Grid + Top 5대분류 GNB + 224px LNB + 핵심 우측 드로어)
- [x] **M-IA**: 105개 운영 라우트 5대분류 IA 재편 + 통합 신청·입금 심사함(`/admin/registrations`) 신설 + ⌘K 확장
- [x] **M-PARITY**: 대회 ↔ 정규 리그(+신규 축구 규칙) ↔ 구장·예약 ↔ 현장 라이브 완전 통일
- [x] **S1–S8**: 핵심 8개 화면(운영 홈 · 대회 목록 · 대회·리그 상세 · 대관 예약·구장 · 회원·팀·신고팀 · 문의 인박스 · 모니터링·감사 · 현장 라이브) Level 2 적용
- [x] **P1 (PR 1)**: 최신 `origin/dev` 잔존 P0 5건 + P1 7건(총 12건) 버그 및 RBAC 가드 선제 봉합 (`#3064` 머지 및 `alpha` 검증 완료)
- [x] **P2–P3 (PR 2)**: 확정된 Level 2 토큰·5대분류 셸·실명 표기·확장 ⌘K·공용 어드민 프리미티브 통일(대관·축구규칙 36px 밀도 포함) (`#3066` 머지 및 `alpha` 검증 완료)
- [x] **P4 (PR 3)**: 신규 통합 신청·입금·명단 심사함(`/admin/registrations`) 백엔드 집계 API + 프론트 화면 + `docs/api/` 동기화 (`#3067` 머지 및 `alpha` 검증 완료)
- [x] **P5 (PR 4)**: 대회 ↔ 정규 리그(`LeagueLineupSettings` 포함) 상세 Parity 완성 (`#3068` 머지 및 `alpha` 검증 완료)
- [x] **P6–P7 (PR 5)**: 회원·팀·신고팀·매치·팀매치·문의 핑퐁 해소, `/admin/reports/teams` 승격, `/admin/live` 컨텍스트 브리지, 모니터링 100건 일괄 확인, 감사 검색/기간/CSV, 콘텐츠 공지 삭제·미저장 가드 (`#3069` 머지 완료)
- [ ] **P8 (PR 6)**: 구장 상세 코트·영업시간 통합(`/rentals/owner` 유틸 공유) + 19개 리다이렉트 쿼리 보존·정비 + `alpha` 전수 `ego-browser` QA (PR `#3070` 구현·리뷰 완료, `dev` 머지 및 `alpha` QA 대기)

## User Scenarios
### Scenario 1: 운영자가 오류·권한 경계에서 막힘 없이 업무를 수행한다 (PR 1)
As a 플랫폼 운영자(`owner`/`ops`/`support`), I want to 조회 오류 시 무한 스켈레톤에 갇히지 않고, 읽기 전용(`support`) 역할에서는 실행 불가능한 버튼·메뉴가 숨겨지며, 데스크탑·모바일 모두에서 필터 초기화·실패 로그 확인·후기 공개 필터가 정확히 동작하길 원한다.

Steps:
1. `/admin/league-series/[seriesId]/edit` 조회 실패 시 오류 안내와 재시도 버튼이 표시된다.
2. `/admin/league-matches/[leagueId]/schedule?view=list`에서 `support` 또는 종료된 리그의 쓰기 액션이 차단된다.
3. `/admin/tournaments/[id]/reviews`에서 `숨김` 필터를 선택하면 서버 쿼리(`visibility=hidden`)로 전체 페이지 기준 정확한 목록과 페이지네이션이 표시된다.
4. `/admin/users` 1440px 뷰포트에서 우측 `상태 변경` 버튼이 잘리지 않고 고정 표시된다.
5. `/admin/live/[id]/operations`가 `AdminScopeWrapper` 밀도로 렌더되고 외부 스태프 접속 시 불필요한 `/admin/me` 403 요청을 보내지 않는다.

Expected result: 12건의 P0·P1 결함이 해소되고, 기존 화면 계약과 테스트가 모두 통과한다.

## Test Scenarios
### Happy path
- [ ] PR 1: `GET /admin/tournaments/:id/reviews?visibility=visible|hidden|all` 서버 필터링 단위 테스트
- [ ] PR 1: `LeagueSeriesEditClient` 오류 시 `AdminEmpty` + 재시도 렌더 및 저장 후 상세 화면 flash 토스트 표시
- [ ] PR 1: `LeagueMatchFixturesClient` 목록 뷰 `!canWrite` / `leagueEnded` 가드
- [ ] PR 1: `LeagueRegistrationsClient`의 `tournamentTeamCount`/`minPlayers` 전달
- [ ] PR 1: `AwardsTab` 팀 분할 시상과 개인 어워드 dirty 상태 분리
- [ ] PR 1: `SeasonSeedPanel` `+09:00` KST ISO 직렬화
- [ ] PR 1: `FailureLogTable` 모바일 ack 버튼·`canWrite` 가드·오류 토스트
- [ ] PR 1: `AdminListFilterBar` 데스크탑 `필터 초기화` 버튼 동작
### Edge cases
- [ ] 공개 `GET /tournaments/:id/reviews`는 `visibility` 쿼리를 허용하지 않고 항상 공개 리뷰만 반환(`forbidNonWhitelisted` 유지)
- [ ] `/admin/rental-test`는 프로덕션(`NODE_ENV === 'production'`)에서 `notFound()` 반환
- [ ] `AdminShell`에서 `support` 역할은 `경기 운영 플래그` 메뉴가 숨겨지되 직접 URL 접속 시 앱바 라벨은 유지
### Error paths
- [ ] `PushFailureTable` / `SmsFailureTable` 확인 처리 403·네트워크 실패 시 에러 토스트 노출
- [ ] `GrantModal` 추가 성공/실패 시 모달 닫힘 후에도 부모 토스트가 증발하지 않음
### Mock data updates needed
- [ ] `apps/v1_web/src/app/admin/tournaments/[id]/reviews-tab.test.tsx`의 `useV1AdminTournamentReviews` mock이 `visibility` 파라미터를 반영하도록 업데이트
- [ ] `apps/v1_web/src/components/admin/push-failure-table.test.tsx`, `sms-failure-table.test.tsx`, `admin-shell.test.tsx`, `admin-list-filter-bar.test.tsx` 계약 업데이트

## Parallel Work Breakdown
### Backend
- [x] PR 1: `GET /admin/tournaments/:id/reviews` 서버 `visibility` 필터(`ListAdminTournamentReviewsQueryDto`) + 단위 테스트 + `docs/api/domains/tournaments.md` 동기화 (`#3064`)
- [x] PR 2: `GET /admin/me` 실명(`displayName`·`email`) 반환 + `GET /admin/search` 팀매치·구장·대관 예약·문의 4개 도메인 확장 + `docs/api/domains/admin-and-ops.md` 동기화 (`#3066`)
- [x] PR 3: 통합 신청·입금·명단 심사함 집계 API(`GET /admin/registrations`, `GET /admin/registrations/pending-count`) + `docs/api/` 동기화 (`#3067`)
- [x] PR 5: 모니터링 푸시/SMS 일괄 확인·감사 검색/기간/CSV API (`AdminLogsQueryDto` `q`·`from`·`to` 4종 감사 로그 연결 + `docs/api/domains/admin-and-ops.md` 동기화)
### Frontend (A·B·C / Level 1·2·3 3안 제시 및 사용자 선택 완료: 2026-12-31)
- [x] PR 1: P0·P1 12건 프론트 수정 및 회귀 테스트 추가 (`#3064`)
- [x] PR 2: Level 2 토큰 + 5대분류 셸 + 실명 표기 + 확장 ⌘K + 공용 프리미티브 통일 (`#3066`)
- [x] PR 3: `/admin/registrations` 통합 심사함 화면 신설 및 5대분류 GNB `신청·예약` 승격 (`#3067`)
- [x] PR 4: 대회 ↔ 정규 리그 상세 Parity 완성 (`#3068`)
- [x] PR 5: 엔티티 핑퐁 해소 + `/admin/reports/teams` 승격 + `/admin/live` 브리지 + 모니터링 100건 일괄 확인·감사 검색/CSV + 콘텐츠 공지 삭제·미저장 가드 (`#3069`)
- [x] PR 6: `/admin/venues/[id]` 코트·영업시간 통합 + 19개 리다이렉트 쿼리 보존
### Sequential
- [ ] 각 PR마다 GitHub Actions CI 통과 → Copilot 리뷰 clean → `dev` 3-way merge → `alpha` 배포 확인 및 `ego-browser` 실측 검증

## Acceptance Criteria
- [x] UI 개편 전 A·B·C 3안(Level 1/2/3) 생산 충실도 비교 보드 제시 및 사용자 승인 완료 (2026-12-31)
- [ ] Original conditions 19개 항목 전부 충족
- [ ] User scenarios 및 Test scenarios 전부 CI green
- [ ] 범위 내 tech debt 해결됨 (새로운 부채 0)
- [ ] Security 리뷰 통과 (`support` RBAC, `/admin/rental-test` 운영 격리, 공개 리뷰 DTO 화이트리스트 유지)
- [ ] API 계약 변경 시 `docs/api/` 동시 동기화 및 `.changeset/*.md` 포함
- [ ] 디자인 시스템(`DESIGN.md`, `tokens.css`, `globals.css`, `v1-pattern-check.mjs`) 준수
- [ ] Code review: Copilot clean, 미해결 스레드 0

## Tech Debt Resolved
- PR 1: `league-series/edit` 죽은 오류 분기 제거, `reviews-tab` 페이지 단위 클라이언트 필터 워크어라운드 제거, `public-section` 미스타일 bare HTML input/select 제거, `rental-test` 운영 노출 차단
- PR 5 (`#3069`): 상세 화면 상태 변경 핑퐁 해소, `useUnsavedChangesGuard` 영구 에디터 재무장 누락 수정, 감사 로그 CSV 수식 인젝션 방어
- PR 6: 구장 상세(`venues/[id]`)가 `rental-test` 임시 화면에 의존하던 코트·영업시간 관리 우회 제거 및 14개 구 어드민 리다이렉트의 쿼리 유실·`tournaments/[id]` 미인코딩 해소

## Security Notes
- 고려한 위협: `/admin/rental-test` 임시 테스트 화면의 프로덕션 노출, `support` 역할에게 쓰기 전용 `경기 운영 플래그`·실패 로그 확인 버튼 노출, 공개 리뷰 API에 `visibility=hidden` 주입 시도
- 완화책: `rental-test/layout.tsx` `NODE_ENV === 'production'` `notFound()` 격리, `canViewMetrics`/`useAdminCanWrite` UI 가드(서버 `getMutationAdmin`과 일치), `ListAdminTournamentReviewsQueryDto` 분리로 공개 엔드포인트 `forbidNonWhitelisted` 엄격 유지

## Risks & Dependencies
- 선행 의존성: 각 PR은 직전 PR의 `dev` 머지 후 최신 `origin/dev`에서 새 격리 worktree로 분기
- 외부 의존성: GitHub Actions CI, Copilot 리뷰, `alpha` 자동 배포(`deploy-alpha.yml`)

## Ambiguity Log
| Date | Raised by | Question | Resolution |
|------|-----------|----------|------------|
| 2026-12-31 | planner | alpha 4중 테마 중 어드민 변화 강도(L1 15% / L2 40% / L3 70%) | 사용자 비교 보드 선택: 전 화면 Level 2 (~40% · KRDS·2025 신형 홈택스) 확정 |
| 2027-01-01 | user | Before/After 검수 피드백: 상단 GNB와 좌측 사이드바에 내비게이션이 동시에 있는 이중 구조가 어색함 | 모든 5대분류 내비게이션을 좌측 풀하이트 사이드바로 일원화하고, 상단 바는 현재 위치·전역 검색(`⌘K`)·빠른 작업·운영 알림·테마 전환·프로필 전용 액션 바로 재구성 |
