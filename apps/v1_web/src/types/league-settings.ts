import type { V1ScoreboardDisplayOptions, V1SubstitutionMode, V1TournamentGenderCategory } from './api';

export interface LeagueSettings {
  leagueId: string;
  title: string;
  rulesText: string;
  regionId: string | null;
  startsOn: string | null;
  endsOn: string | null;
  registrationDeadlineAt: string | null;
  plannedFixtureCount: number | null;
  /** 참가팀 정원. null이면 무제한이다. */
  maxTeams: number | null;
  minPlayers: number;
  /** 팀 명단 최대 인원. null이면 제한 없음이다. */
  maxPlayers: number | null;
  /** 성별 카테고리. 성별을 받기 전에 만든 리그는 null 이다. */
  genderCategory: V1TournamentGenderCategory | null;
  updatedAt: string;
  status: string;
  sportName: string;
  /** 출전 인원(GK 포함). 경기 설정이 없으면 null. */
  lineupMaxPlayers?: number | null;
  substitutionMode?: V1SubstitutionMode | null;
  /** 자유 교체면 null. */
  maxSubstitutions?: number | null;
  /** 전광판(전체 화면 보기)에서 관전자에게 허용할 표시 항목. null·생략은 모두 허용(기본값)이다. */
  scoreboardDisplayOptions?: V1ScoreboardDisplayOptions | null;
}
export interface UpdateLeagueSettings {
  expectedUpdatedAt: string;
  title: string;
  rulesText: string;
  regionId: string;
  startsOn: string;
  endsOn: string;
  registrationDeadlineAt: string | null;
  plannedFixtureCount: number | null;
  /** 생략하면 기존 정원 유지, null이면 무제한으로 변경한다. */
  maxTeams?: number | null;
  /** 생략하면 기존 최소 인원 유지. */
  minPlayers?: number;
  /** 생략하면 기존 최대 인원 유지, null이면 제한 없음으로 변경한다. */
  maxPlayers?: number | null;
  /** 생략하면 기존 성별 유지. */
  genderCategory?: V1TournamentGenderCategory;
  /** 아래 셋은 생략하면 기존 값 유지. 리그가 시작되면 바꿀 수 없다. */
  lineupMaxPlayers?: number;
  substitutionMode?: V1SubstitutionMode;
  maxSubstitutions?: number;
  /** 생략하면 기존 전광판 표시 항목 유지. */
  scoreboardDisplayOptions?: V1ScoreboardDisplayOptions | null;
}
