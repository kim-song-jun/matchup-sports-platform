import { describe, expect, it } from 'vitest';
import type { V1MyTeam } from '@/types/api';
import {
  describeTeamGenderBlock,
  filterTournamentTeamsBySport,
  firstUnblockedTeam,
  getTournamentTeamEmptyState,
  resolveTeamGenderBlock,
  teamGenderBlockCue,
} from './tournament-team-eligibility';

function team(teamId: string, sportId: string): V1MyTeam {
  return {
    teamId,
    membershipId: `membership-${teamId}`,
    name: teamId,
    role: 'owner',
    status: 'active',
    logoUrl: null,
    sport: { sportId, name: sportId },
    region: null,
    memberCount: 6,
    canManage: true,
    canCreateTeamMatch: true,
    detailRoute: `/teams/${teamId}`,
    manageRoute: `/my/teams/${teamId}`,
  };
}

describe('filterTournamentTeamsBySport', () => {
  it('keeps only teams whose sport matches the tournament sport', () => {
    // Given: one futsal team and one running team owned by the same user.
    const teams = [team('futsal-team', 'sport-futsal'), team('running-team', 'sport-running')];

    // When: the tournament team candidates are filtered for futsal.
    const result = filterTournamentTeamsBySport(teams, 'sport-futsal');

    // Then: the unrelated running team cannot enter the application flow.
    expect(result.map((item) => item.teamId)).toEqual(['futsal-team']);
  });

  it('distinguishes no teams from teams that do not match the tournament sport', () => {
    expect(getTournamentTeamEmptyState(false, false)).toEqual({
      title: '소속된 팀이 없어요',
      description: '팀을 만든 뒤 대회에 참가 신청할 수 있어요.',
    });
    expect(getTournamentTeamEmptyState(true, false)).toEqual({
      title: '이 대회에 신청할 수 있는 팀이 없어요',
      description: '대회와 같은 종목의 팀을 만든 뒤 참가 신청을 해주세요.',
    });
  });

  it('정규 리그는 "리그"라고 부른다', () => {
    expect(getTournamentTeamEmptyState(false, true)).toEqual({
      title: '소속된 팀이 없어요',
      description: '팀을 만든 뒤 리그에 참가 신청할 수 있어요.',
    });
    expect(getTournamentTeamEmptyState(true, true)).toEqual({
      title: '이 리그에 신청할 수 있는 팀이 없어요',
      description: '리그와 같은 종목의 팀을 만든 뒤 참가 신청을 해주세요.',
    });
  });
});

// 서버 `findTeamGenderBlocker` 와 같은 판정이다 — 서버가 막을 팀을 화면이 미리 알려 주려는 것이라 둘이 어긋나면 안 된다.
describe('resolveTeamGenderBlock', () => {
  it.each([
    ['성별 구분 없음 대회', 'mixed', '성별 무관'],
    ['성별 미지정 대회', null, '남'],
    ['남성부에 남성팀', 'male', '남'],
    ['여성부에 여성팀', 'female', '여'],
    ['남성부에 성별 무관 팀', 'male', '성별 무관'],
    ['예전 별칭 「무관」', 'female', '무관'],
    ['구분 없는 대회에 여성팀', 'mixed', '여'],
  ] as const)('통과 — %s', (_name, category, rule) => {
    expect(resolveTeamGenderBlock(category, rule)).toBeNull();
  });

  it.each([
    ['저장값이 없는 팀', null],
    ['빈 문자열', ''],
    ['알 수 없는 값', '혼성'],
  ])('성별을 정하지 않은 팀(%s)은 대회 성별과 상관없이 막는다 — 구분 없는 대회도 마찬가지', (_name, rule) => {
    expect(resolveTeamGenderBlock('mixed', rule)).toEqual({ kind: 'unset' });
    expect(resolveTeamGenderBlock(null, rule)).toEqual({ kind: 'unset' });
    expect(resolveTeamGenderBlock('female', rule)).toEqual({ kind: 'unset' });
  });

  it('아직 팀 정보가 없으면(undefined) 막지 않는다 — 서버가 신청 때 다시 판정한다', () => {
    expect(resolveTeamGenderBlock('female', undefined)).toBeNull();
  });

  it('남성부에 여성팀, 여성부에 남성팀은 부문을 알려 주며 막는다', () => {
    expect(resolveTeamGenderBlock('male', '여')).toEqual({ kind: 'mismatch', requiredGender: 'male' });
    expect(resolveTeamGenderBlock('female', '남')).toEqual({ kind: 'mismatch', requiredGender: 'female' });
  });
});

describe('describeTeamGenderBlock', () => {
  it('성별을 정하지 않은 팀에는 먼저 정하라고 말하고 대회·리그 이름을 따른다', () => {
    expect(describeTeamGenderBlock({ kind: 'unset' }, '대회')).toEqual({
      title: '팀 성별을 먼저 정해 주세요',
      detail: '팀 설정에서 성별을 정하면 대회에 신청할 수 있어요.',
    });
    expect(describeTeamGenderBlock({ kind: 'unset' }, '리그').detail).toBe('팀 설정에서 성별을 정하면 리그에 신청할 수 있어요.');
  });

  it('부문이 맞지 않으면 서버와 같은 문장으로 이유를 말한다', () => {
    expect(describeTeamGenderBlock({ kind: 'mismatch', requiredGender: 'female' }, '대회')).toEqual({
      title: '여성부 대회에는 남성팀이 신청할 수 없어요.',
      detail: '팀 설정의 성별이 맞는지 확인해 주세요.',
    });
    expect(describeTeamGenderBlock({ kind: 'mismatch', requiredGender: 'male' }, '리그').title).toBe(
      '남성부 리그에는 여성팀이 신청할 수 없어요.',
    );
  });
});

describe('teamGenderBlockCue', () => {
  it('성별을 정하지 않은 팀과 부문이 맞지 않는 팀을 다른 말로 줄여 가리킨다', () => {
    expect(teamGenderBlockCue({ kind: 'unset' })).toBe('성별 설정 필요');
    expect(teamGenderBlockCue({ kind: 'mismatch', requiredGender: 'female' })).toBe('부문이 맞지 않아요');
  });
});

describe('firstUnblockedTeam', () => {
  const withGender = (teamId: string, genderRule: string | null | undefined) => ({ ...team(teamId, 'sport-futsal'), genderRule });

  it('skips teams whose stored gender blocks this competition and returns the first one that can apply', () => {
    const teams = [withGender('unset', null), withGender('male', '남'), withGender('any', '성별 무관'), withGender('female', '여')];

    expect(firstUnblockedTeam(teams, 'female')?.teamId).toBe('any');
    expect(firstUnblockedTeam(teams, 'mixed')?.teamId).toBe('male');
  });

  it('returns nothing when every team is blocked, so nothing is pre-selected', () => {
    expect(firstUnblockedTeam([withGender('unset', null), withGender('male', '남')], 'female')).toBeUndefined();
    expect(firstUnblockedTeam([], 'female')).toBeUndefined();
  });

  it('does not block a team whose gender the response did not carry', () => {
    expect(firstUnblockedTeam([withGender('legacy', undefined)], 'female')?.teamId).toBe('legacy');
  });
});
