import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OtherTeamApplicationLink, ApplyCTA, TournamentDetailView, getBracketEntryCtaLabel, showsNextLeagueInvite } from './tournament-detail-client';
import type { V1TournamentDetail, V1TournamentFixture, V1TournamentGroup, V1TournamentRegistration, V1TournamentStatus } from '@/types/api';
import { makeDetailFixture } from '@/test/msw/scoreboard-fixtures';

/**
 * 대회 상세 §A-1~5 회귀 방지:
 *  - CTA 라벨이 대회 상태에 따라 바뀐다(§A-3)
 *  - 중복 "전체 경기 일정 보기" 링크가 없다(§A-2)
 *  - 조별 순위 섹션이 상세에서 렌더되지 않는다(§A-1)
 */

// TournamentInquirySection(leftContent/completedLeftContent 맨 끝)이 next/navigation의
// useRouter를 쓴다 — tournament-detail-page-client.test.tsx와 동일한 최소 mock.
const { myTeamsMock } = vi.hoisted(() => ({
  myTeamsMock: vi.fn<() => { data: { teamId: string; role: string }[] | undefined; isError: boolean }>(
    () => ({ data: [], isError: false }),
  ),
}));
vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/hooks/use-v1-api')>(),
  useV1MyTeams: myTeamsMock,
}));
beforeEach(() => myTeamsMock.mockReturnValue({ data: [], isError: false }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/tournaments/t-1',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

// 다음 리그 안내는 자기 테스트(league-next-registration-invite.test.tsx)가 지킨다 — 여기선 어디에 어떤 팀으로 뜨는지만 본다.
vi.mock('@/components/tournaments/league-next-registration-invite', () => ({
  LeagueNextRegistrationInvite: ({ variant = 'mobile', returningTeamId = null }: { variant?: string; returningTeamId?: string | null }) => (
    <p data-testid={`next-league-invite-${variant}`}>{`재참가 팀 ${returningTeamId ?? '없음'}`}</p>
  ),
}));

function render(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}
function makeTournament(overrides: Partial<V1TournamentDetail> & Pick<V1TournamentDetail, 'id' | 'status' | 'format'>): V1TournamentDetail {
  return {
    kind: 'regular_tournament',
    sportId: 'sport-futsal',
    sport: { code: 'futsal', name: '풋살' },
    title: '테스트 대회',
    registrationDeadlineAt: null,
    rosterDeadlineAt: null,
    bracketPublishedAt: '2026-01-01T00:00:00.000Z',
    bracketPublishScheduledAt: null,
    scheduledAt: null,
    scheduledEndAt: null,
    venue: null,
    latitude: null,
    longitude: null,
    coverImageUrl: null,
    teamCount: 8,
    minPlayers: 5,
    maxPlayers: 10,
    genderCategory: null,
    genderMinMale: null,
    genderMaxMale: null,
    genderMinFemale: null,
    genderMaxFemale: null,
    entryFee: 0,
    entryFeeConfigured: true,
    prizePool: null,
    prizeSummary: null,
    prizeBreakdown: null,
    promoHomeEnabled: false,
    promoHomeTitle: null,
    promoHomeSubtitle: null,
    promoHomeImageUrl: null,
    promoHomeBadgeText: null,
    promoHomeDateText: null,
    promoHomeTeamsText: null,
    promoHomeLocationText: null,
    promoHomePrizeText: null,
    promoHomePriority: 0,
    promoListEnabled: false,
    promoListTitle: null,
    promoListSubtitle: null,
    promoListImageUrl: null,
    promoListBadgeText: null,
    promoListDateText: null,
    promoListTeamsText: null,
    promoListLocationText: null,
    promoListPrizeText: null,
    promoListPriority: 0,
    campaignSlug: null,
    rulesText: null,
    yellowAccumulationLimit: null,
    redCardSuspensionMatches: null,
    refundPolicyText: null,
    confirmedCount: 0,
    participantTeams: [],
    pendingPaymentCount: 0,
    groups: [],
    fixtures: [],
    leagueFixtures: [],
    announcements: [],
    sponsors: [],
    reviews: [],
    reviewsTotalCount: 0,
    awards: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeGroup(overrides: Partial<V1TournamentGroup> & Pick<V1TournamentGroup, 'id' | 'phase'>): V1TournamentGroup {
  return {
    name: overrides.phase,
    sortOrder: 0,
    advanceCount: null,
    groupTeams: [],
    standings: [],
    qualification: null,
    ...overrides,
  };
}

/**
 * 정규 리그 시즌의 CTA 문구(2026-09-01 사용자 확정). 리그엔 대진표가 없어 대회 문구가
 * 그대로 **거짓**이 된다 — '대진표 · 일정 보기' 를 눌러 들어가면 대진표가 없다.
 *
 * 대조군을 함께 둔다: **리그 방식으로 치르는 대회(`format === 'league'`)는 대회 문구를
 * 그대로 쓴다.** 사용자가 *"대회 쪽 문구는 그대로 두고 정규 리그일 때만"* 이라고 못박았고,
 * `isLeagueCompetition` 으로 판정했다면 alpha 62건 중 7건이 함께 바뀌었을 자리다.
 */
describe('getBracketEntryCtaLabel — 정규 리그 문구', () => {
  it('in_progress: 진행 중인 리그 보기', () => {
    expect(getBracketEntryCtaLabel('in_progress', true, true)).toBe('진행 중인 리그 보기');
    expect(getBracketEntryCtaLabel('in_progress', true, false)).toBe('일정 보기');
  });

  it('completed: 최종 순위 보기 — 리그엔 대진표가 없다', () => {
    expect(getBracketEntryCtaLabel('completed', true)).toBe('최종 순위 보기');
  });

  it('closed: 일정 보기 — "대진표" 를 약속하지 않는다', () => {
    expect(getBracketEntryCtaLabel('closed', true)).toBe('일정 보기');
  });

  it('draft·cancelled 는 리그에서도 CTA 자체가 없다', () => {
    expect(getBracketEntryCtaLabel('draft', true)).toBeNull();
    expect(getBracketEntryCtaLabel('cancelled', true)).toBeNull();
  });

  it('대조군: 플래그가 꺼져 있으면 대회 문구 그대로 — 리그 방식 대회 7건이 여기 해당한다', () => {
    expect(getBracketEntryCtaLabel('in_progress', false)).toBe('진행 중인 대회 보기');
    expect(getBracketEntryCtaLabel('completed', false)).toBe('경기 결과 · 대진표 보기');
    expect(getBracketEntryCtaLabel('closed', false)).toBe('대진표 · 일정 보기');
  });

  it('플래그를 안 주면 대회 문구다 — 기본값이 대회여야 기존 호출부가 안 바뀐다', () => {
    expect(getBracketEntryCtaLabel('in_progress')).toBe(getBracketEntryCtaLabel('in_progress', false));
  });
});

describe('getBracketEntryCtaLabel — 상태별 통합 진입 CTA 문구', () => {
  it('in_progress: 오너가 명시한 문구를 그대로 쓴다', () => {
    expect(getBracketEntryCtaLabel('in_progress')).toBe('진행 중인 대회 보기');
  });

  it('completed: "진행 중"이라는 거짓 정보를 쓰지 않는다', () => {
    const label = getBracketEntryCtaLabel('completed');
    expect(label).not.toBeNull();
    expect(label).not.toContain('진행 중');
  });

  it('open/closed(모집 중·예정): 대진 미확정을 단언하지 않는 공통 문구를 쓴다', () => {
    expect(getBracketEntryCtaLabel('open')).toBe('대진표 · 일정 보기');
    expect(getBracketEntryCtaLabel('closed')).toBe('대진표 · 일정 보기');
  });

  it('draft/cancelled: 볼 대진이 없으므로 CTA를 숨긴다(null)', () => {
    expect(getBracketEntryCtaLabel('draft')).toBeNull();
    expect(getBracketEntryCtaLabel('cancelled')).toBeNull();
  });

  it('상태마다 서로 다른 라벨을 반환한다(회귀 방지: 상태 무관 고정 문구로 되돌아가지 않는지)', () => {
    const statuses: V1TournamentStatus[] = ['open', 'closed', 'in_progress', 'completed'];
    const labels = statuses.map((s) => getBracketEntryCtaLabel(s));
    expect(new Set(labels).size).toBeGreaterThan(1);
  });
});

describe('정규 리그 LIVE — 한국 시간 경기 당일', () => {
  afterEach(() => vi.useRealTimers());

  function league(startAt: string | null, status = 'matched', gameState?: 'CANCELLED') {
    return makeTournament({
      id: 'league-day', status: 'in_progress', format: 'group_knockout', kind: 'regular_league',
      leagueFixtures: startAt === null ? [] : [{
        teamMatchId: 'fixture-day', title: '1R', homeTeamId: 'a', awayTeamId: 'b',
        startAt, status, gameState, placeName: '구장',
      }],
    });
  }

  it.each([
    ['2026-10-19T14:59:59.000Z', true], // KST 19일 23:59
    ['2026-10-19T15:00:00.000Z', false], // KST 20일 00:00
    ['2026-10-18T15:00:00.000Z', true], // KST 19일 00:00
    ['2026-10-18T14:59:59.000Z', false],
    [null, false],
    ['invalid', false],
  ])('경기 시각 %s: 모바일·데스크톱 LIVE %s', (startAt, live) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-19T03:00:00Z') });
    render(<TournamentDetailView tournament={league(startAt)} myRegistration={null} />);
    expect(screen.queryAllByText('LIVE')).toHaveLength(live ? 2 : 0);
    expect(screen.getAllByRole('link', { name: live ? '진행 중인 리그 보기' : '일정 보기' })).toHaveLength(2);
    for (const link of screen.getAllByRole('link', { name: live ? '진행 중인 리그 보기' : '일정 보기' })) {
      expect(link).toHaveAttribute('href', '/tournaments/league-day/bracket');
    }
  });

  it.each([['cancelled', undefined], ['matched', 'CANCELLED']] as const)(
    '당일 경기라도 취소 상태 %s/%s이면 LIVE를 표시하지 않는다', (status, gameState) => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-19T03:00:00Z') });
      render(<TournamentDetailView tournament={league('2026-10-19T05:00:00Z', status, gameState)} myRegistration={null} />);
      expect(screen.queryByText('LIVE')).not.toBeInTheDocument();
      expect(screen.getAllByRole('link', { name: '일정 보기' })).toHaveLength(2);
    },
  );

  it('열린 화면도 한국 자정에 LIVE로 바뀌고 다음 자정에 일정 보기로 돌아온다', () => {
    vi.useFakeTimers({ now: new Date('2026-10-18T14:59:59Z') });
    const schedule = vi.spyOn(globalThis, 'setTimeout');
    const cancel = vi.spyOn(globalThis, 'clearTimeout');
    const { unmount } = render(<TournamentDetailView tournament={league('2026-10-19T05:00:00Z')} myRegistration={null} />);
    expect(screen.queryByText('LIVE')).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getAllByText('LIVE')).toHaveLength(2);
    act(() => vi.advanceTimersByTime(24 * 60 * 60 * 1000));
    expect(screen.queryByText('LIVE')).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: '일정 보기' })).toHaveLength(2);
    const midnightCall = schedule.mock.calls.findLastIndex(([, delay]) => delay === 24 * 60 * 60 * 1000);
    const midnightTimer = schedule.mock.results[midnightCall].value;
    unmount();
    expect(cancel).toHaveBeenCalledWith(midnightTimer);
    schedule.mockRestore();
    cancel.mockRestore();
  });
});

