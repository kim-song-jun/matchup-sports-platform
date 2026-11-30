# 대회 전광판 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 공개 주소 `/tournaments/<id>/scoreboard` 에 TV 용 전광판(C 진행판 기본 · A 한 구장 · B 격자 · 자동 순환)을 정규 대회와 정규 리그(D4 = B, 대진 칸 없이) 모두에 만들고, 골·카드·구간·종료·승부차기를 응답 차이로 감지해 숫자 굴림 + 아래 띠로 알린다.

**Architecture:** 새 API 없이 공개 일정(`GET /tournaments/:id/schedule`, 10초)과 상세(`GET /tournaments/:id`, 30초)만 받는다 — 서버가 리그도 같은 두 주소·같은 모양으로 돌려준다(스펙 §18.1). 판단은 전부 순수 함수(`components/scoreboard/*-model|clock|events|rotation.ts`)에 두고, 훅이 받기·시계·띠 줄·순환 타이머를, 화면 조각이 그리기만 한다. 종류 차이(리그 = 대진 쪽 대신 그날 경기 쪽)는 모델의 `rightPanelPages` 한 곳에서 갈린다. 무대는 머리·본문·띠 칸·바닥 네 칸으로 나뉘어 띠가 본문을 가릴 수 없다(스펙 §5). 움직임은 `sb-` 이름의 CSS 키프레임뿐이라 alpha 에서 CDP 로 멈춰 돌려 볼 수 있다.

**Tech Stack:** Next.js 16 App Router · React 19 · TanStack Query 5 · CSS Module + `globals.css` 토큰 · Vitest + jsdom + Testing Library + MSW(`msw/node` `setupServer`) · ego-browser(alpha 검증).

**Spec:** `docs/superpowers/specs/2026-11-30-tournament-scoreboard-design.md` — 계획은 이 문서의 절 번호(§)로 값을 가리킨다. 실행자는 둘 다 읽는다.

## Global Constraints

- 작업 위치: 이 worktree(`feat/tournament-scoreboard-20261130`, `origin/dev` 기준). 메인 트리에서 작업하지 않는다. worktree 에 `node_modules` 가 없으면 메인 트리 것을 심링크(`apps/v1_web/node_modules`, T11 은 `apps/v1_api/node_modules`, 루트 `node_modules`) — lockfile 과 어긋나면 멈추고 알린다.
- 시험·검사 명령(`apps/v1_web` 에서): `./node_modules/.bin/vitest run <경로>` · `./node_modules/.bin/tsc --noEmit -p tsconfig.json` · `node scripts/v1-pattern-check.mjs`. 풀스위트는 PR 직전 한 번.
- **로컬 next 서버(`next dev/start/build`)로 화면을 검증하지 않는다** — 화면·움직임 검증은 dev 머지 뒤 alpha(T10). `pkill`·`killall`·패턴으로 찾은 PID kill 금지, `.env*` 읽기 금지, `prisma generate` 금지.
- 커밋: 내 파일만 `git commit -m "<한국어>" -- <경로…>` → `git show --stat HEAD` 로 확인. 메시지 끝 줄 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. `git stash`·`add -A`·`commit -a`·`reset --hard` 금지.
- 용어: 구장(「필드·경기장·코트」 금지) · 홈·원정 · 전반·후반·단판(보이는 글자에 「피리어드」를 새로 쓰지 않는다 — 기존 `periodPrefix` 결과는 그대로) · 결과 확정. 문구는 해요체(칩·띠 머리말 「골!」·「퇴장」 같은 이름표는 예외).
- 값: 시간 상수는 모두 `components/scoreboard/scoreboard-constants.ts` 의 `SCOREBOARD_TIMING` 하나(§16 제안값 그대로). 크기·색은 §13 토큰만, `text-[Npx]`·`fontSize: N`·px 간격·radius 리터럴 금지(패턴 검사), `transition-all` 금지.
- 공개 정책(§4): `scoreStatus` 가 `live`·`pending`·`official` 이 아닌 경기의 `scorers`·`cards` 는 그리지도 이벤트로 쓰지도 않는다.
- 종류 판정(§19 R2): 리그 = `detail.kind === 'regular_league'` 하나. `isLeagueCompetition`·`format` 으로 가르지 않는다(리그 방식 대회는 대회다). 종류 분기는 모델(`scoreboardKindOf`·`rightPanelPages`·`headerPlace`·빈 상태 판정)에만 두고 화면 조각에 `kind ===` 를 흩뿌리지 않는다.
- 취소 경기(`status === 'cancelled'`)는 모델 입구(`activeEntries`)에서 한 번 빼고, 그 뒤 모든 함수는 걸러진 목록만 받는다(R6).
- 띠 칸(§5·R13): 띠와 각 판의 아래 줄은 프레임의 `[data-sb-region="zone"]` 안에만 그린다. 판 본문(`[data-sb-region="body"]`)에 띠·아래 줄을 넣지 않는다.
- 움직임(§10.5): `sb-` 접두어 CSS 키프레임만, `transform`·`opacity` 만, rAF·JS 보간 금지. `prefers-reduced-motion: reduce` 면 키프레임 0(§10.6).
- 쿼리 키는 `['scoreboard', …]`(저장 안 됨). 서버 HTML 에 일정 응답을 싣지 않는다.
- 앱 셸·`GlobalPopup`·`OpenInAppBanner` 는 이 경로에서 그리지 않는다. 메타 `robots: { index: false, follow: false }`.
- 한쪽 색 띠(R-K3) 금지, 상태는 색 + 글자, 터치 영역 ≥ 44px, 아이콘 버튼 `aria-label`, 새 주석은 코드가 말 못 하는 제약만(파일의 기존 언어 — 이 저장소 웹은 한국어 주석).
- 저장소가 PUBLIC 이다: 문서·PR·코멘트에 운영 id·계정·대회 이름을 적지 않는다(집계 수치만).

## Review Focus

1. **진행 중 점수 비공개(`PUBLIC_LIVE` 꺼짐)인데 `scorers`/`cards` 가 들어 있는 응답** — 득점자 줄·골 띠·카드 띠가 하나도 나오면 안 된다(점수를 거꾸로 알려 줌). 시험: T2 `PUBLIC_LIVE 꺼짐`, T5 `점수 비공개 경기`.
2. **끊김 회복·TV 잠자기·탭 복귀 뒤 첫 응답** — 그사이 쌓인 골을 몰아서 틀면 안 된다(25초 넘게 벌어지면 기준만 다시 잡는다). 시험: T2 `기준 다시 잡기`, T4 `끊겼다 돌아오면 띠 없음`.
3. **한 응답 안에 같은 쪽 골 2개, 득점자는 하나만 보이거나 둘 다 가려짐** — 띠 두 번, 이름 없는 골은 팀·점수만. 시험: T2 `한 번에 두 골`.
4. **골 취소 뒤 같은 선수·같은 분으로 다시 기록** — 띠 한 번. 다른 선수가 같은 점수로 넣으면 새 띠. 시험: T2 `취소 뒤 다시 기록`.
5. **하루 100경기 넘는 대회 · 100경기 넘는 리그 시즌** — 쪽을 이어 받아 전부 그리고(리그는 시즌 전체가 시각순이라 오늘 경기가 2–3쪽에 있다), 서버가 커서를 계속 줘도 5쪽에서 멈춘다. 시험: T4 `여러 쪽 받기`.
6. **리그 응답 모양**(`round: 'N주차'`·`groupId: null`·순위 행에 `registrationId` 없음·`bracketPublished: true`·`unscheduled: []`) — 대진 쪽이 생기거나, 「대진이 공개되면」이 뜨거나, 「경기 중」 칩이 빠지거나, 진출선이 그려지면 안 된다. 시험: T1 `리그 오른쪽 판`·`리그 순위 행 맞춤`, T4 `리그 일정 0건`, T5 `리그 C`.
7. **리그 방식 대회(`kind: 'regular_tournament'`·`format: 'league'`)와 옛 대회(`kind: null`)는 대회다** — 대진 쪽·「대진이 공개되면」이 그대로여야 한다. 시험: T1 `종류 판정`, T9 `보이는 조건`.
8. **보류·삭제·비공개로 바뀐 리그** — 서버가 404 를 주고(T11 이 묶는다) 전광판은 받는 중에도 「공개된 대회·리그만 볼 수 있어요」로 바뀐다. 마지막 점수를 남겨 두지 않는다. 시험: T11, T4 `받기 중 404`.
9. **띠가 본문을 가리지 않는다** — 띠는 띠 칸 안에서만 들어오고 나가며 아래 줄은 그동안 `aria-hidden`. DOM 은 T8 `띠는 띠 칸 안`, 실제 기하는 T10 `checks.json`(띠 rect ⊂ 띠 칸 rect, 본문 rect 와 교차 0, 본문·띠 칸 넘침 0).
10. **취소된 경기** — 「곧 시작」·다음 일정·그날 경기 쪽·구장 칸·입구 조건 어디에도 들어가면 안 된다. 시험: T1 `취소된 경기`, T9 `보이는 조건`.

## 결정 게이트(T0 에서 받았다 — 2026-11-30 결정됨)

| 게이트 | 막는 Task | 결정 | 계획에 반영한 것 |
|---|---|---|---|
| D1 이벤트 감지 근거 | T2 | **결정됨: A** 숫자 증가로 거른 차이 비교 | 서버 Task 없음. T2 그대로 |
| D2 골 알림 모양(3안) | T8 | **결정됨: B** 아래 띠 + 제자리 강조 | 목업 겹침 두 곳 → 띠 칸(T3 토큰·T4 프레임·T8 배치, R13) |
| D3 입구 동작(3안) | T9 | **결정됨: A** 고르기 창 | 대회·리그 둘 다, 구장 목록은 공개 일정에서(R12) |
| D4 정규 리그 | T1·T4·T5·T6·T7·T9·T10 | **결정됨: B** 리그도(대진 칸 없이) — 추천 A 와 다름 | 스펙 §18·§19, 새 T11(백엔드 계약 시험) |

## File Structure

경로는 `apps/v1_web/src/` 기준.

| 파일 | 일 | Task |
|---|---|---|
| `components/scoreboard/scoreboard-constants.ts` | `SCOREBOARD_TIMING`(§16) | T1 |
| `components/scoreboard/scoreboard-model.ts` (+test) | 구장 목록·구장별 지금/다음·오늘·다음 일정·순위/대진 쪽·격자 배치(순수) | T1 |
| `components/scoreboard/scoreboard-clock.ts` (+test) | 1초 시계 고정·거꾸로 막기·표기(순수) | T1 |
| `test/msw/scoreboard-fixtures.ts` | `makeEntry`·`makeSchedule`·`makeDetail`·시나리오 도우미 | T1 |
| `components/scoreboard/scoreboard-events.ts` (+test) | 응답 차이 → 이벤트, 장부, 띠 줄(순수) | T2 |
| `components/scoreboard/scoreboard-rotation.ts` (+test) | 자동 순환 칸·끼어들기·쪽 계산(순수) | T2 |
| `lib/scoreboard-route.ts` (+test) | 주소 해석·경로 판정·주소 만들기 | T3 |
| `lib/theme.ts` · `components/providers/theme-provider.tsx` (+test) | 첫 페인트 다크·강제 테마 | T3 |
| `components/popups/global-popup.tsx` · `components/app-promotion/open-in-app-eligibility.ts` (+test) | 전광판 경로에서 끄기 | T3 |
| `app/globals.css` · `DESIGN.md` · `.changeset/tournament-scoreboard.md` | §13 토큰 · 예외 2곳 · 변경 기록 | T3 |
| `components/scoreboard/use-scoreboard-data.ts` (+test) | 받기·실패 수·기준·이벤트 배치·시계 고정 | T4 |
| `components/scoreboard/use-board-env.ts` (+test) | `useNow`·`useKeepAwake`·`useIdleCursor`·`useFullscreen`·`usePrefersReducedMotion` | T4 |
| `components/scoreboard/scoreboard-frame.tsx` · `scoreboard-empty.tsx` · `score-digits.tsx` · `match-status-chip.tsx` | 무대 네 칸(머리·본문·띠 칸·바닥)·끊김 안내·빈 상태·숫자·칩 | T4 |
| `components/scoreboard/scoreboard-page-client.tsx` (+test) · `scoreboard.module.css` | 모드 고르기·조립 | T4(뼈대) · T5–T8 |
| `app/tournaments/[id]/scoreboard/page.tsx` · `not-found.tsx` (+test) | 라우트·메타·404 | T4 |
| `components/scoreboard/board-c.tsx` · `standings-panel.tsx` · `bracket-panel.tsx` · `matchday-panel.tsx` (+test) | C 진행판(대진 쪽은 대회, 그날 경기 쪽은 리그) | T5 |
| `components/scoreboard/board-a.tsx` · `board-b.tsx` (+test) | A·B | T6 |
| `components/scoreboard/use-auto-rotation.ts` (+test) | 자동 순환 타이머 | T7 |
| `components/scoreboard/use-banner-queue.ts` · `event-banner.tsx` (+test) | 띠 줄 타이머·띠 | T8 |
| `app/tournaments/[id]/tournament-detail-client.tsx` · `components/scoreboard/scoreboard-entry.tsx` (+test) | 입구 링크(D3, 대회·리그) | T9 |
| `apps/v1_api/test/common/competition-visibility.integration-spec.ts`(저장소 루트 기준) | 리그 공개 일정·상세 404 경계 계약 시험 한 건 | T11 |

