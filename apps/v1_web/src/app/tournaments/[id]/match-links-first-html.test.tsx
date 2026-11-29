/**
 * 대진·결과 화면의 첫 HTML 에 그 대회의 공개 경기 상세 링크가 모두 실리는지 본다 — 비-JS 크롤러가
 * 받는 서버 HTML 이 계약이다. API 경계(fetch)만 바꾸고 page → 클라이언트 → React Query 는 실제 코드로
 * 렌더한다(detail-first-html.test.tsx 와 같은 방식).
 */
import { IsRestoringProvider, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicScheduleEntry, PublicTournamentScheduleResponse } from '@/components/public-game-records/types';
import { stripScriptTags } from '@/test/html-sanitize';
import type {
  V1TournamentDetail,
  V1TournamentFixture,
  V1TournamentGroup,
} from '@/types/api';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/tournaments/t-1/results',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
}));

import BracketPage from './bracket/page';
import { BracketScheduleTab } from './bracket/bracket-page-client';
import ResultsPage from './results/page';

const GROUPS: V1TournamentGroup[] = [
  { id: 'g-a', name: 'A조', phase: 'group', sortOrder: 0, advanceCount: 2, groupTeams: [], standings: [], qualification: null },
  { id: 'g-b', name: 'B조', phase: 'group', sortOrder: 1, advanceCount: 2, groupTeams: [], standings: [], qualification: null },
  { id: 'g-final', name: '결승', phase: 'final', sortOrder: 2, advanceCount: 0, groupTeams: [], standings: [], qualification: null },
];

function fixture(id: string, overrides: Partial<V1TournamentFixture> = {}): V1TournamentFixture {
  return {
    id, groupId: 'g-a', round: 'group', fixtureNumber: 1, legNumber: 1, scheduledAt: '2026-10-10T01:00:00.000Z', venue: null,
    status: 'completed', liveStatus: 'ended',
    homeRegistrationId: `${id}-rh`, homeTeamId: `${id}-th`, homeTeamName: `${id} 홈`, homeTeamLogoUrl: null,
    awayRegistrationId: `${id}-ra`, awayTeamId: `${id}-ta`, awayTeamName: `${id} 원정`, awayTeamLogoUrl: null,
    homeSlotLabel: null, awaySlotLabel: null,
    result: { homeScore: 2, awayScore: 1, hasPenalty: false, homePenaltyScore: null, awayPenaltyScore: null, note: null, recordedAt: '2026-10-10T02:00:00.000Z', goals: [] },
    videos: [],
    ...overrides,
  };
}

const PUBLIC_FIXTURES = [
  fixture('f-a1'),
  fixture('f-a2', { fixtureNumber: 2, status: 'scheduled', liveStatus: 'scheduled', result: null }),
  fixture('f-b1', { groupId: 'g-b' }),
  fixture('f-final', { groupId: 'g-final', round: 'final' }),
];

function tournament(overrides: Partial<V1TournamentDetail> = {}): V1TournamentDetail {
  return {
    id: 't-1', title: '가을 송파 풋살컵', status: 'completed', kind: 'regular_tournament', format: 'group_knockout',
    sport: { code: 'futsal', name: '풋살' }, scheduledAt: '2026-10-10T01:00:00.000Z', scheduledEndAt: null,
    registrationDeadlineAt: null, venue: '송파 풋살파크', entryFee: 0, teamCount: 8, confirmedCount: 8, pendingPaymentCount: 0,
    minPlayers: 5, maxPlayers: 10, genderCategory: 'mixed', prizeBreakdown: null, rulesText: null, refundPolicyText: null,
    prizePool: null, prizeSummary: null, coverImageUrl: null, latitude: null, longitude: null, campaignSlug: null,
    bracketPublishedAt: '2026-10-01T00:00:00.000Z', bracketPublishScheduledAt: null,
    participantTeams: [], groups: GROUPS, fixtures: PUBLIC_FIXTURES, announcements: [], sponsors: [], reviews: [],
    reviewsTotalCount: 0, awards: [], leagueFixtures: [], createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z',
    ...overrides,
  } as unknown as V1TournamentDetail;
}

function scheduleEntry(fixtureId: string, overrides: Partial<PublicScheduleEntry> = {}): PublicScheduleEntry {
  return {
    fixtureId, round: 'group', fixtureNumber: 1, legNumber: 1, groupId: 'g-a', groupName: 'A조',
    scheduledAt: '2026-10-10T01:00:00.000Z', venue: null, fieldId: null, fieldName: null,
    home: { registrationId: `${fixtureId}-rh`, teamId: `${fixtureId}-th`, teamName: `${fixtureId} 홈` },
    away: { registrationId: `${fixtureId}-ra`, teamId: `${fixtureId}-ta`, teamName: `${fixtureId} 원정` },
    homeSlotLabel: null, awaySlotLabel: null, visibilityMode: 'live', status: 'ended', resultState: 'official',
    scoreStatus: 'official', score: { home: 2, away: 1, penalties: null }, clock: null, periodBreak: null,
    scorers: [], cards: [], outcome: null, hasVideo: false,
    ...overrides,
  };
}

