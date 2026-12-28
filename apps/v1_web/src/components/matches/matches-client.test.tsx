import { act, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';
import { toKstDateString } from '@/lib/kst-calendar';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trackEvent } from '@/lib/analytics';
import { V1ApiError } from '@/lib/api-client';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { enterFrom, openColdTab } from '@/test/back-origin';
import type { MatchDetailViewModel, MatchListViewModel, MatchStateViewModel } from './matches.types';
import { MatchDetailPageClient, MatchListPageClient } from './matches-client';

// 목록은 상세 복귀 복원에 QueryClient 를 쓴다(useCursorPagination) — API 훅을 mock 해도 provider 는 필요하다.
function render(ui: ReactElement) {
  const client = new QueryClient();
  return rtlRender(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

const {
  applyMatchMutateAsync,
  applyMatchMutate,
  withdrawMatchMutateAsync,
  resolveChatRoomMutate,
  routerPush,
  useV1MatchMock,
  useV1MatchApplicationEligibilityMock,
  useV1MatchesMock,
  searchParamsRef,
} = vi.hoisted(() => ({
  applyMatchMutateAsync: vi.fn(),
  applyMatchMutate: vi.fn(),
  withdrawMatchMutateAsync: vi.fn(),
  resolveChatRoomMutate: vi.fn(),
  routerPush: vi.fn(),
  useV1MatchMock: vi.fn(),
  useV1MatchApplicationEligibilityMock: vi.fn(),
  useV1MatchesMock: vi.fn(),
  // 필터가 걸린 목록을 재현하려면 검색 파라미터를 테스트마다 갈아끼워야 한다.
  // 기본값은 빈 파라미터라 기존 테스트 동작은 그대로다.
  searchParamsRef: { current: new URLSearchParams() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush }),
  useSearchParams: () => searchParamsRef.current,
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1Match: useV1MatchMock,
  useV1MatchApplicationEligibility: useV1MatchApplicationEligibilityMock,
  useV1ApplyMatch: () => ({ mutateAsync: applyMatchMutateAsync, mutate: applyMatchMutate, isPending: false }),
  useV1WithdrawMatchApplication: () => ({ mutateAsync: withdrawMatchMutateAsync, isPending: false }),
  useV1ResolveChatRoom: () => ({ mutate: resolveChatRoomMutate, isPending: false }),
  useV1Matches: useV1MatchesMock,
  useV1MasterSports: () => ({ data: [] }),
  useV1MasterRegions: () => ({ data: [] }),
  useV1Profile: () => ({ data: undefined, isPending: false, isError: false }),
  useV1RecentSearches: () => ({ data: { items: [] }, isLoading: false }),
  useV1RecordSearch: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1AuthMe: () => ({ data: undefined, isPending: false }),
}));

vi.mock('./matches-page', () => ({
  MatchDetailPageSkeleton: () => <div data-testid="detail-skeleton" />,
  MatchDetailPageView: ({ model }: { model: MatchDetailViewModel }) => (
    <div>
      {model.onApply && <button onClick={model.onApply}>참가 신청</button>}
      {model.onChat && <button onClick={model.onChat}>채팅</button>}
      {model.chatError && <div role="alert">{model.chatError}</div>}
      {model.reviewAction && <a href={model.reviewAction.href}>{model.reviewAction.label}</a>}
      <div data-testid="address">{model.match.place?.address ?? ''}</div>
      <div data-testid="description">{model.match.description}</div>
      <div data-testid="title">{model.match.title}</div>
      <div data-testid="deadline">{model.match.deadline}</div>
      <div data-testid="back-href">{model.backHref}</div>
      <div data-testid="edit-href">{model.match.editHref}</div>
      <div data-testid="applications-href">{model.match.applicationsHref}</div>
      <div data-testid="status-label">{model.statusLabel}</div>
      <div data-testid="ended-notice">{model.endedNotice ? `${model.endedNotice.title} | ${model.endedNotice.body}` : ''}</div>
      <div data-testid="rejected-notice">{model.rejectedNotice ? `${model.rejectedNotice.title} | ${model.rejectedNotice.body ?? ''}` : ''}</div>
      <div data-testid="apply-label">{model.applyLabel}</div>
      <div data-testid="apply-pending">{String(model.applyPending)}</div>
      <div data-testid="starts-apply">{String(Boolean(model.startsApply))}</div>
      <div data-testid="reportable">{String(Boolean(model.reportable))}</div>
      <div data-testid="rules">{model.match.rules.join('|')}</div>
      <div data-testid="participants">{model.match.participants.map((p) => p.name).join('|')}</div>
      <div data-testid="participant-statuses">{model.match.participants.map((p) => p.status).join('|')}</div>
    </div>
  ),
  MatchListPageView: ({ model }: { model: MatchListViewModel }) => (
    <div>
      <span data-testid={'match-order'}>{model.matches.map((match) => match.title).join('|')}</span>
      <span data-testid="match-count">{model.matches.length}</span>
      <span data-testid="nearby-order">{(model.nearbyMatches ?? []).map((match) => match.title).join('|')}</span>
      <span data-testid="nearby-count">{(model.nearbyMatches ?? []).length}</span>
      <span data-testid="load-more-error">{String(Boolean(model.loadMoreError))}</span>
      {model.hasNext && model.onLoadMore ? <button onClick={model.onLoadMore}>더 보기</button> : null}
    </div>
  ),
  MatchStatePageView: ({ model }: { model: MatchStateViewModel }) => (
    <div data-testid="state-view">
      <h1>{model.title}</h1>
      <p>{model.description}</p>
      {model.retry ? <button onClick={model.retry}>다시 불러오기</button> : null}
    </div>
  ),
}));

// place는 실제 detail API 응답 모양(`V1PlaceView`: name·address·좌표) 그대로 둔다 — 예전 fixture는
// 실API가 절대 주지 않는 top-level `placeName`을 심어 뒀고, matches-client.tsx의
// `?? query.data.placeName` 폴백 가지가 이 fixture 때문에만 값을 갖게 되어 실제로는 목업
// fallback까지 내려가는 결함(2026-08-27 감사 M-A-personal-match-state)을 가리고 있었다.
const baseMatch = {
  id: 'match-1',
  matchId: 'match-1',
  title: '풋살 매치',
  sportName: '풋살',
  sport: { sportId: 'sport-futsal', name: '풋살' },
  place: { name: '서울 풋살장', address: '서울 마포구 월드컵로 1', latitude: null, longitude: null, provider: null, providerPlaceId: null },
  startsAt: '2026-08-01T10:00:00.000Z',
  capacityText: '3/10',
  status: 'open' as const,
};

describe('MatchDetailPageClient — GA events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useV1MatchMock.mockReturnValue({
      data: { ...baseMatch, viewerState: 'none' },
      isError: false,
    });
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: true, applicationId: null } });
    applyMatchMutateAsync.mockResolvedValue({ applicationId: 'app-1' });
    applyMatchMutate.mockImplementation((_body, options) => options?.onSuccess?.({ applicationId: 'app-1' }));
    withdrawMatchMutateAsync.mockResolvedValue({ applicationId: 'app-1' });
  });

  it('fires match_view exactly once when the match detail loads', () => {
    const { rerender } = render(<MatchDetailPageClient matchId="match-1" />);
    rerender(<MatchDetailPageClient matchId="match-1" />);

    expect(trackEvent).toHaveBeenCalledWith('match_view', { matchId: 'match-1', sportType: '풋살' });
    expect(trackEvent).toHaveBeenCalledTimes(1);
  });

  it('신청이 일반 오류로 실패하면 재시도 안내를 보여 준다', async () => {
    applyMatchMutate.mockImplementation((_body, options) => options?.onError?.(new Error('boom')));
    render(<MatchDetailPageClient matchId="match-1" />);

    fireEvent.click(screen.getByRole('button', { name: '참가 신청' }));
    fireEvent.click(screen.getByRole('button', { name: '신청 보내기' }));

    expect(await screen.findByText('신청을 보내지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeTruthy();
  });

  it.each(['ACTIVITY_PROFILE_REQUIRED', 'PHONE_VERIFICATION_REQUIRED'])(
    '전역 안내가 처리한 %s 실패에는 일반 재시도 안내를 겹쳐 보여 주지 않는다',
    async (code) => {
      applyMatchMutate.mockImplementation((_body, options) =>
        options?.onError?.(Object.assign(new Error('blocked'), { code, statusCode: 403 })),
      );
      render(<MatchDetailPageClient matchId="match-1" />);

      fireEvent.click(screen.getByRole('button', { name: '참가 신청' }));
      fireEvent.click(screen.getByRole('button', { name: '신청 보내기' }));

      await waitFor(() => expect(applyMatchMutate).toHaveBeenCalled());
      expect(screen.queryByText('신청을 보내지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeNull();
    },
  );

  it('fires match_join_complete after a successful apply', async () => {
    render(<MatchDetailPageClient matchId="match-1" />);

    fireEvent.click(screen.getByRole('button', { name: '참가 신청' }));
    fireEvent.click(screen.getByRole('button', { name: '신청 보내기' }));

    await waitFor(() => {
      expect(applyMatchMutate).toHaveBeenCalledWith({ message: null }, expect.any(Object));
    });
    expect(trackEvent).toHaveBeenCalledWith('match_join_complete', { matchId: 'match-1', sportType: '풋살' });
  });

  it('fires match_leave after a successful withdraw', async () => {
    useV1MatchMock.mockReturnValue({
      data: {
        ...baseMatch,
        viewerState: 'requested',
        viewer: { state: 'requested', applicationId: 'app-1', participantId: null, canApply: false },
      },
      isError: false,
    });
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: false, applicationId: 'app-1' } });

    render(<MatchDetailPageClient matchId="match-1" />);

    fireEvent.click(screen.getByRole('button', { name: '참가 신청' }));

    await waitFor(() => {
      expect(withdrawMatchMutateAsync).toHaveBeenCalledWith({ reason: 'applicant_withdrawn_from_v1_web' });
    });
    expect(trackEvent).toHaveBeenCalledWith('match_leave', { matchId: 'match-1' });
  });
});

