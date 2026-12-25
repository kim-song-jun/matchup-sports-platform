/** 조별리그 대진 생성기(`league_r{n}`)와 조 단계 코드가 남긴 라운드 값을 화면 이름으로. 이미 한국어인 값은 그대로. */
export const TOURNAMENT_PHASE_LABEL: Readonly<Record<string, string>> = {
  group: '조별리그',
  round128: '128강', round64: '64강', round32: '32강',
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

export function tournamentRoundLabel(round: string): string {
  const trimmed = round.trim();
  const leagueRound = LEAGUE_ROUND.exec(trimmed);
  if (leagueRound !== null) return `조별리그 ${Number(leagueRound[1])}라운드`;
  return TOURNAMENT_PHASE_LABEL[trimmed.toLowerCase()] ?? trimmed;
}

/** 결선은 저장한 조 이름을 표시 이름으로 쓴다. 조별·예선은 조 이름과 라운드를 함께 쓴다. */
function isKnockoutRound(round: string): boolean {
  return /^(\d+강|준결승|결승|3·4위전|5·6위전)$/.test(tournamentRoundLabel(round).trim());
}

export interface CompetitionMatchLabelInput {
  groupName?: string | null;
  round: string;
  legNumber?: number | null;
  /** 조 이름이 이미 묶음 머리(조 단위 화면·문구)에 있으면 true — 라운드만 쓴다. */
  withinGroup?: boolean;
}

/**
 * 대회 경기 이름 — "A조 · 조별리그 2라운드"(2026-10-02 사용자 확정). 결선은 운영자가 저장한 조 이름을 우선한다.
 * `league_r{n}` 은 회전을 넘어 번호가 이어지므로 회전(`legNumber`)을 붙이지 않는다; 결선 2차전만 "4강 2차".
 * 웹 `apps/v1_web/src/lib/tournament-round-label.ts`·`prisma/seed-tournament-round-label.ts` 와 같은 규칙이다 — 바꾸면 셋 다.
 */
export function competitionMatchLabel({ groupName, round, legNumber, withinGroup = false }: CompetitionMatchLabelInput): string {
  const leg = legNumber != null && legNumber > 1 && !LEAGUE_ROUND.test(round.trim()) ? ` ${legNumber}차` : '';
  const roundPart = `${tournamentRoundLabel(round)}${leg}`;
  const group = groupName?.trim() ?? '';
  // 리그 방식 대회는 조가 하나('리그')라 조별리그가 아니다 — "리그 · 조별리그 1라운드" 대신 "리그 1라운드"(MD-QA #171).
  const leagueRound = LEAGUE_ROUND.exec(round.trim());
  if (leagueRound !== null && group === LEAGUE_FORMAT_GROUP) return withinGroup ? `${Number(leagueRound[1])}라운드` : `리그 ${Number(leagueRound[1])}라운드`;
  if (withinGroup || group === '' || group === tournamentRoundLabel(round)) return roundPart;
  if (isKnockoutRound(round)) return `${group}${leg}`;
  return `${group} · ${roundPart}`;
}
