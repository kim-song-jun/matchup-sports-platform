import { cardPlayerKey, SECOND_YELLOW_RED_LABEL, type CardFacts } from '@/lib/second-yellow-red';
import { matchPhaseLabel, type MatchPhase } from '@/lib/v1-status-labels';
import type { PublicResultState, PublicScore, PublicScoreStatus } from './types';

/**
 * D-03/D-11 consent gating -- the backend sends `displayName: null` for a
 * lineup slot, goal/card event, or MVP whenever the participant is an
 * unlinked guest, has no consent snapshot, was revoked, or the grant's
 * `effectiveAt` is later than the fact being shown. This is the single
 * place the frontend decides what to render for that `null`: a fixed,
 * anonymized label -- never an empty string, "undefined", or anything that
 * could be mistaken for a real (if unusual) player name.
 */
export const WITHHELD_IDENTITY_LABEL = '비공개 선수';

export function presentParticipantName(displayName: string | null): string {
  return displayName ?? WITHHELD_IDENTITY_LABEL;
}

/** Event rows use explicit football notation for intentionally anonymous scoring facts. */
export function presentGameEventParticipantName(type: string, displayName: string | null): string {
  if (displayName !== null) return displayName;
  if (type === 'OWN_GOAL') return 'OG';
  if (type === 'GOAL') return '익명';
  return WITHHELD_IDENTITY_LABEL;
}

/** `pending | official | corrected | void` -> Korean label shown next to a result. */
const RESULT_STATE_LABEL: Record<PublicResultState, string> = {
  pending: '결과 대기',
  official: '확정 결과',
  corrected: '정정된 결과',
  void: '무효 처리',
};

export function resultStateLabel(state: PublicResultState): string {
  return RESULT_STATE_LABEL[state];
}

/** `void`/`corrected` are the two states that must never be shown as if they were a plain final score. */
export function isCorrectedOrVoid(state: PublicResultState): boolean {
  return state === 'corrected' || state === 'void';
}

/** 공개 경기 status 는 경기 단계의 부분집합이다 — 문구는 경기 단계 라벨을 그대로 쓴다. */
const FIXTURE_STATUS_PHASE: Record<string, MatchPhase> = {
  scheduled: 'scheduled',
  live: 'live',
  ended: 'ended',
  cancelled: 'cancelled',
};

export function fixtureStatusLabel(status: string): string {
  const phase = FIXTURE_STATUS_PHASE[status];
  return phase === undefined ? status : matchPhaseLabel(phase);
}

/**
 * Scoreline text for a schedule row or match header. A `void`/`pending`
 * fixture with `scoreStatus: 'unavailable'` (or `status_only` mode, which
 * the server already forces to a null score) must never show a numeric
 * score -- showing "0:0" there would misrepresent an unplayed or voided
 * game as a real result.
 */
export function formatScoreline(score: PublicScore | null, scoreStatus: PublicScoreStatus): string {
  if (scoreStatus === 'unavailable' || score === null) return '- : -';
  return `${score.home} : ${score.away}`;
}

/**
 * 스코어라인 아래에 작게 붙는 승부차기 보조 텍스트. 정규시간 스코어를 대체하지
 * 않는다 — 축구에서 승부차기는 정규시간 무승부(예: 1 : 1)를 유지한 채 진출팀만
 * 가르는 것이라, 큰 숫자를 `4 : 3`으로 바꿔버리면 기록 자체가 왜곡된다.
 *
 * 승부차기가 없었던 경기(`penalties === null`)와 애초에 숫자를 보여줄 수 없는
 * 경기(`unavailable`/`status_only`)는 `null` 을 돌려주고, 호출부는 아무것도
 * 렌더하지 않는다.
 */
export function formatPenaltyScoreline(
  score: PublicScore | null,
  scoreStatus: PublicScoreStatus,
): string | null {
  // `== null` 로 null 과 undefined 를 함께 거른다 — 서버는 두 emission 지점 모두 키를 채우지만,
  // 배포 과도기나 React Query 캐시에 남은 구 응답에는 penalties 키가 아예 없을 수 있다.
  // 시스템 경계에서 들어오는 값이므로 키 부재를 정상 입력으로 취급한다.
  if (scoreStatus === 'unavailable' || score === null || score.penalties == null) return null;
  return `승부차기 ${score.penalties.home}-${score.penalties.away}`;
}

