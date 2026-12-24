import { ConflictException } from '@nestjs/common';
import { Prisma, V1GameEventType } from '@prisma/client';
import { isYellowAfterSendOff } from './core/second-yellow';

type Tx = Prisma.TransactionClient;

const isRed = (payload: unknown) => (payload as { card?: unknown } | null)?.card === 'RED';

/** 이미 퇴장한 선수의 옐로를 막는다. 받으면 나중에 퇴장을 취소했을 때 퇴장 없는 옐로 2장이 남는다. */
export async function assertYellowBeforeSendOff(
  tx: Tx,
  gameId: string,
  card: { participantId?: string; payload: unknown },
): Promise<void> {
  if (card.participantId === undefined || isRed(card.payload)) return;
  const recorded = await tx.v1GameEvent.findMany({
    where: { gameId, type: V1GameEventType.CARD, participantId: card.participantId },
    select: { id: true, payload: true },
  });
  if (recorded.length === 0) return;
  const reversals = await tx.v1GameEvent.findMany({
    where: { gameId, reversesEventId: { in: recorded.map((event) => event.id) } },
    select: { reversesEventId: true },
  });
  const reversedIds = new Set(reversals.map((event) => event.reversesEventId));
  const active = recorded.filter((event) => !reversedIds.has(event.id));
  const red = active.filter((event) => isRed(event.payload)).length;
  if (!isYellowAfterSendOff({ yellow: active.length - red, red })) return;
  throw new ConflictException({
    code: 'CARD_PLAYER_SENT_OFF',
    message: '이미 퇴장한 선수라 옐로카드를 더 기록할 수 없어요. 앞의 카드가 잘못됐으면 먼저 취소해 주세요.',
  });
}