순서·병렬: **T1 ∥ T3 ∥ T11**(T0 끝남) → T2(T1 뒤) · T4(T1·T2·T3 뒤) → **T5 ∥ T6 ∥ T9**(T9 는 T4 의 `fetchScheduleAllPages` 를 쓴다) → T7(T2·T5·T6 뒤) → T8(T2·T5·T6·T7 뒤) → PR·dev 머지 → T10. T11 은 API 시험 파일 하나만 건드려 언제든 병렬이다(같은 PR 에 넣는다).

---

### Task 0: 결정 받기(D1–D4) — 코드 없음 · 끝남(2026-11-30)

**Files:** 저장소 밖 `teameet-call-20261129/scoreboard/t0/index.html`(+ `d2-{a,c}.html`, `d3.html`, `frames/`, `shots/`)

- [x] **Step 1:** D2 목업 3장 — `mock/c.html`·`b.html` 위에 골 알림 A(제자리만)·B(아래 띠, §10.5 값)·C(전체 화면 3초)를 실제 토큰으로 얹는다. 키프레임은 §10.5 이름·길이 그대로 CSS 로.
- [x] **Step 2:** ego-browser 로 각 목업 1920×1080 다크에서 200ms 간격 12장(+ 라이트 1장, 움직임 줄이기 1장) 캡처, 안마다 필름 띠로 붙인다.
- [x] **Step 3:** D3 목업 3장 — 공개 대회 상세(390·1440) 실제 화면 캡처 위에 A 고르기 창 · B 바로 열기 + 전광판 마우스 메뉴 · C 링크만. 기존 `BottomSheet`·`InlineChevronLink` 재사용 여부를 안마다 적는다.
- [x] **Step 4:** D1·D4 는 스펙 §16 표 그대로 글로. 한 장에 D1–D4(안마다 장단점·작업 규모·추천) + 선택 control + 「결과 복사」. `node -e "new Function(<인라인 스크립트>)"` 로 문법 확인 후 `open`.
- [x] **Step 5:** 결과(D1 A · D2 B · D3 A · D4 B)를 스펙 §16 표 「결정」 칸·결정 이력에 적고, D4 = B 설계를 스펙 §18·§19 와 이 계획에 반영해 커밋.

```bash
git commit -m "docs: 전광판 결정 D1–D4 기록, 정규 리그 전광판 설계 추가" -- docs/superpowers/specs/2026-11-30-tournament-scoreboard-design.md docs/superpowers/plans/2026-11-30-tournament-scoreboard.md
```

### Task 1: 모델·시계 순수 함수 + 시험 데이터 공장

**Files:**
- Create: `components/scoreboard/scoreboard-constants.ts`, `components/scoreboard/scoreboard-model.ts`, `components/scoreboard/scoreboard-clock.ts`, `test/msw/scoreboard-fixtures.ts`
- Test: `components/scoreboard/scoreboard-model.test.ts`, `components/scoreboard/scoreboard-clock.test.ts`

**Interfaces:**
- Consumes: `PublicScheduleEntry`·`PublicStandingRow`·`PublicSideSummary`·`PublicGameClock`(`components/public-game-records/types`), `V1TournamentDetail`(`types/api`), `V1LeagueFixture`(`types/league-match`), `toKstDateString`(`lib/kst-calendar`), `isKnockoutPhase`·`tournamentRoundLabel`(`lib/tournament-round-label`), `periodPrefix`·`formatElapsedClock`(`components/public-game-records/format`), `matchOutcomeReasonLabel`·`toDisplayableOutcomeReason`(`lib/match-outcome`).
- Produces:
  - `SCOREBOARD_TIMING`(§16 값: `resultHoldMs 60_000`, `cRightPageMs 15_000`, `cLeftLiveMs 20_000`, `bPageMs 15_000`, `autoCMs 45_000`, `autoBPageMs 15_000`, `autoAMs 10_000`, `bannerMs {goal 8_000, red 6_000, ended 6_000, shootout 6_000, yellow 4_000}`, `bannerGapMs 600`, `maxWaitMs {goal 40_000, other 20_000}`, `offlineAfterFailures 2`, `rebaselineGapMs 25_000`, `livePollMs 10_000`(=`PUBLIC_LIVE_POLL_INTERVAL_MS`), `slowPollMs 60_000`, `detailPollMs 30_000`, `cursorIdleMs 3_000`, `clockBackwardToleranceMs 2_000`, `autoInterruptExtraMs 2_000`, `autoMaxConsecutiveJumps 3`, `schedulePageLimit 100`, `scheduleMaxPages 5`)
  - `SCOREBOARD_LAYOUT = { standingsRowsPerPage: 10, matchdayRowsPerPage: 8, otherFieldsMax: 3 }`(같은 상수 파일)
  - `type ScoreboardKind = 'tournament' | 'league'` · `scoreboardKindOf(detail: Pick<V1TournamentDetail, 'kind'>): ScoreboardKind`(`kind === 'regular_league'` 만 리그, `null`·`regular_tournament` 는 대회 — R2)
  - `activeEntries(entries): PublicScheduleEntry[]`(`status !== 'cancelled'`, R6 — 아래 함수는 모두 이것을 거친 목록을 받는다)
  - `interface ScoreboardField { id: string | null; name: string }` · `UNASSIGNED_FIELD_NAME = '구장 미정'`
  - `buildFieldList(entries): ScoreboardField[]` · `boardFields(entries, todayKst): ScoreboardField[]`(= 오늘 경기의 구장만, B·C·자동용 — R5) · `resolveField(fields, param: string | null): { field: ScoreboardField | null; notice: string | null }`(A 는 `buildFieldList(전체)` 를 넘긴다)
  - `interface FieldNow { field; live: PublicScheduleEntry[]; recent: PublicScheduleEntry | null; next: PublicScheduleEntry[] }` · `fieldNow(entries, field, ctx: { nowMs: number; endedSeenAtMs: ReadonlyMap<string, number> }): FieldNow`
  - `todayEntries(entries, todayKst: string)` · `upcomingEntries(entries, nowMs, todayKst, limit)` · `nextMatch(entries, nowMs: number): PublicScheduleEntry | null`(빈 상태가 리그 주차를 붙이려고 경기째 돌려준다) · `hasPendingWork(entries, todayKst): boolean`
  - `latestPastMatchday(entries, todayKst): { round: string; entries: PublicScheduleEntry[] } | null`(오늘 전 가장 최근 KST 경기일)
  - `headerPlace(kind, detail, todayEntries): string | null`(대회 `detail.venue`, 리그는 오늘 `venue` 하나면 그 이름 · 여럿이면 `경기장 ${n}곳` · 없으면 `null` — R7)
  - `sideName(entry, side: 'home' | 'away'): string`(팀 이름 → 자리 이름 → 「미정」, 리그 `away: null` 도 「미정」) · `isScoreVisible(entry): boolean`(`scoreStatus` ∈ live·pending·official) · `outcomeLabel(entry): string | null`(`toDisplayableOutcomeReason` → `matchOutcomeReasonLabel`, R19)
  - `standingTeamKey(row: PublicStandingRow): string`(`teamId ?? registrationId`) · `sideTeamKey(side: PublicSideSummary): string`(같은 규칙, R16)
  - `type RightPanelPage = { kind: 'standings'; groupId: string; title: string; rows: PublicStandingRow[]; cutAfter: number | null; cutLabel: string | null } | { kind: 'bracket'; title: string; columns: BracketColumn[] } | { kind: 'matchday'; title: string; entries: PublicScheduleEntry[] }` · `BracketColumn { groupId; title; matches: BracketMatch[] }` · `BracketMatch { fixtureId; home: string; away: string; score: { home: number; away: number } | null; penalties: { home: number; away: number } | null; state: 'scheduled' | 'live' | 'ended'; winner: 'home' | 'away' | null }` · `rightPanelPages(detail, input: { standings: readonly PublicStandingRow[]; entries: readonly PublicScheduleEntry[]; entriesById: ReadonlyMap<string, PublicScheduleEntry>; todayKst: string }): RightPanelPage[]` — 대회: 조 순위 → 결선 대진. 리그: 순위(`groupName` 이 `'리그 순위'` 면 그대로, 아니면 `${groupName} 순위`, `detail.status === 'completed'` 면 「최종 순위」, `cutAfter: null`) → 그날 경기(`${round} 경기` / 주차가 둘 이상이면 「오늘 경기」 / 오늘 없으면 `latestPastMatchday` 로 `${round} 결과` / 둘 다 없으면 쪽 없음). 순위·그날 경기 쪽은 `SCOREBOARD_LAYOUT` 행 수로 나누고 둘째 쪽부터 제목 끝에 ` 2`.
  - `bGridLayout(fieldCount): { cols: number; rows: number; perPage: number; pages: number }`
  - `interface ClockAnchor { periodNumber; elapsedMs; isPaused; anchoredAtMs }` · `anchorClock(prev: ClockAnchor | null, clock: PublicGameClock | null, receivedAtMs: number): ClockAnchor | null` · `shownElapsedMs(anchor, nowMs, frozenAtMs: number | null): number` · `formatBoardClock(anchor, nowMs, frozenAtMs, periodCount?: number | null): string`
  - fixtures: `makeEntry(overrides?: Partial<PublicScheduleEntry>): PublicScheduleEntry`(기본: live·`scoreStatus 'live'`·0:0·`fieldId 'field-a'`·`fieldName 'A구장'`), `makeScorer(o)`, `makeCard(o)`, `makeSchedule(entries, o?)`(`PublicTournamentScheduleResponse`), `makeDetail(o?)`(`V1TournamentDetail`, `kind 'regular_tournament'`, `status 'in_progress'`, 게시된 대진)
  - 리그 fixtures(서버 `toLeagueScheduleRow`·`leagueSchedule` 모양 그대로 — 스펙 §18.1): `makeLeagueEntry(o?)`(`round '3주차'`·`groupId null`·`groupName null`·`homeSlotLabel null`·`home.registrationId === home.teamId`·`fieldName '망원 풋살장'`·`venue '망원 풋살장'`), `makeLeagueStanding(o?)`(`groupId` = 리그 id·`groupName '1부'`·`teamId` 있음·`registrationId` 없음·`sharedRank null`), `makeLeagueSchedule(entries, standings)`(`bracketPublished: true`·`unscheduled: []`), `makeLeagueDetail(o?)`(`kind 'regular_league'`·`status 'in_progress'`·`groups []`·`fixtures []`·`leagueFixtures` 는 entries 에서 만든 `V1LeagueFixture[]`·`venue null`)

- [ ] **Step 1: 실패 시험 쓰기** — `scoreboard-model.test.ts`

