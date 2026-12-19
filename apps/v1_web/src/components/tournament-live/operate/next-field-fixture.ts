import { resolveFixtureLabel } from '@/components/tournament-result-review/fixture-label';
import type { V1TournamentOperationsBoardItem } from '@/types/api';
import { compareCards } from '../ops-board-model';

export type NextFieldFixture =
  | {
      readonly kind: 'next';
      readonly fixtureId: string;
      /** "홈 vs 원정". 팀 이름을 모르면 경기 번호·제목. */
      readonly label: string;
      /** 같은 구장의 이름. 구장이 배정되지 않은 경기끼리 이어질 때는 `null`. */
      readonly fieldName: string | null;
      /** 두 팀이 모두 정해졌는가. 아직이면 자동으로 데려가지 않는다(앞 경기 승자를 기다리는 대진). */
      readonly teamsDecided: boolean;
    }
  | { readonly kind: 'last'; readonly fieldName: string | null }
  /** 보드에서 현재 경기를 찾지 못했다 — 엉뚱한 경기를 "다음"이라 부르지 않는다. */
  | { readonly kind: 'unknown' };

const NO_LEAGUE_TITLES: ReadonlyMap<string, string> = new Map();

/** 한 쪽이라도 등록도 팀 이름도 없으면 아직 정해지지 않은 자리다. */
function hasBothTeams(item: V1TournamentOperationsBoardItem): boolean {
  return (item.homeRegistrationId !== null || item.homeTeamName !== null) && (item.awayRegistrationId !== null || item.awayTeamName !== null);
}

function isFinished(item: V1TournamentOperationsBoardItem): boolean {
  return item.gameState === 'ENDED' || item.gameState === 'CANCELLED';
}

/**
 * 방금 끝난 경기와 **같은 구장**에서 일정 순으로 이어지는 다음 경기. 보드가 쓰는 정렬(`compareCards`)로
 * 늘어놓고, 현재 경기 뒤에서 같은 구장(`fieldId`)의 첫 미종료 경기를 고른다. 구장이 없는 경기는 구장이 없는 경기끼리 한
 * 줄로 본다. 같은 구장에 남은 경기가 없으면 `last` — 다른 구장의 경기로 넘기지 않는다.
 */
export function findNextFieldFixture(
  items: readonly V1TournamentOperationsBoardItem[],
  currentFixtureId: string,
): NextFieldFixture {
  const ordered = [...items].sort(compareCards);
  const currentIndex = ordered.findIndex((item) => item.fixtureId === currentFixtureId);
  if (currentIndex === -1) return { kind: 'unknown' };

  const current = ordered[currentIndex];
  const next = ordered
    .slice(currentIndex + 1)
    .find((item) => item.fieldId === current.fieldId && !isFinished(item));
  if (next === undefined) return { kind: 'last', fieldName: current.fieldName };
  return {
    kind: 'next',
    fixtureId: next.fixtureId,
    label: resolveFixtureLabel(next, undefined, NO_LEAGUE_TITLES).title,
    fieldName: next.fieldName,
    teamsDecided: hasBothTeams(next),
  };
}
