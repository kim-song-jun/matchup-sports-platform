/**
 * Task 21 — types for the live tournament operations console.
 *
 * These mirror the frozen REST/realtime contract in
 * `.project-artifacts/plans/teameet-team-tournament-operations-v1.md` ("Frozen REST and
 * idempotency contract" / "Frozen realtime contract") and the shipped
 * `apps/v1_api/src/games/**` DTOs/service responses (Task 18/20). Kept as a
 * dedicated domain file (not folded into `types/api.ts`) because this is a
 * large, self-contained surface.
 */

import type { V1LineupConfig, V1TeamMatchApiStatus } from './api';

export type GameSourceType = 'TEAM_MATCH' | 'TOURNAMENT_FIXTURE';
export type GameOperationsMode = 'ordinary-host' | 'tournament-leased';
/** API-authored TeamMatch context needed to bind an ordinary host console to its source. */
export interface TeamMatchGameOperationsContext {
  readonly teamMatchId: string;
  readonly gameId: string | null;
  readonly status: V1TeamMatchApiStatus;
  readonly isStandalone: boolean;
  readonly viewerCanManageHost: boolean;
}
export type GameState = 'SCHEDULED' | 'LIVE' | 'PAUSED' | 'ENDED' | 'CANCELLED';
export type GameSideKey = 'HOME' | 'AWAY';
/** 이슈 #375 — `HALFTIME`: 현재 피리어드는 `ENDED`로 닫혔지만 다음
 * 피리어드는 아직 `LIVE`로 열리지 않은 하프타임 구간(`end-period`가 다음
 * 피리어드 행에 쓰는 값, `start-period`가 `LIVE`로 옮긴다). */
export type GamePeriodState = 'SCHEDULED' | 'LIVE' | 'HALFTIME' | 'ENDED';
export type GameLineupState = 'DRAFT' | 'SUBMITTED' | 'LOCKED';

/** Server-authored realtime scope from the authenticated game detail response. */
export type GameRealtimeAuthorization =
  | { kind: 'staff'; subjectVersion: number }
  | { kind: 'platform_ops'; subjectVersion: 0 }
  | { kind: 'unscoped'; subjectVersion: 0 }
  | { kind: 'unavailable' };

/**
 * The October minimum event set is GOAL/CARD/FOUL; SUBSTITUTION and the
 * PERIOD_START/PERIOD_END/PAUSE/RESUME lifecycle markers are recorded by
 * explicit operator commands (see T1-0's `next_period` command and the
 * live console's period start/end buttons), not auto-emitted by the
 * backend. FOUL is a first-class `V1GameEventType` value (Task T1-3) —
 * it is no longer disguised as a `CORRECTION` event with
 * `payload.kind === 'FOUL'`. `CORRECTION` is reserved exclusively for
 * `GamesService.reverseEvent()`'s real reversal/undo path, which always
 * sets `reversesEventId`.
 */
export type GameEventType =
  | 'GOAL'
  | 'OWN_GOAL'
  | 'CARD'
  | 'FOUL'
  | 'SUBSTITUTION'
  | 'PERIOD_START'
  | 'PERIOD_END'
  | 'PAUSE'
  | 'RESUME'
  | 'CORRECTION'
  /** MD-QA #187: 기록된 사건의 시각 정정 행. `correctsEventId` 가 원본을 가리키고
   * `clockMs` 가 새 시각, `payload.previousClockMs`/`reason` 이 이전 시각·사유다.
   * 점수·카드 수에는 영향이 없다 — 원본 행은 그대로 남는다(append-only). */
  | 'TIME_CORRECTION';

/** `payload.card` is the established backend convention (see
 * `apps/v1_api/src/games/games.service.ts`'s `deriveTournamentRevision()` /
 * result-invariant mapping) — not `cardType`. */
export type GameCardColor = 'YELLOW' | 'RED';

export type GameActorRole =
  | 'team_manager'
  | 'team_owner'
  | 'opponent_manager'
  | 'platform_ops'
  | 'tournament_director'
  | 'field_operator'
  | 'support_readonly';

export interface GameSide {
  id: string;
  gameId: string;
  sideKey: GameSideKey;
  teamId: string | null;
  displayNameSnapshot: string;
  createdAt: string;
  updatedAt: string;
}

export interface GamePeriod {
  id: string;
  gameId: string;
  number: number;
  state: GamePeriodState;
  startedAt: string | null;
  endedAt: string | null;
  /** 이 피리어드가 지금까지 완료된 모든 일시정지 구간에서 쓴 누적 ms
   * (`resume`이 여러 번 접히며 쌓인다). 경과 시간 계산은 항상
   * `elapsedMatchMs()`(`@/lib/game-operations-clock`)를 거친다 — 화면 표시와
   * `freezeCapture()`가 각자 계산하면 반드시 어긋난다. */
  pausedTotalMs: number;
  /** 지금 열려 있는 일시정지 구간의 시작 시각, 일시정지 중이 아니면 null. */
  pausedAt: string | null;
}

