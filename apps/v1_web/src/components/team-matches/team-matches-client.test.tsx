import { fireEvent, render as renderTestingLibrary, screen, waitFor, type RenderOptions } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trackEvent } from '@/lib/analytics';
import { V1ApiError } from '@/lib/api-client';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { toKstDateString } from '@/lib/kst-calendar';
import { v1Keys } from '@/lib/query-keys';
import { enterFrom, openColdTab } from '@/test/back-origin';
import type { V1TeamMatch, V1TeamMatchViewerState } from '@/types/api';
import type { TeamMatchDetailViewModel, TeamMatchListViewModel, TeamMatchModel, TeamMatchStateViewModel } from './team-matches.types';
import { TeamMatchDetailPageClient, TeamMatchListPageClient } from './team-matches-client';
import { toTeamMatch } from './team-matches.card-model';

const TODAY = toKstDateString(new Date());

// 목록 client의 navigation snapshot은 앱과 동일한 QueryClient Provider가 필요하다.
function render(ui: ReactElement, options?: RenderOptions) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderTestingLibrary(ui, {
    ...options,
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

const {
  applyTeamMatchMutateAsync,
  withdrawTeamMatchMutateAsync,
  cancelTeamMatchMutateAsync,
  useV1WithdrawTeamMatchApplicationMock,
  routerPush,
  routerReplace,
  useV1TeamMatchMock,
  useV1TeamMatchEligibilityMock,
  useV1TeamMatchesMock,
  searchParamsRef,
} = vi.hoisted(() => {
  const withdrawTeamMatchMutateAsync = vi.fn();
  return {
    applyTeamMatchMutateAsync: vi.fn(),
    withdrawTeamMatchMutateAsync,
    cancelTeamMatchMutateAsync: vi.fn(),
    // 철회 훅은 applicationId를 **훅 생성 시점 인자**로 받는다(use-v1-api.ts) — 그래서 "어떤
    // 신청서를 철회하는지"는 mutateAsync 인자가 아니라 이 호출 인자로만 확인할 수 있다.
    useV1WithdrawTeamMatchApplicationMock: vi.fn(() => ({
      mutateAsync: withdrawTeamMatchMutateAsync,
      isPending: false,
    })),
    routerPush: vi.fn(),
    routerReplace: vi.fn(),
    useV1TeamMatchMock: vi.fn(),
    useV1TeamMatchEligibilityMock: vi.fn(),
    useV1TeamMatchesMock: vi.fn(),
    // 기본값은 빈 파라미터다 — 목록 필터 테스트만 갈아끼운다.
    searchParamsRef: { current: new URLSearchParams() },
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush, replace: routerReplace }),
  useSearchParams: () => searchParamsRef.current,
}));

const resolveChatRoomMutateMock = vi.hoisted(() => vi.fn());
// 명단 입구 계산용 내 팀 목록. 기본은 소속 팀 없음 — 명단 입구 스위트만 채운다.
const myTeamsRef = vi.hoisted(() => ({ current: undefined as { items: Array<{ teamId: string; role: string }> } | undefined }));
// 호스트의 신청 목록과 내 팀 참석명단 — 기본은 비어 있다. H6 스위트만 채운다.
const applicationsRef = vi.hoisted(() => ({ current: undefined as { items: unknown[] } | undefined }));
const applicationsFailedRef = vi.hoisted(() => ({ current: false }));
const refetchApplications = vi.hoisted(() => vi.fn());
const lineupRef = vi.hoisted(() => ({ current: undefined as Record<string, unknown> | undefined }));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1TeamMatch: useV1TeamMatchMock,
  useV1TeamMatchEligibility: useV1TeamMatchEligibilityMock,
  useV1TeamMatchApplications: () => ({ data: applicationsRef.current, isPending: false, isError: applicationsFailedRef.current, refetch: refetchApplications }),
  useV1TeamMatchLineup: () => ({ data: lineupRef.current, isSuccess: lineupRef.current !== undefined }),
  useV1MyTeams: () => ({ data: myTeamsRef.current, isPending: false }),
  useV1ApplyTeamMatch: () => ({ mutateAsync: applyTeamMatchMutateAsync, isPending: false }),
  useV1ApproveTeamMatchApplication: () => ({ mutate: vi.fn(), isPending: false }),
  useV1RejectTeamMatchApplication: () => ({ mutate: vi.fn(), isPending: false }),
  useV1CloseTeamMatch: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useV1ReopenTeamMatch: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useV1CancelTeamMatch: () => ({ mutateAsync: cancelTeamMatchMutateAsync, isPending: false }),
  useV1DeleteTeamMatch: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useV1ResolveChatRoom: () => ({ mutate: resolveChatRoomMutateMock, isPending: false }),
  useV1WithdrawTeamMatchApplication: useV1WithdrawTeamMatchApplicationMock,
  useV1TeamMatches: useV1TeamMatchesMock,
  useV1MasterSports: () => ({ data: [] }),
  useV1MasterRegions: () => ({ data: [], isPending: false }),
  useV1Profile: () => ({ data: undefined, isPending: false, isError: false }),
  useV1RecentSearches: () => ({ data: { items: [] }, isLoading: false }),
  useV1RecordSearch: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1AuthMe: () => ({ data: undefined, isPending: false }),
}));

vi.mock('./team-matches-page', () => ({
  TeamMatchDetailPageSkeleton: () => <div data-testid="team-match-detail-skeleton" />,
  TeamMatchDetailPageView: ({ model, lifecyclePanel }: { model: TeamMatchDetailViewModel; lifecyclePanel?: React.ReactNode }) => (
    <div>
      <span data-testid="team-match-lifecycle-panel">{String(Boolean(lifecyclePanel))}</span>
      <span data-testid="team-match-image">{model.match.imageUrl}</span>
      <span data-testid="team-match-mode">{model.mode}</span>
      <span data-testid="team-match-detail-back-href">{model.detailBackHref}</span>
      <span data-testid="team-match-status-label">{model.statusLabel}</span>
      <span data-testid="team-match-apply-label">{model.applyLabel}</span>
      <span data-testid="team-match-apply-confirm">{model.applyConfirm?.title ?? ''}</span>
      <span data-testid="team-match-description">{model.match.description}</span>
      <span data-testid="team-match-address">{model.match.place?.address ?? ''}</span>
      <span data-testid="team-match-cost">{model.match.cost}</span>
      <span data-testid="team-match-opponent-cost">{model.match.opponentCost}</span>
      <span data-testid="team-match-manner">{model.match.manner}</span>
      <span data-testid="team-match-wins">{model.match.wins}</span>
      <span data-testid="team-match-applicant-count">{model.match.applicantTeams.length}</span>
      <span data-testid="team-match-away-logo">{model.match.applicantTeams[0]?.logoUrl}</span>
      <span data-testid="team-match-away-meta">{model.match.applicantTeams[0]?.meta}</span>
      <span data-testid="team-match-away-trust">{model.match.applicantTeams[0]?.trustState}</span>
      <span data-testid="team-match-host-actions">{model.hostActions?.map((action) => action.label).join(',')}</span>
      <span data-testid="team-match-host-action-details">{JSON.stringify(model.hostActions?.map((action) => ({ label: action.label, description: action.description, confirm: action.confirm ?? null })) ?? null)}</span>
      <span data-testid="team-match-next-action">{model.nextAction?.label}</span>
      {model.operateAction && <a href={model.operateAction.href}>{model.operateAction.label}</a>}
      <span data-testid="team-match-status-caption">{model.statusCaption}</span>
      <span data-testid="team-match-manage-menu">{JSON.stringify(model.manageMenu ?? null)}</span>
      <span data-testid="team-match-progress">{JSON.stringify(model.progress ?? null)}</span>
      <span data-testid="team-match-my-application-team" data-logo={model.myApplicationTeam?.logoUrl ?? ''}>{model.myApplicationTeam?.name}</span>
      <span data-testid="team-match-viewer-applicant-side">{String(model.viewerOnApplicantSide === true)}</span>
      <span data-testid="team-match-viewer-participant">{String(model.viewerIsParticipant)}</span>
      <span data-testid="team-match-reportable">{String(Boolean(model.reportable))}</span>
      {model.applicationsError ? <button onClick={model.applicationsError.retry}>신청 목록 다시 불러오기</button> : null}
      <span data-testid="team-match-applicants">{JSON.stringify(model.match.applicantTeams.map(({ name, applicationStatus, appliedByName, message }) => ({ name, applicationStatus, appliedByName, message })))}</span>
      {model.applyTeamPicker ? (
        <div data-testid="team-match-apply-picker" data-default-team={model.applyTeamPicker.defaultTeamId} data-logos={model.applyTeamPicker.teams.map((team) => team.logoUrl ?? '').join('|')}>
          {model.applyTeamPicker.teams.map((team) => `${team.name}:${team.roleLabel}:${team.eligible ? '' : team.reason}`).join('|')}
          <button onClick={() => { void model.applyTeamPicker?.submit('team-b', '한마디'); }}>시트로 신청</button>
        </div>
      ) : null}
      <span data-testid="team-match-cancel-confirm">{JSON.stringify(model.hostActions?.find((action) => action.label === '팀매치 취소')?.confirm ?? null)}</span>
      {(['일정이 바뀌었어요', ''] as const).map((reason) => (
        <button key={reason} onClick={() => { void model.hostActions?.find((action) => action.label === '팀매치 취소')?.onClick(reason); }}>
          {`취소 실행(${reason || '사유 없음'})`}
        </button>
      ))}
      {model.onApply && <button onClick={model.onApply}>상대팀 신청</button>}
      {model.resultAction && <a href={model.resultAction.href}>{model.resultAction.label}</a>}
      {model.reviewAction && <a href={model.reviewAction.href}>{model.reviewAction.label}</a>}
      <span data-testid="team-match-chat-label">{model.chatLabel}</span>
      {model.onChat && <button onClick={model.onChat}>채팅 열기</button>}
      {model.lineupAction && (
        <a data-testid="lineup-action" data-kind={model.lineupAction.kind} href={model.lineupAction.href}>
          명단
        </a>
      )}
    </div>
  ),
  TeamMatchListPageView: ({ model }: { model: TeamMatchListViewModel }) => (
    <div>
      <span data-testid={'team-match-order'}>{model.matches.map((match) => match.title).join('|')}</span>
      <span data-testid="team-match-states">{model.matches.map((match) => match.status).join('|')}</span>
      <span data-testid="team-match-count">{model.matches.length}</span>
      <span data-testid="team-match-sport-counts">{model.sports.map((sport) => `${sport.label}:${sport.count}`).join('|')}</span>
      {model.hasNext && model.onLoadMore ? <button onClick={model.onLoadMore}>더 보기</button> : null}
    </div>
  ),
  TeamMatchStatePageView: ({ model }: { model: TeamMatchStateViewModel }) => (
    <div data-testid="state-view">
      <h1>{model.title}</h1>
      <p>{model.description}</p>
      {model.retry ? <button onClick={model.retry}>다시 불러오기</button> : null}
    </div>
  ),
}));

