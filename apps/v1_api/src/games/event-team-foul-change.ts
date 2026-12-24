/**
 * 카드의 팀 파울 여부 — 운영 콘솔이 카드를 기록할 때 고르고(`payload.teamFoul`), 경기 중에 "고치기"에서 바꾼다.
 *
 * 규칙(2026-12-24 사용자 확정):
 * - 풋살은 직접 프리킥 반칙으로 받은 카드만 팀 파울이다. 항의·지연 같은 카드는 넣지 않는다. 심판 판정이라 사람이 고른다.
 * - `teamFoul` 이 없는 카드(이 기능 전의 기록, 묻지 않는 종목)는 전처럼 팀 파울 1개로 센다.
 * - 옐로 2장 뒤의 레드(경고 누적 퇴장)는 고른 값과 관계없이 세지 않으므로 바꿀 것이 없다.
 * - 진행 중(LIVE·PAUSED)인 경기만. 팀 파울은 진행 중에만 쓰이고 결과·개인 기록에 남지 않는다.
 */
import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, V1GameEventType, V1GameState, type V1GameEvent } from '@prisma/client';

type Tx = Prisma.TransactionClient;

export type EventTeamFoulChange = {
  /** 바꾸기 전 값. null 은 고른 적이 없는 카드(팀 파울 1개로 세던 기록)다. */
  previousTeamFoul: boolean | null;
  changedAt: string;
};

export type ChangedCardTeamFoul = {
  event: V1GameEvent;
  change: EventTeamFoulChange;
  version: number;
  state: V1GameState;
};

/** 기록 요청의 `teamFoul` 검사 — 카드에만, 참·거짓으로만 실을 수 있다. */
export function assertCardTeamFoulPayload(type: V1GameEventType, payload: Record<string, unknown>): void {
  if (payload.teamFoul === undefined) return;
  if (type === V1GameEventType.CARD && typeof payload.teamFoul === 'boolean') return;
  throw new UnprocessableEntityException({
    code: 'EVENT_INVALID',
    message: '팀 파울에 넣을지는 카드 기록에서만 고를 수 있어요.',
  });
}

export async function changeCardTeamFoul(
  tx: Tx,
  input: { gameId: string; gameState: V1GameState; eventId: string; teamFoul: boolean; now?: Date },
): Promise<ChangedCardTeamFoul> {
  if (input.gameState !== V1GameState.LIVE && input.gameState !== V1GameState.PAUSED) {
    throw new ConflictException({
      code: 'EVENT_TEAM_FOUL_CHANGE_NOT_LIVE',
      message: '경기 중에만 팀 파울 여부를 바꿀 수 있어요.',
    });
  }
  const target = await tx.v1GameEvent.findFirst({ where: { id: input.eventId, gameId: input.gameId } });
  if (target === null) {
    throw new NotFoundException({ code: 'GAME_EVENT_NOT_FOUND', message: '경기 정보를 찾을 수 없어요.' });
  }
  if (target.type !== V1GameEventType.CARD) {
    throw new UnprocessableEntityException({
      code: 'EVENT_TEAM_FOUL_NOT_CHANGEABLE',
      message: '팀 파울에 넣을지는 카드 기록에서만 고를 수 있어요.',
    });
  }
  const reversal = await tx.v1GameEvent.findFirst({
    where: { gameId: input.gameId, reversesEventId: target.id },
    select: { id: true },
  });
  if (reversal !== null) {
    throw new ConflictException({ code: 'EVENT_ALREADY_REVERSED', message: '이미 취소한 기록은 고칠 수 없어요.' });
  }
  const payload = payloadObject(target.payload);
  if (payload.card === 'RED' && (await followsTwoYellows(tx, target))) {
    throw new UnprocessableEntityException({
      code: 'EVENT_TEAM_FOUL_NOT_CHANGEABLE',
      message: '경고 누적 퇴장은 팀 파울로 세지 않아요. 두 번째 옐로카드에서 골라 주세요.',
    });
  }
  const previousTeamFoul = typeof payload.teamFoul === 'boolean' ? payload.teamFoul : null;
  if (previousTeamFoul === input.teamFoul) {
    throw new UnprocessableEntityException({ code: 'EVENT_TEAM_FOUL_UNCHANGED', message: '지금 고른 것과 같아요.' });
  }
  const change: EventTeamFoulChange = { previousTeamFoul, changedAt: (input.now ?? new Date()).toISOString() };
  const history = Array.isArray(payload.teamFoulChanges) ? payload.teamFoulChanges : [];
  const event = await tx.v1GameEvent.update({
    where: { id: target.id },
    data: {
      payload: { ...payload, teamFoul: input.teamFoul, teamFoulChanges: [...history, change] } as Prisma.InputJsonObject,
    },
  });
  const game = await tx.v1Game.update({
    where: { id: input.gameId },
    data: { version: { increment: 1 } },
    select: { version: true, state: true },
  });
  return { event, change, version: game.version, state: game.state };
}

/** 이 레드보다 먼저 기록된, 취소되지 않은 같은 선수의 옐로가 2장 이상인가 — `tallyTeamFouls` 와 같은 기준이다. */
async function followsTwoYellows(tx: Tx, red: V1GameEvent): Promise<boolean> {
  if (red.participantId === null) return false;
  const cards = await tx.v1GameEvent.findMany({
    where: { gameId: red.gameId, type: V1GameEventType.CARD, participantId: red.participantId, sequence: { lt: red.sequence } },
    select: { id: true, payload: true },
  });
  const yellowIds = cards.filter((card) => payloadObject(card.payload).card !== 'RED').map((card) => card.id);
  if (yellowIds.length < 2) return false;
  const reversed = await tx.v1GameEvent.count({ where: { gameId: red.gameId, reversesEventId: { in: yellowIds } } });
  return yellowIds.length - reversed >= 2;
}

function payloadObject(value: Prisma.JsonValue): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}
