import { tallyTeamFouls, teamFoulFromPeriod, type TeamFoulEventRow } from './public-team-fouls';

const sides = new Map([['home', 'HOME'], ['away', 'AWAY']] as const);
let sequence = 0;
const event = (type: string, payload: Record<string, unknown> = {}, overrides: Partial<TeamFoulEventRow> = {}): TeamFoulEventRow => {
  sequence += 1;
  return { id: `e-${sequence}`, type: type as TeamFoulEventRow['type'], sideId: 'home', participantId: 'p-1', period: 1, sequence, reversesEventId: null, payload: payload as TeamFoulEventRow['payload'], ...overrides };
};
const home = (events: TeamFoulEventRow[], period = 1) => tallyTeamFouls(events, sides, period).home;

describe('tallyTeamFouls — 카드의 팀 파울 선택', () => {
  it('넣은 카드만 세고, 고른 값이 없는 이전 카드는 전처럼 센다', () => {
    expect(home([event('CARD', { card: 'YELLOW', teamFoul: true })])).toBe(1);
    expect(home([event('CARD', { card: 'YELLOW', teamFoul: false })])).toBe(0);
    expect(home([event('CARD', { card: 'RED', teamFoul: false })])).toBe(0);
    expect(home([event('CARD', { card: 'YELLOW' }), event('CARD', { card: 'RED' }, { participantId: 'p-2' })])).toBe(2);
  });

  it('넣지 않은 옐로도 경고 누적에는 들어가 뒤의 레드를 세지 않는다', () => {
    const cards = [event('CARD', { card: 'YELLOW', teamFoul: false }), event('CARD', { card: 'YELLOW', teamFoul: true }), event('CARD', { card: 'RED' })];
    expect(home(cards)).toBe(1);
  });

  it('카드를 취소하면 넣은 팀 파울도 빠지고, 파울은 선택과 관계없이 센다', () => {
    const card = event('CARD', { card: 'YELLOW', teamFoul: true });
    expect(home([card, event('CORRECTION', {}, { reversesEventId: card.id }), event('FOUL', {}, { participantId: null })])).toBe(1);
  });

  it('구간마다 따로 센다', () => {
    const cards = [event('CARD', { card: 'YELLOW', teamFoul: true }), event('CARD', { card: 'RED', teamFoul: true }, { period: 2, participantId: 'p-2' })];
    expect([home(cards, 1), home(cards, 2)]).toEqual([1, 1]);
  });
});

describe('풋살 연장의 팀 파울 누적(FIFA Law 13)', () => {
  const regular = [{ extraTime: false }, { extraTime: false }, { extraTime: true }, { extraTime: true }];
  const from = (period: number, sportCode = 'futsal') => teamFoulFromPeriod(period, { sportCode, periods: regular });

  it('연장은 후반부터 이어 세고, 정규 피리어드와 축구는 구간마다 센다', () => {
    expect([1, 2, 3, 4].map((period) => from(period))).toEqual([1, 2, 2, 2]);
    expect(from(3, 'football')).toBe(3);
    expect(teamFoulFromPeriod(2, { sportCode: 'futsal', periods: [{ extraTime: false }, { extraTime: true }] })).toBe(1);
    expect(teamFoulFromPeriod(3, null)).toBe(3);
  });

  it('첫 피리어드부터 지금 피리어드까지의 파울만 더한다', () => {
    const fouls = [1, 2, 3, 4].map((period) => event('FOUL', {}, { period }));
    expect(tallyTeamFouls(fouls, sides, 3, from(3)).home).toBe(2);
    expect(tallyTeamFouls(fouls, sides, 4, from(4)).home).toBe(3);
  });
});