// `startsApply` puts the match_apply_start label on the apply button; it must stay off cancel/closed states.
describe('MatchDetailPageClient — 신청 시작 판정', () => {
  beforeEach(() => vi.clearAllMocks());
  it.each([
    { name: '신청 가능', viewerState: 'none', viewer: undefined, eligibility: { eligible: true, applicationId: null }, expected: 'true' },
    { name: '신청 대기(취소 버튼)', viewerState: 'requested', viewer: { state: 'requested', applicationId: 'app-1', participantId: null, canApply: false }, eligibility: { eligible: false, applicationId: 'app-1' }, expected: 'false' },
    { name: '신청 불가', viewerState: 'none', viewer: undefined, eligibility: { eligible: false, applicationId: null }, expected: 'false' },
    { name: '주최자', viewerState: 'host', viewer: undefined, eligibility: { eligible: false, applicationId: null }, expected: 'false' },
  ])('$name → $expected', ({ viewerState, viewer, eligibility, expected }) => {
    useV1MatchMock.mockReturnValue({ data: { ...baseMatch, viewerState, ...(viewer ? { viewer } : {}) }, isError: false });
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: eligibility });
    render(<MatchDetailPageClient matchId="match-1" />);
    expect(screen.getByTestId('starts-apply')).toHaveTextContent(expected);
  });
});