```ts
it('구장 목록은 자연 정렬, 구장 미정은 맨 뒤', () => {
  const names = buildFieldList([e('B구장'), e('A구장'), e('A구장'), e('10구장'), e('2구장'), e(null)]).map((f) => f.name);
  expect(names).toEqual(['2구장', '10구장', 'A구장', 'B구장', '구장 미정']);
});
it('주소의 구장은 id → 이름 순으로 찾고, 못 찾으면 첫 구장 + 안내', () => {
  expect(resolveField(fields, 'field-b').field?.name).toBe('B구장');
  expect(resolveField(fields, 'B구장').field?.id).toBe('field-b');
  expect(resolveField(fields, 'Z구장')).toEqual({ field: fields[0], notice: '주소의 구장(Z구장)을 찾지 못해 A구장을 보여 줘요' });
  expect(resolveField([], null)).toEqual({ field: null, notice: null });
});
it('끝난 경기는 처음 본 뒤 60초까지만 recent', () => { /* endedSeenAtMs 30_000 전 → recent, 61_000 전 → null, next 는 시각순 */ });
it('오늘 = 한국 날짜 + 날짜와 무관한 진행 중', () => { /* '2026-12-05T15:30:00Z' 는 todayKst '2026-12-06' 에 포함, 어제 예정인데 live 도 포함 */ });
it('순위 쪽에 진출선, 결선은 대진 쪽', () => {
  const pages = rightPanelPages(detailWithGroupsAB8, { standings, entriesById });
  expect(pages.map((p) => p.title)).toEqual(['A조 순위', 'B조 순위', '결선 대진']);
  expect(pages[0]).toMatchObject({ cutAfter: 2, cutLabel: '2위까지 8강' });
});
it('대진 칸: 진행 중이면 일정 점수, 끝났으면 상세 결과·승부차기 승자', () => { /* live entry 1:0 → state live; result 1:1 + 4:3 → winner home */ });
it('격자 배치', () => {
  expect([1, 2, 4, 5, 7, 13].map((n) => bGridLayout(n))).toEqual([
    { cols: 1, rows: 1, perPage: 1, pages: 1 }, { cols: 2, rows: 1, perPage: 2, pages: 1 }, { cols: 2, rows: 2, perPage: 4, pages: 1 },
    { cols: 3, rows: 2, perPage: 6, pages: 1 }, { cols: 3, rows: 2, perPage: 6, pages: 2 }, { cols: 3, rows: 2, perPage: 6, pages: 3 }]);
});
it('점수가 공개되지 않은 경기는 점수 칸을 쓰지 않는다', () => expect(isScoreVisible(makeEntry({ scoreStatus: 'unavailable' }))).toBe(false));
// ── 종류·리그(D4 = B) ──
it('종류 판정: regular_league 만 리그, 리그 방식 대회와 옛 대회는 대회', () => {
  expect([{ kind: 'regular_league' }, { kind: 'regular_tournament' }, { kind: null }].map((d) => scoreboardKindOf(d as never))).toEqual(['league', 'tournament', 'tournament']);
});
it('취소된 경기는 지금·다음·오늘·구장 목록 어디에도 없다', () => {
  const list = activeEntries([makeEntry({ fixtureId: 'x', status: 'cancelled', fieldName: 'Z구장', fieldId: 'z' }), makeEntry({ fixtureId: 'y' })]);
  expect(list.map((e) => e.fixtureId)).toEqual(['y']);
  expect(buildFieldList(list).map((f) => f.name)).toEqual(['A구장']); // 'Z구장' 없음
});
it('판 구장은 오늘 경기의 구장만, A 주소 구장은 전체에서 찾는다', () => {
  const all = [lg({ fieldName: '망원 풋살장', scheduledAt: TODAY_10 }), lg({ fieldName: '성수 풋살장', scheduledAt: LAST_WEEK })];
  expect(boardFields(all, TODAY_KST).map((f) => f.name)).toEqual(['망원 풋살장']);
  expect(resolveField(buildFieldList(all), '성수 풋살장').notice).toBeNull();
});
it('리그 오른쪽 판: 순위 → 그날 경기, 대진 쪽 없음, 진출선 없음', () => {
  const pages = rightPanelPages(makeLeagueDetail(), { standings: twelveLeagueRows, entries: todayLeague, entriesById, todayKst: TODAY_KST });
  expect(pages.map((p) => p.title)).toEqual(['1부 순위', '1부 순위 2', '3주차 경기']);
  expect(pages.some((p) => p.kind === 'bracket')).toBe(false);
  expect(pages[0]).toMatchObject({ cutAfter: null, cutLabel: null });
  expect(pages[0].kind === 'standings' && pages[0].rows).toHaveLength(10);
});
it('리그: 오늘 경기가 없으면 가장 최근 지난 주차 결과, 끝난 리그는 최종 순위', () => {
  /* entries 가 지난주(2주차)뿐 → ['1부 순위', '2주차 결과']; groupName '리그 순위' → '리그 순위'; detail.status completed → '최종 순위' */
});
it('리그 순위 행 맞춤: teamId 로 경기 중 팀을 찾는다(registrationId 없음)', () => {
  expect(standingTeamKey(makeLeagueStanding({ teamId: 't-a' }))).toBe('t-a');
  expect(sideTeamKey(makeLeagueEntry().home!)).toBe(makeLeagueEntry().home!.teamId);
});
it('리그 머리 장소: 오늘 경기장 하나면 이름, 둘이면 경기장 2곳, 없으면 null · 대회는 detail.venue', () => { /* … */ });
it('결과 사유: FORFEIT → 몰수·기권, 모르는 값·null → null', () => { /* outcome { reason: 'FORFEIT' } → '몰수·기권'; { reason: 'X' } → null */ });
```

`scoreboard-clock.test.ts`:

```ts
const live = { periodNumber: 2, elapsedMs: 125_000, isPaused: false };
it('1초씩 흐르고 표기는 후반 2:08', () => {
  const a = anchorClock(null, live, 0)!;
  expect(shownElapsedMs(a, 3_000, null)).toBe(128_000);
  expect(formatBoardClock(a, 3_000, null, 2)).toBe('후반 2:08');
});
it('일시 중지면 멈추고, 끊김(frozenAtMs) 뒤로는 흐르지 않는다', () => { /* isPaused → 125_000 고정; frozenAtMs 1_000 → now 9_000 에도 126_000 */ });
it('2초 이하로 뒤로 간 응답은 거꾸로 돌리지 않는다', () => {
  const a = anchorClock(null, live, 0)!; // 3초 뒤 보이는 값 128_000
  expect(anchorClock(a, { ...live, elapsedMs: 127_300 }, 3_000)!.elapsedMs).toBe(128_000);
  expect(anchorClock(a, { ...live, elapsedMs: 120_000 }, 3_000)!.elapsedMs).toBe(120_000);
});
it('구간이 바뀌면 새 값, clock 이 없으면 null, 단판은 앞말 없이 12:34', () => { /* … */ });
```

- [ ] **Step 2: 실패 확인** — `./node_modules/.bin/vitest run src/components/scoreboard/scoreboard-model.test.ts src/components/scoreboard/scoreboard-clock.test.ts` → FAIL(모듈 없음).
- [ ] **Step 3: 구현** — 위 시그니처대로. 정렬은 `localeCompare(b, 'ko', { numeric: true })`. 진출선 이름은 `advanceCount` + 가장 작은 `sortOrder` 의 결선 조 `tournamentRoundLabel(phase)`, 결선 조가 없으면 「2위까지 진출」. 대진 쪽은 결선 조(`isKnockoutPhase(group.phase)`)를 `sortOrder` 순 칸으로, 4칸 넘으면 쪽을 나눈다(제목 「결선 대진」, 둘째부터 「결선 대진 2」). 리그 갈래는 `rightPanelPages` 안 한 분기로만 — 리그 상세엔 `groups` 가 없으므로 순위는 일정 응답 `standings` 를 `groupId` 로 묶어 쓴다. KST 날짜는 `toKstDateString` 하나로(`leagueWeekCounter` 와 같은 달력).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `tsc` 0.
- [ ] **Step 5: 커밋**

```bash
git commit -m "feat(web): 전광판 모델·시계 순수 함수" -- apps/v1_web/src/components/scoreboard/scoreboard-constants.ts apps/v1_web/src/components/scoreboard/scoreboard-model.ts apps/v1_web/src/components/scoreboard/scoreboard-model.test.ts apps/v1_web/src/components/scoreboard/scoreboard-clock.ts apps/v1_web/src/components/scoreboard/scoreboard-clock.test.ts apps/v1_web/src/test/msw/scoreboard-fixtures.ts
```

### Task 2: 이벤트 감지 · 띠 줄 · 자동 순환(순수 함수)

D1 = A 로 결정됐다(서버 Task 없음). 이벤트 감지는 종류와 무관하다 — 리그 응답도 같은 `presentScheduleEntry` 를 거친다(스펙 §18.1).

**Files:**
- Create: `components/scoreboard/scoreboard-events.ts`, `components/scoreboard/scoreboard-rotation.ts`
- Test: `components/scoreboard/scoreboard-events.test.ts`, `components/scoreboard/scoreboard-rotation.test.ts`

**Interfaces:**
- Consumes: T1 `SCOREBOARD_TIMING`·`isScoreVisible`·fixtures, `pairSecondYellowRed`·`publicCardFacts`(`lib/second-yellow-red`, `components/public-game-records/format`).
- Produces:
  - `type ScoreboardEventKind = 'goal' | 'goal_cancelled' | 'yellow' | 'red' | 'second_yellow_red' | 'kickoff' | 'halftime' | 'period_start' | 'regulation_ended' | 'ended' | 'shootout' | 'official'`
  - `interface ScoreboardEvent { key: string; kind; fixtureId: string; fieldId: string | null; side: 'home' | 'away' | null; scoreAfter: { home: number; away: number } | null; penalties: { home: number; away: number } | null; person: { name: string | null; jerseyNumber: number | null; ownGoal: boolean } | null; at: { period: number | null; clockMs: number | null } | null; banner: boolean; detectedAtMs: number }`
  - `interface BoardSnapshot { receivedAtMs: number; entries: ReadonlyMap<string, PublicScheduleEntry> }`
  - `diffSnapshots(prev: BoardSnapshot | null, next: BoardSnapshot, ledger: ReadonlySet<string>): { events: ScoreboardEvent[]; ledger: ReadonlySet<string> }`
  - `scorerKey(s: PublicScheduleScorer): string` = `팀|자책 0·1|구간|분|등번호|이름`(없으면 `x`) · `cardKey(c: PublicScheduleCard): string`
  - `interface BannerQueue { current: { event: ScoreboardEvent; startedAtMs: number } | null; waiting: ScoreboardEvent[]; nextFreeAtMs: number }` · `EMPTY_QUEUE` · `enqueueEvents(q, events, fieldOrder: readonly (string | null)[]): BannerQueue` · `advanceQueue(q, nowMs): BannerQueue` · `bannerDurationMs(kind): number` · `eventsForField(events, fieldId): ScoreboardEvent[]`
  - `type AutoSlot = { mode: 'c'; ms: number } | { mode: 'b'; page: number; ms: number } | { mode: 'a'; fieldId: string | null; ms: number }` · `buildAutoSlots(input: { bPages: number; fieldCount: number; liveFieldIds: readonly (string | null)[] }): AutoSlot[]`(`fieldCount` = 오늘 판 구장 수, 1 이하면 B 칸 없음 — R10)
  - `interface RotationState { slotIndex: number; slotStartedAtMs: number; interrupt: { fieldId: string | null; untilMs: number; resumeIndex: number } | null; consecutiveJumps: number }` · `startRotation(nowMs)` · `rotationTick(state, slots, nowMs): RotationState` · `interruptForEvent(state, slots, event, nowMs): RotationState` · `currentView(state, slots): AutoSlot` · `pageAt(elapsedMs, pageMs, pageCount): number`

- [ ] **Step 1: 실패 시험** — `scoreboard-events.test.ts`(이름은 Review Focus 와 맞춘다)

```ts
const snap = (at: number, ...entries: PublicScheduleEntry[]) => ({ receivedAtMs: at, entries: new Map(entries.map((x) => [x.fixtureId, x])) });
it('첫 응답은 기준만 — 이벤트 없음', () => expect(diffSnapshots(null, snap(0, makeEntry()), new Set()).events).toEqual([]));
it('골: 점수 +1 과 새 득점자', () => {
  const after = makeEntry({ score: { home: 1, away: 0, penalties: null }, scorers: [makeScorer({ side: 'home', participantName: '김민수', jerseyNumber: 10, period: 2, clockMs: 720_000 })] });
  const [ev] = diffSnapshots(snap(0, makeEntry()), snap(10_000, after), new Set()).events;
  expect(ev).toMatchObject({ kind: 'goal', side: 'home', scoreAfter: { home: 1, away: 0 }, banner: true, person: { name: '김민수', jerseyNumber: 10, ownGoal: false }, at: { period: 2, clockMs: 720_000 } });
});
it('한 번에 두 골 — 득점자 하나만 보이면 둘째는 이름 없이', () => { /* 0→2, 새 득점자 1개 → 이벤트 2개, [0].person.name '김민수', [1].person null; 가려진 같은 키 2개면 둘 다 붙음 */ });
it('시각 정정만 있으면 아무 일 없음', () => { /* 같은 점수, scorer clockMs 720_000 → 660_000 → [] */ });
it('골 취소는 띠 없는 goal_cancelled', () => { /* 1→0 → [{ kind: 'goal_cancelled', banner: false, scoreAfter: {0,0} }] */ });
it('취소 뒤 다시 기록 — 같은 선수·같은 분은 한 번, 다른 선수는 새 골', () => { /* 0→1(장부)→0→1 같은 키: 둘째 1 에서 goal 0개; 다른 이름이면 1개 */ });
it('PUBLIC_LIVE 꺼짐 — 득점자가 늘어도 이벤트 없음', () => { /* 두 응답 모두 scoreStatus 'unavailable', score null, scorers 0→1 → [] */ });
it('끝나는 순간의 골은 띠 없이, 종료는 띠', () => { /* live 1:0 → status ended·scoreStatus pending 2:0 → [goal banner:false, ended banner:true] */ });
it('카드: 경고, 퇴장, 경고 누적 퇴장, 시각만 바뀐 카드', () => { /* yellow+1 → yellow; 같은 선수 두 번째 노랑+같은 시각 빨강 → second_yellow_red 하나; 수 그대로 → [] */ });
it('구간: 시작·하프타임·후반 시작·정규 시간 종료·승부차기·결과 확정', () => { /* kickoff/halftime/period_start/regulation_ended 는 banner false, shootout(penalties null→{4,3}) banner true, official banner false */ });
it('기준 다시 잡기 — 25초 넘게 벌어지면 이벤트 없음', () => expect(diffSnapshots(snap(0, makeEntry()), snap(25_001, scored), new Set()).events).toEqual([]));
it('이전에 없던 경기는 기준만', () => { /* next 에만 있는 fixture → [] */ });
it('리그 경기도 같은 규칙 — groupId null·round 3주차 응답에서 골·경고를 잡는다', () => {
  /* makeLeagueEntry 0:0 → 1:0(+득점자), 노랑 +1 → [goal(banner), yellow(banner)], fieldId 는 그 경기장 id */
});
```

