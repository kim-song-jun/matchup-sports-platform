import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { isIndexingCrawler } from '@/lib/crawler-agents';
import { NOTICES_FEED_PATH } from '@/lib/seo';
import { isServerFetchTimeout, serverFetchSignal } from '@/lib/server-fetch-timeout';

// API 가 내려 주는 세션 쿠키 이름(`apps/v1_api/src/auth/v1-session.ts`)이다.
const SESSION_COOKIE_NAME = 'teameet_v1_session';
const CAMPAIGN_PATH_PREFIX = '/tournaments/campaigns/';
const PUBLIC_DETAIL_PATH =
  /^\/(matches|teams|team-matches|tournaments|notices)\/([^/]+)(?:\/(bracket|results|awards|reviews))?$/;
const TOURNAMENT_FIXTURE_PATH = /^\/tournaments\/([^/]+)\/matches\/([^/]+)$/;
// 리그 경기 페이지는 주소의 leagueId 가 틀려도 경기가 속한 실제 리그로 열린다 — 판정에는 경기 id 만 쓴다.
const LEAGUE_FIXTURE_PATH = /^\/league-matches\/[^/]+\/fixtures\/([^/]+)$/;
// `/:id` 매처에 같이 걸리는 정적 라우트. 빠뜨리면 UUID 가 아니라는 이유로 화면이 있는데도 404 가 된다.
const STATIC_SIBLING_PATHS = new Set(['/matches/new', '/teams/new', '/team-matches/new', NOTICES_FEED_PATH]);
const UUID_PATH_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// `src/app/crawler-html` — 아래 matcher 의 공개 화면을 loading.tsx 없이 다시 내보내는 라우트들.
const CRAWLER_HTML_PREFIX = '/crawler-html';

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const pathname = request.nextUrl.pathname;
  if (pathname === '/') return routeRoot(request);
  if (STATIC_SIBLING_PATHS.has(pathname)) return NextResponse.next();

  const judged = await judgeAddress(pathname);
  if (judged.status === 404 || !isIndexingCrawler(request.headers.get('user-agent'))) return judged;
  return serveWithoutLoadingBoundary(request);
}

// loading.tsx 가 있는 라우트는 본문을 문서 끝의 `<div hidden>` 조각으로 보내고 스크립트로 제자리에 옮긴다. JS 를 안 돌리는 로봇에게는
// 같은 page 를 그 경계 없이 렌더해 본문을 제자리에 준다. 주소·내용은 같고, 사람은 원래 라우트의 뼈대 화면을 그대로 받는다.
function serveWithoutLoadingBoundary(request: NextRequest): NextResponse {
  const target = request.nextUrl.clone();
  target.pathname = `${CRAWLER_HTML_PREFIX}${target.pathname}`;
  return NextResponse.rewrite(target);
}

async function judgeAddress(pathname: string): Promise<NextResponse> {
  const tournamentFixture = pathname.match(TOURNAMENT_FIXTURE_PATH);
  if (tournamentFixture) return judgeTournamentFixture(tournamentFixture[1], tournamentFixture[2]);
  const leagueFixture = pathname.match(LEAGUE_FIXTURE_PATH);
  if (leagueFixture) return judgeLeagueFixture(leagueFixture[1]);

  if (pathname.startsWith(CAMPAIGN_PATH_PREFIX)) {
    const encodedSlug = pathname.slice(CAMPAIGN_PATH_PREFIX.length);
    return verdict(await probeStatus(
      `${getInternalApiOrigin()}/api/v1/tournaments/campaigns/${encodedSlug}/availability`,
      'HEAD',
    ));
  }

  const detailMatch = pathname.match(PUBLIC_DETAIL_PATH);
  if (!detailMatch) return NextResponse.next();
  const [, resource, id, subroute] = detailMatch;
  if (subroute && resource !== 'tournaments') return NextResponse.next();
  if (!UUID_PATH_SEGMENT.test(id)) return NextResponse.next({ status: 404 });

  return verdict(await probeStatus(`${getInternalApiOrigin()}/api/v1/${resource}/${id}`, 'GET'));
}

export const config = {
  matcher: [
    '/matches',
    '/teams',
    '/team-matches',
    '/tournaments',
    '/events',
    '/notices',
    '/matches/:id',
    '/teams/:id',
    '/team-matches/:id',
    '/tournaments/:id',
    '/tournaments/:id/bracket',
    '/tournaments/:id/results',
    '/tournaments/:id/awards',
    '/tournaments/:id/reviews',
    '/tournaments/campaigns/:slug',
    '/notices/:id',
    '/tournaments/:id/matches/:fixtureId',
    '/league-matches/:leagueId/fixtures/:fixtureId',
    '/',
  ],
};