/**
 * 팀 전적 행의 승부차기 보조 텍스트. `formatPenaltyScoreline`(대회 일정/경기 상세용,
 * `PublicScore`/`PublicScoreStatus`를 받는다)과 문구를 통일한다 -- 같은 사실(승부차기
 * 스코어)이 화면마다 다르게 읽히면 안 되기 때문이다. 팀 전적 API는 조회 대상 팀
 * 기준으로 이미 정규화된 `{ for, against }`를 내려주므로 home/away 변환이 필요 없다.
 * 승부차기가 없었던 경기(`penalties === null`)는 `null`을 돌려주고, 호출부는 아무것도
 * 렌더하지 않는다.
 */
export function formatTeamRecordPenaltyScoreline(
  penalties: { readonly for: number; readonly against: number } | null,
): string | null {
  if (penalties === null) return null;
  return `승부차기 ${penalties.for}-${penalties.against}`;
}

/**
 * `N′` minute-only clock for the schedule card's compact scorer summary
 * (narrow-width context, one row per fixture) -- deliberately coarser than
 * `formatClock`'s `mm:ss`, which the full match-detail timeline uses where
 * there is room for exact seconds. `null` (no clock captured) renders as an
 * empty string so a caller can still show the scorer's name without a
 * dangling "′".
 */
export function formatGoalMinute(clockMs: number | null): string {
  if (clockMs === null) return '';
  return `${Math.ceil(clockMs / 60_000)}′`;
}

/**
 * 골/카드 이벤트의 아이콘 + 스크린리더 라벨. 경기 상세 타임라인
 * (`match-detail-content.tsx`)과 일정 카드 요약(`schedule-content.tsx`)이 **같은
 * 표현을 공유**한다 — 한때 상세에만 이 매핑이 있어서, 같은 경기의 같은 카드가
 * 상세에서는 🟨로 나오고 일정 카드에서는 아예 나오지 않았다.
 *
 * 아이콘은 항상 `aria-hidden`으로 두고 `label`을 `sr-only`로 함께 낸다 —
 * 색(노랑/빨강)만으로 경고와 퇴장을 구분하지 않는다는 프로젝트 접근성 규칙
 * 때문이고, 그래서 색을 모르는 과거 payload(`cardColor: null`)도 색을 추측하지
 * 않고 중립 기호로 그린다.
 */
/**
 * 이벤트 한 줄의 시각 표현.
 *
 * `badge` 는 **눈에 보이는 텍스트 표식**이다. 아이콘만으로 뜻이 갈리지 않는 이벤트에만 준다.
 *
 * 2026-08-19 alpha 실측 — 자책골이 일반 골과 **같은 `⚽`** 를 쓰고 `자책골` 라벨은
 * `sr-only` 에만 들어가 있었다. 그래서 공개 화면에서 관전자가 보는 것은
 * `⚽ 5′ 4 HOME 선발4` 가 **원정 열**에 뜬 모습뿐이었다 — "원정팀이 득점했는데 득점자가
 * 홈 선수"로 읽히고, 자책골이라는 단서가 화면에 하나도 없었다. 스크린리더 사용자만
 * 알 수 있었다.
 *
 * 이건 이 프로젝트가 명시한 규칙("의미 있는 구분은 컬러/아이콘만으로 전달하지 말고
 * 텍스트를 병행한다")에 정면으로 걸린다. 아이콘을 바꾸는 것만으로는 부족하다 —
 * 이모지는 폰트·플랫폼에 따라 모양이 갈리고, 두 축구공을 나란히 놓고 비교할 수 있는
 * 상황도 아니다. 그래서 **텍스트 배지**를 준다.
 */
export function eventPresentation(event: {
  type: string;
  cardColor: 'YELLOW' | 'RED' | null;
  penaltyKick?: boolean;
}): { icon: string; label: string; badge?: string; overlap?: true } {
  if (event.type === 'GOAL' && event.penaltyKick) return { icon: '⚽', label: '페널티킥 골', badge: 'PK' };
  // 페널티킥 시도는 타임라인이 아니라 별도 칸에 나오지만, 시각 고치기 이력 줄은 이 라벨을 쓴다.
  if (event.type === 'PENALTY_KICK') return { icon: '⚽', label: '페널티킥' };
  if (event.type === 'SUBSTITUTION') return { icon: '⇄', label: '교체' };
  if (event.type === 'GOAL') return { icon: '⚽', label: '골' };
  if (event.type === 'OWN_GOAL') return { icon: '⚽', label: '자책골', badge: 'OG' };
  if (event.type === 'CARD' && event.cardColor === 'RED') return { icon: '🟥', label: '레드카드' };
  if (event.type === 'CARD' && event.cardColor === 'YELLOW') return { icon: '🟨', label: '옐로카드' };
  if (event.type === 'CARD') return { icon: '□', label: '카드 색상 확인 필요' };
  return { icon: '•', label: event.type };
}

