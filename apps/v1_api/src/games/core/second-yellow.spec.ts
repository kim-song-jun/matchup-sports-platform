import { V1GameEventType, V1GameSourceType } from '@prisma/client';
import { validateGameResultInvariants } from './game-invariants';
import { isCardAfterSendOff, lacksSendOff, withSendOff } from './second-yellow';

describe('옐로 2장은 언제나 퇴장', () => {
  it('옐로 2장부터 퇴장이 있어야 한다', () => {
    expect([[1, 0], [2, 1], [3, 1], [0, 1]].map(([yellow, red]) => lacksSendOff({ yellow, red }))).toEqual([false, false, false, false]);
    expect([[2, 0], [3, 0]].map(([yellow, red]) => lacksSendOff({ yellow, red }))).toEqual([true, true]);
  });

  it('빠진 퇴장만 채우고 나머지는 그대로 둔다', () => {
    expect(withSendOff({ yellow: 2, red: 0 })).toEqual({ yellow: 2, red: 1 });
    expect(withSendOff({ yellow: 2, red: 1 })).toEqual({ yellow: 2, red: 1 });
    expect(withSendOff({ yellow: 1, red: 0 })).toEqual({ yellow: 1, red: 0 });
    expect(withSendOff({ yellow: 0, red: 2 })).toEqual({ yellow: 0, red: 2 });
  });

  it('한 번에 퇴장한 선수의 첫 옐로만 퇴장 뒤에 받는다', () => {
    expect(isCardAfterSendOff({ yellow: 0, red: 1 }, 'YELLOW')).toBe(false);
    expect(isCardAfterSendOff({ yellow: 1, red: 0 }, 'YELLOW')).toBe(false);
    expect(isCardAfterSendOff({ yellow: 1, red: 1 }, 'YELLOW')).toBe(true);
    expect(isCardAfterSendOff({ yellow: 2, red: 0 }, 'YELLOW')).toBe(true);
    expect(isCardAfterSendOff({ yellow: 0, red: 1 }, 'RED')).toBe(true);
    expect(isCardAfterSendOff({ yellow: 2, red: 0 }, 'RED')).toBe(false);
  });
});

describe('validateGameResultInvariants — 친선 결과의 카드', () => {
  const validate = (cards: { yellow: number; red: number }, recorded: readonly ('YELLOW' | 'RED')[]) =>
    validateGameResultInvariants({
      sourceType: V1GameSourceType.TEAM_MATCH,
      score: { home: 0, away: 0 },
      sides: [{ id: 'home', sideKey: 'HOME' }, { id: 'away', sideKey: 'AWAY' }],
      participants: [{ id: 'p', sideId: 'home', goals: 0, cards }],
      events: recorded.map((card, index) => ({
        id: `e-${index}`, type: V1GameEventType.CARD, sideId: 'home', participantId: 'p', period: 1, clockMs: index, sequence: index + 1, card,
      })),
      scorerPolicy: 'optional_with_warning',
      missingScorer: false,
    });
  const missing = expect.objectContaining({ code: 'RESULT_SEND_OFF_MISSING' });

  it('콘솔을 쓰지 않은 결과에 퇴장 없는 옐로 2장은 받지 않는다', () => {
    expect(() => validate({ yellow: 2, red: 0 }, [])).toThrow(missing);
    expect(() => validate({ yellow: 2, red: 1 }, [])).not.toThrow();
  });

  it('콘솔에 레드 저장만 실패해 옐로 2장만 남았으면 퇴장을 채운 결과를 받는다', () => {
    expect(() => validate({ yellow: 2, red: 1 }, ['YELLOW', 'YELLOW'])).not.toThrow();
    expect(() => validate({ yellow: 2, red: 0 }, ['YELLOW', 'YELLOW'])).toThrow(missing);
  });

  it('콘솔 기록과 다른 카드는 그대로 거절한다', () => {
    const mismatch = expect.objectContaining({ code: 'SCORE_EVENT_MISMATCH' });
    expect(() => validate({ yellow: 1, red: 1 }, ['YELLOW'])).toThrow(mismatch);
    expect(() => validate({ yellow: 2, red: 2 }, ['YELLOW', 'YELLOW'])).toThrow(mismatch);
  });

  it('손으로 적은 레드 2장은 받지 않고, 예전에 콘솔에 2장 기록된 경기는 끝낼 수 있다', () => {
    expect(() => validate({ yellow: 0, red: 2 }, [])).toThrow(expect.objectContaining({ code: 'RESULT_SEND_OFF_DUPLICATED' }));
    expect(() => validate({ yellow: 0, red: 2 }, ['RED', 'RED'])).not.toThrow();
  });
});
