import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { useShellOverrideForRoute } from '@/components/v1-ui/shell-override';
import type { V1MyTeam, V1TournamentDetail, V1TournamentRegistration } from '@/types/api';
import { MyRegistrationPageClient } from './my-registration-client';

const myRegistrationApiMocks = vi.hoisted(() => ({
  useV1Tournament: vi.fn(),
  useV1MyRegistrations: vi.fn(),
  useV1TournamentPlayers: vi.fn(),
  useV1CancelRegistrationRequest: vi.fn(),
  useV1WithdrawCancelRegistrationRequest: vi.fn(),
  useV1Team: vi.fn(),
  useV1MyTeams: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  ...myRegistrationApiMocks,
}));

// `?reg=` 유무로 셸 backHref가 갈리는 테스트를 위해 가변 변수로 뺀다 —
// admin/content/page.test.tsx / apply 쪽 테스트와 동일 관례.
let searchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  usePathname: () => '/tournaments/tournament-1/my',
  useSearchParams: () => searchParams,
}));

// useShellOverride가 레이아웃 이펙트에서 모듈 스코프 store에 게시한 값을 읽어 화면에 텍스트로
// 노출한다 — app-shell-frame.test.tsx가 이미 검증한 AppShellFrame 배선은 다시 세우지 않고,
// 이 컴포넌트가 실제로 어떤 backHref 값을 미는지만 검증한다.
function BackHrefProbe() {
  const { backHref } = useShellOverrideForRoute('/tournaments/tournament-1/my');
  return <div data-testid="probe-backhref">{backHref ?? '(table-default)'}</div>;
}

