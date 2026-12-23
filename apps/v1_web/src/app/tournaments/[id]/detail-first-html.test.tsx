/**
 * 대회 상세·하위 화면의 첫 HTML 계약 — 비-JS 크롤러가 받는 서버 HTML 에 대회 내용이 있어야 하고,
 * "불러오지 못했어요" 오류 화면이 들어가면 안 된다. API 경계(fetch)만 바꾸고 page → 클라이언트 →
 * React Query 는 실제 코드로 렌더한다(list-pages-first-html.test.tsx 와 같은 방식).
 */
import { IsRestoringProvider, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicMatchDetail } from '@/components/public-game-records/types';
import type { V1TournamentAnnouncement, V1TournamentDetail } from '@/types/api';
import { stripScriptTags } from '@/test/html-sanitize';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/tournaments/t-1',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
}));

import TournamentDetailPage from './page';
import { TournamentDetailView } from './tournament-detail-client';
import ResultsPage from './results/page';
import BracketPage from './bracket/page';
import AwardsPage from './awards/page';
import TournamentMatchPage from './matches/[fixtureId]/page';

const TOURNAMENT = {
  id: 't-1', title: '가을 송파 풋살컵', status: 'open', kind: 'regular_tournament', format: 'knockout',
  sport: { code: 'futsal', name: '풋살' }, scheduledAt: '2026-10-10T01:00:00.000Z', scheduledEndAt: null,
  registrationDeadlineAt: '2026-10-05T14:59:00.000Z', venue: '송파 풋살파크', entryFee: 0,
  teamCount: 8, confirmedCount: 2, pendingPaymentCount: 0, minPlayers: 5, maxPlayers: 10, genderCategory: 'mixed',
  prizeBreakdown: null, rulesText: null, refundPolicyText: null, prizePool: null, prizeSummary: null,
  coverImageUrl: null, latitude: null, longitude: null, campaignSlug: null, bracketPublishedAt: null,
  participantTeams: [], groups: [], fixtures: [], announcements: [], sponsors: [], reviews: [],
  reviewsTotalCount: 0, awards: [], leagueFixtures: [], createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
} as unknown as V1TournamentDetail;

// 조별 순위는 상세 응답(groups)에 이미 있다 — 기본 탭이 "경기 일정"이어도 첫 HTML 에 실려야 한다.
const GROUP_TOURNAMENT = {
  ...(TOURNAMENT as unknown as Record<string, unknown>),
  id: 't-2',
  format: 'group_knockout',
  groups: [
    {
      id: 'g-a', name: 'A조', phase: 'group', sortOrder: 1, advanceCount: 2, groupTeams: [],
      standings: [
        { registrationId: 'r-1', teamId: 'team-a', teamName: '송파 유나이티드', teamLogoUrl: null, position: 1, points: 6, wins: 2, draws: 0, losses: 0, goalsFor: 5, goalsAgainst: 1, recalculatedAt: null },
        { registrationId: 'r-2', teamId: 'team-b', teamName: '한강 로버스', teamLogoUrl: null, position: 2, points: 3, wins: 1, draws: 0, losses: 1, goalsFor: 3, goalsAgainst: 3, recalculatedAt: null },
      ],
    },
  ],
} as unknown as V1TournamentDetail;

const MATCH = {
  tournamentId: 't-1', tournamentTitle: '가을 송파 풋살컵', fixtureId: 'f-1', round: '결승', fixtureNumber: 1,
  legNumber: 1, groupId: null, groupName: null, scheduledAt: '2026-10-10T05:00:00.000Z', venue: '송파 풋살파크',
  fieldName: null, home: { registrationId: 'r-1', teamId: 'team-a', teamName: '송파 유나이티드' },
  away: { registrationId: 'r-2', teamId: 'team-b', teamName: '한강 로버스' }, visibilityMode: 'PUBLIC',
  status: 'scheduled', resultState: 'pending', scoreStatus: 'unavailable', score: null, clock: null,
  periodBreak: null, lineup: null, events: [], mvp: null, outcome: null, pendingProjection: false,
  history: [], videos: [], nextMatch: null,
} as unknown as PublicMatchDetail;

let tournamentDetail: V1TournamentDetail;

function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ status: 'success', data }), { status: 200 });
}

