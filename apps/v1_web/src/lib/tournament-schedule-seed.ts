import type { PublicTournamentScheduleResponse } from '@/components/public-game-records/types';
import type { PublicTournamentScheduleSeed } from '@/components/public-game-records/use-public-game-records';
import { fetchSeoSeed } from '@/lib/seo-list';

// 일정 API 는 20건씩 준다. 넘는 쪽은 브라우저가 지금처럼 이어 받는다.
const MAX_SEED_PAGES = 5;

/**
 * 대진 화면 "경기 일정" 탭의 첫 HTML 에 실을 일정 쪽들. 클라이언트 `usePublicTournamentSchedule` 이
 * 받는 쪽과 같은 요청(같은 쪽 크기·커서)이어야 하이드레이션 뒤 목록이 어긋나지 않는다.
 * 실패해도 던지지 않는다 — 못 받은 쪽부터는 기존처럼 브라우저가 불러온다.
 */
export async function fetchTournamentScheduleSeed(tournamentId: string): Promise<PublicTournamentScheduleSeed | null> {
  const pages: PublicTournamentScheduleResponse[] = [];
  const pageParams: Array<string | null> = [];
  let cursor: string | null = null;
  do {
    const query: string = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const page: PublicTournamentScheduleResponse | null = await fetchSeoSeed<PublicTournamentScheduleResponse>(
      `/tournaments/${encodeURIComponent(tournamentId)}/schedule${query}`,
      '대회 일정',
      { cache: 'no-store' },
    );
    if (!page) break;
    pages.push(page);
    pageParams.push(cursor);
    cursor = page.nextCursor;
  } while (cursor && pages.length < MAX_SEED_PAGES);
  return pages.length > 0 ? { pages, pageParams } : null;
}
