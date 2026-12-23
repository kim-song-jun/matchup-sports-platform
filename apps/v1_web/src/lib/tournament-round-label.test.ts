import { describe, expect, it } from 'vitest';
import type { V1TournamentGroupPhase } from '@/types/api';
import { KNOCKOUT_PHASES, compactFixtureName, competitionFixtureName, competitionMatchLabel, isKnockoutPhase, tournamentRoundLabel, type CompetitionMatchLabelInput } from './tournament-round-label';

// 서버 tournament-round-label.spec.ts 와 같은 표 — 두 규칙이 갈리면 알림과 화면이 다른 이름을 쓴다.
describe('tournamentRoundLabel', () => {
  it.each([
    ['league_r1', '조별리그 1라운드'],
    ['league_r12', '조별리그 12라운드'],
    ['group', '조별리그'],
    ['round128', '128강'],
    ['round16', '16강'],
    ['16강', '16강'],
    ['quarter', '8강'],
    ['semi', '4강'],
    ['final', '결승'],
    ['third_place', '3·4위전'],
    [' FINAL ', '결승'],
  ])('%s → %s', (round, label) => {
    expect(tournamentRoundLabel(round)).toBe(label);
  });

  it('운영자가 한국어로 넣은 라운드와 모르는 값은 그대로 둔다', () => {
    expect(tournamentRoundLabel('준결승')).toBe('준결승');
    expect(tournamentRoundLabel('league_round_2')).toBe('league_round_2');
  });
});

// 서버 tournament-round-label.spec.ts 의 competitionMatchLabel 표와 같다 — 한쪽만 고치면 알림과 화면이 경기를 다르게 부른다.
describe('competitionMatchLabel', () => {
  it.each<[string, CompetitionMatchLabelInput, string]>([
    ['조 + 라운드(W9 실측: 2팀 조 2회전)', { groupName: 'A조', round: 'league_r2', legNumber: 2 }, 'A조 · 조별리그 2라운드'],
    ['조 이름이 머리에 있는 묶음 안', { groupName: 'A조', round: 'league_r2', legNumber: 2, withinGroup: true }, '조별리그 2라운드'],
    ['리그 방식 대회(조 하나 "리그")는 조별리그가 아니다(MD-QA #171)', { groupName: '리그', round: 'league_r1' }, '리그 1라운드'],
    ['리그 방식 대회 묶음 안', { groupName: '리그', round: 'league_r3', withinGroup: true }, '3라운드'],
    ['조 없는 결선', { groupName: null, round: 'semi', legNumber: 1 }, '4강'],
    ['결선 조(단계 이름이 곧 조 이름)', { groupName: '4강', round: '4강', legNumber: 1 }, '4강'],
    ['결선 2차전', { groupName: null, round: 'semi', legNumber: 2 }, '4강 2차'],
    ['시드의 조별 키', { groupName: 'B조', round: 'group', legNumber: 1 }, 'B조 · 조별리그'],
    ['어드민이 고른 조별 라운드', { groupName: 'A조', round: '조별 3라운드' }, 'A조 · 조별 3라운드'],
    ['빈 조 이름', { groupName: '  ', round: 'league_r1' }, '조별리그 1라운드'],
    ['정규 리그 주차', { groupName: null, round: '3주차', legNumber: 1 }, '3주차'],
    ['조가 있는 예선(운영자 입력 라운드)', { groupName: 'A조', round: '예선' }, 'A조 · 예선'],
    ['조 안의 결선 키', { groupName: '본선', round: 'final' }, '본선'],
    ['조 안의 N강', { groupName: 'A조', round: '8강' }, 'A조'],
    ['16강은 결선이라 조 이름을 붙이지 않는다', { groupName: '16강', round: 'round16' }, '16강'],
    ['16강 2차전은 차수만 붙는다', { groupName: '16강', round: '16강', legNumber: 2 }, '16강 2차'],
  ])('%s', (_case, input, label) => {
    expect(competitionMatchLabel(input)).toBe(label);
  });
});