describe('대회 LIVE — 뛰는 대진이 있거나 한국 시간 경기 당일일 때만', () => {
  afterEach(() => vi.useRealTimers());

  function fixture(scheduledAt: string | null, liveStatus: V1TournamentFixture['liveStatus'] = 'scheduled'): V1TournamentFixture {
    return {
      id: 'fx-1', groupId: null, round: 'R1', fixtureNumber: 1, legNumber: 1, scheduledAt, venue: null,
      status: 'scheduled', liveStatus,
      homeRegistrationId: null, homeTeamId: 'a', homeTeamName: 'A팀', homeTeamLogoUrl: null,
      awayRegistrationId: null, awayTeamId: 'b', awayTeamName: 'B팀', awayTeamLogoUrl: null,
      homeSlotLabel: null, awaySlotLabel: null, result: null, videos: [],
    };
  }
  const tournament = (...fixtures: V1TournamentFixture[]) =>
    makeTournament({ id: 'cup-day', status: 'in_progress', format: 'knockout', fixtures });

  it.each([
    { name: '남은 경기가 다른 날 하나뿐', fixtures: [fixture('2026-10-27T01:00:00.000Z')], live: false },
    { name: '대진이 아직 없다', fixtures: [], live: false },
    { name: '오늘 경기가 있다(KST 19일 21:00)', fixtures: [fixture('2026-10-19T12:00:00.000Z')], live: true },
    { name: 'KST 20일 00:00 경기는 오늘이 아니다', fixtures: [fixture('2026-10-19T15:00:00.000Z')], live: false },
    { name: '오늘 경기라도 취소됐다', fixtures: [fixture('2026-10-19T05:00:00.000Z', 'cancelled')], live: false },
    { name: '날짜가 없는 대진', fixtures: [fixture(null)], live: false },
    { name: '자정을 넘겨 지금 뛰는 대진(다른 날 시작)', fixtures: [fixture('2026-10-18T14:00:00.000Z', 'live')], live: true },
  ])('$name: LIVE $live', ({ fixtures, live }) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-19T03:00:00Z') });
    render(<TournamentDetailView tournament={tournament(...fixtures)} myRegistration={null} />);
    // 모바일 상단 입구와 데스크톱 레일, 둘 다 같은 판정이다. 문구는 그대로 두고 LIVE 칩만 뺀다.
    expect(screen.queryAllByText('LIVE')).toHaveLength(live ? 2 : 0);
    expect(screen.getAllByText('진행 중인 대회 보기')).toHaveLength(2);
  });

  // 본문의 참가비 줄은 데스크톱에서 숨겨져 레일이 유일한 자리다 — LIVE 가 아니어도 레일에 남아야 한다.
  it.each([
    { name: '오늘 경기 없음(중립 레일)', fixtures: [] as V1TournamentFixture[] },
    { name: '오늘 경기 있음(LIVE 레일)', fixtures: [fixture('2026-10-19T05:00:00.000Z')] },
  ])('$name: 데스크톱 레일에 참가비가 있다', ({ fixtures }) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-19T03:00:00Z') });
    render(<TournamentDetailView tournament={{ ...tournament(...fixtures), entryFee: 30000 }} myRegistration={null} />);
    const rail = screen.getByRole('complementary', { name: '대회 진행 상태' });
    expect(within(rail).getByText('참가비')).toBeInTheDocument();
    expect(within(rail).getByText('30,000원')).toBeInTheDocument();
  });
});

