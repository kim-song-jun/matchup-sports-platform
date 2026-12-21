import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trackEvent } from '@/lib/analytics';
import { useShellOverrideForRoute } from '@/components/v1-ui/shell-override';
import type { V1MyTeam, V1TournamentDetail, V1TournamentRegistration } from '@/types/api';
import { TournamentApplyPageClient } from './tournament-apply-client';

const tournamentApplyApiMocks = vi.hoisted(() => ({
  useV1AuthMe: vi.fn(),
  useV1Tournament: vi.fn(),
  useV1MyTeams: vi.fn(),
  // 팀 성별은 팀 상세 응답에만 있다. 받기 전(undefined)에는 막지 않는다.
  useV1TeamDetail: vi.fn<(teamId: string) => { data: { profile: { genderRule: string | null } } | undefined }>(),
  useV1MyRegistrations: vi.fn(),
  useV1Registration: vi.fn(),
  useV1CreateRegistration: vi.fn(),
  useV1SubmitRegistration: vi.fn(),
  useV1CurrentTerms: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  ...tournamentApplyApiMocks,
}));
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-app-shell')>()),
  ...tournamentApplyApiMocks,
}));

vi.mock('@/lib/analytics', () => ({
  trackEvent: vi.fn(),
}));

// `?team=` 유무로 셸 backHref가 갈리는 테스트(아래 "셸 backHref override" describe)를 위해
// 가변 변수로 뺀다 — admin/content/page.test.tsx의 기존 관례와 동일 패턴.
let searchParams = new URLSearchParams();
// **`replace` 를 고정 mock 으로 둔다.** 매번 새 `vi.fn()` 을 만들면 호출을 검사할 수 없어서,
// "되돌리지 않는다" 를 단언하려는 테스트가 조용히 아무것도 검사하지 않게 된다.
const routerReplaceMock = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => '/tournaments/tournament-1/apply',
  useRouter: () => ({
    push: vi.fn(),
    replace: routerReplaceMock,
  }),
  useSearchParams: () => searchParams,
}));