띠 줄(같은 파일):

```ts
it('등급 순서 골 > 퇴장 > 종료 > 경고, 같은 등급은 구장 순서, 사이 0.6초', () => {
  let q = enqueueEvents(EMPTY_QUEUE, [yellowB, goalC, redA, goalA], ['field-a', 'field-b', 'field-c']);
  q = advanceQueue(q, 0);     expect(q.current?.event.key).toBe(goalA.key);
  q = advanceQueue(q, 8_599); expect(q.current).toBeNull();
  q = advanceQueue(q, 8_600); expect(q.current?.event.key).toBe(goalC.key);
});
it('기다린 시간 한도: 골 40초, 그 밖 20초', () => { /* detectedAtMs 0 경고가 20_001 에 차례 → 버림 */ });
it('골 취소는 기다리던 그 골을 뺀다 · 종료는 그 경기 경고를 뺀다 · banner:false 는 줄에 안 들어간다', () => { /* … */ });
```

`scoreboard-rotation.test.ts`:

```ts
it('자동 칸: C 45 → B 쪽마다 15 → 진행 중 구장 A 10', () => {
  expect(buildAutoSlots({ bPages: 2, fieldCount: 7, liveFieldIds: ['field-a', 'field-c'] })).toEqual([
    { mode: 'c', ms: 45_000 }, { mode: 'b', page: 0, ms: 15_000 }, { mode: 'b', page: 1, ms: 15_000 },
    { mode: 'a', fieldId: 'field-a', ms: 10_000 }, { mode: 'a', fieldId: 'field-c', ms: 10_000 }]);
  expect(buildAutoSlots({ bPages: 1, fieldCount: 2, liveFieldIds: [] }).map((s) => s.mode)).toEqual(['c', 'b']);
});
it('오늘 구장이 1곳 이하면 B 칸 없음(리그 경기일)', () => {
  expect(buildAutoSlots({ bPages: 1, fieldCount: 1, liveFieldIds: ['f-mw'] }).map((s) => s.mode)).toEqual(['c', 'a']);
  expect(buildAutoSlots({ bPages: 1, fieldCount: 0, liveFieldIds: [] }).map((s) => s.mode)).toEqual(['c']);
});
it('골이면 그 구장 A 로 띠 + 2초, 끝나면 끊긴 칸의 다음 칸', () => { /* B0 에서 field-c 골(8초) → currentView a/field-c, 10_000 뒤 slotIndex = B1 */ });
it('이미 그 화면이면 끼어들지 않고, 연달아 세 번 뒤 넷째는 끼어들지 않는다', () => { /* … */ });
it('쪽 계산', () => expect(pageAt(31_000, 15_000, 3)).toBe(2));
```

- [ ] **Step 2: 실패 확인** — `./node_modules/.bin/vitest run src/components/scoreboard/scoreboard-events.test.ts src/components/scoreboard/scoreboard-rotation.test.ts` → FAIL.
- [ ] **Step 3: 구현** — 스펙 §10.1–10.4 그대로. 골 판정 조건: `prev.scoreStatus === 'live'` 이고 `next.scoreStatus` 가 `live`(띠) 또는 `pending`(띠 없음). 카드·구간은 두 응답 모두 `scoreStatus === 'live'` 일 때만(경기 시작·종료·확정은 상태만 본다). 득점자 배정은 다중집합 차이(이번 − 이전, 같은 쪽)를 `(period, clockMs)` 오름차순으로 k 개. 장부 키는 §10.2. 띠 등급·길이·한도는 `SCOREBOARD_TIMING`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS, `tsc` 0.
- [ ] **Step 5: 커밋**

```bash
git commit -m "feat(web): 전광판 이벤트 감지·띠 줄·자동 순환 순수 함수" -- apps/v1_web/src/components/scoreboard/scoreboard-events.ts apps/v1_web/src/components/scoreboard/scoreboard-events.test.ts apps/v1_web/src/components/scoreboard/scoreboard-rotation.ts apps/v1_web/src/components/scoreboard/scoreboard-rotation.test.ts
```

### Task 3: 주소 · 첫 페인트 다크 · 가리는 것 끄기 · 토큰 · DESIGN.md 예외

**Files:**
- Create: `lib/scoreboard-route.ts`, `.changeset/tournament-scoreboard.md`(`"v1_web": minor`, 한국어 한 문단 — 정규 대회·정규 리그 공개 화면의 전광판)
- Modify: `lib/theme.ts`(`THEME_INIT_SCRIPT`), `components/providers/theme-provider.tsx`, `components/popups/global-popup.tsx`, `components/app-promotion/open-in-app-eligibility.ts`, `app/globals.css`(`:root`·`:root.dark` 에 §13 토큰), 저장소 루트 `DESIGN.md`(§11 큰 숫자 예외, §16 전광판 이벤트 모션)
- Test: `lib/scoreboard-route.test.ts`, `lib/theme-init-script.test.ts`, `components/providers/theme-provider-forced.test.tsx`, 기존 `components/popups/global-popup.test.tsx`·`components/app-promotion/open-in-app-eligibility` 시험에 사례 추가

**Interfaces:**
- Produces: `type ScoreboardMode = 'c' | 'a' | 'b' | 'auto'` · `type ScoreboardTheme = 'dark' | 'light'` · `interface ScoreboardParams { mode; field: string | null; theme }` · `parseScoreboardParams(input: { get(name: string): string | null }): ScoreboardParams` · `SCOREBOARD_PATH_PATTERN = /^\/tournaments\/[^/]+\/scoreboard\/?$/` · `isScoreboardPath(pathname: string | null | undefined): boolean` · `scoreboardHref(tournamentId: string, params?: Partial<ScoreboardParams>): string`(기본값은 주소에서 뺀다) · `useForcedTheme(theme: 'light' | 'dark'): void`(theme-provider 에서 export — 마운트 동안만 강제, 저장·서버 동기화 없음)

- [ ] **Step 1: 실패 시험**

```ts
// scoreboard-route.test.ts
it('기본값과 모르는 값', () => {
  expect(parseScoreboardParams(new URLSearchParams(''))).toEqual({ mode: 'c', field: null, theme: 'dark' });
  expect(parseScoreboardParams(new URLSearchParams('mode=zz&theme=blue'))).toEqual({ mode: 'c', field: null, theme: 'dark' });
  expect(parseScoreboardParams(new URLSearchParams('mode=a&field=A구장&theme=light'))).toEqual({ mode: 'a', field: 'A구장', theme: 'light' });
});
it('경로 판정(리그 id 도 같은 경로)', () => {
  expect(['/tournaments/t1/scoreboard', '/tournaments/t1/scoreboard/'].map(isScoreboardPath)).toEqual([true, true]);
  expect(['/tournaments/t1', '/tournaments/t1/scoreboard-x', '/tournaments/t1/scoreboard/a', null].map(isScoreboardPath)).toEqual([false, false, false, false]);
});
it('주소 만들기', () => {
  expect(scoreboardHref('t1')).toBe('/tournaments/t1/scoreboard');
  expect(scoreboardHref('t1', { mode: 'a', field: 'A구장', theme: 'light' })).toBe('/tournaments/t1/scoreboard?mode=a&field=A%EA%B5%AC%EC%9E%A5&theme=light');
});
// theme-init-script.test.ts — 스크립트를 실제로 실행한다
it('전광판 경로는 저장된 테마와 상관없이 다크, theme=light 만 라이트, 다른 경로는 저장값', () => {
  localStorage.setItem('tm-theme', 'light'); history.replaceState({}, '', '/tournaments/t1/scoreboard');
  new Function(THEME_INIT_SCRIPT)(); expect(document.documentElement.classList.contains('dark')).toBe(true);
  /* ?theme=light → false; '/home' + 저장 'dark' → true; '/home' + 저장 'light' → false */
});
// theme-provider-forced.test.tsx
it('강제 테마는 떠 있는 동안만, 저장값을 바꾸지 않는다', () => { /* 저장 light, <Probe/> 가 useForcedTheme('dark') → html.dark true; unmount → false; localStorage 'tm-theme' 는 'light' 그대로 */ });
// global-popup.test.tsx 에 추가
it('전광판 경로에서는 공지 팝업을 묻지도 그리지도 않는다', () => { /* pathname '/tournaments/t1/scoreboard' + 활성 팝업 핸들러 → 요청 0회, dialog 없음 */ });
// open-in-app 시험에 추가
it('전광판 경로는 앱 열기 배너 제외', () => expect(isExcludedOpenInAppPath('/tournaments/t1/scoreboard')).toBe(true));
```

- [ ] **Step 2: 실패 확인** — `./node_modules/.bin/vitest run src/lib/scoreboard-route.test.ts src/lib/theme-init-script.test.ts src/components/providers/theme-provider-forced.test.tsx src/components/popups/global-popup.test.tsx src/components/app-promotion` → 새 사례 FAIL.
- [ ] **Step 3: 구현**
  - `THEME_INIT_SCRIPT`: 앞에 `location.pathname` 이 `SCOREBOARD_PATH_PATTERN.source` 와 맞으면 `d = new URLSearchParams(location.search).get('theme') !== 'light'`, 아니면 지금 규칙. 패턴은 `lib/scoreboard-route.ts` 상수를 문자열로 끼워 한 곳에서만 정한다(외부 입력 없는 상수 — XSS 근거 주석 유지).
  - `ThemeProvider`: `forcedTheme` 상태 + `ForcedThemeContext`. 적용 effect 는 `forcedTheme ?? effectiveTheme`. `useForcedTheme` 는 마운트에 설정, 언마운트에 `null`.
  - `GlobalPopup`: 맨 위에서 `isScoreboardPath(usePathname())` 면 `null`(그 아래 컴포넌트를 마운트하지 않아 팝업 조회도 없다). `isExcludedOpenInAppPath`: `isScoreboardPath(pathname)` 면 `true`.
  - `globals.css`: §13 표 그대로(`--sb-u`·칸 높이 `--sb-head-h`·`--sb-zone-h`·`--sb-foot-h`·크기 단계는 `:root`, `--sb-muted-on-soft` 는 `:root`·`:root.dark` 둘 다). 블록 머리 주석 2줄: 「전광판 전용 — DESIGN.md §11 예외. 다른 화면에서 쓰지 않는다」.
  - `DESIGN.md`: §11 「큰 숫자가 허용되는 곳」에 전광판 한 줄 + 이유, §16 에 「전광판 이벤트 모션」 소절(스펙 §10.5 표 · §10.6 · 「띠는 띠 칸 안에서만 움직이고 판 본문을 가리지 않는다」 한 줄).
- [ ] **Step 4: 통과 확인** — 같은 명령 PASS, `tsc` 0, `node scripts/v1-pattern-check.mjs` 0(미정의 토큰 없음).
- [ ] **Step 5: 커밋**

```bash
git commit -m "feat(web): 전광판 주소·첫 페인트 다크·팝업 제외·전용 토큰" -- apps/v1_web/src/lib/scoreboard-route.ts apps/v1_web/src/lib/scoreboard-route.test.ts apps/v1_web/src/lib/theme.ts apps/v1_web/src/lib/theme-init-script.test.ts apps/v1_web/src/components/providers/theme-provider.tsx apps/v1_web/src/components/providers/theme-provider-forced.test.tsx apps/v1_web/src/components/popups/global-popup.tsx apps/v1_web/src/components/popups/global-popup.test.tsx apps/v1_web/src/components/app-promotion apps/v1_web/src/app/globals.css DESIGN.md .changeset/tournament-scoreboard.md
```

### Task 4: 데이터 훅 · 페이지 뼈대(라우트 · 늘 켜 두기 · 연결 안내 · 빈 상태 · 칸 나누기)

**Files:**
- Create: `components/scoreboard/use-scoreboard-data.ts`, `components/scoreboard/use-board-env.ts`, `components/scoreboard/scoreboard-frame.tsx`, `components/scoreboard/scoreboard-empty.tsx`, `components/scoreboard/score-digits.tsx`(이 Task 에서는 정적 — 굴림은 T8), `components/scoreboard/match-status-chip.tsx`, `components/scoreboard/scoreboard-page-client.tsx`, `components/scoreboard/scoreboard.module.css`, `app/tournaments/[id]/scoreboard/page.tsx`, `app/tournaments/[id]/scoreboard/not-found.tsx`, `test/msw/scoreboard-handlers.ts`
- Test: `components/scoreboard/use-scoreboard-data.test.tsx`, `components/scoreboard/use-board-env.test.tsx`, `components/scoreboard/scoreboard-page-client.test.tsx`, `app/tournaments/[id]/scoreboard/page.test.tsx`