describe('TournamentDetailView — 통합 CTA가 실제 화면에 상태별로 반영된다', () => {
  it.each([
    ['regular_league', '시즌 진행 중'],
    ['regular_tournament', '진행 중'],
  ] as const)('%s 상세의 상태 배지는 %s이다', (kind, label) => {
    const tournament = makeTournament({ id: 'status-label', status: 'in_progress', format: 'knockout', kind });
    render(<TournamentDetailView tournament={tournament} myRegistration={null} />);
    expect(screen.getByText(label, { exact: true })).toBeInTheDocument();
  });
  it.each([
    ['league_knockouts', 'regular_tournament', '정규리그 + N개 토너먼트'],
    ['group_knockout', 'regular_tournament', '조별리그 + 토너먼트'],
    ['knockout', 'regular_tournament', '토너먼트'],
    ['group_knockout', 'regular_league', '리그 방식'],
  ] as const)('히어로 형식 배지는 단일 라벨 소스를 따른다 (%s/%s → %s)', (format, kind, label) => {
    const tournament = makeTournament({ id: 'format-badge', status: 'open', format, kind });
    render(<TournamentDetailView tournament={tournament} myRegistration={null} />);
    expect(screen.getByLabelText(`대회 형식: ${label}`)).toHaveTextContent(label);
    expect(screen.queryByText('조별리그 후 토너먼트')).not.toBeInTheDocument();
  });

  it('in_progress 대회는 화면에 "진행 중인 대회 보기" CTA를 보여준다', () => {
    const tournament = makeTournament({ id: 't-live', status: 'in_progress', format: 'knockout' });
    render(<TournamentDetailView tournament={tournament} myRegistration={null} />);
    expect(screen.getAllByText('진행 중인 대회 보기').length).toBeGreaterThan(0);
  });

  it('completed 대회는 "진행 중"이 아닌 별도 문구의 CTA를 보여준다', () => {
    const tournament = makeTournament({ id: 't-done', status: 'completed', format: 'knockout' });
    render(<TournamentDetailView tournament={tournament} myRegistration={null} />);
    expect(screen.queryByText('진행 중인 대회 보기')).not.toBeInTheDocument();
    expect(screen.getAllByText('경기 결과 · 대진표 보기').length).toBeGreaterThan(0);
  });
});