describe('TeamMatchDetailPageClient — GA events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        imageUrl: '/uploads/team-match-cover.webp',
        sportName: '풋살',
        sport: { sportId: 'sport-futsal', name: '풋살' },
        placeName: '서울 풋살장',
        startsAt: '2026-08-01T10:00:00.000Z',
        capacityText: '1/2',
        // 'open'은 V1TeamMatchApiStatus에 없는 값이다(recruiting|closed|matched|cancelled|
        // completed|expired) — 신청 가능한 매치를 뜻하려면 'recruiting'이어야 getApplyAction의
        // status 게이트(그룹 A 수정)를 실제로 통과한다.
        status: 'recruiting',
        viewerState: 'none',
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
      },
      isError: false,
    });
    useV1TeamMatchEligibilityMock.mockReturnValue({
      data: {
        teamMatchId: 'team-match-1',
        requiresApproval: true,
        requiresPayment: false,
        teams: [
          { teamId: 'team-mine', name: '내 팀', role: 'owner', eligible: true, reasonCode: '', applicationId: null },
        ],
      },
      isSuccess: true,
    });
    applyTeamMatchMutateAsync.mockResolvedValue({ applicationId: 'app-1' });
  });

  it('fires team_match_apply_complete after a successful opponent-team application', async () => {
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    fireEvent.click(screen.getByRole('button', { name: '시트로 신청' }));

    await waitFor(() => {
      expect(applyTeamMatchMutateAsync).toHaveBeenCalledWith({ applicantTeamId: 'team-b', message: '한마디' });
    });
    expect(trackEvent).toHaveBeenCalledWith('team_match_apply_complete', { teamMatchId: 'team-match-1' });
  });

  it('maps the API image URL into the detail view model', () => {
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-image')).toHaveTextContent('/uploads/team-match-cover.webp');
  });

  it('does not present an unrelated viewer as approved after another team is matched', () => {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        placeName: '서울 풋살장',
        status: 'matched',
        startsAt: new Date(Date.now() + 3600_000).toISOString(),
        viewerState: 'rejected',
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
      },
      isError: false,
    });
    useV1TeamMatchEligibilityMock.mockReturnValue({
      data: {
        teamMatchId: 'team-match-1',
        requiresApproval: true,
        requiresPayment: false,
        teams: [
          { teamId: 'team-mine', name: '내 팀', role: 'owner', eligible: false, reasonCode: 'MATCHED_ALREADY', applicationId: 'app-rejected' },
        ],
      },
      isSuccess: true,
    });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-mode')).toHaveTextContent('default');
    expect(screen.getByTestId('team-match-status-label')).toHaveTextContent('상대팀 확정');
    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('신청 불가');
    expect(screen.queryByText('승인 완료')).not.toBeInTheDocument();
  });

  it('지정 종료 시각이 지나면 종료 확인 중을 보여주면서 경기 기록 진입은 유지한다', () => {
    const now = Date.now();
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        placeName: '서울 풋살장',
        status: 'matched',
        displayState: 'matched',
        startsAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
        endsAt: new Date(now - 60_000).toISOString(),
        viewerState: 'host_team',
        viewer: {
          state: 'host_team',
          manageableHostTeam: true,
          manageableOpponentTeam: false,
          participantMember: true,
          eligibleTeams: [],
        },
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
        approvedOpponentTeam: { teamId: 'team-away', name: '상대 팀' },
      },
      isError: false,
    });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-status-label')).toHaveTextContent('종료 확인 중');
    expect(screen.getByRole('link', { name: '경기 기록 보기' })).toHaveAttribute(
      'href',
      '/team-matches/team-match-1/result',
    );
  });

  it('플랫폼 HOME 팀을 모집 운영자로 표시하지 않는다', () => {
    // 롤링 배포 중 구 API가 host_team을 내려도 Web이 관리 CTA를 복구하지 않아야 한다.
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '플랫폼 풋살 매치',
        sportName: '풋살',
        placeName: '서울 풋살장',
        status: 'matched',
        platformManaged: true,
        startsAt: new Date(Date.now() + 3600_000).toISOString(),
        viewerState: 'host_team',
        viewer: {
          state: 'host_team',
          manageableHostTeam: true,
          manageableOpponentTeam: false,
          participantMember: true,
          eligibleTeams: [],
          manageRoute: null,
        },
        hostTeam: { teamId: 'team-home', name: 'HOME 참가팀' },
        approvedOpponentTeam: {
          teamId: 'team-away',
          name: 'AWAY 참가팀',
          logoUrl: '/uploads/away-logo.png',
          sportName: '풋살',
          levelLabel: '중급',
          trustState: 'verified',
          ratingScore: 4.5,
          wins: 7,
        },
      },
      isError: false,
      isPlaceholderData: false,
    });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-mode')).toHaveTextContent('default');
    expect(screen.getByTestId('team-match-status-label')).toHaveTextContent('상대팀 확정');
    // 모집 운영자는 아니지만 참가팀 멤버다(participantMember) — '신청 불가'가 아니라 자기 팀 경기로 읽힌다.
    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('우리 팀 경기예요');
    expect(screen.getByTestId('team-match-host-actions')).toBeEmptyDOMElement();
    expect(screen.getByTestId('team-match-away-logo')).toHaveTextContent('/uploads/away-logo.png');
    expect(screen.getByTestId('team-match-away-meta')).toHaveTextContent('팀 평점 4.5 · 7승');
    expect(screen.getByTestId('team-match-away-trust')).toHaveTextContent('verified');
    expect(screen.getByTestId('team-match-away-meta')).not.toHaveTextContent('승인된 상대팀');
    expect(screen.queryByText('매치 관리')).not.toBeInTheDocument();
    expect(screen.queryByText('내가 만든 팀매치')).not.toBeInTheDocument();
  });

  it('종목이 다른 팀만 있으면 "팀 만들기" 유도 대신 종목이 다르다는 사유를 보여준다', () => {
    // status는 beforeEach 기준 'recruiting'이라 신청 마감 분기(status !== 'recruiting')를
    // 타지 않고 reasonLabel(reasonCode)까지 도달한다. eligible:false + SPORT_MISMATCH인
    // 팀이 teams 배열의 유일한 항목이므로 selectedEligibility는 teams[0]로 이 팀을 고른다
    // (hasNoTeam은 배열이 비어있지 않아 false — "팀을 만들고 신청할 수 있어요" fallback으로
    // 새지 않는다).
    useV1TeamMatchEligibilityMock.mockReturnValue({
      data: {
        teamMatchId: 'team-match-1',
        requiresApproval: true,
        requiresPayment: false,
        teams: [
          { teamId: 'team-mine', name: '내 팀', role: 'owner', eligible: false, reasonCode: 'SPORT_MISMATCH', applicationId: null },
        ],
      },
      isSuccess: true,
    });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('이 팀매치와 종목이 다른 팀이에요');
  });
});

// L13 — 팀원이 자기 팀 경기를 열면 하단 고정 버튼이 회색 "신청 불가" 였다. 자기 팀 경기에는
// '신청'이라는 말이 붙지 않아야 하고, 참가팀 멤버가 아닌 사람은 그대로여야 한다.
describe('TeamMatchDetailPageClient — 참가팀 멤버가 자기 팀 경기를 볼 때 (L13)', () => {
  function mockMatch(status: 'matched' | 'recruiting', participantMember: boolean) {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        placeName: '서울 풋살장',
        startsAt: '2026-10-01T10:00:00.000Z',
        status,
        displayState: status,
        viewer: { state: 'none', manageableHostTeam: false, manageableOpponentTeam: false, participantMember },
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
        approvedOpponentTeam: status === 'matched' ? { teamId: 'team-away', name: '상대 팀' } : null,
      },
      isError: false,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useV1TeamMatchEligibilityMock.mockReturnValue({
      data: {
        teamMatchId: 'team-match-1',
        requiresApproval: true,
        requiresPayment: false,
        teams: [{ teamId: 'team-mine', name: '내 팀', role: 'owner', eligible: true, reasonCode: '', applicationId: null }],
      },
      isSuccess: true,
    });
  });

  it('상대가 정해진 자기 팀 경기는 "신청 불가" 대신 우리 팀 경기라고 말하고 누를 액션이 없다', () => {
    mockMatch('matched', true);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('우리 팀 경기예요');
    expect(screen.queryByRole('button', { name: '상대팀 신청' })).not.toBeInTheDocument();
  });

  it('모집 중인 자기 팀 경기에서도 신청 버튼이 나오지 않는다', () => {
    mockMatch('recruiting', true);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('우리 팀 경기예요');
    expect(screen.queryByRole('button', { name: '상대팀 신청' })).not.toBeInTheDocument();
  });

  it('대조군 — 참가팀 멤버가 아니면 종전대로 "신청 불가"이고, 모집 중이면 신청할 수 있다', () => {
    mockMatch('matched', false);
    const { unmount } = render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);
    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('신청 불가');
    unmount();

    mockMatch('recruiting', false);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);
    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('신청하기');
    // 신청(비철회) CTA 에는 확인이 붙지 않는다 — 확인은 철회 CTA 에만 있다.
    expect(screen.getByTestId('team-match-apply-confirm').textContent).toBe('');
    expect(screen.getByTestId('team-match-apply-picker')).toBeInTheDocument();
  });
});

// W4-V3: 신청 팀은 승인 대기 때 히어로 오른쪽을 "우리 팀"으로 보다가, 매칭되자 자기 팀을 "상대팀"으로 봤다.
describe('TeamMatchDetailPageClient — 매칭 뒤 신청 팀 편 판정 (W4-V3)', () => {
  function mockMatch(viewer: { state: V1TeamMatchViewerState; manageableHostTeam: boolean; manageableOpponentTeam: boolean }, matched = true) {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        placeName: '서울 풋살장',
        startsAt: '2026-10-01T10:00:00.000Z',
        status: matched ? 'matched' : 'recruiting',
        displayState: matched ? 'matched' : 'recruiting',
        viewer,
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
        approvedOpponentTeam: matched ? { teamId: 'team-away', name: '합정 유나이티드' } : null,
      },
      isError: false,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
  });

  it.each([
    ['신청서를 낸 신청 팀 팀장', { state: 'approved' as const, manageableHostTeam: false, manageableOpponentTeam: true }],
    ['신청서를 내지 않은 신청 팀 매니저(리그 대진 포함)', { state: 'none' as const, manageableHostTeam: false, manageableOpponentTeam: true }],
  ])('%s — 신청 팀 편이다', (_who, viewer) => {
    mockMatch(viewer);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);
    expect(screen.getByTestId('team-match-viewer-applicant-side')).toHaveTextContent('true');
  });

  it.each([
    ['호스트 팀장', { state: 'host_team' as const, manageableHostTeam: true, manageableOpponentTeam: false }, true],
    ['두 팀을 다 관리하는 사람', { state: 'none' as const, manageableHostTeam: true, manageableOpponentTeam: true }, true],
    ['무관한 사람', { state: 'none' as const, manageableHostTeam: false, manageableOpponentTeam: false }, true],
    ['승인을 기다리는 신청 팀 팀장', { state: 'requested' as const, manageableHostTeam: false, manageableOpponentTeam: false }, false],
  ])('대조군 — %s — 신청 팀 편이 아니다', (_who, viewer, matched) => {
    mockMatch(viewer, matched);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);
    expect(screen.getByTestId('team-match-viewer-applicant-side')).toHaveTextContent('false');
  });
});

// 신고 ⋯ 는 호스트 팀을 운영하지 않는 사람에게만 보인다 — 신청 팀 운영진은 상대 팀을 신고할 수 있어야 한다.
describe('TeamMatchDetailPageClient — 신고 진입 노출', () => {
  function mockViewer(viewer: Record<string, unknown>, isPlaceholderData = false) {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        placeName: '서울 풋살장',
        startsAt: '2026-10-01T10:00:00.000Z',
        status: 'recruiting',
        displayState: 'recruiting',
        viewer,
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
        approvedOpponentTeam: null,
      },
      isError: false,
      isPlaceholderData,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
  });

  it.each([
    ['무관한 방문자', { state: 'none', manageableHostTeam: false, manageableOpponentTeam: false }, 'true'],
    ['신청 팀 운영진', { state: 'requested', manageableHostTeam: false, manageableOpponentTeam: true }, 'true'],
    ['호스트 팀 운영진', { state: 'host_team', manageableHostTeam: true, manageableOpponentTeam: false }, 'false'],
  ])('%s → %s', (_who, viewer, expected) => {
    mockViewer(viewer);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);
    expect(screen.getByTestId('team-match-reportable')).toHaveTextContent(expected);
  });

  it('뷰어를 아직 모르는 승계 데이터에서는 숨긴다', () => {
    mockViewer({ state: 'none', manageableHostTeam: false, manageableOpponentTeam: false }, true);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);
    expect(screen.getByTestId('team-match-reportable')).toHaveTextContent('false');
  });
});

// Task 17: buildResultAction() is the sole routing gate between the host's
// result-entry screen (/team-matches/:id/result) and the opponent's
// approval screen (/team-matches/:id/result/approval). Only the destination
// screens had coverage before this — nothing failed if the gate itself was
// reverted (e.g. both roles routed to /result, or an unrelated viewer got a
// CTA at all). These tests pin the three-way split directly against the
// rendered CTA so a regression in buildResultAction's role/viewerState
// branching trips a real assertion.
describe('TeamMatchDetailPageClient — result action routing gate (Task 17)', () => {
  function mockMatchedTeamMatch(
    viewer: {
      state: V1TeamMatchViewerState;
      manageableHostTeam?: boolean;
      manageableOpponentTeam?: boolean;
    },
    league?: { leagueId: string; title: string },
    status: 'matched' | 'completed' = 'matched',
  ) {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        league: league ?? null,
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        sport: { sportId: 'sport-futsal', name: '풋살' },
        placeName: '서울 풋살장',
        startsAt: '2026-08-01T10:00:00.000Z',
        capacityText: '2/2',
        displayState: status,
        status,
        gameId: 'game-1',
        viewer: {
          state: viewer.state,
          manageableHostTeam: viewer.manageableHostTeam ?? false,
          manageableOpponentTeam: viewer.manageableOpponentTeam ?? false,
        },
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
      },
      isError: false,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    applyTeamMatchMutateAsync.mockResolvedValue({ applicationId: 'app-1' });
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
  });

  it('shows the host the result-entry CTA routed to /result', () => {
    mockMatchedTeamMatch({ state: 'host_team', manageableHostTeam: true });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    const link = screen.getByRole('link', { name: '경기 기록 보기' });
    expect(link).toHaveAttribute('href', '/team-matches/team-match-1/result');
    expect(screen.getByRole('link', { name: '경기 운영하기' })).toHaveAttribute(
      'href',
      '/team-matches/team-match-1/operate',
    );
    expect(screen.queryByText('경기 결과 대기')).not.toBeInTheDocument();
    expect(screen.queryByText('경기 결과 확인/승인')).not.toBeInTheDocument();
  });

  it('shows the approved opponent the approval CTA routed to /result/approval, never the entry CTA', () => {
    mockMatchedTeamMatch({ state: 'approved', manageableHostTeam: false, manageableOpponentTeam: true });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    const link = screen.getByRole('link', { name: '경기 기록 보기' });
    expect(link).toHaveAttribute('href', '/team-matches/team-match-1/result/approval');
    expect(document.querySelector('a[href="/team-matches/team-match-1/result"]')).toBeNull();
  });

  // 리그 대진 회귀: 신청서를 운영자가 대신 만들기 때문에 상대팀 매니저의 viewer.state 는
  // 영영 'none' 이다(alpha 실측). 게이트가 다시 state 기반으로 돌아가면 이 단언이 깨진다 —
  // 그때 실제로 벌어지는 일은 "리그 결과가 확정되지 않아 순위표가 멈추는 것"이다.
  it('상대팀 매니저는 신청서를 직접 내지 않았어도(리그 대진) 승인 CTA를 본다', () => {
    mockMatchedTeamMatch({ state: 'none', manageableHostTeam: false, manageableOpponentTeam: true });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    const link = screen.getByRole('link', { name: '경기 기록 보기' });
    expect(link).toHaveAttribute('href', '/team-matches/team-match-1/result/approval');
    expect(document.querySelector('a[href="/team-matches/team-match-1/result"]')).toBeNull();
  });

  // 리그 대진은 참가팀이 결과를 제출·승인할 수 없다 — 서버가 둘 다 403 으로 막는다
  // (games.service.ts regularLeagueResultAction, 정본 §4). "입력"/"승인"/"대기" 라벨은
  // 눌러 봐야 실패하는 행동을 약속하므로, 두 역할 모두 열람 CTA 하나만 받아야 한다.
  // 경기 종료 후(completed)에도 같아야 한다 — 친선에서는 이때 상대팀 팀장이
  // "경기 결과 확인/승인"을 받았다.
  it.each([
    ['호스트 팀장', { manageableHostTeam: true, manageableOpponentTeam: false }, 'matched' as const],
    ['상대팀 팀장', { manageableHostTeam: false, manageableOpponentTeam: true }, 'matched' as const],
    ['호스트 팀장', { manageableHostTeam: true, manageableOpponentTeam: false }, 'completed' as const],
    ['상대팀 팀장', { manageableHostTeam: false, manageableOpponentTeam: true }, 'completed' as const],
  ])('리그 대진에서는 %s도 입력·승인이 아니라 열람 CTA 하나만 본다', (_role, manageable, status) => {
    mockMatchedTeamMatch(
      { state: 'none', ...manageable },
      { leagueId: 'league-1', title: '테스트 리그' },
      status,
    );

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    const link = screen.getByRole('link', { name: '경기 결과 보기' });
    expect(link).toHaveAttribute('href', '/team-matches/team-match-1/result');
    for (const forbidden of ['입력', '승인', '대기']) {
      expect(screen.queryByRole('link', { name: new RegExp(forbidden) })).not.toBeInTheDocument();
    }
  });

  it('리그 대진이어도 참가팀 팀장이 아니면 결과 CTA 자체가 없다', () => {
    mockMatchedTeamMatch(
      { state: 'none', manageableHostTeam: false, manageableOpponentTeam: false },
      { leagueId: 'league-1', title: '테스트 리그' },
    );

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.queryByRole('link', { name: '경기 결과 보기' })).not.toBeInTheDocument();
  });

  it('shows an unrelated viewer neither the entry nor the approval CTA', () => {
    mockMatchedTeamMatch({ state: 'none', manageableHostTeam: false });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.queryByRole('link', { name: '경기 기록 보기' })).not.toBeInTheDocument();
    expect(document.querySelector('a[href="/team-matches/team-match-1/result/approval"]')).toBeNull();
    expect(screen.queryByRole('link', { name: '경기 결과 보기' })).not.toBeInTheDocument();
  });
});