// 신고 ⋯ 는 남이 연 매치에서만 보인다 — 내가 연 매치와 뷰어를 아직 모르는 승계 데이터에서는 숨긴다.
describe('MatchDetailPageClient — 신고 진입 노출', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: false, applicationId: null } });
  });

  it.each([
    { name: '참가 신청 전의 방문자', match: { viewerState: 'none' }, expected: 'true' },
    { name: '이미 참가 중인 사람', match: { viewerState: 'participant', viewer: { state: 'participant' } }, expected: 'true' },
    { name: '내가 연 매치', match: { viewerState: 'host', viewer: { state: 'host' } }, expected: 'false' },
    { name: '뷰어를 아직 모르는 승계 데이터', match: { viewerState: undefined, viewer: undefined }, expected: 'false', placeholder: true },
  ])('$name → $expected', ({ match, expected, placeholder }) => {
    useV1MatchMock.mockReturnValue({ data: { ...baseMatch, ...match }, isError: false, isPlaceholderData: placeholder ?? false });
    render(<MatchDetailPageClient matchId="match-1" />);
    expect(screen.getByTestId('reportable')).toHaveTextContent(expected);
  });
});

describe('MatchDetailPageClient — 주최자 채팅', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: false, applicationId: null } });
  });

  it('실제 참가자가 아직 없으면 API를 호출하지 않고 안내를 보여준다', () => {
    useV1MatchMock.mockReturnValue({
      data: {
        ...baseMatch,
        viewerState: 'host',
        participantCount: 1,
        hostParticipates: true,
      },
      isError: false,
      isPlaceholderData: false,
    });

    render(<MatchDetailPageClient matchId="match-1" />);
    fireEvent.click(screen.getByRole('button', { name: '채팅' }));

    expect(resolveChatRoomMutate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('아직 참여자가 없어 채팅을 시작할 수 없어요.');
  });

  it('주최자가 직접 참가하지 않아도 승인 참가자가 있으면 채팅방을 연다', () => {
    useV1MatchMock.mockReturnValue({
      data: {
        ...baseMatch,
        viewerState: 'host',
        participantCount: 1,
        hostParticipates: false,
      },
      isError: false,
      isPlaceholderData: false,
    });

    render(<MatchDetailPageClient matchId="match-1" />);
    fireEvent.click(screen.getByRole('button', { name: '채팅' }));

    expect(resolveChatRoomMutate).toHaveBeenCalledWith(
      { targetType: 'match', targetId: 'match-1' },
      expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }),
    );
  });

  describe('채팅 시작이 거절될 때', () => {
    const gateBody = { status: 'error' as const, statusCode: 403, timestamp: '2026-11-30T00:00:00.000Z' };

    beforeEach(() => {
      useV1MatchMock.mockReturnValue({
        data: { ...baseMatch, viewerState: 'host', participantCount: 1, hostParticipates: false },
        isError: false,
        isPlaceholderData: false,
      });
    });

    it.each([
      { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.' },
      { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.' },
    ])('$code 에 막히면 화면 안에는 오류를 그리지 않는다(안내는 전역 창 몫)', ({ code, message }) => {
      resolveChatRoomMutate.mockImplementation((_body, options) => options?.onError?.(new V1ApiError({ ...gateBody, code, message })));
      render(<MatchDetailPageClient matchId="match-1" />);

      fireEvent.click(screen.getByRole('button', { name: '채팅' }));

      expect(resolveChatRoomMutate).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it.each([
      { label: '서버 오류', error: new V1ApiError({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '채팅방을 만들지 못했어요.', timestamp: gateBody.timestamp }), shown: '채팅방을 만들지 못했어요.' },
      { label: '네트워크 끊김', error: new V1ApiError({ status: 'error', statusCode: 0, code: 'NETWORK_ERROR', message: 'Failed to fetch', timestamp: gateBody.timestamp }, { displayableMessage: false }), shown: '채팅을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.' },
    ])('$label 로 실패하면 화면 안에 그대로 알린다', ({ error, shown }) => {
      resolveChatRoomMutate.mockImplementation((_body, options) => options?.onError?.(error));
      render(<MatchDetailPageClient matchId="match-1" />);

      fireEvent.click(screen.getByRole('button', { name: '채팅' }));

      expect(screen.getByRole('alert')).toHaveTextContent(shown);
    });
  });
});

// /matches/:id는 topBar:false라 셸 뒤로가기가 없고 페이지가 직접 모바일 링크를 그린다 —
// 목적지는 이 탭에서 들어온 화면이고, 없으면 전체 매치 목록이다(MD-QA #15 후속).
describe('MatchDetailPageClient — 뒤로가기 목적지(들어온 화면)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    openColdTab('/matches/match-1');
    useV1MatchMock.mockReturnValue({ data: { ...baseMatch, viewerState: 'none' }, isError: false });
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: true, applicationId: null } });
  });

  afterEach(() => {
    __resetNavigationHistoryForTests();
  });

  it('다른 화면에서 들어왔으면 그 화면으로 돌아가도록 model.backHref에 실어 보낸다', () => {
    enterFrom('/my/matches/joined', '/matches/match-1');

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('back-href')).toHaveTextContent('/my/matches/joined');
  });

  it('들어온 화면이 없으면(새 탭·공유 링크) 전체 매치 목록으로 돌아간다', () => {
    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('back-href')).toHaveTextContent('/matches');
  });

  it('알림에서 들어오면 알림 화면으로 돌아간다', () => {
    enterFrom('/notifications', '/matches/match-1');

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('back-href')).toHaveTextContent('/notifications');
  });

  it('호스트의 수정·신청 관리 링크는 어디서 들어왔든 꼬리 없는 주소 하나다', () => {
    enterFrom('/my/matches/created', '/matches/match-1');
    useV1MatchMock.mockReturnValue({ data: { ...baseMatch, viewer: { state: 'host' } }, isError: false });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('edit-href').textContent).toBe('/matches/match-1/edit');
    expect(screen.getByTestId('applications-href').textContent).toBe('/matches/match-1/applications');
  });

  it('들어온 화면이 없어도 호스트의 하위 링크는 같은 주소다', () => {
    useV1MatchMock.mockReturnValue({ data: { ...baseMatch, viewer: { state: 'host' } }, isError: false });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('edit-href').textContent).toBe('/matches/match-1/edit');
    expect(screen.getByTestId('applications-href').textContent).toBe('/matches/match-1/applications');
  });
});