export interface GameLineupParticipant {
  id: string;
  gameId: string;
  sideId: string;
  lineupId: string;
  /** 이 참가자가 가리키는 사용자 — 대회 경기 라인업을 등록 명단과 대조하는 열쇠.
   * 이 컬럼이 없던 시절의 라인업과 team-match 경로에서는 null이다. */
  userId: string | null;
  displayNameSnapshot: string;
  jerseyNumber: number | null;
  position: string | null;
  /** 피치 배치 좌표, 0~100 퍼센트(자기 진영 기준: y=0 골라인, y=100 하프라인). 둘 다 있거나 둘 다 없다. */
  positionX: number | null;
  positionY: number | null;
  /** 선발(true)/후보(false). 새로고침 시 후보 상태가 소실되던 결함을 고치는 컬럼(2026-08). */
  started: boolean;
  /** 명단 검인 — 현장에서 도착을 확인한 시각. null = 아직 확인 안 함.
   * `started`(팀이 제출한 계획)와 다른 축이다 — "선발인데 안 온 사람"을 표현하려면
   * 둘이 분리돼 있어야 한다(1차 대회 회고). */
  arrivedAt: string | null;
  /**
   * 현장 본인 확인(검인)용 실명·전화번호 — **대회 운영진에게만** 내려온다(`GET .../lineups`·`.../operations-lineup`·대진 라인업).
   * 운영 콘솔·결과 화면은 선수 이름을 `participantIdentityName` 으로 그린다(`실명 (닉네임)`).
   * 키가 없으면 이 화면을 보는 사람은 볼 권한이 없는 것이다(팀 매니저 등). null 은 볼 수 있는데 줄 값이 없는
   * 참가자(계정 없는 참가자·탈퇴 회원)다.
   */
  identity?: GameParticipantIdentity | null;
  createdAt: string;
  updatedAt: string;
}

export interface GameParticipantIdentity {
  realName: string | null;
  phone: string | null;
}

/** `GET .../lineup` response row — Task 21 added the `participants` array
 * (see `docs/api/domains/games.md`'s Task 21 addition note). */
export interface GameLineup {
  id: string;
  gameId: string;
  sideId: string;
  revision: number;
  state: GameLineupState;
  version: number;
  submittedAt: string | null;
  supersedesId: string | null;
  /** 포메이션 프리셋 라벨("4-4-2" 등), null이면 자유 배치. */
  formation: string | null;
  createdAt: string;
  updatedAt: string;
  invalidatedAt: string | null;
  participants: GameLineupParticipant[];
}

/** `GET /tournament-ops/tournaments/:tournamentId/fixtures/:fixtureId/lineup`
 * response — Task 21 changed this from a bare `GameLineup[]` to `{gameId,
 * lineups}` so a caller can resolve the fixture's `gameId` before any
 * lineup has ever been saved (see `docs/api/domains/tournament-operations.
 * md`'s Task 21 note). */
export interface FixtureLineupResponse {
  gameId: string;
  lineups: GameLineup[];
}

/** `lineup.substitutions`/`lineup.maxSubstitutions` from the game's pinned
 * competition config (`apps/v1_api/.../competition-config.types.ts`),
 * resolved server-side — the console decides whether to surface the rolling
 * quick-substitution mode from `mode`, never from a hardcoded sport name. */
export interface GameSubstitutionPolicy {
  mode: 'limited' | 'rolling';
  maxSubstitutions: number | null;
  /** 팀당 교체 기회(같은 시점에 함께 바꾸면 1번). 없으면 제한이 없다. */
  maxSubstitutionWindows?: number | null;
  halftimeSubstitutionFree?: boolean;
}

/** One configured period's `{durationMinutes, extraTime}`, index-aligned with
 * `GameDetail.periods` (array index `i` ↔ `GamePeriod.number === i + 1`) —
 * see `parsePeriodDurations` (`apps/v1_api/.../competition-config.parse.ts`)
 * for why the alignment is safe and why a malformed/legacy entry is `null`
 * rather than a guessed number. Added for the alpha "452′" clock-overrun
 * incident (2026-08): the operator console uses this to ask for
 * confirmation before submitting an event whose captured clock runs far
 * past its period's configured length (`isClockSuspicious`,
 * `lib/game-operations-clock.ts`). `null` overall means the pinned config
 * couldn't be read (or predates this field) — the console must skip the
 * check rather than fabricate a duration.
 */
export type GamePeriodDuration = { durationMinutes: number; extraTime: boolean } | null;

