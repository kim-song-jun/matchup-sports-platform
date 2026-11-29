# 대회 전광판 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 공개 주소 `/tournaments/<id>/scoreboard` 에 TV 용 대회 전광판(C 진행판 기본 · A 한 구장 · B 격자 · 자동 순환)을 만들고, 골·카드·구간·종료·승부차기를 응답 차이로 감지해 숫자 굴림 + 아래 띠로 알린다.

**Architecture:** 새 API 없이 공개 일정(`GET /tournaments/:id/schedule`, 10초)과 대회 상세(`GET /tournaments/:id`, 30초)만 받는다. 판단은 전부 순수 함수(`components/scoreboard/*-model|clock|events|rotation.ts`)에 두고, 훅이 받기·시계·띠 줄·순환 타이머를, 화면 조각이 그리기만 한다. 움직임은 `sb-` 이름의 CSS 키프레임뿐이라 alpha 에서 CDP 로 멈춰 돌려 볼 수 있다.

**Tech Stack:** Next.js 16 App Router · React 19 · TanStack Query 5 · CSS Module + `globals.css` 토큰 · Vitest + jsdom + Testing Library + MSW(`msw/node` `setupServer`) · ego-browser(alpha 검증).

**Spec:** `docs/superpowers/specs/2026-11-30-tournament-scoreboard-design.md` — 계획은 이 문서의 절 번호(§)로 값을 가리킨다. 실행자는 둘 다 읽는다.

## Global Constraints

- 작업 위치: 이 worktree(`feat/tournament-scoreboard-20261130`, `origin/dev` 기준). 메인 트리에서 작업하지 않는다. worktree 에 `node_modules` 가 없으면 메인 트리 것을 심링크(`apps/v1_web/node_modules`, 루트 `node_modules`) — lockfile 과 어긋나면 멈추고 알린다.
- 시험·검사 명령(`apps/v1_web` 에서): `./node_modules/.bin/vitest run <경로>` · `./node_modules/.bin/tsc --noEmit -p tsconfig.json` · `node scripts/v1-pattern-check.mjs`. 풀스위트는 PR 직전 한 번.
- **로컬 next 서버(`next dev/start/build`)로 화면을 검증하지 않는다** — 화면·움직임 검증은 dev 머지 뒤 alpha(T10). `pkill`·`killall`·패턴으로 찾은 PID kill 금지, `.env*` 읽기 금지, `prisma generate` 금지.
- 커밋: 내 파일만 `git commit -m "<한국어>" -- <경로…>` → `git show --stat HEAD` 로 확인. 메시지 끝 줄 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. `git stash`·`add -A`·`commit -a`·`reset --hard` 금지.
- 용어: 구장(「필드·경기장·코트」 금지) · 홈·원정 · 전반·후반·단판(보이는 글자에 「피리어드」를 새로 쓰지 않는다 — 기존 `periodPrefix` 결과는 그대로) · 결과 확정. 문구는 해요체(칩·띠 머리말 「골!」·「퇴장」 같은 이름표는 예외).
- 값: 시간 상수는 모두 `components/scoreboard/scoreboard-constants.ts` 의 `SCOREBOARD_TIMING` 하나(§16 제안값 그대로). 크기·색은 §13 토큰만, `text-[Npx]`·`fontSize: N`·px 간격·radius 리터럴 금지(패턴 검사), `transition-all` 금지.
- 공개 정책(§4): `scoreStatus` 가 `live`·`pending`·`official` 이 아닌 경기의 `scorers`·`cards` 는 그리지도 이벤트로 쓰지도 않는다.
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
5. **하루 100경기 넘는 대회** — 쪽을 이어 받아 전부 그리고, 서버가 커서를 계속 줘도 5쪽에서 멈춘다. 시험: T4 `여러 쪽 받기`.

## 결정 게이트(T0 에서 받는다 — 받기 전 해당 Task 착수 금지)

| 게이트 | 막는 Task | 기본(추천) |
|---|---|---|
| D1 이벤트 감지 근거 | T2 | A 숫자 증가로 거른 차이 비교 — B 면 T2 앞에 서버 Task(일정 `scorers`·`cards` 에 `eventId`) 추가, 장부 키만 바뀜 |
| D2 골 알림 모양(3안) | T8 | B 아래 띠 + 제자리 강조 |
| D3 입구 동작(3안) | T9 | A 고르기 창 |
| D4 정규 리그 | T4 의 빈 상태 하나 | A 정규 대회만 |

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
| `components/scoreboard/scoreboard-frame.tsx` · `scoreboard-empty.tsx` · `score-digits.tsx` · `match-status-chip.tsx` | 무대·머리·바닥·끊김 안내·빈 상태·숫자·칩 | T4 |
| `components/scoreboard/scoreboard-page-client.tsx` (+test) · `scoreboard.module.css` | 모드 고르기·조립 | T4(뼈대) · T5–T8 |
| `app/tournaments/[id]/scoreboard/page.tsx` · `not-found.tsx` (+test) | 라우트·메타·404 | T4 |
| `components/scoreboard/board-c.tsx` · `standings-panel.tsx` · `bracket-panel.tsx` (+test) | C 진행판 | T5 |
| `components/scoreboard/board-a.tsx` · `board-b.tsx` (+test) | A·B | T6 |
| `components/scoreboard/use-auto-rotation.ts` (+test) | 자동 순환 타이머 | T7 |
| `components/scoreboard/use-banner-queue.ts` · `event-banner.tsx` (+test) | 띠 줄 타이머·띠 | T8 |
| `app/tournaments/[id]/tournament-detail-client.tsx` · `components/scoreboard/scoreboard-entry.tsx` (+test) | 입구 링크(D3) | T9 |