describe('MatchDetailPageClient — 주소·설명 목업 폴백 (2026-08-27 감사 M-A-personal-match-state)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: true, applicationId: null } });
  });

  it('상세 주소·설명 없이 만든 매치는 목업 문자열("서울 양천구 안양천로 939" 등)로 채워지지 않는다', () => {
    useV1MatchMock.mockReturnValue({
      data: {
        ...baseMatch,
        place: { name: '성수 실내체육관', address: null, latitude: null, longitude: null, provider: null, providerPlaceId: null },
        description: null,
        descriptionPreview: null,
        viewerState: 'none',
      },
      isError: false,
    });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('address')).toHaveTextContent('');
    expect(screen.getByTestId('description')).toHaveTextContent('');
  });

  it('상세 주소·설명이 있는 매치는 실제 API 값을 그대로 보여준다', () => {
    useV1MatchMock.mockReturnValue({
      data: {
        ...baseMatch,
        place: { name: '성수 실내체육관', address: '서울 성동구 아차산로 17', latitude: null, longitude: null, provider: null, providerPlaceId: null },
        description: '초보 환영 농구 매치예요.',
        viewerState: 'none',
      },
      isError: false,
    });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('address')).toHaveTextContent('서울 성동구 아차산로 17');
    expect(screen.getByTestId('description')).toHaveTextContent('초보 환영 농구 매치예요.');
  });
});

// 매치 상세에서 후기로 가는 유일한 진입점. 이게 없던 동안 완료 알림(match_completed)이
// 매치 상세로 보내는데 거기서 더 갈 곳이 없어 후기를 쓸 수 없는 막다른 길이었다.
describe('MatchDetailPageClient — 후기 진입점', () => {
  function mockMatch(viewerState: string, status: string, viewerOverrides: Record<string, unknown> = {}) {
    useV1MatchMock.mockReturnValue({
      data: { ...baseMatch, status, displayState: status, viewer: { state: viewerState, ...viewerOverrides } },
      isError: false,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: undefined, isSuccess: false });
  });

  it('완료된 매치의 참가자에게 후기 진입점이 보인다', () => {
    useV1MatchMock.mockReturnValue({
      data: {
        ...baseMatch,
        status: 'completed',
        displayState: 'completed',
        viewer: { state: 'participant' },
        participantsPreview: [{ participantId: 'host-participant', userId: 'host', displayName: '이서준', role: 'host', status: 'completed' }],
      },
      isError: false,
    });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByRole('link', { name: '후기 남기기' })).toHaveAttribute(
      'href',
      '/my/reviews/match/match-1',
    );
    expect(screen.getByTestId('participant-statuses')).toHaveTextContent('참여 완료');
    expect(screen.getByTestId('status-label')).toHaveTextContent('참여 완료');
  });

  it('호스트에게도 보인다', () => {
    mockMatch('host', 'completed');

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByRole('link', { name: '후기 남기기' })).toBeInTheDocument();
  });

  it('아직 안 끝난 매치에는 보이지 않는다', () => {
    mockMatch('approved', 'open');

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.queryByRole('link', { name: '후기 남기기' })).not.toBeInTheDocument();
  });

  it('참가하지 않은 사용자에게는 보이지 않는다', () => {
    mockMatch('none', 'completed');

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.queryByRole('link', { name: '후기 남기기' })).not.toBeInTheDocument();
  });

  it('불참 기록 참가자에게는 후기 진입점을 노출하지 않는다', () => {
    mockMatch('participant', 'completed', { participantStatus: 'no_show' });

    render(<MatchDetailPageClient matchId={'match-1'} />);

    expect(screen.queryByRole('link', { name: '후기 남기기' })).not.toBeInTheDocument();
  });
});