**Interfaces:**
- Consumes: T1 전부(`scoreboardKindOf`·`activeEntries`·`nextMatch`·`headerPlace`·`boardFields` 포함), T2 `diffSnapshots`·`BoardSnapshot`, T3 `ScoreboardParams`·`useForcedTheme`, `useV1DataSource`, `V1ApiError`, `fetchPublicV1`·`buildNoIndexMetadata`(`lib/seo`), `formatKstTime`·`formatTournamentDateMedium`(`lib/date-utils`), `competitionFixtureName`.
- Produces:
  - `fetchScheduleAllPages(get: <T>(path: string, params?: object) => Promise<T>, tournamentId: string): Promise<{ tournamentTitle: string; bracketPublished: boolean; entries: PublicScheduleEntry[]; standings: PublicStandingRow[] }>`(limit 100, `nextCursor` 따라 최대 5쪽, `items`+`unscheduled` 를 `fixtureId` 로 중복 제거)
  - `useScoreboardData(tournamentId: string, seed: V1TournamentDetail): ScoreboardData` — `{ status: 'loading' | 'ready' | 'not_found'; detail; schedule: Awaited<ReturnType<typeof fetchScheduleAllPages>> | null; lastSuccessAtMs: number | null; consecutiveFailures: number; offline: boolean; eventBatch: { id: number; events: ScoreboardEvent[] }; endedSeenAtMs: ReadonlyMap<string, number>; clocks: ReadonlyMap<string, ClockAnchor> }`. 쿼리 키 `['scoreboard', 'schedule', id]`·`['scoreboard', 'detail', id]`, `retry: false`, `refetchIntervalInBackground: true`, 일정 주기 `hasPendingWork ? livePollMs : slowPollMs`, 상세 주기 `detailPollMs`(첫 값은 `seed`). 끊김 동안의 시계 멈춤 시각은 `frozenAtMs: number | null`(두 번째 실패 시각, 회복하면 `null`)로 함께 돌려준다. 실패 수는 `errorUpdatedAt` 이 바뀔 때 +1, `dataUpdatedAt` 이 바뀔 때 0. `diffSnapshots` 는 `dataUpdatedAt` 마다 한 번(처리한 시각을 ref 로 막아 StrictMode 두 번 실행에도 한 번).
  - `useNow(ms): number` · `useKeepAwake(): 'active' | 'unsupported' | 'denied'` · `useIdleCursor(ms): boolean` · `useFullscreen(): { supported: boolean; active: boolean; toggle(): void }` · `usePrefersReducedMotion(): boolean`
  - `ScoreboardFrame({ title, place, nowMs, footerNote, offline, lastSuccessAtMs, idle, children, zone, banner })` — 무대를 네 칸으로 그린다(스펙 §5·R13): `[data-sb-region="head"]` · `[data-sb-region="body"]`(= `children`) · `[data-sb-region="zone"]`(= 판의 아래 줄 `zone` + 띠 자리) · `[data-sb-region="foot"]`. 띠 자리는 zone 안의 `role="status"` 요소 하나로 늘 마운트돼 있고 `banner`(T8 이 채움, 그 전엔 `null`)를 담는다. `banner` 가 있으면 아래 줄을 감싼 요소에 `aria-hidden="true"`.
  - `type EmptyKind = 'private' | 'unpublished' | 'no_fixtures' | 'no_today' | 'all_done' | 'no_field' | 'loading'` · `emptyStateFor(input: { kind: ScoreboardKind; mode: ScoreboardMode; schedule; entries; todayKst; nowMs; fieldCount: number }): EmptyKind | null`(리그는 `bracketPublished` 를 보지 않고 일정 0건이면 `no_fixtures` — R8) · `ScoreboardEmpty({ kind: EmptyKind; next?: PublicScheduleEntry | null; scoreboardKind: ScoreboardKind; placement?: 'stage' | 'left' })`(리그 `next` 면 「다음 경기 ${round} · 날짜 시각」, `placement: 'left'` 는 C 왼쪽 판 안 — R9) · `ScoreDigits({ home: number; away: number; roll?: { side: 'home' | 'away'; kind: 'up' | 'fix'; key: string } | null })` · `MatchStatusChip({ entry, clock: string | null })`(끝난 경기에 `outcomeLabel` 이 있으면 칩 옆에 그 글자)
  - `ScoreboardPageClient({ tournamentId: string; seed: V1TournamentDetail; params: ScoreboardParams })`

- [ ] **Step 1: 실패 시험**(MSW `setupServer()` 파일마다, `ok()` 봉투 `{ status: 'success', data, timestamp }`, 가짜 시계)

```ts
it('여러 쪽 받기 — 커서를 따라 합치고 5쪽에서 멈춘다', async () => { /* 3쪽 → entries 수 합; 커서를 늘 주는 핸들러 → 요청 정확히 5번 */ });
it('첫 응답은 이벤트 0 · 두 번 연달아 실패하면 주황 안내 · 끊겼다 돌아오면 이벤트 0', async () => {
  /* renderHook: 첫 200 → eventBatch.events []; 503 → 503: frozenAtMs 설정, 화면 '연결이 잠깐 끊겼어요' '마지막 점수 14:08', 판 [data-stale="true"];
     30초 뒤 200(골 1개 포함) → 안내 없음, eventBatch.events [], frozenAtMs null. 비교용: 10초 뒤 200(골 1개) 이면 eventBatch.events 길이 1 */
});
it('바닥 줄: 평소 마지막 성공 시각, 진행 중 점수가 모두 비공개면 안내 한 줄 더', async () => { /* '10초마다 새로 받아요 · 14:08:21'; 모두 unavailable → '진행 중 점수는 경기가 끝나면 나와요' */ });
it('전체 화면 버튼: 지원하면 44px 버튼, 누르면 requestFullscreen, 키보드 포커스면 커서가 숨어도 보임, 지원 안 하면 없음', () => { /* … */ });
it('받기 중 404 는 끊김이 아니라 비공개 안내', async () => { /* '공개된 대회·리그만 볼 수 있어요' */ });
it('할 일이 없으면 60초마다', async () => { /* 모두 ended·official → 10_000 뒤 요청 0, 60_000 뒤 1 */ });
it('화면 켜 두기: 열 때와 다시 보일 때 요청, 없으면 바닥 안내', async () => { /* navigator.wakeLock 스텁(불가피한 브라우저 API) request('screen') 2회; 없음 → '이 브라우저는 화면 켜 두기를 지원하지 않아요 · TV 절전을 꺼 주세요' */ });
it('3초 가만히 있으면 커서·버튼 숨김, 움직이면 보임', () => { /* root data-idle true → mousemove → false */ });
it('빈 상태 문구', async () => { /* bracketPublished:false '대진이 공개되면 여기에 경기가 나와요'; 오늘 없음 '다음 경기 12월 6일 (토) 10:00'; 404 '공개된 대회·리그만 볼 수 있어요' */ });
it('리그 시드면 리그 판이다 — 빈 상태가 아니고 머리 장소는 오늘 경기장', async () => {
  /* makeLeagueDetail + makeLeagueSchedule(오늘 live 1개) → 빈 상태 문구 없음, head 안 '망원 풋살장', '정규 리그' 안내 문구 없음 */
});
it('리그 일정 0건: 경기 일정이 정해지면 여기에 나와요 — 대진이 공개되면은 뜨지 않는다', async () => { /* items [] · bracketPublished true */ });
it('리그 다음 경기 문구에 주차', async () => { /* 오늘 없음, 다음 '4주차' 12-06 10:00 → '다음 경기 4주차 · 12월 6일 (토) 10:00' */ });
it('받기 중 리그가 보류되면(404) 비공개 안내로 바뀌고 마지막 점수를 남기지 않는다', async () => { /* 200(1:0) → 404 → '공개된 대회·리그만 볼 수 있어요', '1' 점수 글자 없음 */ });
it('칸 나누기: 네 칸, 띠 자리(role=status)는 zone 안 하나, banner 가 있으면 아래 줄 aria-hidden', () => {
  /* render(<ScoreboardFrame zone={<p>다음 일정</p>} banner={null} …/>): region 순서 head·body·zone·foot, [role=status] 1개 ⊂ zone, body 안 [role=status] 0;
     banner={<b>골!</b>} → 아래 줄 감싼 요소 aria-hidden 'true' */
});
// page.test.tsx — public-subroute-not-found.test.ts 의 mock 방식
it('대회가 없으면 notFound, 메타는 noindex', async () => { /* fetchPublicV1 null → NEXT_NOT_FOUND; generateMetadata robots { index: false, follow: false } */ });
```

- [ ] **Step 2: 실패 확인** — `./node_modules/.bin/vitest run src/components/scoreboard "src/app/tournaments/[id]/scoreboard"` → FAIL.
- [ ] **Step 3: 구현** — 스펙 §2·§3·§5·§11·§18.3. `page.tsx` 는 `searchParams` 를 받아 `parseScoreboardParams` 로 넘기고(클라이언트 `useSearchParams` Suspense 불필요), 일정은 싣지 않는다. 시드는 대회·리그 같은 `fetchPublicV1('/tournaments/:id')` 이고 종류 분기는 `scoreboardKindOf` 로만. 무대는 `.stage { width: calc(120 * var(--sb-u)); height: calc(67.5 * var(--sb-u)); display: grid; grid-template-rows: var(--sb-head-h) calc(1.5 * var(--sb-u)) minmax(0, 1fr) var(--sb-u) var(--sb-zone-h) var(--sb-foot-h) }`(둘째·넷째 줄은 빈 틈, 본문 = 45.25u, 본문은 `overflow: hidden`) 가운데. zone 은 `position: relative; overflow: hidden`, 띠 자리는 `position: absolute; inset: 0`. 판 흐림은 `[data-stale="true"] { opacity: .55 }`. 경로를 route-chrome 표에 넣지 않는다(셸 없음). 바닥 줄의 「지금」 시각과 마지막 성공 시각은 한국 시각.
- [ ] **Step 4: 통과 확인** — 같은 명령 PASS, `tsc` 0, 패턴 검사 0.
- [ ] **Step 5: 커밋** — 위 Files 전부 pathspec, 메시지 `feat(web): 전광판 데이터 훅·페이지 뼈대`.

### Task 5: C 진행판(대회 대진 · 리그 그날 경기)

**Files:**
- Create: `components/scoreboard/board-c.tsx`, `components/scoreboard/standings-panel.tsx`, `components/scoreboard/bracket-panel.tsx`, `components/scoreboard/matchday-panel.tsx`(리그 그날 경기 쪽)
- Modify: `components/scoreboard/scoreboard-page-client.tsx`(mode `c`), `components/scoreboard/scoreboard.module.css`(C 구역만 — 클래스 접두 `c-`)
- Test: `components/scoreboard/board-c.test.tsx`

**Interfaces:**
- Consumes: T1 `fieldNow`·`upcomingEntries`·`rightPanelPages`·`boardFields`·`sideName`·`isScoreVisible`·`standingTeamKey`·`sideTeamKey`·`formatBoardClock`·`SCOREBOARD_LAYOUT`, T2 `pageAt`, T4 `ScoreDigits`·`MatchStatusChip`·`ScoreboardEmpty`(`placement: 'left'`).
- Produces: `BoardC({ entries, detail, standings, clocks, nowMs, frozenAtMs, endedSeenAtMs, todayKst, focus?: { fixtureId: string; sinceMs: number } | null, startedAtMs: number })` → 본문 · `CNextStrip({ entries, nowMs, todayKst })` → 프레임 `zone`(띠 칸) — `focus` 는 T8 이 「왼쪽을 이 경기로」를 넘기는 자리. 각 경기 칸에 `data-fixture-id`. 오른쪽 판은 `RightPanelPage.kind` 로만 고른다: `standings` → `StandingsPanel`, `bracket` → `BracketPanel`, `matchday` → `MatchdayPanel({ page, nowMs, clocks })`. `BoardC` 안에 `kind === 'regular_league'` 분기를 두지 않는다.

- [ ] **Step 1: 실패 시험**

