/**
 * 동점일 때 승부를 가리는 설정(연장전·승부차기, 리그의 「승부 가리기」·승부차기 승점)의 화면 값과 저장 값.
 * 저장 계약은 `PATCH /admin/tournaments/:id/periods` 의 `decider` 다.
 */
import { PENALTY_SHOOTOUT_INITIAL_KICKS } from '@/lib/penalty-shootout';

export const SHOOTOUT_KICKS_MIN = 1;
export const SHOOTOUT_KICKS_MAX = 11;

export interface MatchDecider {
  extraTimeMinutes: number[];
  shootoutKicks: number;
  decideDraws?: boolean;
  shootoutWinPoints?: 2 | 3;
  /** 응답에만 있다 — 승부차기로 끝난 경기가 있는 리그는 승점을 못 바꾼다. */
  shootoutPointsLocked?: boolean;
}

export interface MatchDeciderForm {
  extraEnabled: boolean;
  /** 둘이면 연장 전·후반, 하나면 단판 연장. */
  extraMinutes: string[];
  shootoutKicks: string;
  decideDraws: boolean;
  shootoutWinPoints: 2 | 3;
}

export function deciderFormOf(saved?: MatchDecider | null): MatchDeciderForm {
  return {
    extraEnabled: (saved?.extraTimeMinutes.length ?? 0) > 0,
    extraMinutes: saved?.extraTimeMinutes.length ? saved.extraTimeMinutes.map(String) : ['5', '5'],
    shootoutKicks: String(saved?.shootoutKicks ?? PENALTY_SHOOTOUT_INITIAL_KICKS),
    decideDraws: saved?.decideDraws ?? false,
    shootoutWinPoints: saved?.shootoutWinPoints ?? 2,
  };
}

/** 리그가 무승부를 그대로 두면 연장을 열 일이 없어 연장 구간을 보내지 않는다. */
export function deciderPayloadOf(form: MatchDeciderForm, isLeague: boolean): MatchDecider {
  const extra = form.extraEnabled && (!isLeague || form.decideDraws) ? form.extraMinutes.map(Number) : [];
  return {
    extraTimeMinutes: extra,
    shootoutKicks: Number(form.shootoutKicks) || PENALTY_SHOOTOUT_INITIAL_KICKS,
    ...(isLeague ? { decideDraws: form.decideDraws, shootoutWinPoints: form.shootoutWinPoints } : {}),
  };
}

export function deciderError(form: MatchDeciderForm, isLeague: boolean): { field: 'minutes' | 'kicks'; message: string } | null {
  if (isLeague && !form.decideDraws) return null;
  if (form.extraEnabled && !form.extraMinutes.every((value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 240)) {
    return { field: 'minutes', message: '연장 시간은 1~240분 사이로 입력해 주세요.' };
  }
  const kicks = Number(form.shootoutKicks);
  if (!Number.isInteger(kicks) || kicks < SHOOTOUT_KICKS_MIN || kicks > SHOOTOUT_KICKS_MAX) {
    return { field: 'kicks', message: `승부차기 인원은 ${SHOOTOUT_KICKS_MIN}~${SHOOTOUT_KICKS_MAX}명 사이로 입력해 주세요.` };
  }
  return null;
}

function extraTimeText(minutes: readonly number[]): string | null {
  const [first, second] = minutes;
  if (first === undefined) return null;
  if (second === undefined) return `연장 ${first}분`;
  return first === second ? `연장 전·후반 ${first}분` : `연장 ${first}분 / ${second}분`;
}

/** 「동점이면 연장 전·후반 5분 → 그래도 동점이면 승부차기 5명씩 → 갈릴 때까지 1명씩」 */
export function deciderFlowText(decider: MatchDecider): string {
  const extra = extraTimeText(decider.extraTimeMinutes);
  return `동점이면 ${extra === null ? '' : `${extra} → 그래도 동점이면 `}승부차기 ${decider.shootoutKicks}명씩 → 갈릴 때까지 1명씩`;
}

/** 요약 한 줄. */
export function deciderSummaryText(decider: MatchDecider, isLeague: boolean): string {
  if (isLeague && !decider.decideDraws) return '무승부 그대로';
  return [
    extraTimeText(decider.extraTimeMinutes) ?? '연장 없음',
    `승부차기 ${decider.shootoutKicks}명`,
    ...(isLeague ? [`승부차기 승점 승 ${decider.shootoutWinPoints ?? 2} · 패 ${3 - (decider.shootoutWinPoints ?? 2)}`] : []),
  ].join(' · ');
}
