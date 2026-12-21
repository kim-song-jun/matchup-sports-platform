/**
 * 팀원 모집 중 — /teams 가로 줄·목록 배지, /teams/recruiting 목록·필터, 팀 상세 홈의 모집 한 줄 띠(2026-12-18 확정, 처음 카드 시안은 2026-12-07).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_RECRUITMENT_MSW } from '@/test/msw/team-recruitment-handlers';
import type { V1RecruitingTeam, V1Sport } from '@/types/api';
import {
  buildTeamRecruitStrip,
  recruitingPreferences,
  recruitingPositionsShort,
  recruitingSeekingText,
  TeamRecruitStrip,
  TeamRecruitingStrip,
  toRecruitingCard,
} from './team-recruiting';
import {
  buildRecruitingHref,
  countRecruitingFilters,
  readRecruitingListState,
  recruitingConditionSummary,
  TeamRecruitingListPageClient,
} from './team-recruiting-list-client';

const navigation = vi.hoisted(() => ({ search: '', replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/teams/recruiting',
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({ push: vi.fn(), replace: navigation.replace, back: vi.fn(), prefetch: vi.fn() }),
}));

const NOW = new Date(TEAM_RECRUITMENT_MSW.now);
const FUTSAL_ID = '7e5a0000-0000-4000-8000-00000000f00d';
const SOCCER_ID = '7e5a0000-0000-4000-8000-00000000500c';
const SPORTS: V1Sport[] = [
  { id: SOCCER_ID, name: '축구', levels: [], positionOptions: [{ code: 'GK', label: '골키퍼', goalkeeper: true }, { code: 'FW', label: '공격수', goalkeeper: false }] },
  { id: FUTSAL_ID, name: '풋살', levels: [], positionOptions: [...TEAM_RECRUITMENT_MSW.positionOptions] },
];
const SEOUL = { id: 'region-seoul', name: '서울', parentId: null };
const GANGSEO = { id: 'region-gangseo', name: '강서구', parentId: 'region-seoul' };

function recruitingTeam(overrides: Partial<V1RecruitingTeam> & { recruitment?: V1RecruitingTeam['recruitment'] } = {}): V1RecruitingTeam {
  return {
    id: 'team-a',
    teamId: 'team-a',
    name: '종점FS',
    sportName: '풋살',
    sport: { sportId: FUTSAL_ID, name: '풋살' },
    regionName: '서울 강서구',
    memberCount: 12,
    trustState: 'none',
    joinPolicy: 'approval_required',
    introductionPreview: '강서구 평일 풋살 팀이에요',
    recruitment: {
      positions: ['ala', 'pivo'],
      ageGroups: [],
      message: '평일 저녁에 같이 뛸 아라 구해요',
      startedAt: '2026-12-01T03:00:00.000Z',
      endsAt: '2026-12-30T03:00:00.000Z',
      myPositionMatch: true,
    },
    ...overrides,
  };
}

describe('모집 카드 모델', () => {
  it('내 주 포지션·종목을 전부 보내고, 생년월일로 나이대를 센다', () => {
    const profileSports = [
      { sportId: SOCCER_ID, sportName: '축구', levelId: null, levelName: null, primary: false, preferredPosition: 'FW' },
      { sportId: FUTSAL_ID, sportName: '풋살', levelId: null, levelName: null, primary: true, preferredPosition: 'ala' },
    ];
    expect(recruitingPreferences({ profileSports, birthDate: '19950101', provinceId: SEOUL.id, now: NOW })).toEqual({
      preferPositions: 'FW,ala',
      preferSportIds: `${SOCCER_ID},${FUTSAL_ID}`,
      preferAgeGroup: '30s',
      preferRegionId: SEOUL.id,
    });
    // 주 포지션을 안 정해도 종목은 보낸다 — 같은 종목의 포지션 무관 팀이 추천이 된다.
    expect(recruitingPreferences({ profileSports: [{ ...profileSports[1], preferredPosition: null }] }).preferSportIds).toBe(FUTSAL_ID);
    expect(recruitingPreferences({ profileSports: undefined })).toEqual({
      preferPositions: undefined,
      preferSportIds: undefined,
      preferAgeGroup: undefined,
      preferRegionId: undefined,
    });
  });

  it('구하는 포지션·남은 날·셋째 줄을 만든다 — 한 줄 소개가 없으면 팀 소개, 3일 이하면 마감 임박', () => {
    expect(toRecruitingCard(recruitingTeam(), SPORTS, NOW)).toEqual({
      id: 'team-a',
      name: '종점FS',
      logoUrl: null,
      myPosition: true,
      positionsLabel: '아라·피보',
      positionsShort: '아라 외 1',
      ageLabel: null,
      daysLeft: 23,
      endingSoon: false,
      note: '평일 저녁에 같이 뛸 아라 구해요',
      message: '평일 저녁에 같이 뛸 아라 구해요',
    });
    const soon = toRecruitingCard(recruitingTeam({
      recruitment: { positions: [], ageGroups: [], message: null, startedAt: '2026-11-10T03:00:00.000Z', endsAt: '2026-12-10T03:00:00.000Z', myPositionMatch: false },
    }), SPORTS, NOW);
    expect(toRecruitingCard(recruitingTeam({ recruitment: { ...recruitingTeam().recruitment!, ageGroups: ['20s', '30s'] } }), SPORTS, NOW)?.ageLabel).toBe('20~30대');
    expect(soon).toMatchObject({ positionsLabel: '포지션 무관', positionsShort: '무관', ageLabel: null, daysLeft: 3, endingSoon: true, note: '강서구 평일 풋살 팀이에요', message: '', myPosition: false });
    expect(toRecruitingCard(recruitingTeam({ recruitment: null }), SPORTS, NOW)).toBeNull();
    expect(recruitingSeekingText('아라·피보')).toBe('아라·피보 구해요');
    const options = [{ code: 'goleiro', label: '골레이로' }, { code: 'fixo', label: '픽소' }, { code: 'ala', label: '아라' }];
    expect(recruitingPositionsShort([], options)).toBe('무관');
    expect(recruitingPositionsShort(['fixo'], options)).toBe('픽소');
    expect(recruitingPositionsShort(['goleiro', 'fixo', 'ala'], options)).toBe('골레이로 외 2');
    expect(recruitingSeekingText('포지션 무관')).toBe('포지션 무관');
  });

  it('팀 상세 띠는 구하는 포지션 이름·지원 수·나이대·한 줄 소개를 담는다', () => {
    const strip = buildTeamRecruitStrip(
      { sport: { sportId: FUTSAL_ID, name: '풋살' }, recruitment: { positions: ['ala', 'pivo'], ageGroups: ['20s', '30s'], message: ' 같이 뛰어요 ', startedAt: '2026-12-01T03:00:00.000Z', endsAt: '2026-12-30T03:00:00.000Z', applicantCount: 3 } },
      SPORTS,
    );
    expect(strip).toEqual({ positionLabels: ['아라', '피보'], applicantCount: 3, ageLabel: '20~30대', message: '같이 뛰어요' });
    // 지원 수를 모르는 옛 응답은 값 없이 둔다 — 화면은 그때 "N명 지원"을 쓰지 않는다.
    expect(buildTeamRecruitStrip({ sport: { sportId: FUTSAL_ID, name: '풋살' }, recruitment: { positions: [], ageGroups: [], message: null, startedAt: '2026-12-01T03:00:00.000Z', endsAt: '2026-12-30T03:00:00.000Z' } }, SPORTS))
      .toEqual({ positionLabels: [], applicantCount: undefined, ageLabel: null, message: '' });
    expect(buildTeamRecruitStrip({ sport: { sportId: FUTSAL_ID, name: '풋살' }, recruitment: null }, SPORTS)).toBeUndefined();
  });
});

describe('모집 카드 화면', () => {
  it('가로 줄은 머리 줄 수·전체 보기·추천 안내와 작은 타일을 그린다', () => {
    const card = toRecruitingCard(recruitingTeam({ recruitment: { ...recruitingTeam().recruitment!, ageGroups: ['20s', '30s'] } }), SPORTS, NOW)!;
    render(<TeamRecruitingStrip strip={{ total: 12, cards: [card], moreHref: '/teams/recruiting', recommendedFirst: true }} />);
    const section = screen.getByRole('region', { name: '팀원 모집 중 12' });
    expect(within(section).getByRole('link', { name: '전체 보기' })).toHaveAttribute('href', '/teams/recruiting');
    expect(within(section).getByText('추천 팀부터 보여 줘요')).toBeInTheDocument();
    const teamLink = within(section).getByRole('link', { name: /종점FS/ });
    expect(teamLink).toHaveAttribute('href', '/teams/team-a');
    expect(teamLink).toHaveClass('tm-recruit-tile');
    expect(within(teamLink).getByText('추천')).toHaveClass('tm-badge-green');
    // 맨 아래 줄은 아이콘 없이 '짧은 포지션 · 나이대' 한 줄이고, 화면 낭독은 전체 포지션 이름을 읽는다.
    expect(within(teamLink).getByText('아라 외 1 · 20~30대')).toHaveClass('tm-recruit-tile-pos-text');
    expect(within(teamLink).getByText('아라·피보 · 20~30대')).toHaveClass('sr-only');
    // 타일에는 팀장이 적은 모집 설명을 싣고, 마감이 넉넉하면(23일) D-N 은 달지 않는다.
    expect(within(teamLink).getByText('평일 저녁에 같이 뛸 아라 구해요')).toHaveClass('tm-recruit-tile-message');
    expect(teamLink).not.toHaveTextContent(/D-\d/);
    expect(teamLink).not.toHaveTextContent('일 남음');
  });

  it('가로 줄 타일은 모집 섹션과 1부터 센 순번을 클릭 라벨로 싣는다', () => {
    const base = toRecruitingCard(recruitingTeam(), SPORTS, NOW)!;
    const cards = [{ ...base, id: 'team-1', name: '첫째팀' }, { ...base, id: 'team-2', name: '둘째팀' }];
    render(<TeamRecruitingStrip strip={{ total: 2, cards, moreHref: '/teams/recruiting' }} />);

    const first = screen.getByRole('link', { name: /첫째팀/ });
    const second = screen.getByRole('link', { name: /둘째팀/ });
    expect(first).toHaveAttribute('data-ga', 'list_card');
    expect(first).toHaveAttribute('data-ga-section', 'recruiting');
    expect(first).toHaveAttribute('data-ga-position', '1');
    expect(second).toHaveAttribute('data-ga-position', '2');
  });

  it('가로 줄 타일은 마감이 7일 이하일 때만 D-N 을 달고, 화면 낭독기에는 남은 날로 읽힌다', () => {
    const base = toRecruitingCard(recruitingTeam(), SPORTS, NOW)!;
    const cards = [
      { ...base, id: 'team-7', name: '이레남음', daysLeft: 7, myPosition: false },
      { ...base, id: 'team-8', name: '여드레남음', daysLeft: 8, myPosition: false },
    ];
    render(<TeamRecruitingStrip strip={{ total: 2, cards, moreHref: '/teams/recruiting' }} />);
    const soon = screen.getByRole('link', { name: /이레남음/ });
    expect(within(soon).getByText('D-7')).toHaveAttribute('aria-hidden', 'true');
    expect(within(soon).getByText('마감 7일 남음')).toHaveClass('sr-only');
    expect(within(soon).getByText('D-7').parentElement).toHaveClass('tm-badge-orange');
    expect(within(soon).queryByText('추천')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /여드레남음/ })).not.toHaveTextContent(/D-\d/);
  });

  it('가로 줄 타일은 팀장이 적은 모집 설명만 보여 주고, 없으면 팀 소개로 채우지 않는다(로고 번짐 없음)', () => {
    const withMessage = toRecruitingCard(recruitingTeam({ id: 'team-msg', teamId: 'team-msg', name: '설명있음' }), SPORTS, NOW)!;
    const withoutMessage = toRecruitingCard(recruitingTeam({
      id: 'team-none', teamId: 'team-none', name: '설명없음',
      recruitment: { positions: ['ala'], ageGroups: [], message: '  ', startedAt: '2026-12-01T03:00:00.000Z', endsAt: '2026-12-30T03:00:00.000Z', myPositionMatch: false },
    }), SPORTS, NOW)!;
    expect(withoutMessage.message).toBe('');
    const { container } = render(<TeamRecruitingStrip strip={{ total: 2, cards: [withMessage, withoutMessage], moreHref: '/teams/recruiting' }} />);
    const shown = within(screen.getByRole('link', { name: /설명있음/ })).getByText('평일 저녁에 같이 뛸 아라 구해요');
    expect(shown).toHaveClass('tm-recruit-tile-message');
    const empty = screen.getByRole('link', { name: /설명없음/ });
    expect(empty.querySelector('.tm-recruit-tile-message')).toBeNull();
    expect(empty).not.toHaveTextContent('강서구 평일 풋살 팀이에요');
    expect(container.querySelector('.tm-recruit-tile-wash')).toBeNull();
  });

  it('팀 상세 띠는 한 줄에 포지션과 지원 수를 보여 준다', () => {
    render(<TeamRecruitStrip strip={{ positionLabels: ['아라', '피보'], applicantCount: 2 }} />);
    const section = screen.getByRole('region', { name: '팀원 모집' });
    expect(section).toHaveTextContent('팀원 모집 중');
    expect(section).toHaveTextContent('아라·피보 · 2명 지원');
  });

  it('나이대는 포지션 뒤에 잇고, 한 줄 소개 전문은 그 아래 줄에 둔다', () => {
    render(<TeamRecruitStrip strip={{ positionLabels: ['아라'], applicantCount: 2, ageLabel: '20~30대', message: '주말 아침 강서구에서 같이 뛸 아라 한 분 구해요 초보도 환영이에요' }} />);
    const section = screen.getByRole('region', { name: '팀원 모집' });
    expect(section).toHaveTextContent('아라 · 20~30대 · 2명 지원');
    expect(within(section).getByText('주말 아침 강서구에서 같이 뛸 아라 한 분 구해요 초보도 환영이에요')).toHaveClass('tm-team-recruit-strip-message');
  });

  it('팀장·매니저 띠는 한 줄 링크라 누르면 가입 신청 관리로 간다', () => {
    render(<TeamRecruitStrip strip={{ positionLabels: ['아라'], applicantCount: 2, href: '/teams/team-a/members?tab=requests' }} />);
    const link = within(screen.getByRole('region', { name: '팀원 모집' })).getByRole('link', { name: '팀원 모집 중 · 아라 · 2명 지원 · 가입 신청 관리로 가기' });
    expect(link).toHaveAttribute('href', '/teams/team-a/members?tab=requests');
  });

  it('포지션 무관이고 지원이 없으면 그 말만 보인다', () => {
    render(<TeamRecruitStrip strip={{ positionLabels: [], applicantCount: 0 }} />);
    expect(screen.getByRole('region', { name: '팀원 모집' })).toHaveTextContent('팀원 모집 중포지션 무관');
  });
});

describe('모집 목록 주소·필터 상태', () => {
  it('팀 목록에서 싣고 온 종목(via=teams)은 필터 수에 세지 않는다', () => {
    expect(countRecruitingFilters(readRecruitingListState(new URLSearchParams(`sportId=${FUTSAL_ID}&via=teams`)))).toBe(0);
    expect(countRecruitingFilters(readRecruitingListState(new URLSearchParams(`sportId=${FUTSAL_ID}&regionId=${SEOUL.id}&positions=ala,pivo&deadline=within_7_days&sort=recent`)))).toBe(4);
  });

  it('조건 한 줄은 종목 · 지역 · 포지션(· 마감)이다', () => {
    const state = readRecruitingListState(new URLSearchParams(`sportId=${FUTSAL_ID}&regionId=${SEOUL.id}`));
    expect(recruitingConditionSummary(state, SPORTS, [SEOUL, GANGSEO])).toBe('풋살 · 서울 전체 · 모든 포지션');
    const narrowed = readRecruitingListState(new URLSearchParams(`sportId=${FUTSAL_ID}&regionId=${GANGSEO.id}&positions=ala,pivo&deadline=within_7_days`));
    expect(recruitingConditionSummary(narrowed, SPORTS, [SEOUL, GANGSEO])).toBe('풋살 · 강서구 · 아라·피보 · 7일 안에 마감');
    expect(recruitingConditionSummary(readRecruitingListState(new URLSearchParams()), SPORTS, [])).toBe('모든 종목 · 전 지역 · 모든 포지션');
  });

  it('알 수 없는 정렬은 추천 먼저로 읽고, 빈 값은 주소에서 뺀다', () => {
    expect(readRecruitingListState(new URLSearchParams('sort=oops')).sort).toBe('my_position');
    expect(buildRecruitingHref(new URLSearchParams('sort=recent&filter=1'), { sort: null, filter: null })).toBe('/teams/recruiting');
    expect(buildRecruitingHref(new URLSearchParams(''), { deadline: 'within_7_days' })).toBe('/teams/recruiting?deadline=within_7_days');
  });
});

describe('/teams/recruiting 화면', () => {
  let server: ReturnType<typeof setupServer>;
  const requests: URL[] = [];

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    navigation.search = '';
    navigation.replace.mockReset();
    requests.length = 0;
  });
  afterEach(() => {
    server?.close();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  function start(items: V1RecruitingTeam[], { profileFails = false }: { profileFails?: boolean } = {}) {
    server = setupServer(
      profileFails
        ? http.get('*/api/v1/auth/me', () => HttpResponse.json({ status: 'success', data: { user: { id: 'user-1', email: 'user@example.com' } } }))
        : http.get('*/api/v1/auth/me', () => HttpResponse.json({ status: 'error', statusCode: 401, code: 'UNAUTHORIZED', message: '로그인이 필요해요' }, { status: 401 })),
      http.get('*/api/v1/me/profile', () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '잠시 후 다시 시도해 주세요' }, { status: 500 })),
      http.get('*/api/v1/master/sports', () => HttpResponse.json({ status: 'success', data: SPORTS })),
      http.get('*/api/v1/master/regions', () => HttpResponse.json({ status: 'success', data: [SEOUL] })),
      http.get('*/api/v1/teams/recruiting', ({ request }) => {
        requests.push(new URL(request.url));
        return HttpResponse.json({ status: 'success', data: { items, pageInfo: { nextCursor: null, hasNext: false, totalCount: items.length } } });
      }),
      http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
    );
    server.listen({ onUnhandledRequest: 'error' });
  }

  it('조건 한 줄·팀 수·남은 날이 붙은 카드를 그리고, 정렬을 바꾸면 주소를 바꾼다', async () => {
    start([recruitingTeam({ recruitment: { ...recruitingTeam().recruitment!, ageGroups: ['teens', '20s', '40s'] } }), recruitingTeam({ id: 'team-b', teamId: 'team-b', name: 'FC 노을', recruitment: { positions: [], ageGroups: [], message: null, startedAt: '2026-11-10T03:00:00.000Z', endsAt: '2026-12-09T03:00:00.000Z', myPositionMatch: false } })]);
    render(withQuery(<TeamRecruitingListPageClient />));

    // 추천 팀이 앞에 있으면 팀 수 뒤에 '추천 팀부터'를 붙인다.
    expect(await screen.findByText('2팀 · 추천 팀부터')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '지금 조건: 모든 종목 · 전 지역 · 모든 포지션. 눌러서 바꾸기' })).toHaveAttribute('href', '/teams/recruiting?filter=1');
    expect(screen.getByRole('link', { name: /종점FS/ })).toHaveTextContent('23일 남음');
    // 나이대를 정한 팀은 구하는 포지션 뒤에 나이대를 잇는다 — 무관이면 적지 않는다.
    expect(screen.getByRole('link', { name: /종점FS/ })).toHaveTextContent('아라·피보 구해요 · 10·20·40대');
    const soon = screen.getByRole('link', { name: /FC 노을/ });
    expect(within(soon).getByText(/2일 남음/)).toHaveClass('tm-recruit-card-days-soon');
    expect(within(soon).getByText('포지션 무관')).toBeInTheDocument();
    expect(requests[0].searchParams.get('sort')).toBe('my_position');

    await userEvent.setup().selectOptions(screen.getByLabelText('정렬'), 'ending_soon');
    expect(navigation.replace).toHaveBeenCalledWith('/teams/recruiting?sort=ending_soon', { scroll: false });
  });

  it('필터 시트 — 종목 전체면 포지션 대신 안내, 결과 수 버튼, 싣고 온 종목은 필터 수에 안 센다', async () => {
    navigation.search = `sportId=${FUTSAL_ID}&via=teams&filter=1`;
    start([recruitingTeam()]);
    render(withQuery(<TeamRecruitingListPageClient />));

    const sheet = await screen.findByRole('dialog', { name: '모집 필터' });
    expect(await within(sheet).findByRole('link', { name: '1팀 보기' })).toHaveAttribute('href', `/teams/recruiting?sportId=${FUTSAL_ID}&via=teams`);
    expect(within(sheet).getByRole('link', { name: '아라' })).toHaveAttribute('href', `/teams/recruiting?sportId=${FUTSAL_ID}&via=teams&filter=1&positions=ala`);
    // 종목을 바꾸면 포지션을 비우고 via 도 뗀다.
    expect(within(sheet).getByRole('link', { name: '축구' })).toHaveAttribute('href', `/teams/recruiting?sportId=${SOCCER_ID}&filter=1`);
    expect(screen.getByRole('link', { name: '필터' })).not.toHaveTextContent(/\d/);
    expect(requests[0].searchParams.get('sportId')).toBe(FUTSAL_ID);
  });

  it('종목을 고르지 않으면 포지션 칸에 안내를 보인다', async () => {
    navigation.search = 'filter=1';
    start([recruitingTeam()]);
    render(withQuery(<TeamRecruitingListPageClient />));
    const sheet = await screen.findByRole('dialog', { name: '모집 필터' });
    expect(within(sheet).getByText('종목을 고르면 포지션으로 거를 수 있어요')).toBeInTheDocument();
  });

  it('로그인했는데 프로필을 못 읽으면 추천·내 지역 기준만 빼고 목록을 그대로 보여 준다', async () => {
    // 기준을 못 보냈으니 서버도 추천을 매기지 않는다 — 팀 수만 보인다.
    const team = recruitingTeam();
    start([{ ...team, recruitment: team.recruitment && { ...team.recruitment, myPositionMatch: false } }], { profileFails: true });
    render(withQuery(<TeamRecruitingListPageClient />));

    expect(await screen.findByText('1팀')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /종점FS/ })).toBeInTheDocument();
    expect(requests).toHaveLength(1);
    expect(requests[0].searchParams.has('preferPositions')).toBe(false);
    expect(requests[0].searchParams.has('preferRegionId')).toBe(false);
  });

  it('모집 중인 팀이 없으면 빈 상태에서 팀 목록으로 보낸다', async () => {
    start([]);
    render(withQuery(<TeamRecruitingListPageClient />));
    expect(await screen.findByText('지금 팀원을 모집 중인 팀이 없어요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '팀 둘러보기' })).toHaveAttribute('href', '/teams');
  });
});

function withQuery(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}
