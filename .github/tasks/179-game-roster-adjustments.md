# Task 179 — 경기별 출전 명단 조정 (대회·리그 공통)

> **정본**: `docs/design/competition-canonical-flow.md` §3 "참가 명단이 경기 명단의 기본값이고, 팀이 경기마다 조정한다" · §6 "경기별 출전 명단".
> **결정**: 2026-09-27 회의(성준·승민) 합의 → 2026-09-28 사용자 확정 — D1=조정 기록 테이블 · D2=참가 명단 전체가 기준 ·
> D3=규정을 넣은 대회·리그만 출전정지 자동 제외 · 화면=경기 명단 화면(기본) + 빠른 선택 시트 · 대회·리그 한 모델.
> 추가 확정(2026-09-28): 팀 화면 T1 = A(다가오는 경기 카드) + B(선수 × 경기 일괄) + C(결장 기간) **전부 + 어드민에서도** ·
> Q1 = 리그도 "경기 시작 전까지"로 통일(리그의 경기 중 명단 수정은 없어지고, 시작 후 변경은 어드민 결과 정정으로).
> D4(노출 수준)는 추천안 적용 · D6 = 결장 기간은 **팀장·운영자만** 등록(본인 등록 없음). **미결**: D5(분담, 2026-09-28 19시 미팅).
> 구현 중 추가 확정(2026-09-28): **S1** 출전정지는 "그 선수 **팀의** 다음 경기" 기준으로 센다(기존 대회·리그 전체 경기 순서 버그 수정) ·
> **R1** 대회·리그 경기는 "라인업 제출" 할 일·리마인더를 없애고 **경기 전날 팀장에게 "명단 확인" 알림 1회**(누르면 경기 명단 화면). 친선은 현행.

## Context