/**
 * 같은 선수의 두 번째 옐로와 그 레드를 한 줄로 합쳐 보일 때의 표현(`@/lib/second-yellow-red`). 아이콘은 호출부가
 * `overlap` 을 보고 겹친 카드(`CardPairIcon`)로 그린다 — 이 `icon` 문자열은 겹침을 그리지 못하는 곳의 대체 표기다.
 * 라벨은 `sr-only` 로 함께 나가 색·모양만으로 전하지 않는다.
 */
export function secondYellowRedPresentation(): { icon: string; label: string; badge?: string; overlap: true } {
  return { icon: '🟨🟥', label: `${SECOND_YELLOW_RED_LABEL} (옐로카드 2장, 레드카드)`, overlap: true };
}

/**
 * 공개 화면의 카드 항목을 `pairSecondYellowRed` 가 읽는 모양으로 바꾼다. 경기 상세·팀 기록 이벤트는 `type` 이 있고
 * 일정 카드 요약의 카드 항목은 카드만 담겨 `type` 이 없다 — `type` 이 있는데 CARD 가 아니면 카드가 아니다.
 * 팀은 `side`(home/away 또는 own/opponent), 선수는 id 가 있으면 id·없으면 이름과 등번호로 알아본다.
 */
export function publicCardFacts(event: {
  readonly type?: string;
  readonly cardColor: 'YELLOW' | 'RED' | null;
  readonly side: string;
  readonly participantId?: string | null;
  readonly participantName: string | null;
  readonly jerseyNumber: number | null;
  readonly period: number | null;
  readonly clockMs: number | null;
}): CardFacts | null {
  if (event.type !== undefined && event.type !== 'CARD') return null;
  return {
    color: event.cardColor,
    playerKey: cardPlayerKey(event),
    sideKey: event.side,
    period: event.period,
    clockMs: event.clockMs,
  };
}

/** 축구 기록 관례의 올림 분 표기. 예: 2:04에 발생한 이벤트는 `3′`로 표시한다. */
export function formatClock(clockMs: number | null): string {
  if (clockMs === null) return '';
  return `${Math.ceil(Math.max(0, clockMs) / 60_000)}′`;
}

/**
 * Lane 1 -- period label for the public match/schedule clock. Mirrors the
 * operations console's own convention (`period-label.ts`, `tournament-ops`)
 * without importing it: that file lives under a directory this lane must
 * not couple to, and the rule is three lines. "전반"/"후반" for football's
 * always-exactly-2-period games; a numbered fallback once a sport/format
 * has more periods than that.
 */
export function periodLabel(periodNumber: number, periodCount?: number | null, singleExtra?: boolean): string {
  // 정규 구간 수(1 또는 2)를 알면 그 뒤 구간은 연장이다. 한 구간뿐인 연장은 "연장"이다.
  if (periodCount === 1 || periodCount === 2) {
    if (periodNumber === periodCount + 1) return singleExtra === true ? '연장' : '연장 전반';
    if (periodNumber === periodCount + 2) return '연장 후반';
  }
  if (periodNumber === 1) return '전반';
  if (periodNumber === 2) return '후반';
  return `${periodNumber}피리어드`;
}

/** 단판(정규 피리어드 1개) 경기의 득점·카드 구간 이름. `periodCount` 가 null·누락이면 단판으로 단정하지 않는다. */
export const SINGLE_PERIOD_HEADING = '경기 결과';

export function isSinglePeriod(periodCount: number | null | undefined): boolean {
  return periodCount === 1;
}

/** 시각 앞에 붙는 피리어드 말머리. 단판의 정규 구간은 구분할 피리어드가 없으니 빈 문자열이고, 연장 구간은 이름이 붙는다. */
export function periodPrefix(periodNumber: number, periodCount: number | null | undefined, singleExtra?: boolean): string {
  return isSinglePeriod(periodCount) && periodNumber === 1 ? '' : `${periodLabel(periodNumber, periodCount, singleExtra)} `;
}

/**
 * 경기 방식 한 줄 — 정규 피리어드별 길이(분)로 만든다. 일정 카드와 경기 상세가 장소·일시 줄 아래에 적는다.
 *
 * - 길이 하나 → `단판 20분`
 * - 길이 둘이 같음 → `전·후반 15분`
 * - 길이 둘이 다름 → `전반 10분, 후반 15분`
 * - 셋 이상(옛 설정) → `전반 10분, 후반 15분, 3피리어드 10분`
 *
 * 길이를 모르면(null·빈 배열·양수가 아닌 값이 하나라도 섞임) **null** — 일부만 적어 "전반 10분" 같은 틀린 말을
 * 만들지 않고, 줄 자체를 그리지 않는다.
 */
