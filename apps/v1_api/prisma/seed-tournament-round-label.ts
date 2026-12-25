// src/tournaments/tournament-round-label.ts 의 복사본이다. 리그 QA 시드는 배포 이미지 안에서 ts-node 로
// 돌며 seed-alpha-tournament-qa.ts 를 거쳐 이 파일을 읽는데, 그 이미지에는 src/ 가 없다.
// 두 구현이 같은지는 src/tournaments/seed-alpha-tournament-qa.spec.ts 가 단언한다.
export const SEED_TOURNAMENT_PHASE_LABEL: Readonly<Record<string, string>> = {
  group: '조별리그',
  round128: '128강',
  round64: '64강',
  round32: '32강',
  round16: '16강',
  round12: '12강',
  quarter: '8강',
  semi: '4강',
  semifinal: '4강',
  final: '결승',
  third_place: '3·4위전',
  fifth_place: '5·6위전',
};

const LEAGUE_ROUND = /^league_r(\d+)$/;
/** 리그 방식 대회 템플릿이 만드는 하나뿐인 조 이름(bracket-template-plan.ts). */
const LEAGUE_FORMAT_GROUP = '리그';

export function seedTournamentRoundLabel(round: string): string {
  const trimmed = round.trim();
  const leagueRound = LEAGUE_ROUND.exec(trimmed);
  if (leagueRound !== null) return `조별리그 ${Number(leagueRound[1])}라운드`;
  return SEED_TOURNAMENT_PHASE_LABEL[trimmed.toLowerCase()] ?? trimmed;
}

/** 결선은 저장한 조 이름을 표시 이름으로 쓴다. 조별·예선은 조 이름과 라운드를 함께 쓴다. */
function isKnockoutRound(round: string): boolean {
  return /^(\d+강|준결승|결승|3·4위전|5·6위전)$/.test(seedTournamentRoundLabel(round).trim());
}

/** src/tournaments/tournament-round-label.ts 의 competitionMatchLabel 복사본. */
export function seedCompetitionMatchLabel({
  groupName,
  round,
  legNumber,
  withinGroup = false,
}: {
  groupName?: string | null;
  round: string;
  legNumber?: number | null;
  withinGroup?: boolean;
}): string {
  const leg = legNumber != null && legNumber > 1 && !LEAGUE_ROUND.test(round.trim()) ? ` ${legNumber}차` : '';
  const roundPart = `${seedTournamentRoundLabel(round)}${leg}`;
  const group = groupName?.trim() ?? '';
  // 리그 방식 대회는 조가 하나('리그')라 조별리그가 아니다 — "리그 · 조별리그 1라운드" 대신 "리그 1라운드"(MD-QA #171).
  const leagueRound = LEAGUE_ROUND.exec(round.trim());
  if (leagueRound !== null && group === LEAGUE_FORMAT_GROUP) return withinGroup ? `${Number(leagueRound[1])}라운드` : `리그 ${Number(leagueRound[1])}라운드`;
  if (withinGroup || group === '' || group === seedTournamentRoundLabel(round)) return roundPart;
  if (isKnockoutRound(round)) return `${group}${leg}`;
  return `${group} · ${roundPart}`;
}