function render(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function makeTournament(overrides: Partial<V1TournamentDetail> = {}): V1TournamentDetail {
  return {
    id: 'tournament-1',
    sportId: 'sport-futsal',
    sport: { code: 'futsal', name: '풋살' },
    title: '테스트 대회',
    status: 'open',
    format: 'knockout',
    kind: 'regular_tournament',
    registrationDeadlineAt: null,
    rosterDeadlineAt: null,
    bracketPublishedAt: null,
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

function makeTeam(overrides: Partial<V1MyTeam> = {}): V1MyTeam {
  return {
    teamId: 'team-1',
    membershipId: 'membership-1',
    name: '성수 풋살 크루',
    role: 'owner',
    status: 'active',
    logoUrl: null,
    sport: { sportId: 'sport-futsal', name: '풋살' },
    region: { regionId: 'region-seoul', name: '서울', parentName: null },
    memberCount: 12,
    canManage: true,
    canCreateTeamMatch: true,
    detailRoute: '/teams/team-1',
    manageRoute: '/teams/team-1/members',
    ...overrides,
  };
}

function makeRegistration(overrides: Partial<V1TournamentRegistration> = {}): V1TournamentRegistration {
  return {
    id: 'registration-1',
    tournamentId: 'tournament-1',
    teamId: 'team-1',
    teamName: '성수 풋살 크루',
    appliedByUserId: 'user-1',
    status: 'confirmed',
    depositorName: '홍길동',
    agreedRules: true,
    agreedPrivacy: true,
    agreedRefund: true,
    agreedMediaConsent: false,
    confirmedAt: '2026-07-01T00:00:00.000Z',
    rosterLockedAt: null,
    rosterDeadlineOverrideAt: null,
    cancelRequestedAt: null,
    cancelReason: null,
    adminCancelReason: null,
    cancelOutcome: null,
    playerCount: 0,
    payment: null,
    paymentInstructions: null,
    createdAt: '2026-06-30T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    ...overrides,
  };
}

// route-chrome 테이블(fragments/tournaments-extra.ts)의 backHref는 이 라우트에서 항상
// '/tournaments/tournament-1'(대회 상세) 고정값이다 — `?reg=`로 특정 신청 상세
// (RegistrationDetailView)를 보는 중일 때는 셸 topbar 뒤로가기가 같은 라우트의 목록
// (쿼리 없는 /tournaments/tournament-1/my)으로 가야 한다. 이 분기가 깨지면(예: reg 유무를
// 읽지 않게 되면) 아래 두 단언 중 하나가 red가 된다.
describe('MyRegistrationPageClient — 셸 backHref override', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParams = new URLSearchParams();

    myRegistrationApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament(), isLoading: false });
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({ data: { items: [makeTeam()] }, isLoading: false });
    myRegistrationApiMocks.useV1TournamentPlayers.mockReturnValue({ data: { players: [], belowMinimum: false } });
    myRegistrationApiMocks.useV1CancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1WithdrawCancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1Team.mockReturnValue({ data: undefined });
  });

  it.each(['regular_league', 'regular_tournament'] as const)('MD-QA #198: %s의 빈 명단은 참가 확정의 차단 조건으로 안내하지 않는다', kind => {
    searchParams = new URLSearchParams('reg=registration-1');
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament({ kind }), isLoading: false });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({ data: [makeRegistration({ status: 'submitted', confirmedAt: null })], isLoading: false, isError: false });
    myRegistrationApiMocks.useV1TournamentPlayers.mockReturnValue({ data: { players: [], belowMinimum: true } });
    render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    expect(screen.queryByText('최소 인원을 채워야 참가 확정이 가능해요.')).not.toBeInTheDocument();
    expect(screen.getByText(/참가 확정 여부와 별개로/)).toHaveTextContent('최소 5명');
  });

  it.each([
    ['submitted', false], ['cancelled', true], ['cancel_requested', true],
  ] as const)('MD-QA #198: %s·최소 미달 %s에서 불필요한 명단 안내를 숨긴다', (status, belowMinimum) => {
    searchParams = new URLSearchParams('reg=registration-1');
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({ data: [makeRegistration({ status, confirmedAt: null })], isLoading: false, isError: false });
    myRegistrationApiMocks.useV1TournamentPlayers.mockReturnValue({ data: { players: [], belowMinimum } });
    render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    expect(screen.queryByText(/참가 확정 여부와 별개로/)).not.toBeInTheDocument();
  });

  // 페이지를 먼저 완전히 커밋시켜 레이아웃 이펙트가 store에 게시하게 한 뒤 Probe를 별도로
  // 마운트한다 — Probe가 첫 렌더에서 바로 최신 값을 읽는다.
  it('참가비가 없는 대회의 목록 카드에는 결제 문구가 하나도 없다', () => {
    // 무료 대회인데 카드 메타가 "무료 · 결제 완료" 로 나왔다 — 내지도 않은 돈이 "완료" 됐다는
    // 말이라 참가자에게 의미가 없다(2026-09-04, 결함 #6 후속). 참가 확정 여부는 상태 배지가 말한다.
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration({
        payment: { method: 'bank_transfer', status: 'paid', amount: 0, paidAt: '2026-09-04T00:00:00.000Z' },
      })],
      isLoading: false,
      isError: false,
      error: null,
    });

    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    const text = container.textContent ?? '';
    for (const word of ['결제', '계좌이체', '카드 · 간편결제', '입금']) {
      expect(text).not.toContain(word);
    }
  });

  it.each([0, 80000])('현재 참가비가 %i원이어도 신청 행마다 자기 금액대로 결제 메타를 그린다', (currentFee) => {
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ entryFee: currentFee }),
      isLoading: false,
    });
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({
      data: { items: [makeTeam(), makeTeam({ teamId: 'team-2', membershipId: 'membership-2', name: '송파 풋살 크루' })] },
      isLoading: false,
    });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [
        makeRegistration({
          id: 'registration-paid',
          playerCount: 7,
          payment: { method: 'bank_transfer', status: 'paid', amount: 70000, paidAt: '2026-09-04T00:00:00.000Z' },
        }),
        makeRegistration({
          id: 'registration-free',
          teamId: 'team-2',
          teamName: '송파 풋살 크루',
          playerCount: 9,
          payment: { method: 'bank_transfer', status: 'paid', amount: 0, paidAt: '2026-09-04T00:00:00.000Z' },
        }),
      ],
      isLoading: false,
      isError: false,
      error: null,
    });

    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    const text = container.textContent ?? '';
    expect(text).toContain('선수 7명 · 계좌이체 · 결제 완료');
    expect(text).toContain('선수 9명');
    expect(text).not.toContain('선수 9명 ·');
  });

  it('참가비를 바꾼 뒤에도 신청 상세는 신청 당시 금액을 보인다 (같은 금액이면 그대로)', () => {
    searchParams = new URLSearchParams('reg=registration-1');
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ entryFee: 80000 }),
      isLoading: false,
    });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration({
        payment: { method: 'bank_transfer', status: 'paid', amount: 70000, paidAt: '2026-09-04T00:00:00.000Z' },
      })],
      isLoading: false,
      isError: false,
      error: null,
    });

    const changed = render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    expect(changed.container.textContent).toContain('70,000원');
    expect(changed.container.textContent).not.toContain('80,000원');
    changed.unmount();

    myRegistrationApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ entryFee: 70000 }),
      isLoading: false,
    });
    const same = render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    expect(same.container.textContent).toContain('70,000원');
  });

  it('정규 리그 신청 허브에는 거울 teamCount 정원 요약을 표시하지 않는다', () => {
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ kind: 'regular_league', status: 'in_progress', registrationDeadlineAt: '2099-08-10T14:59:00.000Z', teamCount: 8, confirmedCount: 2, pendingPaymentCount: 1 }),
      isLoading: false,
    });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({ data: [], isLoading: false, isError: false, error: null });
    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    expect(container.textContent).not.toContain('정원');
    expect(container.textContent).not.toContain('더 신청할 수 있어요');
  });

  it('신청 허브 제목은 리그면 "팀별 리그 참가", 대회면 "팀별 대회 신청"이다', () => {
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({ data: [], isLoading: false, isError: false, error: null });
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ kind: 'regular_league', status: 'in_progress' }),
      isLoading: false,
    });
    const league = render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    expect(league.getByText('팀별 리그 참가')).toBeInTheDocument();
    expect(league.queryByText('팀별 대회 신청')).toBeNull();
    league.unmount();

    myRegistrationApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament(), isLoading: false });
    const tournament = render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    expect(tournament.getByText('팀별 대회 신청')).toBeInTheDocument();
    expect(tournament.queryByText('팀별 리그 참가')).toBeNull();
  });

  it('참가비가 있는 대회의 목록 카드에는 결제 수단·상태가 그대로 나온다 (위 부재 단언이 공허하지 않음을 증명)', () => {
    // 부재 단언만 있으면 "카드가 아예 안 그려져도" 통과한다. 같은 렌더 경로에서 유료일 때는
    // 그 문자열들이 **실제로 나타나는지**를 함께 못 박는다.
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ entryFee: 20000 }),
      isLoading: false,
    });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration({
        payment: { method: 'bank_transfer', status: 'paid', amount: 20000, paidAt: '2026-09-04T00:00:00.000Z' },
      })],
      isLoading: false,
      isError: false,
      error: null,
    });

    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    const text = container.textContent ?? '';
    expect(text).toContain('계좌이체');
    expect(text).toContain('결제 완료');
  });

  it('`?reg=` 없이 진입하면(목록 뷰) override를 밀어넣지 않아 테이블 기본값(대회 상세)이 유지된다', () => {
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration()],
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    const probe = render(<BackHrefProbe />);

    expect(probe.getByTestId('probe-backhref')).toHaveTextContent('(table-default)');
  });

  it('`?reg=X`로 진입하면(신청 상세 뷰) backHref override가 쿼리 없는 목록 뷰를 가리킨다', () => {
    searchParams = new URLSearchParams('reg=registration-1');
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration()],
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    const probe = render(<BackHrefProbe />);

    expect(probe.getByTestId('probe-backhref')).toHaveTextContent('/tournaments/tournament-1/my');
  });

  it('`?reg=`가 존재하지 않는 신청을 가리키면(만료/오타) 목록 뷰로 폴백하고 backHref도 테이블 기본값으로 유지된다', () => {
    searchParams = new URLSearchParams('reg=does-not-exist');
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration()],
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    const probe = render(<BackHrefProbe />);

    expect(probe.getByTestId('probe-backhref')).toHaveTextContent('(table-default)');
  });
});

