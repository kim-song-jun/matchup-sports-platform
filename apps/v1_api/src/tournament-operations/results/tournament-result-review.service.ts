import { replaceVoidedLeagueFixture } from '../../league-matches/replace-voided-league-fixture';
import { closeRevisionReviewSla } from './close-review-sla';
import { replaceVoidedFixture } from './replace-voided-fixture';
import { GamesService } from '../../games/games.service';
import { GameResultVoidProjectionService } from '../../game-operations/game-result-void-projection.service';
import { appendEventTimeCorrection, syncRevisionEventTimes } from '../../games/event-time-correction';
import { foldEventTimeCorrections } from '../../games/core/event-time-corrections';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Inject,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { resolveGameSource } from '../resolve-game-source';
import { commandConcurrencyConflict } from '../../games/command-concurrency-error';
import { assertPenaltyShootoutPersistable } from '../../games/core/penalty-shootout-outcome';
import { lacksSendOff, SEND_OFF_DUPLICATED_CODE, SEND_OFF_DUPLICATED_MESSAGE, SEND_OFF_MISSING_CODE, SEND_OFF_MISSING_MESSAGE } from '../../games/core/second-yellow';
import { parseLineupCatalog, parseResultPolicy } from '../../tournaments/competition-config/competition-config.parse';
import {
  Prisma,
  V1GameEventType,
  V1GamePeriodState,
  V1GameOutcomeReason,
  V1GameResultRevisionState,
  V1GameSourceType,
  V1GameState,
  V1OutboxStatus,
  V1TeamMatchStatus,
} from '@prisma/client';
import { loadLiveRecordGameIds } from '../../games/core/live-game-records';
import {
  OperationAuditWriterService,
  type CreateOperationAuditInput,
} from '../../common/audit/operation-audit-writer.service';
import {
  canonicalGameCommandPayloadHash,
  extractEndOutcome,
  extractEndPenalties,
  gameOperationAuditActor,
  toGameHttpException,
} from '../../games/games.service';
import {
  assertBracketResolvable,
  assertPenaltiesNotAllowed,
  needsKnockoutFixtureFacts,
  readStoredPenalties,
  requiresDecisiveResult,
  type StoredPenalties,
} from '../../games/core/knockout-penalties';
import { COMPETITION_ROSTER_RESYNC_TYPE } from '../../games/roster/roster-resync-events';
import { completeTeamMatchAtResultBoundary } from '../../games/team-match-result-boundary';
import {
  projectCanonicalAdvancement,
  reprojectCanonicalAdvancement,
  reverseCanonicalAdvancement,
  assertCanonicalDownstreamScheduled,
} from '../../game-operations/tournament-team-match-advancement';
import type { OfficialRevisionRow, OfficialRevisionRowRaw } from '../../game-operations/game-result-official-projection.types';
import { normalizeOfficialRevisionRow } from '../../game-operations/official-revision-row.normalizer';
import { officialRevisionRowSelect } from '../../game-operations/official-revision-row.query';
import { parseOfficialScore } from '../../game-operations/parse-official-score';
import {
  assertGameCommandContext,
  assertRevisionSupersession,
  assertRevisionTransition,
  GameContractError,
  resolveGameIdempotency,
  selectLineupParticipantsWithDraftFallback,
  validateGameResultInvariants,
  type RevisionFlow,
  type RevisionSupersessionPurpose,
} from '../../games/core';
import type {
  DurableGameCommandRecord,
  GameActorScope,
  GameCommandContext,
  GameIdempotencyDecision,
  GameResultEvent,
  GameResultInvariantInput,
  GameResultParticipant,
  GameRevisionMutationResult,
  GameScore,
} from '../../games/games.types';
import { PrismaService } from '../../prisma/prisma.service';
import { QUICK_RESULT_REASON_MARKER } from './quick-result.constants';
import type { QuickResultDto } from './quick-result.dto';
import { V1AuthUser } from '../../auth/v1-auth-user';
import { TournamentStaffAccessService } from '../../tournaments/staff/tournament-staff-access.service';
import type {
  AdminCorrectGameEventTimeDto,
  CreateGameResultCorrectionDto,
  GameResultCorrectionChangesDto,
  OfficializeGameResultRevisionDto,
  SupersedeAndSubmitGameResultRevisionDto,
  VoidGameResultRevisionDto,
} from './tournament-result-review.dto';

type Transaction = Prisma.TransactionClient;

type LockedTournamentGame = {
  id: string;
  sourceType: V1GameSourceType;
  teamMatchId: string | null;
  state: string;
  version: number;
  currentOfficialRevisionId: string | null;
  competitionConfigVersionId: string;
};

/**
 * The `V1GameOperationFlag` row's decision-relevant fields at the exact
 * moment `DIRECTOR_OFFICIALIZE` gated (or would have gated) a command. Both
 * the grant and denial audit rows for a director officialize/void carry this
 * so a later flag rollback/rollforward can never make an already-decided
 * command's audit trail look inconsistent with what actually gated it --
 * see G-3 in `.github/tasks/22-tournament-result-review-officialize.md`.
 */
type DirectorOfficializeFlagSnapshot = { value: string | null; version: number | null };

/**
 * Same shape as `GamesService`'s local `jsonInput`: strips `undefined` so a
 * plain DTO-shaped object is safe to hand to a Prisma `Json` column. This is
 * a trivial, standalone duplicate (not a re-export) because the original is
 * an unexported module-scope helper inside `games.service.ts`, a file this
 * lane (Todo 22) does not own and must not edit -- see the relocation report
 * for the full ownership rationale.
 */
function jsonInput(value: unknown): Prisma.InputJsonValue {
  return canonicalize(value) as Prisma.InputJsonValue;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, nested]) => nested !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, nested]) => [key, canonicalize(nested)]),
    );
  }
  return value;
}

function jsonObject(value: Prisma.JsonValue): Record<string, unknown> {
  if (value === null || Array.isArray(value) || typeof value !== 'object') {
    return {};
  }
  return value as Record<string, unknown>;
}

// Content shape shared by every endpoint that produces a fresh
// result-revision draft in this file: only `supersedeAndSubmit`
// (tournament resubmission after reject/request_supplement) today.
type ResultRevisionContentInput = {
  // `penalties`의 모양을 손으로 다시 적지 않는다 — 같은 모양을 여러 곳에 적어 두면
  // 새 키(예: `firstKickSideKey`)가 중간 레인에서 조용히 떨어진다. 단일 소스는
  // `GameScore['penalties']`(= `StoredPenalties`)다.
  score: { home: number; away: number; penalties?: StoredPenalties };
  actualParticipants: ReadonlyArray<{
    participantId: string;
    sideId: string;
    // `started` 는 여기 없다 — 정본 §3 이 선발/후보를 없앴고 결과 리비전은 출전자를
    // 전부 true 로 기록한다. DTO 가 보내오는 값은 읽지 않으므로 타입에서도 뺀다.
    minutesPlayed?: number;
    goals: number;
    cards: { yellow: number; red: number };
    goalkeeper: boolean;
  }>;
  mvpParticipantId?: string;
};

type QuickResultMutation = GameRevisionMutationResult & { score: GameScore };

export type AdminEventTimeCorrectionDetail = {
  eventId: string;
  correctionEventId: string;
  period: number;
  previousClockMs: number;
  clockMs: number;
  /** 골·카드 분 스냅샷이 바뀌어 새 공식 리비전이 섰을 때 대체된 리비전. 분이 그대로면 null. */
  supersededRevisionId: string | null;
};
export type QuickResultResponse = { gameId: string; revisionId: string; version: number; score: GameScore };

function quickResultConflict(code: string, message: string): ConflictException {
  return new ConflictException({ code, message });
}

type ResultCommandBoundaryInput = {
  gameId: string;
  action: string;
  staffAction: 'result_review' | 'result_officialize';
  /** 지정하면 권한 검사가 돌려준 역할이 이것일 때만 통과한다(어드민 전용 명령). */
  requiredRole?: 'platform_ops';
  /**
   * true 면 `requiredRole` 에 대회 디렉터 예외를 두지 않는다 — 확정 뒤 사건 시각 정정처럼
   * 플랫폼 운영자(owner·ops)만 할 수 있다고 정한 명령(MD-QA #187).
   */
  requiredRoleExclusive?: boolean;
  /** 감사 기록의 사유 칸. */
  auditReason?: string;
  userId: string;
  expectedVersion: number;
  headerIdempotencyKey: string | undefined;
  bodyCommandId: string;
  payload: unknown;
};

/**
 * Tournament result review, officialize, correction, and void -- Task 22.
 *
 * This service intentionally does NOT reuse `GamesService.withCommand`/
 * `resolveActor` (both `private`, and `games.service.ts` has no further
 * serial-ownership transfer to Todo 22 in the frozen plan). It reimplements
 * the same generic command-boundary shape (row lock, expectedVersion CAS,
 * `V1IdempotencyRecord` replay, transactional outbox, actor audit) using
 * only already-public, already-shipped building blocks: `games/core`'s
 * exported contract functions, `canonicalGameCommandPayloadHash`/
 * `gameOperationAuditActor`/`toGameHttpException` (all public exports of
 * `games.service.ts`, unmodified here), `OperationAuditWriterService`
 * (shared common infra), and `TournamentStaffAccessService` (Task 7's
 * already-shipped, already-audited staff/platform_ops authorization core)
 * for actor resolution in place of `GamesService.resolveActor`'s
 * tournament branch.
 */
/**
 * 새 리비전의 몰수·중단 표식을 정한다 (Task 165 BE-3).
 *
 * **미전송(또는 `null`)이면 base 를 승계한다** — 그래야 몰수로 끝난 경기의 정정·재제출이
 * 표식을 지우지 않는다(그 승계가 원래 있던 이유이고, 이의 수락 경로가 그것에 기대고 있다).
 *
 * ## 사유 검증은 `extractEndOutcome` 을 그대로 지난다
 * 이 저장소는 **몰수·중단에 사유를 필수**로 한다 — "나중에 왜 그 점수인지 설명할 수 있는
 * 유일한 기록" 이라서다(`GamesService.extractEndOutcome` 의 docblock). 여기서 그 규칙을
 * 다시 적으면 두 벌이 되고 한쪽만 바뀐다. **같은 순수 함수를 부른다**: 코드도
 * `GAME_OUTCOME_NOTE_REQUIRED` 로 같고, 공백만 있는 사유도 같은 자리에서 걸린다.
 *
 * (첫 구현은 공백·미전송을 조용히 `null` 로 접어 그 규칙을 우회했고, `@IsOptional` 이라
 * `null` 이 들어오면 `input.reason` 접근으로 500 이었다 — Copilot 리뷰가 잡았다.)
 */
function resolveOutcome(
  input: { reason: 'NORMAL' | 'FORFEIT' | 'ABANDONED'; note?: string } | null | undefined,
  base: { outcomeReason: V1GameOutcomeReason; outcomeNote: string | null },
): { outcomeReason: V1GameOutcomeReason; outcomeNote: string | null } {
  if (input === undefined || input === null) {
    return { outcomeReason: base.outcomeReason, outcomeNote: base.outcomeNote };
  }
  const extracted = extractEndOutcome({ outcomeReason: input.reason, outcomeNote: input.note });
  return { outcomeReason: extracted.outcomeReason, outcomeNote: extracted.note };
}