// 20건 컷오프 페이지네이션 결함 회귀 방지(2026-08-27 감사) — 서버 커서 응답의 두 번째
// 페이지가 "더 보기" 클릭 후 첫 페이지에 이어 붙는지, 중복 없이 누적되는지 확인한다.
describe('MatchListPageClient — 커서 페이지네이션 누적', () => {
  function page(items: Array<{ id: string; title: string; status?: 'open' | 'closed' }>, nextCursor: string | null) {
    return {
      data: {
        items: items.map((item) => ({
          id: item.id,
          matchId: item.id,
          title: item.title,
          sportName: '풋살',
          startsAt: '2026-09-01T10:00:00.000Z',
          status: item.status ?? 'open',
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
    useV1MatchesMock.mockImplementation((filters?: { cursor?: string }, options?: { enabled?: boolean }) => {
      // countMatches/filteredMatches는 필터가 없을 때 enabled:false로 호출된다 — 목록에
      // 쓰이는 allMatches 호출(옵션 없음)만 페이지 데이터를 흉내낸다.
      if (options && options.enabled === false) {
        return { data: undefined, isError: false, isFetching: false, isPending: true };
      }
      if (!filters?.cursor) {
        return page([{ id: 'm1', title: '매치 1', status: 'closed' }], 'cursor-page-2');
      }
      return page([{ id: 'm2', title: '매치 2' }], null);
    });
  });

  it('첫 페이지는 hasNext=true로 "더 보기"를 보여주고, 클릭하면 두 번째 페이지가 이어 붙는다', () => {
    render(<MatchListPageClient />);

    expect(screen.getByTestId('match-count')).toHaveTextContent('1');
    const loadMore = screen.getByRole('button', { name: '더 보기' });

    fireEvent.click(loadMore);

    // cursor state 갱신 → 재렌더 → useV1Matches가 cursor-page-2로 다시 호출되어 2페이지를
    // 받고, 누적 로직이 1페이지 위에 이어 붙인다.
    expect(screen.getByTestId('match-count')).toHaveTextContent('2');
    expect(screen.getByTestId('match-order')).toHaveTextContent('매치 1|매치 2');
    // 마지막 페이지(nextCursor: null)라 "더 보기"가 사라진다.
    expect(screen.queryByRole('button', { name: '더 보기' })).not.toBeInTheDocument();
  });

  it('배경 재검증(isFetching) 중에도 더 보기 클릭이 다음 cursor를 요청한다', () => {
    const base = useV1MatchesMock.getMockImplementation()!;
    useV1MatchesMock.mockImplementation((filters?: { cursor?: string }, options?: { enabled?: boolean }) => ({
      ...base(filters, options),
      ...(filters?.cursor ? {} : { isFetching: true }),
    }));
    render(<MatchListPageClient />);

    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));

    expect(useV1MatchesMock).toHaveBeenCalledWith({ date: toKstDateString(new Date()), cursor: 'cursor-page-2' }, expect.anything());
    expect(screen.getByTestId('match-count')).toHaveTextContent('2');
  });

  it('다음 페이지 요청이 실패해도 쌓은 목록을 유지하고 loadMoreError 로 알린다', () => {
    const base = useV1MatchesMock.getMockImplementation()!;
    useV1MatchesMock.mockImplementation((filters?: { cursor?: string }, options?: { enabled?: boolean }) => (
      filters?.cursor
        ? { data: undefined, isError: true, isFetching: false, isPending: false, isPlaceholderData: false, refetch: vi.fn() }
        : base(filters, options)
    ));
    render(<MatchListPageClient />);

    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));

    expect(screen.getByTestId('match-count')).toHaveTextContent('1');
    expect(screen.getByTestId('load-more-error')).toHaveTextContent('true');
    expect(screen.getByRole('button', { name: '더 보기' })).toBeInTheDocument();
  });
});