describe('TeamMatchDetailPageClient — recruiting host rule preview entry (MD-QA #141)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
  });

  it('links a host manager directly to the same TeamMatch rule preview', () => {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        status: 'recruiting',
        gameId: 'game-1',
        periods: [{ code: 'SINGLE', label: '단판', durationMinutes: 35, extraTime: false }],
        league: null,
        viewer: { state: 'host_team', manageableHostTeam: true, manageableOpponentTeam: false },
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
      },
      isError: false,
    });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByRole('link', { name: '경기 규칙 미리보기' })).toHaveAttribute(
      'href',
      '/team-matches/team-match-1/operate',
    );
  });

  it('does not expose the host preview entry to a non-manager or league fixture', () => {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        status: 'recruiting',
        gameId: 'game-1',
        periods: [{ code: 'SINGLE', label: '단판', durationMinutes: 35, extraTime: false }],
        league: { leagueId: 'league-1', title: '리그' },
        viewer: { state: 'none', manageableHostTeam: false, manageableOpponentTeam: false },
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
      },
      isError: false,
    });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.queryByRole('link', { name: '경기 규칙 미리보기' })).not.toBeInTheDocument();
  });
});

describe('TeamMatchDetailPageClient — 명단 입구는 친선이면 참석명단, 리그 대진이면 경기 명단 (Task 179)', () => {
  function mockHostManagedMatch(extra: Partial<V1TeamMatch>) {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        gameId: 'game-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        placeName: '서울 풋살장',
        startsAt: '2026-10-01T10:00:00.000Z',
        capacityText: '2/2',
        displayState: 'matched',
        status: 'matched',
        viewer: { state: 'host_team', manageableHostTeam: true, manageableOpponentTeam: false },
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
        approvedOpponentTeam: { teamId: 'team-away', name: '상대 팀' },
        ...extra,
      },
      isError: false,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
    myTeamsRef.current = {
      items: [
        { teamId: 'team-away', role: 'member' },
        { teamId: 'team-host', role: 'owner' },
      ],
    };
  });

  afterEach(() => {
    myTeamsRef.current = undefined;
  });

  it('친선 팀매치는 참석명단 화면으로 보낸다', () => {
    mockHostManagedMatch({});

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    const action = screen.getByTestId('lineup-action');
    expect(action).toHaveAttribute('data-kind', 'attendance');
    expect(action).toHaveAttribute('href', '/team-matches/team-match-1/lineup');
  });

  it('리그 대진은 내가 관리하는 팀의 경기 명단 화면으로 보낸다', () => {
    mockHostManagedMatch({ league: { leagueId: 'league-1', title: '가을 리그' } });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    const action = screen.getByTestId('lineup-action');
    expect(action).toHaveAttribute('data-kind', 'match-roster');
    expect(action).toHaveAttribute('href', '/teams/team-host/games/game-1/roster');
    expect(document.querySelector('a[href="/team-matches/team-match-1/lineup"]')).toBeNull();
  });

  it('관리하는 팀이 없으면 명단 입구가 없다', () => {
    myTeamsRef.current = { items: [{ teamId: 'team-host', role: 'member' }] };
    mockHostManagedMatch({ league: { leagueId: 'league-1', title: '가을 리그' } });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.queryByTestId('lineup-action')).not.toBeInTheDocument();
  });
});

// L31 — 취소된 팀매치 상세가 취소를 표시하지 않고 "참가 확정 · 참석명단 관리 · 채팅" 을 그대로 보였다.
// 서버는 취소된 매치의 채팅을 거부하므로(chat.service.ts assertCanUseTeamMatchChat, status ∈ matched/completed)
// 버튼을 숨기는 것이 맞다. 대조군: 같은 뷰어·같은 팀 구성으로 status 만 matched 면 전부 그대로 보인다.
describe('TeamMatchDetailPageClient — 취소된 팀매치는 취소를 표시하고 행동을 숨긴다 (L31)', () => {
  type CancelViewer = { state: V1TeamMatchViewerState; manageableHostTeam: boolean; manageableOpponentTeam: boolean };
  const HOST_VIEWER: CancelViewer = { state: 'host_team', manageableHostTeam: true, manageableOpponentTeam: false };
  const OPPONENT_VIEWER: CancelViewer = { state: 'approved', manageableHostTeam: false, manageableOpponentTeam: true };

  function mockMatch(viewer: CancelViewer, status: 'matched' | 'cancelled') {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        gameId: 'game-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        placeName: '서울 풋살장',
        startsAt: '2026-10-01T10:00:00.000Z',
        capacityText: '2/2',
        displayState: status,
        status,
        viewer,
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
        approvedOpponentTeam: { teamId: 'team-away', name: '상대 팀' },
      },
      isError: false,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
    myTeamsRef.current = { items: [{ teamId: 'team-host', role: 'owner' }, { teamId: 'team-away', role: 'owner' }] };
  });

  afterEach(() => {
    myTeamsRef.current = undefined;
  });

  it.each([
    ['호스트팀 운영진', HOST_VIEWER],
    ['승인된 상대팀 운영진', OPPONENT_VIEWER],
  ])('%s: 취소 상태를 표시하고 참석명단·채팅·신청 행동은 없다', (_label, viewer) => {
    mockMatch(viewer, 'cancelled');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-mode')).toHaveTextContent('cancelled');
    expect(screen.getByTestId('team-match-status-label')).toHaveTextContent('취소됨');
    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('취소된 팀매치예요');
    expect(screen.queryByTestId('lineup-action')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '채팅 열기' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '상대팀 신청' })).not.toBeInTheDocument();
    expect(screen.getByTestId('team-match-host-actions')).toBeEmptyDOMElement();
    // 서버가 거부하는 채팅방 생성을 상세 진입만으로 호출하지 않는다.
    expect(resolveChatRoomMutateMock).not.toHaveBeenCalled();
  });

  it.each([
    ['호스트팀 운영진', HOST_VIEWER, 'mine'],
    ['승인된 상대팀 운영진', OPPONENT_VIEWER, 'approved'],
  ])('대조군 — %s: 같은 구성에서 matched 면 명단·채팅이 그대로 보인다', (_label, viewer, mode) => {
    mockMatch(viewer, 'matched');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-mode')).toHaveTextContent(mode);
    expect(screen.getByTestId('lineup-action')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '채팅 열기' })).toBeInTheDocument();
    expect(screen.getByTestId('team-match-status-label')).not.toHaveTextContent('취소됨');
  });
});

// 감사 결함 2건 회귀 방지 (2026-08-27):
// ① canOpenTeamMatchChat 이 viewerState('host_team'/'approved')를 봤는데, 그건 host 팀
//    owner/manager 와 "신청서를 낸 사람 한 명"만 통과한다 — 리그 대진처럼 운영자가 신청서를
//    대신 내면 상대팀 owner/manager는 채팅 버튼 자체를 못 봤다.
// ② status='matched' 로 좁힌 서버 엔타이틀먼트가 결과 제출로 completed 전이되는 순간 채팅을
//    끊어, 버튼은 그대로 활성인데 눌러도 죽는(409) 증상을 만들었다. 서버(chat-entitlement.ts/
//    chat.service.ts)를 completed 도 허용하도록 넓혔으니, 프론트 게이트도 status 를 더 이상
//    보지 않고 팀 멤버십만 봐야 completed 이후에도 버튼이 계속 동작한다.
describe('TeamMatchDetailPageClient — 채팅 게이트는 팀 멤버십 기준이고 경기 종료 후에도 유지된다', () => {
  function mockTeamMatchForChat(
    viewer: { state: V1TeamMatchViewerState; manageableHostTeam?: boolean; manageableOpponentTeam?: boolean; canChat?: boolean },
    status: string,
    opponentAssigned = true,
  ) {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        sport: { sportId: 'sport-futsal', name: '풋살' },
        placeName: '서울 풋살장',
        startsAt: '2026-08-01T10:00:00.000Z',
        capacityText: '2/2',
        displayState: status,
        status,
        viewer: {
          state: viewer.state,
          manageableHostTeam: viewer.manageableHostTeam ?? false,
          manageableOpponentTeam: viewer.manageableOpponentTeam ?? false,
          canChat: viewer.canChat,
        },
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
        approvedOpponentTeam: opponentAssigned ? { teamId: 'team-away', name: '상대 팀' } : null,
      },
      isError: false,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
  });

  it('호스트팀 운영진은 매칭 상태에서 채팅을 연다', () => {
    mockTeamMatchForChat({ state: 'host_team', manageableHostTeam: true }, 'matched');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByRole('button', { name: '채팅 열기' })).toBeInTheDocument();
    expect(screen.getByTestId('team-match-chat-label')).toHaveTextContent('채팅');
  });

  it('플랫폼 운영자는 참가팀이 없어도 서버가 허용한 모집 채팅을 연다', () => {
    mockTeamMatchForChat({ state: 'none', canChat: true }, 'recruiting', false);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);
    expect(screen.getByRole('button', { name: '채팅 열기' })).toBeInTheDocument();
    expect(resolveChatRoomMutateMock).toHaveBeenCalledWith(
      { targetType: 'team_match', targetId: 'team-match-1', automatic: true },
      expect.objectContaining({ onError: expect.any(Function) }),
    );
  });

  it('서버가 채팅 권한을 차단하면 팀 관리 플래그가 남아도 진입하지 않는다', () => {
    mockTeamMatchForChat({ state: 'none', manageableHostTeam: true, canChat: false }, 'matched');
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);
    expect(screen.queryByRole('button', { name: '채팅 열기' })).not.toBeInTheDocument();
    expect(resolveChatRoomMutateMock).not.toHaveBeenCalled();
  });

  it('리그 대진 상대팀 owner/manager는 신청서를 직접 내지 않았어도(state=none) 채팅을 연다', () => {
    mockTeamMatchForChat({ state: 'none', manageableOpponentTeam: true }, 'matched');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByRole('button', { name: '채팅 열기' })).toBeInTheDocument();
  });

  it('경기가 completed 로 넘어간 뒤에도 호스트팀 운영진의 채팅 버튼은 계속 동작한다', () => {
    mockTeamMatchForChat({ state: 'host_team', manageableHostTeam: true }, 'completed');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByRole('button', { name: '채팅 열기' })).toBeInTheDocument();
  });

  it('경기가 completed 로 넘어간 뒤에도 상대팀 운영진의 채팅 버튼은 계속 동작한다', () => {
    mockTeamMatchForChat({ state: 'approved', manageableOpponentTeam: true }, 'completed');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByRole('button', { name: '채팅 열기' })).toBeInTheDocument();
  });

  it('팀 관리 권한이 없는 뷰어에게는 채팅 버튼이 없다', () => {
    mockTeamMatchForChat({ state: 'none' }, 'matched');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.queryByRole('button', { name: '채팅 열기' })).not.toBeInTheDocument();
    expect(screen.getByTestId('team-match-chat-label')).toHaveTextContent('승인 후 채팅');
  });

  // 상대팀 확정 전에는 서버가 409(Team match chat is available after both teams are
  // assigned)를 준다. 게이트가 팀 멤버십만 보면 상세 진입만으로 자동 resolve 가 나가
  // 콘솔에 409 가 쌓인다.
  it('상대팀이 확정되기 전에는 채팅방 생성을 호출하지 않는다', () => {
    mockTeamMatchForChat({ state: 'host_team', manageableHostTeam: true }, 'recruiting', false);

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(resolveChatRoomMutateMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '채팅 열기' })).not.toBeInTheDocument();
    expect(screen.getByTestId('team-match-chat-label')).toHaveTextContent('승인 후 채팅');
  });

  // 자동 연결은 휴대폰·활동 정보 게이트에 막혀도 안내 창을 띄우면 안 되는 요청이라 표시를 단다.
  // 직접 누른 채팅 열기는 그 표시가 없어야 막혔을 때 창이 뜬다.
  it('상대팀이 확정되면 상세 진입에서 채팅방을 자동으로 연결한다 — 안내 창을 띄우지 않는 자동 요청으로', () => {
    mockTeamMatchForChat({ state: 'host_team', manageableHostTeam: true }, 'matched');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(resolveChatRoomMutateMock).toHaveBeenCalledWith(
      { targetType: 'team_match', targetId: 'team-match-1', automatic: true },
      expect.anything(),
    );
  });

  it('채팅 열기를 직접 누르면 자동 표시 없이 요청한다', () => {
    mockTeamMatchForChat({ state: 'host_team', manageableHostTeam: true }, 'matched');
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);
    resolveChatRoomMutateMock.mockClear();

    fireEvent.click(screen.getByRole('button', { name: '채팅 열기' }));

    expect(resolveChatRoomMutateMock).toHaveBeenCalledTimes(1);
    const [variables] = resolveChatRoomMutateMock.mock.calls[0] as [Record<string, unknown>];
    expect(variables).toEqual({ targetType: 'team_match', targetId: 'team-match-1' });
    expect(variables).not.toHaveProperty('automatic');
  });
});