순서·병렬: **T0 ∥ T1 ∥ T3** → T2(T1 뒤) · T4(T1·T2·T3 뒤) → **T5 ∥ T6 ∥ T9**(T9 는 T1·T3·D3 뒤면 언제든) → T7(T2·T5·T6 뒤) → T8(T2·T5·T6·T7·D2 뒤) → PR·dev 머지 → T10.

---

### Task 0: 결정 받기(D1–D4) — 코드 없음

**Files:** 저장소 밖 `teameet-call-20261129/scoreboard/decide2/index.html`(+ `d2-{a,b,c}.html`, `d3-{a,b,c}.html`, `frames/`)

- [ ] **Step 1:** D2 목업 3장 — `mock/c.html`·`b.html` 위에 골 알림 A(제자리만)·B(아래 띠, §10.5 값)·C(전체 화면 3초)를 실제 토큰으로 얹는다. 키프레임은 §10.5 이름·길이 그대로 CSS 로.
- [ ] **Step 2:** ego-browser 로 각 목업 1920×1080 다크에서 200ms 간격 12장(+ 라이트 1장, 움직임 줄이기 1장) 캡처, 안마다 필름 띠로 붙인다.
- [ ] **Step 3:** D3 목업 3장 — 공개 대회 상세(390·1440) 실제 화면 캡처 위에 A 고르기 창 · B 바로 열기 + 전광판 마우스 메뉴 · C 링크만. 기존 `BottomSheet`·`InlineChevronLink` 재사용 여부를 안마다 적는다.
- [ ] **Step 4:** D1·D4 는 스펙 §16 표 그대로 글로. 한 장에 D1–D4(안마다 장단점·작업 규모·추천) + 선택 control + 「결과 복사」. `node -e "new Function(<인라인 스크립트>)"` 로 문법 확인 후 `open`.
- [ ] **Step 5:** 사용자가 복사해 준 결과를 스펙 §16 표의 「추천」 칸 옆에 「결정」으로 적고 커밋.

```bash
git commit -m "docs: 전광판 결정 D1–D4 기록" -- docs/superpowers/specs/2026-11-30-tournament-scoreboard-design.md
```

### Task 1: 모델·시계 순수 함수 + 시험 데이터 공장

**Files:**
- Create: `components/scoreboard/scoreboard-constants.ts`, `components/scoreboard/scoreboard-model.ts`, `components/scoreboard/scoreboard-clock.ts`, `test/msw/scoreboard-fixtures.ts`
- Test: `components/scoreboard/scoreboard-model.test.ts`, `components/scoreboard/scoreboard-clock.test.ts`

**Interfaces:**
- Consumes: `PublicScheduleEntry`·`PublicStandingRow`·`PublicGameClock`(`components/public-game-records/types`), `V1TournamentDetail`(`types/api`), `toKstDateString`(`lib/kst-calendar`), `isKnockoutPhase`·`tournamentRoundLabel`(`lib/tournament-round-label`), `periodPrefix`·`formatElapsedClock`(`components/public-game-records/format`).
- Produces:
  - `SCOREBOARD_TIMING`(§16 값: `resultHoldMs 60_000`, `cRightPageMs 15_000`, `cLeftLiveMs 20_000`, `bPageMs 15_000`, `autoCMs 45_000`, `autoBPageMs 15_000`, `autoAMs 10_000`, `bannerMs {goal 8_000, red 6_000, ended 6_000, shootout 6_000, yellow 4_000}`, `bannerGapMs 600`, `maxWaitMs {goal 40_000, other 20_000}`, `offlineAfterFailures 2`, `rebaselineGapMs 25_000`, `livePollMs 10_000`(=`PUBLIC_LIVE_POLL_INTERVAL_MS`), `slowPollMs 60_000`, `detailPollMs 30_000`, `cursorIdleMs 3_000`, `clockBackwardToleranceMs 2_000`, `autoInterruptExtraMs 2_000`, `autoMaxConsecutiveJumps 3`, `schedulePageLimit 100`, `scheduleMaxPages 5`)
  - `interface ScoreboardField { id: string | null; name: string }` · `UNASSIGNED_FIELD_NAME = '구장 미정'`
  - `buildFieldList(entries): ScoreboardField[]` · `resolveField(fields, param: string | null): { field: ScoreboardField | null; notice: string | null }`
  - `interface FieldNow { field; live: PublicScheduleEntry[]; recent: PublicScheduleEntry | null; next: PublicScheduleEntry[] }` · `fieldNow(entries, field, ctx: { nowMs: number; endedSeenAtMs: ReadonlyMap<string, number> }): FieldNow`
  - `todayEntries(entries, todayKst: string)` · `upcomingEntries(entries, nowMs, todayKst, limit)` · `nextMatchAt(entries, todayKst): string | null` · `hasPendingWork(entries, todayKst): boolean`
  - `sideName(entry, side: 'home' | 'away'): string`(팀 이름 → 자리 이름 → 「미정」) · `isScoreVisible(entry): boolean`(`scoreStatus` ∈ live·pending·official)
  - `type RightPanelPage = { kind: 'standings'; groupId: string; title: string; rows: PublicStandingRow[]; cutAfter: number | null; cutLabel: string | null } | { kind: 'bracket'; title: string; columns: BracketColumn[] }` · `BracketColumn { groupId; title; matches: BracketMatch[] }` · `BracketMatch { fixtureId; home: string; away: string; score: { home: number; away: number } | null; penalties: { home: number; away: number } | null; state: 'scheduled' | 'live' | 'ended'; winner: 'home' | 'away' | null }` · `rightPanelPages(detail, input: { standings: readonly PublicStandingRow[]; entriesById: ReadonlyMap<string, PublicScheduleEntry> }): RightPanelPage[]`
  - `bGridLayout(fieldCount): { cols: number; rows: number; perPage: number; pages: number }`
  - `interface ClockAnchor { periodNumber; elapsedMs; isPaused; anchoredAtMs }` · `anchorClock(prev: ClockAnchor | null, clock: PublicGameClock | null, receivedAtMs: number): ClockAnchor | null` · `shownElapsedMs(anchor, nowMs, frozenAtMs: number | null): number` · `formatBoardClock(anchor, nowMs, frozenAtMs, periodCount?: number | null): string`
  - fixtures: `makeEntry(overrides?: Partial<PublicScheduleEntry>): PublicScheduleEntry`(기본: live·`scoreStatus 'live'`·0:0·`fieldId 'field-a'`·`fieldName 'A구장'`), `makeScorer(o)`, `makeCard(o)`, `makeSchedule(entries, o?)`(`PublicTournamentScheduleResponse`), `makeDetail(o?)`(`V1TournamentDetail`, `kind 'regular_tournament'`, `status 'in_progress'`, 게시된 대진)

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
- [ ] **Step 3: 구현** — 위 시그니처대로. 정렬은 `localeCompare(b, 'ko', { numeric: true })`. 진출선 이름은 `advanceCount` + 가장 작은 `sortOrder` 의 결선 조 `tournamentRoundLabel(phase)`, 결선 조가 없으면 「2위까지 진출」. 대진 쪽은 결선 조(`isKnockoutPhase(group.phase)`)를 `sortOrder` 순 칸으로, 4칸 넘으면 쪽을 나눈다(제목 「결선 대진」, 둘째부터 「결선 대진 2」).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `tsc` 0.
- [ ] **Step 5: 커밋**