// 시간 미정 경기는 서버가 모든 쪽에 같은 목록으로 싣는다.
const UNSCHEDULED = [scheduleEntry('f-final', { round: 'final', groupId: 'g-final', groupName: '결승', scheduledAt: null })];

function schedulePage(
  items: PublicScheduleEntry[],
  nextCursor: string | null,
  unscheduled: PublicScheduleEntry[] = UNSCHEDULED,
): PublicTournamentScheduleResponse {
  return { tournamentId: 't-1', tournamentTitle: '가을 송파 풋살컵', bracketPublished: true, items, unscheduled, standings: [], nextCursor };
}

let detail: V1TournamentDetail;
/** cursor(없으면 ''), 응답. 응답이 null 이면 500 이다. */
let schedulePages: Record<string, PublicTournamentScheduleResponse | null>;
let requestedPaths: string[];

function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ status: 'success', data }), { status: 200 });
}

beforeEach(() => {
  detail = tournament();
  schedulePages = {
    '': schedulePage([scheduleEntry('f-a1'), scheduleEntry('f-a2', { status: 'scheduled', score: null })], 'c1'),
    c1: schedulePage([scheduleEntry('f-b1', { groupId: 'g-b', groupName: 'B조' })], null),
  };
  requestedPaths = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const path = String(input).replace(/^.*\/api\/v1/, '');
    requestedPaths.push(path);
    if (path === '/tournaments/t-1') return envelope(detail);
    const schedule = path.match(/^\/tournaments\/t-1\/schedule(?:\?cursor=(.+))?$/);
    if (schedule) {
      const page = schedulePages[decodeURIComponent(schedule[1] ?? '')];
      return page ? envelope(page) : new Response('boom', { status: 500 });
    }
    return new Response('unexpected', { status: 500 });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// 실제 앱은 PersistQueryClientProvider 라 서버·첫 렌더에서 isRestoring=true 다(fetch 없음).
async function serverHtml(node: Promise<ReactNode>): Promise<string> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const html = renderToString(
    <QueryClientProvider client={client}><IsRestoringProvider value>{await node}</IsRestoringProvider></QueryClientProvider>,
  );
  return stripScriptTags(html);
}

/** 대회 t-1 의 경기 상세 링크가 가리키는 fixtureId. 링크마다 주소가 하나여야 하므로 돌아올 곳(`from`) 꼬리가 없어야 한다. */
function matchLinkIds(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return [...doc.querySelectorAll('a[href]')].flatMap((anchor) => {
    const url = new URL(anchor.getAttribute('href')!, 'https://teameet.test');
    const match = url.pathname.match(/^\/tournaments\/t-1\/matches\/([^/]+)$/);
    if (!match) return [];
    expect(url.search).toBe('');
    return [match[1]];
  }).sort();
}

describe('결과 화면 첫 HTML', () => {
  it('조별리그 경기는 접힌 채로, 결선 경기는 보이는 채로 공개 경기마다 상세 링크가 있다', async () => {
    const html = await serverHtml(ResultsPage({ params: Promise.resolve({ id: 't-1' }) }));

    expect(matchLinkIds(html)).toEqual(['f-a1', 'f-a2', 'f-b1', 'f-final']);

    // 화면 상태는 그대로 — 접힘 버튼은 닫힘이고 목록은 hidden 이다.
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const toggle = doc.querySelector('button[aria-controls]')!;
    expect(toggle.textContent).toContain('조별리그 경기 3경기');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const panel = doc.getElementById(toggle.getAttribute('aria-controls')!)!;
    expect(panel.hasAttribute('hidden')).toBe(true);
    expect(panel.querySelectorAll('a[href]')).toHaveLength(3);
  });

  it('대진 공개 전에 없던 경기나 이 대회가 아닌 경기는 링크하지 않는다', async () => {
    // 응답에 없는 경기(숨김 정책 등)는 서버가 detail.fixtures 에서 빼 준다 — 거기서 만든 링크만 있어야 한다.
    detail = tournament({ fixtures: [PUBLIC_FIXTURES[0], PUBLIC_FIXTURES[3]] });
    const html = await serverHtml(ResultsPage({ params: Promise.resolve({ id: 't-1' }) }));

    expect(matchLinkIds(html)).toEqual(['f-a1', 'f-final']);
  });
});

describe('대진 화면 첫 HTML', () => {
  it('기본 탭인 경기 일정이 서버 HTML 에 실려 쪽·시간 미정을 가리지 않고 공개 경기마다 링크가 있다', async () => {
    const html = await serverHtml(BracketPage({ params: Promise.resolve({ id: 't-1' }) }));

    expect(matchLinkIds(html)).toEqual(['f-a1', 'f-a2', 'f-b1', 'f-final']);
    expect(requestedPaths.filter((path) => path.includes('/schedule'))).toEqual([
      '/tournaments/t-1/schedule',
      '/tournaments/t-1/schedule?cursor=c1',
    ]);
    expect(html).not.toContain('불러오지 못했어요');
    expect(html).not.toContain('tm-skeleton');
  });

  it('일정 API 가 돌려주지 않은 경기는 링크하지 않는다', async () => {
    // 상세에는 있어도 일정(공개 정책 통과분)에 없는 경기는 일정 탭이 만든 링크에 없다.
    detail = tournament({ fixtures: [...PUBLIC_FIXTURES, fixture('f-hidden', { groupId: 'g-b' })] });
    const html = await serverHtml(BracketPage({ params: Promise.resolve({ id: 't-1' }) }));

    expect(matchLinkIds(html)).not.toContain('f-hidden');
    expect(matchLinkIds(html)).toEqual(['f-a1', 'f-a2', 'f-b1', 'f-final']);
  });

  it('쪽 수는 상한이 있어 끝나지 않는 커서에도 서버 응답이 멈추지 않는다', async () => {
    schedulePages = { '': schedulePage([scheduleEntry('f-a1')], 'c1', []) };
    for (let i = 1; i <= 8; i += 1) schedulePages[`c${i}`] = schedulePage([scheduleEntry(`f-p${i}`)], `c${i + 1}`, []);
    const html = await serverHtml(BracketPage({ params: Promise.resolve({ id: 't-1' }) }));

    expect(requestedPaths.filter((path) => path.includes('/schedule'))).toHaveLength(5);
    expect(matchLinkIds(html)).toEqual(['f-a1', 'f-p1', 'f-p2', 'f-p3', 'f-p4']);
  });

  it('일정 API 가 실패해도 대진 화면은 그려지고 링크는 브라우저가 불러올 때까지 없다', async () => {
    schedulePages = { '': null };
    const html = await serverHtml(BracketPage({ params: Promise.resolve({ id: 't-1' }) }));

    expect(html).toContain('가을 송파 풋살컵');
    expect(matchLinkIds(html)).toEqual([]);
  });

  it('일정 탭이 없는 정규 리그는 일정을 요청하지 않는다', async () => {
    detail = tournament({ kind: 'regular_league' });
    const html = await serverHtml(BracketPage({ params: Promise.resolve({ id: 't-1' }) }));

    expect(requestedPaths.filter((path) => path.includes('/schedule'))).toEqual([]);
    expect(matchLinkIds(html)).toEqual([]);
  });

  it('대진이 공개되기 전에는 일정을 요청하지 않는다', async () => {
    detail = tournament({ bracketPublishedAt: null });
    await serverHtml(BracketPage({ params: Promise.resolve({ id: 't-1' }) }));

    expect(requestedPaths.filter((path) => path.includes('/schedule'))).toEqual([]);
  });
});

describe('서버가 받은 일정으로 시작한 일정 탭', () => {
  it('브라우저가 일정을 다시 받는 동안 목록이 첫 쪽 분량으로 줄었다 늘지 않는다', async () => {
    const seed = {
      pages: [schedulePage([scheduleEntry('f-a1'), scheduleEntry('f-a2')], 'c1', []), schedulePage([scheduleEntry('f-b1')], null, [])],
      pageParams: [null, 'c1'],
    };
    let releaseSecondPage: () => void = () => {};
    const secondPageGate = new Promise<void>((resolve) => { releaseSecondPage = resolve; });
    const fetched: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const path = String(input).replace(/^.*\/api\/v1/, '');
      fetched.push(path);
      if (path.endsWith('?cursor=c1')) await secondPageGate;
      return envelope(path.endsWith('?cursor=c1') ? seed.pages[1] : seed.pages[0]);
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const linkCount = (container: HTMLElement) => container.querySelectorAll('a[href*="/matches/"]').length;

    const { container } = render(
      <QueryClientProvider client={client}><BracketScheduleTab tournamentId="t-1" scheduleSeed={seed} /></QueryClientProvider>,
    );
    expect(linkCount(container)).toBe(3);

    // 첫 쪽 재조회가 끝나고 둘째 쪽을 기다리는 동안에도 서버가 준 3경기가 그대로 있다.
    await waitFor(() => expect(fetched).toContain('/tournaments/t-1/schedule?cursor=c1'));
    expect(linkCount(container)).toBe(3);

    await act(async () => { releaseSecondPage(); });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(linkCount(container)).toBe(3);
  });
});
