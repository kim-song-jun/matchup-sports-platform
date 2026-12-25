/**
 * 대회 대진의 `round` 원값을 화면 이름으로 — 조별리그 대진 생성기가 남기는 `league_r{n}` 과 단계 코드.
 * 운영자가 한국어로 넣은 값과 모르는 값은 그대로 둔다.
 * 서버 `apps/v1_api/src/tournaments/tournament-round-label.ts`(알림·할 일 문구)와 같은 규칙이다 — 바꾸면 둘 다.
 */
const PHASE_LABEL: Readonly<Record<string, string>> = {
  group: '조별리그',
  round128: '128강',
  round64: '64강', round32: '32강',
  round16: '16강',
  round12: '12강',
  quarter: '8강',
  semi: '4강',
  semifinal: '4강',
  final: '결승',
  third_place: '3·4위전',
  fifth_place: '5·6위전',
};

/** 결선 단계 코드, 큰 단계부터. 공개 대진표가 "결선 경기인가"를 판정할 때 쓴다. */
export const KNOCKOUT_PHASES = ['round128', 'round64', 'round32', 'round16', 'round12', 'quarter', 'semi', 'final', 'third_place', 'fifth_place'] as const;

export function isKnockoutPhase(phase: string): boolean {
  return (KNOCKOUT_PHASES as readonly string[]).includes(phase);
}

const LEAGUE_ROUND = /^league_r(\d+)$/;
/** 리그 방식 대회 템플릿이 만드는 하나뿐인 조 이름(bracket-template-plan.ts). */
const LEAGUE_FORMAT_GROUP = '리그';

export function tournamentRoundLabel(round: string): string {
  const trimmed = round.trim();
  const leagueRound = LEAGUE_ROUND.exec(trimmed);
  if (leagueRound !== null) return `조별리그 ${Number(leagueRound[1])}라운드`;
  return PHASE_LABEL[trimmed.toLowerCase()] ?? trimmed;
}

/** 결선은 저장한 조 이름을 표시 이름으로 쓴다. 조별·예선은 조 이름과 라운드를 함께 쓴다. */
export function isKnockoutRound(round: string): boolean {
  return /^(\d+강|준결승|결승|3·4위전|5·6위전)$/.test(tournamentRoundLabel(round).trim());
}

export type CompetitionMatchLabelInput = {
  groupName?: string | null;
  round: string;
  legNumber?: number | null;
  /** 조 이름이 이미 묶음 머리에 있으면 true — 라운드만 쓴다. */
  withinGroup?: boolean;
};

/**
 * 대회 경기 이름 — "A조 · 조별리그 2라운드"(2026-10-02 사용자 확정). 결선은 운영자가 저장한 조 이름을 우선한다.
 * `league_r{n}` 은 회전을 넘어 번호가 이어지므로 회전(`legNumber`)을 붙이지 않는다; 결선 2차전만 "4강 2차".
 * 서버 `competitionMatchLabel`·시드 복사본과 같은 규칙이다 — 바꾸면 셋 다.
 */
/**
 * 화면에 쓰는 경기 이름 — 운영자가 정한 경기 제목(`displayTitle`)이 있으면 그것을, 없으면 `competitionMatchLabel` 을 쓴다.
 * 어드민 대진표·일정·경기 상세가 이미 이 순서다. 새 화면은 `competitionMatchLabel` 을 바로 부르지 말고 이걸 쓴다 —
 * 그러면 어드민이 고친 제목이 그 화면만 빠지는 일(MD-QA 대회 상세 조별 일정)이 생기지 않는다.
 */
export function competitionFixtureName(input: CompetitionMatchLabelInput & { displayTitle?: string | null }): string {
  const custom = input.displayTitle?.trim();
  return custom ? custom : competitionMatchLabel(input);
}

/**
 * 조 이름 앞에 단계 생성기(apps/v1_api/src/tournaments/stages/stage-plan.ts)가 붙이는 "1-1 · 예선 · " 머리.
 * 단계 이름은 운영자 입력이라 "3·4위전" 처럼 가운뎃점을 품을 수 있어, 첫 " · " 구분자까지만 단계 이름으로 본다.
 */
const STAGE_NAME_PREFIX = /^\d+-\d+ · .+? · /;

/**
 * 목록 줄에 쓰는 짧은 경기 이름 — "A조 1라운드". `competitionFixtureName` 에서 조 이름 앞의 단계 번호·이름을 떼고,
 * 조가 보일 때는 "조별리그" 를 되풀이하지 않는다. 운영자가 정한 제목이 있으면 그대로 쓴다.
 * 서버 알림·시드 복사본과 짝이 없는 화면 전용 이름이라 그쪽과 맞출 필요는 없다.
 */
export function compactFixtureName(input: CompetitionMatchLabelInput & { displayTitle?: string | null }): string {
  const custom = input.displayTitle?.trim();
  if (custom) return custom;
  const pool = (input.groupName ?? '').trim().replace(STAGE_NAME_PREFIX, '');
  const leagueRound = LEAGUE_ROUND.exec(input.round.trim());
  if (leagueRound !== null && pool !== '') return `${pool} ${Number(leagueRound[1])}라운드`;
  return competitionMatchLabel({ ...input, groupName: pool });
}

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