```ts
it('왼쪽 지금 경기: 팀·점수·시계·진행 막대', () => { /* '후반 12:34', aria-label '2 대 1', '후반 15분 중 12분' */ });
it('진행 중이 둘이면 20초마다 넘기고 1 / 2', () => { /* nowMs startedAt+20_000 → 둘째 경기, '2 / 2' */ });
it('다른 구장 줄과 상태 칩', () => { /* 'B구장' 하프타임, 'C구장' '14:20 시작', 'D구장' '결과 확인 중' */ });
it('오른쪽 판은 15초마다 다음 쪽, 진출선 문구, 경기 중 팀 칩', () => { /* 'A조 순위' → 15_000 뒤 'B조 순위' → '결선 대진'; '2위까지 8강'; 'FC 성수' 행 '경기 중' */ });
it('쪽이 하나면 알약 줄·막대 없음', () => { /* queryByTestId('c-rot') null */ });
it('점수 비공개 경기는 점수 대신 경기 중, 득점자 없음', () => { /* scoreStatus unavailable + scorers 있음 → '경기 중' 글자, '김민수' 없음 */ });
it('다음 일정 세 개 — 띠 칸 줄(CNextStrip)이고 본문 안에는 없다', () => { /* 시각·구장·두 팀, 네 번째 없음; BoardC 렌더 결과 안에 '다음 일정' 없음 */ });
it('다른 구장은 3줄 + 외 N곳', () => { /* 진행 중 구장 6곳(왼쪽 1) → 줄 3개, '외 2곳' */ });
it('몰수로 끝난 경기는 경기 끝 옆에 몰수·기권', () => { /* outcome FORFEIT 3:0 → '몰수·기권' */ });
it('오늘 경기가 없으면 왼쪽 판만 빈 상태, 오른쪽 판은 계속 넘긴다(두 종류)', () => { /* 오늘 0건 → 왼쪽 '오늘은 경기가 없어요', 15_000 뒤 오른쪽 쪽 이름 바뀜 */ });
// ── 리그 C(D4 = B) ──
it('리그 C: 오른쪽은 1부 순위 → 3주차 경기, 결선 대진 없음, 진출선 없음', () => {
  /* makeLeagueDetail + standings 6행 + 오늘 경기 4개 → '1부 순위' → 15_000 뒤 '3주차 경기'; queryByText('결선 대진') null; [data-cut] 없음 */
});
it('리그 그날 경기 쪽: 시각순 한 줄씩 · 구장 · 두 팀 · 점수/칩, 점수 비공개면 경기 중', () => { /* '10:00 망원 풋살장 FC 성수 2 : 1 연남 SC', unavailable → '경기 중' */ });
it('리그 순위표의 경기 중 칩은 teamId 로 맞춘다', () => { /* 리그 행(registrationId 없음) + live 경기 home.teamId 같음 → 그 행 '경기 중' */ });
it('리그 오늘 경기 없음: 왼쪽 빈 상태 + 오른쪽 1부 순위 → 2주차 결과', () => { /* … */ });
it('리그 방식 대회(kind regular_tournament, format league)는 대회 판 — 대진 쪽이 있다', () => { /* makeDetail({ format: 'league' }) + 결선 조 → '결선 대진' 있음 */ });
```

- [ ] **Step 2: 실패 확인** — `./node_modules/.bin/vitest run src/components/scoreboard/board-c.test.tsx` → FAIL.
- [ ] **Step 3: 구현** — 스펙 §6·§18.2 와 목업 `mock/c.html` 의 배치·크기(토큰으로 옮김). 「다음 일정」은 본문이 아니라 `CNextStrip` 으로 띠 칸에(목업과 다름 — R13). `MatchdayPanel` 은 `StandingsPanel` 과 같은 쪽 머리(알약 줄·15초 막대)를 쓴다. 표 숫자는 `tabular-nums`, 득실은 `+2`·`0`·`−2`(U+2212).
- [ ] **Step 4: 통과 확인** — PASS, `tsc` 0, 패턴 검사 0.
- [ ] **Step 5: 커밋** — `feat(web): 전광판 C 진행판(대회 대진·리그 그날 경기)`, Files pathspec.

### Task 6: A 한 구장 · B 구장 격자

**Files:**
- Create: `components/scoreboard/board-a.tsx`, `components/scoreboard/board-b.tsx`
- Modify: `components/scoreboard/scoreboard-page-client.tsx`(mode `a`·`b`), `components/scoreboard/scoreboard.module.css`(접두 `a-`·`b-`)
- Test: `components/scoreboard/board-a.test.tsx`, `components/scoreboard/board-b.test.tsx`

T5 와 파일이 겹치는 곳은 `scoreboard-page-client.tsx` 의 모드 분기 한 줄과 CSS 구역뿐이다 — 병렬로 하면 나중에 들어가는 쪽이 그 두 곳만 합친다.

**Interfaces:**
- Consumes: T1 `resolveField`·`buildFieldList`·`boardFields`·`fieldNow`·`nextMatch`·`bGridLayout`·`competitionFixtureName`·`outcomeLabel`, T2 `pageAt`, T4 조각.
- Produces: `BoardA({ entries, field, fieldNotice, clocks, nowMs, frozenAtMs, endedSeenAtMs, todayKst })` + `ANextStrip({ entries, field, nowMs })`(띠 칸, 다음 두 경기 가로 한 줄 — R13) · `BoardB({ entries, fields, clocks, nowMs, frozenAtMs, endedSeenAtMs, startedAtMs, forcedPage?: number | null })` + `BRecentStrip({ entries, endedSeenAtMs })`(띠 칸)(`forcedPage` 는 T8 이 「그 구장 쪽으로」를 넘기는 자리) · 칸마다 `data-fixture-id`·`data-field-id`. 페이지 클라이언트가 A 에는 `resolveField(buildFieldList(전체))`, B 에는 `boardFields(전체, todayKst)` 를 넘긴다(R5).

- [ ] **Step 1: 실패 시험**

```ts
it('A: 그 구장 경기만, 득점자 줄과 자책 표시, 다음 두 경기는 띠 칸 한 줄', () => { /* '10번 김민수 12′', '(자책)'; 다른 구장 팀 이름 없음; ANextStrip 에 2개, BoardA 본문 안엔 '다음 경기' 없음 */ });
it('A: 진행 중이 없으면 60초 결과 → 곧 시작', () => { /* recent → 결과; 61초 뒤 '곧 시작 14:30' */ });
it('A: 그 구장의 다음 경기가 오늘이 아니면 날짜까지(리그는 주차)', () => { /* 리그 다음 '4주차' 12-06 10:00 → '다음 경기 4주차 · 12월 6일 (토) 10:00' */ });
it('A: 주소의 구장을 못 찾으면 바닥 안내', () => { /* '주소의 구장(Z구장)을 찾지 못해 A구장을 보여 줘요' */ });
it('A: 리그 경기장 이름으로 찾고, 지난주에만 쓴 경기장도 찾는다', () => { /* field='성수 풋살장'(오늘 경기 없음) → notice null, '다음 경기 …' */ });
it('A: 리그 경기 이름은 3주차', () => { /* makeLeagueEntry → 머리 '3주차' */ });
it('B: 구장 5개는 3열', () => { /* grid data-cols '3' */ });
it('B: 7개면 1 / 2 → 15초 뒤 2 / 2', () => { /* … */ });
it('B: 방금 끝난 경기 최근 셋은 띠 칸 줄', () => { /* BRecentStrip 3개, BoardB 본문 안에 없음 */ });
it('B: 오늘 경기가 없는 구장은 칸이 없다(리그 지난주 경기장)', () => { /* boardFields 로 넘긴 1곳 → data-cols '1', '성수 풋살장' 없음 */ });
```

- [ ] **Step 2–4:** `./node_modules/.bin/vitest run src/components/scoreboard/board-a.test.tsx src/components/scoreboard/board-b.test.tsx` FAIL → 스펙 §7·§8·§18.2·목업 a/b 대로 구현(아래 줄은 띠 칸으로) → PASS, `tsc` 0, 패턴 검사 0.
- [ ] **Step 5: 커밋** — `feat(web): 전광판 A·B 모드`.

### Task 7: 자동 순환

**Files:**
- Create: `components/scoreboard/use-auto-rotation.ts`
- Modify: `components/scoreboard/scoreboard-page-client.tsx`(mode `auto`, 바닥 줄 다음 칸 이름)
- Test: `components/scoreboard/use-auto-rotation.test.tsx`

**Interfaces:**
- Consumes: T2 `buildAutoSlots`·`startRotation`·`rotationTick`·`interruptForEvent`·`currentView`, T1 `boardFields`·`bGridLayout`.
- Produces: `useAutoRotation({ enabled: boolean; bPages: number; fieldCount: number; liveFieldIds: readonly (string | null)[]; nowMs: number }): { view: AutoSlot; nextLabel: string; interrupt(event: ScoreboardEvent): void }` — `nextLabel` 은 「진행판」·「구장 전체」·「A구장」(리그는 경기장 이름).

- [ ] **Step 1: 실패 시험**

```ts
it('C 45초 → B → 진행 중 구장 A → C', () => { /* nowMs 0 c, 45_000 b(0), 60_000 a(field-a), 70_000 c; 바닥 '자동 · 다음: 구장 전체' */ });
it('리그 경기일(경기장 1곳): C → 그 경기장 A → C, 구장 전체 칸 없음', () => { /* fieldCount 1, 진행 중 1 → 45_000 a, 55_000 c; '자동 · 다음: 망원 풋살장' */ });
it('진행 중 구장이 바뀌면 다음 바퀴부터 반영', () => { /* 칸 목록은 바퀴 시작에 다시 만든다 */ });
it('interrupt 는 그 구장 A 로 갔다가 끊긴 칸의 다음 칸으로', () => { /* T2 규칙을 훅이 그대로 쓰는지 */ });
```

- [ ] **Step 2–4:** `./node_modules/.bin/vitest run src/components/scoreboard/use-auto-rotation.test.tsx` FAIL → 구현 → PASS, `tsc` 0.
- [ ] **Step 5: 커밋** — `feat(web): 전광판 자동 순환`.

### Task 8: 이벤트 연출(D2 = B)

D2 = B(아래 띠 + 제자리 강조)로 결정됐다. 띠는 T4 프레임의 띠 칸(`[data-sb-region="zone"]`) 안 띠 자리에만 그린다 — 목업에서 본문 위에 떠 있던 띠가 C 왼쪽 판을 4px 덮고 A 「다음 경기」를 잘랐던 것을 칸 구조로 막는다(스펙 §5·R13). 대회·리그 같은 연출이다.

**Files:**
- Create: `components/scoreboard/use-banner-queue.ts`, `components/scoreboard/event-banner.tsx`
- Modify: `components/scoreboard/score-digits.tsx`(굴림), `components/scoreboard/scoreboard-page-client.tsx`(배치 → 줄 → 띠 · 모드별 동작 §10.4), `components/scoreboard/board-{a,b,c}.tsx`·`matchday-panel.tsx`(칸 테두리·「골」·「득점 취소」 칩), `components/scoreboard/scoreboard.module.css`(`sb-` 키프레임 7개 + `@media (prefers-reduced-motion: reduce)` + 띠 자리 `inset: 0`), `test/msw/scoreboard-handlers.ts`(시나리오 순서 핸들러)
- Test: `components/scoreboard/scoreboard-events-ui.test.tsx`

**Interfaces:**
- Consumes: T2 `enqueueEvents`·`advanceQueue`·`eventsForField`·`interruptForEvent`, T4 `useScoreboardData().eventBatch`·`usePrefersReducedMotion`·`ScoreboardFrame` `banner` 슬롯, T5 `focus`·`MatchdayPanel`, T6 `forcedPage`, T7 `interrupt`.
- Produces: `useBannerQueue(batch: { id: number; events: ScoreboardEvent[] }, opts: { fieldOrder; onStart?(event: ScoreboardEvent): void; nowMs: number }): { banner: ScoreboardEvent | null; phase: 'in' | 'hold' | 'out' }`(`out` = 끝나기 240ms 전부터) · `EventBanner({ event, phase, fieldName: string, entry: PublicScheduleEntry | undefined })` — T4 프레임의 `banner` 슬롯으로만 넘긴다(그러면 `role="status"` 띠 자리 안, 띠 칸 안에 그려지고 아래 줄이 `aria-hidden` 이 된다). 띠 요소는 `data-sb-banner` + 종류별 `data-kind`, 크기는 띠 칸을 꽉 채운다(`inset: 0`). 판 쪽 표시: 칸 `data-ring="on"`(2.4초), 숫자 `data-roll="up" | "fix"`, 페이지 루트 `data-motion="full" | "reduced"`.

- [ ] **Step 1: 실패 시험** — MSW 가 요청마다 다음 시나리오 응답을 준다(S0 기준 → S1 …), 가짜 시계 10초씩.

```ts
it('S0 첫 응답에는 띠도 굴림도 없다', async () => { /* role=status 빈 글자, [data-roll] 없음 */ });
it('S1 골: 숫자 굴림·테두리 곧바로, 띠 문구, 8초 뒤 사라짐', async () => {
  /* 10_000 뒤: [data-fixture-id=f1] data-ring 'on', 홈 숫자 data-roll 'up', status '골!' 'FC 성수' '2 : 1' 'A구장 · 10번 김민수 · 후반 12′' */
  /* +7_760 phase 'out', +8_000 status 비어 있음, +2_400 시점 data-ring 없음 */
});
it('S6 골 취소: 띠 없이 득점 취소 칩 6초, 숫자 data-roll fix', async () => { /* … */ });
it('S7 두 구장 동시 골: A구장 띠 → 0.6초 → C구장 띠', async () => { /* … */ });
it('모드 A 는 다른 구장 이벤트를 띄우지 않는다', async () => { /* field=A구장, C구장 골 → status 빈 글자 */ });
it('모드 B 는 다른 쪽 구장이면 띠 동안 그 쪽으로', async () => { /* 7구장, 7번째 구장 골 → '2 / 2' 8초 → '1 / 2' */ });
it('모드 C 는 왼쪽을 골 난 경기로 바꾼다', async () => { /* … */ });
it('모드 auto 는 골에 그 구장 A 로 갔다가 돌아온다', async () => { /* … */ });
it('움직임 줄이기: data-motion reduced, 띠·칩은 같은 시간 나온다', async () => { /* matchMedia 스텁 reduce → 띠 8초, data-ring 2.4초 */ });
it('S12 끊김 회복 뒤 첫 응답은 골이 들어 있어도 띠·굴림 없음', async () => { /* 503 두 번 → 30초 뒤 골 포함 200 → status 빈 글자, [data-roll] 없음, 점수는 새 값 */ });
it('띠는 띠 칸 안 — 본문에는 띠가 없고, 띠 동안 아래 줄은 aria-hidden, 띠가 가면 풀린다', async () => {
  /* 모드 c·a·b 각각 S1 뒤: [data-sb-banner] 의 closest('[data-sb-region]') 가 'zone'; [data-sb-region="body"] 안 [data-sb-banner] 0개;
     아래 줄(CNextStrip/ANextStrip/BRecentStrip) 감싼 요소 aria-hidden 'true' → +8_000 뒤 aria-hidden 없음 */
});
it('리그 S1: 리그 경기의 골도 같은 띠 — 둘째 줄 구장은 경기장 이름, 오른쪽 그날 경기 쪽 점수도 곧바로 굴린다', async () => {
  /* makeLeagueSchedule, C 모드, 오른쪽이 '3주차 경기' 쪽일 때 골 → status '골!' 'FC 성수' '2 : 1' '망원 풋살장 · 10번 김민수 · 후반 12′';
     그날 경기 쪽 그 줄 숫자 data-roll 'up' */
});
it('리그 S2: 경고 띠 4초, 퇴장 띠 6초 — 대회와 같은 길이', async () => { /* … */ });
```

