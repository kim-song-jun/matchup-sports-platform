import { describe, expect, it } from 'vitest';
import { openSendOffs, reconcileSendOffs, sendOffProblems, writtenCardKeys, type ResultCard } from './result-send-off';

const Y = (id: string, participantId = 'p', minute?: number, period = 1): ResultCard => ({ id, participantId, card: 'YELLOW', minute, period });
const R = (id: string, participantId = 'p', minute?: number, period = 1): ResultCard => ({ id, participantId, card: 'RED', minute, period });
const brief = (cards: readonly ResultCard[]) => cards.map((card) => `${card.participantId}${card.card[0]}${card.accumulated ? '*' : ''}`);

/** 고치기 한 번. */
const edit = (cards: readonly ResultCard[], change: (cards: ResultCard[]) => ResultCard[]) => reconcileSendOffs(cards, change([...cards]));

describe('openSendOffs', () => {
  it('콘솔이 기록한 누적 퇴장을 두 번째 옐로 뒤에 두고, 한 번에 받은 레드는 그대로 둔다', () => {
    expect(brief(openSendOffs([Y('1', 'p', 5), Y('2', 'p', 9), Y('3', 'q', 3), R('4', 'p', 9), R('5', 'r', 2)]))).toEqual(['pY', 'pY', 'pR*', 'qY', 'rR']);
  });

  it('퇴장이 빠진 채 저장된 옐로 2장은 퇴장을 채운다', () => {
    const opened = openSendOffs([Y('1', 'p', 5), Y('2', 'p', 9, 2)]);
    expect(brief(opened)).toEqual(['pY', 'pY', 'pR*']);
    expect(opened[2]).toMatchObject({ minute: 9, period: 2 });
  });
});

describe('reconcileSendOffs', () => {
  it('두 번째 옐로가 생기면 같은 시각의 퇴장이 붙고, 옐로를 지우면 함께 빠진다', () => {
    const two = edit([Y('1', 'p', 5)], (cards) => [...cards, Y('2', 'p', 12, 2)]);
    expect(brief(two)).toEqual(['pY', 'pY', 'pR*']);
    expect(two[2]).toMatchObject({ minute: 12, period: 2 });
    expect(brief(edit(two, (cards) => cards.filter((card) => card.id !== '1')))).toEqual(['pY']);
  });

  it('옐로를 다른 선수로 옮기면 퇴장도 원래 선수에서 빠진다', () => {
    const two = edit([Y('1')], (cards) => [...cards, Y('2')]);
    expect(brief(edit(two, (cards) => cards.map((card) => (card.id === '2' ? { ...card, participantId: 'q' } : card))))).toEqual(['pY', 'qY']);
  });

  it('레드만 지우면 다시 붙는다', () => {
    const two = edit([Y('1')], (cards) => [...cards, Y('2')]);
    expect(brief(edit(two, (cards) => cards.filter((card) => card.card !== 'RED')))).toEqual(['pY', 'pY', 'pR*']);
  });

  it('시간을 나중에 적으면 퇴장이 두 번째로 받은 옐로의 시각을 따라간다', () => {
    const two = edit([Y('1', 'p', 8)], (cards) => [...cards, Y('2')]);
    const later = edit(two, (cards) => cards.map((card) => (card.id === '2' ? { ...card, minute: 12 } : card)));
    expect(later.find((card) => card.accumulated)).toMatchObject({ minute: 12 });
    const earlier = edit(two, (cards) => cards.map((card) => (card.id === '2' ? { ...card, minute: 3 } : card)));
    expect(earlier.find((card) => card.accumulated)).toMatchObject({ minute: 8 });
  });

  it('콘솔이 옐로와 다른 시각에 적은 퇴장은 시각을 바꾸지 않는다', () => {
    const opened = openSendOffs([Y('1', 'p', 5), Y('2', 'p', 9), R('3', 'p', 10)]);
    const moved = edit(opened, (cards) => cards.map((card) => (card.id === '2' ? { ...card, minute: 8 } : card)));
    expect(moved.find((card) => card.accumulated)).toMatchObject({ id: '3', minute: 10 });
  });

  it('한 번에 받은 레드는 옐로를 더하거나 지워도 사라지지 않는다', () => {
    const added = edit([Y('1'), R('2')], (cards) => [...cards, Y('3')]);
    expect(brief(added)).toEqual(['pY', 'pR', 'pY']);
    expect(brief(edit(added, (cards) => cards.filter((card) => card.id !== '3')))).toEqual(['pY', 'pR']);
  });

  it('선수를 고르지 않은 카드는 모아서 세지 않는다', () => {
    expect(brief(edit([Y('1', '')], (cards) => [...cards, Y('2', '')]))).toEqual(['Y', 'Y']);
  });
});

