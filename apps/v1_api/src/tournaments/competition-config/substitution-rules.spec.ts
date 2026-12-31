import { resolveSubstitutionRule } from './substitution-rules';

const lineup = { substitutions: 'limited', maxSubstitutions: 6, maxSubstitutionWindows: 4, halftimeSubstitutionFree: true };
const rule = (maxSubstitutions: number) => ({ maxSubstitutions, maxSubstitutionWindows: null, halftimeSubstitutionFree: false });
const tournamentRules = { default: rule(5), knockout: rule(7) };

describe('resolveSubstitutionRule', () => {
  it('대회에 따로 정한 게 없으면 경기 설정 버전의 값이다', () => {
    expect(resolveSubstitutionRule({ lineup, gameRule: null, tournamentRules: null, phase: 'group' })).toEqual({
      maxSubstitutions: 6, maxSubstitutionWindows: 4, halftimeSubstitutionFree: true,
    });
  });

  it.each([
    ['group', 5],
    ['semi', 7],
    ['final', 7],
    ['third_place', 7],
    [null, 5],
  ] as const)('%s 경기의 교체 선수 수는 %i', (phase, expected) => {
    expect(resolveSubstitutionRule({ lineup, gameRule: null, tournamentRules, phase }).maxSubstitutions).toBe(expected);
  });

  it('경기에 고정한 규칙이 대회의 지금 규칙보다 앞선다', () => {
    expect(resolveSubstitutionRule({ lineup, gameRule: rule(3), tournamentRules, phase: 'final' }).maxSubstitutions).toBe(3);
  });
});