// Regression for the review finding: toTeamMatch used to fall back to
// team-matches.view-model.ts's hardcoded skeleton mock (a fixed, unrelated match's
// grade/format/style/uniform, e.g. "A"/"11:11"/"친선"/"빨강") whenever a real team match's
// structured condition columns were empty — showing fabricated conditions on a real card,
// not the real (possibly legacy, possibly genuinely-unset) data.
describe('toTeamMatch — legacy/unmigrated condition fields never show mock data', () => {
  // Deliberately mirrors team-matches.view-model.ts's mock shape so a regression (mock
  // leaking through) would make these assertions fail loudly instead of silently.
  const mockFallback: TeamMatchModel = {
    id: 'team-match-1', title: 'FC 발빠른놈들 vs 상대팀 구합니다', imageUrl: '/mock/generated/team-huddle.webp',
    sport: '축구', hostTeam: 'FC 발빠른놈들', venue: '상암 월드컵 A구장', region: '서울 마포',
    date: '5월 11일 일', time: '09:00', startsAt: '2025-05-11T00:00:00.000Z', endTime: '11:00',
    format: '11:11', grade: 'A', style: '친선', cost: 280000, opponentCost: 140000, uniform: '빨강',
    closed: false,
    gender: '성별 무관', manner: 4.8, wins: 23, opponentTeam: null, status: 'open',
  };

  function realMatch(overrides: Partial<V1TeamMatch>): V1TeamMatch {
    return {
      id: 'real-team-match-9',
      title: '실제 팀매치',
      sportName: '풋살',
      placeName: '진짜 경기장',
      startsAt: '2026-09-01T10:00:00.000Z',
      capacityText: '1/2',
      status: 'recruiting',
      ...overrides,
    };
  }

  /**
   * **버그의 뿌리는 이 모델에 있었다.** `gender: match.genderRule ?? '성별 미설정'` 이
   * 빈 값을 문자열로 채워서, 화면의 `match.gender ? … : null` 가드가 **절대 안 걸렸다.**
   * 리그 대진은 성별 조건을 안 정하는 게 기본이라 모든 리그 카드에 배지가 하나씩 붙었다.
   *
   * 화면 테스트에서 `gender: ''` 를 직접 넣으면 이 모델을 **우회**해서, 여기 `??` 를
   * 되돌려도 red 가 안 난다. 그래서 모델을 지나는 자리에서 잰다.
   *
   * 같은 파일이 매너·승·비용에서는 이미 "모르면 null" 을 지킨다 — 성별만 어긋나 있었다.
   */
  it('성별 조건이 없으면 빈 값으로 둔다 — 문자열로 채우면 화면 가드가 무력해진다', () => {
    expect(toTeamMatch(realMatch({ genderRule: null }), mockFallback).gender).toBe('');
    expect(toTeamMatch(realMatch({}), mockFallback).gender).toBe('');
    // 값이 있으면 매치 라벨로 흐른다(저장값 '성별 무관' → '혼성').
    expect(toTeamMatch(realMatch({ genderRule: '성별 무관' }), mockFallback).gender).toBe('혼성');
  });

  /**
   * 상대팀 이름도 같은 경로로 흐른다 — 목록 카드가 "누구와 붙는지" 를 보여주려면
   * 이 모델이 서버 값을 실어 날라야 한다.
   */
  it('확정된 상대팀 이름을 카드 모델에 싣는다', () => {
    expect(
      toTeamMatch(realMatch({ approvedOpponentTeam: { teamId: 't-2', name: '상대 FC' } }), mockFallback).opponentTeam,
    ).toBe('상대 FC');
    expect(toTeamMatch(realMatch({}), mockFallback).opponentTeam).toBeNull();
  });

  it('shows real matchFormat/matchStyle/uniformColor when structured columns are populated (post-backfill)', () => {
    const model = toTeamMatch(
      realMatch({ matchFormat: '6:6', matchStyle: ['교환매치'], uniformColor: '검정', levelLabel: 'C등급' }),
      mockFallback,
    );

    expect(model.format).toBe('6:6');
    expect(model.style).toBe('교환매치');
    expect(model.uniform).toBe('검정');
    expect(model.grade).toBe('C등급');
  });

  it('maps live host-team manner and official wins instead of fallback statistics', () => {
    const model = toTeamMatch(
      realMatch({ hostTeam: { teamId: 'team-live', name: '실제 팀', mannerScore: 4.75, wins: 6 } }),
      mockFallback,
    );

    expect(model.manner).toBe(4.75);
    expect(model.wins).toBe(6);
  });

  // 프로덕션 회귀의 실제 모양: hostTeam 통계가 응답에 없으면 `...fallback` 스프레드가 목업
  // 숫자(매너 4.8 · 승 23)를 그대로 흘려보내 **어느 팀 매치를 열어도 같은 가짜 전적**이 보였다.
  it('leaves manner/wins null when the API carries no host-team statistics (no mock leak)', () => {
    const model = toTeamMatch(realMatch({ hostTeam: { teamId: 'team-quiet', name: '조용한 팀' } }), mockFallback);

    expect(model.manner).toBeNull();
    expect(model.wins).toBeNull();
  });

  it('never shows the mock fallback grade/format/style/uniform for a real match with empty structured fields', () => {
    const model = toTeamMatch(
      realMatch({ matchFormat: null, matchStyle: [], uniformColor: null, levelLabel: null }),
      mockFallback,
    );

    expect(model.grade).not.toBe(mockFallback.grade);
    expect(model.format).not.toBe(mockFallback.format);
    expect(model.style).not.toBe(mockFallback.style);
    expect(model.uniform).not.toBe(mockFallback.uniform);
    expect(model.format).toBe('');
    expect(model.uniform).toBe('');
  });

  it('shows the server-derived rulesText as a display fallback for a pre-backfill legacy row instead of mock data', () => {
    const model = toTeamMatch(
      realMatch({
        matchFormat: null,
        matchStyle: [],
        uniformColor: null,
        levelLabel: '중급~고급',
        // 서버의 formatMatchConditionsRulesText가 미백필 row에 대해 내려주는 실제 값 모양
        // (levelLabel · formatNote 원문 · genderRule을 이어붙인 표시 전용 파생 문자열).
        rulesText: '중급~고급 · 5:5 친선전 · 남',
        genderRule: '남',
      }),
      mockFallback,
    );

    expect(model.style).toBe('중급~고급 · 5:5 친선전 · 남');
    expect(model.style).not.toBe(mockFallback.style);
    expect(model.format).toBe('');
    expect(model.uniform).toBe('');
  });
});

// 팀매치 후기 화면(/my/reviews/team_match/:id)으로 가는 링크는 이 CTA 하나뿐이다 —
// 이게 없던 동안 앱 전체에 그 URL을 만드는 코드가 0건이라, 사용자는 /my/reviews 목록에
// 그 매치가 뜨기를 기다리는 수밖에 없었다. 경기 종료 + 참가팀 소속 두 조건을 고정한다.
describe('TeamMatchDetailPageClient — 후기 진입점', () => {
  function mockTeamMatch(
    viewer: { state: V1TeamMatchViewerState; manageableHostTeam?: boolean; participantMember?: boolean },
    status: string,
  ) {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        sport: { sportId: 'sport-futsal', name: '풋살' },
        placeName: '서울 풋살장',
        startsAt: '2026-08-01T10:00:00.000Z',
        capacityText: '2/2',
        displayState: status,
        status,
        viewer: {
          state: viewer.state,
          manageableHostTeam: viewer.manageableHostTeam ?? false,
          participantMember: viewer.participantMember ?? false,
        },
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
      },
      isError: false,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
  });

  it('경기가 끝나면 호스트팀 운영진에게 후기 진입점이 보인다', () => {
    mockTeamMatch({ state: 'host_team', manageableHostTeam: true, participantMember: true }, 'completed');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByRole('link', { name: '후기 남기기' })).toHaveAttribute(
      'href',
      '/my/reviews/team_match/team-match-1',
    );
  });

  // 회귀 방지 — 종전 게이트는 `canManageHostTeam || viewerState === 'approved'` 였다.
  // 서버의 viewerState 는 host 팀 owner/manager 에게만 'host_team' 을, **신청서를 낸 한 사람**
  // 에게만 'approved' 를 준다. 그래서 양 팀 일반 팀원은 'none' 으로 내려와 후기 진입점을
  // 잃었는데, 서버(resolveReviewerTeams)는 두 팀의 active 멤버 전원에게 후기를 허용한다.
  it('참가팀 일반 팀원(viewerState=none)에게도 보인다', () => {
    mockTeamMatch({ state: 'none', manageableHostTeam: false, participantMember: true }, 'completed');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByRole('link', { name: '후기 남기기' })).toHaveAttribute(
      'href',
      '/my/reviews/team_match/team-match-1',
    );
  });

  it('승인된 상대팀 소속에게도 보인다', () => {
    mockTeamMatch({ state: 'approved', manageableHostTeam: false, participantMember: true }, 'completed');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByRole('link', { name: '후기 남기기' })).toBeInTheDocument();
  });

  it('경기 전(matched)에는 보이지 않는다', () => {
    mockTeamMatch({ state: 'host_team', manageableHostTeam: true, participantMember: true }, 'matched');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.queryByRole('link', { name: '후기 남기기' })).not.toBeInTheDocument();
  });

  it('무관한 사용자에게는 보이지 않는다', () => {
    mockTeamMatch({ state: 'none', manageableHostTeam: false }, 'completed');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.queryByRole('link', { name: '후기 남기기' })).not.toBeInTheDocument();
  });
});

// alpha 실측 결함(그룹 B): API가 costNote/description을 안 주고(costNote: null, description: null,
// paymentRequired: false — 실제 응답 그대로), 신청팀도 아직 없는 실제 매치를 열었더니
// team-matches.view-model.ts의 하드코딩 목업("상대팀 부담금 140,000원", "친선 팀매치를 진행해요...",
// "매너 4.8 · 승 23", 가짜 신청팀 이름)이 그대로 새어 나왔다 — 서로 다른 매치를 열어도 항상
// 똑같은 값이 보이는 게 이 버그의 증거였다. 이 스위트는 화면(모델)에 그 목업 값이 더 이상
// 나타나지 않고, 실제 API 값이 있을 때는 여전히 정상적으로 반영됨을 함께 고정한다.
describe('TeamMatchDetailPageClient — API가 비용/설명/신청팀을 안 주면 목업으로 채우지 않는다', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    applyTeamMatchMutateAsync.mockResolvedValue({ applicationId: 'app-1' });
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
  });

  it('costNote/description이 null이고 신청팀이 없으면 목업(140,000원·친선 문구·매너 4.8·가짜 신청팀)이 하나도 나타나지 않는다', () => {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'real-league-match-1',
        teamMatchId: 'real-league-match-1',
        title: '(테스트) 8월 리그 3라운드',
        sportName: '풋살',
        sport: { sportId: 'sport-futsal', name: '풋살' },
        placeName: '진짜 경기장',
        startsAt: '2026-08-01T10:00:00.000Z',
        capacityText: '1/2',
        status: 'open',
        viewer: { state: 'none', manageableHostTeam: false },
        hostTeam: { teamId: 'team-host', name: '호스트 팀', trustState: 'none' },
        costNote: null,
        description: null,
        paymentRequired: false,
        approvedOpponentTeam: null,
      },
      isError: false,
    });

    render(<TeamMatchDetailPageClient teamMatchId="real-league-match-1" />);

    // 결함으로 보고된 정확한 목업 값들 — 하나도 렌더되면 안 된다.
    expect(screen.getByTestId('team-match-opponent-cost')).not.toHaveTextContent('140000');
    expect(screen.getByTestId('team-match-cost')).not.toHaveTextContent('280000');
    expect(screen.getByTestId('team-match-manner')).not.toHaveTextContent('4.8');
    expect(screen.getByTestId('team-match-wins')).not.toHaveTextContent('23');
    expect(screen.queryByText(/친선 팀매치를 진행해요/)).not.toBeInTheDocument();
    expect(screen.queryByText('성수 러너스 FC')).not.toBeInTheDocument();
    expect(screen.queryByText('마포 애슬레틱')).not.toBeInTheDocument();

    // 값 없음은 0 이 아니라 **null** 로 넘긴다 — 0 으로 채우면 화면이 '무료초청 · 실제 청구
    // 없어요'(비용)나 '매너 0 · 승 0'(팀 통계)이라는 또 다른 거짓 정보를 만들어낸다.
    // 렌더러(team-matches-page.tsx)는 null 을 받으면 그 줄·그룹을 감춘다.
    expect(screen.getByTestId('team-match-description')).toHaveTextContent('');
    expect(screen.getByTestId('team-match-cost')).toHaveTextContent('');
    expect(screen.getByTestId('team-match-opponent-cost')).toHaveTextContent('');
    expect(screen.getByTestId('team-match-manner')).toHaveTextContent('');
    expect(screen.getByTestId('team-match-wins')).toHaveTextContent('');
    expect(screen.getByTestId('team-match-applicant-count')).toHaveTextContent('0');
  });

  it('costNote/description이 실제로 있으면 그 값을 그대로 반영한다(목업으로 안 덮는다)', () => {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'real-league-match-2',
        teamMatchId: 'real-league-match-2',
        title: '(테스트) 8월 리그 4라운드',
        sportName: '풋살',
        sport: { sportId: 'sport-futsal', name: '풋살' },
        placeName: '진짜 경기장',
        startsAt: '2026-08-02T10:00:00.000Z',
        capacityText: '1/2',
        status: 'open',
        viewer: { state: 'none', manageableHostTeam: false },
        hostTeam: { teamId: 'team-host', name: '호스트 팀', trustState: 'none' },
        costNote: '총 90,000원 · 상대팀 30,000원',
        description: '실제로 입력된 설명이에요.',
        paymentRequired: true,
        approvedOpponentTeam: null,
      },
      isError: false,
    });

    render(<TeamMatchDetailPageClient teamMatchId="real-league-match-2" />);

    expect(screen.getByTestId('team-match-description')).toHaveTextContent('실제로 입력된 설명이에요.');
    expect(screen.getByTestId('team-match-cost')).toHaveTextContent('90000');
    expect(screen.getByTestId('team-match-opponent-cost')).toHaveTextContent('30000');
  });
});

