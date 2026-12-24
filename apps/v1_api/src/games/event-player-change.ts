/**
 * 경기 중 기록의 선수 바꾸기 — 골·자책골·카드·파울에 잘못 고른 선수를 취소·재기록 없이 바로잡는다.
 *
 * 규칙(2026-12-24 사용자 확정):
 * - 진행 중(LIVE·PAUSED)인 경기만. 끝난 경기는 이미 결과가 제출됐으므로 결과 정정으로 고친다.
 * - 원본 사건 한 줄을 그대로 두고 선수만 바꾼다(어시스트 고치기 `assignGoalAssist` 와 같은 방식). 점수·팀·시각·카드 색은
 *   그대로다. 이전 선수는 `payload.playerChanges` 와 감사 기록에 남는다.
 * - 같은 팀 선수로만. 자책골은 점수를 얻은 팀의 상대 팀 선수다.
 * - 어시스트한 선수로도 바꿀 수 있다. 자기 골을 도울 수는 없으므로 그 골의 어시스트는 비운다.
 * - 다른 카드가 있는 선수가 얽힌 카드는 막는다 — 경고 누적(옐로 2장 + 레드)의 짝이 깨지거나 새로 생기기 때문이다.
 */
import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, V1GameEventType, V1GameState, type V1GameEvent } from '@prisma/client';

type Tx = Prisma.TransactionClient;

const PLAYER_CHANGEABLE_EVENT_TYPES: ReadonlySet<V1GameEventType> = new Set([
  V1GameEventType.GOAL,
  V1GameEventType.OWN_GOAL,
  V1GameEventType.CARD,
  V1GameEventType.FOUL,
]);

export type EventPlayerChange = {
  previousParticipantId: string | null;
  /** 새 선수가 어시스트한 선수라서 비운 어시스트. 비우지 않았으면 없다. */
  clearedAssistParticipantId?: string;
  changedAt: string;
};

export type ChangedEventPlayer = {
  event: V1GameEvent;
  change: EventPlayerChange;
  version: number;
  state: V1GameState;
};

export async function changeEventPlayer(
  tx: Tx,
  input: {
    gameId: string;
    gameState: V1GameState;
    eventId: string;
    participantId: string;
    /** 새 선수가 지금 이 경기의 명단에 있는지 — 대회·친선이 보는 명단이 달라 호출자가 넘긴다. */
    assertInCurrentRoster: (participantId: string) => Promise<void>;
    now?: Date;
  },
): Promise<ChangedEventPlayer> {
  if (input.gameState !== V1GameState.LIVE && input.gameState !== V1GameState.PAUSED) {
    throw new ConflictException({
      code: 'EVENT_PLAYER_CHANGE_NOT_LIVE',
      message: '경기 중에만 선수를 바꿀 수 있어요. 끝난 경기는 결과 고치기를 이용해 주세요.',
    });
  }
  const target = await tx.v1GameEvent.findFirst({ where: { id: input.eventId, gameId: input.gameId } });
  if (target === null) {
    throw new NotFoundException({ code: 'GAME_EVENT_NOT_FOUND', message: '경기 정보를 찾을 수 없어요.' });
  }
  if (!PLAYER_CHANGEABLE_EVENT_TYPES.has(target.type)) {
    throw new UnprocessableEntityException({
      code: 'EVENT_PLAYER_NOT_CHANGEABLE',
      message: '선수를 바꿀 수 있는 기록이 아니에요.',
    });
  }
  const reversal = await tx.v1GameEvent.findFirst({
    where: { gameId: input.gameId, reversesEventId: target.id },
    select: { id: true },
  });
  if (reversal !== null) {
    throw new ConflictException({ code: 'EVENT_ALREADY_REVERSED', message: '이미 취소한 기록은 고칠 수 없어요.' });
  }
  if (target.participantId === input.participantId) {
    throw new UnprocessableEntityException({
      code: 'EVENT_PLAYER_UNCHANGED',
      message: '지금 기록된 선수와 같아요. 다른 선수를 골라 주세요.',
    });
  }
  await input.assertInCurrentRoster(input.participantId);
  const participant = await tx.v1GameParticipant.findFirst({
    where: { gameId: input.gameId, id: input.participantId },
    select: { sideId: true },
  });
  const isOwnGoal = target.type === V1GameEventType.OWN_GOAL;
  if (participant === null || (isOwnGoal ? participant.sideId === target.sideId : participant.sideId !== target.sideId)) {
    throw new UnprocessableEntityException({
      code: 'PARTICIPANT_SIDE_MISMATCH',
      message: isOwnGoal
        ? '자책골 선수는 점수를 얻는 팀의 상대 팀에서 골라 주세요.'
        : '고른 선수가 그 팀 소속이 아니에요. 선수를 다시 골라 주세요.',
    });
  }
  if (target.type === V1GameEventType.CARD) await assertNoOtherCards(tx, target, input.participantId);

  const clearsAssist = target.assistParticipantId === input.participantId;
  const change: EventPlayerChange = {
    previousParticipantId: target.participantId,
    ...(clearsAssist ? { clearedAssistParticipantId: input.participantId } : {}),
    changedAt: (input.now ?? new Date()).toISOString(),
  };
  const event = await tx.v1GameEvent.update({
    where: { id: target.id },
    data: {
      participantId: input.participantId,
      ...(clearsAssist ? { assistParticipantId: null } : {}),
      payload: nextPayload(target.payload, change),
    },
  });
  const game = await tx.v1Game.update({
    where: { id: input.gameId },
    data: { version: { increment: 1 } },
    select: { version: true, state: true },
  });
  return { event, change, version: game.version, state: game.state };
}

/** 선수가 정해졌으므로 "선수 모름" 표시(`anonymous`)는 지우고, 바꾼 이력을 덧붙인다. */
function nextPayload(current: Prisma.JsonValue, change: EventPlayerChange): Prisma.InputJsonObject {
  const payload =
    typeof current === 'object' && current !== null && !Array.isArray(current)
      ? { ...(current as Record<string, unknown>) }
      : {};
  delete payload.anonymous;
  const history = Array.isArray(payload.playerChanges) ? payload.playerChanges : [];
  return { ...payload, playerChanges: [...history, change] } as Prisma.InputJsonObject;
}

async function assertNoOtherCards(tx: Tx, target: V1GameEvent, nextParticipantId: string): Promise<void> {
  const playerIds = [target.participantId, nextParticipantId].filter((id): id is string => id !== null);
  const cards = await tx.v1GameEvent.findMany({
    where: { gameId: target.gameId, type: V1GameEventType.CARD, id: { not: target.id }, participantId: { in: playerIds } },
    select: { id: true },
  });
  if (cards.length === 0) return;
  const reversedCount = await tx.v1GameEvent.count({
    where: { gameId: target.gameId, reversesEventId: { in: cards.map((card) => card.id) } },
  });
  if (reversedCount < cards.length) {
    throw new ConflictException({
      code: 'EVENT_PLAYER_CARD_CONFLICT',
      message: '다른 카드가 있는 선수의 카드는 바꿀 수 없어요. 기록을 취소하고 다시 기록해 주세요.',
    });
  }
}