/**
 * **#4 후속 — "수정 가능" 배지 오표시.**
 *
 * 이 카드는 잠금·신청상태만 보고 배지를 정했는데, 실제 명단 화면은 **대회 상태(완료·취소)와
 * 명단 제출 마감**도 본다. 그래서 마감이 지난 명단에 카드가 **초록 "수정 가능"** 을 달아
 * 두고, 눌러 들어가면 "제출 마감" 이라 아무것도 못 고치는 상태가 났다.
 * 두 화면이 **같은 헬퍼**(`isTournamentRosterMutable` · `getRosterDeadlineState`)를 쓰게 했다.
 */
describe('MyRegistrationPageClient — 명단 수정 가능 배지', () => {
  beforeEach(() => {
    searchParams = new URLSearchParams('reg=registration-1');
  });

  function arrange(tournament: Partial<V1TournamentDetail>, registration: Partial<V1TournamentRegistration> = {}) {
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament(tournament),
      isLoading: false,
    });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration({ status: 'confirmed', ...registration })],
      isLoading: false,
      isError: false,
      error: null,
    });
  }

  it('명단 제출 마감이 지났으면 "수정 가능" 이라고 하지 않는다', () => {
    arrange({ rosterDeadlineAt: '2020-01-01T00:00:00.000Z' });

    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(container.textContent).toContain('제출 마감');
    expect(container.textContent).not.toContain('수정 가능');
    // **한 줄 안에서 두 말이 갈리지 않게** 표시 텍스트도 같은 조건을 쓴다 — 예전엔 이
    // 문구만 잠금 여부를 봐서, 마감이 지났는데 "등록 완료" 라고 적혀 있었다(Copilot 지적).
    expect(container.textContent).toContain('· 마감');
    expect(container.textContent).not.toContain('등록 완료');
    // **배지만 고치면 반쪽이다.** 편집 링크가 남아 있으면 눌러 들어가서 서버 409 를 만난다 —
    // 배지가 "못 고친다" 고 말하는데 버튼은 열려 있는 상태가 그 자체로 결함이다.
    expect(screen.queryByRole('link', { name: '참가 선수 관리' })).not.toBeInTheDocument();
  });

  it('어드민이 마감 예외를 줬으면 다시 "수정 가능" 이다 — 예외를 무시하면 안 된다', () => {
    arrange(
      { rosterDeadlineAt: '2020-01-01T00:00:00.000Z' },
      { rosterDeadlineOverrideAt: '2020-01-02T00:00:00.000Z' },
    );

    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(container.textContent).toContain('수정 가능');
    // 예외를 줬으면 **링크도 열려 있어야** 한다 — 배지만 되살리면 고칠 방법이 없다.
    expect(screen.getAllByRole('link', { name: '참가 선수 관리' }).length).toBeGreaterThan(0);
  });

  it('대회가 끝났으면 "수정 불가" 다', () => {
    arrange({ status: 'completed', rosterDeadlineAt: null });

    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(container.textContent).toContain('수정 불가');
    expect(container.textContent).not.toContain('수정 가능');
    expect(screen.queryByRole('link', { name: '참가 선수 관리' })).not.toBeInTheDocument();
  });

  it('마감 전이고 대회도 진행 중이면 그대로 "수정 가능" 이다 (회귀 방지)', () => {
    arrange({ rosterDeadlineAt: '2099-01-01T00:00:00.000Z' });

    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(container.textContent).toContain('수정 가능');
  });

  // 서버는 초안 정규 리그의 명단 수정을 허용한다. 이 카드가 판정에 `kind` 를 안 넘겨
  // 초안 리그를 "마감 · 수정 불가" 로 보여 줬다(사용자 제보 "참가 확정 뒤 명단 수정이 안 된다").
  it('초안 정규 리그는 "수정 가능" 이고 수정 링크가 열려 있다', () => {
    arrange({ kind: 'regular_league', status: 'draft' });

    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(container.textContent).toContain('수정 가능');
    expect(container.textContent).not.toContain('수정 불가');
    expect(container.textContent).not.toContain('· 마감');
    expect(screen.getAllByRole('link', { name: '참가 선수 관리' }).length).toBeGreaterThan(0);
  });

  it.each([
    ['초안 대회', { kind: 'regular_tournament', status: 'draft' }],
    ['종료 리그', { kind: 'regular_league', status: 'completed' }],
  ] as const)('대조군: %s는 "수정 불가" 다', (_label, tournament) => {
    arrange(tournament);

    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(container.textContent).toContain('수정 불가');
    expect(screen.queryByRole('link', { name: '참가 선수 관리' })).not.toBeInTheDocument();
  });

  // 링크 글자가 잠금만 봐서, 마감이 지났거나 대회가 끝나 못 고치는데도 "선수 수정"(지금은 "참가 선수 관리") 이라고 썼다.
  it.each([
    ['명단 제출 마감 경과', { rosterDeadlineAt: '2020-01-01T00:00:00.000Z' }],
    ['종료 리그', { kind: 'regular_league', status: 'completed' }],
  ] as const)('못 고치는 명단(%s)의 링크는 읽기 전용 글자를 쓴다', (_label, tournament) => {
    arrange(tournament);

    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    const link = screen.getByRole('link', { name: '참가 선수 보기' });
    expect(link).toHaveTextContent('참가 선수 보기');
    expect(container.textContent).not.toContain('참가 선수 관리');
  });

  it('대조군: 고칠 수 있는 명단의 링크는 그대로 "참가 선수 관리" 다', () => {
    arrange({ kind: 'regular_league', status: 'draft' });

    render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    for (const link of screen.getAllByRole('link', { name: '참가 선수 관리' })) {
      expect(link).toHaveTextContent('참가 선수 관리');
    }
  });
});

