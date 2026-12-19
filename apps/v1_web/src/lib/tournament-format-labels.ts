import type { V1TournamentFormat } from '@/types/api';

/** 어드민 대회 화면이 형식을 부르는 이름의 단일 표. 공개 화면 문구는 `lib/competition-kind.ts` 가 따로 맡는다. */
export const TOURNAMENT_FORMAT_NAMES: Record<V1TournamentFormat, string> = {
  group_knockout: '조별리그 → 토너먼트',
  knockout: '토너먼트만',
  league: '리그전',
  league_knockouts: '여러 단계(예선 → 결선 여러 개)',
};

export type TournamentSwitchMode = V1TournamentFormat | 'staged';

export const TOURNAMENT_SWITCH_MODE_OPTIONS: ReadonlyArray<{
  mode: TournamentSwitchMode;
  label: string;
  flow: string;
  description: string;
  maxTeams: number;
}> = [
  {
    mode: 'knockout',
    label: '토너먼트',
    flow: '단판 토너먼트',
    description: '한 번 지면 탈락하는 대진이에요. 2~64팀 자유 편성 또는 6강 결승 직행을 고를 수 있어요.',
    maxTeams: 64,
  },
  {
    mode: 'league',
    label: '리그전',
    flow: '풀리그 순위',
    description: '참가팀이 돌아가며 맞붙어 승점으로 순위를 정해요.',
    maxTeams: 64,
  },
  {
    mode: 'group_knockout',
    label: '조별리그 → 토너먼트',
    flow: '예선 조 → 결선 토너먼트',
    description: '예선 조별리그를 치른 뒤 조 상위 팀이 결선 토너먼트에 진출해요.',
    maxTeams: 64,
  },
  {
    mode: 'league_knockouts',
    label: '조별리그 + 복수 토너먼트',
    flow: '예선 조 → 상위·하위 결선',
    description: '예선 순위에 따라 1부·2부(상위·하위) 결선 토너먼트를 여러 개 동시에 진행해요.',
    maxTeams: 128,
  },
  {
    mode: 'staged',
    label: '여러 단계 (자유 조합)',
    flow: '리그 ↔ 토너먼트 자유 조합',
    description: '1차·2차·결선 단계를 원하는 개수만큼 두고 풀리그와 토너먼트를 자유롭게 섞어요.',
    maxTeams: 128,
  },
];

export function maxTeamsForFormat(mode: TournamentSwitchMode): number {
  return TOURNAMENT_SWITCH_MODE_OPTIONS.find((item) => item.mode === mode)?.maxTeams ?? 64;
}

export function resolveTournamentSwitchMode(
  format: V1TournamentFormat | undefined,
  hasStagePlan: boolean,
): TournamentSwitchMode {
  if (hasStagePlan) return 'staged';
  return format ?? 'group_knockout';
}

export function tournamentStructureLabel(
  format: V1TournamentFormat | undefined,
  hasStagePlan: boolean,
): string {
  if (hasStagePlan) return '여러 단계 (자유 조합)';
  if (!format) return '방식 미정';
  if (format === 'league_knockouts') return '조별리그 + 복수 토너먼트';
  return TOURNAMENT_FORMAT_NAMES[format];
}