/**
 * [P2] 같은 통합 진입 CTA(BracketEntryCtaButton, 같은 href /bracket)가 상단 스티키와
 * 페이지 맨 끝에 2회 렌더돼 완전히 중복됐다 — 페이지 끝 인스턴스를 없애 상단 스티키
 * 하나만 남긴다. `aria-label`은 BracketEntryCtaButton만 붙이므로(데스크탑 레일·
 * StandingsMovedNotice 등 같은 href를 쓰는 다른 안내 링크와 구분된다) 그 속성으로 좁혀 센다.
 */
describe('TournamentDetailView — 통합 진입 CTA 중복 제거(P2)', () => {
  it.each<V1TournamentStatus>(['closed', 'in_progress', 'completed'])(
    '%s 상태에서 BracketEntryCtaButton 인스턴스가 정확히 한 번만 렌더된다(상단 스티키 하나, 페이지 끝 없음)',
    (status) => {
      const tournament = makeTournament({ id: 't-cta-dedupe', status, format: 'knockout' });
      const { container } = render(<TournamentDetailView tournament={tournament} myRegistration={null} />);

      const label = getBracketEntryCtaLabel(status, false);
      expect(label).not.toBeNull();
      expect(container.querySelectorAll(`a[aria-label="${label}"]`).length).toBe(1);
    },
  );
});

describe('TournamentDetailView — 신청 차단 사유 표시', () => {
  it.each([
    { status: 'open', deadline: null, pending: 0, label: '모집 중' },
    { status: 'open', deadline: '2026-10-06T15:00:00.000+09:00', pending: 0, label: '모집 중' },
    { status: 'open', deadline: '2026-10-06T14:59:59.999+09:00', pending: 0, label: '모집 마감' },
    { status: 'open', deadline: '2099-01-01T00:00:00.000Z', pending: 4, label: '모집 마감' },
    { status: 'closed', deadline: '2020-01-01T00:00:00.000Z', pending: 0, label: '마감' },
    { status: 'in_progress', deadline: '2020-01-01T00:00:00.000Z', pending: 0, label: '진행 중' },
    { status: 'completed', deadline: '2020-01-01T00:00:00.000Z', pending: 0, label: '종료' },
  ] satisfies Array<{ status: V1TournamentStatus; deadline: string | null; pending: number; label: string }>) (
    '대표 배지는 기존 신청 경계와 대회 단계를 유지해요: $status / $deadline / $pending',
    ({ status, deadline, pending, label }) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-10-06T06:00:00.000Z'));
      try {
        const tournament = makeTournament({
          id: 't-deadline-boundary',
          status,
          format: 'knockout',
          teamCount: 4,
          pendingPaymentCount: pending,
          registrationDeadlineAt: deadline,
        });
        render(<TournamentDetailView tournament={tournament} myRegistration={null} />);
        expect(screen.getByText(label, { selector: '.tm-badge' })).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('신청 마감 사유를 disabled CTA의 설명으로 이어 붙이고 화면에도 보여준다', () => {
    const tournament = makeTournament({
      id: 't-deadline',
      status: 'open',
      format: 'knockout',
      registrationDeadlineAt: '2020-01-01T00:00:00.000Z',
    });
    render(<TournamentDetailView tournament={tournament} myRegistration={null} />);

    const reason = '신청이 마감돼서 새로 신청할 수 없어요.';
    expect(screen.getByText('모집 마감')).toHaveClass('tm-badge-grey');
    expect(screen.queryByText('모집 중')).not.toBeInTheDocument();
    // 버튼의 이름은 보이는 글자 그대로 두고(WCAG 2.5.3), 사유는 설명으로 잇는다.
    const button = screen.getByRole('button', { name: '신청 마감' });
    expect(button).toBeDisabled();
    expect(screen.getByText(reason)).toBeVisible();
    const describedBy = button.getAttribute('aria-describedby');
    expect(document.getElementById(describedBy as string)?.textContent).toBe(reason);
  });
});

describe('TournamentDetailView — 중복 "전체 경기 일정 보기" 링크가 없다', () => {
  it.each<V1TournamentStatus>(['open', 'closed', 'in_progress', 'completed'])(
    '%s 상태에서도 옛 상태-무관 일정 링크 문구가 더 이상 렌더되지 않는다',
    (status) => {
      const tournament = makeTournament({ id: 't-1', status, format: 'knockout' });
      render(<TournamentDetailView tournament={tournament} myRegistration={null} />);
      expect(screen.queryByText('전체 경기 일정 보기')).not.toBeInTheDocument();
    },
  );
});

describe('TournamentDetailView — 조별 순위 섹션이 상세에서 제거됐다', () => {
  it('group_knockout 대회의 조별 순위표(옛 "조별 순위" 헤딩)가 상세 페이지에 없다', () => {
    const tournament = makeTournament({
      id: 't-group',
      status: 'in_progress',
      format: 'group_knockout',
      groups: [
        makeGroup({
          id: 'group-a',
          phase: 'group',
          name: 'A조',
          advanceCount: 2,
          standings: [
            {
              registrationId: 'reg-1',
              teamId: 'team-1',
              teamName: '성수 FC',
              teamLogoUrl: null,
              position: 1,
              points: 3,
              wins: 1,
              draws: 0,
              losses: 0,
              goalsFor: 2,
              goalsAgainst: 0,
              recalculatedAt: null,
              sharedRank: null,
            },
          ],
        }),
      ],
    });

    render(<TournamentDetailView tournament={tournament} myRegistration={null} />);

    // 예전엔 이 헤딩과 실제 순위표(팀명·승점)가 상세 본문에 그대로 렌더됐다.
    expect(screen.queryByText('조별 순위')).not.toBeInTheDocument();
    expect(screen.queryByText('성수 FC')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '실시간 순위표 보기' })).not.toBeInTheDocument();
    expect(screen.queryByText('조별 순위와 결선 진행 상황을 한 곳에서 볼 수 있어요.')).not.toBeInTheDocument();
  });
});