describe('MyRegistrationPageClient — 어드민이 처리한 취소', () => {
  beforeEach(() => {
    searchParams = new URLSearchParams('reg=registration-1');
  });

  function arrange(registration: Partial<V1TournamentRegistration>) {
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament({}), isLoading: false });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration(registration)],
      isLoading: false,
      isError: false,
      error: null,
    });
  }

  it('팀이 남긴 취소 사유와 운영진 사유를 따로 보여 주고 승인된 취소임을 말한다', () => {
    arrange({
      status: 'cancelled',
      cancelRequestedAt: '2026-10-10T00:00:00.000Z',
      cancelReason: '선수 부족으로 불참',
      adminCancelReason: '환불 안내함',
      cancelOutcome: 'approved',
    });
    render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(screen.getByText('선수 부족으로 불참')).toBeInTheDocument();
    expect(screen.getByText('환불 안내함')).toBeInTheDocument();
    expect(screen.getByText('운영진 사유')).toBeInTheDocument();
    expect(screen.getAllByText('취소 승인됨').length).toBeGreaterThan(0);
  });

  it('`?reg=` 없는 목록 뷰의 배지도 처리 결과를 말한다', () => {
    searchParams = new URLSearchParams('');
    arrange({ status: 'cancelled', adminCancelReason: '자격 미달', cancelOutcome: 'rejected' });
    render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(screen.getByText('거부됨')).toBeInTheDocument();
    expect(screen.queryByText('취소')).not.toBeInTheDocument();
  });

  it('대조군: 어드민이 처리하지 않은 취소는 목록에서도 그냥 "취소" 다', () => {
    searchParams = new URLSearchParams('');
    arrange({ status: 'cancelled', cancelOutcome: null });
    render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(screen.getByText('취소')).toBeInTheDocument();
    expect(screen.queryByText('거부됨')).not.toBeInTheDocument();
  });

  it('운영자가 거부한 신청은 "거부됨" 이다', () => {
    arrange({ status: 'cancelled', adminCancelReason: '자격 미달', cancelOutcome: 'rejected' });
    render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(screen.getAllByText('거부됨').length).toBeGreaterThan(0);
    expect(screen.queryByText('취소 승인됨')).not.toBeInTheDocument();
  });
});

/** W8-V2 — 종료된 리그의 "내 신청"에 [참가 취소 요청]이 남아 있었다. 서버도 409 `TOURNAMENT_ENDED` 로 막는다. */
describe('MyRegistrationPageClient — 참가 취소 요청 버튼', () => {
  beforeEach(() => {
    searchParams = new URLSearchParams('reg=registration-1');
  });

  function arrange(tournament: Partial<V1TournamentDetail>) {
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament(tournament), isLoading: false });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration({ status: 'confirmed' })],
      isLoading: false,
      isError: false,
      error: null,
    });
  }

  it.each([
    ['진행 중 대회', { status: 'in_progress' }],
    ['진행 중 리그', { kind: 'regular_league', status: 'in_progress' }],
  ] as const)('대조군: %s에서는 보인다', (_label, tournament) => {
    arrange(tournament);
    render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    expect(screen.getAllByRole('button', { name: '참가 취소 요청' }).length).toBeGreaterThan(0);
  });

  it.each([
    ['종료 대회', { status: 'completed' }],
    ['취소된 대회', { status: 'cancelled' }],
    ['종료 리그', { kind: 'regular_league', status: 'completed' }],
  ] as const)('%s에서는 숨긴다', (_label, tournament) => {
    arrange(tournament);
    render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    expect(screen.queryByRole('button', { name: '참가 취소 요청' })).not.toBeInTheDocument();
  });
});

/**
 * W7-V1 — 멤버가 연 "내 신청" 패스 카드는 열린 명단을 "10명 · 마감" 이라 했고, 같은 화면 레일은 "수정 가능" 이었다.
 * 못 고치는 이유가 마감(누구나)인지 권한(멤버만)인지 갈라, 패스 카드와 레일이 한 판정을 본다.
 */