describe('sendOffProblems', () => {
  const none = new Set<string>();

  it('퇴장한 선수에게 더 적은 카드만 막는다', () => {
    const two = edit([Y('1')], (cards) => [...cards, Y('2')]);
    expect(sendOffProblems(two, none).size).toBe(0);
    expect([...sendOffProblems(edit(two, (cards) => [...cards, Y('3')]), none).keys()]).toEqual(['3']);
    expect([...sendOffProblems(edit(two, (cards) => [...cards, R('4')]), none).keys()]).toEqual(['4']);
    expect([...sendOffProblems(edit([Y('1'), R('2')], (cards) => [...cards, Y('3')]), none).keys()]).toEqual(['3']);
    expect(sendOffProblems([R('1'), Y('2')], none).size).toBe(0);
  });

  it('한 번에 퇴장한 선수에게 레드를 더 적으면 막고, 열 때부터 2장이던 레드는 막지 않는다', () => {
    expect([...sendOffProblems([R('1'), R('2')], none).keys()]).toEqual(['2']);
    expect([...sendOffProblems([R('1'), R('2')], writtenCardKeys([R('2')])).keys()]).toEqual(['1']);
    expect(sendOffProblems([R('1'), R('2')], writtenCardKeys([R('1'), R('2')])).size).toBe(0);
    expect([...sendOffProblems([R('1'), R('2'), R('3')], writtenCardKeys([R('1'), R('2')])).keys()]).toEqual(['3']);
    expect(sendOffProblems([R('1'), R('2', 'q')], none).size).toBe(0);
  });

  it('열 때부터 있던 카드는 막지 않고, 새로 더한 카드와 옮겨 온 카드는 막는다', () => {
    const opened = openSendOffs([Y('1'), Y('2'), Y('3'), R('4'), Y('5', 'q')]);
    const keys = writtenCardKeys(opened);
    expect(sendOffProblems(opened, keys).size).toBe(0);
    expect([...sendOffProblems(edit(opened, (cards) => [...cards, Y('6')]), keys).keys()]).toEqual(['6']);
    const moved = edit(opened, (cards) => cards.map((card) => (card.id === '5' ? { ...card, participantId: 'p' } : card)));
    expect([...sendOffProblems(moved, keys).keys()]).toEqual(['5']);
  });
});

describe('어떤 순서로 고쳐도 지켜지는 것', () => {
  /** 재현되는 난수. */
  const random = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };

  it('옐로 2장이면 언제나 퇴장이 있고, 자동 퇴장은 옐로 2장인 선수에게 하나만 있다', () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const next = random(seed);
      const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
      const written = Array.from({ length: Math.floor(next() * 6) }, (_, index): ResultCard =>
        ({ id: `b${index}`, participantId: pick(['p', 'q']), card: pick(['YELLOW', 'YELLOW', 'RED']), minute: pick([undefined, 3, 7]), period: 1 }));
      let cards = openSendOffs(written);
      for (let step = 0; step < 25; step += 1) {
        const target = cards.length > 0 ? pick(cards.filter((card) => !card.accumulated).concat(cards.slice(0, 1))) : undefined;
        cards = edit(cards, (list) => {
          const action = next();
          if (target === undefined || action < 0.35) {
            return [...list, { id: `s${step}`, participantId: pick(['p', 'q', '']), card: pick(['YELLOW', 'YELLOW', 'RED']), minute: undefined, period: 1 }];
          }
          if (action < 0.6) return list.filter((card) => card.id !== target.id);
          if (action < 0.75) return list.map((card) => (card.id === target.id ? { ...card, participantId: pick(['p', 'q']) } : card));
          if (action < 0.9) return list.map((card) => (card.id === target.id ? { ...card, minute: pick([undefined, 1, 5, 9]) } : card));
          return list.map((card) => (card.id === target.id && !card.accumulated ? { ...card, card: pick(['YELLOW', 'RED']) } : card));
        });
        expect(new Set(cards.map((card) => card.id)).size).toBe(cards.length);
        for (const player of ['p', 'q']) {
          const own = cards.filter((card) => card.participantId === player);
          const yellows = own.filter((card) => card.card === 'YELLOW').length;
          const attached = own.filter((card) => card.accumulated).length;
          if (yellows >= 2) expect(own.some((card) => card.card === 'RED')).toBe(true);
          expect(attached).toBeLessThanOrEqual(yellows >= 2 ? 1 : 0);
        }
      }
    }
  });
});