- 2026-09-02 정본은 "명단 = 출전자, 경기별 출전 확정 단계 없음"이었다. 대회는 경기별 명단 화면을 지웠고(#852),
  대진 생성 때 참가 명단을 경기 명단으로 복사한 뒤 명단이 바뀌면 시작 전 경기만 다시 맞춘다(#1212).
- 리그는 같은 참가 명단 테이블(`V1TournamentRegistration`/`V1TournamentPlayer`, `tournamentId = leagueId`)을 쓰지만,
  팀장이 친선과 같은 참석명단 화면(`/team-matches/:id/lineup`)에서 **경기 명단 전체**를 저장할 수 있고 경기 중에도 저장된다.
  팀장이 한 번 저장한 경기는 참가 명단 동기화(Task 170 D1′)에서 빠진다.
- 2026-09-27 회의(녹화 27분 + 승민 메모): 늦게 오거나 먼저 가거나 다친 사람이 "출전"으로 남는 문제. 결론은
  "대회·리그 모두 경기마다 조정을 넣되 **옵셔널로, 운영을 방해하지 않는 자리에**, 데이터는 DB에 남기고 인터뷰로 사용성을 본다".
- 출전 수는 선수 카드에 직접 쓰인다 — 능력치 3경기(`profile/player-card.ts:17`), 골드 15·레전드 30(`:170`).
  현장 검인(`V1GameParticipant.arrivedAt`, #656)은 운영 표시일 뿐 기록에 반영되지 않는다.
- 대회 출전정지 검사(`assertNoSuspendedParticipants`)는 라인업 제출 경로(`games.service.ts` submit)에만 있는데,
  대회에는 제출 화면이 없어 실제로 걸리지 않는다. 리그는 팀장 제출 시 걸린다(#1079).

## Goal

팀이 **경기 시작 전까지** 경기별 출전 명단을 조정할 수 있게 하고, 조정은 한 줄씩 기록으로 남긴다.
경기 명단 = 참가 명단 − 뺀 사람 − 출전정지(규정 있는 곳만). 대회와 리그가 같은 규칙·같은 화면을 쓴다.
아무것도 하지 않으면 지금과 똑같이 동작한다.

## Original Conditions

- [ ] 대회·리그 모두 팀 owner·manager 가 경기별로 선수를 빼고 되돌릴 수 있다(회의 "제외해주고 추가해주고").
- [ ] 조정은 경기 시작 전(`SCHEDULED`)까지만(2026-09-28 사용자 선택). 리그도 같다 — 지금의 리그 경기 중 명단 저장(LIVE·PAUSED)을 없앤다(Q1). 시작 후 변경은 어드민 결과 정정.
- [ ] 조정은 새 테이블에 기록된다 — 누가·언제·왜. 지우지 않는다(회의 "DB 에 기록하려면 새 테이블").
- [ ] 기준은 참가 명단 전체(D2). 검인은 기준을 바꾸지 않는다.
- [ ] 참가 명단이 바뀌면 조정한 경기에도 반영된다(추가된 선수는 출전, 조정 기록은 유지).
- [ ] 규정을 넣은 대회·리그는 출전정지 선수가 경기 명단에서 자동으로 빠진다(D3). 규정이 비면 영향 없음.
- [ ] 옵셔널 — 진입점은 경기 상세와 팀 상세 "다가오는 경기"의 팀장 전용 버튼. 홈·알림·할 일에 띄우지 않는다(D4).
- [ ] 팀 B: 팀 운영 메뉴 "경기 명단 관리" — 선수 × 다가오는 대회·리그 경기, 셀로 빼기/되돌리기, 일괄 저장.
- [ ] 팀 C: 결장 기간 등록 — 기간 안에 시작하는 대회·리그 경기에서 자동 제외(나중에 잡히는 경기 포함). 새 테이블. 팀장·매니저·운영자(플랫폼 어드민)만 등록(D6). 대회 스태프는 경기별 조정만(아래 권한 표).
- [ ] 어드민: 참가 신청(명단 검토) 화면의 팀 행 "경기별 명단" 펼침, 운영 보드 경기 카드 요약·"명단" 버튼, 결장 기간 대리 등록. 기록에 운영자로 남는다.
- [ ] 팀 ↔ 경기 양방향(2026-09-28 사용자 지시): 팀 상세의 경기 행에서 그 경기 명단으로(대회·리그 = 조정, 친선 = 참석명단), 경기 명단 화면에서 "우리 팀 다른 경기"로.
- [ ] 화면: 경기 명단 화면(출전/빠짐/출전정지 + 변경 기록) + 경기 상세의 빠른 선택 시트. 시작 후 읽기 전용.
- [ ] 운영 콘솔에는 편집 기능을 더하지 않는다(회의 "운영 방해 없이").
- [ ] 친선 팀매치 참석명단(Task 106)은 바꾸지 않는다.
- [ ] S1: 출전정지 판정의 경기 순서를 그 선수 팀이 뛰는 경기로 좁힌다(대회·리그 공통). 다른 팀 경기에서 정지가 소진되지 않는다.
- [ ] R1: 대회·리그 경기는 홈 할 일·라인업 리마인더의 "제출" 항목에서 빠진다. 대신 경기 전날 팀장(owner·manager)에게 "내일 경기 출전 N명 · 빠지는 사람 있으면 조정해 주세요" 알림 1회, 딥링크 = 경기 명단 화면. 친선 할 일·리마인더는 현행.
- [ ] 지난 대회 데이터는 손대지 않는다(회의 "다 참여했다 치고").

## User Scenarios

1. 팀장이 토요일 경기 전날 밤, 부상당한 선수 한 명을 경기 상세의 "명단 조정"에서 빼고 사유 "부상"을 고른다.
   경기 상세 카드가 "10명 출전 · 1명 빠짐"으로 바뀐다. 상대팀은 출전자 10명만 본다.
2. 대회 당일 아침 참가 명단에 선수를 한 명 추가한다. 이미 한 명을 뺀 경기에도 새 선수가 출전으로 들어가고,
   경기 명단 화면에 "참가 명단에 추가돼 출전에 들어갔어요"가 뜬다.
3. 1경기에서 퇴장당한 선수가 있다(규정: 레드 1장 = 1경기 정지). 2경기 명단에서 자동으로 빠지고 "출전정지" 섹션에 보인다.
   팀장은 되돌릴 수 없다. 3경기에는 다시 들어간다.
4. 경기가 시작되면 화면이 읽기 전용이 되고 변경 기록만 보인다. 지각자는 운영진에게 알린다.
5. 팀장이 아무것도 하지 않은 경기는 참가 명단 전원이 출전으로 기록된다(현행과 같음).
6. 리그 경기에서 팀장이 "명단 조정"을 누르면 친선용 참석명단 화면이 아니라 같은 경기 명단 화면이 열린다.
7. 팀장이 팀 상세의 "다가오는 경기"에서 이번 주 대회·리그·친선 경기를 한 목록으로 본다. 대회·리그 행은 "10명 출전 · 1명 빠짐"과 "명단" 버튼,
   친선 행은 "참석명단 미제출"과 "참석명단" 버튼을 가진다. 어느 쪽에서 고쳐도 같은 데이터다.

## 설계

### 데이터 — 새 테이블 하나 (additive)

```prisma
enum V1GameRosterAdjustmentAction { EXCLUDE }

model V1GameRosterAdjustment {
  id              String   @id @default(uuid())
  gameId          String
  sideId          String
  teamId          String   // 조정한 때의 사이드 팀 — 계산·기록은 지금 사이드 팀의 행만 본다
  userId          String   // 참가 명단(V1TournamentPlayer.userId) 또는 리그 폴백 팀원의 계정
  action          V1GameRosterAdjustmentAction
  reason          String?  // INJURY | PERSONAL | LATE_OR_EARLY | OTHER (DTO 에서 enum 검증)
  actorUserId     String
  actorRole       String   // TEAM_MANAGER | ADMIN | STAFF — 변경 기록에 "팀장/운영자" 로 보인다
  createdAt       DateTime @default(now())
  revokedAt       DateTime?
  revokedByUserId String?  // SYSTEM 되돌리기면 null
  revokedByRole   String?  // TEAM_MANAGER | ADMIN | STAFF | SYSTEM
  @@index([gameId, sideId])
  // 같은 (gameId, sideId, teamId, userId) 에 revokedAt IS NULL 인 행은 하나만 — 부분 유니크 인덱스(raw SQL)
}
```

```prisma
model V1TeamMemberUnavailability {   // 팀 C안 — 결장 기간
  id              String   @id @default(uuid())
  teamId          String
  userId          String
  startsAt        DateTime
  endsAt          DateTime
  reason          String?  // INJURY | PERSONAL | OTHER
  actorUserId     String
  actorRole       String   // TEAM_MANAGER | ADMIN (본인 등록 없음, D6 · 대회 스태프 불가 — 권한 표 참고)
  createdAt       DateTime @default(now())
  revokedAt       DateTime?
  revokedByUserId String?
  @@index([teamId, userId])
}
```

- `action` 은 지금 `EXCLUDE` 하나다. 되돌리기는 `revokedAt` 으로 한다. D2 가 "참가 명단 전체"라 기준 밖 사람을
  넣는 `INCLUDE` 는 필요 없다(검인 기준으로 바뀌면 그때 추가).
- 키를 `tournamentPlayerId` 가 아니라 `userId` 로 잡는다. 리그의 명단 없는 팀 폴백(팀원 전원, `leagueTeamRosterEntries`)
  에도 계정이 있어서 한 규칙으로 쓸 수 있고, 참가 명단에서 빠졌다 다시 들어온 선수의 조정도 이어진다.
- 행은 지우지 않는다. 변경 기록 화면과 "팀 책임" 확인이 이 행을 읽는다.
- 녹아웃 진출 재투영·배정 해제·대진 수정으로 **사이드 팀이 바뀌면** 새 팀이 아닌 활성 조정을 시스템 되돌리기
  (`revokedByRole = SYSTEM`)로 닫는다. 계산·변경 기록은 지금 사이드 팀의 행만 읽으므로 옛 팀의 선수 이름·사유가 새 팀에
  보이지 않고, 옛 팀이 다시 배정돼도 옛 빼기가 되살아나지 않는다(2026-09-29 리뷰 반영).

### 계산 — 경기 명단은 결과물

```
경기 명단(side) = 기준 명단(side) − 활성 EXCLUDE(side) − 결장 기간(경기 시작 시각이 기간 안) − 출전정지(side, 규정이 있을 때만)
기준 명단 = 그 대회·리그의 confirmed 참가 명단(removedAt null) · 없으면 리그 한정 팀 활성 멤버(현행 폴백)
```

- 대회 동기화(`tournaments/tournament-roster-sync.ts`, #1212)와 리그 동기화(`league-matches/league-roster-sync.ts`,
  Task 170 D1′)를 **이 계산 하나를 쓰는 함수**로 합친다. 기존 불변식은 유지한다 — `V1GameParticipant` 행을 지우지 않고
  새 DRAFT 리비전을 추가만 한다(골·카드 이벤트 FK), `SCHEDULED` 인 경기만 건드린다, 감사 행을 남긴다.
- 달라지는 점: 지금은 "팀장이 저장·제출한 라인업은 동기화하지 않는다"인데, 이제 팀장이 경기 명단 전체를 저장하는
  경로가 대회·리그에서 없어지므로 **모든 시작 전 경기가 동기화 대상**이 된다. 팀장의 뜻은 조정 기록으로 남아 계산에 들어간다.
- 계산이 도는 때: 참가 명단 변경(추가·삭제·등번호), 조정 저장·되돌리기, 결장 기간 등록·취소(그 팀의 기간 안 시작 전 경기), 경기 시작 시각 변경, 앞 경기 결과 확정(출전정지가 바뀔 수 있음).
  조정 API(경기 단위 빼기·되돌리기, 팀 일괄)는 즉시, 나머지는 후속 이벤트(`COMPETITION_ROSTER_RESYNC`, 워커)로 — 화면은 조회 시 계산하므로 즉시 반영돼 보인다.
- 명단을 쓰는 트랜잭션은 대회·리그 행(KEY SHARE) → 명단 행 없는 리그 확정 신청 채우기(신청 → 계정 → 멤버십) → 경기(id 순)로 잠근다.
  감사 행의 대회 FK 가 대회 행을 잡고, 대회 설정 변경·순위 재계산이 대회 → 경기 순이라서다. 새 리비전은 같은 사람의 검인 시각(`arrivedAt`)을 이어받는다.
- 재계산 대상 "시작 전" 경기: 대회는 `SCHEDULED` 전부(킥오프 시각이 지난 지연 경기 포함, 끝난·취소된 대회 제외), 리그는 킥오프 시각 전(Ambiguity Log 7).
- (2026-12-24 변경: 매치·팀 활동에도 자동 불참 — 정본 결정 이력 참고) 친선 팀매치에는 결장 기간을 자동 적용하지 않는다(제출하는 참석명단이라). 참석명단 화면에 "결장 중" 배지만 보인다.
- 출전정지: `tournaments/discipline/suspension-verdicts.ts` 의 `readSuspensionVerdicts` 를 계산에 넣는다.
  규정이 비면 조회 없이 빈 맵 — 현행 옵트인 그대로. 제출 경로의 `assertNoSuspendedParticipants` 는 남은 소비처를 확인한 뒤 정리한다.

### API 초안 (BE PR 에서 확정)

| 메서드 | 경로 | 권한 | 내용 |
|---|---|---|---|
| GET | `/games/:gameId/sides/:sideId/roster` | 그 팀 활성 멤버 · 운영자(support 어드민은 읽기만) | 기준 명단, 활성 조정, 출전정지, 계산된 경기 명단, `editable`, 마감 시각 |
| POST | `/games/:gameId/sides/:sideId/roster-adjustments` | 그 팀 owner·manager · 운영자 | `{ userId, reason? }` → EXCLUDE. 이미 활성이면 멱등 200 |
| DELETE | `/games/:gameId/sides/:sideId/roster-adjustments/:userId` | 같음 | 활성 EXCLUDE 를 revoke. 없으면 멱등 200 |
| GET | `/games/:gameId/sides/:sideId/roster-adjustments` | 그 팀 활성 멤버 · 운영자(support 어드민은 읽기만) | 지금 사이드 팀의 변경 기록(revoke 포함, 되돌린 사람 역할 포함, 시간순) |
| GET | `/teams/:teamId/games/:gameId/roster` | 경기 명단 GET 과 같음(같은 판정 재사용) | 팀·경기로 그 팀 사이드를 찾아 경기 명단 본문 + `opponentName`(`sideId` 포함). 그 팀 사이드가 아니거나 친선이면 404 `GAME_ROSTER_NOT_AVAILABLE`. 사이드 ID 없이 여는 화면용(2026-09-29 추가) |
| GET | `/teams/:teamId/game-rosters` | 그 팀 owner·manager · 운영자 | 팀 B: 선수 × 다가오는 대회·리그 경기 매트릭스(출전/빠짐/결장/정지 + 사유·actor) |
| POST | `/teams/:teamId/game-rosters/batch` | 같음 | 팀 B: `{ changes: [{ gameId, userId, op: 'EXCLUDE'\|'REVOKE', reason? }] }` 한 트랜잭션. 시작된 경기가 섞이면 전체 409 |
| GET/POST/DELETE | `/teams/:teamId/members/:userId/unavailability` | 조회: 그 팀 활성 멤버 · 플랫폼 어드민 · 쓰기: owner·manager · 플랫폼 어드민(support 제외, D6). 대회 스태프 불가 | 팀 C: 결장 기간 조회·등록·취소 |
| GET | `/teams/:teamId/unavailability?activeAt=` | 팀원별 결장 조회와 같음(그 팀 활성 멤버 · 플랫폼 어드민) | `activeAt`(없으면 지금)을 덮는 활동 팀원의 결장 기간 `{ items }` — 친선 참석명단 "결장 중" 배지용(2026-09-29 추가, R-1) |
| GET | `/admin/tournaments/:id/registrations/:registrationId/game-rosters` | 어드민·그 대회 스태프 | 어드민: 참가 신청 화면의 팀별 경기 × 선수. 쓰기는 위 API 를 운영자 권한으로 |

- 쓰기는 경기 `SCHEDULED` 일 때만 — 아니면 409 `LINEUP_DEADLINE_PASSED`(기존 코드 재사용).
- 기준 명단 밖 `userId` 는 422 `ROSTER_ADJUSTMENT_NOT_IN_ROSTER`. 출전정지 선수 되돌리기는 조정 대상이 아니다(계산이 뺀다).
- 공개 경기 기록은 계산된 경기 명단만 보여 주고 조정 사유는 노출하지 않는다.
- 인가는 대회 `GamesService.resolveActor`(lineup_mutate), 리그 팀매치 라인업 인가를 그대로 재사용한다.
- **결장 기간 쓰기에 대회 스태프를 넣지 않는다(2026-09-28 구현 판단).** 결장 기간은 팀 단위라 특정 대회에 묶이지 않고,
  등록하면 그 팀이 뛰는 **다른** 대회·리그 경기에서도 빠진다 — 한 대회 스태프가 남의 대회 명단을 바꾸게 된다.
  스태프는 자기 대회 경기의 경기별 조정(`actorRole STAFF`)으로 같은 일을 한다. 운영자 결장 등록은 플랫폼 어드민(`ADMIN`)만.

### 화면 (목업: 아티팩트 "경기별 출전 명단 기획" §전)

1. 경기 상세 "우리 팀 출전" 카드 — 출전 수·빠짐 요약. 팀장에게만 "명단 조정" 버튼. 대회·리그 공용 컴포넌트.
2. 경기 명단 화면 — 출전 / 이번 경기 빠짐(사유 배지) / 출전정지 섹션, 참가 명단 추가 안내, 변경 기록 링크, "참가 명단대로"(전체 revoke).
3. 빠른 선택 시트 — 경기 상세에서 빠지는 선수 + 사유 칩.
4. 시작 후 — 읽기 전용 + 변경 기록.

리그 경기의 기존 진입(`league-fixture-detail-client.tsx` → `/team-matches/:id/lineup`)은 2로 바꾼다. 친선 팀매치는 그대로.

### 팀 ↔ 경기 (팀 안에서 관리)

- 기존 자산: 팀 상세 `TeamUpcomingGamesCard`(`components/teams/team-upcoming-games-card.tsx`, 내 팀일 때만) ←
  `GET /teams/:teamId/upcoming-games` ← `LineupTodoService.listUpcomingForTeam`. 대회·리그·친선을 `V1TeamMatch` 한 테이블에서
  모으고 `competitionKind` 로 구분한다. 지금은 모든 행이 전술보드(`/teams/:id/tactics/:gameId`)로만 연결된다.
- **팀 A**: 이 카드의 행에 명단 요약과 버튼을 더한다.
  - 대회·리그: `rosterSummary { participating, excluded, suspended }` 를 응답에 추가 → "명단" 버튼 → 경기 명단 화면(2).
  - 친선: 기존 `lineupState` 로 "참석명단 제출/미제출" → "참석명단" 버튼 → `/team-matches/:id/lineup`.
  - "전술" 버튼은 그대로. 버튼은 owner·manager 에게만, 팀원은 요약만.
- 경기 명단 화면(2) 상단에 "우리 팀 다른 경기 ›" → 팀 상세 다가오는 경기.
- **팀 B**: 팀 운영 메뉴(`buildTeamOperations`)에 "경기 명단 관리" — 선수 × 다가오는 대회·리그 경기, 같은 조정 기록을 일괄로 쓴다.
- **팀 C**: 팀원 상세와 B 화면의 "결장 기간 등록" — `V1TeamMemberUnavailability`, 계산식에 한 항.

### 어드민

- **참가 신청(명단 검토)** `admin/tournaments/[id]/registrations`, `admin/league-matches/[leagueId]/registrations` — 팀 행에
  "경기별 명단" 펼침(팀 B 와 같은 선수 × 경기 표), 결장 기간 대리 등록(플랫폼 어드민만 — 스태프는 그 대회 경기별 조정).
- **운영 보드** `admin/live/[id]/operations` — 경기 카드에 "빠짐 N · 정지 N" 요약과 "명단" 버튼 → 경기 명단 화면(운영자 권한), 시작 전만 편집.
- **결과 정정** `admin/live/[id]/records/corrections` — 바꾸지 않는다. 경기 시작 후 출전 변경은 여기로만.
- 운영자가 한 조정은 `actorRole = ADMIN | STAFF` 로 남아 팀 화면 변경 기록에 "운영자"로 보인다.

### 리그 이관

리그에는 팀장이 저장한 경기별 명단 리비전이 있다. 시작 전 경기에 대해 "기준 명단에 있는데 팀장 저장본에 없는 사람"을
EXCLUDE 로 옮기는 스크립트를 만든다(actor = 원래 저장한 팀장, reason = null). 게스트(계정 없는 참가자)처럼 조정으로
표현할 수 없는 행은 dry-run 에서 건수를 세어 보고한다. **alpha 실행은 dry-run 결과를 보고 사용자 승인 후.** 끝난 경기는 옮기지 않는다.
"시작 전"은 동기화와 같다 — `SCHEDULED` 이고 킥오프 시각 전(시각 없으면 시작 전). 킥오프가 지난 `SCHEDULED` 리그 경기는
결과 입력 전이라 이미 치렀을 수 있어 옮기지 않고, 팀장 저장본인 사이드를 보고의 `kickoffPassedSides`(사이드별 `KICKOFF_PASSED`)로 따로 센다.
등번호는 대회와 같이 **참가 명단 번호**를 따른다(리그도 `v1_tournament_players.jersey_number`). 팀장 저장본에만 있던 경기별
번호는 **참가 명단 번호가 비어 있고 팀 안에서 안 겹칠 때만 참가 명단에 옮겨 적는다**(`jerseyCopiedRows`, Ambiguity Log 9). 있는 번호는
덮지 않고, 옮겨 적지 못해 경기 명단 번호가 저장본과 달라지는 행은 `jerseyChangedRows` 로 센다. 사이드는 킥오프 순으로 돌아 같은 선수의
번호가 경기마다 다르면 가장 이른 경기 번호가 남고, dry-run 도 앞 사이드가 옮겨 적은 번호를 이어서 본다(적용과 같은 보고).

## Test Scenarios

- happy: 조정 없음 → 경기 명단 = 참가 명단(현행과 동일, 회귀 방향 단언).
- happy: 1명 EXCLUDE → 경기 명단에서 빠지고 공식 결과·개인 기록 출전 수에 안 잡힌다. revoke → 다시 들어간다.
- happy: 조정한 경기에 참가 명단 추가 → 새 선수가 출전, 기존 EXCLUDE 유지.
- happy: 규정 있는 대회 — 앞 경기 레드카드 선수가 다음 경기에서 자동 제외, 정지 소진 후 복귀. 규정 없는 대회 — 그대로 출전(대조군).
- edge: 두 팀·두 경기 이상 fixture — 한 경기·한 팀의 조정이 다른 경기·상대팀에 새지 않는다(좁히는 변경, 양쪽 2개 이상).
- edge: 골·카드가 붙은 참가자 행이 있는 경기에서 재계산해도 FK 가 끊기지 않는다.
- edge: 같은 선수 EXCLUDE 두 번 → 멱등, 활성 행 하나.
- error: `LIVE`/`ENDED` 경기 쓰기 409, 팀 일반 멤버 403, 상대팀 팀장 403, 명단 밖 userId 422.
- 리그: 기존 팀장 저장본이 있는 경기 → 이관 스크립트 dry-run 결과와 적용 후 경기 명단이 저장본과 같다.
- mock updates: `apps/v1_web/src/test/msw/handlers.ts` 에 roster/adjustments 핸들러, 영향받는 inline mock 동시 갱신.

## Parallel Work Breakdown

- **순차 선행**: 정본 개정(이 PR) → BE-1 API 계약 고정(DTO·응답 타입).
- **BE-1**: 마이그레이션(additive + 부분 유니크 인덱스) · 서비스 · 컨트롤러 · 인가. 배포 바인더 스키마 해시 재핀.
- **BE-2**: 계산 함수 + 대회·리그 동기화 통합 + 출전정지 반영. BE-1 과 같은 PR 이어도 된다.
- **FE**(BE-1 계약 고정 후 병렬): 경기 상세 카드 · 경기 명단 화면 · 빠른 선택 시트 · 변경 기록 · 리그 진입점 교체 · 팀 상세 다가오는 경기 행 확장. changeset 필수.
- **BE-4**: `upcoming-games` 응답에 `rosterSummary` 추가(대회·리그). 친선은 기존 `lineupState` 재사용.
- **BE-5**: 결장 기간 테이블·API·계산식 반영(팀 C), 팀 B 매트릭스·일괄 API, 어드민 조회 API.
- **BE-6**: 리그 경기 중 명단 저장 제거(Q1) — `team-match-lineup.service.ts` 의 `liveEditAllowed` 를 리그 경기에서 끈다(친선은 유지). 기존 통합 스펙 조정.
- **FE-2**: 팀 B 화면(팀 운영 메뉴), 결장 기간 시트(팀원 상세·B), 어드민 참가 신청 펼침·운영 보드 카드.
- **BE-3**: 리그 이관 스크립트(dry-run 기본).
- **QA**: alpha 대회 1개·리그 1개 끝까지. ego-browser 390/768/1440 갤러리.

## Acceptance Criteria

- [ ] UI 3안(A·B·C) 제시 → 선택 완료(2026-09-28: 경기 화면 B 기본 + C 빠른 경로). 팀 화면 3안(T1) 제시 → 선택.
- [ ] Original Conditions 전부 체크.
- [ ] 조정 없음 경로에서 기존 대회·리그 통합 스펙이 그대로 통과(현행 보존).
- [ ] alpha 에서: 조정 → 시작 → 결과 확정 → 개인 기록·선수 카드 출전 수에 조정이 반영됨을 공개 API 로 확인.
- [ ] 규정 있는 대회에서 출전정지 자동 제외를 alpha 로 확인.
- [ ] 리그 이관 dry-run 결과 보고 → 사용자 승인 → 실행 → 건수 대조.

## Tech Debt Resolved

- 대회에서 무력화돼 있던 출전정지 검사(제출 화면 없는 제출 게이트)를 계산 경로로 옮긴다.
- 대회·리그로 나뉜 명단 동기화 두 벌을 한 함수로 합친다.
- 리그의 "팀장 저장본은 참가 명단 변경이 반영 안 됨"(정본 §6 Task 170 잃는 것)을 없앤다.

## Security Notes

- 쓰기 인가: 그 경기 그 사이드의 팀 owner·manager 또는 운영자만. 사이드 ID 는 요청 값이 아니라 경기에서 다시 확인한다.
- `userId` 는 기준 명단에 있는지 서버에서 검증(다른 팀 선수·임의 계정 차단).
- 조정 사유는 팀 내부 정보 — 공개 응답·상대팀 응답에 싣지 않는다. 사이드 팀이 바뀐 뒤의 새 팀에도 싣지 않는다(조정은 `teamId` 에 묶인다).
- 쓰기 인가는 잠그기 전 사이드 팀 기준이라, 잠근 뒤 사이드 팀이 바뀌었으면 쓰지 않는다(409 `COMMAND_CONCURRENCY_CONFLICT`).
- 변경 기록은 지우지 않는다(감사 근거).

## Risks & Dependencies

- 옵셔널이라 사용률이 낮을 수 있다 — 인터뷰(수원 대회·풋살 소모임)로 판단. 되돌리기 쉬운 additive 로만 만든다.
- 동기화가 핵심 로직이 된다 — 계산 함수를 순수 함수로 떼어 단위 테스트, DB 경계는 통합 테스트.
- `#1325` dev→main 승격과 겹치지 않게 스키마 변경은 dev 에만. 다음 승격에 실린다.
- 승민 님 병행 작업(9/28 대회 세팅 브리핑)과 분담 확정 전 BE 착수 금지(D5).

## Ambiguity Log

1. **리그의 경기 중 명단 수정.** → **해결(2026-09-28): 시작 전까지로 통일.** 친선은 경기 중 저장 유지.
2. **조정 알림.** 상대팀·운영진에게 알릴지. 현재 설계는 알리지 않는다(D4 "구석에"). 팀장에게 가는 경기 전날 "명단 확인" 1회만 있다(R1).
3. **검인과의 관계.** 검인에서 "안 옴"인 선수를 조정 화면에 표시만 할지. 현재 설계는 표시하지 않는다(D2 가 명단 기준).
4. **팀 화면 범위(T1).** → **해결(2026-09-28): A + B + C 전부 + 어드민.**
6. **본인 결장 신고(D6).** → **해결(2026-09-28): 팀장·운영자만.** 선수는 자기 결장 상태를 볼 수만 있다.
7. **킥오프 시각이 지난 `SCHEDULED` 경기(2026-09-29 리뷰 반영).** 대회 경기는 콘솔 시작 명령으로만 `SCHEDULED` 를 벗어나므로
   지연 경기로 보고 재계산한다(출전정지·참가 명단 추가·결장 기간이 반영되지 않던 결함). 리그 경기는 결과 입력이 `SCHEDULED` 에서
   바로 끝낼 수 있어 이미 치른 경기일 수 있으므로 재계산은 킥오프 시각 전까지만 한다. 리그의 조정 API·`editable` 은 `SCHEDULED`
   기준이라 킥오프 뒤에도 수동 조정은 된다 — 리그 지연 경기의 자동 재계산이 필요하면 사용자 결정.
   → **R-11 결정(2026-09-29): 리그 지연 경기는 킥오프에서 재계산 멈춤 유지.**
8. **친선 참석명단의 결장 표시.** 결장 기간은 친선에 자동 적용하지 않는데(제출하는 참석명단), 표시까지 할지가 OC "친선 참석명단은 바꾸지 않는다"와 긴장했다.
   → **R-1 결정(2026-09-29): 친선 참석명단 결장 배지 표시.** 팀 단위 조회(`GET /teams/:teamId/unavailability?activeAt=<킥오프>`) 한 번으로
   후보 행에 "결장 중" 배지만 붙인다 — 선택을 막거나 자동으로 빼지 않는다(친선 동작 불변).
9. **저장본에만 있던 리그 경기별 등번호(2026-09-29 alpha 이관 dry-run 에서 발견, #1351).** 경기 명단이 참가 명단 번호를 따르게 되면서
   이관 뒤 저장본 번호가 사라진다. → **B2 결정(2026-09-29): 참가 명단 번호로 옮겨 적는다.** 한 경기 번호가 리그 전체 번호가 되는 것은
   받아들이고, 덮어쓰기·팀 안 중복은 하지 않는다(위 "리그 이관").
5. **회의 화자.** 녹취에 화자 구분이 없어 일부 발언의 주체가 불명확하다(아티팩트 표시). 결정에는 영향 없음.

## 2026-10-20 추가 선수 안내 간소화

- 사용자 요청: 참가 명단 추가를 알리는 경기 출전 안내 배너 제거.
- 경기 명단 공통 컴포넌트의 안내 배너와 배너 전용 필터만 제거했다. 출전 계산·API·선수별 `새로 추가` 표시는 유지한다. 기존 세로 gap 레이아웃이 남은 요소 간격을 유지한다.
- 기존 명단 테스트는 추가 선수가 출전 목록에 남고 해당 배너는 표시되지 않는 계약으로 변경했다. Web patch changeset을 추가했다.
- 검증: `git diff --check` 통과, 변경 소스의 TODO/FIXME/HACK/XXX 없음. 단일 Vitest 실행은 기존 설치의 `@vitest/utils` 누락으로 시작 실패했다.
- Alpha 배포·실제 로그인·390/768/1440 화면 및 console/network 검증은 미수행. 이 변경은 로컬 작업트리에만 있으며 배포 완료로 간주하지 않는다.
- 같은 사용자 요청으로 `우리 팀 다른 경기` 링크도 제거하고 `변경 기록`은 유지한다. 시작한 경기에서는 빈 액션 컨테이너도 렌더하지 않는다.
- 대회 참가 명단과 팀 경기 명단 진입점은 모두 `CompetitionRosterManager` → `GameRosterClient`를 사용하며, 공통 컴포넌트 변경은 TOURNAMENT/LEAGUE 양쪽에 적용된다. 링크용 import·역할 필터와 팀 일정 앵커의 오래된 설명을 정리했다. 팀원 테스트의 기존 링크 기대값도 제거 계약으로 변경했다.

## 2026-10-23 회귀: 지연된 SCHEDULED 대회 경기의 팀원 선택 목록

- 증상: 대회 참가 신청 화면의 `경기 출전`에서 owner/manager는 시작 시각이 지난 `SCHEDULED` 경기를 보지만, member는 `/teams/:teamId/upcoming-games` 응답에서 그 경기를 못 본다.
- 원인: 관리자 표는 `V1Game.state = SCHEDULED`와 종료되지 않은 대회 상태를 기준으로 시작 전 경기를 모으지만, 팀원 경기 목록은 공유 `LineupTodoService`의 `startAt >= now` 조건으로 먼저 잘라 지연 경기를 놓쳤다.
- 수정: `/teams/:teamId/upcoming-games` 소비자만 `includeElapsedScheduledTournamentGames`를 요청한다. 킥오프 시각이 지난 `SCHEDULED` 대회 경기만 추가하고, 취소 경기·취소/종료 대회·다른 팀 경기는 조회에서 제외한다. 개인 라인업 할 일·알림은 기존 시간 기준을 유지한다(일정 미정 경기와 홈 다음 경기의 범위는 2026-11-07 결정으로 바뀌었다 — 맨 아래 "2026-11-07 후속" 참고). 이 변경은 읽기 경로만 다루며 member 쓰기 권한은 그대로다.
- 회귀 검증: `lineup-todo.service.spec.ts`의 새 조건 조회 테스트는 수정 전 API signature가 2개 인자만 받아 TS2554로 실패했고, 수정 후 같은 단일 케이스가 통과했다(1 passed, 12 skipped). DB 회귀는 `team-game-rosters.integration-spec.ts`에 추가했으며, 실제 DB를 사용하는 격리 CI에서 실행 대기다. 로컬 integration은 실행하지 않았다.
- 문서 계약: `docs/api/domains/games.md`에 경기 명단 팀원 목록의 시간/상태 범위와 다른 소비자 시간 기준을 명시했다.
- 미실행: backend 전체 unit, integration, lint/typecheck, alpha 로그인·390 role 비교. root가 직렬 typecheck를 진행하고 member/manager alpha 실측을 후속 처리한다.
- 2026-10-23 독립 리뷰 보완: `/teams/:teamId/upcoming-games` 는 전체 roster selector 목록 계약을 유지하므로, 지연된 `SCHEDULED` 대회 경기 수가 500개를 넘을 때도 이후 시각순 경기까지 반환해야 한다. 조회당 500행 제한은 유지하되 이 소비자만 안정 정렬(`startAt`, `id`) 커서로 후보를 모두 읽는다. 할 일·홈·알림 소비자의 기존 단일 조회/시간 기준은 바꾸지 않는다.
- 보완 회귀: 실제 integration DB에 기존 지연 경기보다 더 오래된 지연 `SCHEDULED` 대회 경기 500개를 추가하고, 활성 member의 HTTP 목록에서 뒤의 미래 경기가 계속 나오는지 확인한다. 다른 팀 대조군은 대회가 활성인 상태에서 검사하고, 취소 대회도 별도 제외 조건으로 검사한다. 로컬 integration DB는 실행하지 않고 CI에서 확인한다.
- 실제 behavior RED (2026-10-23): root가 test-only commit `26f1db032d825a2ed481e0e537c15b0a2e180057` CI run `39906701234`의 API 실패를 검토했다. `team-game-rosters.integration-spec.ts:675:96`에서 실제 member HTTP 응답이 과거 `SCHEDULED` g1 대신 미래 경기만 반환해 `toContain(g1.gameId)`가 실패했다. 178 suites passed, 1 failed, 1,314 passed, 3 skipped; Web 및 gates는 성공. Root가 해당 실패를 정확한 동작 회귀로 확인했다. 다른 unrelated CI error 로그는 추가 실패로 세지 않았다.
- 후속 성능 수정: 500행 cursor paging 뒤 기존 per-game `loadGameRoster` 호출이 N경기 동안 직렬 쿼리를 만들어 응답 시간을 늘릴 수 있다. 팀원 목록 전용 helper는 game context/side, 역할, 조정, 결장 데이터를 100건 이하의 DB batch로 읽고, 순수 `computeGameRoster` 계산과 기존 roster summary 직렬화를 재사용한다. 경기 순서·징계 이력은 competition마다 한 번 읽으며 새 plural-key `readSuspensionVerdictsForUpcomingKeys`가 같은 이력을 이용해 각 team match key를 개별 판정한다. 조회 수는 경기마다 증가하는 대신 대략 O(ceil(경기수/100) + 서로 다른 competition 수)다. generic `loadRosterSummaries`를 사용하는 home/TODO/reminder caller는 그대로 둔다.
- 경계 보강: 500개 과거 `SCHEDULED` 경기를 같은 kickoff 시각으로 둬 ID tie-break/cursor 경계를 실제 HTTP에서 통과시키고, 500개 backlog + elapsed g1 + future g2 총 502개 ID가 중복 없이 모두 응답되는지 단언한다. 징계 plural helper는 기존 singular helper와 판정 순서·결과가 같고 DB history를 1회만 읽는 좁은 unit 비교를 추가했다. helper의 계산·member HTTP 출력은 격리 DB integration에서 기존 roster summary 계산과 비교한다.
- Copilot 리뷰 보완: 취소 대회 제외를 검사한 뒤 대회 상태를 `in_progress`로 복원했을 때 member upcoming-games와 manager matrix 양쪽이 elapsed `SCHEDULED` g1을 다시 포함하는 HTTP positive control을 추가한다. 그 다음에만 대회를 `completed`로 바꾸고 두 목록에서 빠지는 negative control을 검증한다.
- 후속 검증 대기: root가 직렬 테스트 슬롯을 배정하기 전에는 tests/build/typecheck/lint/integration을 실행하지 않는다. 예상 narrow targets: `lineup-todo.service.spec.ts`, `team-game-order.spec.ts`, `team-game-rosters.integration-spec.ts`, `team-upcoming-games.service.spec.ts`. 실제 CI RED는 확인됐지만 후속 product GREEN은 아직 확인되지 않았다.
- 직렬 unit 슬롯 검증 (2026-10-23): 첫 명령 `pnpm --filter v1_api exec jest --selectProjects unit --runInBand src/team-upcoming-games.service.spec.ts src/tournaments/discipline/team-game-order.spec.ts` 는 2개 suite를 골랐고 fake cutoff 불일치로 service spec 2개가 실패(나머지 23 통과)했다. fake cutoff 추출을 `AND/OR` 경로도 읽게 보정했다. 같은 malformed target로 실행한 후속 결과 1 suite / 14 passed는 discipline spec만 실행한 것으로 확인되어 service spec GREEN 증거로 취급하지 않는다. root 요청 뒤 정확한 명령 `pnpm --filter v1_api exec jest --selectProjects unit --runInBand src/team-lineups/team-upcoming-games.service.spec.ts` 실행: runner가 이 spec을 명시해 1 suite / 11 tests passed, exit 0. 앞선 suspension spec은 14/14로 통과했다. 실제 HTTP + DB batch/parity integration은 로컬 실행하지 않았고 정확한 제품-green CI가 필요하다.


## 2026-10-24 후속: 어드민 종료 경기 빠짐 처리

Status: In Progress

### Context / Goal / Original Conditions
- 사용자: “어드민 경기별 명단에서 지난 경기도 빠짐 처리”, “수정하고 PR”. 범위: v1 API·Web·관련 계약 문서, dev 대상 PR.
- 기존 표는 종료 경기까지 읽지만 editable=false이고 batch가 모든 시작 경기를 409로 거절했다.

### User Scenarios / Test Scenarios
- [x] owner·ops 어드민이 종료 경기 칸을 빠짐으로 저장하고 되돌린다.
- [x] 팀장·대회 스태프·support는 기존 마감 유지, 진행 중·일시정지·취소 및 종료 GK 변경은 불가.
- [x] 공식 결과 출전자가 새 리비전에 반영되고 기존 이력·점수·상대팀은 보존된다.
- [x] 개인 기록이 있는 선수는 결과 정정 안내와 409, batch 전체 rollback.
- [ ] alpha 실제 로그인·화면·network 검증: PR 머지/배포 전이므로 미실행.

### Parallel Work Breakdown / Owned / Forbidden
- 서브에이전트 없이 직렬 작업. Owned: games/roster의 matrix·batch·새 종료 정정 helper·테스트, 어드민 명단 표의 기존 제어 로직·문구·테스트·MSW, API/정본/task 문서와 changeset.
- Forbidden: schema/migration, 일반 사용자 권한 확대, 운영 데이터 수정, main 승격, 타 세션 WIP.
- 기존 표 구조를 유지하는 권한·로직 수정으로 신규 디자인은 만들지 않는다.

### Acceptance Criteria / Security Notes
- owner·ops active/status/revokedAt/accountStatus를 서버가 판정하고 잠금 뒤 ENDED만 예외.
- 기존 결과·라인업은 덮어쓰지 않고 후속 리비전·주체·outbox를 남긴다.
- 저장 실패를 성공으로 표시하지 않으며 개인 기록은 조용히 삭제하지 않는다.

### Tech Debt Resolved
- 화면의 editable 계약과 서버 batch의 종료 경기 처리 계약을 일치시킨다.

### Risks & Dependencies / Ambiguity Log
- 개인 기록이 있는 선수는 기존 결과 정정으로 함께 고친다. 단순 출전 토글이 기록을 자동 삭제하지 않는다.
- alpha QA는 배포와 실제 로그인 계정이 필요하다. DB integration은 CI에서 실행한다.
- 원본 shared tree는 광범위한 WIP와 CRLF 변동이 있어 최신 origin/dev 기반 `/tmp/teameet-admin-past-roster` 격리 worktree에서 구현한다.

### Progress Snapshot
- Base: b92096f81 (origin/dev). 권한/matrix/출전 정정 및 MSW 수정 완료.
- API unit: matrix·registration 서비스·권한 gate·공식 결과 보존 총 45개 통과. 최초 42개 green 뒤 확정 전/결과 없음 및 외부 정정 후 재제외 보강 3개를 추가했고 최종 helper/access 20개도 green. 반복 요청은 새 결과 이력을 만들지 않고, 외부 공식 정정으로 복귀한 선수는 이전 EXCLUDE가 활성이어도 실제 출전을 다시 조정한다.
- Web 어드민 표 21개 통과(종료 경기 빠짐·되돌리기 HTTP batch payload와 저장 후 상태 포함).
- API/Web typecheck 통과. API는 공유 node_modules의 오래된 Prisma 생성물을 수정하지 않고 최신 schema로 `/tmp/teameet-admin-prisma-client`에 엔진 없는 client를 생성해 임시 paths/moduleNameMapper로 검증했다. 이 QA 설정/생성물은 PR에 포함하지 않는다.
- 새 DB integration 4건(공식/제출/결과 없음의 왕복, 개인 기록 충돌 시 전체 rollback)은 CI에서 실행. 로컬 DB/alpha 실제 클릭·스크린샷 검증은 미실행.
- Changeset 정책·git diff --check 통과, touched path debt marker 추가 없음. 실제 schema/DTO 변경 및 migration 없음.


### 2026-10-24 alpha 배포 준비 / 실제 DB RED 수정
- 사용자가 alpha 배포를 요청했다. dev PR #2053의 Gates·Web은 통과했지만 CI `40090070568`의 실제 DB integration에서 새 테스트 4건이 실패했다(179 suites 통과).
- 실제 원인: DB는 DRAFT 결과에만 참가자 INSERT를 허용하므로 helper와 fixture 모두 DRAFT 생성 → 참가자 쓰기 → SUBMITTED/OFFICIAL 전환 순서가 필요하다. 개인 기록 충돌 fixture도 확정 뒤 결과 행을 수정하지 않고 DRAFT 때 기록을 넣는다.
- HTTP DTO의 선택 필드가 undefined로 존재해 감사 스냅샷 검증이 거절한 런타임 결함도 수정: 감사 데이터는 userId/op만 명시적으로 직렬화한다. unit fixture에 DB DRAFT guard와 실제 DTO의 undefined 필드를 추가해 같은 결함이 unit에서도 실패하도록 강화했다.
- Copilot 스캔은 외부 모델 세션 생성 실패로 clean 판정을 얻지 못한 상태이며 재요청/정책 변경 없이 기록한다. 제품 CI가 green이 된 후 사용자 배포 요청에 따라 표준 dev 머지·alpha 자동 배포 경로로 진행한다.
- 보강 helper unit 10개 통과 및 API typecheck 통과. DB trigger를 우회하지 않고 상태 전환 순서를 바로잡은 수정만 PR에 반영해 실제 CI integration을 재검증한다.
- 수정 head `7ecdea532`의 CI `40091201436`: Gates/API/Web 모두 성공. 실제 DB의 새 4개 시나리오도 통과했다. 대기 중 dev에 #2054 카드 타임라인 변경이 머지되어 문서 2곳의 append 충돌을 양쪽 보존으로 해결하고 최신 dev를 통합한다. 코드 충돌은 없다.


## 2026-11-07 후속: 시각 미정 경기를 홈 다음 경기·팀 경기 목록에 포함 (MD-QA #228)

Status: In Progress

- 사용자 결정(2026-11-07, 퀸즈컵 모바일 QA #228 = A): 대진은 공개됐지만 어드민이 경기 시각을 아직 넣지 않은 대회 경기도 "다음 경기" 후보다. 10-23 회귀 때 적은 "일정 미정 경기, 홈 다음 경기는 기존 시간 기준을 유지한다"는 지연 경기 회귀를 고치며 넓히지 않겠다는 범위 선언이었고, 시각 미정 대회에서 팀원이 다음 경기를 못 찾는 문제를 따져 내린 제품 결정이 아니었다.
- 증상: 퀸즈컵 방식 예선은 시각 없이 생성되므로 대진 공개 직후~시각 입력 전에는 모든 팀원의 홈 "다음 경기"가 비고, 팀장의 대회 상세 "우리 팀 참가" 카드에도 다음 경기 버튼이 없었다.
- 수집 범위: 상대가 정해진 `matched` 대회 경기 중 `startAt` 이 null, 삭제 안 됨, 리그가 아님, 대회가 종료·취소가 아님, 게임이 `SCHEDULED` 인 것(팀 경기 명단 표의 시작 전 판정과 같은 기준)이고, 대회의 대진이 공개된 것(`bracketPublishedAt` 이 있거나 `bracketPublishScheduledAt` 이 지남 — 공개 전에는 경기 상세가 404 라 막다른 링크가 된다). 시각 있는 경기와 시각 미정 경기는 쿼리를 따로 읽는다(`(startAt, id)` 커서는 NULL 행을 건너뛰므로 시각 미정은 id 커서로 끝까지 읽는다). 팀 id 로 먼저 좁혀지므로 팀당 시각 미정 경기는 대진 수만큼이고 새 인덱스는 필요 없다(`hostTeamId`·`approvedApplicantTeamId` 인덱스가 이미 있다).
- 순서: 시각 있는 경기가 가까운 순, 그 뒤에 시각 미정 경기가 대회 진행 순서(단계 → 라운드 → 대진 번호 → 차수). 홈은 그 첫 경기를 뽑는다.
- 소비자: `GET /teams/:teamId/upcoming-games`(팀 상세·팀원 경기 출전 선택·"우리 팀 참가" 카드)와 홈 `teamActivity.nextGame` 만 `includeUntimedTournamentGames` 를 요청한다. 라인업 할 일·리마인더·전날 명단 확인은 넓히지 않는다. 이 변경으로 팀원의 경기 출전 선택 목록이 팀장의 팀 표와 같은 경기 집합(시각 미정 포함)을 본다.
- 화면: 홈 카드의 시간 자리에 "일정 미정"(카운트다운·진행 중 칩 없음), 아래 줄에 대회·라운드 이름, 팀원·팀장 모두 같은 카드. 팀 상세 목록의 옛 문구 "시간 미정" 도 "일정 미정" 으로 맞췄다.
- 계약 문서: `docs/api/domains/games.md`(upcoming-games), `docs/api/domains/home-notices-master.md`(`nextGame`).