// 디자인 검수 W-3 (B안). 0건은 EmptyState 가 받지만 1건은 그 경로를 타지 않아, 카드 한 장
// 아래로 화면 끝까지 비어 있었다(alpha 390 실측 약 500px). 새 요청 없이 이미 도는 무필터
// 목록(allMatches)의 차집합으로 그 아래를 채운다.
describe('MatchListPageClient — 희소 결과 인접 매치 레일', () => {
  function item(id: string, title: string, status: 'open' | 'closed' = 'open') {
    return { id, matchId: id, title, sportName: '풋살', startsAt: '2026-09-01T10:00:00.000Z', status };
  }
  function ok(items: ReturnType<typeof item>[]) {
    return {
      data: { items, nextCursor: null, pageInfo: { nextCursor: null, hasNext: false } },
      isError: false,
      isFetching: false,
      isPending: false,
    };
  }
  // 종목 필터가 걸린 상태를 만든다 — 그래야 결과(filteredMatches)와 무필터 풀(allMatches)이
  // 서로 다른 데이터가 되어 차집합이 의미를 갖는다.
  function mockLists(filtered: ReturnType<typeof item>[], pool: ReturnType<typeof item>[]) {
    useV1MatchesMock.mockImplementation((filters?: { sportId?: string }, options?: { enabled?: boolean }) => {
      if (options && options.enabled === false) {
        return { data: undefined, isError: false, isFetching: false, isPending: true };
      }
      if (filters?.sportId) return ok(filtered);
      return ok(pool);
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    searchParamsRef.current = new URLSearchParams('sportId=sport-futsal');
  });

  afterEach(() => {
    searchParamsRef.current = new URLSearchParams();
  });

  it('결과가 1건이면 무필터 풀의 나머지로 채우되 이미 보여준 매치는 빼고 최대 4장까지만 넣는다', () => {
    mockLists(
      [item('m1', '풋살 A')],
      [
        item('m1', '풋살 A'),
        item('m2', '농구 B'),
        item('m3', '러닝 C'),
        item('m4', '수영 D'),
        item('m5', '테니스 E'),
        item('m6', '배드민턴 F'),
      ],
    );

    render(<MatchListPageClient />);

    expect(screen.getByTestId('match-count')).toHaveTextContent('1');
    expect(screen.getByTestId('nearby-count')).toHaveTextContent('4');
    expect(screen.getByTestId('nearby-order')).not.toHaveTextContent('풋살 A');
  });

  it('결과가 2건이어도 붙는다 — 희소 상한은 2다', () => {
    mockLists(
      [item('m1', '풋살 A'), item('m2', '농구 B')],
      [item('m1', '풋살 A'), item('m2', '농구 B'), item('m3', '러닝 C')],
    );

    render(<MatchListPageClient />);

    expect(screen.getByTestId('nearby-count')).toHaveTextContent('1');
    expect(screen.getByTestId('nearby-order')).toHaveTextContent('러닝 C');
  });

  it('결과가 3건이면 DESIGN.md §15 밀도를 이미 만족하므로 레일을 붙이지 않는다', () => {
    mockLists(
      [item('m1', '풋살 A'), item('m2', '농구 B'), item('m3', '러닝 C')],
      [item('m1', '풋살 A'), item('m2', '농구 B'), item('m3', '러닝 C'), item('m4', '수영 D')],
    );

    render(<MatchListPageClient />);

    expect(screen.getByTestId('match-count')).toHaveTextContent('3');
    expect(screen.getByTestId('nearby-count')).toHaveTextContent('0');
  });

  it('마감된 매치는 인접 레일에 넣지 않는다 — 지금 신청할 수 있는 것만 권한다', () => {
    mockLists(
      [item('m1', '풋살 A')],
      [item('m1', '풋살 A'), item('m2', '마감 B', 'closed'), item('m3', '열린 C')],
    );

    render(<MatchListPageClient />);

    expect(screen.getByTestId('nearby-order')).toHaveTextContent('열린 C');
    expect(screen.getByTestId('nearby-order')).not.toHaveTextContent('마감 B');
  });

  it('풀에 다른 매치가 없으면 빈 레일을 남기지 않는다', () => {
    mockLists([item('m1', '풋살 A')], [item('m1', '풋살 A')]);

    render(<MatchListPageClient />);

    expect(screen.getByTestId('nearby-count')).toHaveTextContent('0');
  });
});

describe('MatchDetailPageClient — 로딩 중 목업 노출 방지', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: true, applicationId: null } });
  });

  it('매치를 아직 못 받았으면 목업 상세 대신 스켈레톤을 렌더한다', () => {
    useV1MatchMock.mockReturnValue({ data: undefined, isError: false });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('detail-skeleton')).toBeTruthy();
    // 목업 매치(matches.view-model.ts)의 어떤 필드도 화면에 닿지 않아야 한다.
    expect(screen.queryByTestId('address')).toBeNull();
    expect(screen.queryByTestId('participants')).toBeNull();
  });

  it('규칙을 안 준 매치에 목업 규칙("풋살화 착용" 등)을 붙이지 않는다', () => {
    useV1MatchMock.mockReturnValue({
      data: { ...baseMatch, rulesText: null, viewerState: 'none' },
      isError: false,
    });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('rules').textContent).toBe('');
  });

  it('참가자·호스트를 안 준 매치의 참가자 이름이 목업 이름("김정민")으로 채워지지 않는다', () => {
    useV1MatchMock.mockReturnValue({
      data: { ...baseMatch, participantsPreview: [], host: null, viewerState: 'none' },
      isError: false,
    });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('participants').textContent).toBe('호스트');
  });

  it('완료 매치의 상태 라벨은 불참자·불참 호스트·참여자를 구분한다', () => {
    const cases = [
      [{ viewerState: 'participant', viewer: { state: 'participant', participantStatus: 'no_show' } }, '불참 기록', false],
      [{ viewerState: 'host', viewer: { state: 'host', participantStatus: null }, hostParticipates: false }, '경기 완료', true],
      [{ viewerState: 'host', viewer: { state: 'host', participantStatus: 'completed' }, hostParticipates: true }, '참여 완료', true],
      [{ viewerState: 'participant', viewer: { state: 'participant', participantStatus: 'completed' } }, '참여 완료', true],
    ] as const;
    for (const [viewer, label, reviewable] of cases) {
      useV1MatchMock.mockReturnValue({ data: { ...baseMatch, status: 'completed', displayState: 'completed', ...viewer }, isError: false });
      const { unmount } = render(<MatchDetailPageClient matchId="match-1" />);
      expect(screen.getByTestId('status-label').textContent).toBe(label);
      expect(Boolean(screen.queryByText('후기 남기기'))).toBe(reviewable);
      unmount();
    }
  });

  it('참가하지 않는 호스트는 승인 완료로 표시하지 않고, 참가하는 호스트는 그대로 둔다', () => {
    useV1MatchMock.mockReturnValue({
      data: { ...baseMatch, participantsPreview: [], hostParticipates: false, viewerState: 'none' },
      isError: false,
    });
    const { unmount } = render(<MatchDetailPageClient matchId="match-1" />);
    expect(screen.getByTestId('participant-statuses').textContent).toBe('운영만 해요');
    unmount();

    useV1MatchMock.mockReturnValue({
      data: { ...baseMatch, participantsPreview: [], hostParticipates: true, viewerState: 'none' },
      isError: false,
    });
    render(<MatchDetailPageClient matchId="match-1" />);
    expect(screen.getByTestId('participant-statuses').textContent).toBe('승인 완료');
  });
});

