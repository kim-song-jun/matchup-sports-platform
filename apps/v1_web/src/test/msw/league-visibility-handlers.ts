import { http, HttpResponse } from 'msw';
import type { V1AdminLeagueDetail, V1AdminLeagueListItem, V1PublicLeagueDetail, V1PublicLeagueListItem } from '@/types/league-match';

const api = '*/api/v1';
const leagueId = 'league-visibility-fixture';

const v1LeagueVisibilityFixture: {
  isPublic: boolean;
  adminDetail: V1AdminLeagueDetail;
  adminListItem: V1AdminLeagueListItem;
  publicDetail: V1PublicLeagueDetail;
  publicListItem: V1PublicLeagueListItem;
} = {
  isPublic: true,
  adminDetail: {
    leagueId,
    title: '공개 설정 검증 리그',
    state: 'active',
    isPublic: true,
    teamIds: ['team-1', 'team-2'],
    maxTeams: null,
    confirmedCount: 2,
    pendingPaymentCount: 0,
    startsOn: '2026-10-01T00:00:00.000Z',
    registrationDeadlineAt: null,
    registrationOpen: false,
    sportCode: 'futsal',
    coverImageUrl: null, listImageUrl: null,
    entryFee: 0,
    entryFeeConfiguredAt: null,
    bankName: null,
    bankAccount: null,
    bankHolder: null,
    activeRegistrationCount: 0,
    confirmedRegistrationCount: 0,
    fixtures: [],
  },
  adminListItem: {
    leagueId,
    title: '공개 설정 검증 리그',
    isPublic: true,
    state: 'active',
    lifecycleStatus: 'in_progress',
    teamCount: 2,
    fixtureCount: 0,
    startsOn: '2026-10-01T00:00:00.000Z',
    endsOn: '2026-12-31T00:00:00.000Z',
    seriesId: null,
    seriesTitle: null,
    tierLabel: null,
    seasonNo: null,
  },
  publicDetail: {
    leagueId,
    title: '공개 설정 검증 리그',
    state: 'active',
    teamIds: ['team-1', 'team-2'],
    maxTeams: null,
    confirmedCount: 2,
    pendingPaymentCount: 0,
    startsOn: '2026-10-01T00:00:00.000Z',
    endsOn: '2026-12-31T00:00:00.000Z',
    registrationDeadlineAt: null,
    registrationOpen: false,
    sportCode: 'futsal',
    coverImageUrl: null, listImageUrl: null,
    entryFee: 0,
    entryFeeConfigured: false,
    fixtures: [],
    seriesSiblings: [],
  },
  publicListItem: {
    leagueId,
    title: '공개 설정 검증 리그',
    state: 'active',
    startsOn: '2026-10-01T00:00:00.000Z',
    endsOn: '2026-12-31T00:00:00.000Z',
    sport: { sportId: 'sport-soccer', code: 'soccer', name: '축구' },
    region: { regionId: 'region-seoul', name: '서울' },
    seriesId: null,
    tier: null,
    tierLabel: null,
    seasonNo: null,
    seriesTitle: null,
    teamCount: 2,
  },
};

function envelope<T>(data: T) {
  return HttpResponse.json({ status: 'success', data, timestamp: '2026-10-07T00:00:00.000Z' });
}

function notFound() {
  return HttpResponse.json({ status: 'error', statusCode: 404, code: 'NOT_FOUND', message: 'League was not found' }, { status: 404 });
}

export const v1LeagueVisibilityMswHandlers = [
  http.get(`${api}/admin/league-matches/:leagueId`, ({ params }) => {
    if (params.leagueId !== leagueId) return notFound();
    return envelope(v1LeagueVisibilityFixture.adminDetail);
  }),
  http.get(`${api}/admin/league-matches`, () => {
    const item = v1LeagueVisibilityFixture.adminListItem;
    const byStatus = { draft: 0, open: 0, closed: 0, in_progress: 0, completed: 0, on_hold: 0 };
    const key = item.lifecycleStatus === 'cancelled' ? 'completed' : item.lifecycleStatus;
    if (key && key in byStatus) byStatus[key as keyof typeof byStatus] += 1;
    return envelope({ items: [item], summary: { total: 1, byStatus } });
  }),
  http.patch(`${api}/admin/league-matches/:leagueId/visibility`, async ({ params, request }) => {
    if (params.leagueId !== leagueId) return notFound();
    const body = await request.json() as Record<string, unknown>;
    if (Object.keys(body).length !== 1 || typeof body.isPublic !== 'boolean') {
      return HttpResponse.json({ status: 'error', code: 'BAD_REQUEST', message: 'isPublic must be a boolean' }, { status: 400 });
    }
    v1LeagueVisibilityFixture.isPublic = body.isPublic;
    v1LeagueVisibilityFixture.adminDetail.isPublic = body.isPublic;
    return envelope({ leagueId, isPublic: body.isPublic });
  }),
  // Mirrors GET /league-matches?query= : every word must be in the title, series title or region name.
  http.get(`${api}/league-matches`, ({ request }) => {
    const words = new URL(request.url).searchParams.get('query')?.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5) ?? [];
    const item = v1LeagueVisibilityFixture.publicListItem;
    const fields = [item.title, item.seriesTitle, item.region.name].map((value) => value?.toLowerCase() ?? '');
    const matches = words.every((word) => fields.some((field) => field.includes(word)));
    return envelope({
      items: v1LeagueVisibilityFixture.isPublic && matches ? [item] : [],
      pageInfo: { nextCursor: null, hasNext: false },
    });
  }),
  http.get(`${api}/league-matches/:leagueId`, ({ params }) => {
    if (params.leagueId !== leagueId || !v1LeagueVisibilityFixture.isPublic) return notFound();
    return envelope(v1LeagueVisibilityFixture.publicDetail);
  }),
];