/**
 * Task 180 R-1 — 신청한 팀에게는 제목 아래 "우리 팀 참가" 카드가 신청 내역·명단 입구다.
 * 하단 고정 [내 신청 보기]·레일 버튼까지 두면 같은 곳으로 가는 입구가 한 화면에 둘이 된다.
 */
describe('대회 상세 — 신청한 팀의 입구는 카드 하나', () => {
  const registration = (status: V1TournamentRegistration['status']) =>
    ({ id: 'reg-1', teamId: 'team-a', status }) as V1TournamentRegistration;
  const myLinks = (container: HTMLElement) => container.querySelectorAll('a[href^="/tournaments/t-r1/my"]');

  it('신청이 있으면 하단 고정·레일의 신청 버튼이 없고, 하단 대신 대진 입구가 상단에 남는다', () => {
    const tournament = makeTournament({ id: 't-r1', status: 'open', format: 'knockout' });
    const fixed = render(<ApplyCTA tournament={tournament} myRegistration={registration('confirmed')} />);
    expect(fixed.container).toBeEmptyDOMElement();
    fixed.unmount();

    const { container } = render(
      <TournamentDetailView tournament={tournament} myRegistration={registration('confirmed')} entrySection={<p>우리 팀 참가 카드</p>} />,
    );
    expect(screen.getByText('우리 팀 참가 카드')).toBeInTheDocument();
    expect(myLinks(container)).toHaveLength(0);
    expect(screen.queryByText('참가 신청하기')).not.toBeInTheDocument();
    const bracketLabel = getBracketEntryCtaLabel('open', false);
    expect(container.querySelectorAll(`a[aria-label="${bracketLabel}"]`)).toHaveLength(1);
  });

  it('대조군: 신청하지 않은 팀에게는 하단 고정·레일의 [참가 신청하기]가 그대로다', () => {
    const tournament = makeTournament({ id: 't-r1', status: 'open', format: 'knockout' });
    const fixed = render(<ApplyCTA tournament={tournament} myRegistration={null} />);
    expect(within(fixed.container).getByRole('link', { name: '참가 신청하기' })).toHaveAttribute('href', '/tournaments/t-r1/my');
    fixed.unmount();

    const { container } = render(<TournamentDetailView tournament={tournament} myRegistration={null} />);
    expect(myLinks(container).length).toBeGreaterThan(0);
  });

  it('신청 시작 클릭 라벨은 처음 신청은 first, 취소 뒤 재신청은 retry 이고 마감 상태에는 없다', () => {
    const open = makeTournament({ id: 't-r1', status: 'open', format: 'knockout' });
    const first = render(<ApplyCTA tournament={open} myRegistration={null} />);
    expect(first.getByRole('link', { name: '참가 신청하기' })).toHaveAttribute('data-ga-option', 'first');
    expect(first.getByRole('link', { name: '참가 신청하기' })).toHaveAttribute('data-ga', 'tournament_apply_start');
    first.unmount();

    const retry = render(<ApplyCTA tournament={open} myRegistration={registration('cancelled')} />);
    expect(retry.getByRole('link', { name: '대회 다시 신청하기' })).toHaveAttribute('data-ga-option', 'retry');
    retry.unmount();

    const full = render(<ApplyCTA tournament={makeTournament({ id: 't-r1', status: 'open', format: 'knockout', registrationDeadlineAt: '2000-01-01T00:00:00.000Z' })} myRegistration={null} />);
    expect(full.getByText('신청 마감')).toBeInTheDocument();
    expect(full.container.querySelector('[data-ga]')).toBeNull();
  });

  it('대조군: 취소한 신청만 있으면 [다시 신청하기]가 남는다', () => {
    const tournament = makeTournament({ id: 't-r1', status: 'open', format: 'knockout' });
    render(<ApplyCTA tournament={tournament} myRegistration={registration('cancelled')} />);
    expect(screen.getByRole('link', { name: '대회 다시 신청하기' })).toBeInTheDocument();
  });
});