describe('MatchDetailPageClient — 목록 캐시 승계(placeholder) 중 행동 잠금', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: true, applicationId: null } });
  });

  it('목록에서 승계한 데이터로 그리는 동안 제목은 보여주되 참가 신청은 잠근다', () => {
    // 목록 응답에는 뷰어 상태가 없다 — 그 상태로 CTA를 그리면 이미 신청한 매치에도
    // "참가 신청"이 떠서 사용자를 잘못 이끈다.
    useV1MatchMock.mockReturnValue({
      data: { ...baseMatch, viewerState: undefined, viewer: undefined },
      isError: false,
      isPlaceholderData: true,
    });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('title').textContent).toBe('풋살 매치');
    expect(screen.getByTestId('apply-label').textContent).toBe('불러오는 중');
    // applyPending 을 켜면 렌더 쪽이 라벨을 '처리 중'(= 내 신청 처리 중)으로 덮어써
    // 로딩을 잘못 설명한다 — 잠금은 onApply 를 비우는 것으로만 한다.
    expect(screen.getByTestId('apply-pending').textContent).toBe('false');
    expect(screen.getByTestId('status-label').textContent).toBe('');
    expect(screen.queryByRole('button', { name: '참가 신청' })).toBeNull();
  });

  it('실제 응답이 도착하면(placeholder 해제) 참가 신청이 다시 열린다', () => {
    useV1MatchMock.mockReturnValue({
      data: { ...baseMatch, viewerState: 'none' },
      isError: false,
      isPlaceholderData: false,
    });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByRole('button', { name: '참가 신청' })).toBeTruthy();
  });
});

describe('MatchDetailPageClient — 마감 안내 시계', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-11T00:00:00.000Z'));
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: true, applicationId: null } });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('페이지를 열어 둔 채 시간이 흐르면 마감 N분 전이 줄어들고, 마감이 지나면 지났어요로 바뀐다', () => {
    useV1MatchMock.mockReturnValue({
      data: { ...baseMatch, viewerState: 'none', deadlineAt: '2026-10-11T00:20:00.000Z' },
      isError: false,
    });

    render(<MatchDetailPageClient matchId="match-1" />);
    expect(screen.getByTestId('deadline').textContent).toBe('마감 20분 전');

    act(() => {
      vi.advanceTimersByTime(5 * 60_000);
    });
    expect(screen.getByTestId('deadline').textContent).toBe('마감 15분 전');

    act(() => {
      vi.advanceTimersByTime(16 * 60_000);
    });
    expect(screen.getByTestId('deadline').textContent).toBe('지났어요');
  });

  it('이미 지난 마감에는 타이머를 남기지 않는다', () => {
    useV1MatchMock.mockReturnValue({
      data: { ...baseMatch, viewerState: 'none', deadlineAt: '2026-10-10T23:00:00.000Z' },
      isError: false,
    });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('MatchDetailPageClient — 상세를 못 불러왔을 때 안내', () => {
  function apiError(statusCode: number, code: string) {
    return new V1ApiError({ status: 'error', statusCode, code, message: 'x', timestamp: '2026-12-20T00:00:00.000Z' });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    openColdTab('/matches/match-1');
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: undefined });
  });

  afterEach(() => {
    __resetNavigationHistoryForTests();
  });

  it('서버가 잠깐 실패하면 목록이 아니라 이 매치를 못 불렀다고 말하고 재시도를 준다', () => {
    const refetch = vi.fn();
    useV1MatchMock.mockReturnValue({ data: undefined, isError: true, error: apiError(503, 'SERVICE_UNAVAILABLE'), refetch });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByRole('heading')).toHaveTextContent('매치 정보를 불러오지 못했어요');
    expect(screen.queryByText(/목록/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('열어 둔 사이 매치가 지워져 404 면 같은 실패를 되풀이하는 재시도 버튼을 주지 않는다', () => {
    useV1MatchMock.mockReturnValue({ data: undefined, isError: true, error: apiError(404, 'NOT_FOUND_OR_ARCHIVED'), refetch: vi.fn() });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByRole('heading')).toHaveTextContent('삭제됐거나 볼 수 없는 매치예요');
    expect(screen.queryByRole('button', { name: '다시 불러오기' })).toBeNull();
  });

  it('403 은 권한 안내를 하고 재시도를 주지 않는다', () => {
    useV1MatchMock.mockReturnValue({ data: undefined, isError: true, error: apiError(403, 'PERMISSION_DENIED'), refetch: vi.fn() });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByRole('heading')).toHaveTextContent('이 매치는 볼 수 없어요');
    expect(screen.queryByRole('button', { name: '다시 불러오기' })).toBeNull();
  });
});