// 로그인 쿠키가 없는 `/` 는 검색 제외인 빈 문지기 화면 대신 랜딩으로 보낸다(로봇·사람 구분 없음). 쿠키가 있으면 문지기가 /home 으로 보낸다.
// 308 은 브라우저가 기억해 로그인한 뒤에도 랜딩으로 가므로 임시 이동(307)이다.
function routeRoot(request: NextRequest): NextResponse {
  if (request.cookies.get(SESSION_COOKIE_NAME)?.value.trim()) return NextResponse.next();
  const landing = request.nextUrl.clone();
  landing.pathname = '/landing';
  return NextResponse.redirect(landing, 307);
}

// 없는 경기 id 는 loading.tsx 가 먼저 흘러 나가 상태 코드가 200 으로 굳는다 — 여기서 404 로 정한다.
// 숨긴 경기와 없는 경기는 서버가 같은 404 를 내므로 이 판정도 둘을 가르지 않는다. 429·5xx 는 통과시킨다.
async function judgeTournamentFixture(tournamentId: string, fixtureId: string): Promise<NextResponse> {
  if (!UUID_PATH_SEGMENT.test(tournamentId) || !UUID_PATH_SEGMENT.test(fixtureId)) {
    return NextResponse.next({ status: 404 });
  }
  return verdict(await probeStatus(
    `${getInternalApiOrigin()}/api/v1/tournaments/${tournamentId}/matches/${fixtureId}`,
    'HEAD',
  ));
}

// 리그 경기는 팀 매치 행이다 — 친선 팀 매치 id 로 열면 서버는 200 으로 답하지만 이 주소에 보여줄 경기는 없다.
// 팀 매치 쪽 공개 조건은 리그가 공개인지만 보므로, 삭제됐거나 일정·지역이 빈 리그의 경기도 200 으로 나온다.
// 그래서 경기가 실제로 속한 리그의 공개 상세까지 확인한다. 429·5xx 는 통과시킨다.
async function judgeLeagueFixture(fixtureId: string): Promise<NextResponse> {
  if (!UUID_PATH_SEGMENT.test(fixtureId)) return NextResponse.next({ status: 404 });
  const leagueId = await readFixtureLeagueId(fixtureId);
  if (leagueId === 'unjudged') return NextResponse.next();
  if (!leagueId) return NextResponse.next({ status: 404 });
  return verdict(await probeStatus(
    `${getInternalApiOrigin()}/api/v1/league-matches/${encodeURIComponent(leagueId)}`,
    'HEAD',
  ));
}

// 'unjudged' = 429·5xx·시간 초과처럼 이 요청으로는 판정할 수 없는 경우. null = 리그에 속하지 않은 경기.
async function readFixtureLeagueId(fixtureId: string): Promise<string | null | 'unjudged'> {
  try {
    const response = await fetch(`${getInternalApiOrigin()}/api/v1/team-matches/${fixtureId}`, {
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: serverFetchSignal(),
    });
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return 'unjudged';
    }
    const envelope = (await response.json()) as { data?: { league?: { leagueId?: string } | null } | null };
    return envelope.data?.league?.leagueId ?? null;
  } catch (error) {
    if (isServerFetchTimeout(error)) return 'unjudged';
    throw error;
  }
}

// 상태 코드만 필요하므로 본문은 읽지 않고 닫는다. API 가 시간 안에 답하지 않으면 null — 판정하지 않고 통과시킨다.
async function probeStatus(url: string, method: 'GET' | 'HEAD'): Promise<number | null> {
  try {
    const response = await fetch(url, {
      ...(method === 'HEAD' ? { method } : {}),
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: serverFetchSignal(),
    });
    await response.body?.cancel();
    return response.status;
  } catch (error) {
    if (isServerFetchTimeout(error)) return null;
    throw error;
  }
}

function verdict(status: number | null): NextResponse {
  return status === 404 ? NextResponse.next({ status: 404 }) : NextResponse.next();
}

function getInternalApiOrigin(): string {
  const configured = process.env.INTERNAL_API_ORIGIN
    || process.env.NEXT_PUBLIC_API_URL?.replace(/\/api\/v1\/?$/, '');
  if (configured) return configured.replace(/\/$/, '');
  return process.env.NODE_ENV === 'production' ? 'http://v1_api:8121' : 'http://localhost:8121';
}