// 2026-11-03: 독립 리그의 다음 시즌 — 끝난 리그는 참가했던 팀에게도 다음 시즌 입구를 연다.
describe('정규 리그 — 다음 시즌 입구', () => {
  const league = (status: V1TournamentStatus, overrides: Partial<V1TournamentDetail> = {}) =>
    makeTournament({ id: 'league-1', kind: 'regular_league', status, format: 'league', ...overrides });
  const registration = (status: V1TournamentRegistration['status']) =>
    ({ id: 'reg-1', teamId: 'team-a', status }) as V1TournamentRegistration;

  it.each([
    ['completed', true, true],
    ['completed', false, true],
    ['cancelled', false, false],
    ['in_progress', true, false],
    ['in_progress', false, true],
  ] as const)('상태 %s·내 신청 %s → 모바일 안내 %s', (status, hasActiveRegistration, shown) => {
    const tournament = league(status);
    expect(showsNextLeagueInvite(tournament, hasActiveRegistration, 'not_open')).toBe(shown);
  });

  it('대조군: 정규 대회는 다음 리그 안내를 띄우지 않는다', () => {
    expect(showsNextLeagueInvite(makeTournament({ id: 't-1', status: 'completed', format: 'knockout' }), false, null)).toBe(false);
  });

  it.each(['owner', 'manager'])('끝난 리그의 확정 팀 %s에게 모바일·데스크톱 재참가를 안내한다', (role) => {
    myTeamsMock.mockReturnValue({ data: [{ teamId: 'team-a', role }], isError: false });
    render(<ApplyCTA tournament={league('completed')} myRegistration={registration('confirmed')} />);
    expect(screen.getByTestId('next-league-invite-mobile')).toHaveTextContent('재참가 팀 team-a');
    render(<TournamentDetailView tournament={league('in_progress')} myRegistration={registration('confirmed')} />);
    expect(screen.getByTestId('next-league-invite-sidebar')).toHaveTextContent('재참가 팀 team-a');
  });

  // 2026-11-04 알파 QA: 끝난 리그의 데스크톱 우측 레일(최종 결과)에 다음 시즌 입구가 없었다 — 모바일에만 보였다.
  it('끝난 리그는 데스크톱 우측 레일에도 다음 시즌 입구를 둔다', () => {
    myTeamsMock.mockReturnValue({ data: [{ teamId: 'team-a', role: 'owner' }], isError: false });
    render(<TournamentDetailView tournament={league('completed')} myRegistration={registration('confirmed')} />);
    expect(screen.getByTestId('next-league-invite-sidebar')).toHaveTextContent('재참가 팀 team-a');
  });

  it.each(['confirmed', 'draft', 'awaiting_payment'] as const)(
    'PR 통합 회귀: 최근 신청(%s)이 다른 팀이어도 운영 중인 확정 팀의 재참가를 안내한다', (status) => {
      const latest = { ...registration(status), id: 'reg-b', teamId: 'team-b' };
      const registrations = [latest, registration('confirmed')];
      myTeamsMock.mockReturnValue({
        data: [{ teamId: 'team-b', role: 'member' }, { teamId: 'team-a', role: 'manager' }], isError: false,
      });
      render(<ApplyCTA tournament={league('completed')} myRegistration={latest} myRegistrations={registrations} />);
      render(<TournamentDetailView tournament={league('in_progress')} myRegistration={latest} myRegistrations={registrations} />);
      expect(screen.getByTestId('next-league-invite-mobile')).toHaveTextContent('재참가 팀 team-a');
      expect(screen.getByTestId('next-league-invite-sidebar')).toHaveTextContent('재참가 팀 team-a');
    },
  );

  it.each(['member', 'other-team', 'loading', 'error'])('%s이면 두 화면에서 특정 팀의 재참가를 안내하지 않는다', (state) => {
    const data = state === 'loading' ? undefined
      : [{ teamId: state === 'other-team' ? 'team-b' : 'team-a', role: state === 'member' ? 'member' : 'owner' }];
    myTeamsMock.mockReturnValue({ data, isError: state === 'error' });
    render(<ApplyCTA tournament={league('completed')} myRegistration={registration('confirmed')} />);
    render(<TournamentDetailView tournament={league('in_progress')} myRegistration={registration('confirmed')} />);
    expect(screen.getByTestId('next-league-invite-mobile')).toHaveTextContent('재참가 팀 없음');
    expect(screen.getByTestId('next-league-invite-sidebar')).toHaveTextContent('재참가 팀 없음');
  });

  it('확정되지 않은 신청이면 재참가 팀으로 보지 않는다', () => {
    render(<ApplyCTA tournament={league('completed')} myRegistration={registration('awaiting_payment')} />);
    expect(screen.getByTestId('next-league-invite-mobile')).toHaveTextContent('재참가 팀 없음');
  });

  it('다른 팀의 확정 신청이 있어도 운영 중인 팀이 미확정이면 재참가 대상으로 고르지 않는다', () => {
    const latest = { ...registration('confirmed'), teamId: 'team-b' };
    myTeamsMock.mockReturnValue({ data: [{ teamId: 'team-a', role: 'owner' }, { teamId: 'team-b', role: 'member' }], isError: false });
    render(<ApplyCTA tournament={league('completed')} myRegistration={latest} myRegistrations={[latest, registration('draft')]} />);
    expect(screen.getByTestId('next-league-invite-mobile')).toHaveTextContent('재참가 팀 없음');
  });

  // 2026-11-06 사용자 선택: 이전 시즌은 제목 아래 작은 링크가 아니라 다음 시즌 입구와 같은 자리(데스크톱 레일·모바일 본문 카드)에 둔다.
  it.each(['open', 'completed'] as const)('%s 리그에 이전 시즌이 있으면 레일과 모바일 카드에 이전 시즌 보기를 둔다', (status) => {
    render(<TournamentDetailView tournament={league(status, { previousSeason: { leagueId: 'league-0', title: '가을 리그' } })} myRegistration={null} />);
    const links = screen.getAllByRole('link', { name: '이전 시즌 보기' });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toHaveAttribute('href', '/tournaments/league-0');
    expect(screen.getAllByText('가을 리그').length).toBeGreaterThan(0);
    expect(screen.queryByText(/지난 시즌 ·/)).not.toBeInTheDocument();
  });

  it('대조군: 이전 시즌이 없으면 이전 시즌 보기도 없다', () => {
    render(<TournamentDetailView tournament={league('open')} myRegistration={null} />);
    expect(screen.queryByRole('link', { name: '이전 시즌 보기' })).not.toBeInTheDocument();
  });
});