// alpha 실측 결함(그룹 A, C-1) — 이미 대진이 확정/종료된 리그 경기를 비로그인 관전자로
// 열면 applyLabel은 '신청 불가'인데 onApply는 여전히 로그인 리다이렉트를 반환해서,
// "신청 불가"라고 적힌 파란 primary 버튼이 클릭되면 로그인 페이지로 튀는 상태였다.
// 신청할 게 없는(recruiting이 아닌) 매치에서는 로그인/팀만들기 유도 자체를 하지 않는다.
describe('TeamMatchDetailPageClient — 신청 마감된 매치는 로그인/팀만들기 리다이렉트를 제공하지 않는다', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
  });

  it('완료된 리그 경기를 비로그인 뷰어로 열면 신청 CTA(onApply)가 아예 없다', () => {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'league-fixture-1',
        teamMatchId: 'league-fixture-1',
        title: '(테스트) 8월 리그 3라운드',
        sportName: '풋살',
        placeName: '진짜 경기장',
        startsAt: '2026-08-01T10:00:00.000Z',
        status: 'completed',
        displayState: 'completed',
        viewer: { state: 'guest', manageableHostTeam: false },
        hostTeam: { teamId: 'team-host', name: '알파팀' },
        league: { leagueId: 'league-1', title: '8월 리그' },
        approvedOpponentTeam: { teamId: 'team-away', name: '브라보FC', applicationId: 'app-away' },
      },
      isError: false,
    });

    render(<TeamMatchDetailPageClient teamMatchId="league-fixture-1" />);

    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('신청 불가');
    // 회귀 지점: 예전엔 onApply가 로그인 리다이렉트라 이 버튼이 여전히 렌더됐다.
    expect(screen.queryByRole('button', { name: '상대팀 신청' })).not.toBeInTheDocument();
  });

  it('원시 status가 recruiting이어도 displayState가 closed면 무팀 뷰어를 팀 만들기로 보내지 않는다', () => {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-closed-1',
        teamMatchId: 'team-match-closed-1',
        title: '모집 마감된 팀매치',
        sportName: '풋살',
        placeName: '경기장',
        startsAt: '2026-08-01T10:00:00.000Z',
        // 운영 회귀 데이터와 같은 조합: 레코드는 recruiting으로 남아 있지만 deadlineAt이 지나
        // 서버가 계산한 실제 신청 상태는 closed다. CTA도 반드시 displayState를 따라야 한다.
        status: 'recruiting',
        displayState: 'closed',
        viewer: { state: 'none', manageableHostTeam: false },
        hostTeam: { teamId: 'team-host', name: '알파팀' },
        approvedOpponentTeam: null,
      },
      isError: false,
    });
    // hasNoTeam 게이트: teams 배열이 비어 있으면 '팀 없음'으로 잡힌다.
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: { teamMatchId: 'team-match-closed-1', requiresApproval: true, requiresPayment: false, teams: [] }, isSuccess: true });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-closed-1" />);

    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('신청 불가');
    expect(screen.queryByRole('button', { name: '상대팀 신청' })).not.toBeInTheDocument();
    expect(routerPush).not.toHaveBeenCalledWith('/teams/new');
  });
});

// 팀이 없는 사람이 모집 중인 팀매치에서 "팀 만들고 신청하기"를 누르면 이 팀매치 종목을 들고 팀 만들기로
// 간다 — 팀 만들기는 들어온 화면(이 팀매치)으로 돌아와 새 팀으로 바로 신청하게 한다.
describe('TeamMatchDetailPageClient — 팀 만들고 신청하기', () => {
  afterEach(() => window.history.replaceState({}, '', '/'));

  it('팀 만들기로 경기 종목(sportId)만 넘기고 돌아올 곳 꼬리는 붙이지 않는다', async () => {
    vi.clearAllMocks();
    window.history.replaceState({}, '', '/team-matches/tm-open');
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'tm-open',
        teamMatchId: 'tm-open',
        title: '모집 중인 팀매치',
        sportName: '풋살',
        sport: { sportId: 'sport-futsal', name: '풋살' },
        placeName: '경기장',
        startsAt: '2099-08-01T10:00:00.000Z',
        status: 'recruiting',
        displayState: 'recruiting',
        viewer: { state: 'none', manageableHostTeam: false },
        hostTeam: { teamId: 'team-host', name: '알파팀' },
        approvedOpponentTeam: null,
      },
      isError: false,
    });
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: { teamMatchId: 'tm-open', requiresApproval: true, requiresPayment: false, teams: [] }, isSuccess: true });

    render(<TeamMatchDetailPageClient teamMatchId="tm-open" />);
    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('팀 만들고 신청하기');
    fireEvent.click(screen.getByRole('button', { name: '상대팀 신청' }));

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/teams/new?sportId=sport-futsal'));
  });
});

// 그룹 A(alpha 실측) — 서버는 리그 대진(leagueId 有)의 팀 단독 취소를 항상 409
// LEAGUE_FIXTURE_HOST_CANCEL_FORBIDDEN으로 거부한다(team-matches.service.ts cancel()).
// 눌러서 실패 문구를 봐야만 알 수 있게 두지 않고, 애초에 버튼을 노출하지 않는다.
describe('TeamMatchDetailPageClient — 리그 대진은 "팀매치 취소"를 노출하지 않는다', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
  });

  function mockHostView(status: string, league: { leagueId: string; title: string } | null, opponent: { teamId: string; name: string } | null = null) {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-host-1',
        teamMatchId: 'team-match-host-1',
        title: '팀매치',
        sportName: '풋살',
        placeName: '경기장',
        startsAt: '2026-08-01T10:00:00.000Z',
        status,
        displayState: status,
        lifecycle: {
          canEdit: false,
          canDelete: false,
          onHoldReason: null,
          canCloseRecruitment: status === 'recruiting',
          canReopenRecruitment: status === 'closed',
        },
        viewer: { state: 'host_team', manageableHostTeam: true },
        hostTeam: { teamId: 'team-host', name: '알파팀' },
        approvedOpponentTeam: opponent,
        league,
      },
      isError: false,
    });
  }

  it('리그 대진(모집 중)은 "모집 마감"만 보이고 "팀매치 취소"는 없다', () => {
    mockHostView('recruiting', { leagueId: 'league-1', title: '8월 리그' });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-host-1" />);

    const actions = (screen.getByTestId('team-match-host-actions').textContent ?? '').split(',').filter(Boolean);
    expect(actions).toEqual(['모집 마감']);
  });

  it('리그 대진(상대팀 확정)은 호스트 액션이 아예 없다', () => {
    mockHostView('matched', { leagueId: 'league-1', title: '8월 리그' });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-host-1" />);

    const actions = (screen.getByTestId('team-match-host-actions').textContent ?? '').split(',').filter(Boolean);
    expect(actions).toEqual([]);
  });

  // L29 — 닫기 버튼이 확정 버튼("팀매치 취소")과 같은 '취소'여서 헷갈렸고, 제출한 참석명단이
  // 어떻게 되는지는 말하지 않았다. 취소하면 명단은 지워지지 않고 잠긴다.
  it('취소 확인창은 닫기 버튼을 "닫기"로 부르고 참석명단이 잠긴다고 알린다', () => {
    mockHostView('recruiting', null);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-host-1" />);

    const confirm = JSON.parse(screen.getByTestId('team-match-cancel-confirm').textContent ?? 'null');
    expect(confirm).toMatchObject({ confirmLabel: '팀매치 취소', cancelLabel: '닫기' });
    expect(confirm.message).toContain('제출한 참석명단은 잠겨서 더는 수정할 수 없어요');
    expect(confirm.message).not.toContain('사라져요');
  });

  it('상대팀이 확정된 매치는 취소 사유를 꼭 받고, 확정 상대가 없으면 선택으로 받는다', () => {
    mockHostView('matched', null, { teamId: 'team-away', name: '합정 유나이티드' });
    const { unmount } = render(<TeamMatchDetailPageClient teamMatchId="team-match-host-1" />);
    const withOpponent = JSON.parse(screen.getByTestId('team-match-cancel-confirm').textContent ?? 'null');
    unmount();

    mockHostView('recruiting', null);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-host-1" />);
    const withoutOpponent = JSON.parse(screen.getByTestId('team-match-cancel-confirm').textContent ?? 'null');

    expect(withOpponent.reason).toMatchObject({ label: '취소 사유', required: true, maxLength: 500 });
    expect(withoutOpponent.reason).toMatchObject({ label: '취소 사유 (선택)', required: false, maxLength: 500 });
  });

  it('취소 사유를 API에 보내고 취소 성공 뒤 사용자 목록으로 이동한다', async () => {
    mockHostView('recruiting', null);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-host-1" />);

    fireEvent.click(screen.getByRole('button', { name: '취소 실행(일정이 바뀌었어요)' }));
    fireEvent.click(screen.getByRole('button', { name: '취소 실행(사유 없음)' }));

    expect(cancelTeamMatchMutateAsync).toHaveBeenNthCalledWith(1, { reason: '일정이 바뀌었어요' });
    expect(cancelTeamMatchMutateAsync).toHaveBeenNthCalledWith(2, { reason: null });
    await waitFor(() => expect(routerReplace).toHaveBeenCalledWith('/team-matches'));
  });

  it('일반 팀매치(리그 아님, 같은 상태)는 여전히 "팀매치 취소"가 보인다(회귀 방지)', () => {
    mockHostView('recruiting', null);

    render(<TeamMatchDetailPageClient teamMatchId="team-match-host-1" />);

    const actions = (screen.getByTestId('team-match-host-actions').textContent ?? '').split(',').filter(Boolean);
    expect(actions).toContain('팀매치 취소');
  });
});

// C2 회귀 — 히어로 CTA의 **라벨과 액션이 서로 다른 값을 근거로 삼던** 결함.
// 라벨은 viewerState(='requested')를 보고 '신청 취소'라고 적었는데, 액션은
// `teams.find(t => t.eligible)`로 고른 팀을 봤다. 내가 신청한 팀은 ALREADY_REQUESTED라
// eligible=false이므로 **절대 선택되지 않고**, 팀을 2개 이상 관리하는 사용자에게는 그 자리에
// 다른 팀이 들어왔다. 그 결과 '신청 취소'를 누르면 철회 대신 **다른 팀으로 새 신청**이 나가고
// (호스트가 그걸 승인하면 내 진짜 신청은 자동 거절되고 신청한 적 없는 팀이 상대팀이 된다),
// 화면은 '신청을 취소했어요.'라고 알렸다.
describe('TeamMatchDetailPageClient — 신청 중인 뷰어의 히어로 CTA는 새 신청을 보내지 않는다', () => {
  function mockRequestedViewer(teams: Array<{
    teamId: string;
    name: string;
    role: string;
    eligible: boolean;
    reasonCode: string;
    applicationId: string | null;
  }>) {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        sport: { sportId: 'sport-futsal', name: '풋살' },
        placeName: '서울 풋살장',
        startsAt: '2026-09-01T10:00:00.000Z',
        capacityText: '1/2',
        status: 'recruiting',
        displayState: 'recruiting',
        // 서버는 "신청서를 낸 사람"에게만 'requested'를 준다(team-matches.service.ts
        // getViewerState) — 즉 이 뷰어에게는 살아 있는 신청서가 정확히 하나 있다.
        viewer: { state: 'requested', manageableHostTeam: false },
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
      },
      isError: false,
    });
    useV1TeamMatchEligibilityMock.mockReturnValue({
      data: { teamMatchId: 'team-match-1', requiresApproval: true, requiresPayment: false, teams },
      isSuccess: true,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    applyTeamMatchMutateAsync.mockResolvedValue({ applicationId: 'app-new' });
    withdrawTeamMatchMutateAsync.mockResolvedValue({ applicationId: 'app-alpha' });
  });

  it('A팀으로 신청한 뒤 B팀도 관리 중이면, CTA는 B팀 신규 신청이 아니라 A팀 신청 철회를 실행한다', () => {
    // eligibility는 createdAt desc라 최근에 만든 B팀이 앞에 온다 — 결함 당시 `find(t => t.eligible)`가
    // 정확히 이 B를 골랐다.
    mockRequestedViewer([
      { teamId: 'team-bravo', name: '브라보FC', role: 'owner', eligible: true, reasonCode: 'OK', applicationId: null },
      { teamId: 'team-alpha', name: '알파FC', role: 'owner', eligible: false, reasonCode: 'ALREADY_REQUESTED', applicationId: 'app-alpha' },
    ]);

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    fireEvent.click(screen.getByRole('button', { name: '상대팀 신청' }));

    // 결함의 핵심: 여기서 B팀(브라보FC) 신규 신청이 나갔다.
    expect(applyTeamMatchMutateAsync).not.toHaveBeenCalled();
    expect(withdrawTeamMatchMutateAsync).toHaveBeenCalledTimes(1);
    // 철회 대상은 A팀의 신청서다 — 훅 생성 인자로만 확인할 수 있다.
    expect(useV1WithdrawTeamMatchApplicationMock).toHaveBeenCalledWith('team-match-1', 'app-alpha');
    // 라벨과 액션이 같은 팀을 가리켜야 한다 — 취소 CTA는 철회할 팀(알파FC)을 이름으로 밝힌다.
    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('알파FC');
    // 철회는 확인을 거친다.
    expect(screen.getByTestId('team-match-apply-confirm')).toHaveTextContent('신청을 취소할까요?');
  });

  it('철회할 신청서를 찾을 수 없으면 CTA를 비활성화하고, 다른 팀으로 신청하지 않는다', () => {
    // 신청 당시 팀에서 운영진 자격을 잃으면 그 팀은 eligibility 목록에서 통째로 빠진다
    // (getUserManageableTeams는 owner/manager 멤버십만 본다) — 그래도 내 신청서는 살아 있어
    // viewerState는 'requested'다. 이때 남은 B팀으로 신청이 나가면 안 된다.
    mockRequestedViewer([
      { teamId: 'team-bravo', name: '브라보FC', role: 'owner', eligible: true, reasonCode: 'OK', applicationId: null },
    ]);

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.queryByRole('button', { name: '상대팀 신청' })).not.toBeInTheDocument();
    // 라벨도 남은 팀(브라보FC)을 가리키면 안 되고, 아무 일도 못 하는 버튼에 '신청 취소'라고
    // 적어두면 "여기서 취소된다"는 거짓 안내가 된다 — 왜 못 하는지를 알려야 한다.
    const label = screen.getByTestId('team-match-apply-label');
    expect(label).not.toHaveTextContent('브라보FC');
    expect(label).not.toHaveTextContent('신청 취소');
    expect(label.textContent?.trim()).toBeTruthy();
  });
});