@Injectable()
export class TournamentResultReviewService {
  @Inject(GamesService)
  private readonly games!: GamesService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly staffAccess: TournamentStaffAccessService,
    private readonly auditWriter: OperationAuditWriterService,
  ) {}

  /**
   * 제출된(SUBMITTED) 결과를 **어드민·운영자가 그 자리에서 고쳐** 새 리비전으로 대체하고
   * 곧바로 제출한다. Task 166 전에는 base 가 REJECTED/SUPPLEMENT_REQUESTED 였다 — 즉
   * "어드민이 팀에게 되돌려 보냈고 팀이 다시 제출한다" 는 왕복을 전제했다. 정본 §4 가
   * 그 왕복을 없앴으므로(결과는 보내기 → 확인 한 단계) 이제 base 는 SUBMITTED 다.
   *
   * **팀 actor 는 여전히 불가능하다.** 이 명령은 `withResultCommand` 의
   * `staffAction: 'result_review'` 를 지나므로 스태프 배정 없는 팀장은 403 이다 — base
   * 상태를 넓힌 것이 권한을 넓힌 것은 아니다(회귀 스펙으로 고정).
   *
   * 상태가 어긋난 base 는 **한 행도 쓰지 않는다**(상태 검사가 create() 앞에서 던진다).
   */
  async supersedeAndSubmit(
    user: V1AuthUser,
    gameId: string,
    revisionId: string,
    headerIdempotencyKey: string | undefined,
    dto: SupersedeAndSubmitGameResultRevisionDto,
  ): Promise<GameRevisionMutationResult> {
    return this.withResultCommand(
      {
        gameId,
        action: 'result_revision_supersede_and_submit',
        staffAction: 'result_review',
        userId: user.id,
        expectedVersion: dto.expectedVersion,
        headerIdempotencyKey,
        bodyCommandId: dto.clientCommandId,
        payload: { revisionId, ...dto },
      },
      async (tx, game, context) => {
        await tx.$queryRaw`SELECT id FROM v1_game_result_revisions WHERE id = ${revisionId} FOR UPDATE`;
        const base = await tx.v1GameResultRevision.findFirst({ where: { id: revisionId, gameId } });
        if (base === null) {
          throw this.notFound('RESULT_REVISION_NOT_FOUND');
        }
        // The frozen contract names a dedicated code for this exact
        // precondition (distinct from the generic REVISION_MUST_BE_SUPERSEDED
        // used by void/correction). Task 166 added SUBMITTED — 되돌려 보내는 왕복이
        // 사라져 어드민이 그 자리에서 고친다. 레거시 두 상태는 contract 마이그레이션이
        // 그 행들을 CHANGE_REQUESTED 로 옮겨 base 가 될 행 자체가 없다(2026-09-03).
        // 그 밖에는 409 RESULT_RESUBMISSION_NOT_ALLOWED with zero new rows.
        if (base.state !== V1GameResultRevisionState.SUBMITTED) {
          throw new ConflictException({
            code: 'RESULT_RESUBMISSION_NOT_ALLOWED',
            message: '확인을 기다리는 결과만 고쳐서 다시 보낼 수 있어요. 화면을 새로고침해 주세요.',
          });
        }
        try {
          assertRevisionSupersession({
            baseGameId: base.gameId,
            successorGameId: gameId,
            baseRevisionId: base.id,
            supersedesRevisionId: base.id,
            baseState: base.state,
            successorState: V1GameResultRevisionState.DRAFT,
            purpose: 'TOURNAMENT_RESUBMISSION',
          });
        } catch (error) {
          if (error instanceof GameContractError) {
            throw toGameHttpException(error);
          }
          throw error;
        }
        // 재제출도 정정과 같은 참가자 가드를 통과해야 한다. `validateGameResultInvariants`
        // 만으로는 부족하다 — 그건 `sideId`가 이 게임의 side인지만 보고
        // (`game-invariants.ts`) participantId가 **이 게임의 참가자인지**는 보지
        // 않는다. 그 구멍을 정정 레인에서만 막으면 재제출이라는 같은 HTTP
        // 도달 가능 레인으로 남의 경기 participantId가 그대로 들어온다.
        // `validateGameResultInvariants` **앞에** 두는 것은 의도적이다: 같은 결함에
        // 두 레인이 같은 코드(422 `PARTICIPANT_INVALID`)를 돌려주게 만든다.
        await this.assertRevisionParticipantsValid(tx, gameId, base.id, dto);
        const score = await this.assertPenaltiesForRevision(tx, game, base.score, dto.score);
        let missingScorer: boolean;
        if (dto.goalEvents !== undefined) {
          missingScorer = await this.assertGoalTimelineConsistent(
            tx,
            gameId,
            score,
            dto.actualParticipants,
            dto.goalEvents,
          );
        } else {
          const invariant = await this.resultInvariantInput(tx, game, { ...dto, score });
          try {
            validateGameResultInvariants(invariant);
          } catch (error) {
            if (error instanceof GameContractError) {
              throw toGameHttpException(error);
            }
            throw error;
          }
          missingScorer = invariant.missingScorer;
        }
        // The `v1_guard_result_participant_mutation` trigger (see
        // prisma/migrations/20260729000100_v1_game_operations) only permits
        // inserting `v1_game_result_participants` rows while the owning
        // revision is still DRAFT. The successor must therefore be created
        // in DRAFT (the schema default), get its participants attached, and
        // only then transition to SUBMITTED -- creating it pre-SUBMITTED
        // and attaching participants after would violate the trigger.
        const successor = await tx.v1GameResultRevision.create({
          data: {
            gameId,
            revision: await this.nextRevisionNumber(tx, gameId),
            score: jsonInput(score),
            goalEvents:
              dto.goalEvents !== undefined
                ? jsonInput(dto.goalEvents)
                : base.goalEvents === null
                  ? undefined
                  : jsonInput(base.goalEvents),
            eventsHash: dto.eventsHash,
            missingScorer,
            mvpParticipantId: dto.mvpParticipantId,
            // 몰수·중단 표식과 사유를 승계한다. 빠뜨리면 기본값 NORMAL 로 떨어져 몰수로
            // 끝난 경기가 재제출 한 번에 정상 종료로 둔갑한다(games.service.ts의
            // 어시스트 동기화 승계와 동일한 이유 — Copilot 리뷰 지적 재현).
            ...resolveOutcome(dto.outcome, base),
            reason: dto.reason,
            createdByActorType: 'USER',
            createdByUserId: user.id,
            supersedesId: base.id,
          },
        });
        await tx.v1GameResultParticipant.createMany({
          data: dto.actualParticipants.map((participant) => ({
            resultRevisionId: successor.id,
            participantId: participant.participantId,
            sideId: participant.sideId,
            // **명단 = 출전자**(정본 §3) — 결과 행이 있다는 것이 곧 출전이다.
            started: true,
            minutesPlayed: participant.minutesPlayed,
            goals: participant.goals,
            assists: participant.assists ?? 0,
            fouls: participant.fouls ?? 0,
            cards: jsonInput(participant.cards),
            goalkeeper: participant.goalkeeper,
          })),
        });
        this.assertTransition({
          from: successor.state,
          to: V1GameResultRevisionState.SUBMITTED,
          flow: 'STANDARD',
        });
        const submitted = await tx.v1GameResultRevision.update({
          where: { id: successor.id },
          data: { state: V1GameResultRevisionState.SUBMITTED, submittedAt: new Date() },
        });
        const updated = await tx.v1Game.update({
          where: { id: gameId },
          data: { version: { increment: 1 } },
        });
        // Fresh 24h/48h SLA, exactly like the original GAME_RESULT_SUBMITTED
        // path -- the resubmission is a brand-new review, not a continuation.
        await this.writeOutbox(
          tx,
          `game:${gameId}:revision:${submitted.revision}:submitted`,
          gameId,
          'GAME_RESULT_SUBMITTED',
          { revisionId: submitted.id },
          submitted.id,
        );
        return {
          gameId,
          state: updated.state,
          version: updated.version,
          durableCommandId: context.durableCommandId,
          replayed: false,
          revisionId: submitted.id,
          revision: submitted.revision,
          revisionState: submitted.state,
        };
      },
    );
  }

  /**
   * Officializes a SUBMITTED revision (STANDARD flow, tournament review
   * pass) or a correction DRAFT created via createResultCorrection
   * (CORRECTION flow). platform_ops always; tournament_director only while
   * DIRECTOR_OFFICIALIZE is 'on' for leagues; assigned tournament directors always have this permission. Atomically swaps the game's current
   * official pointer and writes the same GAME_RESULT_OFFICIAL outbox event
   * the team-match approve path already uses, so the existing projection
   * worker (facts/cache/bracket/terminal/watermarks) applies unchanged.
   */
  async officializeResultRevision(
    user: V1AuthUser,
    gameId: string,
    revisionId: string,
    headerIdempotencyKey: string | undefined,
    dto: OfficializeGameResultRevisionDto,
  ): Promise<GameRevisionMutationResult> {
    return this.withResultCommand(
      {
        gameId,
        action: 'result_revision_officialize',
        staffAction: 'result_officialize',
        userId: user.id,
        expectedVersion: dto.expectedVersion,
        headerIdempotencyKey,
        bodyCommandId: dto.clientCommandId,
        payload: { revisionId, ...dto },
      },
      async (tx, game, context) => {
        await tx.$queryRaw`SELECT id FROM v1_game_result_revisions WHERE id = ${revisionId} FOR UPDATE`;
        const revision = await tx.v1GameResultRevision.findFirst({ where: { id: revisionId, gameId } });
        if (revision === null) {
          throw this.notFound('RESULT_REVISION_NOT_FOUND');
        }
        const expectedPreviewHash = this.projectionPreviewHash(revision);
        if (dto.projectionPreviewHash.toLowerCase() !== expectedPreviewHash) {
          throw new ConflictException({
            code: 'PROJECTION_PREVIEW_MISMATCH',
            message: '미리 본 내용과 지금 결과가 달라요. 화면을 새로고침해 다시 확인해 주세요.',
          });
        }
        // 승격 시점의 얇은 안전망(2026-08-19 alpha 감사 F-4). 승부차기 검증은 지금까지
        // **DRAFT 를 만드는 시점에만** 걸렸다 — 결함 있는 빌드나 면제 경로로 만들어진
        // 리비전은 나중에 그대로 공식이 될 수 있었고, 실제로 알파에 그런 DRAFT 가 남아 있다.
        //
        // **킥 수는 요구하지 않는다**(`requireKickCounts: false`). 이 자리는 *저장된 값을
        // 승격*하는 곳이라, 요구하면 킥 수가 생기기 전에 만들어진 리비전이 영구히 공식화
        // 불가가 된다 — 운영자가 승격 화면에서 킥 수를 채워 넣을 수단도 없다. 잡는 것은
        // "킥 수가 있는데 그 값이 정책상 결판이 아닌" 경우로 좁힌다.
        await this.assertStoredPenaltiesPersistable(tx, game, revision.score);
        const flow: RevisionFlow =
          revision.state === V1GameResultRevisionState.DRAFT ? 'CORRECTION' : 'STANDARD';
        this.assertTransition({ from: revision.state, to: V1GameResultRevisionState.OFFICIAL, flow });
        if (flow === 'CORRECTION') {
          // A correction draft must still be superseding the game's *current*
          // official pointer at officialize time -- if that pointer moved
          // (e.g. a void landed first), this correction is stale and must
          // not silently resurrect an old base.
          if (revision.supersedesId === null || revision.supersedesId !== game.currentOfficialRevisionId) {
            throw new ConflictException({
              code: 'REVISION_MUST_BE_SUPERSEDED',
              message: '이 결과는 이미 다른 처리로 바뀌었어요. 화면을 새로고침해 주세요.',
            });
          }
        } else {
          // Issue #376 follow-up: `GamesService.syncAssistsIntoSubmittedRevision`
          // (ASSIST_SYNC purpose) can now supersede a SUBMITTED revision with a
          // fresh successor WITHOUT ever changing the predecessor's own `state`
          // column away from SUBMITTED -- see that method's doc comment for why
          // no other value in the enum honestly fits "auto-superseded, no
          // reviewer decision". That means a STANDARD-flow officialize target
          // can be stale (superseded) even while its own `state` still reads
          // SUBMITTED, which the CORRECTION-flow check above cannot catch (it
          // only runs for DRAFT). Mirror the same staleness check in the other
          // direction: refuse to officialize any revision that a NEWER revision
          // has already superseded, so a stale reviewer view (or a stale cached
          // revisionId) can never confirm outdated assist data as official --
          // exactly the class of bug this whole follow-up exists to close.
          const supersededBy = await tx.v1GameResultRevision.findFirst({
            where: { supersedesId: revision.id },
            select: { id: true },
          });
          if (supersededBy !== null) {
            throw new ConflictException({
              code: 'REVISION_MUST_BE_SUPERSEDED',
              message: '이 결과는 이미 다른 처리로 바뀌었어요. 화면을 새로고침해 주세요.',
            });
          }
          // Task 166 contract: 위 승계 검사는 "더 새 리비전이 이 행을 대체했나" 만 본다 —
          // **이 경기에 이미 공식 결과가 있나** 는 보지 않는다. 그래서 승계되지 않은 옛
          // 리비전이 SUBMITTED 로 남아 있으면 그대로 확정돼 `currentOfficialRevisionId` 를
          // 빼앗을 수 있었다. 공식 결과가 이미 있는 경기를 다시 확정하는 정당한 경로는
          // **정정(CORRECTION)** 뿐이고, 그쪽은 위 분기가 "base 가 현재 공식 리비전" 을
          // 이미 강제한다. STANDARD 흐름은 첫 확정 전용이므로 여기서 닫는다.
          //
          // contract 마이그레이션(20260903150000)이 옛 반려 행을 되살릴지 얼릴지 가를 때
          // 이 구멍을 조건으로 썼는데, 정책이 구멍에 기대는 건 한 번이면 족하다 — 코드가
          // 스스로 닫는다.
          if (game.currentOfficialRevisionId !== null) {
            throw new ConflictException({
              code: 'RESULT_ALREADY_OFFICIAL',
              message: '이미 확정된 결과가 있어요. 결과 고치기를 이용해 주세요.',
            });
          }
        }
        const previousOfficialRevisionId =
          flow === 'CORRECTION' ? game.currentOfficialRevisionId : null;
        const officialized = await tx.v1GameResultRevision.update({
          where: { id: revision.id },
          data: { state: V1GameResultRevisionState.OFFICIAL, officialAt: new Date() },
        });
        const updated = await tx.v1Game.update({
          where: { id: gameId },
          data: { version: { increment: 1 }, currentOfficialRevisionId: revision.id },
        });
        // `GameResultBracketProjectionService.project` gates advancement on
        if (game.teamMatchId !== null) {
          await completeTeamMatchAtResultBoundary(tx, game.teamMatchId, user.id, 'result_officialized');
          const canonicalRevision = await this.loadOfficialRevisionRow(tx, officialized.id);
          if (canonicalRevision !== null && canonicalRevision.tournamentTeamMatchId !== null) {
            if (previousOfficialRevisionId !== null) {
              const previousRevision = await this.loadOfficialRevisionRow(tx, previousOfficialRevisionId);
              if (previousRevision !== null && previousRevision.tournamentTeamMatchId !== null) {
                const previousState = await tx.v1GameResultRevision.findUnique({
                  where: { id: previousOfficialRevisionId },
                  select: { state: true },
                });
                if (previousState?.state === V1GameResultRevisionState.VOID) {
                  await projectCanonicalAdvancement(
                    tx,
                    canonicalRevision,
                    parseOfficialScore(canonicalRevision.score),
                  );
                } else {
                  await reprojectCanonicalAdvancement(
                    tx,
                    canonicalRevision,
                    parseOfficialScore(canonicalRevision.score),
                    previousRevision,
                    parseOfficialScore(previousRevision.score),
                  );
                }
              }
            } else {
              await projectCanonicalAdvancement(
                tx,
                canonicalRevision,
                parseOfficialScore(canonicalRevision.score),
              );
            }
          }
        }
        await this.writeOutbox(
          tx,
          `game:${gameId}:revision:${officialized.revision}:officialize`,
          gameId,
          'GAME_RESULT_OFFICIAL',
          { revisionId: officialized.id },
          officialized.id,
        );
        return {
          gameId,
          state: updated.state,
          version: updated.version,
          durableCommandId: context.durableCommandId,
          replayed: false,
          revisionId: officialized.id,
          revision: officialized.revision,
          revisionState: officialized.state,
        };
      },
    );
  }

  /**
   * Voids the game's current OFFICIAL revision by appending an immutable
   * VOID revision and swapping the current pointer to it. Blocks with
   * 409 NEXT_FIXTURE_CONFLICT before the pointer swap when a downstream
   * bracket fixture already advanced past 'scheduled' -- un-advancing a
   * team that is already live/finished downstream is not safe.
   *
   * The base-state check is inlined here (`base.state !== OFFICIAL`) rather
   * than routed through `games/core`'s `assertRevisionSupersession`, so this
   * lane needs no `'VOID'` member added to that shared, already-shipped
   * (Todo 6) `RevisionSupersessionPurpose` union -- see the relocation
   * report for why that avoids touching a file outside this lane's
   * ownership.
   */
  async voidResultRevision(
    user: V1AuthUser,
    gameId: string,
    revisionId: string,
    headerIdempotencyKey: string | undefined,
    dto: VoidGameResultRevisionDto,
  ): Promise<GameRevisionMutationResult> {
    if (dto.confirmationText !== '결과 무효') throw new UnprocessableEntityException({ code: 'RESULT_VOID_CONFIRMATION_REQUIRED', message: '확인 문구에 결과 무효를 정확히 입력해 주세요.' });
    if (!dto.reason?.trim()) throw new UnprocessableEntityException({ code: 'RESULT_VOID_REASON_REQUIRED', message: '무효 사유를 입력해 주세요.' });
    return this.withResultCommand(
      {
        gameId,
        action: 'result_revision_void',
        staffAction: 'result_officialize',
        userId: user.id,
        expectedVersion: dto.expectedVersion,
        headerIdempotencyKey,
        bodyCommandId: dto.clientCommandId,
        payload: { revisionId, ...dto },
        auditReason: dto.reason,
      },
      async (tx, game, context) => {
        await tx.$queryRaw`SELECT id FROM v1_game_result_revisions WHERE id = ${revisionId} FOR UPDATE`;
        const revision = await tx.v1GameResultRevision.findFirst({ where: { id: revisionId, gameId } });
        if (revision === null) {
          throw this.notFound('RESULT_REVISION_NOT_FOUND');
        }
        const restoreVoided = dto.resetToScheduled === true && revision.state === V1GameResultRevisionState.VOID;
        if (game.currentOfficialRevisionId !== revisionId || revision.state !== V1GameResultRevisionState.OFFICIAL && !restoreVoided) {
          throw new ConflictException({
            code: 'REVISION_MUST_BE_SUPERSEDED',
            message: '지금 확정된 결과만 무효로 할 수 있어요. 화면을 새로고침해 주세요.',
          });
        }
        const canonicalRevision = game.teamMatchId !== null
          ? await this.loadOfficialRevisionRow(tx, revision.id)
          : null;
        if (dto.resetToScheduled === true && canonicalRevision === null) throw new ConflictException({ code: 'FIXTURE_RESET_NOT_ALLOWED', message: '공식 결과의 경기 정보를 확인해 주세요.' });
        if (restoreVoided && !canonicalRevision?.tournamentTeamMatchId && !canonicalRevision?.leagueId) throw new ConflictException({ code: 'FIXTURE_RESET_NOT_ALLOWED', message: '대회와 정규리그 대진만 시작 전으로 돌릴 수 있어요.' });
        if (canonicalRevision !== null && canonicalRevision.tournamentTeamMatchId !== null) {
          await this.assertNoLockedDownstreamTeamMatch(tx, game.teamMatchId!);
        }
        if (!restoreVoided && game.teamMatchId !== null) {
          if (canonicalRevision !== null && canonicalRevision.tournamentTeamMatchId !== null) {
            await reverseCanonicalAdvancement(
              tx,
              canonicalRevision,
              parseOfficialScore(revision.score),
            );
          }
        }
        const voidRevision = restoreVoided ? revision : await tx.v1GameResultRevision.create({
          data: {
            gameId,
            revision: await this.nextRevisionNumber(tx, gameId),
            state: V1GameResultRevisionState.VOID,
            score: jsonInput(revision.score),
            goalEvents: revision.goalEvents === null ? undefined : jsonInput(revision.goalEvents),
            eventsHash: revision.eventsHash,
            missingScorer: revision.missingScorer,
            mvpParticipantId: revision.mvpParticipantId,
            // 몰수·중단 표식과 사유를 승계한다. VOID 리비전 자체는 공개 화면에
            // 점수를 노출하지 않지만(showOfficialResult가 state==='OFFICIAL'을
            // 요구), 이후 VOID_REENTRY 정정이 이 리비전을 base로 승계하므로
            // 여기서 빠뜨리면 재입력 시점에 몰수 사실이 사라진다.
            outcomeReason: revision.outcomeReason,
            outcomeNote: revision.outcomeNote,
            reason: dto.reason,
            createdByActorType: 'USER',
            createdByUserId: user.id,
            supersedesId: revision.id,
            submittedAt: new Date(),
            officialAt: new Date(),
          },
        });
        const updated = await tx.v1Game.update({
          where: { id: gameId },
          data: { version: { increment: 1 }, currentOfficialRevisionId: voidRevision.id },
        });
        await this.closeReviewSla(tx, revision.id, dto.reason);
        let replacement: { fixtureId: string; gameId: string } | undefined;
        if (dto.resetToScheduled === true && canonicalRevision?.leagueId && game.teamMatchId) {
          // 완료 판정이 새 예정 경기를 볼 수 있게 교체를 먼저 끝낸다.
          replacement = await replaceVoidedLeagueFixture(tx, this.games, canonicalRevision.leagueId, game.teamMatchId, user.id, voidRevision.id);
        } else if (dto.resetToScheduled === true && canonicalRevision?.tournamentTeamMatchId) {
          await new GameResultVoidProjectionService().projectInTransaction(tx, voidRevision.id);
          replacement = await replaceVoidedFixture(tx, this.games, canonicalRevision.tournamentTeamMatchId, context, this.auditWriter, dto.reason);
        }
        await this.writeOutbox(
          tx,
          `game:${gameId}:revision:${voidRevision.revision}:${replacement ? 'void-reset' : 'voided'}`,
          gameId,
          'GAME_RESULT_VOIDED',
          { revisionId: voidRevision.id, supersedesId: restoreVoided ? revision.supersedesId : revision.id, ...(replacement ? { replacement } : {}) },
          voidRevision.id,
        );
        return {
          gameId,
          state: updated.state,
          version: updated.version,
          durableCommandId: context.durableCommandId,
          replayed: false,
          revisionId: voidRevision.id,
          revision: voidRevision.revision,
          revisionState: voidRevision.state,
          ...(replacement ? { replacement } : {}),
        };
      },
    );
  }

  /**
   * Creates a same-game superseding DRAFT correction of the current
   * OFFICIAL revision. The prior official pointer stays authoritative
   * until the correction is separately officialized -- creation alone
   * never swaps currentOfficialRevisionId.
   *
   * `baseRevisionId` must be the game's CURRENT `currentOfficialRevisionId`,
   * not merely any revision whose stored `state` happens to be `OFFICIAL`:
   * once a revision is superseded (by a later correction's officialize, or
   * by a void), its own `state` column stays `OFFICIAL` forever -- only the
   * game's separate `currentOfficialRevisionId` pointer moves. Checking
   * `base.state === OFFICIAL` alone (the original defect this fixes) would
   * let an operator open a correction draft against a stale, already
   * superseded revision; `officializeResultRevision`'s own CORRECTION-flow
   * re-check blocks that draft from ever being officialized later
   * (`409 REVISION_MUST_BE_SUPERSEDED`), so the defect was not exploitable
   * end-to-end, but the stale draft could still be created and left
   * dangling with no test covering the path. This method now rejects it at
   * creation time instead.
   */
  async createResultCorrection(
    user: V1AuthUser,
    gameId: string,
    headerIdempotencyKey: string | undefined,
    dto: CreateGameResultCorrectionDto,
  ): Promise<GameRevisionMutationResult> {
    return this.withResultCommand(
      {
        gameId,
        action: 'result_correction_create',
        staffAction: 'result_review',
        userId: user.id,
        expectedVersion: dto.expectedVersion,
        headerIdempotencyKey,
        bodyCommandId: dto.clientCommandId,
        payload: dto,
      },
      async (tx, game, context) => {
        await tx.$queryRaw`SELECT id FROM v1_game_result_revisions WHERE id = ${dto.baseRevisionId} FOR UPDATE`;
        const base = await tx.v1GameResultRevision.findFirst({
          where: { id: dto.baseRevisionId, gameId },
        });
        if (base === null) {
          throw this.notFound('RESULT_REVISION_NOT_FOUND');
        }
        // See the method doc: the base must be the game's CURRENT official
        // pointer, not merely stuck at OFFICIAL in its own `state` column.
        if (game.currentOfficialRevisionId !== base.id) {
          throw new ConflictException({
            code: 'REVISION_MUST_BE_SUPERSEDED',
            message: '지금 확정된 결과만 고칠 수 있어요. 화면을 새로고침해 주세요.',
          });
        }
        try {
          assertRevisionSupersession({
            baseGameId: base.gameId,
            successorGameId: gameId,
            baseRevisionId: base.id,
            supersedesRevisionId: base.id,
            baseState: base.state,
            successorState: V1GameResultRevisionState.DRAFT,
            purpose:
              base.state === V1GameResultRevisionState.VOID
                ? ('VOID_REENTRY' satisfies RevisionSupersessionPurpose)
                : ('CORRECTION' satisfies RevisionSupersessionPurpose),
          });
        } catch (error) {
          if (error instanceof GameContractError) {
            throw toGameHttpException(error);
          }
          throw error;
        }
        await this.assertRevisionParticipantsValid(tx, gameId, base.id, dto.changes);
        const score = await this.assertPenaltiesForRevision(tx, game, base.score, dto.changes.score);
        // 이 레인은 `validateGameResultInvariants`를 **부르지 않는다**
        // (`assertCorrectionParticipantsValid` docblock의 이유: 이벤트 로그 자체가
        // 정정 대상일 수 있고 ENDED 게임은 새 이벤트를 받을 수 없다 — 켜면 정당한
        // 정정이 422로 막힌다). 그러나 `missingScorer`는 교차검증이 아니라 이벤트
        // 스트림에서 계산되는 **사실**이므로 supersede 경로와 같은 출처를 쓴다.
        // 예전엔 `false`를 하드코딩해, 정정 한 번으로 "득점자 미상 골이 있다"는
        // 경고가 조용히 사라졌다 — 그러면 아무도 그 골의 득점자를 채워 넣지 않는다.
        const missingScorer =
          dto.changes.goalEvents !== undefined
            ? await this.assertGoalTimelineConsistent(
                tx,
                gameId,
                score,
                dto.changes.actualParticipants,
                dto.changes.goalEvents,
              )
            : (await this.resultInvariantInput(tx, game, { ...dto.changes, score })).missingScorer;
        const draft = await tx.v1GameResultRevision.create({
          data: {
            gameId,
            revision: await this.nextRevisionNumber(tx, gameId),
            score: jsonInput(score),
            goalEvents:
              dto.changes.goalEvents !== undefined
                ? jsonInput(dto.changes.goalEvents)
                : base.goalEvents === null
                  ? undefined
                  : jsonInput(base.goalEvents),
            eventsHash: dto.changes.eventsHash,
            missingScorer,
            mvpParticipantId: dto.changes.mvpParticipantId,
            // 몰수·중단 표식과 사유를 승계한다. 빠뜨리면 기본값 NORMAL 로 떨어져 몰수로
            // 끝난 경기가 정정 한 번에 정상 종료로 둔갑한다(games.service.ts의
            // 어시스트 동기화 승계와 동일한 이유 — Copilot 리뷰 지적 재현).
            ...resolveOutcome(dto.changes.outcome, base),
            reason: dto.reason,
            createdByActorType: 'USER',
            createdByUserId: user.id,
            supersedesId: base.id,
          },
        });
        await tx.v1GameResultParticipant.createMany({
          data: dto.changes.actualParticipants.map((participant) => ({
            resultRevisionId: draft.id,
            participantId: participant.participantId,
            sideId: participant.sideId,
            // **명단 = 출전자**(정본 §3) — 결과 행이 있다는 것이 곧 출전이다.
            started: true,
            minutesPlayed: participant.minutesPlayed,
            goals: participant.goals,
            assists: participant.assists ?? 0,
            fouls: participant.fouls ?? 0,
            cards: jsonInput(participant.cards),
            goalkeeper: participant.goalkeeper,
          })),
        });
        const updated = await tx.v1Game.update({
          where: { id: gameId },
          data: { version: { increment: 1 } },
        });
        return {
          gameId,
          state: updated.state,
          version: updated.version,
          durableCommandId: context.durableCommandId,
          replayed: false,
          revisionId: draft.id,
          revision: draft.revision,
          revisionState: draft.state,
        };
      },
    );
  }

  /**
   * MD-QA #187 — 결과 확정(OFFICIAL) 뒤 사건 시각 정정. 플랫폼 운영자(owner·ops)만, 사유와 함께.
   *
   * 대회 디렉터도 확정 뒤에는 이 명령을 쓸 수 없다(`requiredRoleExclusive`). 경계는 다른 결과 명령과
   * 같다(경기 행 잠금 · expectedVersion · Idempotency-Key = clientCommandId · 감사 기록). 원본 사건은
   * 고치지 않고 TIME_CORRECTION 행을 덧붙인 뒤, 공식 리비전의 골·카드 분 스냅샷이 바뀌면 같은 점수·
   * 같은 선수 기록의 후속 OFFICIAL 리비전으로 대체한다(`syncRevisionEventTimes`, 경기별 명단 출전 정정과
   * 같은 방식). 점수가 그대로라 진출·순위는 바뀌지 않는다. 확정 전 경기는 409 — 운영 콘솔 경로를 쓴다.
   */
  async correctOfficialEventTime(
    user: V1AuthUser,
    gameId: string,
    eventId: string,
    headerIdempotencyKey: string | undefined,
    dto: AdminCorrectGameEventTimeDto,
  ): Promise<GameRevisionMutationResult & { replayed: boolean; eventTimeCorrection: AdminEventTimeCorrectionDetail }> {
    return this.withResultCommand(
      {
        gameId,
        action: 'event_time_correct_official',
        staffAction: 'result_review',
        requiredRole: 'platform_ops',
        requiredRoleExclusive: true,
        auditReason: dto.reason.trim(),
        userId: user.id,
        expectedVersion: dto.expectedVersion,
        headerIdempotencyKey,
        bodyCommandId: dto.clientCommandId,
        payload: { eventId, ...dto },
      },
      async (tx, game, context) => {
        const official =
          game.currentOfficialRevisionId === null
            ? null
            : await tx.v1GameResultRevision.findUnique({ where: { id: game.currentOfficialRevisionId } });
        if (official === null || official.state !== V1GameResultRevisionState.OFFICIAL) {
          throw new ConflictException({
            code: 'RESULT_NOT_OFFICIAL',
            message: '아직 확정되지 않은 결과예요. 운영 콘솔에서 시각을 고쳐 주세요.',
          });
        }
        const sequenceRow = await tx.v1Game.findUniqueOrThrow({
          where: { id: gameId },
          select: { lastSequence: true },
        });
        const appended = await appendEventTimeCorrection(tx, {
          gameId,
          eventId,
          clockMs: dto.clockMs,
          reason: dto.reason,
          lane: 'PLATFORM_ADMIN',
          clientEventId: dto.clientCommandId,
          payloadHash: context.payloadHash,
          actorUserId: user.id,
          lastSequence: sequenceRow.lastSequence,
          competitionConfigVersionId: game.competitionConfigVersionId,
        });
        const synced = await syncRevisionEventTimes(tx, {
          gameId,
          base: official,
          reason: `어드민 사건 시각 정정: ${dto.reason.trim()}`,
          createdBy: { actorType: 'USER', userId: user.id },
        });
        return {
          gameId,
          state: appended.state as GameRevisionMutationResult['state'],
          version: appended.version,
          durableCommandId: context.durableCommandId,
          replayed: false,
          revisionId: synced?.revisionId ?? official.id,
          revision: synced?.revision ?? official.revision,
          revisionState: V1GameResultRevisionState.OFFICIAL,
          eventTimeCorrection: {
            eventId: appended.target.id,
            correctionEventId: appended.correction.id,
            period: appended.target.period,
            previousClockMs: appended.previousClockMs,
            clockMs: dto.clockMs,
            supersededRevisionId: synced?.supersedesRevisionId ?? null,
          },
        };
      },
    );
  }

  /**
   * 플랫폼 어드민이 점수만으로 경기를 곧바로 공식 확정한다(대진 편집기의 빠른 입력).
   *
   * 득점 기록이 없는 경기에서만 열린다 — 기록이 있으면 정정 화면의 몫이다. 확정 이후의 모든 후속 처리
   * (진출·순위·전적·알림)는 일반 확정과 같은 `GAME_RESULT_OFFICIAL` 워커가 한다.
   */
  async quickResult(
    user: V1AuthUser,
    gameId: string,
    dto: QuickResultDto,
    idempotencyKey: string | undefined,
  ): Promise<QuickResultResponse> {
    await this.assertQuickResultSupported(gameId);
    const result = await this.withResultCommand<QuickResultMutation>(
      {
        gameId,
        action: 'quick_result',
        staffAction: 'result_officialize',
        requiredRole: 'platform_ops',
        userId: user.id,
        expectedVersion: dto.expectedVersion,
        headerIdempotencyKey: idempotencyKey,
        bodyCommandId: dto.clientCommandId,
        payload: dto,
      },
      (tx, game, context) => this.enterQuickResult(tx, game, context, user.id, dto),
    );
    return { gameId: result.gameId, revisionId: result.revisionId, version: result.version, score: result.score };
  }

  /**
   * 대회·정규 리그 팀매치가 아니면(친선 등) 409 로 닫는다. `withResultCommand` 는 이런 게임을 404 로
   * 닫으므로 거기서는 이 코드를 낼 수 없다 — 어드민 게이트를 지난 호출자에게만 닿도록 컨트롤러가
   * 이 메서드보다 먼저 `getMutationAdmin` 을 호출한다.
   */
  private async assertQuickResultSupported(gameId: string): Promise<void> {
    const game = await this.prisma.v1Game.findUnique({
      where: { id: gameId },
      select: { sourceType: true, teamMatchId: true },
    });
    if (game === null) {
      throw this.notFound();
    }
    if ((await resolveGameSource(this.prisma, game)) === null) {
      throw quickResultConflict('QUICK_RESULT_UNSUPPORTED', '대회와 정규 리그 경기만 점수를 바로 확정할 수 있어요.');
    }
  }

  private async enterQuickResult(
    tx: Transaction,
    game: LockedTournamentGame,
    context: GameCommandContext,
    userId: string,
    dto: QuickResultDto,
  ): Promise<QuickResultMutation> {
    if (game.teamMatchId === null) {
      throw this.notFound('GAME_NOT_FOUND');
    }
    const teamMatchId = game.teamMatchId;

    // 1. 입장: 최초 입력(SCHEDULED + 리비전 없음) 또는 무효 뒤 재입력(ENDED + 현재 포인터가 마지막 VOID 리비전).
    const latest = await tx.v1GameResultRevision.findFirst({
      where: { gameId: game.id },
      orderBy: { revision: 'desc' },
      select: { id: true, revision: true, state: true },
    });
    const isFresh = game.state === V1GameState.SCHEDULED && latest === null;
    const voidBase =
      game.state === V1GameState.ENDED &&
      latest !== null &&
      latest.state === V1GameResultRevisionState.VOID &&
      latest.id === game.currentOfficialRevisionId
        ? latest
        : null;
    if (!isFresh && voidBase === null) {
      throw quickResultConflict(
        'QUICK_RESULT_NOT_AVAILABLE',
        '진행 중이거나 결과가 이미 있는 경기는 점수를 바로 확정할 수 없어요. 확정된 결과는 정정을 써 주세요.',
      );
    }

    // 2. 취소된 경기. 리그 취소는 게임을 건드리지 않아 게임 상태로는 못 거른다. 무효는 팀매치 상태를
    //    되돌리지 않으므로 재입력만 completed 를 허용한다.
    const teamMatch = await tx.v1TeamMatch.findUnique({ where: { id: teamMatchId }, select: { status: true } });
    const playable =
      teamMatch !== null &&
      (teamMatch.status === V1TeamMatchStatus.matched ||
        (voidBase !== null && teamMatch.status === V1TeamMatchStatus.completed));
    if (!playable) {
      throw quickResultConflict('QUICK_RESULT_FIXTURE_CANCELLED', '취소된 경기는 점수를 확정할 수 없어요.');
    }

    // 3. 득점 기록이 있으면 라이브 기록이 정본이다. 「경기 시작 취소」로 되돌린 기록은 세지 않는다.
    if (await this.gameHasLiveRecords(tx, game.id)) {
      throw quickResultConflict(
        'QUICK_RESULT_HAS_LIVE_RECORDS',
        '득점 기록이 있는 경기는 결과 정정 화면에서 고쳐 주세요.',
      );
    }

    // 4. 양 팀 확정.
    const sides = await tx.v1GameSide.findMany({
      where: { gameId: game.id },
      select: { id: true, teamId: true },
    });
    if (sides.length !== 2 || sides.some((side) => side.teamId === null)) {
      throw quickResultConflict('QUICK_RESULT_TEAMS_REQUIRED', '두 팀이 모두 정해진 경기만 점수를 확정할 수 있어요.');
    }

    // 5. 명단: 양 사이드 출전자 1명 이상 + 이 경기의 명단 재계산이 끝나 있을 것. 자리 배정 직후 명단은
    //    비동기로 채워져서, 그 사이에 확정하면 출전자 0명인 불변 확정본이 남는다.
    const [lineups, candidates, pendingResync, config] = await Promise.all([
      tx.v1GameLineup.findMany({
        where: { gameId: game.id, invalidatedAt: null },
        select: { id: true, sideId: true, revision: true, state: true },
      }),
      tx.v1GameParticipant.findMany({
        where: { gameId: game.id },
        orderBy: { id: 'asc' },
        select: { id: true, sideId: true, lineupId: true, position: true },
      }),
      tx.v1OutboxEvent.count({
        where: {
          type: COMPETITION_ROSTER_RESYNC_TYPE,
          aggregateType: 'GAME',
          aggregateId: game.id,
          status: { in: [V1OutboxStatus.PENDING, V1OutboxStatus.PROCESSING, V1OutboxStatus.RETRY] },
        },
      }),
      tx.v1CompetitionConfigVersion.findUnique({
        where: { id: game.competitionConfigVersionId },
        select: { lineup: true },
      }),
    ]);
    const roster = selectLineupParticipantsWithDraftFallback(candidates, lineups);
    if (pendingResync > 0) {
      throw quickResultConflict(
        'QUICK_RESULT_ROSTER_SYNCING',
        '명단을 맞추는 중이에요. 잠시 후 다시 눌러 주세요.',
      );
    }
    // 재계산이 끝났는데도 출전자가 없으면 기다려도 달라지지 않는다 — 팀에 등록된 선수가 없는 경우다.
    if (!sides.every((side) => roster.some((player) => player.sideId === side.id))) {
      throw quickResultConflict(
        'QUICK_RESULT_ROSTER_EMPTY',
        '참가 명단에 선수가 없는 팀이 있어요. 선수를 등록하거나, 경기를 시작해 운영 콘솔에서 익명으로 기록해 주세요.',
      );
    }

    // 6. 승부차기: 기존 검증 순서·코드 그대로. base 점수는 null 로 넘겨 무효된 옛 승부차기를 승계하지 않고,
    //    이벤트가 0건이라 킥 수는 요구되지 않는다.
    const score = await this.assertPenaltiesForRevision(tx, game, null, dto.score);

    if (voidBase !== null) {
      try {
        assertRevisionSupersession({
          baseGameId: game.id,
          successorGameId: game.id,
          baseRevisionId: voidBase.id,
          supersedesRevisionId: voidBase.id,
          baseState: voidBase.state,
          successorState: V1GameResultRevisionState.DRAFT,
          purpose: 'VOID_REENTRY',
        });
      } catch (error) {
        if (error instanceof GameContractError) {
          throw toGameHttpException(error);
        }
        throw error;
      }
    }

    // 7. 쓰기. 참가자 insert 트리거가 DRAFT 리비전만 허용하므로 초안 → 참가자 → 확정 순서다.
    const goalkeeperPositionCode =
      parseLineupCatalog(config?.lineup ?? null).positions.find((position) => position.goalkeeper === true)?.code ??
      'GK';
    const now = new Date();
    const draft = await tx.v1GameResultRevision.create({
      data: {
        gameId: game.id,
        revision: (latest?.revision ?? 0) + 1,
        score: jsonInput(score),
        goalEvents: jsonInput([]),
        eventsHash: canonicalGameCommandPayloadHash([]),
        missingScorer: false,
        reason: QUICK_RESULT_REASON_MARKER,
        createdByActorType: 'USER',
        createdByUserId: userId,
        ...(voidBase === null ? {} : { supersedesId: voidBase.id }),
      },
    });
    await tx.v1GameResultParticipant.createMany({
      data: roster.map((player) => ({
        resultRevisionId: draft.id,
        participantId: player.id,
        sideId: player.sideId,
        started: true,
        goals: 0,
        assists: 0,
        fouls: 0,
        cards: jsonInput({ yellow: 0, red: 0 }),
        goalkeeper: player.position === goalkeeperPositionCode,
      })),
    });
    this.assertTransition({ from: draft.state, to: V1GameResultRevisionState.OFFICIAL, flow: 'ADMIN_QUICK' });
    const officialized = await tx.v1GameResultRevision.update({
      where: { id: draft.id },
      data: { state: V1GameResultRevisionState.OFFICIAL, submittedAt: now, officialAt: now },
    });
    const updated = await tx.v1Game.update({
      where: { id: game.id },
      data: {
        state: V1GameState.ENDED,
        version: { increment: 1 },
        currentOfficialRevisionId: officialized.id,
      },
    });
    await tx.v1GamePeriod.updateMany({
      where: { gameId: game.id, state: { in: [V1GamePeriodState.LIVE, V1GamePeriodState.HALFTIME] } },
      data: { state: V1GamePeriodState.ENDED, endedAt: now },
    });

    // 8. 일반 확정과 같은 후속 호출. 진출은 결과 경계(팀매치 completed)가 먼저 서야 한다.
    await completeTeamMatchAtResultBoundary(tx, teamMatchId, userId, 'admin_quick_result');
    const canonicalRevision = await this.loadOfficialRevisionRow(tx, officialized.id);
    if (canonicalRevision !== null && canonicalRevision.tournamentTeamMatchId !== null) {
      await projectCanonicalAdvancement(tx, canonicalRevision, parseOfficialScore(canonicalRevision.score));
    }
    await this.writeOutbox(
      tx,
      `game:${game.id}:revision:${officialized.revision}:officialize`,
      game.id,
      'GAME_RESULT_OFFICIAL',
      { revisionId: officialized.id },
      officialized.id,
    );
    return {
      gameId: game.id,
      state: updated.state,
      version: updated.version,
      durableCommandId: context.durableCommandId,
      replayed: false,
      revisionId: officialized.id,
      revision: officialized.revision,
      revisionState: officialized.state,
      score,
    };
  }

  // ─── command boundary ─────────────────────────────────────────────────────

  /**
   * Reimplements `GamesService.withCommand`'s generic shape (row lock,
   * expectedVersion CAS, `V1IdempotencyRecord` replay, transactional
   * outbox-adjacent audit) for tournament-scoped result actions, resolving
   * the actor through `TournamentStaffAccessService` instead of
   * `GamesService.resolveActor` -- see the class doc for why this is a
   * parallel implementation rather than a call into `GamesService`.
   */
  private async withResultCommand<T extends GameRevisionMutationResult>(
    input: ResultCommandBoundaryInput,
    mutate: (tx: Transaction, game: LockedTournamentGame, context: GameCommandContext) => Promise<T>,
  ): Promise<T & { replayed: boolean }> {
    // Populated only on the DIRECTOR_OFFICIALIZE denial path below, then
    // written *after* the `catch` observes the transaction has rolled back.
    // An interactive `$transaction` callback that throws rolls back every
    // write the callback made -- including an audit row inserted moments
    // before the throw -- so the denial audit cannot be written with `tx`
    // inside the same callback that then denies the command; it must be
    // written as its own, separate statement once the callback's rollback
    // has already happened.
    let deniedAuditInput: CreateOperationAuditInput | null = null;
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM v1_games WHERE id = ${input.gameId} FOR UPDATE`;
          const game = await tx.v1Game.findUnique({
            where: { id: input.gameId },
            select: {
              id: true,
              sourceType: true,
              teamMatchId: true,
              state: true,
              version: true,
              currentOfficialRevisionId: true,
              competitionConfigVersionId: true,
            },
          });
          if (game === null) {
            throw this.notFound();
          }
          // **이 한 줄이 콘솔의 유일한 출처 경계다.** 다섯 개 공개 명령이 전부 이
          // Every live review command uses the canonical TeamMatch resolver;
          // regular-league TeamMatch games remain on this shared console path.
          const source = await resolveGameSource(tx, game, input.action === 'result_revision_void');
          if (source === null) {
            throw this.notFound();
          }
          if (game.sourceType !== V1GameSourceType.TEAM_MATCH || game.teamMatchId === null) {
            throw this.notFound('GAME_NOT_FOUND');
          }
          const principal = await this.staffAccess.assertAccess(
            {
              userId: input.userId,
              action: input.staffAction,
              // 대회와 **같은 함수**를 지난다. 리그 거울엔 스태프 배정이 보통 없지만,
              // 플랫폼 관리자와 대회 운영자는 배정 없이도 통과하는 것이 원래 규칙이라
              // 그대로 성립한다 — 배정 없는 일반 사용자는 여전히 403 이다.
              // ⚠️ 미정인 `fixtureId`/`fieldId`는 **키 자체를 뺀다.** `undefined` 를 담아 보내면
              // 정책 파서가 `hasOwn` 으로 "있다" 고 보고 값이 stable id 가 아니라며
              // 리소스 전체를 무효로 만든다 → 플랫폼 관리자까지 STAFF_SCOPE_DENIED
              // (실측: 이 한 줄 때문에 리그 경기가 권한에서 막혔다).
              resource: {
                tournamentId: source.tournamentId,
                ...(source.fixtureId === null ? {} : { fixtureId: source.fixtureId }),
                ...(source.fieldId === null ? {} : { fieldId: source.fieldId }),
              },
            },
            tx,
          );
          // Active, scoped tournament directors manage all tournament results. League policy remains separate.
          const fullTournamentDirector = principal.role === 'tournament_director' && source.tournamentKind !== 'regular_league';
          if (
            input.requiredRole !== undefined &&
            principal.role !== input.requiredRole &&
            (input.requiredRoleExclusive === true || !fullTournamentDirector)
          ) {
            throw new ForbiddenException({
              code: 'PERMISSION_DENIED',
              message: '플랫폼 운영자만 쓸 수 있는 기능이에요.',
            });
          }
          const actor: GameActorScope = {
            actorType: 'USER',
            actorUserId: input.userId,
            role: principal.role,
            tournamentId: source.tournamentId,
            ...(source.fixtureId === null ? {} : { fixtureId: source.fixtureId }),
            ...(source.fieldId === null ? {} : { fieldId: source.fieldId }),
            authorizationSubject: principal.authorizationSubject,
          };
          const payloadHash = canonicalGameCommandPayloadHash(input.payload);
          const context = this.assertCommandContext({
            actor,
            expectedVersion: input.expectedVersion,
            currentVersion: input.expectedVersion,
            headerIdempotencyKey: input.headerIdempotencyKey ?? '',
            bodyClientCommandId: input.bodyCommandId,
            payloadHash,
          });
          // The DIRECTOR_OFFICIALIZE gate is evaluated only after the command
          // context exists so both the grant and a denial can carry the same
          // stable `requestId` (the durable command ID) an eventual success
          // audit would use. A rejected officialize/void attempt is itself
          // security-relevant (director privilege-escalation probing) and
          // must leave the same kind of append-only `V1OperationAudit` trail
          // a successful command does -- not just a bare 403 with nothing
          // written. `directorOfficializeFlag` is the flag's exact
          // value/version *at the moment this command evaluated it*.
          let directorOfficializeFlag: DirectorOfficializeFlagSnapshot | null = null;
          if (input.staffAction === 'result_officialize' && principal.role === 'tournament_director' && !fullTournamentDirector) {
            directorOfficializeFlag = await this.readDirectorOfficializeFlagSnapshot(tx);
            if (directorOfficializeFlag.value !== 'on') {
              deniedAuditInput = {
                actor: gameOperationAuditActor(actor),
                requestId: context.durableCommandId,
                action: `${input.action.toUpperCase()}_DENIED`,
                targetType: 'GAME',
                targetId: input.gameId,
                occurredAt: new Date(),
                before: { version: game.version, state: game.state },
                after: {
                  denied: true,
                  code: 'DIRECTOR_OFFICIALIZE_DISABLED',
                  actorRole: principal.role,
                  authorizationSubject: principal.authorizationSubject,
                  directorOfficializeFlag,
                },
                tournamentId: source.tournamentId,
                teamMatchId: game.teamMatchId,
              };
              throw new ForbiddenException({
                code: 'DIRECTOR_OFFICIALIZE_DISABLED',
                message: '이 대회에서는 대회 운영자가 결과를 확정하거나 무효로 할 수 없어요. 플랫폼 관리자에게 요청해 주세요.',
              });
            }
          }
          const existing = await tx.v1IdempotencyRecord.findUnique({
            where: {
              actorUserId_action_resourceType_resourceId_idempotencyKey: {
                actorUserId: input.userId,
                action: input.action,
                resourceType: 'GAME',
                resourceId: input.gameId,
                idempotencyKey: context.durableCommandId,
              },
            },
          });
          const decision = this.resolveIdempotency<T>(
            existing === null
              ? null
              : {
                  payloadHash: existing.payloadHash,
                  responseStatus: existing.responseStatus,
                  responseBody: existing.responseBody as unknown as T,
                },
            payloadHash,
          );
          if (decision.kind === 'REPLAY') {
            return { ...decision.responseBody, replayed: true };
          }
          if (source.archived) throw this.notFound();
          this.assertCommandContext({
            actor,
            expectedVersion: input.expectedVersion,
            currentVersion: game.version,
            headerIdempotencyKey: input.headerIdempotencyKey ?? '',
            bodyClientCommandId: input.bodyCommandId,
            payloadHash,
          });
          const response = await mutate(tx, game, context);
          await tx.v1IdempotencyRecord.create({
            data: {
              actorUserId: input.userId,
              action: input.action,
              resourceType: 'GAME',
              resourceId: input.gameId,
              idempotencyKey: context.durableCommandId,
              payloadHash,
              responseStatus: 200,
              responseBody: jsonInput(response),
              expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            },
          });
          await this.auditWriter.create(tx, {
            actor: gameOperationAuditActor(actor),
            requestId: context.durableCommandId,
            action: input.action.toUpperCase(),
            targetType: 'GAME',
            targetId: input.gameId,
            occurredAt: new Date(),
            before: { version: game.version, state: game.state },
            after: {
              revisionId: response.revisionId,
              revision: response.revision,
              revisionState: response.revisionState,
              version: response.version,
              actorRole: principal.role,
              authorizationSubject: principal.authorizationSubject,
              ...(directorOfficializeFlag === null ? {} : { directorOfficializeFlag }),
              ...(fullTournamentDirector ? { authorizationPolicy: 'assigned_tournament_full_management' } : {}),
              ...('eventTimeCorrection' in response
                ? { eventTimeCorrection: response.eventTimeCorrection as AdminEventTimeCorrectionDetail }
                : {}),
              ...('replacement' in response ? { replacement: response.replacement as { fixtureId: string; gameId: string } } : {}),
            },
            ...(input.auditReason === undefined ? {} : { reason: input.auditReason }),
            tournamentId: source.tournamentId,
            teamMatchId: game.teamMatchId,
          });
          return { ...response, replayed: false };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (deniedAuditInput !== null) {
        // The rollback described above has already happened by this point,
        // so this write uses `this.prisma` directly (a fresh statement, not
        // `tx`) and is the *only* place the denial audit is ever persisted.
        await this.auditWriter.create(this.prisma, deniedAuditInput);
      }
      if (error instanceof Error && error.message.startsWith('BRACKET_')) {
        throw new ConflictException({ code: 'NEXT_FIXTURE_CONFLICT', message: '다음 경기의 상태 또는 팀 배정을 확인해 주세요.' });
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' || error.code === 'P2002')
      ) {
        throw commandConcurrencyConflict();
      }
      throw error;
    }
  }

  private resolveIdempotency<T>(
    existing: DurableGameCommandRecord<T> | null,
    payloadHash: string,
  ): GameIdempotencyDecision<T> {
    try {
      return resolveGameIdempotency<T>(existing, payloadHash);
    } catch (error) {
      if (error instanceof GameContractError) {
        throw toGameHttpException(error);
      }
      throw error;
    }
  }

  private assertCommandContext(input: {
    actor: GameActorScope;
    expectedVersion: number;
    currentVersion: number;
    headerIdempotencyKey: string;
    bodyClientCommandId: string;
    payloadHash: string;
  }): GameCommandContext {
    try {
      return assertGameCommandContext(input);
    } catch (error) {
      if (error instanceof GameContractError) {
        throw toGameHttpException(error);
      }
      throw error;
    }
  }

  /**
   * Reads the DIRECTOR_OFFICIALIZE flag's current `{ value, version }` with
   * no caching -- callers re-evaluate this on every command, exactly as the
   * gate this replaces did (`assertDirectorOfficializeEnabled` originally),
   * so a flag rollback takes effect on the very next call.
   */
  private async readDirectorOfficializeFlagSnapshot(
    tx: Transaction,
  ): Promise<DirectorOfficializeFlagSnapshot> {
    const flag = await tx.v1GameOperationFlag.findUnique({
      where: { key: 'DIRECTOR_OFFICIALIZE' },
      select: { value: true, version: true },
    });
    return { value: flag?.value ?? null, version: flag?.version ?? null };
  }

  private assertTransition(input: { from: V1GameResultRevisionState; to: V1GameResultRevisionState; flow: RevisionFlow }): void {
    try {
      assertRevisionTransition(input);
    } catch (error) {
      if (error instanceof GameContractError) {
        throw toGameHttpException(error);
      }
      throw error;
    }
  }

  private async nextRevisionNumber(tx: Transaction, gameId: string): Promise<number> {
    const latest = await tx.v1GameResultRevision.findFirst({
      where: { gameId },
      orderBy: { revision: 'desc' },
      select: { revision: true },
    });
    return (latest?.revision ?? 0) + 1;
  }

  /**
   * The reconstructable "projection preview" confirmation hash for
   * officialize: a client can independently recompute this from the
   * `GET .../result-revisions` response (score/eventsHash/mvpParticipantId
   * are already frozen once the revision left DRAFT), so a stale or
   * tampered confirmation is rejected before OFFICIAL is ever written.
   */
  private projectionPreviewHash(revision: {
    score: Prisma.JsonValue;
    goalEvents: Prisma.JsonValue | null;
    eventsHash: string;
    mvpParticipantId: string | null;
  }): string {
    return canonicalGameCommandPayloadHash({
      score: revision.score,
      goalEvents: revision.goalEvents,
      eventsHash: revision.eventsHash,
      mvpParticipantId: revision.mvpParticipantId,
    });
  }

  private async loadOfficialRevisionRow(
    tx: Transaction,
    revisionId: string,
  ): Promise<OfficialRevisionRow | null> {
    const rows = await tx.$queryRaw<Array<Omit<OfficialRevisionRowRaw, 'officialAt'> & { officialAt: Date | null }>>`
      ${officialRevisionRowSelect()}
      WHERE revision.id = ${revisionId}
    `;
    const row = rows[0];
    if (row === undefined || row.officialAt === null) return null;
    return normalizeOfficialRevisionRow({ ...row, officialAt: row.officialAt });
  }

  private async closeReviewSla(tx: Transaction, revisionId: string, reason: string): Promise<void> {
    await closeRevisionReviewSla(tx, revisionId, reason);
  }

  /**
   * Canonical tournament TeamMatches use Details and TeamMatch advancement
   * edges. Locking the target TeamMatch, Details, and game in stable id order
   * makes confirm/correction/void fail synchronously if the next match has
   * already started or completed; league-only TeamMatches have no Details and
   * therefore have no downstream bracket to gate.
   */
  private async assertNoLockedDownstreamTeamMatch(tx: Transaction, sourceTeamMatchId: string): Promise<void> {
    try {
      await assertCanonicalDownstreamScheduled(tx, sourceTeamMatchId);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('BRACKET_')) {
        throw new ConflictException({ code: 'NEXT_FIXTURE_CONFLICT', message: '다음 경기의 상태 또는 팀 배정을 확인해 주세요.' });
      }
      throw error;
    }
  }

  /**
   * 이 파일이 새 리비전을 만드는 두 경로(`supersedeAndSubmit`,
   * `createResultCorrection`) 공용 승부차기 검증. **저장할 score를** 돌려주며,
   * 반환값을 그대로 저장해야 한다 — 클라이언트가 보낸 객체를 그대로 저장하면
   * 아래 두 구멍이 그대로 DB로 들어간다.
   *
   * 세 단계 모두 `end` 레인과 같은 함수를 쓴다(레인마다 규칙을 복제하지 않는
   * 것이 이 변경의 요점이다):
   *  1. `extractEndPenalties` — 형태·결정성. DTO를 강타입화해도
   *     (`GameScoreDto.penalties`) `penalties: null`은 여전히 통과하고
   *     (`@IsOptional()`이 null을 건너뛴다) `{home:3,away:3}`(동점 승부차기)도
   *     통과한다. 둘 다 저장되면 아웃박스의 `parseOfficialPenalties` /
   *     `resolveWinnerSide`가 throw해 잡이 6회 재시도 끝에 POISONED로 남는다.
   *     422 `TOURNAMENT_PENALTY_INVALID`로 커맨드 자리에서 거부한다.
   *  2. `assertPenaltiesNotAllowed` — 조별리그 픽스처거나 정규시간에 이미
   *     승자가 났으면 409 `TOURNAMENT_PENALTY_NOT_ALLOWED`.
   *  3. `assertBracketResolvable` — 승부차기로도 해결되지 않는 결선 무승부를 409
   *     `TOURNAMENT_PENALTY_REQUIRED`로 거부한다. 이 가드가 없으면 그 리비전이
   *     그대로 공식이 되고 브래킷 프로젝션이 POISONED로 죽어, 운영자는 "성공"만
   *     보고 다음 라운드 대진이 영영 비어 있는 것을 나중에 안다.
   *
   * ## base 리비전의 승부차기 승계 (이게 없으면 정정 자체가 막힌다)
   *
   * 정정·재제출 폼은 승부차기를 **보낼 수도, 생략할 수도 있다.** 예전에는 폼이 평평한
   * `{home, away}`만 보냈고(여분 필드는 `GameScoreDto`의 `forbidNonWhitelisted`에 걸려
   * 400이었다 — 알파 실측) 클라이언트 타입 `V1GameResultScoreInput`에 penalties 필드
   * 자체가 없었지만, 지금은 `PenaltyScoreDto`에 선언된 키(`home`/`away`/`firstKickSideKey`)를
   * 그대로 실어 보낸다(`result-edit-modal.tsx`의 `readSubmittablePenalties`). 한편 `end`
   * 레인이 이미 결선 무승부를 막으므로 **공식이 된 결선 무승부 경기는 예외 없이
   * `score.penalties`를 갖는다.**
   *
   * 그래서 클라이언트가 penalties를 생략했다는 사실만으로 3단계를 적용하면,
   * 승부차기로 결정된 모든 결선 경기가 "득점자 오기입 하나 고치기"조차 409로
   * 거부되고 폼에는 승부차기 입력란이 없어 그 지시를 만족시킬 방법이 없다 —
   * 사용자가 보고한 바로 그 화면이 영구히 막힌다. 그건 POISONED를 하드 블록으로
   * 바꾸는 게 아니라 정상 흐름을 차단하는 회귀다.
   *
   * 그래서 penalties가 생략됐고 **정정 후 정규시간이 여전히 동점일 때만** base
   * 리비전에 저장된 값을 승계한다(`readStoredPenalties`). 정정이 정규시간을
   * 결정적으로 바꿨다면(1-1 → 2-1) 승부차기는 의미가 없어 승계하지 않는다 —
   * 승계하면 `assertPenaltiesNotAllowed`가 "이미 승자가 났다"로 거부해 그것도
   * 막다른 길이 된다. 승계된 값은 다시 1·2단계를 통과하므로, 승계가 검증을
   * 우회하는 문은 아니다.
   */
  private async assertPenaltiesForRevision(
    tx: Transaction,
    game: LockedTournamentGame,
    baseScore: Prisma.JsonValue,
    score: { home: number; away: number; penalties?: StoredPenalties },
  ): Promise<GameScore> {
    const submitted = extractEndPenalties({ penalties: score.penalties });
    const regulation: GameScore = { home: score.home, away: score.away };
    // 결정적 스코어 + 승부차기 없음이면 어떤 fact도 판정을 바꾸지 않고 승계할
    // 것도 없다(승계는 정규시간 동점일 때만) — 잠금 구간에서 질의하지 않는다.
    if (!needsKnockoutFixtureFacts(regulation, submitted)) {
      return regulation;
    }
    if (game.teamMatchId === null) {
      throw this.notFound('GAME_NOT_FOUND');
    }
    const facts = await this.readTeamMatchKnockoutFacts(tx, game.teamMatchId);
    if (submitted !== undefined) {
      // 클라이언트가 킥 수·우회 표식을 빠뜨렸으면 **base 에서 메운다.** 정정 폼에는
      // 승부차기 입력란이 아예 없어(2026-08-18 실측: 폼 필드 186개 중 0개) 폼이 보내는
      // 값은 언제나 base 를 재조립한 것인데, 재조립이 세 키만 옮기면 정정 한 번에
      // 킥 수와 "우회로 닫았다"는 감사 기록이 **영구히 사라진다**(되살릴 화면이 없다).
      //
      // 점수가 base 와 다를 때는 메우지 않는다 — 그때의 base 킥 수는 다른 승부차기를
      // 설명하는 값이라, 옮기면 `home <= takenHome` 같은 불변식이 조용히 깨진다.
      // The parser normalizes false to absence. Keep the explicit opt-out for base audit inheritance.
      const carriedOver = this.carryPenaltyAuditFields(submitted, baseScore, score.penalties?.operatorOverride !== false);
      const applied = assertPenaltiesNotAllowed(regulation, carriedOver, facts);
      // 정정이 승부차기를 **새로 쓰는가**를 base 와 비교해 판정한다. 새로 쓰는 것이면
      // `end` 와 똑같이 킥 수를 요구하고, base 를 그대로 옮기는 것이면 면제한다.
      //
      // 이 구분이 없으면 정정이 `end` 의 우회로가 된다 — 2026-08-18 알파 교차 측정에서
      // 같은 `{home:9, away:0}` 이 `end` 에선 422, 정정에선 201 로 저장됐다. 반대로
      // 무조건 요구하면 킥 수가 생기기 전에 저장된 리비전의 정정이 영구히 막힌다.
      const base = readStoredPenalties(baseScore);
      const inheritedFromBase =
        base !== undefined && base.home === carriedOver.home && base.away === carriedOver.away;
      // 정정 레인에도 **결판 판정을 건다.** 예전에는 이 레인이 `assertPenaltiesNotAllowed`
      // 하나만 통과시켜, `end` 가 422 로 막는 값(킥 수가 말이 안 되는 승부차기)을 정정으로는
      // 그대로 저장할 수 있었다 — 게이트를 한 레인에만 달면 다른 레인이 우회로가 된다.
      // 킥 수가 없는 레거시 승계는 `assertPenaltyShootoutPersistable` 가 그대로 통과시킨다.
      // 킥 수가 없으면 관문이 정책을 보지 않는다(`assertPenaltyShootoutPersistable` 계약) —
      // 잠금 구간에서 쓸모없는 config 질의를 하지 않도록 여기서 먼저 갈라 준다.
      const needsPolicy = carriedOver.takenHome !== undefined && carriedOver.takenAway !== undefined;
      const policy = needsPolicy
        ? parseResultPolicy(
            (
              await tx.v1CompetitionConfigVersion.findUnique({
                where: { id: game.competitionConfigVersionId },
                select: { result: true },
              })
            )?.result ?? null,
          )
        : { earlyStop: true };
      // 기록할 이벤트가 없는 경기(어드민 빠른 입력)는 킥 수를 대조할 대상이 없어 요구하지 않는다.
      const requireKickCounts =
        !inheritedFromBase && !needsPolicy && (await this.gameHasLiveRecords(tx, game.id));
      assertPenaltyShootoutPersistable(carriedOver, policy, { requireKickCounts });
      return applied;
    }
    // 승계는 "무승부를 그대로 두면 브래킷이 멈추는" 픽스처에서만 한다
    // (`requiresDecisiveResult` — `assertBracketResolvable`과 **같은** 술어).
    // 조별리그처럼 무승부가 정상인 픽스처에까지 승계하면
    // `assertPenaltiesNotAllowed`가 "조별리그엔 승부차기를 기록할 수 없다"로
    // 그 정정을 거부해, 승부차기가 잘못 저장된 레거시 조별 경기를 고칠 방법이
    // 사라진다(승계하지 않으면 그 정정이 잘못된 값을 정상적으로 걷어낸다).
    const carried =
      regulation.home === regulation.away && requiresDecisiveResult(facts)
        ? readStoredPenalties(baseScore)
        : undefined;
    if (carried === undefined) {
      assertBracketResolvable(regulation, facts);
      return regulation;
    }
    // 승계값도 예외가 아니다. 동점 승부차기가 저장돼 있던 레거시 리비전은 여기서
    // 해결 불가한 무승부로 거부된다(`assertBracketResolvable`의 동점 분기).
    assertBracketResolvable({ ...regulation, penalties: carried }, facts);
    return assertPenaltiesNotAllowed(regulation, carried, facts);
  }

  private async gameHasLiveRecords(tx: Transaction, gameId: string): Promise<boolean> {
    return (await loadLiveRecordGameIds(tx, [gameId])).has(gameId);
  }

  /** Canonical tournament bracket facts live on Details, not the legacy fixture. */
  private async readTeamMatchKnockoutFacts(
    tx: Transaction,
    teamMatchId: string,
  ): Promise<{ isKnockoutFixture: boolean; hasAdvancementEdges: boolean }> {
    const details = await tx.v1TournamentMatchDetails.findUnique({
      where: { teamMatchId },
      select: {
        group: { select: { phase: true } },
        _count: { select: { advancementSources: true } },
      },
    });
    return {
      isKnockoutFixture:
        details?.group !== null && details?.group !== undefined && details.group.phase !== 'group',
      hasAdvancementEdges: (details?._count.advancementSources ?? 0) > 0,
    };
  }

  private async assertStoredPenaltiesPersistable(
    tx: Transaction,
    game: LockedTournamentGame,
    storedScore: Prisma.JsonValue,
  ): Promise<void> {
    const stored = readStoredPenalties(storedScore);
    if (stored === undefined) return;
    if (stored.takenHome === undefined || stored.takenAway === undefined) return;
    const config = await tx.v1CompetitionConfigVersion.findUnique({
      where: { id: game.competitionConfigVersionId },
      select: { result: true },
    });
    assertPenaltyShootoutPersistable(stored, parseResultPolicy(config?.result ?? null), {
      requireKickCounts: false,
    });
  }

  /**
   * 정정이 보낸 승부차기에 킥 수·우회 표식이 없으면 base 리비전에서 메운다.
   *
   * 왜 서버가 메우나 — 이 값들은 **정정 화면이 되살릴 수 없는 정보**다. 폼에 승부차기
   * 입력란이 없으므로 운영자는 다시 입력할 수단이 없고, 한 번 떨어지면 이후 모든 정정에서
   * 서버가 결판을 판정할 근거도 함께 사라진다. 클라이언트를 고치는 것과 별개로 서버가
   * 마지막 방어선을 갖는다 — 옛 번들을 띄워 둔 탭 하나가 감사 기록을 지울 수 있어서다.
   *
   * **점수가 같을 때만** 메운다. 점수가 다르면 base 의 킥 수는 다른 승부차기를 설명하는
   * 값이라, 그대로 옮기면 "성공 수가 시도 수를 넘는" 조합이 조용히 만들어진다.
   */
  /**
   * 이미 저장된 리비전의 승부차기가 지금도 정책상 유효한지 본다(승격 게이트).
   * 저장값을 그대로 읽으므로 킥 수는 요구하지 않는다 — 자세한 근거는 호출부 주석 참고.
   */
  private carryPenaltyAuditFields(submitted: StoredPenalties, baseScore: Prisma.JsonValue, allowInheritedOverride = true): StoredPenalties {
    const base = readStoredPenalties(baseScore);
    if (base === undefined) return submitted;
    if (base.home !== submitted.home || base.away !== submitted.away) return submitted;
    // **누락된 필드만 메우고 전달된 값은 보존한다.** 킥 수가 다 왔다고 조기 return 하면
    // `operatorOverride` 만 빠진 경우("우회로 닫았다"는 기록)를 되살리지 못한다 — 부분적으로
    // 업데이트된 클라이언트가 정확히 그 형태를 보낸다.
    const needsCounts = submitted.takenHome === undefined || submitted.takenAway === undefined;
    const counts =
      needsCounts && base.takenHome !== undefined && base.takenAway !== undefined
        ? { takenHome: base.takenHome, takenAway: base.takenAway }
        : {};
    const override =
      allowInheritedOverride && submitted.operatorOverride === undefined && base.operatorOverride === true
        ? { operatorOverride: true as const }
        : {};
    // 선축도 **같은 이유로** 메운다. 빠뜨렸다가 2026-08-19 alpha 감사에서 두 가지 피해가
    // 실측됐다:
    //   ① 5킥 전에 결판난 경기(각 3킥 3:0 등)는 정정이 **422 로 하드 차단**된다 —
    //      선축이 없으면 결판 판정이 "선축 미상" 분기로 떨어지고 그 분기는 5킥 바닥을
    //      요구하기 때문이다. 정정 폼에는 승부차기 입력란이 0개라 **운영자에게 탈출구가 없다.**
    //      (같은 요청에서 선축 키 하나만 붙이면 201 — 키 하나가 갈랐다.)
    //   ② 5킥 이상 경기는 막히지 않는 대신 선축이 **조용히 소실**된다.
    // 즉 킥 수에 따라 하드 데드엔드 또는 조용한 기록 손실로 갈렸다. 이 함수가 존재하는
    // 이유("폼이 되살릴 수 없는 값을 서버가 메운다")가 이 필드에만 적용되지 않고 있었다.
    const side =
      submitted.firstKickSideKey === undefined && base.firstKickSideKey !== undefined
        ? { firstKickSideKey: base.firstKickSideKey }
        : {};
    // base 값을 먼저 깔고 submitted 를 덮는 순서 — 전달된 값이 항상 이긴다.
    return { ...counts, ...override, ...side, ...submitted };
  }

  /**
   * Correction changes intentionally are not cross-validated against the
   * frozen event stream (the event log can be exactly what the correction
   * is fixing, and a game in ENDED/CANCELLED can no longer accept new
   * events) -- but participants must still be real, unique, and correctly
   * sided, and any MVP must be one of them.
   *
   * "real"이 실제로 강제되는 것은 이 변경부터다. 예전에는 중복과 "sideId가 이
   * 게임의 side인가"만 봐서 **다른 경기의 participantId**가 그대로 통과했고,
   * `v1_game_result_participants.participantId`에는 FK도 없어서 DB도 막지
   * 않았다(schema.prisma) — 그 결과가 남의 경기 성적을 이 경기 기록으로
   * 집계하는 것이었다(`public-user-records.service.ts`가 이 테이블을 직접
   * 읽는다). 이제 이 게임의 `v1GameParticipant` 집합을 읽어 소속과 진영까지
   * 대조한다. 참가자 집합을 라인업 revision으로 좁히지 않는 것은 정본
   * 프로듀서(`GamesService.deriveTournamentRevision`)와 같은 술어를 쓰기
   * 위해서다 — 더 좁히면 정당한 정정이 정본보다 먼저 막힌다.
   *
   * 별도의 side 조회는 없앴다. 참가자의 실제 `sideId`와 일치하는지 보면 그
   * `sideId`가 이 게임의 side라는 것은 자동으로 따라오므로, 남겨 두면 아무도
   * 읽지 않는 죽은 질의가 된다.
   *
   * 정정(correction)과 재제출(supersede) **양쪽**이 이 가드를 쓴다. 재제출은
   * `validateGameResultInvariants`도 함께 돌지만 그건 `sideId`의 존재만 보고
   * participantId의 소속은 보지 않아(`game-invariants.ts`) 같은 구멍이 남는다.
   */
  private async assertRevisionParticipantsValid(
    tx: Transaction,
    gameId: string,
    baseRevisionId: string,
    content: Pick<GameResultCorrectionChangesDto, 'actualParticipants' | 'mvpParticipantId'>,
  ): Promise<void> {
    // 빈 배열은 **base 리비전에 개인기록이 있었을 때만** 거부한다. 통과시키면 새
    // 리비전의 개인기록이 0행이 되어 그 경기의 선수 개개인 기록이 전멸하지만
    // (사용자 보고 증상), 무조건 거부하면 **정본 프로듀서가 정당하게 0행으로 만든
    // 경기**를 아무도 고칠 수 없게 된다: `deriveTournamentRevision`의 출전 게이트
    // (`appearedIds`)는 선발이 아무도 표시되지 않고 이벤트도 없으면 0행을 쓰고,
    // TBD 브래킷 픽스처나 로스터가 비어 있는 등록은 `v1GameParticipant` 자체가
    // 0행인 게임을 만든다(`tournament-bracket.service.ts`). 정정 폼은 base
    // 리비전에서만 참가자를 채우고 로스터 추가 수단이 없으므로
    // (`result-edit-modal.tsx`) 그런 경기의 점수 정정은 영구히 400/422가 된다.
    // 그래서 술어는 "비우지 말라"가 아니라 **"있던 것을 비우지 말라"**다.
    if (content.actualParticipants.length === 0) {
      const baseParticipantCount = await tx.v1GameResultParticipant.count({
        where: { resultRevisionId: baseRevisionId },
      });
      if (baseParticipantCount > 0) {
        throw new UnprocessableEntityException({
          code: 'PARTICIPANT_INVALID',
          message: '기존 결과에 기록된 선수를 모두 뺄 수는 없어요. 출전 선수를 확인해 주세요.',
        });
      }
    }
    if (content.actualParticipants.some((participant) => lacksSendOff(participant.cards))) {
      throw new UnprocessableEntityException({ code: SEND_OFF_MISSING_CODE, message: SEND_OFF_MISSING_MESSAGE });
    }
    const sentOffTwice = content.actualParticipants.filter((participant) => participant.cards.red > 1);
    if (sentOffTwice.length > 0) {
      // 예전에 2장으로 저장된 선수가 있어도 점수 같은 다른 기록은 고칠 수 있어야 하므로 늘릴 때만 막는다.
      const base = await tx.v1GameResultParticipant.findMany({
        where: { resultRevisionId: baseRevisionId, participantId: { in: sentOffTwice.map((participant) => participant.participantId) } },
        select: { participantId: true, cards: true },
      });
      const savedReds = new Map(base.map((row) => [row.participantId, Number((row.cards as { red?: unknown } | null)?.red ?? 0)]));
      if (sentOffTwice.some((participant) => participant.cards.red > (savedReds.get(participant.participantId) ?? 0))) {
        throw new UnprocessableEntityException({ code: SEND_OFF_DUPLICATED_CODE, message: SEND_OFF_DUPLICATED_MESSAGE });
      }
    }
    const cardEvents = content.actualParticipants.flatMap((participant) => participant.cards.events ?? []);
    if (new Set(cardEvents.map((event) => event.id)).size !== cardEvents.length) {
      throw new UnprocessableEntityException({ code: 'RESULT_CARD_TIMELINE_INVALID', message: '카드 기록이 중복돼요.' });
    }
    if (cardEvents.some((event) => event.period !== undefined)) {
      const periods = await tx.v1GamePeriod.findMany({ where: { gameId }, select: { number: true } });
      const allowed = new Set(periods.map((period) => period.number));
      if (cardEvents.some((event) => event.period !== undefined && !allowed.has(event.period))) {
        throw new UnprocessableEntityException({ code: 'RESULT_CARD_TIMELINE_INVALID', message: '이 경기의 피리어드를 선택해 주세요.' });
      }
    }
    // Participants of a lineup invalidated by a side team change belong to the replaced team; their rows stay for
    // history (earlier revisions and identity links reference them) but cannot join a new revision.
    const replacedLineups = await tx.v1GameLineup.findMany({
      where: { gameId, invalidatedAt: { not: null }, invalidationReason: 'SIDE_TEAM_CHANGED' },
      select: { id: true },
    });
    const participants = await tx.v1GameParticipant.findMany({
      where: { gameId, lineupId: { notIn: replacedLineups.map((lineup) => lineup.id) } },
      select: { id: true, sideId: true },
    });
    const sideByParticipantId = new Map(participants.map((participant) => [participant.id, participant.sideId]));
    const seen = new Set<string>();
    for (const participant of content.actualParticipants) {
      const actualSideId = sideByParticipantId.get(participant.participantId);
      if (
        seen.has(participant.participantId) ||
        actualSideId === undefined ||
        actualSideId !== participant.sideId
      ) {
        throw new UnprocessableEntityException({
          code: 'PARTICIPANT_INVALID',
          message: '출전 선수 목록에 중복됐거나 팀이 맞지 않는 선수가 있어요. 선수를 다시 확인해 주세요.',
        });
      }
      seen.add(participant.participantId);
    }
    if (content.mvpParticipantId !== undefined && !seen.has(content.mvpParticipantId)) {
      throw new UnprocessableEntityException({
        code: 'PARTICIPANT_INVALID',
        message: 'MVP는 출전 선수 중에서 골라 주세요.',
      });
    }
  }

  /**
   * 종료 후 정정에서는 append-only 원본 이벤트가 아니라 운영자가 확인한
   * goalEvents 스냅샷이 공식 득점 사실이다. 점수·득점자 개인 합계·자책골
   * 귀속이 서로 갈라진 리비전은 공개 전적과 개인 통계를 다시 불일치시키므로
   * 새 리비전을 만들기 전에 한 번에 검증한다.
   */
  private async assertGoalTimelineConsistent(
    tx: Transaction,
    gameId: string,
    score: { home: number; away: number },
    participants: ReadonlyArray<{ participantId: string; sideId: string; goals: number }>,
    goalEvents: ReadonlyArray<{
      id: string;
      sideId: string;
      participantId?: string;
      anonymous?: boolean;
      ownGoal: boolean;
    }>,
  ): Promise<boolean> {
    const sides = await tx.v1GameSide.findMany({
      where: { gameId },
      select: { id: true, sideKey: true },
    });
    const homeSideId = sides.find((side) => side.sideKey === 'HOME')?.id;
    const awaySideId = sides.find((side) => side.sideKey === 'AWAY')?.id;
    if (!homeSideId || !awaySideId) {
      throw new UnprocessableEntityException({
        code: 'RESULT_GOAL_TIMELINE_INVALID',
        message: '경기의 두 팀이 정해져야 득점을 기록할 수 있어요.',
      });
    }

    const participantById = new Map(
      participants.map((participant) => [participant.participantId, participant] as const),
    );
    const personalGoals = new Map<string, number>();
    const seenIds = new Set<string>();
    let homeGoals = 0;
    let awayGoals = 0;
    let missingScorer = false;

    for (const goal of goalEvents) {
      if (seenIds.has(goal.id) || (goal.sideId !== homeSideId && goal.sideId !== awaySideId)) {
        throw new UnprocessableEntityException({
          code: 'RESULT_GOAL_TIMELINE_INVALID',
          message: '득점 기록에 중복됐거나 팀이 잘못된 항목이 있어요. 새로고침한 뒤 다시 시도해 주세요.',
        });
      }
      seenIds.add(goal.id);
      if (goal.sideId === homeSideId) homeGoals += 1;
      else awayGoals += 1;

      if (!goal.participantId) {
        if (goal.anonymous !== true) {
          throw new UnprocessableEntityException({
            code: 'RESULT_GOAL_TIMELINE_INVALID',
            message: goal.ownGoal
              ? '자책골 선수를 고르거나 선수 모름으로 표시해 주세요.'
              : '득점 선수를 고르거나 선수 모름으로 표시해 주세요.',
          });
        }
        // finding #67: 이 분기가 `missingScorer`를 대입한 적이 없어서(초기값 false 를
        // 그대로 반환) 정정·재제출로 goalEvents 가 실릴 때마다 MISSING_SCORER 경고가
        // 조용히 사라졌다 — 득점자 미상 골을 실제로 만난 여기서 표식을 세운다.
        //
        // 자책골(ownGoal)은 예외로 둔다 — `resultInvariantInput`(:1538, 실시간 이벤트
        // 스트림에서 계산하는 정본)도 `event.type === GOAL`만 보고 OWN_GOAL은 애초에
        // missingScorer 판정에서 제외한다(자책골은 상대 팀 득점일 뿐 "누가 넣었는지"를
        // 추적해야 할 개인 기록이 아니기 때문). 이 함수에 도달하는 모든 무득점자 골은
        // (바로 위에서 검증했듯) `anonymous: true`가 붙어 있어야만 하는데, 정정 폼은
        // "득점자를 아직 못 찾았다"와 "이 골은 원래 개인 득점자가 없다(자책골)"를
        // 구분 없이 같은 표식으로 보낸다 — 그래서 타입(ownGoal)으로 나눈다: 일반 GOAL은
        // 여전히 "채워 넣어야 할 미상"으로 취급하고, OWN_GOAL만 정본과 같은 이유로 제외한다.
        if (!goal.ownGoal) missingScorer = true;
        continue;
      }
      const participant = participantById.get(goal.participantId);
      const sideMatches = participant
        ? goal.ownGoal
          ? participant.sideId !== goal.sideId
          : participant.sideId === goal.sideId
        : false;
      if (!sideMatches) {
        throw new UnprocessableEntityException({
          code: 'RESULT_GOAL_TIMELINE_INVALID',
          message: goal.ownGoal
            ? '자책골 선수는 점수를 얻는 팀의 상대 팀에서 골라 주세요.'
            : '득점 선수는 득점한 팀에서 골라 주세요.',
        });
      }
      if (!goal.ownGoal) {
        personalGoals.set(goal.participantId, (personalGoals.get(goal.participantId) ?? 0) + 1);
      }
    }

    if (homeGoals !== score.home || awayGoals !== score.away) {
      throw new UnprocessableEntityException({
        code: 'RESULT_GOAL_TIMELINE_INVALID',
        message: '득점 기록 수가 입력한 점수와 달라요. 득점 기록을 확인해 주세요.',
      });
    }
    for (const participant of participants) {
      if (participant.goals !== (personalGoals.get(participant.participantId) ?? 0)) {
        throw new UnprocessableEntityException({
          code: 'RESULT_GOAL_TIMELINE_INVALID',
          message: '선수별 득점 수가 득점 기록과 달라요. 득점 기록을 확인해 주세요.',
        });
      }
    }
    return missingScorer;
  }

  /**
   * Reads the same inputs `GamesService.resultInvariantInput` reads for a
   * canonical TeamMatch, but keyed on the tournament scorer policy column
   * (`tournamentScorerPolicy`) instead of `teamMatchScorerPolicy`.
   */
  private async resultInvariantInput(
    tx: Transaction,
    game: LockedTournamentGame,
    dto: ResultRevisionContentInput,
  ): Promise<GameResultInvariantInput> {
    const [sides, rawEvents, config] = await Promise.all([
      tx.v1GameSide.findMany({ where: { gameId: game.id } }),
      tx.v1GameEvent.findMany({ where: { gameId: game.id }, orderBy: { sequence: 'asc' } }),
      tx.v1CompetitionConfigVersion.findUnique({
        where: { id: game.competitionConfigVersionId },
        select: { result: true },
      }),
    ]);
    // MD-QA #187: 시각 정정 행은 경기 사실이 아니다 — 검증에서 빼고 원본 시각만 바꾼다.
    const events = foldEventTimeCorrections(rawEvents);
    const reversedIds = new Set(
      events
        .map((event) => event.reversesEventId)
        .filter((eventId): eventId is string => eventId !== null),
    );
    const mappedEvents: GameResultEvent[] = events.map((event) => {
      const payload = jsonObject(event.payload);
      return {
        type: event.type,
        ...(event.sideId === null ? {} : { sideId: event.sideId }),
        ...(event.participantId === null ? {} : { participantId: event.participantId }),
        period: event.period,
        clockMs: event.clockMs,
        reversed: reversedIds.has(event.id),
        ...(payload.card === 'YELLOW' || payload.card === 'RED' ? { card: payload.card } : {}),
        ...(payload.anonymous === true ? { anonymous: true } : {}),
      };
    });
    const resultConfig = config === null ? {} : jsonObject(config.result);
    const scorerPolicy: 'required' | 'optional_with_warning' =
      resultConfig.tournamentScorerPolicy === 'required' ? 'required' : 'optional_with_warning';
    const missingScorer = mappedEvents.some(
      (event) =>
        event.type === V1GameEventType.GOAL &&
        event.reversed !== true &&
        event.participantId === undefined &&
        event.anonymous !== true,
    );
    const participants: GameResultParticipant[] = dto.actualParticipants.map((participant) => ({
      id: participant.participantId,
      sideId: participant.sideId,
      goals: participant.goals,
      cards: participant.cards,
      ...(participant.minutesPlayed === undefined ? {} : { minutesPlayed: participant.minutesPlayed }),
    }));
    return {
      // The invariant layer uses the locked canonical source type directly;
      // no legacy fixture source is admitted by withResultCommand.
      sourceType: game.sourceType,
      score: dto.score,
      sides: sides.map((side) => ({ id: side.id, sideKey: side.sideKey })),
      participants,
      events: mappedEvents,
      scorerPolicy,
      missingScorer,
      ...(dto.mvpParticipantId === undefined ? {} : { mvpParticipantId: dto.mvpParticipantId }),
    };
  }

  private async writeOutbox(
    tx: Transaction,
    businessKey: string,
    gameId: string,
    type: string,
    payload: unknown,
    revisionId?: string,
  ): Promise<void> {
    await tx.v1OutboxEvent.create({
      data: {
        businessKey,
        aggregateType: 'GAME',
        aggregateId: gameId,
        revisionId,
        type,
        payload: jsonInput(payload),
      },
    });
  }

  private notFound(code = 'GAME_NOT_FOUND') {
    return new NotFoundException({ code, message: '경기 정보를 찾을 수 없어요.' });
  }
}