```bash
git commit -m "feat(web): 전광판 모델·시계 순수 함수" -- apps/v1_web/src/components/scoreboard/scoreboard-constants.ts apps/v1_web/src/components/scoreboard/scoreboard-model.ts apps/v1_web/src/components/scoreboard/scoreboard-model.test.ts apps/v1_web/src/components/scoreboard/scoreboard-clock.ts apps/v1_web/src/components/scoreboard/scoreboard-clock.test.ts apps/v1_web/src/test/msw/scoreboard-fixtures.ts
```

### Task 2: 이벤트 감지 · 띠 줄 · 자동 순환(순수 함수)

D1 이 A 일 때의 계획이다(B 면 이 Task 앞에 서버 Task 를 넣고, 아래 키의 `득점자 키`·`카드 키` 자리를 `eventId` 로 바꾼다).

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
  - `type AutoSlot = { mode: 'c'; ms: number } | { mode: 'b'; page: number; ms: number } | { mode: 'a'; fieldId: string | null; ms: number }` · `buildAutoSlots(input: { bPages: number; liveFieldIds: readonly (string | null)[] }): AutoSlot[]`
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
  expect(buildAutoSlots({ bPages: 2, liveFieldIds: ['field-a', 'field-c'] })).toEqual([
    { mode: 'c', ms: 45_000 }, { mode: 'b', page: 0, ms: 15_000 }, { mode: 'b', page: 1, ms: 15_000 },
    { mode: 'a', fieldId: 'field-a', ms: 10_000 }, { mode: 'a', fieldId: 'field-c', ms: 10_000 }]);
  expect(buildAutoSlots({ bPages: 1, liveFieldIds: [] }).map((s) => s.mode)).toEqual(['c', 'b']);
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
- Create: `lib/scoreboard-route.ts`, `.changeset/tournament-scoreboard.md`(`"v1_web": minor`, 한국어 한 문단)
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
it('경로 판정', () => {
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
  - `globals.css`: §13 표 그대로(`--sb-u` 와 크기 단계는 `:root`, `--sb-muted-on-soft` 는 `:root`·`:root.dark` 둘 다). 블록 머리 주석 2줄: 「전광판 전용 — DESIGN.md §11 예외. 다른 화면에서 쓰지 않는다」.
  - `DESIGN.md`: §11 「큰 숫자가 허용되는 곳」에 전광판 한 줄 + 이유, §16 에 「전광판 이벤트 모션」 소절(스펙 §10.5 표 · §10.6).
- [ ] **Step 4: 통과 확인** — 같은 명령 PASS, `tsc` 0, `node scripts/v1-pattern-check.mjs` 0(미정의 토큰 없음).
- [ ] **Step 5: 커밋**

```bash
git commit -m "feat(web): 전광판 주소·첫 페인트 다크·팝업 제외·전용 토큰" -- apps/v1_web/src/lib/scoreboard-route.ts apps/v1_web/src/lib/scoreboard-route.test.ts apps/v1_web/src/lib/theme.ts apps/v1_web/src/lib/theme-init-script.test.ts apps/v1_web/src/components/providers/theme-provider.tsx apps/v1_web/src/components/providers/theme-provider-forced.test.tsx apps/v1_web/src/components/popups/global-popup.tsx apps/v1_web/src/components/popups/global-popup.test.tsx apps/v1_web/src/components/app-promotion apps/v1_web/src/app/globals.css DESIGN.md .changeset/tournament-scoreboard.md
```

### Task 4: 데이터 훅 · 페이지 뼈대(라우트 · 늘 켜 두기 · 연결 안내 · 빈 상태)

**Files:**
- Create: `components/scoreboard/use-scoreboard-data.ts`, `components/scoreboard/use-board-env.ts`, `components/scoreboard/scoreboard-frame.tsx`, `components/scoreboard/scoreboard-empty.tsx`, `components/scoreboard/score-digits.tsx`(이 Task 에서는 정적 — 굴림은 T8), `components/scoreboard/match-status-chip.tsx`, `components/scoreboard/scoreboard-page-client.tsx`, `components/scoreboard/scoreboard.module.css`, `app/tournaments/[id]/scoreboard/page.tsx`, `app/tournaments/[id]/scoreboard/not-found.tsx`, `test/msw/scoreboard-handlers.ts`
- Test: `components/scoreboard/use-scoreboard-data.test.tsx`, `components/scoreboard/use-board-env.test.tsx`, `components/scoreboard/scoreboard-page-client.test.tsx`, `app/tournaments/[id]/scoreboard/page.test.tsx`

**Interfaces:**
- Consumes: T1 전부, T2 `diffSnapshots`·`BoardSnapshot`, T3 `ScoreboardParams`·`useForcedTheme`, `useV1DataSource`, `V1ApiError`, `fetchPublicV1`·`buildNoIndexMetadata`(`lib/seo`), `formatKstTime`·`formatTournamentDateMedium`(`lib/date-utils`), `competitionFixtureName`.
- Produces:
  - `fetchScheduleAllPages(get: <T>(path: string, params?: object) => Promise<T>, tournamentId: string): Promise<{ tournamentTitle: string; bracketPublished: boolean; entries: PublicScheduleEntry[]; standings: PublicStandingRow[] }>`(limit 100, `nextCursor` 따라 최대 5쪽, `items`+`unscheduled` 를 `fixtureId` 로 중복 제거)
  - `useScoreboardData(tournamentId: string, seed: V1TournamentDetail): ScoreboardData` — `{ status: 'loading' | 'ready' | 'not_found'; detail; schedule: Awaited<ReturnType<typeof fetchScheduleAllPages>> | null; lastSuccessAtMs: number | null; consecutiveFailures: number; offline: boolean; eventBatch: { id: number; events: ScoreboardEvent[] }; endedSeenAtMs: ReadonlyMap<string, number>; clocks: ReadonlyMap<string, ClockAnchor> }`. 쿼리 키 `['scoreboard', 'schedule', id]`·`['scoreboard', 'detail', id]`, `retry: false`, `refetchIntervalInBackground: true`, 일정 주기 `hasPendingWork ? livePollMs : slowPollMs`, 상세 주기 `detailPollMs`(첫 값은 `seed`). 끊김 동안의 시계 멈춤 시각은 `frozenAtMs: number | null`(두 번째 실패 시각, 회복하면 `null`)로 함께 돌려준다. 실패 수는 `errorUpdatedAt` 이 바뀔 때 +1, `dataUpdatedAt` 이 바뀔 때 0. `diffSnapshots` 는 `dataUpdatedAt` 마다 한 번(처리한 시각을 ref 로 막아 StrictMode 두 번 실행에도 한 번).
  - `useNow(ms): number` · `useKeepAwake(): 'active' | 'unsupported' | 'denied'` · `useIdleCursor(ms): boolean` · `useFullscreen(): { supported: boolean; active: boolean; toggle(): void }` · `usePrefersReducedMotion(): boolean`
  - `ScoreboardFrame({ title, place, nowMs, footerNote, offline, lastSuccessAtMs, idle, children })` · `ScoreboardEmpty({ kind: 'private' | 'league' | 'unpublished' | 'no_today' | 'all_done' | 'no_field' | 'loading'; nextAt?: string | null })` · `ScoreDigits({ home: number; away: number; roll?: { side: 'home' | 'away'; kind: 'up' | 'fix'; key: string } | null })` · `MatchStatusChip({ entry, clock: string | null })`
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
it('받기 중 404 는 끊김이 아니라 비공개 안내', async () => { /* '공개된 대회만 볼 수 있어요' */ });
it('할 일이 없으면 60초마다', async () => { /* 모두 ended·official → 10_000 뒤 요청 0, 60_000 뒤 1 */ });
it('화면 켜 두기: 열 때와 다시 보일 때 요청, 없으면 바닥 안내', async () => { /* navigator.wakeLock 스텁(불가피한 브라우저 API) request('screen') 2회; 없음 → '이 브라우저는 화면 켜 두기를 지원하지 않아요 · TV 절전을 꺼 주세요' */ });
it('3초 가만히 있으면 커서·버튼 숨김, 움직이면 보임', () => { /* root data-idle true → mousemove → false */ });
it('빈 상태 문구', async () => { /* bracketPublished:false '대진이 공개되면 여기에 경기가 나와요'; 오늘 없음 '다음 경기 12월 6일 (토) 10:00'; regular_league '정규 리그는 아직 전광판을 지원하지 않아요' */ });
// page.test.tsx — public-subroute-not-found.test.ts 의 mock 방식
it('대회가 없으면 notFound, 메타는 noindex', async () => { /* fetchPublicV1 null → NEXT_NOT_FOUND; generateMetadata robots { index: false, follow: false } */ });
```

- [ ] **Step 2: 실패 확인** — `./node_modules/.bin/vitest run src/components/scoreboard "src/app/tournaments/[id]/scoreboard"` → FAIL.
- [ ] **Step 3: 구현** — 스펙 §2·§3·§5·§11. `page.tsx` 는 `searchParams` 를 받아 `parseScoreboardParams` 로 넘기고(클라이언트 `useSearchParams` Suspense 불필요), 일정은 싣지 않는다. 무대는 `.stage { width: calc(120 * var(--sb-u)); height: calc(67.5 * var(--sb-u)) }` 가운데. 판 흐림은 `[data-stale="true"] { opacity: .55 }`. 경로를 route-chrome 표에 넣지 않는다(셸 없음). 바닥 줄의 「지금」 시각과 마지막 성공 시각은 한국 시각.
- [ ] **Step 4: 통과 확인** — 같은 명령 PASS, `tsc` 0, 패턴 검사 0.
- [ ] **Step 5: 커밋** — 위 Files 전부 pathspec, 메시지 `feat(web): 전광판 데이터 훅·페이지 뼈대`.

### Task 5: C 진행판

**Files:**
- Create: `components/scoreboard/board-c.tsx`, `components/scoreboard/standings-panel.tsx`, `components/scoreboard/bracket-panel.tsx`
- Modify: `components/scoreboard/scoreboard-page-client.tsx`(mode `c`), `components/scoreboard/scoreboard.module.css`(C 구역만 — 클래스 접두 `c-`)
- Test: `components/scoreboard/board-c.test.tsx`

**Interfaces:**
- Consumes: T1 `fieldNow`·`upcomingEntries`·`rightPanelPages`·`sideName`·`isScoreVisible`·`formatBoardClock`, T2 `pageAt`, T4 `ScoreDigits`·`MatchStatusChip`.
- Produces: `BoardC({ entries, detail, standings, clocks, nowMs, frozenAtMs, endedSeenAtMs, focus?: { fixtureId: string; sinceMs: number } | null, startedAtMs: number })` — `focus` 는 T8 이 「왼쪽을 이 경기로」를 넘기는 자리. 각 경기 칸에 `data-fixture-id`.

- [ ] **Step 1: 실패 시험**

```ts
it('왼쪽 지금 경기: 팀·점수·시계·진행 막대', () => { /* '후반 12:34', aria-label '2 대 1', '후반 15분 중 12분' */ });
it('진행 중이 둘이면 20초마다 넘기고 1 / 2', () => { /* nowMs startedAt+20_000 → 둘째 경기, '2 / 2' */ });
it('다른 구장 줄과 상태 칩', () => { /* 'B구장' 하프타임, 'C구장' '14:20 시작', 'D구장' '결과 확인 중' */ });
it('오른쪽 판은 15초마다 다음 쪽, 진출선 문구, 경기 중 팀 칩', () => { /* 'A조 순위' → 15_000 뒤 'B조 순위' → '결선 대진'; '2위까지 8강'; 'FC 성수' 행 '경기 중' */ });
it('쪽이 하나면 알약 줄·막대 없음', () => { /* queryByTestId('c-rot') null */ });
it('점수 비공개 경기는 점수 대신 경기 중, 득점자 없음', () => { /* scoreStatus unavailable + scorers 있음 → '경기 중' 글자, '김민수' 없음 */ });
it('다음 일정 세 개', () => { /* 시각·구장·두 팀, 네 번째 없음 */ });
```

- [ ] **Step 2: 실패 확인** — `./node_modules/.bin/vitest run src/components/scoreboard/board-c.test.tsx` → FAIL.
- [ ] **Step 3: 구현** — 스펙 §6 과 목업 `mock/c.html` 의 배치·크기(토큰으로 옮김). 표 숫자는 `tabular-nums`, 득실은 `+2`·`0`·`−2`(U+2212).
- [ ] **Step 4: 통과 확인** — PASS, `tsc` 0, 패턴 검사 0.
- [ ] **Step 5: 커밋** — `feat(web): 전광판 C 진행판`, Files pathspec.

### Task 6: A 한 구장 · B 구장 격자

**Files:**
- Create: `components/scoreboard/board-a.tsx`, `components/scoreboard/board-b.tsx`
- Modify: `components/scoreboard/scoreboard-page-client.tsx`(mode `a`·`b`), `components/scoreboard/scoreboard.module.css`(접두 `a-`·`b-`)
- Test: `components/scoreboard/board-a.test.tsx`, `components/scoreboard/board-b.test.tsx`

T5 와 파일이 겹치는 곳은 `scoreboard-page-client.tsx` 의 모드 분기 한 줄과 CSS 구역뿐이다 — 병렬로 하면 나중에 들어가는 쪽이 그 두 곳만 합친다.

**Interfaces:**
- Consumes: T1 `resolveField`·`fieldNow`·`bGridLayout`·`competitionFixtureName`, T2 `pageAt`, T4 조각.
- Produces: `BoardA({ entries, field, fieldNotice, clocks, nowMs, frozenAtMs, endedSeenAtMs })` · `BoardB({ entries, fields, clocks, nowMs, frozenAtMs, endedSeenAtMs, startedAtMs, forcedPage?: number | null })`(`forcedPage` 는 T8 이 「그 구장 쪽으로」를 넘기는 자리) · 칸마다 `data-fixture-id`·`data-field-id`.

- [ ] **Step 1: 실패 시험**

```ts
it('A: 그 구장 경기만, 득점자 줄과 자책 표시, 다음 두 경기', () => { /* '10번 김민수 12′', '(자책)'; 다른 구장 팀 이름 없음; 다음 2개 */ });
it('A: 진행 중이 없으면 60초 결과 → 곧 시작', () => { /* recent → 결과; 61초 뒤 '곧 시작 14:30' */ });
it('A: 주소의 구장을 못 찾으면 바닥 안내', () => { /* '주소의 구장(Z구장)을 찾지 못해 A구장을 보여 줘요' */ });
it('B: 구장 5개는 3열', () => { /* grid data-cols '3' */ });
it('B: 7개면 1 / 2 → 15초 뒤 2 / 2', () => { /* … */ });
it('B: 방금 끝난 경기 띠 최근 셋', () => { /* … */ });
```

- [ ] **Step 2–4:** `./node_modules/.bin/vitest run src/components/scoreboard/board-a.test.tsx src/components/scoreboard/board-b.test.tsx` FAIL → 스펙 §7·§8·목업 a/b 대로 구현 → PASS, `tsc` 0, 패턴 검사 0.
- [ ] **Step 5: 커밋** — `feat(web): 전광판 A·B 모드`.

### Task 7: 자동 순환

**Files:**
- Create: `components/scoreboard/use-auto-rotation.ts`
- Modify: `components/scoreboard/scoreboard-page-client.tsx`(mode `auto`, 바닥 줄 다음 칸 이름)
- Test: `components/scoreboard/use-auto-rotation.test.tsx`

**Interfaces:**
- Consumes: T2 `buildAutoSlots`·`startRotation`·`rotationTick`·`interruptForEvent`·`currentView`, T6 `bGridLayout`.
- Produces: `useAutoRotation({ enabled: boolean; bPages: number; liveFieldIds: readonly (string | null)[]; nowMs: number }): { view: AutoSlot; nextLabel: string; interrupt(event: ScoreboardEvent): void }` — `nextLabel` 은 「진행판」·「구장 전체」·「A구장」.

- [ ] **Step 1: 실패 시험**

```ts
it('C 45초 → B → 진행 중 구장 A → C', () => { /* nowMs 0 c, 45_000 b(0), 60_000 a(field-a), 70_000 c; 바닥 '자동 · 다음: 구장 전체' */ });
it('진행 중 구장이 바뀌면 다음 바퀴부터 반영', () => { /* 칸 목록은 바퀴 시작에 다시 만든다 */ });
it('interrupt 는 그 구장 A 로 갔다가 끊긴 칸의 다음 칸으로', () => { /* T2 규칙을 훅이 그대로 쓰는지 */ });
```

- [ ] **Step 2–4:** `./node_modules/.bin/vitest run src/components/scoreboard/use-auto-rotation.test.tsx` FAIL → 구현 → PASS, `tsc` 0.
- [ ] **Step 5: 커밋** — `feat(web): 전광판 자동 순환`.

### Task 8: 이벤트 연출(D2 결정 뒤)

D2 가 B(추천)일 때의 계획이다. A 면 `event-banner.tsx` 를 만들지 않고 줄 타이머만 칩 시간에 쓴다. C 면 띠 자리에 전체 화면 판(3초)을 두고 나머지는 같다.

**Files:**
- Create: `components/scoreboard/use-banner-queue.ts`, `components/scoreboard/event-banner.tsx`
- Modify: `components/scoreboard/score-digits.tsx`(굴림), `components/scoreboard/scoreboard-page-client.tsx`(배치 → 줄 → 띠 · 모드별 동작 §10.4), `components/scoreboard/board-{a,b,c}.tsx`(칸 테두리·「골」·「득점 취소」 칩), `components/scoreboard/scoreboard.module.css`(`sb-` 키프레임 7개 + `@media (prefers-reduced-motion: reduce)`), `test/msw/scoreboard-handlers.ts`(시나리오 순서 핸들러)
- Test: `components/scoreboard/scoreboard-events-ui.test.tsx`

**Interfaces:**
- Consumes: T2 `enqueueEvents`·`advanceQueue`·`eventsForField`·`interruptForEvent`, T4 `useScoreboardData().eventBatch`·`usePrefersReducedMotion`, T5 `focus`, T6 `forcedPage`, T7 `interrupt`.
- Produces: `useBannerQueue(batch: { id: number; events: ScoreboardEvent[] }, opts: { fieldOrder; onStart?(event: ScoreboardEvent): void; nowMs: number }): { banner: ScoreboardEvent | null; phase: 'in' | 'hold' | 'out' }`(`out` = 끝나기 240ms 전부터) · `EventBanner({ event, phase, fieldName: string, entry: PublicScheduleEntry | undefined })` — 루트 `role="status"`, 종류별 `data-kind`. 판 쪽 표시: 칸 `data-ring="on"`(2.4초), 숫자 `data-roll="up" | "fix"`, 페이지 루트 `data-motion="full" | "reduced"`.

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
```

- [ ] **Step 2: 실패 확인** — `./node_modules/.bin/vitest run src/components/scoreboard/scoreboard-events-ui.test.tsx` → FAIL.
- [ ] **Step 3: 구현** — 스펙 §10.3–10.7 값 그대로. 키프레임 이름·길이·곡선은 §10.5 표(`sb-digit-out` 280ms·`sb-digit-in` 420ms `--ease-spring`·`sb-digit-fix` 240ms·`sb-ring` 800ms × 3·`sb-chip-swap` 160ms·`sb-banner-in` 320ms `--ease-out`·`sb-banner-out` 240ms). 굴림은 바뀐 쪽 자리마다 옛 숫자·새 숫자 두 겹을 겹쳐 두고 `roll.key` 가 바뀔 때만 키프레임을 다시 건다(첫 렌더·기준 다시 잡기에는 `roll` 이 `null`). reduced 면 CSS 가 `animation: none`, 테두리는 같은 타이머로 정적 표시.
- [ ] **Step 4: 통과 확인** — PASS, `tsc` 0, 패턴 검사 0(`transition-all` 없음).
- [ ] **Step 5: 커밋** — `feat(web): 전광판 골·카드·구간 연출`.

### Task 9: 공개 대회 화면 입구(D3 결정 뒤)

D3 가 A(추천)일 때. B 면 시트 대신 바로 열고 전광판의 마우스 메뉴를 T4 프레임에 더한다. C 면 링크만.

**Files:**
- Create: `components/scoreboard/scoreboard-entry.tsx`
- Modify: `app/tournaments/[id]/tournament-detail-client.tsx`(`BracketEntryCtaButton` 이 있는 진행 입구 바로 아래 한 줄 — 위치는 T0 목업대로)
- Test: `components/scoreboard/scoreboard-entry.test.tsx`

**Interfaces:**
- Consumes: T3 `scoreboardHref`, `isBracketPublished`(`lib/bracket-visibility`), 기존 `BottomSheet`(`components/v1-ui/bottom-sheet`), `extractErrorMessage`.
- Produces: `shouldShowScoreboardEntry(t: V1TournamentDetail, now?: Date): boolean` · `ScoreboardEntry({ tournament })`.

- [ ] **Step 1: 실패 시험**

```ts
it('보이는 조건', () => {
  expect(shouldShowScoreboardEntry(makeDetail())).toBe(true);
  for (const o of [{ status: 'completed' }, { status: 'open' }, { kind: 'regular_league' }, { bracketPublishedAt: null, bracketPublishScheduledAt: null }, { fixtures: [] }])
    expect(shouldShowScoreboardEntry(makeDetail(o))).toBe(false);
});
it('고르기 창: 모드·구장·화면색으로 주소를 만들고 연다', async () => { /* 'A 한 구장' + 'B구장' + '라이트' → 링크 href '/tournaments/t1/scoreboard?mode=a&field=B%EA%B5%AC%EC%9E%A5&theme=light' */ });
it('주소 복사 실패는 해요체로 알린다', async () => { /* navigator.clipboard.writeText reject → '주소를 복사하지 못했어요' 계열 문구 */ });
```

- [ ] **Step 2–4:** `./node_modules/.bin/vitest run src/components/scoreboard/scoreboard-entry.test.tsx "src/app/tournaments/[id]/tournament-detail-cta.test.tsx"` FAIL → 구현 → PASS(기존 상세 CTA 시험도 그대로), `tsc` 0, 패턴 검사 0.
- [ ] **Step 5: 커밋** — `feat(web): 공개 대회 화면에 전광판으로 보기 입구`.

### PR · dev 머지(T1–T9 뒤, T10 앞)

- [ ] `apps/v1_web` 풀스위트 한 번(`./node_modules/.bin/vitest run`), `tsc` 0, `node scripts/v1-pattern-check.mjs` 0, changeset 있음.
- [ ] `git push -u origin feat/tournament-scoreboard-20261130` → dev 대상 PR(제목·본문 한국어, 본문에 「갤러리·움직임 캡처는 머지 뒤 alpha 에서 채운다 — 로컬 next 금지 규칙」). `gh pr view <N> --repo <owner>/<repo> --json baseRefName` 가 `dev` 인지 확인.
- [ ] Copilot 리뷰 루프(`gh pr edit <N> --repo <owner>/<repo> --add-reviewer "@copilot"`) → 진짜 지적만 고침 → `generated no new comments` 까지. 머지는 3-way(`--merge`), 머지 뒤 메인 트리 `git fetch origin dev -q && git merge --ff-only origin/dev`.

### Task 10: 화면 검증 — alpha 배포본 + 응답 바꿔치기 + 프레임 연속 캡처

로컬 next 서버로 검증하지 않는다(저장소 규칙). 대신 dev 머지 뒤 **alpha 의 실제 빌드**에서, ego-browser 의 CDP 세션으로 일정 응답만
붙잡아 시나리오 응답으로 바꿔 넣는다. 하네스는 저장소에 넣지 않는다: `$QA = teameet-call-20261129/scoreboard/qa`(사용자 캐시 폴더).

**Files:** 저장소 변경 없음(고칠 것이 나오면 새 Task·새 PR). 산출물 `$QA/harness/build-frames.mjs`, `$QA/frames/S*.json`, `$QA/<모드>/<폭>x<높이>-<테마>[-reduced]/<S>/f00.png…`, `$QA/<…>/checks.json`, `$QA/index.html`.

- [ ] **Step 1: 배포 확인** — `gh run list --workflow deploy-alpha.yml --branch dev --limit 1 --json headSha,status,conclusion --repo <owner>/<repo>`, `curl -fsSI https://alpha.teameet.co.kr/landing | grep -i x-teameet-commit`, `git merge-base --is-ancestor <머지 커밋> <배포 SHA>`. 배포 중(502)에는 재지 않는다.
- [ ] **Step 2: 기준 응답** — 구장이 둘 이상이고 대진이 공개된 alpha 리허설 대회(프로젝트 메모리의 대회 리허설 기록에서 고른다, 문서·PR 에 id 를 적지 않는다)의 `GET /api/v1/tournaments/<id>/schedule?limit=100` 을 `curl` 로 한 번 받아 `$QA/frames/base.json`.
- [ ] **Step 3: 시나리오 만들기** — `build-frames.mjs` 가 `base.json` 의 두 경기(f1 = A구장, f3 = C구장)를 고쳐 아래 응답을 만든다. 득점자 이름은 「시험 선수」 같은 가짜 값. B 용으로 구장 7개짜리 묶음(`base7.json`)도 만든다.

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
  - `taskSpace('scoreboard-qa')` 하나를 끝까지 다시 쓴다. 폭: `Emulation.setDeviceMetricsOverride({ width, height, deviceScaleFactor: 1, mobile: false })`(1920×1080 · 1280×720). 움직임 줄이기: `Emulation.setEmulatedMedia({ features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })`.
  - `Fetch.enable({ patterns: [{ urlPattern: '*/api/v1/tournaments/*/schedule*', requestStage: 'Request' }] })` → `Fetch.requestPaused` 마다 지금 시나리오를 `Fetch.fulfillRequest`(200, `content-type: application/json`, 본문 = base64(`{"status":"success","data":<S>,"timestamp":"…"}`)). S11 은 503 + 오류 봉투. 다른 요청은 `Fetch.continueRequest`.
  - 열 주소: `https://alpha.teameet.co.kr/tournaments/<id>/scoreboard?mode=<c|a|b|auto>[&field=A구장][&theme=light]`.
  - 다음 시나리오로 넘길 때는 값을 바꾸고 **다음 요청이 붙잡혀 채워진 순간**부터 캡처를 시작한다(최대 10초 기다림).
- [ ] **Step 5: 프레임 연속 캡처** — 실시간: `Page.captureScreenshot({ format: 'png' })` 를 200ms 목표로 12번, 장마다 실제 `Date.now()` 를 `frames.json` 에 남긴다. 간격이 한 번이라도 300ms 를 넘으면 그 조합은 `Page.startScreencast({ format: 'png', everyNthFrame: 1 })` 로 다시 받아 200ms 눈금에 가장 가까운 장을 고른다. 멈춤 장면: 채워진 뒤 30ms 에 `document.getAnimations().filter((a) => a.animationName?.startsWith('sb-'))` 를 모두 `pause()` 하고 `currentTime` 을 위 시각으로 옮겨 가며 찍은 뒤 `play()`.
- [ ] **Step 6: 계산값 확인(`checks.json`, 육안 대조로 결론 내지 않는다)** — 띠 `getComputedStyle` 배경·글자 → 대비(골 ≥ 5.4, 퇴장 ≥ 6.5, 경고·종료 ≥ 4.5), 1920 에서 A 점수 글자 336px · C 208px · B 128px, `sb-` 애니메이션 이름·길이가 §10.5 표와 같은지, reduced 에서 `sb-` 애니메이션 0개, S0·S12 에서 `[role=status]` 빈 글자, S11 에서 판 `opacity` 0.55, 띠가 무대 밖으로 넘치지 않음(`getBoundingClientRect`), 가로 스크롤 0.
- [ ] **Step 7: 조합표** — C: S0–S12 × (1920·1280) × (다크·라이트). B(`base7.json`): S0·S7 + 쪽 넘김 × 1920·1280 다크. A(`field=A구장`): S0·S1·S6 + C구장 골 무시 × 1920 다크·라이트. auto: S0·S1(1초 간격 15장 — A 로 갔다가 돌아오는지). reduced: C·A 의 S1·S6 × 1920 다크.
- [ ] **Step 8: 필름 띠 페이지** — `$QA/index.html`: 시나리오마다 한 줄, 장마다 실제 ms 표시, 멈춤 장면은 따로 한 줄, `checks.json` 의 실패는 빨간 글자 + 「실패」. 인라인 스크립트는 `node -e "new Function(…)"` 로 문법 확인. `open $QA/index.html` 로 사용자에게 띄우고 요약을 채팅에 싣는다.
- [ ] **Step 9: 실제 데이터 리허설** — alpha 에서 경기를 진행 상태로 만드는 것은 데이터 쓰기라 **사용자 직접 승인 뒤에만**(운영자 경로 `start → 골 → end-period → start-period → end`, CLAUDE.md 「Alpha 실측 검증 §3」). 승인되면 바꿔치기 없이 C·A 를 열어 S1 처럼 12장. 승인이 없으면 끝난 경기만으로 C·B 화면을 찍고 그렇게 적는다.
- [ ] **Step 10: 갤러리·승인** — 전광판(1920·1280 + 저장소 규칙의 390·768·1440)과 공개 대회 상세 입구(390·768·1440, 머지 전 캡처가 before)를 PR 에 SHA 고정 raw URL 갤러리로 단다(운영 id 금지). 배포 전 승인 페이지(고치기 전·후 · 항목별 「승인 / 수정 요청 / 이번 배포에서 빼기」 · 결과 복사)를 로컬로 `open`. main 승격은 사용자만 한다.
- [ ] **Step 11: 정리** — `await task.finish({ keep: [] })`, 띄운 프로세스 없음 확인. alpha 가 403(과한 요청)을 주면 1분 쉬고 그 조합만 다시.

## 스펙 대응

§2 → T3·T4 · §3 → T4 · §4 → T2·T5 · §5 → T3·T4 · §6 → T5 · §7·§8 → T6 · §9 → T7 · §10 → T2·T8·T10 · §11 → T4 · §12 → T9 · §13 → T3 · §14 → T4·T8 · §15 → T10 · §16 → T0.