// 20건 컷오프 페이지네이션 결함 회귀 방지(2026-08-27 감사) — matches-client.test.tsx의
// 동일 계열 테스트와 짝을 이룬다.
describe('TeamMatchListPageClient — 커서 페이지네이션 누적', () => {
  function page(items: Array<{ id: string; title: string; status?: 'recruiting' | 'closed' }>, nextCursor: string | null) {
    return {
      data: {
        items: items.map((item) => ({
          id: item.id,
          teamMatchId: item.id,
          title: item.title,
          sportName: '풋살',
          startsAt: '2026-09-01T10:00:00.000Z',
          status: item.status ?? 'recruiting',
        })),
        nextCursor,
        pageInfo: { nextCursor, hasNext: nextCursor !== null },
      },
      isError: false,
      isFetching: false,
      isPending: false,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    searchParamsRef.current = new URLSearchParams();
    useV1TeamMatchesMock.mockImplementation((filters?: { cursor?: string }, options?: { enabled?: boolean }) => {
      if (options && options.enabled === false) {
        return { data: undefined, isError: false, isFetching: false, isPending: true };
      }
      if (!filters?.cursor) {
        return page([{ id: 'tm1', title: '팀매치 1', status: 'closed' }], 'cursor-page-2');
      }
      return page([{ id: 'tm2', title: '팀매치 2' }], null);
    });
  });

  it('첫 페이지는 hasNext=true로 "더 보기"를 보여주고, 클릭하면 두 번째 페이지가 이어 붙는다', () => {
    render(<TeamMatchListPageClient />);

    expect(screen.getByTestId('team-match-count')).toHaveTextContent('1');
    expect(screen.getByTestId('team-match-sport-counts')).toHaveTextContent('전체:1|풋살:1');
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));

    expect(screen.getByTestId('team-match-count')).toHaveTextContent('2');
    expect(screen.getByTestId('team-match-sport-counts')).toHaveTextContent('전체:2|풋살:2');
    expect(screen.getByTestId('team-match-order')).toHaveTextContent('팀매치 1|팀매치 2');
    expect(screen.queryByRole('button', { name: '더 보기' })).not.toBeInTheDocument();
  });

  it('이미 불러온 페이지도 마감 상태로 새로고침되어 누적 카드가 오래된 모집 중 상태로 남지 않는다', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const expiredItem = {
      id: 'tm-expired-page-1',
      teamMatchId: 'tm-expired-page-1',
      title: '이전 페이지 만료 경기',
      sportName: '풋살',
      startsAt: '2026-09-01T10:00:00.000Z',
      status: 'recruiting' as const,
    };
    const refreshedPage = {
      items: [{ ...expiredItem, status: 'closed' as const, displayState: 'closed' as const }],
      nextCursor: null,
      pageInfo: { nextCursor: null, hasNext: false },
    };
    client.setQueryDefaults(v1Keys.teamMatchesAll(), {
      queryFn: async ({ queryKey }) => {
        const filters = queryKey[2] as { cursor?: string };
        return filters.cursor ? { items: [], nextCursor: null, pageInfo: { nextCursor: null, hasNext: false } } : refreshedPage;
      },
    });
    client.setQueryData(v1Keys.teamMatches({ date: TODAY }), {
      items: [expiredItem],
      nextCursor: 'cursor-page-2',
      pageInfo: { nextCursor: 'cursor-page-2', hasNext: true },
    });
    client.setQueryData(v1Keys.teamMatches({ date: TODAY, cursor: 'cursor-page-2' }), {
      items: [{ id: 'tm-page-2', teamMatchId: 'tm-page-2', title: '두 번째 페이지', sportName: '풋살', startsAt: '2026-09-01T10:00:00.000Z', status: 'recruiting' }],
      nextCursor: null,
      pageInfo: { nextCursor: null, hasNext: false },
    });
    client.setQueryData([...v1Keys.teamMatchesAll(), 'pagination', JSON.stringify({ date: TODAY })], {
      cursor: 'cursor-page-2',
      accumulated: [expiredItem],
    });
    useV1TeamMatchesMock.mockImplementation((filters?: { cursor?: string }) => ({
      ...page([{ id: 'tm-page-2', title: '두 번째 페이지' }], null),
      dataUpdatedAt: 1,
      isSuccess: true,
      isPlaceholderData: false,
    }));

    renderTestingLibrary(<TeamMatchListPageClient />, {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });

    await waitFor(() => {
      expect(screen.getByTestId('team-match-states').textContent?.startsWith('closed')).toBe(true);
    });
  });

  it('추천순에서 첫 페이지의 다음 커서가 사라져도 로드했던 페이지를 재조회해 실패는 보존하고 다음 성공에서 제거한다', async () => {
    searchParamsRef.current = new URLSearchParams('sort=recommended');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const expiredItem = {
      id: 'tm-expired-recommended',
      teamMatchId: 'tm-expired-recommended',
      title: '추천순 만료 경기',
      sportName: '풋살',
      startsAt: '2026-09-01T10:00:00.000Z',
      status: 'recruiting' as const,
    };
    const failedRefreshItem = {
      id: 'tm-failed-refresh-page',
      teamMatchId: 'tm-failed-refresh-page',
      title: '새로고침 실패 페이지 경기',
      sportName: '풋살',
      startsAt: '2026-09-01T10:00:00.000Z',
      status: 'recruiting' as const,
    };
    let failPageTwo = true;
    const pageTwoRequests: Array<{ cursor?: string; outcome: 'rejected' | 'resolved' }> = [];
    client.setQueryDefaults(v1Keys.teamMatchesAll(), {
      queryFn: async ({ queryKey }) => {
        const filters = queryKey[2] as { cursor?: string };
        if (filters.cursor === 'cursor-page-2') {
          const outcome = failPageTwo ? 'rejected' : 'resolved';
          pageTwoRequests.push({ cursor: filters.cursor, outcome });
          if (failPageTwo) throw new Error('temporary previous-page refresh failure');
        }
        return { items: [], nextCursor: null, pageInfo: { nextCursor: null, hasNext: false } };
      },
    });
    client.setQueryData(v1Keys.teamMatches({ sort: 'recommended', date: TODAY }), {
      items: [expiredItem],
      nextCursor: 'cursor-page-2',
      pageInfo: { nextCursor: 'cursor-page-2', hasNext: true },
    });
    client.setQueryData(v1Keys.teamMatches({ sort: 'recommended', date: TODAY, cursor: 'cursor-page-2' }), {
      items: [failedRefreshItem],
      nextCursor: 'cursor-page-3',
      pageInfo: { nextCursor: 'cursor-page-3', hasNext: true },
    });
    client.setQueryData(v1Keys.teamMatches({ sort: 'recommended', date: TODAY, cursor: 'cursor-page-3' }), {
      items: [{ id: 'tm-current-recommended', teamMatchId: 'tm-current-recommended', title: '현재 추천 경기', sportName: '풋살', startsAt: '2026-09-01T10:00:00.000Z', status: 'recruiting' }],
      nextCursor: null,
      pageInfo: { nextCursor: null, hasNext: false },
    });
    client.setQueryData([...v1Keys.teamMatchesAll(), 'pagination', JSON.stringify({ sort: 'recommended', date: TODAY })], {
      cursor: 'cursor-page-3',
      accumulated: [expiredItem, failedRefreshItem],
    });
    client.setQueryData([...v1Keys.teamMatchesAll(), 'pagination', JSON.stringify({ sort: 'recommended', date: TODAY }), 'loaded-page-cursors'], ['cursor-page-2']);
    const currentPageResponse = page([{ id: 'tm-current-recommended', title: '현재 추천 경기' }], null);
    let currentPageDataUpdatedAt = 1;
    useV1TeamMatchesMock.mockImplementation((filters?: { cursor?: string }) => ({
      ...currentPageResponse,
      dataUpdatedAt: currentPageDataUpdatedAt,
      isSuccess: true,
      isPlaceholderData: false,
    }));

    const { rerender } = renderTestingLibrary(<TeamMatchListPageClient />, {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });

    await waitFor(() => expect(screen.getByTestId('team-match-order')).toHaveTextContent('현재 추천 경기'));
    await waitFor(() => expect(pageTwoRequests).toContainEqual({ cursor: 'cursor-page-2', outcome: 'rejected' }));
    expect(screen.getByTestId('team-match-order')).not.toHaveTextContent('추천순 만료 경기');
    expect(screen.getByTestId('team-match-order')).toHaveTextContent('새로고침 실패 페이지 경기');
    expect(screen.getByTestId('team-match-count')).toHaveTextContent('2');

    const failedPageTwoRequestCount = pageTwoRequests.length;
    rerender(<TeamMatchListPageClient />);
    expect(pageTwoRequests).toHaveLength(failedPageTwoRequestCount);
    failPageTwo = false;
    currentPageDataUpdatedAt += 1;
    rerender(<TeamMatchListPageClient />);
    await waitFor(() => expect(pageTwoRequests.slice(failedPageTwoRequestCount)).toContainEqual({ cursor: 'cursor-page-2', outcome: 'resolved' }));
    await waitFor(() => expect(screen.getByTestId('team-match-order')).not.toHaveTextContent('새로고침 실패 페이지 경기'));
    expect(screen.getByTestId('team-match-order')).toHaveTextContent('현재 추천 경기');
  });

  it('성공 갱신에서 다른 이전 페이지로 이동한 카드도 기존 누적 순서로 유지한다', async () => {
    searchParamsRef.current = new URLSearchParams('sort=recommended');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const removedItem = { id: 'tm-removed-from-loaded-pages', teamMatchId: 'tm-removed-from-loaded-pages', title: '사라진 카드', sportName: '풋살', startsAt: '2026-09-01T10:00:00.000Z', status: 'recruiting' as const };
    const movedItem = { id: 'tm-moved-between-pages', teamMatchId: 'tm-moved-between-pages', title: '이동 카드 이전 응답', sportName: '풋살', startsAt: '2026-09-01T10:00:00.000Z', status: 'recruiting' as const };
    const pageTwoB = { id: 'tm-page-two-b', teamMatchId: 'tm-page-two-b', title: '페이지2 B', sportName: '풋살', startsAt: '2026-09-01T10:00:00.000Z', status: 'recruiting' as const };
    const pageTwoD = { id: 'tm-page-two-d', teamMatchId: 'tm-page-two-d', title: '페이지2 D', sportName: '풋살', startsAt: '2026-09-01T10:00:00.000Z', status: 'recruiting' as const };
    const movedItemRefreshed = { ...movedItem, title: '이동 카드 최신 응답', status: 'closed' as const, displayState: 'closed' as const };
    client.setQueryDefaults(v1Keys.teamMatchesAll(), {
      queryFn: async ({ queryKey }) => {
        const filters = queryKey[2] as { cursor?: string };
        if (filters.cursor === 'cursor-page-2') {
          return { items: [pageTwoD, movedItemRefreshed, pageTwoB], nextCursor: null, pageInfo: { nextCursor: null, hasNext: false } };
        }
        return { items: [], nextCursor: null, pageInfo: { nextCursor: null, hasNext: false } };
      },
    });
    client.setQueryData(v1Keys.teamMatches({ sort: 'recommended', date: TODAY }), {
      items: [movedItem, removedItem], nextCursor: 'cursor-page-2', pageInfo: { nextCursor: 'cursor-page-2', hasNext: true },
    });
    client.setQueryData(v1Keys.teamMatches({ sort: 'recommended', date: TODAY, cursor: 'cursor-page-2' }), {
      items: [pageTwoB, pageTwoD], nextCursor: 'cursor-page-3', pageInfo: { nextCursor: 'cursor-page-3', hasNext: true },
    });
    client.setQueryData(v1Keys.teamMatches({ sort: 'recommended', date: TODAY, cursor: 'cursor-page-3' }), {
      items: [{ id: 'tm-current-moved', teamMatchId: 'tm-current-moved', title: '현재 추천 경기', sportName: '풋살', startsAt: '2026-09-01T10:00:00.000Z', status: 'recruiting' }],
      nextCursor: null, pageInfo: { nextCursor: null, hasNext: false },
    });
    client.setQueryData([...v1Keys.teamMatchesAll(), 'pagination', JSON.stringify({ sort: 'recommended', date: TODAY })], {
      cursor: 'cursor-page-3', accumulated: [removedItem, movedItem, pageTwoB, pageTwoD],
    });
    client.setQueryData([...v1Keys.teamMatchesAll(), 'pagination', JSON.stringify({ sort: 'recommended', date: TODAY }), 'loaded-page-cursors'], ['cursor-page-2']);
    useV1TeamMatchesMock.mockImplementation(() => ({
      ...page([{ id: 'tm-current-moved', title: '현재 추천 경기' }], null), dataUpdatedAt: 1, isSuccess: true, isPlaceholderData: false,
    }));

    renderTestingLibrary(<TeamMatchListPageClient />, {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });

    await waitFor(() => expect(screen.getByTestId('team-match-order')).toHaveTextContent('이동 카드 최신 응답|페이지2 B|페이지2 D|현재 추천 경기'));
    expect(screen.getByTestId('team-match-order')).not.toHaveTextContent('사라진 카드');
    expect(screen.getByTestId('team-match-states')).toHaveTextContent('closed|open|open|open');
  });

  it('종목을 선택해도 종목별 숫자에 선택된 종목의 별도 페이지를 섞지 않는다', () => {
    searchParamsRef.current = new URLSearchParams('sportId=futsal-id');
    useV1TeamMatchesMock.mockImplementation((filters?: { sportId?: string }, options?: { enabled?: boolean }) => {
      if (options?.enabled === false) return { data: undefined, isError: false, isFetching: false, isPending: true };
      return filters?.sportId
        ? page([{ id: 'tm-outside-first-page', title: '다른 풋살 팀매치' }], null)
        : page([{ id: 'tm1', title: '첫 페이지 풋살 팀매치' }], 'cursor-page-2');
    });

    render(<TeamMatchListPageClient />);

    expect(screen.getByTestId('team-match-count')).toHaveTextContent('1');
    expect(screen.getByTestId('team-match-sport-counts')).toHaveTextContent('전체:1|풋살:1');
  });

  // 훅의 기본값은 폴링 없음이다(use-v1-api.team-match-expiry-refresh.test.tsx) — 이 화면만 직접 켠다.
  it.each([
    ['필터 없는 목록', '', (filters?: { date?: string; sportId?: string; includeFacets?: boolean }) => filters?.date === TODAY && !filters.sportId && !filters.includeFacets],
    ['필터를 건 목록', 'sportId=futsal-id', (filters?: { sportId?: string; includeFacets?: boolean }) => filters?.sportId === 'futsal-id' && !filters.includeFacets],
  ])('%s 조회는 15초마다 다시 받고, 건수 조회는 폴링하지 않는다', (_label, query, isVisibleList) => {
    searchParamsRef.current = new URLSearchParams(query);
    useV1TeamMatchesMock.mockImplementation(() => page([{ id: 'tm1', title: '풋살 팀매치' }], null));

    render(<TeamMatchListPageClient />);

    type Call = [{ includeFacets?: boolean; sportId?: string } | undefined, { enabled?: boolean; refetchInterval?: number | false } | undefined];
    const calls = useV1TeamMatchesMock.mock.calls as Call[];
    const visible = calls.filter(([filters, options]) => isVisibleList(filters) && options?.enabled !== false);
    expect(visible.length).toBeGreaterThan(0);
    for (const [, options] of visible) expect(options?.refetchInterval).toBe(15_000);
    const counts = calls.filter(([filters]) => filters?.includeFacets === true);
    expect(counts.length).toBeGreaterThan(0);
    for (const [, options] of counts) expect(options?.refetchInterval).toBeUndefined();
  });
});