- [ ] **Step 2: 실패 확인** — `./node_modules/.bin/vitest run src/components/scoreboard/scoreboard-events-ui.test.tsx` → FAIL.
- [ ] **Step 3: 구현** — 스펙 §10.3–10.7 값 그대로. 키프레임 이름·길이·곡선은 §10.5 표(`sb-digit-out` 280ms·`sb-digit-in` 420ms `--ease-spring`·`sb-digit-fix` 240ms·`sb-ring` 800ms × 3·`sb-chip-swap` 160ms·`sb-banner-in` 320ms `--ease-out`·`sb-banner-out` 240ms). 굴림은 바뀐 쪽 자리마다 옛 숫자·새 숫자 두 겹을 겹쳐 두고 `roll.key` 가 바뀔 때만 키프레임을 다시 건다(첫 렌더·기준 다시 잡기에는 `roll` 이 `null`). 그날 경기 쪽(`MatchdayPanel`)·B 칸·A·C 왼쪽 모두 같은 `ScoreDigits` 를 쓴다. reduced 면 CSS 가 `animation: none`, 테두리는 같은 타이머로 정적 표시. 띠의 `sb-banner-in` 시작점(`translateY(100%)`)은 띠 칸 `overflow: hidden` 에 잘려 본문 쪽으로 나오지 않는다 — 띠에 `position: fixed` 를 쓰지 않는다.
- [ ] **Step 4: 통과 확인** — PASS, `tsc` 0, 패턴 검사 0(`transition-all` 없음).
- [ ] **Step 5: 커밋** — `feat(web): 전광판 골·카드·구간 연출`.

### Task 9: 공개 대회·리그 화면 입구(D3 = A 고르기 창)

D3 = A 로 결정됐다. 대회와 리그가 같은 공개 상세(`tournament-detail-client.tsx`)를 쓰므로 입구도 한 컴포넌트다(스펙 §12·§18.3).

**Files:**
- Create: `components/scoreboard/scoreboard-entry.tsx`
- Modify: `app/tournaments/[id]/tournament-detail-client.tsx` — 세 곳에 `<ScoreboardEntry tournament={tournament} />` 한 줄씩: ① 모바일 진행 입구 묶음(`tm-tournament-detail-entry`, `BracketEntryCtaButton` 바로 아래 — 그 묶음의 보이는 조건을 그대로 물려받는다) ② 데스크톱 진행 칸 `isEntryLive` 갈래(LIVE 링크 아래) ③ 데스크톱 진행 칸 `closed || (리그 && in_progress)` 갈래(진행 링크 아래). 기존 진행 입구의 문구·목적지·조건은 바꾸지 않는다.
- Test: `components/scoreboard/scoreboard-entry.test.tsx`, 기존 `app/tournaments/[id]/tournament-detail-cta.test.tsx` 에 자리 사례 추가

**Interfaces:**
- Consumes: T3 `scoreboardHref`, T4 `fetchScheduleAllPages`, T1 `activeEntries`·`boardFields`·`nextMatch`·`scoreboardKindOf`, `isBracketPublished`(`lib/bracket-visibility`), `toKstDateString`, 기존 `BottomSheet`(`components/v1-ui/bottom-sheet`), `extractErrorMessage`, `v1Get`(`lib/api-client`).
- Produces: `shouldShowScoreboardEntry(t: V1TournamentDetail): boolean`(대회: `closed`·`in_progress` + 대진 공개 + 예정 시각 있는 대진 · 리그: `in_progress`·`closed` + `leagueFixtures` 중 `status !== 'cancelled' && gameState !== 'CANCELLED'` 하나 이상 — R11) · `entryFieldOptions(entries, nowMs): string[]`(오늘 구장, 없으면 가장 가까운 다음 경기일 구장 — R12) · `ScoreboardEntry({ tournament })`. 구장 목록은 창이 열릴 때만 마운트되는 창 본문 조각이 `fetchScheduleAllPages(v1Get, id)` 로 직접 받는다 — **`useQuery` 를 쓰지 않는다**: 상세 화면 시험(`tournament-detail-cta.test.tsx`)은 QueryClientProvider 없이 렌더하고, 같은 이유로 상세 화면이 이미 수동 받기를 쓴다(`tournament-detail-client.tsx:789-791`). 받기 실패는 `extractErrorMessage(err, '구장을 불러오지 못했어요. 한 구장 화면은 잠시 뒤에 다시 골라 주세요')`.

- [ ] **Step 1: 실패 시험**

```ts
it('보이는 조건 — 대회', () => {
  expect(shouldShowScoreboardEntry(makeDetail())).toBe(true);
  expect(shouldShowScoreboardEntry(makeDetail({ kind: null }))).toBe(true);            // 옛 대회
  expect(shouldShowScoreboardEntry(makeDetail({ format: 'league' }))).toBe(true);      // 리그 방식 대회
  for (const o of [{ status: 'completed' }, { status: 'open' }, { bracketPublishedAt: null, bracketPublishScheduledAt: null }, { fixtures: [] }])
    expect(shouldShowScoreboardEntry(makeDetail(o))).toBe(false);
});
it('보이는 조건 — 리그(대진 공개와 무관, 경기 당일 아니어도)', () => {
  expect(shouldShowScoreboardEntry(makeLeagueDetail())).toBe(true);                    // 다음 주 경기만 있어도
  expect(shouldShowScoreboardEntry(makeLeagueDetail({ bracketPublishedAt: null }))).toBe(true);
  for (const o of [{ status: 'completed' }, { status: 'draft' }, { leagueFixtures: [] }, { leagueFixtures: [cancelledFixture, gameCancelledFixture] }])
    expect(shouldShowScoreboardEntry(makeLeagueDetail(o))).toBe(false);
});
it('고르기 창: 모드·구장·화면색으로 주소를 만들고 연다', async () => { /* 'A 한 구장' + 'B구장' + '라이트' → 링크 href '/tournaments/t1/scoreboard?mode=a&field=B%EA%B5%AC%EC%9E%A5&theme=light', target _blank, rel noopener */ });
it('리그 고르기 창: 구장은 오늘 경기장, 오늘이 없으면 다음 경기일 경기장 — 취소 경기 경기장은 없다', async () => {
  /* MSW 리그 일정: 오늘 없음, 12-06 '망원 풋살장'·'성수 풋살장', 취소 '합정 풋살장' → 옵션 ['망원 풋살장', '성수 풋살장'];
     골라 열면 href '/tournaments/lg1/scoreboard?mode=a&field=%EB%A7%9D%EC%9B%90…' */
});
it('구장 불러오기 실패: 해요체 안내, 한 구장만 막히고 나머지 모드는 연다', async () => { /* 503 → '구장을 불러오지 못했어요' 계열, '한 구장' disabled, '진행판' 열기 href '/tournaments/t1/scoreboard' */ });
it('주소 복사 실패는 해요체로 알린다', async () => { /* navigator.clipboard.writeText reject → '주소를 복사하지 못했어요' 계열 문구 */ });
// tournament-detail-cta.test.tsx 에 추가
it('리그 진행 중: 모바일 진행 입구(진행 중인 리그 보기/일정 보기) 바로 아래에 전광판으로 보기', () => { /* 같은 .tm-tournament-detail-entry 안, BracketEntryCtaButton 다음 형제 */ });
it('리그 데스크톱: 진행 칸 안 진행 링크 아래, 신청 칸(railCTA 신청 갈래)에는 없다', () => { /* … */ });
```

- [ ] **Step 2–4:** `./node_modules/.bin/vitest run src/components/scoreboard/scoreboard-entry.test.tsx "src/app/tournaments/[id]/tournament-detail-cta.test.tsx"` FAIL → 구현 → PASS(기존 상세 CTA 시험도 그대로), `tsc` 0, 패턴 검사 0.
- [ ] **Step 5: 커밋** — `feat(web): 공개 대회·리그 화면에 전광판으로 보기 입구`.

### PR · dev 머지(T1–T9·T11 뒤, T10 앞)

- [ ] `apps/v1_web` 풀스위트 한 번(`./node_modules/.bin/vitest run`), `tsc` 0, `node scripts/v1-pattern-check.mjs` 0, `apps/v1_api` 에서 `./node_modules/.bin/tsc --noEmit -p tsconfig.spec.json` 0(T11), changeset 있음. CI 의 API integration job 이 T11 을 돌린다.
- [ ] `git push -u origin feat/tournament-scoreboard-20261130` → dev 대상 PR(제목·본문 한국어, 본문에 「갤러리·움직임 캡처는 머지 뒤 alpha 에서 채운다 — 로컬 next 금지 규칙」). `gh pr view <N> --repo <owner>/<repo> --json baseRefName` 가 `dev` 인지 확인.
- [ ] Copilot 리뷰 루프(`gh pr edit <N> --repo <owner>/<repo> --add-reviewer "@copilot"`) → 진짜 지적만 고침 → `generated no new comments` 까지. 머지는 3-way(`--merge`), 머지 뒤 메인 트리 `git fetch origin dev -q && git merge --ff-only origin/dev`.

### Task 10: 화면 검증 — alpha 배포본 + 응답 바꿔치기 + 프레임 연속 캡처

로컬 next 서버로 검증하지 않는다(저장소 규칙). 대신 dev 머지 뒤 **alpha 의 실제 빌드**에서, ego-browser 의 CDP 세션으로 일정 응답만
붙잡아 시나리오 응답으로 바꿔 넣는다. 하네스는 저장소에 넣지 않는다: `$QA = teameet-call-20261129/scoreboard/qa`(사용자 캐시 폴더).

**Files:** 저장소 변경 없음(고칠 것이 나오면 새 Task·새 PR). 산출물 `$QA/harness/build-frames.mjs`, `$QA/frames/S*.json`, `$QA/<모드>/<폭>x<높이>-<테마>[-reduced]/<S>/f00.png…`, `$QA/<…>/checks.json`, `$QA/index.html`.

- [ ] **Step 1: 배포 확인** — `gh run list --workflow deploy-alpha.yml --branch dev --limit 1 --json headSha,status,conclusion --repo <owner>/<repo>`, `curl -fsSI https://alpha.teameet.co.kr/landing | grep -i x-teameet-commit`, `git merge-base --is-ancestor <머지 커밋> <배포 SHA>`. 배포 중(502)에는 재지 않는다.
- [ ] **Step 2: 기준 응답** — ① 구장이 둘 이상이고 대진이 공개된 alpha 리허설 대회(프로젝트 메모리의 대회 리허설 기록에서 고른다, 문서·PR 에 id 를 적지 않는다) ② 공개된 진행 중(`in_progress`) 정규 리그 하나(`GET /api/v1/tournaments?kind=regular_league` 목록에서 고른다. 없으면 멈추고 사용자에게 알린다 — 리그를 시작하는 것은 alpha 데이터 쓰기다)의 `GET /api/v1/tournaments/<id>/schedule` 을 커서 끝까지 `curl` 로 한 번씩 받아 `$QA/frames/base.json`·`base-league.json`(여러 쪽은 `items` 를 합친다).
- [ ] **Step 3: 시나리오 만들기** — `build-frames.mjs --base <파일>` 이 기준 응답의 두 경기(f1 = A구장, f3 = C구장)를 고쳐 아래 응답을 만든다. 득점자 이름은 「시험 선수」 같은 가짜 값. B 용으로 구장 7개짜리 묶음(`base7.json`)도 만든다. 리그(`base-league.json`)는 먼저 두 경기의 `scheduledAt` 을 오늘(KST) 10:00 으로 옮기고(전광판은 「오늘」을 일정 응답으로 판단한다) 경기장을 둘로 맞춘다(기준에 경기장이 하나뿐이면 둘째는 「시험 경기장 2」) — 이어서 같은 S0–S12 변환. 경기장 하나짜리 리그 묶음(`base-league-1.json`)도 만든다(자동 순환의 「B 칸 없음」 확인용). 응답 모양은 서버 그대로 두고 값만 바꾼다(리그 `round`·`groupId: null`·`standings` 는 손대지 않는다).

