import { Prisma } from '@prisma/client';
import { assertCardBeforeSendOff } from './card-after-send-off';

type Card = { id: string; card: 'YELLOW' | 'RED'; participantId?: string };

function transaction(cards: readonly Card[], reversed: readonly string[] = []) {
  return {
    v1GameEvent: {
      findMany: async ({ where }: { where: { participantId?: string; reversesEventId?: { in: string[] } } }) =>
        where.reversesEventId
          ? reversed.filter((id) => where.reversesEventId?.in.includes(id)).map((reversesEventId) => ({ reversesEventId }))
          : cards
              .filter((card) => (card.participantId ?? 'p') === where.participantId)
              .map(({ id, card }) => ({ id, payload: { card } })),
    },
  } as unknown as Prisma.TransactionClient;
}

describe('assertCardBeforeSendOff', () => {
  const yellow = { participantId: 'p', payload: { card: 'YELLOW' } };
  const [y1, y2, red]: Card[] = [{ id: 'y1', card: 'YELLOW' }, { id: 'y2', card: 'YELLOW' }, { id: 'r', card: 'RED' }];
  const rejected = expect.objectContaining({ response: expect.objectContaining({ code: 'CARD_PLAYER_SENT_OFF' }) });

  it('옐로를 받고 퇴장한 선수의 옐로를 거절한다', async () => {
    await expect(assertCardBeforeSendOff(transaction([y1, y2, red]), 'g', yellow)).rejects.toEqual(rejected);
    await expect(assertCardBeforeSendOff(transaction([y1, red]), 'g', yellow)).rejects.toEqual(rejected);
    await expect(assertCardBeforeSendOff(transaction([y1, y2]), 'g', yellow)).rejects.toEqual(rejected);
  });

  it('첫 옐로와 두 번째 옐로, 한 번에 퇴장한 선수의 첫 옐로, 레드는 받는다', async () => {
    await expect(assertCardBeforeSendOff(transaction([]), 'g', yellow)).resolves.toBeUndefined();
    await expect(assertCardBeforeSendOff(transaction([y1]), 'g', yellow)).resolves.toBeUndefined();
    await expect(assertCardBeforeSendOff(transaction([red]), 'g', yellow)).resolves.toBeUndefined();
    await expect(assertCardBeforeSendOff(transaction([y1, y2]), 'g', { participantId: 'p', payload: { card: 'RED' } })).resolves.toBeUndefined();
  });

  it('취소한 카드와 다른 선수의 카드는 세지 않는다', async () => {
    await expect(assertCardBeforeSendOff(transaction([y1, y2, red], ['y2', 'r']), 'g', yellow)).resolves.toBeUndefined();
    const others = [y1, y2, red].map((card) => ({ ...card, participantId: 'q' }));
    await expect(assertCardBeforeSendOff(transaction(others), 'g', yellow)).resolves.toBeUndefined();
  });

  it('이미 퇴장한 선수의 레드를 거절하고, 퇴장이 빠졌거나 취소됐으면 받는다', async () => {
    const card = { participantId: 'p', payload: { card: 'RED' } };
    await expect(assertCardBeforeSendOff(transaction([red]), 'g', card)).rejects.toEqual(rejected);
    await expect(assertCardBeforeSendOff(transaction([y1, y2, red]), 'g', card)).rejects.toEqual(rejected);
    await expect(assertCardBeforeSendOff(transaction([red], ['r']), 'g', card)).resolves.toBeUndefined();
    await expect(assertCardBeforeSendOff(transaction([y1, y2]), 'g', card)).resolves.toBeUndefined();
    await expect(assertCardBeforeSendOff(transaction([{ ...red, participantId: 'q' }]), 'g', card)).resolves.toBeUndefined();
  });
});