describe('TeamMatchDetailPageClient — 로딩 중 목업 노출 방지', () => {
  it('팀매치를 아직 못 받았으면 목업 상세("FC 발빠른놈들" 등) 대신 스켈레톤을 렌더한다', () => {
    useV1TeamMatchMock.mockReturnValue({ data: undefined, isError: false });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-detail-skeleton')).toBeTruthy();
    // 목업 팀매치(team-matches.view-model.ts)의 어떤 필드도 화면에 닿지 않아야 한다.
    expect(screen.queryByTestId('team-match-address')).toBeNull();
    expect(screen.queryByTestId('team-match-manner')).toBeNull();
  });
});

// /team-matches/:id는 topBar:false라 셸 뒤로가기가 없고 페이지가 직접 모바일 링크를 그린다 —
// 목적지는 이 탭에서 들어온 화면이고, 없으면 전체 팀매치 목록이다(MD-QA #15 후속).
describe('TeamMatchDetailPageClient — 뒤로가기 목적지(들어온 화면)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    openColdTab('/team-matches/team-match-1');
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        sport: { sportId: 'sport-futsal', name: '풋살' },
        placeName: '서울 풋살장',
        startsAt: '2026-08-01T10:00:00.000Z',
        capacityText: '2/2',
        displayState: 'recruiting',
        status: 'recruiting',
        viewer: { state: 'none', manageableHostTeam: false, participantMember: false },
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
      },
      isError: false,
    });
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
  });

  afterEach(() => {
    __resetNavigationHistoryForTests();
  });

  it('다른 화면에서 들어왔으면 그 화면으로 돌아가도록 model.detailBackHref에 실어 보낸다', () => {
    enterFrom('/teams/team-host', '/team-matches/team-match-1');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-detail-back-href')).toHaveTextContent('/teams/team-host');
  });

  it('들어온 화면이 없으면(새 탭·공유 링크) 전체 팀매치 목록으로 돌아간다', () => {
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-detail-back-href')).toHaveTextContent('/team-matches');
  });

  it('알림에서 들어오면 알림 화면으로 돌아간다', () => {
    enterFrom('/notifications', '/team-matches/team-match-1');

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-detail-back-href')).toHaveTextContent('/notifications');
  });
});

// H6 — 상세 맨 위 "지금 할 일" 카드와 ⋯ 메뉴에 들어가는 모델. 화면(team-matches-page)은 모킹했으니
// 여기서는 서버 응답 → 모델 계약만 본다.
describe('TeamMatchDetailPageClient — 호스트의 신청 승인·관리 메뉴 모델 (H6)', () => {
  const FUTURE = '2099-08-01T10:00:00.000Z';
  function application(id: string, status: string, extra: Record<string, unknown> = {}) {
    return {
      applicationId: id,
      status,
      message: null,
      createdAt: '2026-09-30T09:00:00.000Z',
      reviewedAt: status === 'requested' ? null : '2026-09-30T10:00:00.000Z',
      applicantTeam: { teamId: `team-${id}`, name: `${id}팀`, logoUrl: null, sportName: '풋살', levelLabel: null, trustState: 'none', ratingScore: 4.5, ratingCount: 2, wins: 3, score: null, matchCount: 5 },
      appliedBy: { userId: `user-${id}`, displayName: `${id} 팀장`, profileImageUrl: null },
      canApprove: status === 'requested',
      canReject: status === 'requested',
      ...extra,
    };
  }
  function mockHost(data: Record<string, unknown>) {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'tm-h6',
        teamMatchId: 'tm-h6',
        title: '팀매치',
        sportName: '풋살',
        placeName: '경기장',
        startsAt: FUTURE,
        deadlineAt: FUTURE,
        status: 'recruiting',
        lifecycle: { canEdit: true, canDelete: false, onHoldReason: null, canCloseRecruitment: true, canReopenRecruitment: false },
        viewer: { state: 'host_team', manageableHostTeam: true },
        hostTeam: { teamId: 'team-host', name: '마포 FC' },
        ...data,
      },
      isError: false,
    });
  }
  const json = (testId: string) => JSON.parse(screen.getByTestId(testId).textContent ?? 'null');

  beforeEach(() => {
    vi.clearAllMocks();
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
  });
  afterEach(() => {
    applicationsRef.current = undefined;
    applicationsFailedRef.current = false;
    lineupRef.current = undefined;
    myTeamsRef.current = undefined;
  });

  it('신청 목록 조회가 실패하면 모델이 실패를 싣고, 다시 불러오기는 그 조회를 다시 부른다', () => {
    mockHost({});
    applicationsFailedRef.current = true;
    render(<TeamMatchDetailPageClient teamMatchId="tm-h6" />);

    fireEvent.click(screen.getByRole('button', { name: '신청 목록 다시 불러오기' }));
    expect(refetchApplications).toHaveBeenCalledTimes(1);
  });

  it('조회에 성공한 0건은 실패가 아니다', () => {
    mockHost({});
    applicationsRef.current = { items: [] };
    render(<TeamMatchDetailPageClient teamMatchId="tm-h6" />);

    expect(screen.queryByRole('button', { name: '신청 목록 다시 불러오기' })).not.toBeInTheDocument();
  });

  it('모집 중 — 신청 팀의 신청자·한마디를 싣고, 마감은 끝나는 팀 수를 말하며 확인을 받는다', () => {
    mockHost({});
    applicationsRef.current = { items: [
      application('a', 'requested', { message: '  저녁 경기 좋아요.  ' }),
      application('b', 'requested'),
      application('c', 'rejected'),
    ] };
    render(<TeamMatchDetailPageClient teamMatchId="tm-h6" />);

    expect(json('team-match-applicants')).toEqual([
      { name: 'a팀', applicationStatus: 'requested', appliedByName: 'a 팀장', message: '저녁 경기 좋아요.' },
      { name: 'b팀', applicationStatus: 'requested', appliedByName: 'b 팀장', message: null },
      { name: 'c팀', applicationStatus: 'rejected', appliedByName: 'c 팀장', message: null },
    ]);
    const [close, cancel] = json('team-match-host-action-details');
    expect(close).toMatchObject({ label: '모집 마감', description: '대기 중인 신청 2팀이 종료돼요.', confirm: { tone: 'default' } });
    expect(close.confirm.message).toContain('대기 중인 신청 2팀이 종료되고 알림이 가요.');
    expect(cancel).toMatchObject({ label: '팀매치 취소', description: '취소하면 되돌릴 수 없어요.' });
    expect(json('team-match-manage-menu')).toMatchObject({ edit: { href: '/team-matches/tm-h6/edit' }, history: [{ name: 'c팀', statusLabel: '거절' }] });
    expect(screen.getByTestId('team-match-next-action')).toHaveTextContent('매치 수정');
    expect(screen.getByTestId('team-match-status-caption')).toHaveTextContent('모집 상태');
    expect(screen.getByTestId('team-match-status-label')).toHaveTextContent('모집 중 · 신청 2팀');
  });

  it('대기 신청이 없으면 마감은 확인 없이 바로 실행된다', () => {
    mockHost({});
    applicationsRef.current = { items: [] };
    render(<TeamMatchDetailPageClient teamMatchId="tm-h6" />);

    expect(json('team-match-host-action-details')[0]).toEqual({ label: '모집 마감', description: '더 이상 신청을 받지 않아요.', confirm: null });
  });

  it('자동 마감된 매치는 남은 대기 신청 종료 액션과 파괴 동작 확인을 표시한다', () => {
    mockHost({
      status: 'closed',
      displayState: 'closed',
      deadlineAt: '2026-08-01T10:00:00.000Z',
      lifecycle: { canEdit: true, canDelete: false, onHoldReason: null, canCloseRecruitment: true, canReopenRecruitment: false },
    });
    applicationsRef.current = { items: [application('a', 'requested'), application('b', 'requested')] };
    render(<TeamMatchDetailPageClient teamMatchId="tm-h6" />);

    expect(screen.getByTestId('team-match-host-actions')).toHaveTextContent('대기 신청 종료,팀매치 취소');
    expect(json('team-match-host-action-details')[0]).toMatchObject({
      label: '대기 신청 종료',
      description: '대기 중인 신청 2팀이 종료돼요.',
      confirm: {
        title: '대기 신청을 종료할까요?',
        message: '대기 중인 신청 2팀이 종료되고 알림이 가요.',
        confirmLabel: '대기 신청 종료',
      },
    });
    expect(screen.getByTestId('team-match-next-action')).toBeEmptyDOMElement();
    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('신청 마감');
    expect(json('team-match-manage-menu').edit).toEqual({ href: '/team-matches/tm-h6/edit' });
  });

  it('직접 마감한 매치는 재개가 다음 할 일이고 수정은 이유와 함께 잠긴다', () => {
    mockHost({
      status: 'closed',
      displayState: 'closed',
      lifecycle: { canEdit: false, canDelete: false, onHoldReason: null, canCloseRecruitment: false, canReopenRecruitment: true },
    });
    render(<TeamMatchDetailPageClient teamMatchId="tm-h6" />);

    expect(screen.getByTestId('team-match-host-actions')).toHaveTextContent('모집 재개,팀매치 취소');
    expect(screen.getByTestId('team-match-next-action')).toHaveTextContent('모집 재개');
    expect(json('team-match-manage-menu').edit.lockedReason).toBe('모집을 마감해서 수정할 수 없어요.');
  });

  it('마감·재개 capability가 없으면 상태값만으로 액션을 추측하지 않는다', () => {
    mockHost({
      status: 'closed',
      displayState: 'closed',
      deadlineAt: '2026-08-01T10:00:00.000Z',
      lifecycle: { canEdit: false, canDelete: false, onHoldReason: null, canCloseRecruitment: false, canReopenRecruitment: false },
    });

    render(<TeamMatchDetailPageClient teamMatchId="tm-h6" />);

    expect(screen.getByTestId('team-match-host-actions')).toHaveTextContent('팀매치 취소');
    expect(screen.getByTestId('team-match-host-actions')).not.toHaveTextContent(/모집 마감|모집 재개|대기 신청 종료/);
  });

  // 취소·수정은 ⋯ 메뉴가 맡고, 보류 결정 패널(MatchLifecyclePanel)은 보류 매치에만 남는다 — 메뉴에 없던 "삭제"는 메뉴로 옮겼다.
  it('지원 이력이 없는 모집 중 매치는 ⋯ 메뉴에 삭제가 있고, 상세에는 관리 패널이 없다', () => {
    mockHost({ lifecycle: { canEdit: true, canDelete: true, onHoldReason: null, canCloseRecruitment: true, canReopenRecruitment: false } });
    render(<TeamMatchDetailPageClient teamMatchId="tm-h6" />);

    expect(screen.getByTestId('team-match-host-actions')).toHaveTextContent('모집 마감,팀매치 취소,팀매치 삭제');
    expect(json('team-match-host-action-details')[2]).toMatchObject({ label: '팀매치 삭제', confirm: { confirmLabel: '팀매치 삭제' } });
    expect(screen.getByTestId('team-match-lifecycle-panel')).toHaveTextContent('false');
  });

  it('대조군 — 삭제할 수 없는 매치(canDelete=false)의 메뉴에는 삭제가 없다', () => {
    mockHost({ lifecycle: { canEdit: true, canDelete: false, onHoldReason: null, canCloseRecruitment: true, canReopenRecruitment: false } });
    render(<TeamMatchDetailPageClient teamMatchId="tm-h6" />);

    expect(screen.getByTestId('team-match-host-actions')).toHaveTextContent(/^모집 마감,팀매치 취소$/);
  });

  it('시작 시간이 지난 미매칭 매치는 마감으로 표시하고 취소·삭제는 메뉴에서 처리한다', () => {
    mockHost({ status: 'closed', lifecycle: { canEdit: true, canDelete: true, onHoldReason: null, canCloseRecruitment: false, canReopenRecruitment: false } });
    render(<TeamMatchDetailPageClient teamMatchId="tm-h6" />);

    expect(screen.getByTestId('team-match-lifecycle-panel')).toHaveTextContent('false');
    expect(screen.getByTestId('team-match-host-actions')).toHaveTextContent('팀매치 취소');
    expect(screen.getByTestId('team-match-host-actions')).toHaveTextContent('팀매치 삭제');
  });

  it('상대 확정 뒤 — 진행 체크리스트(확정 시각·명단 제출·잠금 안내)와 하단 바 참석명단 관리', () => {
    mockHost({
      status: 'matched',
      gameId: 'game-1',
      lifecycle: { canEdit: false, canDelete: false, onHoldReason: null, canCloseRecruitment: false, canReopenRecruitment: false },
      approvedOpponentTeam: { teamId: 'team-a', name: 'a팀', applicationId: 'a' },
    });
    myTeamsRef.current = { items: [{ teamId: 'team-host', role: 'owner' }] };
    applicationsRef.current = { items: [application('a', 'approved'), application('b', 'rejected', { reviewedAt: '2026-09-30T10:00:00.050Z' })] };
    const starter = (id: string) => ({ id, userId: id, displayName: id, jerseyNumber: null, position: null, goalkeeper: false, positionX: null, positionY: null });
    lineupRef.current = {
      state: 'SUBMITTED', revision: 2, publicLineupAt: null, starters: [starter('p1'), starter('p2')], bench: [],
      opponent: { teamName: 'a팀', submitted: true, published: true, participantCount: 5 },
    };
    render(<TeamMatchDetailPageClient teamMatchId="tm-h6" />);

    const progress = json('team-match-progress');
    expect(progress).toMatchObject({ opponentName: 'a팀', lineupSubmitted: true });
    // 참석명단 칸이 우리 인원과 상대 명단 입구를 함께 싣는다(H5 D-1 을 체크리스트 안으로).
    expect(progress.attendance).toMatchObject({
      ownCount: 2,
      opponent: { name: 'a팀', badge: { label: '공개됨 · 5명' }, viewHref: '/team-matches/tm-h6/lineup/opponent' },
    });
    expect(progress.confirmedAtLabel).toMatch(/19:00$/);
    expect(progress.lockNote).toContain('상대팀이 정해진 뒤에는 바꿀 수 없어요');
    expect(screen.getByTestId('team-match-next-action')).toHaveTextContent('참석명단 관리');
    expect(screen.getByTestId('team-match-status-caption')).toHaveTextContent('경기 준비');
    expect(screen.getByTestId('team-match-status-label')).toHaveTextContent('참석명단 제출 완료');
    const menu = json('team-match-manage-menu');
    expect(menu.edit.lockedReason).toContain('상대팀이 정해져서');
    expect(menu.history.map((item: { statusLabel: string }) => item.statusLabel)).toEqual(['승인 완료', '자동 종료']);
    expect(json('team-match-host-action-details')[0].description).toBe('취소하면 a팀에 알림이 가요.');
  });

  it('신청 팀 쪽 운영진은 홈팀을 상대로 보고, 호스트용 잠금 안내·관리 메뉴는 받지 않는다', () => {
    mockHost({
      status: 'matched',
      viewer: { state: 'approved', manageableHostTeam: false, manageableOpponentTeam: true },
      approvedOpponentTeam: { teamId: 'team-a', name: 'a팀', applicationId: 'a' },
    });
    render(<TeamMatchDetailPageClient teamMatchId="tm-h6" />);

    expect(json('team-match-progress')).toMatchObject({ opponentName: '마포 FC', confirmedAtLabel: null, lockNote: null });
    expect(json('team-match-manage-menu')).toBeNull();
  });
});

