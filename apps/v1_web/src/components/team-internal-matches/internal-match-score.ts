import type { InternalMatchListItem } from '@/hooks/use-team-internal-matches';

/** 팀 내 경기 점수 한 줄 — "1팀 3 : 2팀 2". 결과를 아직 안 적었으면 "결과 미입력". 팀 상세 일정 탭 목록이 쓴다. */
export function internalMatchScoreText(match: Pick<InternalMatchListItem, 'resultRecorded' | 'sides'>): string {
  if (!match.resultRecorded) return '결과 미입력';
  return match.sides.map((side) => `${side.name} ${side.score ?? 0}`).join(' : ');
}