| S | 응답 변화 | 캡처 |
|---|---|---|
| S0 | f1 live 1:1 후반 10:00, f3 live 0:0 전반 5:00 | 1장 — 띠 없음 확인 |
| S1 | f1 홈 골 2:1(득점자 + 후반 12′) | 실시간 12장 + 멈춤 장면(숫자 0·70·140·210·280·350·420ms, 띠 0·80·160·240·320ms) + 7.76초부터 6장(나감) |
| S2 | f3 원정 경고 | 실시간 12장 |
| S3 | f1 홈 경고 누적 퇴장 | 실시간 12장 |
| S4 · S5 | f3 하프타임 · 후반 시작 | 각 3장(0·100·200ms) |
| S6 | f1 골 취소 1:1 | 실시간 12장 |
| S7 | f1·f3 같은 응답에 골 | 실시간 12장 + 8.6초부터 6장(둘째 띠) |
| S8 | f1 종료(`ended`·`pending`) | 실시간 12장 |
| S9 | f1 승부차기 4:3 | 실시간 12장 |
| S10 | f1 결과 확정 | 3장 |
| S11 | 503 두 번 | 둘째 실패 뒤 1장(주황 안내·흐림) |
| S12 | 30초 뒤 회복 + 골 하나 포함 | 실시간 12장 — 띠·굴림 없음 확인 |

- [ ] **Step 4: 한 번의 ego 실행 = 한 조합** — CDP 설정은 실행이 끝나면 풀리므로 조합마다 한 실행 안에서 S0→S12 를 다 돈다.
  - `taskSpace('scoreboard-qa')` 하나를 끝까지 다시 쓴다. 폭: `Emulation.setDeviceMetricsOverride({ width, height, deviceScaleFactor: 1, mobile })` — TV 1920×1080 · 가장 작은 TV 1280×720(`mobile: false`), 저장소 갤러리 폭 390×844(`mobile: true`) · 768×1024 · 1440×900. 폭 설정은 실행이 끝나면 풀리므로 캡처마다 `innerWidth` 를 같이 기록해 파일 이름과 대조한다. 움직임 줄이기: `Emulation.setEmulatedMedia({ features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })`.
  - `Fetch.enable({ patterns: [{ urlPattern: '*/api/v1/tournaments/*/schedule*', requestStage: 'Request' }] })` → `Fetch.requestPaused` 마다 지금 시나리오를 `Fetch.fulfillRequest`(200, `content-type: application/json`, 본문 = base64(`{"status":"success","data":<S>,"timestamp":"…"}`)). S11 은 503 + 오류 봉투. 다른 요청은 `Fetch.continueRequest`.
  - 열 주소: `https://alpha.teameet.co.kr/tournaments/<id>/scoreboard?mode=<c|a|b|auto>[&field=A구장][&theme=light]`.
  - 다음 시나리오로 넘길 때는 값을 바꾸고 **다음 요청이 붙잡혀 채워진 순간**부터 캡처를 시작한다(최대 10초 기다림).
- [ ] **Step 5: 프레임 연속 캡처** — 실시간: `Page.captureScreenshot({ format: 'png' })` 를 200ms 목표로 12번, 장마다 실제 `Date.now()` 를 `frames.json` 에 남긴다. 간격이 한 번이라도 300ms 를 넘으면 그 조합은 `Page.startScreencast({ format: 'png', everyNthFrame: 1 })` 로 다시 받아 200ms 눈금에 가장 가까운 장을 고른다. 멈춤 장면: 채워진 뒤 30ms 에 `document.getAnimations().filter((a) => a.animationName?.includes('_sb-'))`(CSS Modules 가 이름을 `scoreboard_sb-…__해시` 로 바꾸므로 `startsWith('sb-')` 로는 하나도 안 잡힌다) 를 모두 `pause()` 하고 `currentTime` 을 위 시각으로 옮겨 가며 찍은 뒤 `play()`.
- [ ] **Step 6: 계산값 확인(`checks.json`, 육안 대조로 결론 내지 않는다)** — 띠 `getComputedStyle` 배경·글자 → 대비(골 ≥ 5.4, 퇴장 ≥ 6.5, 경고·종료 ≥ 4.5), 1920 에서 A 점수 글자 336px · C 208px · B 128px, 1280 에서 가장 작은 글자 ≥ 12px, `_sb-` 를 포함하는 애니메이션 이름(소스 이름은 `sb-…`)·길이가 §10.5 표와 같은지, reduced 에서 그런 애니메이션 0개, S0·S12 에서 `[role=status]` 빈 글자, S11 에서 판 `opacity` 0.55, 가로 스크롤 0.
  - **띠 칸(D2-B 겹침 고침, R13)** — 띠가 보이는 모든 프레임(들어오는 중·나가는 중 멈춤 장면 포함)에서: `[data-sb-banner]` rect ⊂ `[data-sb-region="zone"]` rect(1px 허용), 띠 rect 와 `[data-sb-region="body"]` rect 의 교차 넓이 0, 본문·띠 칸 `scrollHeight ≤ clientHeight` 이고 `scrollWidth ≤ clientWidth`(C 왼쪽 판·A 본문·B 칸 하나하나도), 띠 동안 아래 줄 `aria-hidden="true"` · 띠 뒤 풀림. 모든 폭(1920·1280·1440·768·390)에서.
  - **리그 판** — 「결선 대진」 글자 0, 오른쪽 쪽 제목이 `순위`·`주차 경기`(또는 `주차 결과`) 로만 이뤄짐, 진출선 요소 0, 머리 장소 알약 = 오늘 경기장(둘이면 「경기장 2곳」), 「대진이 공개되면」 글자 0, 순위표의 경기 중 팀 칩이 live 경기 두 팀 수와 같음, 띠 둘째 줄 구장 = 경기장 이름. 자동 순환(`base-league-1.json`)에서 「구장 전체」 칸이 한 번도 안 나옴.
- [ ] **Step 7: 조합표**
  - 대회 C: S0–S12 × (1920·1280) × (다크·라이트). B(`base7.json`): S0·S7 + 쪽 넘김 × 1920·1280 다크. A(`field=A구장`): S0·S1·S6 + C구장 골 무시 × 1920 다크·라이트. auto: S0·S1(1초 간격 15장 — A 로 갔다가 돌아오는지).
  - 리그 C(`base-league.json`): S0·S1·S2·S3·S6·S7·S8·S11·S12 × 1920 다크·라이트 + 1280 다크. 리그 A(`field=<경기장 이름>`): S0·S1 × 1920 다크. 리그 auto(`base-league-1.json`): S0·S1(1초 간격 15장 — C → 그 경기장 A → C).
  - **골·카드 순간은 폭마다**: 대회 C·리그 C × 390·768·1440 × 다크 — S0 1장, S1(골) 실시간 12장 + 멈춤 장면(숫자 0·140·280·420ms, 띠 0·160·320ms, 나감 7.76·7.88·8.0초), S2(경고) 실시간 12장, S3(퇴장) 실시간 12장. **TV 한 장**: 1920×1080 다크에서 S1 띠가 머무는 순간(채워진 뒤 1.0초) 대회·리그 각 1장을 갤러리 맨 위에 둔다.
  - reduced: 대회 C·A, 리그 C 의 S1·S6 × 1920 다크.
- [ ] **Step 8: 필름 띠 페이지** — `$QA/index.html`: 시나리오마다 한 줄, 장마다 실제 ms 표시, 멈춤 장면은 따로 한 줄, `checks.json` 의 실패는 빨간 글자 + 「실패」. 인라인 스크립트는 `node -e "new Function(…)"` 로 문법 확인. `open $QA/index.html` 로 사용자에게 띄우고 요약을 채팅에 싣는다.
- [ ] **Step 9: 실제 데이터 리허설** — alpha 에서 경기를 진행 상태로 만드는 것은 데이터 쓰기라 **사용자 직접 승인 뒤에만**(운영자 경로 `start → 골 → end-period → start-period → end`, CLAUDE.md 「Alpha 실측 검증 §3」). 승인되면 바꿔치기 없이 C·A 를 열어 S1 처럼 12장. 승인이 없으면 끝난 경기만으로 C·B 화면을 찍고 그렇게 적는다.
- [ ] **Step 10: 갤러리·승인** — 전광판 대회·리그(TV 1920 한 장 + 1280 + 저장소 규칙의 390·768·1440)와 공개 상세 입구 대회·리그(390·768·1440 — 모바일 진행 입구 아래 줄·데스크톱 진행 칸·고르기 창 열린 모습, 머지 전 캡처가 before)를 PR 에 SHA 고정 raw URL 갤러리로 단다(운영 id 금지). 배포 전 승인 페이지(고치기 전·후 · 항목별 「승인 / 수정 요청 / 이번 배포에서 빼기」 · 결과 복사)를 로컬로 `open`. main 승격은 사용자만 한다.
- [ ] **Step 11: 정리** — `await task.finish({ keep: [] })`, 띄운 프로세스 없음 확인. alpha 가 403(과한 요청)을 주면 1분 쉬고 그 조합만 다시.

### Task 11: 리그 공개 일정·상세의 비공개·보류·삭제 404 계약 시험(API 시험만)

서버 변경은 없다(스펙 §19 R1·R14). 리그 전광판이 기대는 경계 — 보류·삭제·비공개 리그는 `GET /tournaments/:id/schedule`·`GET /tournaments/:id` 가 404 — 를 지금은 목 기반 단위 시험(`public-league-schedule.spec.ts:162`)만 본다. e9fb06d76 의 대조군 통합 시험 묶음에 한 건을 더해 실제 DB 로 묶는다. 이미 맞는 동작을 고정하는 시험이라 「먼저 실패」 단계가 없다 — 대조군(공개 리그 200 + 그 경기가 실림)이 같은 시험 안에 있어 vacuous 하지 않다.

**Files:**
- Modify: `apps/v1_api/test/common/competition-visibility.integration-spec.ts`(`it` 하나, 기존 `KEYS`·`competitionOf`·`played`·`current`·`get` 재사용)

**Interfaces:**
- Consumes: 같은 파일의 시드(`leagueLive`·`leagueDeleted`·`leagueHeld`·`leaguePrivate`).
- Produces: 없음(시험만). changeset 불필요(`test/` 는 정책 제외).

- [ ] **Step 1: 시험 쓰기**

```ts
it('공개 일정·상세(GET /tournaments/:id/schedule, /tournaments/:id): 보류·삭제·비공개 리그는 404, 공개 리그는 200 이고 그 경기가 실린다', async () => {
  for (const key of ['leagueLive', 'leagueDeleted', 'leagueHeld', 'leaguePrivate'] as const) {
    const id = competitionOf[key].leagueId!;
    const expected = key === 'leagueLive' ? 200 : 404;
    expect([key, (await get(`/tournaments/${id}/schedule?limit=100`)).status]).toEqual([key, expected]);
    expect([key, (await get(`/tournaments/${id}`)).status]).toEqual([key, expected]);
  }
  const data = (await get(`/tournaments/${competitionOf.leagueLive.leagueId}/schedule?limit=100`).expect(200)).body.data;
  expect(data).toMatchObject({ bracketPublished: true, unscheduled: [] });
  expect(data.items.map((item: { fixtureId: string }) => item.fixtureId)).toEqual(
    expect.arrayContaining([played.leagueLive.teamMatchId, current.leagueLive.teamMatchId]));
});
```

- [ ] **Step 2: 컴파일 확인** — `apps/v1_api` 에서 `./node_modules/.bin/tsc --noEmit -p tsconfig.spec.json`(= `lint` 스크립트의 시험 포함 `tsc`, worktree 엔 `apps/v1_api/node_modules` 도 메인 트리 것을 심링크) 0. 통합 스펙은 `DATABASE_URL` 이 있는 CI 에서만 돈다 — 로컬에서 띄우지 않는다. 통과는 PR 의 integration job 으로 본다. red 면 「낡은 시험」으로 읽지 말고 어느 key 가 어긋났는지부터 본다.
- [ ] **Step 3: 커밋**

```bash
git commit -m "test(api): 리그 공개 일정·상세의 비공개·보류·삭제 404 계약" -- apps/v1_api/test/common/competition-visibility.integration-spec.ts
```

## 스펙 대응

§2 → T3·T4·T6 · §3 → T4 · §4 → T2·T5 · §5 → T3·T4·T8 · §6 → T5 · §7·§8 → T6 · §9 → T7 · §10 → T2·T8·T10 · §11 → T4 · §12 → T9 · §13 → T3 · §14 → T4·T8 · §15 → T10 · §16 → T0 · §18 → T1·T4·T5·T6·T7·T8·T9·T10·T11 · §19(R1–R19) → R1·R14 T11 · R2·R4·R6·R7·R16·R19 T1 · R3 T1·T5 · R5 T1·T6 · R8 T4 · R9 T4·T5 · R10 T2·T7 · R11·R12 T9 · R13 T3·T4·T8·T10 · R15 T5 · R17 T6 · R18 범위 밖.