export interface GameDetail {
  id: string;
  sourceType: GameSourceType;
  state: GameState;
  version: number;
  lastSequence: number;
  competitionConfigVersionId: string;
  currentOfficialRevisionId: string | null;
  sides: GameSide[];
  periods: GamePeriod[];
  periodDurations: readonly GamePeriodDuration[] | null;
  lineups: GameLineup[];
  /** 서버가 pinned competition config에서 해석한 종목별 포지션 사전.
   * 운영 콘솔은 저장 코드(`GOLEIRO` 등)를 직접 노출하지 않고 이 사전의 `short`를 표시한다. */
  lineupConfig?: V1LineupConfig;
  actorRole: GameActorRole;
  realtimeAuthorization: GameRealtimeAuthorization;
  substitutionPolicy: GameSubstitutionPolicy;
  /**
   * 승부차기 입력 단계(운영 콘솔) 추가 — `GamesService.isKnockoutFixture`를
   * `GET /games/:gameId`에서도 그대로 재사용해 계산한다(새 필드일 뿐 스키마
   * 변경은 아니다). knockout(`V1TournamentGroup.phase !== 'group'`)이 아닌
   * 픽스처에서는 백엔드가 `end` 커맨드의 `payload.penalties`를
   * `TOURNAMENT_PENALTY_NOT_ALLOWED`로 거부한다 — 이 필드가 없으면 콘솔이
   * 조별리그 무승부에서도 "승부차기 시작" 버튼을 보여줬다가 마지막 제출에서만
   * 실패하는 깨진 UX가 된다(`operate-console.tsx`의 `penaltyShootoutEligible`
   * 참고). `groupId`가 없는 픽스처는 보수적으로 `false`.
   */
  isKnockoutFixture: boolean;
  /**
   * 이 대회의 승부차기 종료 판정 정책 — 서버가 pinned config 의 `result` 를 해석해
   * 내려준다(`parseResultPolicy`, `apps/v1_api/.../competition-config.parse.ts`).
   * `substitutionPolicy`/`periodDurations` 와 같은 형태다: 프런트는 config JSON 을
   * 직접 읽지 않는다.
   *
   * 의미는 `PenaltyShootoutPolicy`(`lib/penalty-shootout.ts`)에 한 번만 적는다 —
   * 판정을 실제로 수행하는 곳이 거기다.
   *
   * optional 인 이유는 이 필드가 없던 서버 응답(캐시된 쿼리·구버전 배포)에서도 콘솔이
   * 렌더돼야 하기 때문이다. 없으면 `penaltyShootoutOutcome` 의 기본값과 같은 FIFA 정규로
   * 읽는다 — 그쪽이 이전 동작보다 **엄격한** 쪽이라 안전한 폴백이다.
   */
  penaltyShootoutPolicy?: GamePenaltyShootoutPolicy;
  /**
   * 팀 파울 경고 기준(개) — 이 경기가 속한 대회·리그의 값을 서버가 해석해 내려준다. 팀 파울이 이 개수에
   * 이르면 콘솔이 "다음부터 세컨 페널티킥"으로 예고하고, 넘는 파울부터 "세컨 페널티킥"으로 알린다. 값을 비워 둔 대회·리그와 친선 경기는 기본값(5개)이다.
   *
   * optional 인 이유는 `penaltyShootoutPolicy` 와 같다 — 이 필드가 없던 서버 응답(캐시된 쿼리·구버전 배포)에서도
   * 콘솔이 렌더돼야 한다. 없으면 기본값(`DEFAULT_TEAM_FOUL_THRESHOLD`)으로 읽는다.
   */
  teamFoulThreshold?: number;
  /** 카드를 기록할 때 팀 파울에 넣을지 묻는가(풋살). 이 필드가 없던 서버 응답에서는 묻지 않고 전처럼 센다. */
  cardTeamFoulChoice?: boolean;
  /** 팀 파울을 세는 종목인가 — 축구는 false. */
  teamFoulsTracked?: boolean;
  /** 정규 시간 뒤에도 추가시간이 흐르고 운영자가 눌러야 끝나는가(축구). */
  stoppageTime?: boolean;
  /** 한 팀 선발 인원. 선발·후보를 나누는 종목(축구)만 값이 있다. */
  starterLimit?: number | null;
}

/** `result.penaltyShootout` from the game's pinned competition config, resolved
 * server-side (`parseResultPolicy`). See `GameDetail.penaltyShootoutPolicy`. */
export interface GamePenaltyShootoutPolicy {
  earlyStop: boolean;
  initialKicks?: number;
}