describe('MyRegistrationPageClient — 멤버가 보는 명단 상태', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParams = new URLSearchParams('reg=registration-1');
    myRegistrationApiMocks.useV1TournamentPlayers.mockReturnValue({
      data: { players: Array.from({ length: 10 }, (_, index) => ({ id: `player-${index}` })), belowMinimum: false },
    });
    myRegistrationApiMocks.useV1CancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1WithdrawCancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1Team.mockReturnValue({ data: undefined });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration({ status: 'confirmed' })],
      isLoading: false,
      isError: false,
      error: null,
    });
  });

  function arrange(role: V1MyTeam['role'], tournament: Partial<V1TournamentDetail>) {
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({
      data: { items: [makeTeam({ role, canManage: role !== 'member' })] },
      isLoading: false,
    });
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament(tournament), isLoading: false });
    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    const rail = screen.getByRole('complementary', { name: '신청 요약' });
    return { text: container.textContent ?? '', railText: rail.textContent ?? '' };
  }

  const OPEN_DRAFT_LEAGUE = { kind: 'regular_league', status: 'draft' } as const;

  it('열린 명단을 멤버가 보면 "마감" 이 아니라 등록 수와 [명단 보기] 다', () => {
    const { text, railText } = arrange('member', OPEN_DRAFT_LEAGUE);

    expect(text).toContain('10명 등록 완료');
    expect(text).not.toContain('· 마감');
    expect(screen.getByRole('link', { name: '참가 선수 보기' })).toHaveTextContent('참가 선수 보기');
    expect(screen.queryByRole('link', { name: '참가 선수 관리' })).not.toBeInTheDocument();
    // 레일도 같은 판정 — 멤버에게 "수정 가능" 은 고칠 수 없는 사람에게 고칠 수 있다고 하는 말이다.
    expect(railText).toContain('팀장에게 요청');
    expect(railText).not.toContain('수정 가능');
  });

  it('대조군: 팀장은 같은 명단에서 "수정 가능" 과 [참가 선수 관리] 다', () => {
    const { text, railText } = arrange('owner', OPEN_DRAFT_LEAGUE);

    expect(text).toContain('10명 등록 완료');
    expect(screen.getAllByRole('link', { name: '참가 선수 관리' }).length).toBeGreaterThan(0);
    expect(railText).toContain('수정 가능');
    expect(railText).not.toContain('팀장에게 요청');
  });

  it('대조군: 실제로 마감된 명단은 멤버에게도 "마감" 이고 레일은 마감 사유를 말한다', () => {
    const { text, railText } = arrange('member', { rosterDeadlineAt: '2020-01-01T00:00:00.000Z' });

    expect(text).toContain('10명 · 마감');
    expect(text).not.toContain('등록 완료');
    expect(screen.getByRole('link', { name: '참가 선수 보기' })).toHaveTextContent('참가 선수 보기');
    expect(railText).toContain('제출 마감');
    expect(railText).not.toContain('팀장에게 요청');
  });
});

// 대회 상세·명단·재신청으로 이동하는 CTA 는 출처 꼬리(`?from=`) 없는 주소로 간다 — 돌아오는 길은 앱 기록이 정한다.
describe('MyRegistrationPageClient — 대회 상세·명단·재신청 CTA 는 출처 꼬리가 없다', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({ data: { items: [makeTeam()] }, isLoading: false });
    myRegistrationApiMocks.useV1TournamentPlayers.mockReturnValue({ data: { players: [], belowMinimum: false } });
    myRegistrationApiMocks.useV1CancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1WithdrawCancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1Team.mockReturnValue({ data: undefined });
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament(), isLoading: false });
  });

  // 주소창에 옛 `from` 이 남아 있어도 링크는 그것을 잇지 않는다.
  it('신청 상세의 "대회 상세 보기" 는 상세 경로만 쓴다', () => {
    searchParams = new URLSearchParams({ reg: 'registration-1', from: '/home' });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration()],
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    const links = screen.getAllByRole('link', { name: '대회 상세 보기' });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute('href', '/tournaments/tournament-1');
    }
  });

  it('명단 링크는 명단 경로만 쓴다', () => {
    searchParams = new URLSearchParams({ reg: 'registration-1', from: '/home' });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration()],
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    const rosterLinks = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href') ?? '')
      .filter((href) => href.includes('/roster'));
    expect(rosterLinks.length).toBeGreaterThan(0);
    for (const href of rosterLinks) expect(href).toBe('/tournaments/tournament-1/registrations/registration-1/roster');
  });

  it('"다시 신청하기" 는 apply 경로만 쓴다', () => {
    searchParams = new URLSearchParams({ reg: 'registration-1' });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration({ status: 'draft' })],
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    const links = screen.getAllByRole('link', { name: '다시 신청하기' });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute('href', '/tournaments/tournament-1/apply');
    }
  });

  it('신청 목록을 못 불러왔을 때의 "대회 상세로 돌아가기" 도 상세 경로만 쓴다', () => {
    searchParams = new URLSearchParams({ from: '/home' });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [],
      isLoading: false,
      isError: true,
      error: new Error('network'),
      refetch: vi.fn(),
    });

    render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(screen.getByRole('link', { name: '대회 상세로 돌아가기' })).toHaveAttribute('href', '/tournaments/tournament-1');
  });
});

// W7-V4 — 리그 신청의 "내 신청" 레일 버튼이 "대회 상세 보기" 였다. 대회 쪽 "대회 상세 보기" 는 위 describe 가 지킨다.
describe('MyRegistrationPageClient — 리그는 "리그"라고 부른다', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    myRegistrationApiMocks.useV1TournamentPlayers.mockReturnValue({ data: { players: [], belowMinimum: false } });
    myRegistrationApiMocks.useV1CancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1WithdrawCancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1Team.mockReturnValue({ data: undefined });
  });

  it('리그 신청 상세의 상세 버튼은 레일·모바일 모두 "리그 상세 보기" 이고, 화면에 "대회" 가 없다', () => {
    searchParams = new URLSearchParams({ reg: 'registration-1' });
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({ data: { items: [makeTeam()] }, isLoading: false });
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ kind: 'regular_league', status: 'draft', title: 'QA 0930 test' }),
      isLoading: false,
    });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration()],
      isLoading: false,
      isError: false,
      error: null,
    });

    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    const links = screen.getAllByRole('link', { name: '리그 상세 보기' });
    expect(links).toHaveLength(2);
    // 리그 상세는 다른 화면과 같은 `/tournaments/:id` 다(대회 상세 경로는 리그 거울 화면).
    for (const link of links) expect(link).toHaveAttribute('href', '/tournaments/tournament-1');
    expect(container.textContent).not.toContain('대회');
  });

  it('리그 목록 뷰의 셸 뒤로가기도 리그 상세로 간다 — 테이블 기본값은 대회 상세라 리그만 덮는다', () => {
    searchParams = new URLSearchParams();
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({ data: { items: [makeTeam()] }, isLoading: false });
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ kind: 'regular_league', status: 'draft' }),
      isLoading: false,
    });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration()],
      isLoading: false,
      isError: false,
      error: null,
    });

    render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    const probe = render(<BackHrefProbe />);

    expect(probe.getByTestId('probe-backhref')).toHaveTextContent('/tournaments/tournament-1');
  });

  it('신청을 받지 않는 리그의 팀 없음 안내도 "이 리그는" 이다', () => {
    searchParams = new URLSearchParams();
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({ data: { items: [] }, isLoading: false });
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ kind: 'regular_league', status: 'completed' }),
      isLoading: false,
    });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({ data: [], isLoading: false, isError: false, error: null });

    render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(screen.getByText('이 리그는 지금 참가 신청을 받지 않아요.')).toBeInTheDocument();
  });

  it('리그 종목에 맞는 팀이 없으면 "이 리그에 신청할 수 있는 팀이 없어요" — 신청 화면과 같은 문구다', () => {
    searchParams = new URLSearchParams();
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({
      data: { items: [makeTeam({ sport: { sportId: 'sport-running', name: '러닝' } })] },
      isLoading: false,
    });
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ kind: 'regular_league', status: 'draft' }),
      isLoading: false,
    });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({ data: [], isLoading: false, isError: false, error: null });

    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(screen.getByText('이 리그에 신청할 수 있는 팀이 없어요')).toBeInTheDocument();
    expect(container.textContent).not.toContain('대회');
  });
});