describe('TeamMatchDetailPageClient — 여러 팀 팀장의 신청 팀 선택 (H6 N-1)', () => {
  function mockViewer(teams: Array<{ teamId: string; name: string; logoUrl?: string | null; role: string; eligible: boolean; reasonCode: string }>, viewerState = 'none') {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'tm-n1',
        teamMatchId: 'tm-n1',
        title: '팀매치',
        sportName: '풋살',
        placeName: '경기장',
        startsAt: '2099-08-01T10:00:00.000Z',
        status: 'recruiting',
        viewerState,
        viewer: { state: viewerState },
        hostTeam: { teamId: 'team-host', name: '마포 FC' },
      },
      isError: false,
    });
    useV1TeamMatchEligibilityMock.mockReturnValue({
      data: { teamMatchId: 'tm-n1', requiresApproval: true, requiresPayment: false, teams: teams.map((team) => ({ ...team, applicationId: team.reasonCode === 'ALREADY_REQUESTED' ? `app-${team.teamId}` : null })) },
      isSuccess: true,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    applyTeamMatchMutateAsync.mockResolvedValue({ applicationId: 'app-new', status: 'requested' });
  });
  afterEach(() => window.localStorage.clear());

  it('신청 가능한 팀이 2개면 시트를 쓰고, 마지막으로 신청한 팀이 기본이며 못 하는 팀은 이유와 함께 잠긴다', () => {
    window.localStorage.setItem('teameet.v1.lastTeamMatchApplyTeamId', 'team-b');
    mockViewer([
      { teamId: 'team-a', name: 'A팀', role: 'owner', eligible: true, reasonCode: 'OK' },
      { teamId: 'team-b', name: 'B팀', role: 'manager', eligible: true, reasonCode: 'OK' },
      { teamId: 'team-c', name: 'C팀', role: 'owner', eligible: false, reasonCode: 'SPORT_MISMATCH' },
    ]);
    render(<TeamMatchDetailPageClient teamMatchId="tm-n1" />);

    const picker = screen.getByTestId('team-match-apply-picker');
    expect(picker).toHaveAttribute('data-default-team', 'team-b');
    expect(picker).toHaveTextContent('A팀:팀장:|B팀:매니저:|C팀:팀장:이 팀매치와 종목이 다른 팀이에요');
    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('신청하기');
  });

  // MD-QA #112 — 팀이 하나뿐인 팀장도 부담금·한마디를 확인하는 시트를 거친다.
  it('신청 가능한 팀이 1개여도 시트를 쓰고, 못 하는 팀은 이유와 함께 잠긴다', () => {
    mockViewer([
      { teamId: 'team-a', name: 'A팀', role: 'owner', eligible: true, reasonCode: 'OK' },
      { teamId: 'team-c', name: 'C팀', role: 'owner', eligible: false, reasonCode: 'SPORT_MISMATCH' },
    ]);
    render(<TeamMatchDetailPageClient teamMatchId="tm-n1" />);

    const picker = screen.getByTestId('team-match-apply-picker');
    expect(picker).toHaveAttribute('data-default-team', 'team-a');
    expect(picker).toHaveTextContent('C팀:팀장:이 팀매치와 종목이 다른 팀이에요');
    expect(screen.getByTestId('team-match-apply-label')).toHaveTextContent('신청하기');
  });

  it('경계 — 신청 가능한 팀이 하나도 없으면 시트를 열지 않는다', () => {
    mockViewer([
      { teamId: 'team-c', name: 'C팀', role: 'owner', eligible: false, reasonCode: 'SPORT_MISMATCH' },
    ]);
    render(<TeamMatchDetailPageClient teamMatchId="tm-n1" />);

    expect(screen.queryByTestId('team-match-apply-picker')).not.toBeInTheDocument();
  });

  it('시트로 신청하면 고른 팀과 한마디를 보내고, 그 팀을 다음 기본값으로 기억한다', async () => {
    mockViewer([
      { teamId: 'team-a', name: 'A팀', role: 'owner', eligible: true, reasonCode: 'OK' },
      { teamId: 'team-b', name: 'B팀', role: 'manager', eligible: true, reasonCode: 'OK' },
    ]);
    render(<TeamMatchDetailPageClient teamMatchId="tm-n1" />);

    fireEvent.click(screen.getByRole('button', { name: '시트로 신청' }));

    await waitFor(() => expect(applyTeamMatchMutateAsync).toHaveBeenCalledWith({ applicantTeamId: 'team-b', message: '한마디' }));
    await waitFor(() => expect(window.localStorage.getItem('teameet.v1.lastTeamMatchApplyTeamId')).toBe('team-b'));
  });

  // 서버가 내려준 팀 엠블럼이 시트까지 이어져야 한다 — 중간에 빠지면 화면은 팀 id 로 만든 임시
  // 무늬만 그린다(2026-10-04 사용자 제보). 엠블럼이 없는 팀은 빈 값으로 남는다.
  it('서버가 준 팀 엠블럼을 신청 시트의 팀 행에 그대로 싣는다', () => {
    mockViewer([
      { teamId: 'team-a', name: 'A팀', logoUrl: '/images/team-logos/team-logo-03.jpg', role: 'owner', eligible: true, reasonCode: 'OK' },
      { teamId: 'team-b', name: 'B팀', logoUrl: null, role: 'manager', eligible: true, reasonCode: 'OK' },
    ]);
    render(<TeamMatchDetailPageClient teamMatchId="tm-n1" />);

    expect(screen.getByTestId('team-match-apply-picker')).toHaveAttribute('data-logos', '/images/team-logos/team-logo-03.jpg|');
  });

  it('승인 대기 중인 신청 팀의 엠블럼을 "우리 팀" 자리에 싣는다', () => {
    mockViewer([
      { teamId: 'team-a', name: 'A팀', logoUrl: '/uploads/a-emblem.png', role: 'owner', eligible: false, reasonCode: 'ALREADY_REQUESTED' },
    ], 'requested');
    render(<TeamMatchDetailPageClient teamMatchId="tm-n1" />);

    expect(screen.getByTestId('team-match-my-application-team')).toHaveAttribute('data-logo', '/uploads/a-emblem.png');
  });

  it('승인 대기 중인 신청 팀은 히어로 "우리 팀" 자리에 그 팀을 싣고, 시트는 없다', () => {
    mockViewer([
      { teamId: 'team-a', name: 'A팀', role: 'owner', eligible: false, reasonCode: 'ALREADY_REQUESTED' },
      { teamId: 'team-b', name: 'B팀', role: 'owner', eligible: false, reasonCode: 'ALREADY_REQUESTED_WITH_ANOTHER_TEAM' },
    ], 'requested');
    render(<TeamMatchDetailPageClient teamMatchId="tm-n1" />);

    expect(screen.getByTestId('team-match-my-application-team')).toHaveTextContent('A팀');
    expect(screen.queryByTestId('team-match-apply-picker')).not.toBeInTheDocument();
  });
});

// The detail drops the "other matches" pitch for the match's own teams, so the client has to say who counts as one.
describe('TeamMatchDetailPageClient — 경기 당사자 판정(viewerIsParticipant)', () => {
  function mockViewer(viewer: Record<string, unknown>, viewerState: V1TeamMatchViewerState = 'none', isPlaceholderData = false) {
    useV1TeamMatchMock.mockReturnValue({
      data: {
        id: 'team-match-1',
        teamMatchId: 'team-match-1',
        title: '풋살 팀매치',
        sportName: '풋살',
        startsAt: '2026-10-01T10:00:00.000Z',
        status: 'matched',
        displayState: 'matched',
        viewerState,
        viewer: { state: viewerState, manageableHostTeam: false, manageableOpponentTeam: false, participantMember: false, ...viewer },
        hostTeam: { teamId: 'team-host', name: '호스트 팀' },
        approvedOpponentTeam: { teamId: 'team-away', name: '상대 팀' },
      },
      isError: false,
      isPlaceholderData,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: { teamMatchId: 'team-match-1', requiresApproval: true, requiresPayment: false, teams: [] }, isSuccess: true });
  });

  it.each([
    ['참가팀 멤버', { participantMember: true }, 'none'],
    ['호스트 팀 관리자', { manageableHostTeam: true }, 'host_team'],
    ['상대 팀 관리자', { manageableOpponentTeam: true }, 'approved'],
    ['승인된 신청자', {}, 'approved'],
  ] as const)('%s 는 경기 당사자다', (_name, viewer, viewerState) => {
    mockViewer(viewer, viewerState);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-viewer-participant')).toHaveTextContent('true');
  });

  it.each(['none', 'guest', 'requested', 'rejected', 'withdrawn'] as const)('대조군 — 관계가 %s 인 사람은 당사자가 아니다', (viewerState) => {
    mockViewer({}, viewerState);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-viewer-participant')).toHaveTextContent('false');
  });

  it('목록에서 가져온 임시 데이터에는 뷰어가 없으므로 당사자인지 모른다고 둔다', () => {
    mockViewer({ participantMember: true }, 'none', true);
    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByTestId('team-match-viewer-participant')).toHaveTextContent('undefined');
  });
});

describe('TeamMatchDetailPageClient — 상세를 못 불러왔을 때 안내', () => {
  function apiError(statusCode: number, code: string) {
    return new V1ApiError({ status: 'error', statusCode, code, message: 'x', timestamp: '2026-12-20T00:00:00.000Z' });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    openColdTab('/team-matches/team-match-1');
    useV1TeamMatchEligibilityMock.mockReturnValue({ data: undefined });
  });

  afterEach(() => {
    __resetNavigationHistoryForTests();
  });

  it('서버가 잠깐 실패하면 목록이 아니라 이 팀매치를 못 불렀다고 말하고 재시도를 준다', () => {
    const refetch = vi.fn();
    useV1TeamMatchMock.mockReturnValue({ data: undefined, isError: true, error: apiError(503, 'SERVICE_UNAVAILABLE'), refetch });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByRole('heading')).toHaveTextContent('팀매치 정보를 불러오지 못했어요');
    expect(screen.queryByText(/목록/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('404 면 삭제·비공개 안내를 하고 재시도 버튼을 주지 않는다', () => {
    useV1TeamMatchMock.mockReturnValue({ data: undefined, isError: true, error: apiError(404, 'NOT_FOUND'), refetch: vi.fn() });

    render(<TeamMatchDetailPageClient teamMatchId="team-match-1" />);

    expect(screen.getByRole('heading')).toHaveTextContent('삭제됐거나 볼 수 없는 팀매치예요');
    expect(screen.queryByRole('button', { name: '다시 불러오기' })).toBeNull();
  });
});