describe('참가팀 상세 우측 정보와 반응형 참가 카드', () => {
  afterEach(() => vi.unstubAllGlobals());

  function viewport(desktop: boolean) {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: desktop && query === '(min-width: 1024px)', media: query,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
  }
  const registration = { id: 'reg-1', teamId: 'team-a', status: 'confirmed' } as V1TournamentRegistration;
  const entry = <section aria-label="우리 팀 참가"><a href="/tournaments/t-sidebar/registrations/reg-1/roster">참가 명단 보기</a></section>;
  const league = (overrides: Partial<V1TournamentDetail> = {}) => makeTournament({
    id: 't-sidebar', status: 'closed', format: 'league', kind: 'regular_league',
    // 유료 리그 — 무료 대회는 입금·환불 항목이 빠진다(MD-QA #170, tournament-detail-page-client.test 가 본다).
    maxTeams: null, announcements: [], refundPolicyText: null, entryFee: 20000, ...overrides,
  });

  it.each(['open', 'closed', 'in_progress'] as const)('%s 참가 리그에 공지·환불 정책·정원이 없어도 우측 안내와 참가 명단 링크가 남는다', (status) => {
    viewport(true);
    const { container } = render(<TournamentDetailView tournament={league({ status })} myRegistration={registration} entrySection={entry} />);
    const aside = container.querySelector('.tm-tournament-detail-aside') as HTMLElement;
    const notice = within(aside).getByRole('region', { name: '참가 전 꼭 확인해 주세요' });
    expect(aside).not.toBeNull();
    for (const label of ['신청 확정', '환불 불가', '주최 취소', '노쇼 실격', '허위 정보', '본인 확인', '부상 책임', '현장 촬영']) {
      expect(within(notice).getByText(label)).toBeInTheDocument();
    }
    expect(within(aside).getByRole('link', { name: '참가 명단 보기' })).toHaveAttribute('href', '/tournaments/t-sidebar/registrations/reg-1/roster');
    expect(screen.getAllByRole('region', { name: '우리 팀 참가' })).toHaveLength(1);
    expect(screen.getByRole('region', { name: '대회 기본 정보' })).not.toContainElement(screen.getByRole('region', { name: '우리 팀 참가' }));
  });

  it('모바일에서는 참가 카드를 제목 아래에 한 번만 표시한다', () => {
    viewport(false);
    render(<TournamentDetailView tournament={league()} myRegistration={registration} entrySection={entry} />);
    const card = screen.getByRole('region', { name: '우리 팀 참가' });
    expect(screen.getByRole('region', { name: '대회 기본 정보' })).toContainElement(card);
    expect(screen.getAllByRole('link', { name: '참가 명단 보기' })).toHaveLength(1);
  });

  it('커스텀 환불 정책과 모순되는 기본 문구를 오른쪽에도 표시하지 않는다', () => {
    viewport(true);
    const { container } = render(<TournamentDetailView tournament={league({ refundPolicyText: '개막 7일 전까지 전액 환불' })} myRegistration={registration} entrySection={entry} />);
    const notice = within(container.querySelector('.tm-tournament-detail-aside') as HTMLElement).getByRole('region', { name: '참가 전 꼭 확인해 주세요' });
    expect(within(notice).queryByText('환불 불가')).not.toBeInTheDocument();
    expect(within(notice).getByText('본인 확인')).toBeInTheDocument();
    expect(screen.getByText('개막 7일 전까지 전액 환불')).toBeInTheDocument();
  });

  it('종료 대회는 기존 본문의 참가 카드와 유의사항 아코디언을 유지한다', () => {
    viewport(true);
    render(<TournamentDetailView tournament={league({ status: 'completed' })} myRegistration={registration} entrySection={entry} />);
    expect(screen.getByRole('region', { name: '대회 기본 정보' })).toContainElement(screen.getByRole('region', { name: '우리 팀 참가' }));
    expect(screen.queryByRole('region', { name: '참가 전 꼭 확인해 주세요' })).not.toBeInTheDocument();
  });
});

describe('다른 팀으로 신청하기', () => {
  const registration = { id: 'reg-a', teamId: 'team-a', status: 'confirmed' } as V1TournamentRegistration;
  function arrange(condition = 'available') {
    const data = [{ teamId: 'team-a', role: 'owner', sport: { sportId: 'sport-futsal' } }];
    if (condition !== 'single') data.push({ teamId: 'team-b', role: condition === 'member' ? 'member' : 'owner', sport: { sportId: condition === 'sport' ? 'basketball' : 'sport-futsal' } });
    myTeamsMock.mockReturnValue({ data: data as never, isError: condition === 'error' });
    const tournament = makeTournament({ id: 't-other', status: 'open', format: 'knockout', teamCount: 8, confirmedCount: 1 });
    if (condition === 'closed') tournament.status = 'completed';
    if (condition === 'deadline') tournament.registrationDeadlineAt = '2020-01-01T00:00:00Z';
    if (condition === 'full') tournament.confirmedCount = 8;
    const registrations = condition === 'registered' ? [registration, { ...registration, id: 'reg-b', teamId: 'team-b' }] : [registration];
    render(<OtherTeamApplicationLink tournament={tournament} registrations={registrations} />);
  }
  it('미신청 운영 팀이 있으면 팀별 신청 목록으로 연결한다', () => {
    arrange();
    expect(screen.getByRole('link', { name: '다른 팀으로 신청하기' })).toHaveAttribute('href', '/tournaments/t-other/my');
  });
  it.each(['single', 'member', 'sport', 'registered', 'closed', 'deadline', 'full', 'error'])('%s 상태에서는 표시하지 않는다', (condition) => {
    arrange(condition);
    expect(screen.queryByRole('link', { name: '다른 팀으로 신청하기' })).not.toBeInTheDocument();
  });
});

/**
 * 「전체 화면 보기」 입구 — 기존 진행 입구(진행 중인 대회·리그 보기 / 일정 보기)의 문구·목적지는 그대로 두고 그 바로 아래에만 붙는다.
 * jsdom 은 CSS 를 적용하지 않아 모바일 묶음과 데스크톱 진행 칸이 함께 그려진다.
 */