// useShellOverride가 레이아웃 이펙트에서 모듈 스코프 store에 게시한 값을 읽어 화면에 텍스트로
// 노출한다 — AppShellFrame을 전부 마운트하지 않고도(그건 app-shell-frame.test.tsx가 이미
// 검증) 실제 컴포넌트가 useShellOverride({ backHref })를 호출하는 값 자체를 검증한다.
function BackHrefProbe() {
  const { backHref } = useShellOverrideForRoute('/tournaments/tournament-1/apply');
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
    id: 'registration-cancelled',
    tournamentId: 'tournament-1',
    teamId: 'team-1',
    teamName: '성수 풋살 크루',
    appliedByUserId: 'user-1',
    status: 'cancelled',
    depositorName: null,
    agreedRules: false,
    agreedPrivacy: false,
    agreedRefund: false,
    agreedMediaConsent: false,
    confirmedAt: null,
    rosterLockedAt: null,
    rosterDeadlineOverrideAt: null,
    cancelRequestedAt: '2026-07-01T00:00:00.000Z',
    cancelReason: '입금 미확인 자동 취소',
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

describe('TournamentApplyPageClient GA events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    searchParams = new URLSearchParams();

    tournamentApplyApiMocks.useV1TeamDetail.mockReset();
    tournamentApplyApiMocks.useV1TeamDetail.mockReturnValue({ data: undefined });
    // 기본은 본인인증을 마친 신청자 — 신청 위저드의 정상 경로.
    tournamentApplyApiMocks.useV1AuthMe.mockReturnValue({
      data: { verification: { phoneVerified: true } },
    });
    tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament(),
      isLoading: false,
      isError: false,
      error: null,
    });
    tournamentApplyApiMocks.useV1MyTeams.mockReturnValue({
      data: { items: [makeTeam()] },
      isLoading: false,
    });
    tournamentApplyApiMocks.useV1MyRegistrations.mockReturnValue({ data: [], isLoading: false });
    tournamentApplyApiMocks.useV1Registration.mockReturnValue({ data: undefined });
    tournamentApplyApiMocks.useV1CurrentTerms.mockReturnValue({
      data: {
        context: 'tournament_application',
        ready: true,
        compliance: null,
        items: [
          { documentId: '11111111-1111-4111-8111-111111111111', code: 'tournament_rules', title: '대회 규정', subtitle: '참가 기준', content: '규정 본문', version: 'v1.1', requirement: 'required' },
          { documentId: '22222222-2222-4222-8222-222222222222', code: 'tournament_privacy', title: '개인정보 동의', subtitle: '개인정보 기준', content: '개인정보 본문', version: 'v1.1', requirement: 'required' },
          { documentId: '33333333-3333-4333-8333-333333333333', code: 'tournament_refund', title: '환불 정책', subtitle: '환불 기준', content: '환불 본문', version: 'v1.1', requirement: 'required' },
          { documentId: '44444444-4444-4444-8444-444444444444', code: 'tournament_media', title: '사진·영상 동의', subtitle: '선택 활용', content: '미디어 본문', version: 'v1.1', requirement: 'optional' },
        ],
      },
      isPending: false,
      isError: false,
    });
  });

  it('tracks tournament_apply_complete once the registration is submitted', async () => {
    // **유료 대회로 바꾼다.** 이 테스트는 입금자명·결제 수단 경로를 검증하는데, 기본 픽스처는
    // 참가비 0원이라 무료 대회에서는 그 UI 가 아예 없다(결함 #6 수정). 결제 경로를 보려면
    // 참가비가 있어야 한다.
    tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ entryFee: 20000 }),
      isLoading: false,
      isError: false,
      error: null,
    });
    const createRegistrationMutateAsync = vi.fn().mockResolvedValue({
      id: 'registration-1',
      status: 'draft',
    });
    const submitRegistrationMutateAsync = vi.fn().mockResolvedValue({
      id: 'registration-1',
      status: 'awaiting_payment',
      payment: null,
      paymentInstructions: {
        bankName: '국민은행',
        bankAccount: '123-456-789',
        bankHolder: '아이위',
      },
      depositorName: '성수 풋살 크루',
    });
    tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({
      mutateAsync: createRegistrationMutateAsync,
      isPending: false,
    });
    tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({
      mutateAsync: submitRegistrationMutateAsync,
      isPending: false,
    });

    render(<TournamentApplyPageClient tournamentId="tournament-1" />);

    const [nextButton] = await screen.findAllByRole('button', { name: /^다음 단계/ });
    fireEvent.click(nextButton);

    await waitFor(() => {
      expect(createRegistrationMutateAsync).toHaveBeenCalledWith({ teamId: 'team-1' });
    });

    fireEvent.click(await screen.findByLabelText('전체 동의'));

    const depositorInput = screen.getByLabelText('입금자명 *');
    fireEvent.change(depositorInput, { target: { value: '성수 풋살 크루' } });

    const [submitButton] = screen.getAllByRole('button', { name: '신청하기' });
    fireEvent.click(submitButton);
    fireEvent.click(await screen.findByRole('button', { name: '확인하고 신청하기' }));

    await waitFor(() => {
      expect(submitRegistrationMutateAsync).toHaveBeenCalled();
      expect(submitRegistrationMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          termsDocumentIds: [
            '11111111-1111-4111-8111-111111111111',
            '22222222-2222-4222-8222-222222222222',
            '33333333-3333-4333-8333-333333333333',
            '44444444-4444-4444-8444-444444444444',
          ],
        }),
      );
      expect(trackEvent).toHaveBeenCalledWith('tournament_apply_complete', { tournamentId: 'tournament-1' });
    });
  });

  it('임시저장에 남은 옛 약관 문서 id 는 제출하지 않는다 — 새 약관 버전이 발행된 뒤 재진입', async () => {
    window.sessionStorage.setItem(
      'teameet.v1.applyDraft.registration-1',
      JSON.stringify({ acceptedTermsDocumentIds: ['99999999-9999-4999-8999-999999999999'] }),
    );
    const createRegistrationMutateAsync = vi.fn().mockResolvedValue({ id: 'registration-1', status: 'draft' });
    const submitRegistrationMutateAsync = vi.fn().mockResolvedValue({
      id: 'registration-1', status: 'confirmed', payment: null, paymentInstructions: null, depositorName: null,
    });
    tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: createRegistrationMutateAsync, isPending: false });
    tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: submitRegistrationMutateAsync, isPending: false });

    render(<TournamentApplyPageClient tournamentId="tournament-1" />);
    const [nextButton] = await screen.findAllByRole('button', { name: /^다음 단계/ });
    fireEvent.click(nextButton);
    await waitFor(() => expect(createRegistrationMutateAsync).toHaveBeenCalled());

    // '전체 동의'는 목록을 통째로 바꿔 옛 id 를 지운다 — 항목을 하나씩 체크해야 옛 id 와 합쳐지는 경로를 탄다.
    fireEvent.click(await screen.findByLabelText('대회 규정 필수'));
    fireEvent.click(screen.getByLabelText('개인정보 동의 필수'));
    fireEvent.click(screen.getByLabelText('환불 정책 필수'));
    const [submitButton] = screen.getAllByRole('button', { name: '신청하기' });
    fireEvent.click(submitButton);
    fireEvent.click(await screen.findByRole('button', { name: '확인하고 신청하기' }));

    await waitFor(() => {
      expect(submitRegistrationMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          termsDocumentIds: [
            '11111111-1111-4111-8111-111111111111',
            '22222222-2222-4222-8222-222222222222',
            '33333333-3333-4333-8333-333333333333',
          ],
        }),
      );
    });
  });

  it('참가비가 없는 대회는 단계 라벨에서도 결제를 예고하지 않는다', async () => {
    // #1017 이 입력은 다 걷어냈는데 **라벨만 결제를 전제**하고 있었다 — 2026-09-04 alpha 실측:
    // 본문이 "이 대회는 무료로 참가할 수 있어요" 인 화면의 진행 표시가 `동의 · 결제 수단` /
    // `다음: 결제 안내` 였다. 없을 결제를 예고하는 잘못된 안내다.
    render(<TournamentApplyPageClient tournamentId="tournament-1" />);
    expect(await screen.findByText('팀 선택')).toBeInTheDocument();
    expect(screen.getByText(/다음: 참가 동의/)).toBeInTheDocument();
    expect(screen.queryByText(/결제 수단/)).not.toBeInTheDocument();
    expect(screen.queryByText(/결제 안내/)).not.toBeInTheDocument();
  });

  it('유료 대회는 결제 라벨을 그대로 쓴다 — 무료 분기가 유료를 삼키면 안 된다', async () => {
    tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ entryFee: 20000 }),
      isLoading: false,
      isError: false,
      error: null,
    });
    render(<TournamentApplyPageClient tournamentId="tournament-1" />);
    expect(await screen.findByText('팀 선택')).toBeInTheDocument();
    expect(screen.getByText(/다음: 동의 · 결제 수단/)).toBeInTheDocument();
  });

  it('참가비가 없는 대회는 신청 완료 화면에서 입금 안내를 그리지 않고 명단 등록으로 이끈다', async () => {
    // 이 픽스처의 entryFee 는 0 이다. 그런데 완료 화면이 "아래 계좌로 참가비를 입금해 주세요" 를
    // 무조건 그리고, 계좌 정보가 없으면 빨간 에러 "입금 계좌가 준비되지 않았어요" 까지 띄웠다
    // (2026-09-04 alpha 실측 — 무료 대회 신청자 전원이 봤다). step 1·2 는 이미 entryFee 를
    // 분기하는데 완료 화면만 빠져 있었다.
    const createRegistrationMutateAsync = vi.fn().mockResolvedValue({ id: 'registration-1', status: 'draft' });
    const submitRegistrationMutateAsync = vi.fn().mockResolvedValue({
      id: 'registration-1',
      status: 'awaiting_payment',
      payment: null,
      // 무료 대회라 서버가 계좌 정보를 주지 않는다 — 이게 정상이다.
      paymentInstructions: null,
      depositorName: '성수 풋살 크루',
    });
    tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({
      mutateAsync: createRegistrationMutateAsync,
      isPending: false,
    });
    tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({
      mutateAsync: submitRegistrationMutateAsync,
      isPending: false,
    });

    render(<TournamentApplyPageClient tournamentId="tournament-1" />);

    const [nextButton] = await screen.findAllByRole('button', { name: /^다음 단계/ });
    fireEvent.click(nextButton);
    await waitFor(() => expect(createRegistrationMutateAsync).toHaveBeenCalled());
    fireEvent.click(await screen.findByLabelText('전체 동의'));
    // 무료 대회라 입금자명 입력 자체가 없다(결함 #6 수정) — 동의만 하면 제출할 수 있다.
    expect(screen.queryByLabelText('입금자명 *')).not.toBeInTheDocument();
    const [submitButton] = screen.getAllByRole('button', { name: '신청하기' });
    fireEvent.click(submitButton);
    fireEvent.click(await screen.findByRole('button', { name: '확인하고 신청하기' }));

    // 완료 화면에 도달했는지 먼저 확인한다 — 이게 없으면 아래 부재 단언이 공허해진다.
    expect(await screen.findByText('신청했어요')).toBeInTheDocument();

    // 돈 이야기는 하나도 나오면 안 된다.
    expect(screen.queryByText('아래 계좌로 참가비를 입금해 주세요')).not.toBeInTheDocument();
    expect(screen.queryByText('입금 계좌가 준비되지 않았어요. 운영팀에 문의해 주세요.')).not.toBeInTheDocument();
    expect(screen.queryByText('입금 안내')).not.toBeInTheDocument();
    expect(
      screen.queryByText('입금이 확인되면 신청이 최종 확정돼요. 입금자명이 다르면 확인이 늦어질 수 있어요.'),
    ).not.toBeInTheDocument();

    // 대신 다음 할 일(명단 등록)로 이끈다 — 입금 섹션 안에 중첩돼 있어서 같이 사라지면 안 된다.
    expect(screen.getByRole('link', { name: '선수 명단 등록' })).toBeInTheDocument();
    expect(screen.getByText('선수 명단을 이어서 등록해요')).toBeInTheDocument();
    // 그 안내 문구에도 결제가 남으면 안 된다 — "입금 확인을 기다리는 동안" 은 없는 절차다.
    expect(screen.queryByText(/입금 확인을 기다리는 동안/)).not.toBeInTheDocument();
  });

  describe('신청 완료 화면의 금액은 이 신청의 payment.amount 다', () => {
    const bank = { bankName: '국민은행', bankAccount: '123-456-7890', bankHolder: '팀밋' };

    async function completeApplication(currentFee: number, payment: { amount: number } | null) {
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ entryFee: currentFee }),
        isLoading: false,
        isError: false,
        error: null,
      });
      const registration = {
        id: 'registration-1',
        status: 'awaiting_payment',
        depositorName: '김성준',
        payment: payment ? { method: 'bank_transfer', status: 'ready', paidAt: null, ...payment } : null,
        paymentInstructions: payment && payment.amount > 0 ? bank : null,
      };
      tournamentApplyApiMocks.useV1Registration.mockReturnValue({ data: registration });
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({
        mutateAsync: vi.fn().mockResolvedValue({ id: 'registration-1', status: 'draft' }),
        isPending: false,
      });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({
        mutateAsync: vi.fn().mockResolvedValue(registration),
        isPending: false,
      });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      fireEvent.click((await screen.findAllByRole('button', { name: /^다음 단계/ }))[0]);
      fireEvent.click(await screen.findByLabelText('전체 동의'));
      if (currentFee > 0) fireEvent.change(await screen.findByLabelText('입금자명 *'), { target: { value: '김성준' } });
      fireEvent.click(screen.getAllByRole('button', { name: '신청하기' })[0]);
      fireEvent.click(await screen.findByRole('button', { name: '확인하고 신청하기' }));
      expect(await screen.findByText('신청했어요')).toBeInTheDocument();
    }

    it('참가비를 80,000원으로 올린 뒤에도 70,000원으로 낸 신청은 입금액 70,000원을 보인다', async () => {
      await completeApplication(80000, { amount: 70000 });

      expect(screen.getByText('입금액').parentElement).toHaveTextContent('70,000원');
      expect(screen.getByText('입금액').parentElement).not.toHaveTextContent('80,000원');
    });

    it('대조군: 신청 당시와 같은 금액이면 그 금액 그대로 보인다', async () => {
      await completeApplication(70000, { amount: 70000 });

      expect(screen.getByText('입금액').parentElement).toHaveTextContent('70,000원');
    });

    it('참가비가 오른 뒤에도 0원으로 낸 신청은 입금 안내를 그리지 않는다', async () => {
      await completeApplication(80000, { amount: 0 });

      expect(screen.queryByText('아래 계좌로 참가비를 입금해 주세요')).not.toBeInTheDocument();
      expect(screen.queryByText('입금액')).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: '선수 명단 등록' })).toBeInTheDocument();
    });
  });

  it('참가비가 없는 대회는 2단계에서 결제 수단·입금자명을 요구하지 않는다', async () => {
    // 이 픽스처의 entryFee 는 0 이다. 그런데 2단계가 "결제 수단(계좌이체)" 섹션과 **필수**
    // 입금자명을 그대로 요구했다 — 같은 화면에 "이 대회는 무료로 참가할 수 있어요." 안내를
    // 띄우면서 동시에 입금자명을 받아야 제출 버튼이 열렸다(2026-09-04 alpha 실측, 결함 #6).
    tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ id: 'registration-1', status: 'draft' }),
      isPending: false,
    });
    tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    });

    render(<TournamentApplyPageClient tournamentId="tournament-1" />);

    const [nextButton] = await screen.findAllByRole('button', { name: /^다음 단계/ });
    fireEvent.click(nextButton);

    // 2단계에 도달했는지 먼저 확인한다 — 이게 없으면 아래 부재 단언이 공허해진다.
    expect(await screen.findByLabelText('전체 동의')).toBeInTheDocument();

    expect(screen.queryByText('결제 수단')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('입금자명 *')).not.toBeInTheDocument();
    // 무료라는 사실은 계속 알려 준다.
    expect(screen.getByText('이 대회는 무료로 참가할 수 있어요.')).toBeInTheDocument();
  });

  async function openAgreementsStep() {
    tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ id: 'registration-1', status: 'draft' }),
      isPending: false,
    });
    tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    });
    render(<TournamentApplyPageClient tournamentId="tournament-1" />);
    const [nextButton] = await screen.findAllByRole('button', { name: /^다음 단계/ });
    fireEvent.click(nextButton);
    await screen.findByLabelText('전체 동의');
  }

  describe('약관 행 설명 (#1429)', () => {
    it('설명(subtitle)이 없는 약관은 변경 이력·버전명으로 채우지 않고 설명 줄을 그리지 않는다', async () => {
      tournamentApplyApiMocks.useV1CurrentTerms.mockReturnValue({
        data: {
          context: 'tournament_application',
          ready: true,
          compliance: null,
          items: [
            { documentId: '11111111-1111-4111-8111-111111111111', code: 'tournament_rules', title: '대회 규정', subtitle: '참가 기준', changeSummary: '규정 개정', content: '규정 본문', version: 'v1.1', requirement: 'required' },
            { documentId: '44444444-4444-4444-8444-444444444444', code: 'tournament_media', title: '사진·영상 동의', subtitle: null, changeSummary: '신규 정책 최초 발행', content: '미디어 본문', version: 'v1.1', requirement: 'optional' },
          ],
        },
        isPending: false,
        isError: false,
      });
      await openAgreementsStep();

      // 대조군: 설명이 있는 약관은 변경 이력이 아니라 설명을 그대로 보여 준다.
      expect(screen.getByText('참가 기준')).toBeInTheDocument();
      expect(screen.queryByText('규정 개정')).not.toBeInTheDocument();
      expect(screen.queryByText('신규 정책 최초 발행')).not.toBeInTheDocument();
      expect(screen.queryByText('v1.1 약관')).not.toBeInTheDocument();
    });
  });

  describe('신청 확인 창의 취소 안내 (MD-QA #85)', () => {
    async function openSubmitConfirm(refundPolicyText: string | null) {
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ entryFee: 20000, refundPolicyText }),
        isLoading: false,
        isError: false,
        error: null,
      });
      await openAgreementsStep();
      fireEvent.click(screen.getByLabelText('전체 동의'));
      fireEvent.change(screen.getByLabelText('입금자명 *'), { target: { value: '성수 풋살 크루' } });
      fireEvent.click(screen.getAllByRole('button', { name: '신청하기' })[0]);
      return screen.findByRole('dialog', { name: '신청 전 확인해 주세요' });
    }

    it('대회가 환불 정책을 직접 정했으면 "취소 불가" 대신 그 정책을 보여 준다', async () => {
      const dialog = await openSubmitConfirm('접수 마감 전까지는 전액 환불해 드려요.');

      expect(within(dialog).getByText('접수 마감 전까지는 전액 환불해 드려요.')).toBeInTheDocument();
      expect(dialog.textContent).not.toMatch(/취소는 .*불가/);
    });

    it('공백뿐인 환불 정책은 정책이 없는 것으로 보고 기본 안내를 보여 준다', async () => {
      const dialog = await openSubmitConfirm('  \n  ');

      expect(within(dialog).getByText('참가비 입금 후 단순 변심 또는 팀 사정으로 인한 신청 취소는 원칙적으로 불가해요.')).toBeInTheDocument();
      expect(within(dialog).queryByRole('region', { name: '환불 정책' })).not.toBeInTheDocument();
    });

    it('환불 정책이 없는 대회는 기본 안내를 해요체로 보여 준다', async () => {
      const dialog = await openSubmitConfirm(null);

      expect(within(dialog).getByText('참가비 입금 후 단순 변심 또는 팀 사정으로 인한 신청 취소는 원칙적으로 불가해요.')).toBeInTheDocument();
    });
  });

  describe('신청 요약 rail (#1443)', () => {
    it('rail 은 요약 표면 하나만 그리고 안에 또 하나의 요약 카드를 넣지 않는다', async () => {
      await openAgreementsStep();
      const rail = screen.getByRole('complementary', { name: '신청 요약' });
      expect(rail.querySelector('.tm-card')).toBeNull();
      expect(rail).toHaveTextContent('대회명');
      expect(rail).toHaveTextContent('참가 팀');
    });

    it('rail 의 대회명은 라벨 위·값 아래로 쌓고 참가 팀 같은 짧은 값은 한 줄 행으로 둔다', async () => {
      await openAgreementsStep();
      const rail = screen.getByRole('complementary', { name: '신청 요약' });
      const rows = Array.from(rail.querySelectorAll<HTMLElement>('.tm-info-row'));
      const byLabel = (label: string) => rows.find((row) => row.textContent?.startsWith(label));
      expect(byLabel('대회명')?.style.flexDirection).toBe('column');
      expect(byLabel('참가 팀')?.style.flexDirection).toBe('');
    });

    it('왼쪽 본문의 recap 은 모바일 전용이라 데스크톱에서 숨는다', async () => {
      await openAgreementsStep();
      const recapTitle = screen.getByText('신청 내용을 확인해 주세요');
      expect(recapTitle.closest('.tm-hide-desktop')).not.toBeNull();
    });
  });

  it('참가비가 없는 대회는 입금자명 없이도 제출할 수 있다', async () => {
    // 입금자명이 `canSubmit` 의 필수 조건이라 무료 대회에서도 버튼이 잠겨 있었다.
    tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ id: 'registration-1', status: 'draft' }),
      isPending: false,
    });
    tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    });

    render(<TournamentApplyPageClient tournamentId="tournament-1" />);
    const [nextButton] = await screen.findAllByRole('button', { name: /^다음 단계/ });
    fireEvent.click(nextButton);
    fireEvent.click(await screen.findByLabelText('전체 동의'));

    const [submitButton] = screen.getAllByRole('button', { name: '신청하기' });
    expect(submitButton).toBeEnabled();
  });

  describe('신청하기 버튼이 잠긴 이유', () => {
    function useFeeTournament() {
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ entryFee: 20000 }),
        isLoading: false,
        isError: false,
        error: null,
      });
    }

    it('무엇이 빠졌는지를 버튼 곁에 적고, 채워질 때마다 남은 것만 알린다', async () => {
      useFeeTournament();
      await openAgreementsStep();
      const buttons = screen.getAllByRole('button', { name: '신청하기' });

      // 모바일 하단 줄과 데스크톱 레일이 각자 같은 안내를 가진다.
      expect(screen.getAllByText('필수 약관에 동의하고 입금자명을 적어 주세요.')).toHaveLength(2);

      fireEvent.click(screen.getByLabelText('전체 동의'));
      expect(screen.queryByText('필수 약관에 동의하고 입금자명을 적어 주세요.')).not.toBeInTheDocument();
      expect(screen.getAllByText('입금자명을 적어 주세요.')).toHaveLength(2);

      fireEvent.change(screen.getByLabelText('입금자명 *'), { target: { value: '김성준' } });
      expect(screen.queryByText('입금자명을 적어 주세요.')).not.toBeInTheDocument();
      for (const button of buttons) expect(button).toBeEnabled();
    });

    it('안내 문장은 버튼의 설명으로 이어지고, 이름은 눈에 보이는 글자 그대로다', async () => {
      useFeeTournament();
      await openAgreementsStep();

      const buttons = screen.getAllByRole('button', { name: '신청하기' });
      expect(buttons).toHaveLength(2);
      for (const button of buttons) {
        expect(button).toBeDisabled();
        expect(button).toHaveAccessibleDescription('필수 약관에 동의하고 입금자명을 적어 주세요.');
      }
    });

    it('하단 고정 줄의 실제 높이를 스크롤 영역에 알려 안내 문장이 두 줄이 되어도 본문을 가리지 않게 한다', async () => {
      useFeeTournament();
      const style = document.createElement('style');
      style.textContent = '.tm-fixed-cta { position: fixed; }';
      document.head.append(style);
      const offsetHeight = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(144);
      try {
        tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({
          mutateAsync: vi.fn().mockResolvedValue({ id: 'registration-1', status: 'draft' }),
          isPending: false,
        });
        tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
        render(<main className="tm-scroll-area"><TournamentApplyPageClient tournamentId="tournament-1" /></main>);
        fireEvent.click((await screen.findAllByRole('button', { name: /^다음 단계/ }))[0]);
        await screen.findByLabelText('전체 동의');

        const scroll = document.querySelector<HTMLElement>('.tm-scroll-area')!;
        expect(scroll.style.getPropertyValue('--tm-create-cta-height')).toBe('144px');
      } finally {
        style.remove();
        offsetHeight.mockRestore();
      }
    });

    it('제출 중에는 이름이 「신청 중…」으로 바뀌고 바쁨 상태를 알린다', async () => {
      useFeeTournament();
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({
        mutateAsync: vi.fn().mockResolvedValue({ id: 'registration-1', status: 'draft' }),
        isPending: false,
      });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: true });
      render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      fireEvent.click((await screen.findAllByRole('button', { name: /^다음 단계/ }))[0]);
      await screen.findByLabelText('전체 동의');

      for (const button of screen.getAllByRole('button', { name: '신청 중…' })) {
        expect(button).toBeDisabled();
        expect(button).toHaveAttribute('aria-busy', 'true');
      }
    });
  });

  describe('입금자명 입력', () => {
    it('입금자명을 비워두면 제출할 수 없고, 팀명이 자동으로 채워지지도 않는다', async () => {
      // **유료 대회로 바꾼다.** 이 테스트는 입금자명·결제 수단 경로를 검증하는데, 기본 픽스처는
      // 참가비 0원이라 무료 대회에서는 그 UI 가 아예 없다(결함 #6 수정). 결제 경로를 보려면
      // 참가비가 있어야 한다.
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ entryFee: 20000 }),
        isLoading: false,
        isError: false,
        error: null,
      });
      // 예전에는 선택한 팀명을 미리 채워서, 아무것도 입력하지 않아도 제출이 가능했다.
      // 실제 입금은 개인 이름으로 들어오므로 그 자동채움이 입금 확인 지연을 만들었다.
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({
        mutateAsync: vi.fn().mockResolvedValue({ id: 'registration-1', status: 'draft' }),
        isPending: false,
      });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({
        mutateAsync: vi.fn(),
        isPending: false,
      });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      fireEvent.click((await screen.findAllByRole('button', { name: /^다음 단계/ }))[0]);

      const depositorInput = await screen.findByLabelText('입금자명 *');
      expect(depositorInput).toHaveValue('');
      expect(depositorInput).toHaveAttribute('autocomplete', 'name');

      fireEvent.click(await screen.findByLabelText('전체 동의'));
      for (const button of screen.getAllByRole('button', { name: '신청하기' })) {
        expect(button).toBeDisabled();
      }

      fireEvent.change(depositorInput, { target: { value: '김성준' } });
      expect(screen.getAllByRole('button', { name: '신청하기' })[0]).toBeEnabled();
    });
  });

  describe('취소된 신청의 재신청', () => {
    it('취소된 신청이 있는 팀을 다시 골라도 새 신청을 생성한다 (취소된 registrationId를 이어받지 않음)', async () => {
      // **유료 대회로 바꾼다.** 이 테스트는 입금자명·결제 수단 경로를 검증하는데, 기본 픽스처는
      // 참가비 0원이라 무료 대회에서는 그 UI 가 아예 없다(결함 #6 수정). 결제 경로를 보려면
      // 참가비가 있어야 한다.
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ entryFee: 20000 }),
        isLoading: false,
        isError: false,
        error: null,
      });
      // 입금 미확인으로 자동 취소된 신청이 남아있는 상태 — 같은 팀으로 재신청이 가능해야 한다.
      tournamentApplyApiMocks.useV1MyRegistrations.mockReturnValue({
        data: [makeRegistration()],
        isLoading: false,
      });
      const createRegistrationMutateAsync = vi.fn().mockResolvedValue({
        id: 'registration-reactivated',
        status: 'draft',
      });
      const submitRegistrationMutateAsync = vi.fn().mockResolvedValue({
        id: 'registration-reactivated',
        status: 'awaiting_payment',
        payment: null,
        paymentInstructions: null,
      });
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({
        mutateAsync: createRegistrationMutateAsync,
        isPending: false,
      });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({
        mutateAsync: submitRegistrationMutateAsync,
        isPending: false,
      });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      // 사용자가 팀 카드를 직접 눌러 선택하는 경로 (자동 선택 경로와 별개)
      fireEvent.click((await screen.findAllByRole('radio'))[0]);
      const [nextButton] = await screen.findAllByRole('button', { name: /^다음 단계/ });
      fireEvent.click(nextButton);

      await waitFor(() => {
        expect(createRegistrationMutateAsync).toHaveBeenCalledWith({ teamId: 'team-1' });
      });

      fireEvent.click(await screen.findByLabelText('전체 동의'));
      fireEvent.change(screen.getByLabelText('입금자명 *'), { target: { value: '성수 풋살 크루' } });
      fireEvent.click(screen.getAllByRole('button', { name: '신청하기' })[0]);
      fireEvent.click(await screen.findByRole('button', { name: '확인하고 신청하기' }));

      // 취소된 신청 id로 submit하면 서버가 409(REGISTRATION_NOT_DRAFT)로 막는다.
      await waitFor(() => {
        expect(submitRegistrationMutateAsync).toHaveBeenCalledWith(
          expect.objectContaining({ registrationIdOverride: 'registration-reactivated' }),
        );
      });
    });
  });


  /**
   * **결함 #22-b** — `/apply` 가 `confirmed`/`waitlisted`/`cancel_requested` 신청이
   * **하나라도** 있으면 무조건 `/my` 로 되돌려서, **두 팀을 가진 팀장이 다른 팀으로 신청할
   * 수 없었다**(2026-09-05 alpha 실측: 팀장B 가 B팀 확정 상태에서 C팀으로 신청할 경로가
   * 아예 없었다). 1군을 넣은 클럽이 2군을 넣으려 하면 1군 신청 화면으로 튕긴다.
   *
   * 되돌리는 것이 옳은 경우는 하나다 — **더 넣을 팀이 없을 때.**
   */
  describe('여러 팀을 가진 팀장의 신청 (#22-b)', () => {
    beforeEach(() => {
      routerReplaceMock.mockClear();
    });

    it('아직 안 넣은 팀이 있으면 되돌리지 않고 폼을 연다 — 그 팀이 선택지에 있다', async () => {
      tournamentApplyApiMocks.useV1MyTeams.mockReturnValue({
        data: {
          items: [
            makeTeam(),
            makeTeam({ teamId: 'team-2', membershipId: 'membership-2', name: '성수 2군' }),
          ],
        },
        isLoading: false,
      });
      // team-1 은 이미 확정 — team-2 는 아직이다.
      tournamentApplyApiMocks.useV1MyRegistrations.mockReturnValue({
        data: [makeRegistration({ id: 'registration-confirmed', status: 'confirmed' })],
        isLoading: false,
      });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      expect(await screen.findByText('성수 2군')).toBeInTheDocument();
      expect(routerReplaceMock).not.toHaveBeenCalled();
    });

    it('모든 팀을 이미 넣었으면 그대로 내 신청으로 보낸다 (대회 기존 동작 회귀)', async () => {
      tournamentApplyApiMocks.useV1MyTeams.mockReturnValue({
        data: { items: [makeTeam()] },
        isLoading: false,
      });
      tournamentApplyApiMocks.useV1MyRegistrations.mockReturnValue({
        data: [makeRegistration({ id: 'registration-confirmed', status: 'confirmed' })],
        isLoading: false,
      });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      await waitFor(() => {
        expect(routerReplaceMock).toHaveBeenCalledWith(
          expect.stringContaining('/tournaments/tournament-1/my?reg=registration-confirmed'),
        );
      });
    });
  });

  describe('정원·마감으로 재신청이 불가능한 경우', () => {
    function arrangeCancelledReapply() {
      tournamentApplyApiMocks.useV1MyRegistrations.mockReturnValue({
        data: [makeRegistration()],
        isLoading: false,
      });
      const createRegistrationMutateAsync = vi.fn();
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({
        mutateAsync: createRegistrationMutateAsync,
        isPending: false,
      });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({
        mutateAsync: vi.fn(),
        isPending: false,
      });
      return createRegistrationMutateAsync;
    }

    it('입금대기 팀이 정원을 채운 대회에서는 이유를 알려주고 신청을 만들지 않는다', async () => {
      // 확정 5 + 입금대기 3 = 정원 8 → 목록엔 "5 / 8"로 보여도 서버는 409로 막는다.
      //
      // **유료로 둔다.** 기본 픽스처는 참가비 0원인데, 무료 대회에서 기다리는 것은 입금이
      // 아니라 운영자 확인이라 라벨이 "확인대기" 다. 이 테스트가 검증하려는 건 입금대기가
      // 정원을 쥐는 시나리오이므로 참가비를 준다 — 안 그러면 테스트 이름과 화면이 어긋난다.
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ teamCount: 8, confirmedCount: 5, pendingPaymentCount: 3, entryFee: 20000 }),
        isLoading: false,
        isError: false,
        error: null,
      });
      const createRegistrationMutateAsync = arrangeCancelledReapply();

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      expect(await screen.findByText(/입금대기 3팀이 자리를 잡고 있어요/)).toBeInTheDocument();

      fireEvent.click((await screen.findAllByRole('radio'))[0]);
      const nextButtons = await screen.findAllByRole('button', { name: /^다음 단계/ });
      nextButtons.forEach((button) => expect(button).toBeDisabled());
      fireEvent.click(nextButtons[0]);

      // 약관 단계로 넘기지 않고, 서버를 헛되게 호출하지도 않는다.
      await waitFor(() => {
        expect(screen.getAllByText(/입금대기 3팀이 자리를 잡고 있어요/).length).toBeGreaterThan(0);
      });
      expect(createRegistrationMutateAsync).not.toHaveBeenCalled();
      expect(screen.queryByLabelText('전체 동의')).not.toBeInTheDocument();
    });

    it('신청 마감 시각이 지난 대회에서도 같은 기준으로 막는다', async () => {
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ registrationDeadlineAt: '2020-01-01T00:00:00.000Z' }),
        isLoading: false,
        isError: false,
        error: null,
      });
      const createRegistrationMutateAsync = arrangeCancelledReapply();

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      expect(await screen.findByText('신청이 마감돼서 새로 신청할 수 없어요.')).toBeInTheDocument();
      fireEvent.click((await screen.findAllByRole('radio'))[0]);
      const nextButtons = await screen.findAllByRole('button', { name: /^다음 단계/ });
      nextButtons.forEach((button) => expect(button).toBeDisabled());
      fireEvent.click(nextButtons[0]);
      expect(createRegistrationMutateAsync).not.toHaveBeenCalled();
    });

    it('마감된 대회라도 이미 낸 신청이 있는 팀은 \'다음\'이 켜져 있고 새 신청 팀만 꺼진다', async () => {
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ registrationDeadlineAt: '2020-01-01T00:00:00.000Z' }),
        isLoading: false,
        isError: false,
        error: null,
      });
      tournamentApplyApiMocks.useV1MyTeams.mockReturnValue({
        data: {
          items: [makeTeam(), makeTeam({ teamId: 'team-2', membershipId: 'membership-2', name: '성수 2군' })],
        },
        isLoading: false,
      });
      // team-1 은 이미 확정(내 신청으로 이동), team-2 는 취소(새 신청 필요) — 새 신청만 막힌다.
      tournamentApplyApiMocks.useV1MyRegistrations.mockReturnValue({
        data: [
          makeRegistration({ id: 'registration-confirmed', status: 'confirmed' }),
          makeRegistration({ id: 'registration-cancelled', teamId: 'team-2', status: 'cancelled' }),
        ],
        isLoading: false,
      });
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      const radios = await screen.findAllByRole('radio');
      fireEvent.click(radios[0]);
      (await screen.findAllByRole('button', { name: /^다음 단계/ })).forEach((button) => expect(button).toBeEnabled());
      fireEvent.click(radios[1]);
      (await screen.findAllByRole('button', { name: /^다음 단계/ })).forEach((button) => expect(button).toBeDisabled());
    });

    it('정원에 여유가 있으면 그대로 재신청을 진행한다', async () => {
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ teamCount: 8, confirmedCount: 5, pendingPaymentCount: 0 }),
        isLoading: false,
        isError: false,
        error: null,
      });
      tournamentApplyApiMocks.useV1MyRegistrations.mockReturnValue({
        data: [makeRegistration()],
        isLoading: false,
      });
      const createRegistrationMutateAsync = vi
        .fn()
        .mockResolvedValue({ id: 'registration-reactivated', status: 'draft' });
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({
        mutateAsync: createRegistrationMutateAsync,
        isPending: false,
      });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({
        mutateAsync: vi.fn(),
        isPending: false,
      });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      fireEvent.click((await screen.findAllByRole('radio'))[0]);
      const nextButtons = await screen.findAllByRole('button', { name: /^다음 단계/ });
      nextButtons.forEach((button) => expect(button).toBeEnabled());
      fireEvent.click(nextButtons[0]);

      await waitFor(() => {
        expect(createRegistrationMutateAsync).toHaveBeenCalledWith({ teamId: 'team-1' });
      });
    });
  });

  describe('휴대폰 본인인증 게이트', () => {
    it('미인증 사용자는 신청 위저드 대신 인증 유도 화면을 보고, 인증 후 이 화면으로 돌아온다', async () => {
      tournamentApplyApiMocks.useV1AuthMe.mockReturnValue({
        data: { verification: { phoneVerified: false } },
      });
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      const cta = await screen.findByRole('link', { name: '본인인증 하러 가기' });
      expect(cta).toHaveAttribute(
        'href',
        `/my/phone-verify?redirect=${encodeURIComponent('/tournaments/tournament-1/apply')}`,
      );
      // 위저드로 진입시키지 않는다 — 서버도 submit 에서 막으므로 화면만 열어두면 헛걸음이 된다.
      expect(screen.queryAllByRole('button', { name: /^다음 단계/ })).toHaveLength(0);
    });

    it('이미 인증한 사용자는 게이트 없이 신청 위저드로 들어간다', async () => {
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      expect(screen.queryByRole('link', { name: '본인인증 하러 가기' })).not.toBeInTheDocument();
      expect((await screen.findAllByRole('button', { name: /^다음 단계/ })).length).toBeGreaterThan(0);
    });
  });

  // route-chrome 테이블(fragments/tournaments-extra.ts)의 backHref는 이 라우트에서 항상
  // '/tournaments/tournament-1'(대회 상세) 고정값이다 — `?team=` 딥링크로 들어온 경우엔
  // 셸 topbar 뒤로가기가 '/tournaments/tournament-1/my'로 가야 한다(내 신청 페이지에서
  // 팀을 골라 들어온 흐름이므로). 이 분기가 깨지면(예: applyBackHref 계산이 원복되면)
  // 아래 두 단언 중 하나가 red가 된다.
  describe('셸 backHref override', () => {
    // 페이지를 먼저 완전히 커밋시켜 레이아웃 이펙트가 store에 게시하게 한 뒤 Probe를 별도로
    // 마운트한다 — Probe가 첫 렌더에서 바로 최신 값을 읽는다.
    it('`?team=` 없이 진입하면 override를 밀어넣지 않아 테이블 기본값(대회 상세)이 유지된다', () => {
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      const probe = render(<BackHrefProbe />);

      expect(probe.getByTestId('probe-backhref')).toHaveTextContent('/tournaments/tournament-1');
    });

    it('`?team=X`로 진입하면 backHref override가 "내 신청" 페이지를 가리킨다', () => {
      searchParams = new URLSearchParams('team=team-1');
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      const probe = render(<BackHrefProbe />);

      expect(probe.getByTestId('probe-backhref')).toHaveTextContent('/tournaments/tournament-1/my');
    });
  });

  describe('"대회 상세로 돌아가기" CTA는 상세 경로만 쓴다', () => {
    it('대회 정보를 못 불러왔을 때의 CTA는 주소에 옛 from 이 남아 있어도 상세 경로만 쓴다', async () => {
      searchParams = new URLSearchParams({ from: '/home' });
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: undefined,
        isLoading: false,
        isError: true,
        error: new Error('network'),
        refetch: vi.fn(),
      });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      const cta = await screen.findByRole('link', { name: '대회 상세로 돌아가기' });
      expect(cta).toHaveAttribute('href', '/tournaments/tournament-1');
    });

    it('본인인증 게이트의 CTA도 상세 경로만 쓴다', async () => {
      searchParams = new URLSearchParams({ from: '/home' });
      tournamentApplyApiMocks.useV1AuthMe.mockReturnValue({
        data: { verification: { phoneVerified: false } },
      });
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      const cta = await screen.findByRole('link', { name: '대회 상세로 돌아가기' });
      expect(cta).toHaveAttribute('href', '/tournaments/tournament-1');
    });

    it('신청을 받지 않는 대회에 들어오면 CTA는 상세 경로만 쓴다', async () => {
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ status: 'in_progress' }),
        isLoading: false,
        isError: false,
        error: null,
      });
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      const cta = await screen.findByRole('link', { name: '대회 상세로 돌아가기' });
      expect(cta).toHaveAttribute('href', '/tournaments/tournament-1');
    });

    it('리그면 CTA 가 "리그 상세로 돌아가기"이고 리그 상세 경로로 간다', async () => {
      searchParams = new URLSearchParams({ from: '/home' });
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ kind: 'regular_league', status: 'completed' }),
        isLoading: false,
        isError: false,
        error: null,
      });
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      const cta = await screen.findByRole('link', { name: '리그 상세로 돌아가기' });
      expect(cta).toHaveAttribute('href', '/tournaments/tournament-1');
      expect(screen.queryByText(/대회 상세로 돌아가기/)).not.toBeInTheDocument();
    });

    it('리그의 본인인증 게이트도 "리그 신청은…"이라고 말한다', async () => {
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ kind: 'regular_league', status: 'open' }),
        isLoading: false,
        isError: false,
        error: null,
      });
      tournamentApplyApiMocks.useV1AuthMe.mockReturnValue({
        data: { verification: { phoneVerified: false } },
      });
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      expect(await screen.findByText(/리그 신청은 휴대폰 본인인증을 마친 계정만/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: '리그 상세로 돌아가기' })).toHaveAttribute('href', '/tournaments/tournament-1');
    });
  });

  describe('동의 단계 문구의 대회·리그 이름 (MD-QA #98)', () => {
    // 리그는 마감이 없으면 신청을 받지 않는다 — 열려 있어야 동의 단계까지 간다.
    const OPEN_DEADLINE = '2099-01-01T00:00:00.000Z';

    const CONSENT_TERMS = {
      data: {
        context: 'tournament_application',
        ready: true,
        compliance: null,
        items: [
          { documentId: '11111111-1111-4111-8111-111111111111', code: 'tournament_rules', title: '대회 규정 및 안내사항 동의', subtitle: '대회 참가 기준', content: '대회 규정 본문', version: 'v1.1', requirement: 'required' },
          { documentId: '33333333-3333-4333-8333-333333333333', code: 'tournament_refund', title: '참가비 입금·취소·환불 정책 동의', subtitle: '환불 기준', content: '환불 본문', version: 'v1.1', requirement: 'required' },
          { documentId: '44444444-4444-4444-8444-444444444444', code: 'tournament_record_disclosure', title: '대회 경기 기록 공개 동의', subtitle: '선택 공개', content: '공개 본문', version: 'v1.1', requirement: 'optional' },
        ],
      },
      isPending: false,
      isError: false,
    };

    it.each([
      ['regular_league', '리그', '대회'],
      ['regular_tournament', '대회', '리그'],
    ] as const)('%s 신청의 동의 항목은 "%s"라고 말한다', async (kind, noun, other) => {
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ kind, registrationDeadlineAt: OPEN_DEADLINE }),
        isLoading: false,
        isError: false,
        error: null,
      });
      tournamentApplyApiMocks.useV1CurrentTerms.mockReturnValue(CONSENT_TERMS);

      await openAgreementsStep();

      expect(screen.getByText(`${noun} 규정 및 안내사항 동의`)).toBeInTheDocument();
      expect(screen.getByText(`${noun} 경기 기록 공개 동의`)).toBeInTheDocument();
      expect(screen.getByText(`${noun} 참가 기준`)).toBeInTheDocument();
      expect(screen.getByText(new RegExp(`^${noun} 신청에 필요한 필수 동의`))).toBeInTheDocument();
      expect(screen.getByText(`이 ${noun}는 무료로 참가할 수 있어요.`)).toBeInTheDocument();
      // 대회 이름이 없는 약관 제목은 그대로다.
      expect(screen.getByText('참가비 입금·취소·환불 정책 동의')).toBeInTheDocument();
      expect(screen.queryByText(new RegExp(`${other} (규정|경기 기록|참가 기준)`))).not.toBeInTheDocument();
    });

    it('리그 신청에서 약관 전문 창을 열어도 제목은 리그이고 본문은 동의한 원문 그대로다', async () => {
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ kind: 'regular_league', registrationDeadlineAt: OPEN_DEADLINE }),
        isLoading: false,
        isError: false,
        error: null,
      });
      tournamentApplyApiMocks.useV1CurrentTerms.mockReturnValue(CONSENT_TERMS);

      await openAgreementsStep();
      fireEvent.click(screen.getByRole('button', { name: '리그 규정 및 안내사항 동의 내용 보기' }));

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('리그 규정 및 안내사항 동의')).toBeInTheDocument();
      expect(within(dialog).getByText('대회 규정 본문')).toBeInTheDocument();
    });
  });

  // 내 신청 화면과 같이 쓰는 문구(getTournamentTeamEmptyState) — 리그면 "리그"라고 부른다.
  describe('신청할 수 있는 팀이 없을 때의 안내', () => {
    beforeEach(() => {
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      tournamentApplyApiMocks.useV1MyTeams.mockReturnValue({
        data: { items: [makeTeam({ sport: { sportId: 'sport-running', name: '러닝' } })] },
        isLoading: false,
      });
    });

    it.each([
      ['regular_league', '이 리그에 신청할 수 있는 팀이 없어요', '리그와 같은 종목'],
      ['regular_tournament', '이 대회에 신청할 수 있는 팀이 없어요', '대회와 같은 종목'],
    ] as const)('%s 는 "%s"', async (kind, title, description) => {
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ kind, status: 'open' }),
        isLoading: false,
        isError: false,
        error: null,
      });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      expect(await screen.findByText(title)).toBeInTheDocument();
      expect(screen.getByText(new RegExp(description))).toBeInTheDocument();
    });
  });
  // 성별 부문에 그 성별 팀원이 없는 팀은 서버가 신청 생성에서 거절한다(TEAM_GENDER_INELIGIBLE).
  // 화면은 팀 선택 단계에 머물며 서버 문구를 그 신청의 이름(대회·리그)으로 보여 준다.
  describe('성별 부문 거절', () => {
    const SERVER_MESSAGE = '여성부 대회에는 여성 팀원이 있는 팀만 신청할 수 있어요.';

    function arrangeRejectedCreate(kind: 'regular_league' | 'regular_tournament') {
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ kind, genderCategory: 'female', registrationDeadlineAt: '2099-01-01T00:00:00.000Z' }),
        isLoading: false,
        isError: false,
        error: null,
      });
      const createRegistrationMutateAsync = vi.fn().mockRejectedValue({
        response: { data: { code: 'TEAM_GENDER_INELIGIBLE', message: SERVER_MESSAGE } },
      });
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({
        mutateAsync: createRegistrationMutateAsync,
        isPending: false,
      });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      return createRegistrationMutateAsync;
    }

    it.each([
      ['regular_league', '여성부 리그에는 여성 팀원이 있는 팀만 신청할 수 있어요.'],
      ['regular_tournament', SERVER_MESSAGE],
    ] as const)('%s 는 팀 선택 단계에서 거절 이유를 알리고 약관 단계로 넘기지 않는다', async (kind, shown) => {
      const createRegistrationMutateAsync = arrangeRejectedCreate(kind);

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      const [nextButton] = await screen.findAllByRole('button', { name: /^다음 단계/ });
      fireEvent.click(nextButton);

      expect(await screen.findByRole('alert')).toHaveTextContent(shown);
      expect(createRegistrationMutateAsync).toHaveBeenCalledWith({ teamId: 'team-1' });
      expect(screen.queryByLabelText('전체 동의')).not.toBeInTheDocument();
    });
  });

  // 서버는 팀 성별이 비었거나 부문과 맞지 않으면 신청 생성을 거절한다 — 누르기 전에 이유와 팀 설정 길을 보인다.
  describe('팀 성별 사전 안내', () => {
    const TEAM_GENDER: Record<string, string | null> = {};

    beforeEach(() => {
      for (const key of Object.keys(TEAM_GENDER)) delete TEAM_GENDER[key];
      tournamentApplyApiMocks.useV1TeamDetail.mockImplementation((teamId: string) => ({
        data: teamId in TEAM_GENDER ? { profile: { genderRule: TEAM_GENDER[teamId] } } : undefined,
      }));
    });

    function arrange(genderCategory: V1TournamentDetail['genderCategory'], kind: V1TournamentDetail['kind'] = 'regular_tournament') {
      tournamentApplyApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament({ genderCategory, kind }),
        isLoading: false,
        isError: false,
        error: null,
      });
      const create = vi.fn().mockResolvedValue({ id: 'registration-1', status: 'draft' });
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: create, isPending: false });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      return create;
    }

    it('성별을 정하지 않은 팀은 이유와 팀 설정 바로가기를 보이고 다음 버튼을 막는다 — 구분 없는 대회도 마찬가지', async () => {
      TEAM_GENDER['team-1'] = null;
      const create = arrange('mixed');

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      expect(await screen.findByText('팀 성별을 먼저 정해 주세요')).toBeInTheDocument();
      expect(screen.getByText('팀 설정에서 성별을 정하면 대회에 신청할 수 있어요.')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: '팀 설정에서 성별 정하기' })).toHaveAttribute('href', '/teams/team-1/edit');
      const nextButtons = screen.getAllByRole('button', { name: /^다음 단계/ });
      expect(nextButtons.length).toBeGreaterThan(0);
      for (const button of nextButtons) {
        expect(button).toBeDisabled();
        // 막힌 이유가 버튼의 설명으로 이어진다 — 이유 문장이 목록 아래 화면 밖에 있어도 보조기기는 버튼에서 이유를 듣는다.
        expect(button).toHaveAccessibleDescription(/팀 성별을 먼저 정해 주세요/);
        fireEvent.click(button);
      }
      expect(create).not.toHaveBeenCalled();
    });

    it('부문과 맞지 않는 팀은 서버와 같은 이유를 말하고 막는다 — 리그는 리그라고 부른다', async () => {
      TEAM_GENDER['team-1'] = '남';
      arrange('female', 'regular_league');

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      expect(await screen.findByText('여성부 리그에는 남성팀이 신청할 수 없어요.')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: '팀 설정에서 성별 정하기' })).toBeInTheDocument();
      for (const button of screen.getAllByRole('button', { name: /^다음 단계/ })) expect(button).toBeDisabled();
    });

    it('부문에 맞는 팀과 팀 정보를 아직 못 받은 팀은 안내 없이 신청을 시작할 수 있다', async () => {
      TEAM_GENDER['team-1'] = '여';
      const create = arrange('female');

      const view = render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      const [nextButton] = await screen.findAllByRole('button', { name: /^다음 단계/ });
      expect(nextButton).toBeEnabled();
      expect(screen.queryByText('팀 성별을 먼저 정해 주세요')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: '팀 설정에서 성별 정하기' })).not.toBeInTheDocument();
      fireEvent.click(nextButton);
      await waitFor(() => expect(create).toHaveBeenCalledWith({ teamId: 'team-1' }));
      view.unmount();

      delete TEAM_GENDER['team-1'];
      arrange('female');
      render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      const [loadingNext] = await screen.findAllByRole('button', { name: /^다음 단계/ });
      expect(loadingNext).toBeEnabled();
      expect(screen.queryByText('팀 성별을 먼저 정해 주세요')).not.toBeInTheDocument();
    });

    it('팀을 바꾸면 고른 팀의 성별로 다시 판정한다', async () => {
      TEAM_GENDER['team-1'] = null;
      TEAM_GENDER['team-2'] = '성별 무관';
      arrange('mixed');
      tournamentApplyApiMocks.useV1MyTeams.mockReturnValue({
        data: { items: [makeTeam(), makeTeam({ teamId: 'team-2', membershipId: 'membership-2', name: '성수 2군' })] },
        isLoading: false,
      });

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      expect(await screen.findByText('팀 성별을 먼저 정해 주세요')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('radio', { name: /성수 2군/ }));

      expect(screen.queryByText('팀 성별을 먼저 정해 주세요')).not.toBeInTheDocument();
      for (const button of screen.getAllByRole('button', { name: /^다음 단계/ })) expect(button).toBeEnabled();
    });

    describe('처음 골라 두는 팀은 신청할 수 있는 팀이다', () => {
      const teams = (...genders: Array<string | null | undefined>) => ({
        data: {
          items: genders.map((genderRule, index) => makeTeam({
            teamId: `team-${index + 1}`,
            membershipId: `membership-${index + 1}`,
            name: `성수 ${index + 1}군`,
            ...(genderRule === undefined ? {} : { genderRule }),
          })),
        },
        isLoading: false,
      });
      const checkedTeam = () => screen.queryByRole('radio', { checked: true });

      it('성별을 정하지 않은 앞 팀을 건너뛰고 신청할 수 있는 팀을 고른다 — 12팀 목록에서도 막힌 채로 시작하지 않는다', async () => {
        TEAM_GENDER['team-1'] = null;
        TEAM_GENDER['team-12'] = '성별 무관';
        arrange('mixed');
        tournamentApplyApiMocks.useV1MyTeams.mockReturnValue(teams(null, ...Array.from({ length: 10 }, () => null), '성별 무관'));

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);

        await waitFor(() => expect(checkedTeam()).toHaveAccessibleName(/성수 12군/));
        expect(screen.queryByText('팀 성별을 먼저 정해 주세요')).not.toBeInTheDocument();
        for (const button of screen.getAllByRole('button', { name: /^다음 단계/ })) expect(button).toBeEnabled();
      });

      it('부문과 맞지 않는 팀도 건너뛴다', async () => {
        TEAM_GENDER['team-2'] = '여';
        arrange('female');
        tournamentApplyApiMocks.useV1MyTeams.mockReturnValue(teams('남', '여'));

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);

        await waitFor(() => expect(checkedTeam()).toHaveAccessibleName(/성수 2군/));
      });

      it('팀 목록 응답에 성별 칸이 없던 때(예전 캐시)는 막지 않고 첫 팀을 고른다', async () => {
        arrange('mixed');
        tournamentApplyApiMocks.useV1MyTeams.mockReturnValue(teams(undefined, undefined));

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);

        await waitFor(() => expect(checkedTeam()).toHaveAccessibleName(/성수 1군/));
      });

      it('모든 팀이 막혀 있으면 아무것도 고르지 않고, 이유를 목록 맨 위에 보이며 다음 버튼의 설명으로 잇는다', async () => {
        TEAM_GENDER['team-1'] = null;
        TEAM_GENDER['team-2'] = null;
        const create = arrange('mixed');
        tournamentApplyApiMocks.useV1MyTeams.mockReturnValue(teams(null, null));

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);

        expect(await screen.findByText('신청할 수 있는 팀이 없어요')).toBeVisible();
        expect(checkedTeam()).toBeNull();
        const list = screen.getByRole('radiogroup');
        // 이유는 목록 아래가 아니라 위에 있다 — 긴 목록에서도 첫 화면에 보인다.
        expect(screen.getByText('신청할 수 있는 팀이 없어요').compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        for (const button of screen.getAllByRole('button', { name: /^다음 단계/ })) {
          expect(button).toBeDisabled();
          expect(button).toHaveAccessibleDescription(/신청할 수 있는 팀이 없어요/);
          fireEvent.click(button);
        }
        expect(create).not.toHaveBeenCalled();
      });

      it('팀이 하나뿐이고 막혀 있으면 그 팀의 이유와 팀 설정 바로가기를 곧장 보인다', async () => {
        TEAM_GENDER['team-1'] = null;
        arrange('mixed');
        tournamentApplyApiMocks.useV1MyTeams.mockReturnValue(teams(null));

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);

        expect(await screen.findByText('팀 성별을 먼저 정해 주세요')).toBeVisible();
        expect(screen.getByRole('link', { name: '팀 설정에서 성별 정하기' })).toHaveAttribute('href', '/teams/team-1/edit');
        expect(checkedTeam()).toBeNull();
        for (const button of screen.getAllByRole('button', { name: /^다음 단계/ })) {
          expect(button).toBeDisabled();
          expect(button).toHaveAccessibleDescription(/팀 성별을 먼저 정해 주세요/);
        }
      });

      it('막힌 팀을 직접 누르면 그 팀 카드 바로 아래에 이유와 설정 길이 나오고 맨 위 안내는 거둔다', async () => {
        TEAM_GENDER['team-1'] = null;
        TEAM_GENDER['team-2'] = null;
        arrange('mixed');
        tournamentApplyApiMocks.useV1MyTeams.mockReturnValue(teams(null, null));

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);
        fireEvent.click(await screen.findByRole('radio', { name: /성수 2군/ }));

        const reason = await screen.findByText('팀 성별을 먼저 정해 주세요');
        expect(screen.queryByText('신청할 수 있는 팀이 없어요')).not.toBeInTheDocument();
        // 목록 맨 아래가 아니라 고른 카드 바로 다음 칸이다 — 목록이 길어도 누른 자리에서 이유가 보인다.
        const selectedCard = screen.getByRole('radio', { name: /성수 2군/ });
        expect(selectedCard.nextElementSibling).toContainElement(reason);
        expect(screen.getByRole('link', { name: '팀 설정에서 성별 정하기' })).toHaveAttribute('href', '/teams/team-2/edit');
        for (const button of screen.getAllByRole('button', { name: /^다음 단계/ })) {
          expect(button).toHaveAccessibleDescription(/팀 성별을 먼저 정해 주세요/);
        }
      });

      it('대조군 — 막히지 않은 팀을 고르면 설명도 안내도 없다', async () => {
        TEAM_GENDER['team-1'] = '성별 무관';
        arrange('mixed');
        tournamentApplyApiMocks.useV1MyTeams.mockReturnValue(teams('성별 무관'));

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);

        await waitFor(() => expect(checkedTeam()).toHaveAccessibleName(/성수 1군/));
        for (const button of screen.getAllByRole('button', { name: /^다음 단계/ })) {
          expect(button).toBeEnabled();
          expect(button).not.toHaveAttribute('aria-describedby');
        }
      });
    });

    describe('고른 팀이 긴 목록의 아래쪽이어도 맨 위에서 어느 팀인지 보인다', () => {
      /** `eligible` 에 든 번호의 팀만 성별이 정해져 있다 — 나머지는 막혀 있어 자동 선택이 건너뛴다. */
      const longList = (count: number, eligible: number[]) => {
        for (let n = 1; n <= count; n += 1) TEAM_GENDER[`team-${n}`] = eligible.includes(n) ? '성별 무관' : null;
        tournamentApplyApiMocks.useV1MyTeams.mockReturnValue({
          data: {
            items: Array.from({ length: count }, (_, index) => makeTeam({
              teamId: `team-${index + 1}`,
              membershipId: `membership-${index + 1}`,
              name: `성수 ${index + 1}군`,
              genderRule: eligible.includes(index + 1) ? '성별 무관' : null,
            })),
          },
          isLoading: false,
        });
      };
      const summary = () => screen.queryByText(/선택한 팀:/);
      const scrollIntoView = vi.fn();
      const originalMatchMedia = window.matchMedia;

      beforeEach(() => {
        scrollIntoView.mockReset();
        Element.prototype.scrollIntoView = scrollIntoView;
      });

      afterEach(() => {
        Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
        window.matchMedia = originalMatchMedia;
      });

      it('12팀 중 12번째가 자동으로 골라져도 목록 위에 「선택한 팀: 이름」이 있고, 모바일·태블릿에서만 보인다', async () => {
        arrange('mixed');
        longList(12, [12]);

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);

        await waitFor(() => expect(screen.getByRole('radio', { checked: true })).toHaveAccessibleName(/성수 12군/));
        const line = summary();
        expect(line).toHaveTextContent('선택한 팀: 성수 12군');
        // 목록 뒤가 아니라 앞에 있어야 첫 화면에서 보인다.
        expect(line!.compareDocumentPosition(screen.getByRole('radiogroup')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // 데스크톱에는 신청 요약 레일이 같은 말을 이미 한다.
        expect(line!.closest('.tm-hide-desktop')).not.toBeNull();
      });

      it('「바꾸기」는 고른 카드로 스크롤하고 그 카드에 포커스를 둔다', async () => {
        arrange('mixed');
        longList(12, [12]);
        render(<TournamentApplyPageClient tournamentId="tournament-1" />);
        await waitFor(() => expect(summary()).toBeInTheDocument());

        const button = screen.getByRole('button', { name: '선택한 팀 성수 12군 바꾸기' });
        expect(button).toHaveTextContent('바꾸기');
        fireEvent.click(button);

        const checked = screen.getByRole('radio', { checked: true });
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
        expect(scrollIntoView.mock.contexts[0]).toBe(checked);
        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
        expect(checked).toHaveFocus();
      });

      it('움직임 줄이기 설정이면 부드럽게 스크롤하지 않는다', async () => {
        window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;
        arrange('mixed');
        longList(12, [12]);
        render(<TournamentApplyPageClient tournamentId="tournament-1" />);
        await waitFor(() => expect(summary()).toBeInTheDocument());

        fireEvent.click(screen.getByRole('button', { name: /바꾸기$/ }));

        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' });
      });

      it('다른 팀을 고르면 같은 줄이 새 이름으로 바뀌고 줄이 새로 끼어들지 않는다(누른 자리가 밀리지 않게)', async () => {
        arrange('mixed');
        longList(12, [3, 12]);
        render(<TournamentApplyPageClient tournamentId="tournament-1" />);
        await waitFor(() => expect(summary()).toHaveTextContent('선택한 팀: 성수 3군'));
        const line = summary();

        fireEvent.click(screen.getByRole('radio', { name: /성수 12군/ }));

        await waitFor(() => expect(summary()).toHaveTextContent('선택한 팀: 성수 12군'));
        expect(summary()).toBe(line);
      });

      // 경계: 5팀부터 줄이 있고 4팀까지는 없다 — 고른 팀이 마지막 칸이어도 같다.
      it.each([
        [4, false],
        [5, true],
      ])('팀이 %i개이고 마지막 팀이 골라졌을 때 줄이 있는가: %s', async (count, hasRow) => {
        arrange('mixed');
        longList(count, [count]);

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);

        await waitFor(() => expect(screen.getByRole('radio', { checked: true })).toHaveAccessibleName(new RegExp(`성수 ${count}군`)));
        if (hasRow) expect(summary()).toHaveTextContent(`선택한 팀: 성수 ${count}군`);
        else expect(summary()).toBeNull();
      });

      describe('고른 팀이 막힌 팀이면 줄에서도 알리고 같은 안내로 잇는다', () => {
        /** 자동으로 골라진 팀(`initial`)을 확인한 뒤 `teamNumber` 팀을 직접 누른다. */
        const pick = async (teamNumber: number, initial = 6) => {
          render(<TournamentApplyPageClient tournamentId="tournament-1" />);
          await waitFor(() => expect(summary()).toHaveTextContent(`선택한 팀: 성수 ${initial}군`));
          fireEvent.click(screen.getByRole('radio', { name: new RegExp(`성수 ${teamNumber}군`) }));
          await waitFor(() => expect(summary()).toHaveTextContent(`선택한 팀: 성수 ${teamNumber}군`));
        };

        it('성별을 정하지 않은 팀 — 「성별 설정 필요」와 바꾸기 버튼의 설명', async () => {
          arrange('mixed');
          longList(6, [6]);
          await pick(2);

          const row = summary()!.parentElement!;
          expect(row).toHaveTextContent('· 성별 설정 필요');
          // 색만으로 알리지 않는다 — 글자가 본문이고 경고 색을 더한다.
          expect(within(row).getByText('· 성별 설정 필요')).toHaveStyle({ color: 'var(--orange700)' });
          const change = screen.getByRole('button', { name: /^선택한 팀 성수 2군 바꾸기/ });
          expect(change).toHaveAccessibleDescription(/팀 성별을 먼저 정해 주세요/);
        });

        it('부문이 맞지 않는 팀 — 다른 말로 알린다', async () => {
          arrange('female');
          longList(6, [6]);
          TEAM_GENDER['team-2'] = '남';
          await pick(2);

          expect(summary()!.parentElement).toHaveTextContent('· 부문이 맞지 않아요');
          expect(summary()!.parentElement).not.toHaveTextContent('성별 설정 필요');
          expect(screen.getByRole('button', { name: /^선택한 팀 성수 2군 바꾸기/ })).toHaveAccessibleDescription(/여성부/);
        });

        it('대조군 — 신청할 수 있는 팀이면 표시도 설명도 없다', async () => {
          arrange('mixed');
          longList(6, [2, 6]);
          await pick(6, 2);

          expect(summary()!.parentElement).not.toHaveTextContent('·');
          expect(screen.getByRole('button', { name: /^선택한 팀 성수 6군 바꾸기/ })).not.toHaveAttribute('aria-describedby');
        });
      });

      it('대조군 — 고른 팀이 없으면(모두 막힘) 줄도 없고 이유 안내만 있다', async () => {
        arrange('mixed');
        longList(6, []);

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);

        expect(await screen.findByText('신청할 수 있는 팀이 없어요')).toBeVisible();
        expect(summary()).toBeNull();
      });
    });

    // 「내 신청」의 「신청 시작」 링크(`?team=`)는 팀 단계를 건너뛰어 곧장 약관 단계로 가던 길이었다.
    describe('`?team=` 바로가기도 같은 기준으로 막는다', () => {
      beforeEach(() => {
        searchParams = new URLSearchParams('team=team-1');
      });

      it('성별을 정하지 않은 팀이면 약관 단계로 넘기지 않고 이유와 팀 설정 바로가기를 보인다', async () => {
        TEAM_GENDER['team-1'] = null;
        const create = arrange('mixed');

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);

        expect(await screen.findByText('팀 성별을 먼저 정해 주세요')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: '팀 설정에서 성별 정하기' })).toHaveAttribute('href', '/teams/team-1/edit');
        expect(screen.queryByLabelText('전체 동의')).not.toBeInTheDocument();
        for (const button of screen.getAllByRole('button', { name: /^다음 단계/ })) expect(button).toBeDisabled();
        expect(create).not.toHaveBeenCalled();
      });

      it('부문과 맞지 않는 팀이면 서버와 같은 이유를 말하고 약관 단계로 넘기지 않는다', async () => {
        TEAM_GENDER['team-1'] = '남';
        arrange('female');

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);

        expect(await screen.findByText('여성부 대회에는 남성팀이 신청할 수 없어요.')).toBeInTheDocument();
        expect(screen.queryByLabelText('전체 동의')).not.toBeInTheDocument();
      });

      it('부문에 맞는 팀이면 예전처럼 곧장 약관 단계로 간다 — 대조군', async () => {
        TEAM_GENDER['team-1'] = '여';
        arrange('female');

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);

        expect(await screen.findByLabelText('전체 동의')).toBeInTheDocument();
        expect(screen.queryByText('팀 성별을 먼저 정해 주세요')).not.toBeInTheDocument();
      });

      it('팀 정보를 받는 동안에는 약관 단계를 비췄다 거두지 않고 기다렸다가 판정한다', async () => {
        arrange('mixed');
        tournamentApplyApiMocks.useV1TeamDetail.mockImplementation(() => ({ data: undefined, isLoading: true }));

        const view = render(<TournamentApplyPageClient tournamentId="tournament-1" />);
        expect(screen.queryByLabelText('전체 동의')).not.toBeInTheDocument();
        expect(screen.queryByText('팀 성별을 먼저 정해 주세요')).not.toBeInTheDocument();

        tournamentApplyApiMocks.useV1TeamDetail.mockImplementation(() => ({
          data: { profile: { genderRule: null } },
          isLoading: false,
        }));
        view.rerender(
          <QueryClientProvider client={new QueryClient()}>
            <TournamentApplyPageClient tournamentId="tournament-1" />
          </QueryClientProvider>,
        );

        expect(await screen.findByText('팀 성별을 먼저 정해 주세요')).toBeInTheDocument();
        expect(screen.queryByLabelText('전체 동의')).not.toBeInTheDocument();
      });

      it('막힌 채 다른 팀을 고르면 그 선택이 유지되고 그 팀으로 신청을 시작할 수 있다', async () => {
        TEAM_GENDER['team-1'] = null;
        TEAM_GENDER['team-2'] = '성별 무관';
        const create = arrange('mixed');
        tournamentApplyApiMocks.useV1MyTeams.mockReturnValue({
          data: { items: [makeTeam(), makeTeam({ teamId: 'team-2', membershipId: 'membership-2', name: '성수 2군' })] },
          isLoading: false,
        });

        render(<TournamentApplyPageClient tournamentId="tournament-1" />);
        expect(await screen.findByText('팀 성별을 먼저 정해 주세요')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('radio', { name: /성수 2군/ }));

        expect(screen.getByRole('radio', { name: /성수 2군/ })).toBeChecked();
        expect(screen.queryByText('팀 성별을 먼저 정해 주세요')).not.toBeInTheDocument();
        const [nextButton] = screen.getAllByRole('button', { name: /^다음 단계/ });
        expect(nextButton).toBeEnabled();
        fireEvent.click(nextButton);
        await waitFor(() => expect(create).toHaveBeenCalledWith({ teamId: 'team-2' }));
      });
    });
  });

  // 서버가 신청을 거절하면 아래 배너만으로는 놓치기 쉬워 화면 가운데 확인 창으로도 사유를 알린다.
  describe('신청 거절 사유 안내', () => {
    const MESSAGE = '팀 성별을 설정한 뒤 대회에 신청할 수 있어요. 팀 설정에서 성별을 선택해 주세요.';

    function arrangeRejectedCreate() {
      const create = vi.fn().mockRejectedValue({ response: { data: { code: 'TEAM_GENDER_INELIGIBLE', message: MESSAGE } } });
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: create, isPending: false });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      return create;
    }

    it('팀 선택 단계에서 거절되면 확인 창이 사유를 알리고, 확인을 누르면 닫힌다', async () => {
      arrangeRejectedCreate();

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      const [nextButton] = await screen.findAllByRole('button', { name: /^다음 단계/ });
      fireEvent.click(nextButton);

      const dialog = await screen.findByRole('dialog', { name: '신청하지 못했어요' });
      expect(dialog).toHaveTextContent(MESSAGE);
      expect(within(dialog).queryByRole('button', { name: '취소' })).not.toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: '확인' }));
      expect(screen.queryByRole('dialog', { name: '신청하지 못했어요' })).not.toBeInTheDocument();
    });

    // 회귀: `?team=` 진입 effect 가 렌더마다 다시 돌며 submitError 를 지워, 서버가 이유를 줘도 화면에 아무것도 남지 않았다.
    it('`?team=` 로 들어와 제출이 거절돼도 사유가 사라지지 않는다 — 확인 창을 닫아도 배너에 남는다', async () => {
      searchParams = new URLSearchParams('team=team-1');
      const create = arrangeRejectedCreate();

      render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      fireEvent.click(await screen.findByLabelText('전체 동의'));
      const [submitButton] = screen.getAllByRole('button', { name: '신청하기' });
      fireEvent.click(submitButton);
      fireEvent.click(await screen.findByRole('button', { name: '확인하고 신청하기' }));

      const dialog = await screen.findByRole('dialog', { name: '신청하지 못했어요' });
      expect(dialog).toHaveTextContent(MESSAGE);
      expect(create).toHaveBeenCalledWith({ teamId: 'team-1' });
      fireEvent.click(within(dialog).getByRole('button', { name: '확인' }));
      expect(screen.queryByRole('dialog', { name: '신청하지 못했어요' })).not.toBeInTheDocument();
      expect(await screen.findByRole('alert')).toHaveTextContent(MESSAGE);
    });
  });

  // 팀 카드는 radiogroup 이다 — Tab 정차점은 선택한 팀 하나, 팀 사이 이동은 화살표 키. 권한 없는 팀(disabled)은 건너뛴다.
  describe('팀 선택 키보드 이동', () => {
    function arrangeFourTeams() {
      tournamentApplyApiMocks.useV1CreateRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      tournamentApplyApiMocks.useV1SubmitRegistration.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      tournamentApplyApiMocks.useV1MyTeams.mockReturnValue({
        data: {
          items: [
            makeTeam({ teamId: 'team-a', membershipId: 'm-a', name: '성수 1군' }),
            makeTeam({ teamId: 'team-b', membershipId: 'm-b', name: '성수 2군', role: 'member' }),
            makeTeam({ teamId: 'team-c', membershipId: 'm-c', name: '성수 3군', role: 'manager' }),
            makeTeam({ teamId: 'team-d', membershipId: 'm-d', name: '성수 4군' }),
          ],
        },
        isLoading: false,
      });
    }
    const team = (name: string) => screen.getByRole('radio', { name: new RegExp(name) });
    const press = (key: string) => fireEvent.keyDown(document.activeElement as HTMLElement, { key });

    it('선택한 팀만 Tab 정차점이고, 권한 없는 팀과 나머지 팀은 tabindex -1 이다', async () => {
      arrangeFourTeams();
      render(<TournamentApplyPageClient tournamentId="tournament-1" />);

      expect(await screen.findByRole('radio', { name: /성수 1군/ })).toBeChecked();
      expect(screen.getAllByRole('radio').map((radio) => radio.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1']);
    });

    it('↓ 는 권한 없는 팀을 건너뛰어 다음 팀으로 가고 그 팀을 고르며, 정차점도 따라간다', async () => {
      arrangeFourTeams();
      render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      const first = await screen.findByRole('radio', { name: /성수 1군/ });
      first.focus();

      press('ArrowDown');

      expect(team('성수 3군')).toHaveFocus();
      expect(team('성수 3군')).toBeChecked();
      expect(first).not.toBeChecked();
      expect(team('성수 2군')).not.toBeChecked();
      expect(screen.getAllByRole('radio').map((radio) => radio.getAttribute('tabindex'))).toEqual(['-1', '-1', '0', '-1']);
    });

    it('처음에서 ↑ 는 끝 팀으로, 끝에서 ↓ 는 처음 팀으로 돈다', async () => {
      arrangeFourTeams();
      render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      (await screen.findByRole('radio', { name: /성수 1군/ })).focus();

      press('ArrowUp');
      expect(team('성수 4군')).toHaveFocus();
      expect(team('성수 4군')).toBeChecked();

      press('ArrowDown');
      expect(team('성수 1군')).toHaveFocus();
      expect(team('성수 1군')).toBeChecked();
    });

    it('End 는 끝 팀으로, Home 은 처음 팀으로 간다', async () => {
      arrangeFourTeams();
      render(<TournamentApplyPageClient tournamentId="tournament-1" />);
      (await screen.findByRole('radio', { name: /성수 1군/ })).focus();

      press('End');
      expect(team('성수 4군')).toHaveFocus();
      press('Home');
      expect(team('성수 1군')).toHaveFocus();
    });
  });
});
