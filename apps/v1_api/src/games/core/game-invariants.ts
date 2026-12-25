import { V1GameEventType, V1GameSourceType } from '@prisma/client';
import type {
  GameResultEvent,
  GameResultInvariantInput,
  GameScore,
} from '../games.types';
import { GameContractError } from './game-contract';
import { lacksSendOff, SEND_OFF_DUPLICATED_CODE, SEND_OFF_DUPLICATED_MESSAGE, SEND_OFF_MISSING_CODE, SEND_OFF_MISSING_MESSAGE, withSendOff } from './second-yellow';

const eventTypes = new Set<string>(Object.values(V1GameEventType));
const sideScopedEventTypes = new Set<V1GameEventType>([
  V1GameEventType.GOAL,
  V1GameEventType.OWN_GOAL,
  V1GameEventType.CARD,
  V1GameEventType.SUBSTITUTION,
  V1GameEventType.FOUL,
]);

/** `subject` carries its own particle (`홈 점수는`). */
function assertNonNegativeInteger(value: number, subject: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new GameContractError('SCORE_INVALID', `${subject} 0 이상의 정수로 입력해 주세요.`);
  }
}

function validateScore(score: GameScore): void {
  assertNonNegativeInteger(score.home, '홈 점수는');
  assertNonNegativeInteger(score.away, '원정 점수는');
  if (score.penalties !== undefined) {
    assertNonNegativeInteger(score.penalties.home, '홈 승부차기 점수는');
    assertNonNegativeInteger(score.penalties.away, '원정 승부차기 점수는');
  }
}

function validateEventShape(event: GameResultEvent): void {
  if (!eventTypes.has(event.type)) {
    throw new GameContractError('EVENT_INVALID', '지원하지 않는 기록 종류예요.');
  }
  if (!Number.isSafeInteger(event.period) || event.period < 1) {
    throw new GameContractError('EVENT_INVALID', '기록의 피리어드를 확인해 주세요.');
  }
  // Deliberately no upper bound here (alpha "452′" incident, 2026-08): an
  // operator who forgets to end a period before recording another event
  // will produce a huge-but-real clockMs. Hard-rejecting it here (422) would
  // make the record UNRECORDABLE, which is worse than a wrong-looking
  // number — and an already-appended event must never be retroactively
  // rejected either (it's the immutable source of truth once committed).
  // The response to an implausible clockMs lives elsewhere, as a
  // non-blocking signal: the operator console asks for confirmation before
  // submit when the value runs far past its period's configured
  // `durationMinutes` (`operate-console.tsx`, `game-operations-clock.ts`'s
  // `isClockSuspicious`), and the public schedule/match-detail screens flag
  // an already-recorded outlier instead of hiding or “fixing” it
  // (`public-game-records/format.ts`'s `isClockAbnormal`).
  if (!Number.isSafeInteger(event.clockMs) || event.clockMs < 0) {
    throw new GameContractError('EVENT_INVALID', '기록 시각을 확인해 주세요.');
  }
  if (sideScopedEventTypes.has(event.type as V1GameEventType) && event.sideId === undefined) {
    throw new GameContractError('EVENT_INVALID', '어느 팀의 기록인지 골라 주세요.');
  }
  if (
    event.type === V1GameEventType.CARD &&
    (event.participantId === undefined || (event.card !== 'YELLOW' && event.card !== 'RED'))
  ) {
    throw new GameContractError('EVENT_INVALID', '카드를 받은 선수와 카드 색을 골라 주세요.');
  }
  // 파울은 선수 없이도("선수 모름") 기록할 수 있다 — 팀 파울로만 세고 개인 기록은 남기지 않는다.
  if (
    event.type === V1GameEventType.OWN_GOAL &&
    event.participantId === undefined &&
    event.anonymous !== true
  ) {
    throw new GameContractError('EVENT_INVALID', '자책골 선수를 고르거나 선수 모름으로 표시해 주세요.');
  }
  if (event.assistParticipantId !== undefined && event.type !== V1GameEventType.GOAL) {
    throw new GameContractError('EVENT_INVALID', '도움은 골 기록에만 남길 수 있어요.');
  }
}