describe('공개 상세 — 전체 화면 보기 입구 자리', () => {
  afterEach(() => vi.useRealTimers());

  const NOW = new Date('2026-10-19T03:00:00Z'); // 한국 시각 10월 19일 12:00
  const leagueAt = (startAt: string) => makeTournament({
    id: 'league-sb', status: 'in_progress', format: 'group_knockout', kind: 'regular_league',
    leagueFixtures: [{ teamMatchId: 'm1', title: '3주차', homeTeamId: 'a', awayTeamId: 'b', startAt, status: 'matched', placeName: '구장' }],
  });
  const tournamentWith = (status: V1TournamentStatus) => makeTournament({
    id: 't-sb', status, format: 'knockout', fixtures: [makeDetailFixture({ id: 'fx-sb' })],
  });
  const entryButtons = () => screen.queryAllByRole('button', { name: /전체 화면 보기/ });
  const mobileEntry = (container: HTMLElement) => container.querySelector('.tm-tournament-detail-entry') as HTMLElement;
  const rail = (name: string) => screen.getByRole('complementary', { name });

  it('리그 진행 중(경기 없는 날): 모바일 묶음에서 일정 보기 바로 다음 형제로 붙고 일정 보기는 그대로다', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const { container } = render(<TournamentDetailView tournament={leagueAt('2026-10-26T05:00:00Z')} myRegistration={null} />);
    const entry = mobileEntry(container);
    expect(entry.children[0]).toHaveAttribute('aria-label', '일정 보기');
    expect(entry.children[0]).toHaveAttribute('href', '/tournaments/league-sb/bracket');
    expect(entry.children[1]).toBe(within(entry).getByRole('button', { name: /전체 화면 보기/ }));
    expect(entry.children).toHaveLength(2);
  });

  it('리그 경기 당일(LIVE): 모바일은 진행 중인 리그 보기 아래, 데스크톱은 진행 칸의 LIVE 링크 바로 아래', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const { container } = render(<TournamentDetailView tournament={leagueAt('2026-10-19T05:00:00Z')} myRegistration={null} />);
    const entry = mobileEntry(container);
    expect(entry.children[0]).toHaveAttribute('aria-label', '진행 중인 리그 보기');
    expect(entry.children[1]).toBe(within(entry).getByRole('button', { name: /전체 화면 보기/ }));

    const link = within(rail('리그 진행 상태')).getByRole('link', { name: '진행 중인 리그 보기' });
    expect(link).toHaveAttribute('href', '/tournaments/league-sb/bracket');
    expect(link.nextElementSibling).toBe(within(rail('리그 진행 상태')).getByRole('button', { name: /전체 화면 보기/ }));
    expect(entryButtons()).toHaveLength(2);
  });

  it('리그 데스크톱(경기 없는 날): 진행 칸의 일정 보기 링크 바로 아래', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    render(<TournamentDetailView tournament={leagueAt('2026-10-26T05:00:00Z')} myRegistration={null} />);
    const link = within(rail('리그 진행 상태')).getByRole('link', { name: '일정 보기' });
    expect(link.nextElementSibling).toBe(within(rail('리그 진행 상태')).getByRole('button', { name: /전체 화면 보기/ }));
  });

  it.each([
    ['in_progress', '대회 진행 상태', '진행 중인 대회 보기'],
    ['closed', '대진표·일정', '대진표 · 일정 보기'],
  ] as const)('대회 %s: 모바일 묶음과 데스크톱 진행 칸에서 기존 입구 바로 아래', (status, railName, label) => {
    const { container } = render(<TournamentDetailView tournament={tournamentWith(status)} myRegistration={null} />);
    const entry = mobileEntry(container);
    expect(entry.children[0]).toHaveAttribute('aria-label', label);
    expect(entry.children[1]).toBe(within(entry).getByRole('button', { name: /전체 화면 보기/ }));

    const desktop = rail(railName);
    const link = desktop.querySelector('a[href="/tournaments/t-sb/bracket"]') as HTMLElement;
    expect(link.nextElementSibling).toBe(within(desktop).getByRole('button', { name: /전체 화면 보기/ }));
  });

  it('고르기 창은 묶음 밖(body)에 뜬다 — 고정 묶음의 쌓임 맥락에 갇히지 않는다', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    // 구장 목록을 받는 요청은 이 시험의 관심사가 아니다 — 끝나지 않는 요청으로 둔다(브라우저 API 대역).
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    try {
      const { container } = render(<TournamentDetailView tournament={leagueAt('2026-10-26T05:00:00Z')} myRegistration={null} />);
      const entry = mobileEntry(container);
      fireEvent.click(within(entry).getByRole('button', { name: /전체 화면 보기/ }));

      const dialog = screen.getByRole('dialog', { name: '전체 화면 보기' });
      expect(entry.contains(dialog)).toBe(false);
      expect(rail('리그 진행 상태').contains(dialog)).toBe(false);
      expect(container.contains(dialog)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('모집 중에는 어디에도 없다 — 리그 신청 칸 안에도, 대회에도', () => {
    const { unmount } = render(<TournamentDetailView tournament={makeTournament({ id: 'league-open', status: 'open', format: 'group_knockout', kind: 'regular_league', leagueFixtures: leagueAt('2026-10-26T05:00:00Z').leagueFixtures })} myRegistration={null} />);
    expect(rail('리그 참가 신청')).toBeInTheDocument();
    expect(entryButtons()).toHaveLength(0);
    unmount();

    render(<TournamentDetailView tournament={tournamentWith('open')} myRegistration={null} />);
    expect(entryButtons()).toHaveLength(0);
  });

  it.each(['completed', 'draft', 'cancelled'] as const)('대회 %s 상세에는 없다', (status) => {
    render(<TournamentDetailView tournament={tournamentWith(status)} myRegistration={null} />);
    expect(entryButtons()).toHaveLength(0);
  });

  it('대조군: 예정 시각이 있는 대진이 없는 진행 중 대회에는 입구가 없고 기존 입구만 남는다', () => {
    render(<TournamentDetailView tournament={makeTournament({ id: 't-empty', status: 'in_progress', format: 'knockout' })} myRegistration={null} />);
    expect(entryButtons()).toHaveLength(0);
    expect(screen.getAllByText('진행 중인 대회 보기')).toHaveLength(2);
  });
});