// 어드민에서 고친 경기 제목이 어느 화면에서나 같은 이름으로 보여야 한다 — 새 화면이 competitionMatchLabel 을 바로 불러
// 제목이 빠지는 일(MD-QA 대회 상세 조별 일정)을 이 함수 하나로 막는다.
describe('competitionFixtureName', () => {
  const base = { groupName: 'A조', round: 'league_r1', legNumber: 1 };

  it('운영자가 정한 경기 제목이 있으면 그것을 쓴다', () => {
    expect(competitionFixtureName({ ...base, displayTitle: '풀리그 1라운드' })).toBe('풀리그 1라운드');
  });

  it('제목 앞뒤 공백은 지운다', () => {
    expect(competitionFixtureName({ ...base, displayTitle: '  개막전  ' })).toBe('개막전');
  });

  it.each([[undefined], [null], [''], ['   ']])('제목이 %j 이면 라운드·조 이름으로 만든 이름을 쓴다', (displayTitle) => {
    expect(competitionFixtureName({ ...base, displayTitle })).toBe('A조 · 조별리그 1라운드');
  });
});

// 영상 관리처럼 줄마다 경기 이름이 반복되는 화면용 짧은 이름. 단계 생성기가 저장하는 조 이름("1-1 · 예선 · A조")의 머리를 뗀다.
describe('compactFixtureName', () => {
  it.each<[string, CompetitionMatchLabelInput, string]>([
    ['단계 번호·이름이 붙은 조 + 조별 라운드', { groupName: '1-1 · 예선 · A조', round: 'league_r1' }, 'A조 1라운드'],
    ['머리가 없는 조 이름', { groupName: 'A조', round: 'league_r2', legNumber: 2 }, 'A조 2라운드'],
    ['리그 방식 대회(조 하나 "리그")', { groupName: '1-1 · 본선 · 리그', round: 'league_r3' }, '리그 3라운드'],
    ['조가 없으면 「조별리그」가 있어야 뜻이 읽힌다', { groupName: null, round: 'league_r1' }, '조별리그 1라운드'],
    ['단계 머리가 붙은 결선 조', { groupName: '2-1 · 본선 · 본선 토너먼트 · 4강', round: 'semi' }, '본선 토너먼트 · 4강'],
    ['결선 2차전은 차수가 붙는다', { groupName: '2-1 · 본선 · 본선 토너먼트 · 4강', round: 'semi', legNumber: 2 }, '본선 토너먼트 · 4강 2차'],
    ['운영자가 입력한 라운드는 그대로 둔다', { groupName: '1-1 · 예선 · A조', round: '조별 3라운드' }, 'A조 · 조별 3라운드'],
    ['단계 이름에 가운뎃점이 든 조', { groupName: '2-2 · 3·4위전 · B조', round: 'league_r1' }, 'B조 1라운드'],
  ])('%s', (_case, input, label) => {
    expect(compactFixtureName(input)).toBe(label);
  });

  it('운영자가 정한 경기 제목이 있으면 그것을 쓴다', () => {
    expect(compactFixtureName({ groupName: '1-1 · 예선 · A조', round: 'league_r1', displayTitle: '  개막전  ' })).toBe('개막전');
  });

  it('모양이 달라도 compact 가 competitionMatchLabel 과 갈라지는 곳은 조 머리와 조별리그 반복뿐이다', () => {
    const input = { groupName: '16강', round: 'round16', legNumber: 2 };
    expect(compactFixtureName(input)).toBe(competitionMatchLabel(input));
  });
});

describe('KNOCKOUT_PHASES', () => {
  // V1TournamentGroupPhase 에 값이 늘면 이 Record 가 컴파일 오류로 먼저 알려 준다(결선 단계 누락 = 공개 대진표에서 경기 소실).
  const everyKnockoutPhase: Record<Exclude<V1TournamentGroupPhase, 'group'>, true> = {
    round128: true, round64: true, round32: true, round16: true, round12: true, quarter: true, semi: true, final: true, third_place: true, fifth_place: true,
  };

  it('조별을 뺀 모든 단계를 큰 단계부터 담는다', () => {
    expect([...KNOCKOUT_PHASES].sort()).toEqual(Object.keys(everyKnockoutPhase).sort());
    expect(KNOCKOUT_PHASES.map(tournamentRoundLabel)).toEqual(['128강', '64강', '32강', '16강', '12강', '8강', '4강', '결승', '3·4위전', '5·6위전']);
  });

  it('isKnockoutPhase — 결선 단계만 참이다', () => {
    expect(KNOCKOUT_PHASES.every((phase) => isKnockoutPhase(phase))).toBe(true);
    expect(['group', '', 'league_r1', 'round256'].some((phase) => isKnockoutPhase(phase))).toBe(false);
  });
});