/** 팀 권한 조회(`/me/teams`)의 실패·로딩을 "권한 없음" 과 구분한다 (#1442). */
describe('MyRegistrationPageClient — 팀 권한 조회 상태 구분', () => {
  const refetchTeams = vi.fn();
  const refetchRegistrations = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    searchParams = new URLSearchParams('reg=registration-1');
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ rosterDeadlineAt: '2099-01-01T00:00:00.000Z' }),
      isLoading: false,
    });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration()],
      isLoading: false,
      isError: false,
      error: null,
      refetch: refetchRegistrations,
    });
    myRegistrationApiMocks.useV1TournamentPlayers.mockReturnValue({ data: { players: [], belowMinimum: false } });
    myRegistrationApiMocks.useV1CancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1WithdrawCancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1Team.mockReturnValue({ data: undefined });
  });

  it('팀 조회가 실패하면 권한 없음 대신 오류 안내와 다시 시도 버튼을 보여 준다', async () => {
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error('network'),
      refetch: refetchTeams,
    });

    render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(screen.getByRole('alert')).toHaveTextContent('팀 정보를 불러오지 못했어요');
    expect(screen.queryByText('권한 필요')).toBeNull();
    expect(screen.queryByRole('link', { name: '참가 선수 관리' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: '다시 시도하기' }));
    expect(refetchTeams).toHaveBeenCalledTimes(1);
  });

  it('다시 시도가 성공하면 전체 새로고침 없이 수정 링크가 나타난다', () => {
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error('network'),
      refetch: refetchTeams,
    });
    const view = render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    expect(screen.queryByRole('link', { name: '참가 선수 관리' })).toBeNull();

    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({
      data: { items: [makeTeam({ role: 'owner' })] },
      isLoading: false,
      isError: false,
      error: null,
      refetch: refetchTeams,
    });
    view.rerender(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByRole('link', { name: '참가 선수 관리' }).length).toBeGreaterThan(0);
  });

  it('조회에 성공했지만 멤버 권한이면 오류가 아니라 수정 링크만 숨는다 (대조군)', () => {
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({
      data: { items: [makeTeam({ role: 'member', canManage: false })] },
      isLoading: false,
      isError: false,
      error: null,
      refetch: refetchTeams,
    });

    render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('link', { name: '참가 선수 관리' })).toBeNull();
  });

  it('조회 중에는 권한 판정 없이 로딩 상태만 보인다', () => {
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
      refetch: refetchTeams,
    });

    const { container } = render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(container.textContent).not.toContain('권한');
  });
});

describe('MyRegistrationPageClient — payment_checking 안내는 참가비 유무를 따른다 (#1428)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParams = new URLSearchParams({ reg: 'registration-1' });
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({ data: { items: [makeTeam()] }, isLoading: false });
    myRegistrationApiMocks.useV1TournamentPlayers.mockReturnValue({ data: { players: [], belowMinimum: false } });
    myRegistrationApiMocks.useV1CancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1WithdrawCancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1Team.mockReturnValue({ data: undefined });
  });

  function renderPaymentChecking(entryFee: number) {
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament({ entryFee }), isLoading: false });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration({
        status: 'payment_checking',
        payment: { method: 'bank_transfer', status: 'paid', amount: entryFee, paidAt: '2026-09-04T00:00:00.000Z' },
      })],
      isLoading: false,
      isError: false,
      error: null,
    });
    return render(<MyRegistrationPageClient tournamentId="tournament-1" />);
  }

  it('무료 대회는 입금이 있었다고 말하지 않고 신청 접수 후 운영진 확인 대기를 말한다', () => {
    const { container } = renderPaymentChecking(0);
    const text = container.textContent ?? '';
    expect(text).not.toContain('입금이 확인됐어요');
    expect(text).toContain('신청이 접수됐어요. 운영자가 선수 명단과 참가 조건을 확인하고 있어요.');
  });

  it('대조군: 유료 대회는 기존대로 입금이 확인됐다고 말한다', () => {
    const { container } = renderPaymentChecking(20000);
    const text = container.textContent ?? '';
    expect(text).toContain('입금이 확인됐어요. 운영자가 선수 명단과 참가 조건을 확인하고 있어요.');
    expect(text).not.toContain('신청이 접수됐어요. 운영자가');
  });
});

