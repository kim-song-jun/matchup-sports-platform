import type { V1MyTeam, V1TournamentGenderCategory } from '@/types/api';
import { competitionKindLabel } from './v1-status-labels';

export function filterTournamentTeamsBySport(
  teams: readonly V1MyTeam[],
  tournamentSportId: string,
): V1MyTeam[] {
  return teams.filter((team) => team.sport.sportId === tournamentSportId);
}

/** 신청 화면·내 신청 화면이 같이 쓴다. 정규 리그는 "리그"라고 부른다(`kind === 'regular_league'`). */
export function getTournamentTeamEmptyState(hasAnyTeam: boolean, isRegularLeague: boolean) {
  const noun = competitionKindLabel(isRegularLeague ? 'LEAGUE' : 'TOURNAMENT');
  return hasAnyTeam
    ? {
        title: `이 ${noun}에 신청할 수 있는 팀이 없어요`,
        description: `${noun}와 같은 종목의 팀을 만든 뒤 참가 신청을 해주세요.`,
      }
    : {
        title: '소속된 팀이 없어요',
        description: `팀을 만든 뒤 ${noun}에 참가 신청할 수 있어요.`,
      };
}

export type TeamGenderBlock =
  | { kind: 'unset' }
  | { kind: 'mismatch'; requiredGender: 'male' | 'female' };

/**
 * 서버 `findTeamGenderBlocker`(team-gender-eligibility.ts)의 화면 쪽 거울이다 — 서버가 신청을 거절할 팀을 누르기 전에 알린다.
 * 팀 성별이 정본(`성별 무관`·`남`·`여`)이나 예전 별칭(`무관`, `any`)이 아니면 정하지 않은 것으로 본다.
 * `undefined` 는 팀 정보를 아직 받지 못한 상태라 막지 않는다.
 */
export function resolveTeamGenderBlock(
  genderCategory: V1TournamentGenderCategory | null | undefined,
  teamGenderRule: string | null | undefined,
): TeamGenderBlock | null {
  if (teamGenderRule === undefined) return null;
  const isAny = teamGenderRule === '성별 무관' || teamGenderRule === '무관' || teamGenderRule === 'any';
  if (!isAny && teamGenderRule !== '남' && teamGenderRule !== '여') return { kind: 'unset' };
  if (genderCategory === 'male' && teamGenderRule === '여') return { kind: 'mismatch', requiredGender: 'male' };
  if (genderCategory === 'female' && teamGenderRule === '남') return { kind: 'mismatch', requiredGender: 'female' };
  return null;
}

/** The team the apply wizard may pre-select: the first one whose stored gender does not already block this competition. */
export function firstUnblockedTeam<T extends Pick<V1MyTeam, 'genderRule'>>(
  teams: readonly T[],
  genderCategory: V1TournamentGenderCategory | null | undefined,
): T | undefined {
  return teams.find((team) => resolveTeamGenderBlock(genderCategory, team.genderRule) === null);
}

/** Short label for a space-poor row (apply summary); `describeTeamGenderBlock` carries the full reason. */
export function teamGenderBlockCue(block: TeamGenderBlock): string {
  return block.kind === 'unset' ? '성별 설정 필요' : '부문이 맞지 않아요';
}

export function describeTeamGenderBlock(block: TeamGenderBlock, noun: string): { title: string; detail: string } {
  if (block.kind === 'unset') {
    return {
      title: '팀 성별을 먼저 정해 주세요',
      detail: `팀 설정에서 성별을 정하면 ${noun}에 신청할 수 있어요.`,
    };
  }
  const [division, opposite] = block.requiredGender === 'female' ? ['여성', '남성'] : ['남성', '여성'];
  return {
    title: `${division}부 ${noun}에는 ${opposite}팀이 신청할 수 없어요.`,
    detail: '팀 설정의 성별이 맞는지 확인해 주세요.',
  };
}