describe('MatchDetailPageClient — 호스트가 승인을 취소한 신청자', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    openColdTab('/matches/match-1');
  });

  afterEach(() => {
    __resetNavigationHistoryForTests();
  });

  const removed = (status: 'open' | 'cancelled' = 'open') => ({
    ...baseMatch,
    status,
    viewer: { state: 'cancelled_by_host', applicationId: 'app-1', participantId: null, canApply: false, endedReason: '인원 조정' },
  });

  it('참가 신청 대신 취소 사실과 사유를 보여 주고, 신청이 가능하면 다시 신청을 안내한다', () => {
    useV1MatchMock.mockReturnValue({ data: removed(), isError: false });
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: true, applicationId: 'app-1', viewerState: 'cancelled_by_host' } });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('status-label')).toHaveTextContent('승인 취소');
    expect(screen.getByTestId('ended-notice')).toHaveTextContent('호스트가 참가 승인을 취소했어요 | 이제 이 경기의 참가자가 아니에요. 사유: 인원 조정 다시 참가하고 싶다면 다시 신청해 주세요.');
    // 재신청 CTA 는 그대로다.
    expect(screen.getByTestId('apply-label')).toHaveTextContent('용병 신청하기');
  });

  it('신청할 수 없는 상태면 다시 신청하라고 말하지 않는다', () => {
    useV1MatchMock.mockReturnValue({ data: removed(), isError: false });
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: false, message: '정원이 모두 찼어요', applicationId: 'app-1', viewerState: 'cancelled_by_host' } });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('ended-notice').textContent).not.toContain('다시 신청');
    expect(screen.getByTestId('ended-notice')).toHaveTextContent('사유: 인원 조정');
  });

  it('매치가 취소돼 접수 중 신청이 닫힌 경우에는 승인 취소 안내를 만들지 않는다', () => {
    useV1MatchMock.mockReturnValue({ data: { ...removed('cancelled'), status: 'cancelled' }, isError: false });
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: false, applicationId: 'app-1', viewerState: 'cancelled_by_host' } });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('ended-notice')).toBeEmptyDOMElement();
    expect(screen.getByTestId('status-label')).not.toHaveTextContent('승인 취소');
  });
});

describe('MatchDetailPageClient — 호스트가 신청을 거절한 신청자', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    openColdTab('/matches/match-1');
  });

  afterEach(() => {
    __resetNavigationHistoryForTests();
  });

  const rejected = (status: 'open' | 'cancelled' = 'open') => ({
    ...baseMatch,
    status,
    viewer: { state: 'rejected', applicationId: 'app-1', participantId: null, canApply: false, rejectedAt: '2026-12-20T03:00:00.000Z' },
  });

  it('거절 날짜와 다시 신청할 수 있다는 안내를 보여 주고, 버튼은 다시 신청을 연다', () => {
    useV1MatchMock.mockReturnValue({ data: rejected(), isError: false });
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: true, applicationId: 'app-1', viewerState: 'rejected' } });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('rejected-notice')).toHaveTextContent('12월 20일 신청이 거절됐어요 | 다시 신청할 수 있어요. 호스트가 한 번 더 확인해요.');
    expect(screen.getByTestId('apply-label')).toHaveTextContent('다시 신청하기');
    expect(screen.getByTestId('starts-apply')).toHaveTextContent('true');
    expect(screen.getByRole('button', { name: '참가 신청' })).toBeEnabled();
    // 거절은 승인 취소 안내와 섞이지 않는다.
    expect(screen.getByTestId('ended-notice')).toBeEmptyDOMElement();
    expect(screen.getByTestId('status-label')).toHaveTextContent('신청 가능');
  });

  it('신청할 수 없는 상태면 다시 신청하라고 말하지 않는다', () => {
    useV1MatchMock.mockReturnValue({ data: rejected(), isError: false });
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: false, message: '정원이 모두 찼어요', applicationId: 'app-1', viewerState: 'rejected' } });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('rejected-notice').textContent).not.toContain('다시 신청할 수 있어요');
    expect(screen.getByTestId('rejected-notice')).toHaveTextContent('12월 20일 신청이 거절됐어요');
    expect(screen.getByTestId('apply-label')).toHaveTextContent('정원이 모두 찼어요');
    expect(screen.getByTestId('starts-apply')).toHaveTextContent('false');
  });

  it('신청 자격을 확인하는 중에는 제목만 보이고, 거절되지 않은 신청자에게는 안내가 없다', () => {
    useV1MatchMock.mockReturnValue({ data: rejected(), isError: false });
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: undefined });
    const { unmount } = render(<MatchDetailPageClient matchId="match-1" />);
    expect(screen.getByTestId('rejected-notice').textContent).toBe('12월 20일 신청이 거절됐어요 | ');
    unmount();

    for (const state of ['cancelled_by_host', 'withdrawn', 'expired', 'requested', 'none'] as const) {
      useV1MatchMock.mockReturnValue({ data: { ...baseMatch, viewer: { state, applicationId: 'app-1', participantId: null, canApply: false } }, isError: false });
      useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: true, applicationId: 'app-1', viewerState: state } });
      const view = render(<MatchDetailPageClient matchId="match-1" />);
      expect(screen.getByTestId('rejected-notice')).toBeEmptyDOMElement();
      view.unmount();
    }
  });

  it('매치가 취소됐으면 거절 안내를 만들지 않는다', () => {
    useV1MatchMock.mockReturnValue({ data: { ...rejected('cancelled'), status: 'cancelled' }, isError: false });
    useV1MatchApplicationEligibilityMock.mockReturnValue({ data: { eligible: false, applicationId: 'app-1', viewerState: 'rejected' } });

    render(<MatchDetailPageClient matchId="match-1" />);

    expect(screen.getByTestId('rejected-notice')).toBeEmptyDOMElement();
  });
});