describe('MyRegistrationPageClient — 신청 상세 상단 카드는 어떤 상태에서도 대회명·팀명을 보인다 (MD-QA #80)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParams = new URLSearchParams({ reg: 'registration-1' });
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({ data: { items: [makeTeam()] }, isLoading: false });
    myRegistrationApiMocks.useV1TournamentPlayers.mockReturnValue({ data: { players: [], belowMinimum: false } });
    myRegistrationApiMocks.useV1CancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1WithdrawCancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1Team.mockReturnValue({ data: { name: '성수 풋살 크루' } });
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament({ title: '봄 풋살 대회' }), isLoading: false });
  });

  // 팀명은 이 화면에서 상단 카드에만 나온다(레일은 대회명만) — 팀명을 찾아 올라가면 그 카드다.
  it.each([
    'draft',
    'submitted',
    'awaiting_payment',
    'payment_checking',
    'paid',
    'confirmed',
    'waitlisted',
    'cancel_requested',
    'cancelled',
  ] as const)('%s 상태의 신청 상세 상단에 대회명과 팀명이 있다', (status) => {
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration({ status })],
      isLoading: false,
      isError: false,
      error: null,
    });
    render(<MyRegistrationPageClient tournamentId="tournament-1" />);

    const pass = screen.getByText('성수 풋살 크루').closest('[role="status"]');
    expect(pass).not.toBeNull();
    expect(pass).toHaveTextContent('봄 풋살 대회');
    // 가드를 없애며 대기자 안내가 다른 상태에도 붙었다 — 취소된 신청에 "확정해 드려요" 를 약속하면 안 된다.
    const waitlistNote = '앞 순위 팀이 취소하면 운영진이 확인 후 확정해 드려요.';
    if (status === 'waitlisted') expect(pass).toHaveTextContent(waitlistNote);
    else expect(pass).not.toHaveTextContent(waitlistNote);
  });
});

describe('#1535 실제 선택 신청 카드의 대회 KST 일정', () => {
  const originalTimezone = process.env.TZ;
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.TZ = 'UTC';
    searchParams = new URLSearchParams('reg=registration-1');
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({ data: { items: [makeTeam()] }, isLoading: false });
    myRegistrationApiMocks.useV1TournamentPlayers.mockReturnValue({ data: { players: [], belowMinimum: false } });
    myRegistrationApiMocks.useV1CancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1WithdrawCancelRegistrationRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    myRegistrationApiMocks.useV1Team.mockReturnValue({ data: undefined });
  });
  afterEach(() => {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
  });

  function arrangeSchedule(start: string | null, end: string | null, status: V1TournamentRegistration['status'] = 'confirmed') {
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ scheduledAt: start, scheduledEndAt: end }), isLoading: false,
    });
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration({ status })], isLoading: false, isError: false, error: null,
    });
    return render(<MyRegistrationPageClient tournamentId="tournament-1" />);
  }
  function scheduleRow() {
    // 실제 카드의 ‘일정’ 행을 검증한다. 다른 신청일/확정일 텍스트로 성공할 수 없다.
    return screen.getByText('일정', { exact: true }).parentElement!;
  }

  it.each(['awaiting_payment', 'confirmed', 'paid', 'waitlisted'] as const)('UTC 날짜 경계에서도 %s의 실제 카드 일정은 KST다', (status) => {
    arrangeSchedule('2026-10-02T15:30:00.000Z', null, status);
    expect(scheduleRow()).toHaveTextContent('10월 3일');
    expect(scheduleRow()).not.toHaveTextContent('10월 2일');
    expect(screen.getAllByText('테스트 대회', { exact: true }).length).toBeGreaterThan(0);
  });

  it.each(['UTC', 'America/Los_Angeles', 'Asia/Seoul'])('원 이슈의 현재 API ISO는 %s에서도 10/3으로 표시한다', (timezone) => {
    process.env.TZ = timezone;
    arrangeSchedule('2026-10-03T02:00:00.000Z', null);
    expect(scheduleRow()).toHaveTextContent('10월 3일');
    expect(scheduleRow()).not.toHaveTextContent('10월 2일');
  });

  it.each([
    ['2026-10-02T15:30:00Z', '2026-10-03T14:59:00Z', '10월 3일 (토)'],
    ['2026-10-02T15:30:00Z', '2026-10-03T15:30:00Z', '10월 3일 (토)~10월 4일 (일)'],
    ['2026-12-31T15:00:00Z', null, '1월 1일 (금)'],
    ['2026-10-03T11:00:00+09:00', null, '10월 3일 (토)'],
    ['2026-10-03T00:30', null, '10월 3일 (토)'],
    [null, '2026-10-04T02:00:00Z', '일정 미정'],
    ['invalid', null, '일정 미정'],
  ])('같은날/다른날/연말/offset/naive/미정 계약 (%s, %s)', (start, end, expected) => {
    const view = arrangeSchedule(start, end);
    expect(scheduleRow().textContent).toBe(`일정${expected}`);
    view.unmount();
    render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    expect(scheduleRow().textContent).toBe(`일정${expected}`);
  });

  it('일정 변경과 구별하여 신청일·확정일·결제일과 실제 상세 링크를 보존한다', () => {
    const view = arrangeSchedule('2026-10-02T15:30:00Z', null);
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration({
        createdAt: '2026-09-28T12:00:00Z', confirmedAt: '2026-09-29T12:00:00Z',
        payment: { method: 'bank_transfer', status: 'paid', amount: 0, paidAt: '2026-09-30T12:00:00Z' },
      })], isLoading: false, isError: false, error: null,
    });
    view.unmount();
    render(<MyRegistrationPageClient tournamentId="tournament-1" />);
    expect(scheduleRow()).toHaveTextContent('10월 3일');
    expect(screen.getByText('신청일', { exact: true }).parentElement).toHaveTextContent('2026.09.28');
    expect(screen.getByText('확정일', { exact: true }).parentElement).toHaveTextContent('2026.09.29');
    expect(screen.getByText('결제일', { exact: true }).parentElement).toHaveTextContent('2026.09.30');
    for (const link of screen.getAllByRole('link', { name: '대회 상세 보기' })) {
      expect(link).toHaveAttribute('href', expect.stringContaining('/tournaments/tournament-1'));
    }
  });
});