export interface GameEventRecord {
  id: string;
  gameId: string;
  sequence: number;
  clientEventId: string;
  payloadHash: string;
  type: GameEventType;
  sideId: string | null;
  participantId: string | null;
  assistParticipantId: string | null;
  period: number;
  clockMs: number;
  occurredAt: string;
  receivedAt: string;
  actorUserId: string;
  reversesEventId: string | null;
  /** MD-QA #187: TIME_CORRECTION 행만 채운다. 이 필드가 생기기 전 응답·픽스처에는 없다. */
  correctsEventId?: string | null;
  payload: Record<string, unknown>;
}

export interface GameEventGap {
  expectedSequence: number;
  availableFrom: number;
}

export interface GameEventsBackfill {
  events: GameEventRecord[];
  lastSequence: number;
  gap: GameEventGap | null;
}

/**
 * 이슈 #375 — 구 `next-period`(전반 종료를 누르면 곧장 후반까지 시작시켜
 * 되돌릴 수 없던 fused 커맨드)를 `end-period`(현재 피리어드만 종료 →
 * 하프타임)와 `start-period`(하프타임 → 다음 피리어드 시작)로 쪼갰고,
 * `revert-period`(하프타임 되돌리기)를 새로 추가했다. `next-period`는
 * 백엔드가 배포 호환용으로 당분간만 계속 받는 값이라(`GameCommandName.
 * next_period`의 @deprecated 문서, apps/v1_api) 이 프런트 타입에서는
 * 아예 제거한다 — 새로 빌드되는 콘솔은 이 값을 절대 보내지 않는다.
 */
export type GameCommandName = 'revert-start' | 'start' | 'pause' | 'resume' | 'end' | 'end-period' | 'start-period' | 'revert-period';

export interface GameCommandRequest {
  expectedVersion: number;
  clientCommandId: string;
  takeoverToken?: string;
  occurredAt: string;
  payload: Record<string, unknown>;
}

export interface GameMutationResult {
  gameId: string;
  state: GameState;
  version: number;
  durableCommandId: string;
  replayed: boolean;
}

export interface GameRevisionMutationResult extends GameMutationResult {
  replacement?: { fixtureId: string; gameId: string };
  revisionId: string;
  revision: number;
  revisionState: string;
}

/** The event payload actually appended (REST `POST .../events` /
 * WS `game.event.append`) — matches `AppendGameEventDto`. */
export interface GameEventAppendInput {
  expectedVersion: number;
  clientEventId: string;
  takeoverToken?: string;
  type: GameEventType;
  sideId?: string;
  participantId?: string;
  assistParticipantId?: string | null;
  period: number;
  clockMs: number;
  occurredAt: string;
  payload: Record<string, unknown>;
}

export interface GameEventAppendResult extends GameMutationResult {
  clientEventId: string;
  sequence: number;
}

/**
 * Request body for the atomic assist attach/detach command
 * (`POST /games/:gameId/events/:eventId/assist`) — mirrors the backend's
 * `AssignGoalAssistDto` (apps/v1_api/src/games/dto/game-event.dto.ts).
 *
 * Issue #376 fix: replaces the old two-step `attachAssist` flow that
 * reversed the GOAL and re-submitted a new one through the offline queue —
 * that raced `expectedVersion` (the queue's `submitEvent` closure could
 * still carry the pre-reversal version) and left the original, its
 * CORRECTION, and the resubmitted GOAL all visible as three rows in the
 * recorded-events list for one logical goal. This command updates the
 * original GOAL's `assistParticipantId` in place instead.
 *
 * `assistParticipantId: null` detaches a previously-attached assist — see
 * `AssignGoalAssistDto`'s backend doc comment for why detach shares this
 * command rather than getting a separate endpoint.
 */
export interface AssignGoalAssistRequest {
  expectedVersion: number;
  clientEventId: string;
  takeoverToken?: string;
  assistParticipantId: string | null;
}

export interface AssignGoalAssistResult extends GameMutationResult {
  event: GameEventRecord;
}

/** 경기 중 기록의 선수 바꾸기(`POST /games/:gameId/events/:eventId/player`) — 백엔드 `ChangeGameEventPlayerDto`. */
export interface ChangeGameEventPlayerRequest {
  expectedVersion: number;
  clientEventId: string;
  takeoverToken?: string;
  participantId: string;
}

/** 경기 중 카드의 팀 파울 여부 바꾸기(`POST /games/:gameId/events/:eventId/team-foul`) — 백엔드 `ChangeCardTeamFoulDto`. */
export interface ChangeCardTeamFoulRequest {
  expectedVersion: number;
  clientEventId: string;
  takeoverToken?: string;
  teamFoul: boolean;
}

export interface GameTakeoverGrant {
  gameId: string;
  takeoverToken: string;
  version: number;
  lastSequence: number;
  expiresAt: string;
}