beforeEach(() => {
  tournamentDetail = TOURNAMENT;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const path = String(input).replace(/^.*\/api\/v1/, '');
    if (path === '/tournaments/t-1') return envelope(tournamentDetail);
    if (path === '/tournaments/t-2') return envelope(GROUP_TOURNAMENT);
    if (path === '/tournaments/t-1/matches/f-1') return envelope(MATCH);
    return new Response('unexpected', { status: 500 });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// 실제 앱은 PersistedQueryProvider 라 서버·첫 렌더에서 isRestoring=true 다(fetch 없음, isLoading=false).
async function serverHtml(node: Promise<ReactNode>): Promise<string> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const html = renderToString(
    <QueryClientProvider client={client}><IsRestoringProvider value>{await node}</IsRestoringProvider></QueryClientProvider>,
  );
  // JSON-LD 안의 값으로 본문 검사가 통과하면 안 된다.
  return stripScriptTags(html);
}

describe('대회 상세 첫 HTML', () => {
  it('UTC와 KST 서버 렌더에서 공지 날짜를 같은 KST 날짜로 보여준다', async () => {
    const announcement = {
      id: 'announcement-date-boundary',
      title: '날짜 경계 공지',
      body: '테스트 공지예요.',
      category: 'general',
      audience: 'public',
      publishedAt: '2026-10-26T18:14:47.468Z',
      createdAt: '2026-10-26T18:14:47.468Z',
    } satisfies V1TournamentAnnouncement;

    tournamentDetail = {
      ...tournamentDetail,
      announcements: [announcement],
    };

    const originalTimezone = process.env.TZ;
    try {
      // This compares two server renders of the production view; Alpha browser hydration remains a separate gate.
      process.env.TZ = 'UTC';
      const utcServerHtml = await serverHtml(Promise.resolve(
        <TournamentDetailView tournament={tournamentDetail} myRegistration={null} />,
      ));
      process.env.TZ = 'Asia/Seoul';
      const kstServerHtml = await serverHtml(Promise.resolve(
        <TournamentDetailView tournament={tournamentDetail} myRegistration={null} />,
      ));
      const announcementDate = (html: string) => {
        const titleIndex = html.indexOf('날짜 경계 공지');
        return html.slice(titleIndex).match(/<span class="tm-text-caption"[^>]*>(.*?)<\/span>/)?.[1];
      };

      expect(announcementDate(utcServerHtml)).toBe('10월 27일');
      expect(announcementDate(kstServerHtml)).toBe(announcementDate(utcServerHtml));
    } finally {
      if (originalTimezone === undefined) delete process.env.TZ;
      else process.env.TZ = originalTimezone;
    }
  });

  it('상세는 오류 화면 대신 대회 이름을 서버 HTML 에 그린다', async () => {
    const html = await serverHtml(TournamentDetailPage({ params: Promise.resolve({ id: 't-1' }) }));
    expect(html).not.toContain('불러오지 못했어요');
    expect(html).toContain('가을 송파 풋살컵');
  });

  it('완료된 대회는 실제 등록된 장소 주소를 기본 정보 첫 HTML 에 그린다', async () => {
    tournamentDetail = {
      ...TOURNAMENT,
      status: 'completed',
      minPlayers: 10,
      venueAddress: '서울특별시 송파구 올림픽로 240',
    };

    const html = await serverHtml(TournamentDetailPage({ params: Promise.resolve({ id: 't-1' }) }));
    expect(html).toContain('팀당 10명');
    expect(html).toContain('>주소</div>');
    expect(html).toContain('서울특별시 송파구 올림픽로 240');
  });

  it.each([null, '   '])('완료된 대회의 장소 주소가 %j이면 주소 행을 그리지 않는다', async (venueAddress) => {
    tournamentDetail = { ...TOURNAMENT, status: 'completed', venueAddress };

    const html = await serverHtml(TournamentDetailPage({ params: Promise.resolve({ id: 't-1' }) }));
    expect(html).not.toContain('>주소</div>');
  });

  it('결과 화면도 오류 화면을 서버 HTML 에 넣지 않는다', async () => {
    const html = await serverHtml(ResultsPage({ params: Promise.resolve({ id: 't-1' }) }));
    expect(html).not.toContain('불러오지 못했어요');
    expect(html).toContain('가을 송파 풋살컵');
  });

  it.each([
    ['대진표', BracketPage],
    ['시상', AwardsPage],
  ])('%s 화면도 오류 화면을 서버 HTML 에 넣지 않는다', async (_label, Page) => {
    const html = await serverHtml(Page({ params: Promise.resolve({ id: 't-1' }) }));
    expect(html).not.toContain('불러오지 못했어요');
    expect(html).toContain('가을 송파 풋살컵');
  });

  it('대진표는 기본 탭이 경기 일정이어도 조별 순위를 서버 HTML 에 담는다', async () => {
    const html = await serverHtml(BracketPage({ params: Promise.resolve({ id: 't-2' }) }));
    expect(html).toContain('A조');
    expect(html).toContain('송파 유나이티드');
    expect(html).toContain('한강 로버스');
  });

  it('경기 상세는 두 팀 이름을 서버 HTML 에 그린다', async () => {
    const html = await serverHtml(TournamentMatchPage({ params: Promise.resolve({ id: 't-1', fixtureId: 'f-1' }) }));
    expect(html).not.toContain('경기 정보를 찾을 수 없어요');
    // 팀 이름 링크는 마지막 글자를 chevron 과 한 span 으로 묶어 원문 HTML 에서는 이름이 태그로 나뉜다 — 읽히는 글자로 본다.
    const text = new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
    expect(text).toContain('송파 유나이티드');
    expect(text).toContain('한강 로버스');
  });
});