export function formatPeriodFormat(
  periodMinutes: readonly number[] | null | undefined,
  decider?: { readonly extraMinutes: readonly number[]; readonly shootoutKicks: number } | null,
): string | null {
  const regular = formatRegularPeriods(periodMinutes);
  // 연장이 없고 승부차기도 기본 3명이면 덧붙일 말이 없다.
  if (regular === null || !decider || (decider.extraMinutes.length === 0 && decider.shootoutKicks === 3)) return regular;
  const [first, second] = decider.extraMinutes;
  const extra =
    first === undefined ? null
      : second === undefined ? `연장 ${first}분`
        : first === second ? `연장 전·후반 ${first}분`
          : `연장 전반 ${first}분, 연장 후반 ${second}분`;
  return [regular, extra, `승부차기 ${decider.shootoutKicks}명`].filter((part) => part !== null).join(' · ');
}

function formatRegularPeriods(periodMinutes: readonly number[] | null | undefined): string | null {
  if (!periodMinutes || periodMinutes.length === 0) return null;
  if (periodMinutes.some((minutes) => !Number.isFinite(minutes) || minutes <= 0)) return null;
  if (periodMinutes.length === 1) return `단판 ${periodMinutes[0]}분`;
  if (periodMinutes.length === 2 && periodMinutes[0] === periodMinutes[1]) return `전·후반 ${periodMinutes[0]}분`;
  // 피리어드 이름은 같은 화면의 기록 묶음·운영 콘솔과 같은 `periodLabel` 로 부른다.
  return periodMinutes.map((minutes, index) => `${periodLabel(index + 1)} ${minutes}분`).join(', ');
}

/**
 * alpha 실측 사고(2026-08) -- 대회 픽스처 하나의 골 이벤트가 `clockMs`
 * 27,166,083ms(≈452분)로 기록돼 공개 일정 화면에 `452′`가 그대로 나갔다.
 * 원인은 `clockMs`에 상한 검증이 아예 없다는 것(운영자가 경기 종료를 누르지
 * 않으면 클럭이 계속 흐른다, `apps/v1_api/.../game-invariants.ts`의
 * `validateEventShape` 참고) -- 그리고 이 저장소는 그 값을 서버에서 하드
 * 거부하지 않기로 했다(현장 기록을 막는 게 잘못된 숫자가 남는 것보다 나쁘고,
 * 이미 기록된 이벤트를 소급 거부할 수도 없다). 그래서 공개 화면의 책임은
 * "숫자를 고치거나 숨기는" 게 아니라 "이상하다는 신호를 함께 보여주는" 것
 * 뿐이다 -- `formatGoalMinute`/`formatClock`은 그대로 실제 값을 반환하고,
 * 이 함수가 그 값이 신뢰할 만한 범위를 벗어났는지만 별도로 판정한다.
 *
 * 임계값 90분 -- 이 저장소가 실제로 정의한 두 프리셋(`competition-config.
 * presets.ts`) 중 가장 긴 단일 피리어드는 축구 전/후반 각 45분이다. 그
 * 두 배를 골랐다: 정규 시간 + 추가시간을 아무리 넉넉히 잡아도 한 피리어드가
 * 90분을 실제로 넘는 경기는 없고, 그 이상이면 사실상 항상 "경기 종료를 못
 * 눌러 시계가 계속 흐른" 운영 실수다. 운영 콘솔의 확인 게이트
 * (`lib/game-operations-clock.ts`의 `isClockSuspicious`)는 대회마다 실제
 * 설정된 `durationMinutes`를 대조해 배율(×2)을 곱하는 더 정확한 판정을 쓰지만,
 * 이 화면(공개 일정/상세)이 받는 `clockMs`에는 그 대회의 피리어드 설정이 함께
 * 오지 않는다 -- 그래서 여기서는 "알려진 모든 프리셋의 최댓값의 2배"로 고정한
 * 상수를 대신 쓴다(디자인 여지가 있는 표시 신호일 뿐이라 운영 게이트만큼
 * 정밀할 필요는 없다).
 */
const ABNORMAL_CLOCK_THRESHOLD_MS = 90 * 60_000;

/** `clockMs`(또는 이미 분으로 접힌 값을 ms로 환산한 값)가 신뢰할 만한 범위를
 * 벗어났는지. `null`은 "시각 자체가 없음"이지 이상값이 아니므로 항상 false. */
export function isClockAbnormal(clockMs: number | null): boolean {
  return clockMs !== null && clockMs > ABNORMAL_CLOCK_THRESHOLD_MS;
}

/** `m:ss` elapsed-time display for the public live clock -- same precision as `formatClock`. */
export function formatElapsedClock(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
