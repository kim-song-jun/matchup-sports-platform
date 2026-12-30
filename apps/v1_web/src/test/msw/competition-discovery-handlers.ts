import { http, HttpResponse } from 'msw';
import { canStartTournamentRegistration } from '@/lib/tournament-registration-availability';
import type { CompetitionDiscoveryItem } from '@/lib/competition-discovery';

export type CompetitionDiscoveryFixture = Omit<CompetitionDiscoveryItem, 'status'> & { status: CompetitionDiscoveryItem['status'] | 'on_hold'; isPublic?: boolean };

type Stage = 'ongoing' | 'recruiting' | 'preparing' | 'recruit_closed' | 'completed';
/** 서버 정렬 그룹 순서(`tournament-list-query.ts`): 접수 중 → 진행 중 → 접수 마감 → 준비 중 → 종료. */
const STAGE_ORDER: readonly Stage[] = ['recruiting', 'ongoing', 'recruit_closed', 'preparing', 'completed'];

function stageOf(item: CompetitionDiscoveryFixture): Stage {
  if (item.status === 'in_progress') return 'ongoing';
  if (item.status === 'completed') return 'completed';
  if (item.status === 'draft') return 'preparing';
  if (item.status === 'closed') return 'recruit_closed';
  return canStartTournamentRegistration({ ...item, teamCount: item.teamCount ?? 0 }) ? 'recruiting' : 'recruit_closed';
}

/** 테스트가 소유한 fixture에 새 목록 계약(상태 필터 + 상태 그룹 고정 정렬)을 적용하는 MSW 핸들러. 런타임에서는 사용하지 않는다. */
export function createCompetitionDiscoveryHandlers(api: string, fixtures: readonly CompetitionDiscoveryFixture[]) {
  const ok = (data: unknown) => HttpResponse.json({ status: 'success', timestamp: new Date().toISOString(), data });
  return [
    http.get(`${api}/tournaments/match-day`, () => ok({ date: null, isToday: false, matches: [] })),
    http.get(`${api}/tournaments/match-dates`, () => ok({ dates: [] })),
    http.get(`${api}/tournaments`, ({ request }) => {
    const query = new URL(request.url).searchParams;
    const kind = query.get('kind') ?? 'tournament';
    const stage = query.get('stage');
    const items = fixtures.filter((item) => {
      const league = item.kind === 'regular_league';
      if (item.isPublic === false) return false;
      if (item.status === 'on_hold' || item.status === 'cancelled' || (item.status === 'draft' && !league)) return false;
      if (kind === 'league' && !league || kind === 'tournament' && league) return false;
      if (query.get('status') && item.status !== query.get('status')) return false;
      if (query.get('sportId') && item.sportId !== query.get('sportId')) return false;
      const text = query.get('query')?.trim().toLowerCase();
      if (text && !item.title.toLowerCase().includes(text) && !(item.venue ?? '').toLowerCase().includes(text)) return false;
      if (query.get('promo') === 'home' && !item.promoHomeEnabled) return false;
      if (query.get('promo') === 'list' && !item.promoListEnabled) return false;
      if (stage && stageOf(item) !== stage) return false;
      if (query.get('genderCategory')) {
        if (item.genderCategory !== query.get('genderCategory')) return false;
      }
      if (query.get('format') && (league || item.format !== query.get('format'))) return false;
      if (query.has('feeMin') && (league || item.entryFee < Number(query.get('feeMin')))) return false;
      if (query.has('feeMax') && (league || item.entryFee > Number(query.get('feeMax')))) return false;
      if ((query.has('dateFrom') || query.has('dateTo')) && !item.scheduledAt) return false;
      if (query.has('dateFrom') && new Date(item.scheduledEndAt ?? item.scheduledAt!).getTime() < new Date(`${query.get('dateFrom')}T00:00:00+09:00`).getTime()) return false;
      if (query.has('dateTo') && new Date(item.scheduledAt!).getTime() > new Date(`${query.get('dateTo')}T23:59:59.999+09:00`).getTime()) return false;
      return true;
    });
    /** 묶음 안에서 보는 날짜. 없으면 맨 뒤, 같으면 최근 등록이 먼저다. */
    const LAST = '9999';
    const sortKey = (item: CompetitionDiscoveryFixture) => {
      const group = stageOf(item);
      if (group === 'recruiting') return item.registrationDeadlineAt ?? LAST;
      if (group === 'ongoing') return item.nextMatch ? (item.nextMatch.live ? '' : item.nextMatch.startAt) : LAST;
      return item.scheduledAt ?? LAST;
    };
    const endedAt = (item: CompetitionDiscoveryFixture) => item.scheduledEndAt ?? item.scheduledAt ?? '';
    items.sort((a, b) => {
      const rank = STAGE_ORDER.indexOf(stageOf(a)) - STAGE_ORDER.indexOf(stageOf(b));
      if (rank !== 0) return rank;
      const byDate = stageOf(a) === 'completed' ? endedAt(b).localeCompare(endedAt(a)) : sortKey(a).localeCompare(sortKey(b));
      return byDate || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
    });
    const stageCounts = Object.fromEntries(STAGE_ORDER.map((name) => [name, items.filter((item) => stageOf(item) === name).length]));
    if (query.get('completedPreview')) items.splice(items.length - Math.max(0, stageCounts.completed - 2));
    const limit = Number(query.get('limit') ?? 20);
    const page = Number(query.get('page') ?? 1);
    const offset = query.has('page') ? (page - 1) * limit : query.has('cursor') ? Math.max(0, items.findIndex((item) => item.id === query.get('cursor')) + 1) : 0;
    const selected = items.slice(offset, offset + limit);
    const hasNext = offset + limit < items.length;
    return HttpResponse.json({ status: 'success', timestamp: new Date().toISOString(), data: {
      items: selected.map(({ isPublic: _visibility, ...item }) => ({ ...item, stage: stageOf(item), nextMatch: item.nextMatch ?? null, championName: item.championName ?? null, registrationOpen: canStartTournamentRegistration({ ...item, teamCount: item.teamCount ?? 0 }) })),
      ...(query.has('page') || query.has('withTotal') ? { stageCounts } : {}),
      pageInfo: { nextCursor: hasNext ? selected.at(-1)?.id ?? null : null, hasNext,
        ...(query.has('page') ? { page, total: items.length, totalPages: Math.ceil(items.length / limit), hasPrev: page > 1, limit } : query.has('withTotal') ? { total: items.length } : {}),
      },
    } });
  })];
}