/**
 * 취소 요청·철회는 실제 훅이 MSW 로 보내고, 읽기 훅만 고정 데이터로 둔다.
 * 게이트(활동 정보·휴대폰 인증)에 막히면 안내 창이 따로 뜨니 화면 안에 같은 뜻의 오류를 겹쳐 그리지 않는다.
 */
describe('MyRegistrationPageClient — 활동 정보·휴대폰 인증 게이트', () => {
  const CANCEL_REQUEST = '*/api/v1/tournaments/tournament-1/registrations/registration-1/cancel-request';
  const WITHDRAW = `${CANCEL_REQUEST}/withdraw`;
  const GATES = [
    { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
    { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
  ];
  const failure = (statusCode: number, code: string, message: string, details: unknown = null) =>
    HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: '2026-10-01T00:00:00.000Z' }, { status: statusCode });
  const server = setupServer(http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));

  beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
  afterAll(() => server.close());

  beforeEach(async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
    searchParams = new URLSearchParams('reg=registration-1');
    const actual = await vi.importActual<typeof import('@/hooks/use-v1-api')>('@/hooks/use-v1-api');
    myRegistrationApiMocks.useV1CancelRegistrationRequest.mockImplementation(actual.useV1CancelRegistrationRequest);
    myRegistrationApiMocks.useV1WithdrawCancelRegistrationRequest.mockImplementation(actual.useV1WithdrawCancelRegistrationRequest);
    myRegistrationApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament({ status: 'in_progress' }), isLoading: false });
    myRegistrationApiMocks.useV1MyTeams.mockReturnValue({ data: { items: [makeTeam()] }, isLoading: false });
    myRegistrationApiMocks.useV1TournamentPlayers.mockReturnValue({ data: { players: [], belowMinimum: false } });
    myRegistrationApiMocks.useV1Team.mockReturnValue({ data: undefined });
  });
  afterEach(() => {
    server.resetHandlers();
    vi.unstubAllEnvs();
    myRegistrationApiMocks.useV1CancelRegistrationRequest.mockReset();
    myRegistrationApiMocks.useV1WithdrawCancelRegistrationRequest.mockReset();
  });

  function arrange(status: V1TournamentRegistration['status']) {
    myRegistrationApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [makeRegistration({ status })],
      isLoading: false,
      isError: false,
      error: null,
    });
    render(
      <>
        <MyRegistrationPageClient tournamentId="tournament-1" />
        <ActivityProfileRequiredModal />
        <PhoneVerificationRequiredModal />
      </>,
    );
  }

  async function sendCancelRequest(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getAllByRole('button', { name: '참가 취소 요청' })[0]);
    const sheet = await screen.findByRole('dialog', { name: '취소 요청' });
    await user.click(within(sheet).getByRole('button', { name: '참가 취소 요청' }));
    return sheet;
  }

  it.each(GATES)('참가 취소 요청이 $code 에 막히면 안내 창만 뜨고, 창을 닫은 취소 시트에는 오류 배너가 남지 않는다', async ({ code, message, details, modalTitle, dismiss }) => {
    server.use(http.post(CANCEL_REQUEST, () => failure(403, code, message, details)));
    const user = userEvent.setup();
    arrange('confirmed');
    await sendCancelRequest(user);

    await user.click(within(await screen.findByRole('dialog', { name: modalTitle })).getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: modalTitle })).not.toBeInTheDocument());

    const sheet = screen.getByRole('dialog', { name: '취소 요청' });
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: '참가 취소 요청' })).toBeEnabled();
  });

  it.each(GATES)('취소 요청 철회가 $code 에 막히면 안내 창만 뜨고, 창을 닫은 화면에는 오류 문구가 남지 않는다', async ({ code, message, details, modalTitle, dismiss }) => {
    server.use(http.post(WITHDRAW, () => failure(403, code, message, details)));
    const user = userEvent.setup();
    arrange('cancel_requested');
    await user.click(screen.getAllByRole('button', { name: '취소 요청 철회' })[0]);

    await user.click(within(await screen.findByRole('dialog', { name: modalTitle })).getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: modalTitle })).not.toBeInTheDocument());

    expect(screen.queryAllByText(message)).toHaveLength(0);
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    expect(screen.getAllByRole('button', { name: '취소 요청 철회' })[0]).toBeEnabled();
  });

  it.each([
    { label: '서버 오류', respond: () => failure(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '취소 요청 중 오류가 발생했어요. 잠시 후 다시 시도해 주세요.' },
  ])('참가 취소 요청이 $label 로 실패하면 창은 뜨지 않고 취소 시트 안에 오류 안내를 보여 준다', async ({ respond, shown }) => {
    server.use(http.post(CANCEL_REQUEST, respond));
    const user = userEvent.setup();
    arrange('confirmed');
    const sheet = await sendCancelRequest(user);

    expect(await within(sheet).findByRole('alert')).toHaveTextContent(shown);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it.each([
    { label: '서버 오류', respond: () => failure(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '취소 요청 철회 중 오류가 발생했어요. 잠시 후 다시 시도해 주세요.' },
  ])('취소 요청 철회가 $label 로 실패하면 창은 뜨지 않고 화면 안에 오류 문구를 보여 준다', async ({ respond, shown }) => {
    server.use(http.post(WITHDRAW, respond));
    const user = userEvent.setup();
    arrange('cancel_requested');
    await user.click(screen.getAllByRole('button', { name: '취소 요청 철회' })[0]);

    expect((await screen.findAllByRole('alert'))[0]).toHaveTextContent(shown);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