export function validateGameResultInvariants(input: GameResultInvariantInput): void {
  validateScore(input.score);

  const sideById = new Map(input.sides.map((side) => [side.id, side]));
  const sideKeys = new Set(input.sides.map((side) => side.sideKey));
  if (input.sides.length !== 2 || sideKeys.size !== 2) {
    throw new GameContractError('PARTICIPANT_INVALID', '결과에는 홈 팀과 원정 팀이 모두 필요해요.');
  }

  const participantById = new Map<string, (typeof input.participants)[number]>();
  const participantGoals = new Map<string, number>();
  const personalGoalsBySideId = new Map<string, number>();
  const participantCards = new Map<string, { yellow: number; red: number }>();
  const participantAssists = new Map<string, number>();
  const participantFouls = new Map<string, number>();
  for (const participant of input.participants) {
    if (participantById.has(participant.id) || !sideById.has(participant.sideId)) {
      throw new GameContractError('PARTICIPANT_INVALID', '명단에 중복됐거나 팀이 없는 선수가 있어요. 선수를 다시 확인해 주세요.');
    }
    assertNonNegativeInteger(participant.goals, '선수 득점은');
    assertNonNegativeInteger(participant.cards.yellow, '선수 경고는');
    assertNonNegativeInteger(participant.cards.red, '선수 퇴장은');
    if (lacksSendOff(participant.cards)) {
      throw new GameContractError(SEND_OFF_MISSING_CODE, SEND_OFF_MISSING_MESSAGE);
    }
    if (participant.minutesPlayed !== undefined) {
      assertNonNegativeInteger(participant.minutesPlayed, '선수 출전 시간은');
    }
    if (participant.assists !== undefined) {
      assertNonNegativeInteger(participant.assists, '선수 도움은');
      participantAssists.set(participant.id, participant.assists);
    }
    if (participant.fouls !== undefined) {
      assertNonNegativeInteger(participant.fouls, '선수 파울은');
      participantFouls.set(participant.id, participant.fouls);
    }
    participantById.set(participant.id, participant);
    participantGoals.set(participant.id, participant.goals);
    personalGoalsBySideId.set(
      participant.sideId,
      (personalGoalsBySideId.get(participant.sideId) ?? 0) + participant.goals,
    );
    participantCards.set(participant.id, participant.cards);
  }

  if (input.mvpParticipantId !== undefined && !participantById.has(input.mvpParticipantId)) {
    throw new GameContractError('PARTICIPANT_INVALID', 'MVP는 이 경기에 출전한 선수 중에서 골라 주세요.');
  }

  const eventScore = { HOME: 0, AWAY: 0 };
  const eventGoalsByParticipant = new Map<string, number>();
  const eventCardsByParticipant = new Map<string, { yellow: number; red: number }>();
  const eventAssistsByParticipant = new Map<string, number>();
  const eventFoulsByParticipant = new Map<string, number>();
  let hasMissingScorer = false;
  for (const event of input.events) {
    validateEventShape(event);
    if (event.reversed === true) {
      continue;
    }
    const side = event.sideId === undefined ? undefined : sideById.get(event.sideId);
    if (event.sideId !== undefined && side === undefined) {
      throw new GameContractError('EVENT_INVALID', '이 경기에 속한 팀이 아니에요. 새로고침한 뒤 다시 시도해 주세요.');
    }
    const participant =
      event.participantId === undefined ? undefined : participantById.get(event.participantId);
    if (event.participantId !== undefined && participant === undefined) {
      throw new GameContractError('PARTICIPANT_INVALID', '이 경기 명단에 없는 선수예요. 선수를 다시 골라 주세요.');
    }
    const participantMustBeOpposingSide = event.type === V1GameEventType.OWN_GOAL;
    if (
      participant !== undefined &&
      (participantMustBeOpposingSide
        ? participant.sideId === event.sideId
        : participant.sideId !== event.sideId)
    ) {
      throw new GameContractError(
        'PARTICIPANT_SIDE_MISMATCH',
        participantMustBeOpposingSide
          ? '자책골 선수는 점수를 얻는 팀의 상대 팀에서 골라 주세요.'
          : '고른 선수가 그 팀 소속이 아니에요. 선수를 다시 골라 주세요.',
      );
    }
    if (event.type === V1GameEventType.GOAL || event.type === V1GameEventType.OWN_GOAL) {
      if (side === undefined) {
        throw new GameContractError('EVENT_INVALID', '어느 팀의 득점인지 골라 주세요.');
      }
      eventScore[side.sideKey] += 1;
      if (event.type === V1GameEventType.OWN_GOAL) {
        // 자책골은 상대 팀 점수만 올리고 행위 선수의 개인 득점에는 넣지 않는다.
      } else if (participant === undefined) {
        if (event.anonymous !== true) hasMissingScorer = true;
        if (input.scorerPolicy === 'required' && event.anonymous !== true) {
          throw new GameContractError('PARTICIPANT_INVALID', '모든 골의 득점 선수를 기록해 주세요.');
        }
      } else {
        eventGoalsByParticipant.set(
          participant.id,
          (eventGoalsByParticipant.get(participant.id) ?? 0) + 1,
        );
      }
    }
    if (event.type === V1GameEventType.CARD && participant !== undefined) {
      const cards = eventCardsByParticipant.get(participant.id) ?? { yellow: 0, red: 0 };
      if (event.card === 'YELLOW') {
        cards.yellow += 1;
      } else {
        cards.red += 1;
      }
      eventCardsByParticipant.set(participant.id, cards);
    }
    if (event.type === V1GameEventType.GOAL && event.assistParticipantId !== undefined) {
      const assistParticipant = participantById.get(event.assistParticipantId);
      if (assistParticipant === undefined) {
        throw new GameContractError('PARTICIPANT_INVALID', '도움 선수가 이 경기 명단에 없어요. 선수를 다시 골라 주세요.');
      }
      if (side !== undefined && assistParticipant.sideId !== side.id) {
        throw new GameContractError('PARTICIPANT_SIDE_MISMATCH', '도움 선수는 득점한 팀에서 골라 주세요.');
      }
      eventAssistsByParticipant.set(
        event.assistParticipantId,
        (eventAssistsByParticipant.get(event.assistParticipantId) ?? 0) + 1,
      );
    }
    if (event.type === V1GameEventType.FOUL && participant !== undefined) {
      eventFoulsByParticipant.set(participant.id, (eventFoulsByParticipant.get(participant.id) ?? 0) + 1);
    }
  }

  // Task 17 (Option A): a TEAM_MATCH has no live officiating — the host
  // self-reports the score and the opponent approves it — so in the ordinary
  // flow it carries zero V1GameEvent rows. Cross-checking the submitted score
  // against an empty event stream rejected every non-0:0 team-match result
  // with SCORE_EVENT_MISMATCH, so for a team match with no events the
  // SUBMITTED score is authoritative and these four event-derived checks are
  // skipped.
  //
  // The exemption is deliberately gated on the events actually being absent,
  // NOT on sourceType alone. An earlier draft assumed a team match "can never"
  // carry events because resolveActor forbids event_append/event_reverse on
  // that path — but that forbid is only reached by team members. An active
  // non-support platform_ops admin hits an earlier unconditional early-return
  // (games.service.ts, between the tournament-fixture block and
  // `const match = game.teamMatch`), and POST /games/:gameId/events has no
  // sourceType guard, so an admin CAN append real events to a team match.
  // Skipping on sourceType alone would then let a submitted score silently
  // contradict events someone deliberately recorded. If events exist, they are
  // evidence and the score must agree with them.
  //
  // TOURNAMENT_FIXTURE keeps the exact event-based verification below
  // unchanged. Every other invariant above (score sign, side topology,
  // participant uniqueness/side membership, non-negative goals/cards/minutes,
  // MVP referencing a real participant, event shape validation) stays in force
  // for both source types because none of it depends on an event stream.
  //
  // Without events the personal records are still bounded by the submitted
  // score: a side's personal goals can fall short of its score (scorer left
  // blank, own goals credit the benefiting side only) but never exceed it.
  const teamMatchWithoutEvents =
    input.sourceType === V1GameSourceType.TEAM_MATCH && input.events.length === 0;
  if (teamMatchWithoutEvents) {
    // 콘솔 기록이 있는 경기는 여기서 막지 않는다 — 예전에 레드가 2장 기록된 경기도 끝낼 수 있어야 한다.
    if (input.participants.some((participant) => participant.cards.red > 1)) {
      throw new GameContractError(SEND_OFF_DUPLICATED_CODE, SEND_OFF_DUPLICATED_MESSAGE);
    }
    for (const side of input.sides) {
      const sideScore = side.sideKey === 'HOME' ? input.score.home : input.score.away;
      if ((personalGoalsBySideId.get(side.id) ?? 0) > sideScore) {
        throw new GameContractError(
          'SCORE_EVENT_MISMATCH',
          '선수 득점의 합이 팀 점수보다 많아요. 득점을 다시 확인해 주세요.',
        );
      }
    }
  } else {
    if (eventScore.HOME !== input.score.home || eventScore.AWAY !== input.score.away) {
      throw new GameContractError('SCORE_EVENT_MISMATCH', '점수가 득점 기록과 달라요. 득점 기록을 확인해 주세요.');
    }
    for (const [participantId, goals] of participantGoals) {
      if ((eventGoalsByParticipant.get(participantId) ?? 0) !== goals) {
        throw new GameContractError(
          'SCORE_EVENT_MISMATCH',
          '선수별 득점 수가 득점 기록과 달라요. 득점 기록을 확인해 주세요.',
        );
      }
    }
    for (const [participantId, cards] of participantCards) {
      // 레드 저장만 실패한 기록은 옐로 2장만 남는다 — 결과에는 퇴장이 있어야 하므로 채운 수와 비교한다.
      const eventCards = withSendOff(eventCardsByParticipant.get(participantId) ?? { yellow: 0, red: 0 });
      if (eventCards.yellow !== cards.yellow || eventCards.red !== cards.red) {
        throw new GameContractError(
          'SCORE_EVENT_MISMATCH',
          '선수별 카드 수가 카드 기록과 달라요. 카드 기록을 확인해 주세요.',
        );
      }
    }
    for (const [participantId, assists] of participantAssists) {
      if ((eventAssistsByParticipant.get(participantId) ?? 0) !== assists) {
        throw new GameContractError('SCORE_EVENT_MISMATCH', '선수별 도움 수가 도움 기록과 달라요. 도움 기록을 확인해 주세요.');
      }
    }
    for (const [participantId, fouls] of participantFouls) {
      if ((eventFoulsByParticipant.get(participantId) ?? 0) !== fouls) {
        throw new GameContractError('SCORE_EVENT_MISMATCH', '선수별 파울 수가 파울 기록과 달라요. 파울 기록을 확인해 주세요.');
      }
    }
    if (input.missingScorer !== hasMissingScorer) {
      throw new GameContractError(
        'SCORE_EVENT_MISMATCH',
        '득점 선수를 모르는 골 표시가 득점 기록과 달라요. 득점 기록을 확인해 주세요.',
      );
    }
  }
}
