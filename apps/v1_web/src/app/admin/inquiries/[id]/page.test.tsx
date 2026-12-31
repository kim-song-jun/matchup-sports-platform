/**
 * 신고 상세 — 대상 팀 누적 요약과 조치(정지·대리 차단) 버튼.
 *
 * 여기서 고정하는 것: reasonBreakdown 롤업 문구(부재 키는 건너뛴다), status:write 없을 때
 * 조치 버튼 미노출, 두 조치 모두 2단계 인라인 확인을 거쳐야 mutate 가 불린다는 것,
 * 대상 팀을 모를 때(reportedTeam: null) 조치 버튼 대신 안내가 뜬다는 것.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1AdminInquiryDetail } from '@/types/api';
import AdminInquiryDetailPage from './page';

const { inquiryMock, adminMeMock, blockMock, suspendMock, replyMock, updateReplyMock, statusMock } = vi.hoisted(
  () => ({
    inquiryMock: vi.fn(),
    adminMeMock: vi.fn(),
    blockMock: vi.fn(),
    suspendMock: vi.fn(),
    replyMock: vi.fn(),
    updateReplyMock: vi.fn(),
    statusMock: vi.fn(),
  }),
);

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'inq-1' }) }));

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminMe: () => adminMeMock(),
}));
vi.mock('@/hooks/admin/use-v1-admin-moderation', () => ({
  useV1AdminInquiry: () => inquiryMock(),
  useV1BlockReportedTeam: () => blockMock(),
  useV1ChangeTeamStatus: () => suspendMock(),
  useV1ReplyAdminInquiry: () => replyMock(),
  useV1UpdateAdminInquiryReply: () => updateReplyMock(),
  useV1ChangeAdminInquiryStatus: () => statusMock(),
}));

function detailWithReportedTeam(overrides: Partial<V1AdminInquiryDetail> = {}): V1AdminInquiryDetail {
  return {
    inquiryId: 'inq-1',
    userId: 'user-1',
    isGuest: false,
    requesterName: '김테스트',
    requesterEmail: 'test@example.com',
    guestEmail: null,
    guestPhone: null,
    category: 'report',
    title: '허위 팀 신고',
    status: 'received',
    relatedType: 'team_contact',
    relatedId: 'team-contact-1',
    reportReason: 'spam',
    replyCount: 0,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    closedAt: null,
    purgedAt: null,
    body: '이 팀이 스팸을 보내요.',
    contact: null,
    replies: [],
    reportedTeam: {
      teamId: 'team-9',
      name: '수상한FC',
      status: 'active',
      windowDays: 30,
      recentReportCount: 3,
      reasonBreakdown: { spam: 2, harassment: 1 },
    },
    relatedReview: null,
    ...overrides,
  };
}

function mockInquiryDetail(overrides: Partial<V1AdminInquiryDetail> = {}) {
  inquiryMock.mockReturnValue({
    data: detailWithReportedTeam(overrides),
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  });
}

describe('AdminInquiryDetailPage — 신고 대상 팀 롤업/조치', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adminMeMock.mockReturnValue({ data: { capabilities: ['status:write', 'overview:read'] } });
    replyMock.mockReturnValue({ mutate: vi.fn(), isPending: false });
    updateReplyMock.mockReturnValue({ mutate: vi.fn(), isPending: false });
    statusMock.mockReturnValue({ mutate: vi.fn(), isPending: false });
    blockMock.mockReturnValue({ mutate: vi.fn(), isPending: false });
    suspendMock.mockReturnValue({ mutate: vi.fn(), isPending: false });
  });

  it('파기된 비회원 문의는 파기 시각과 함께 파기 표시를 보인다', () => {
    mockInquiryDetail({
      userId: null,
      isGuest: true,
      category: 'tournament_hosting',
      reportReason: null,
      reportedTeam: null,
      title: '[보관 기간이 지나 파기된 문의]',
      body: '[보관 기간이 지나 파기된 문의]',
      purgedAt: '2027-10-01T01:00:00.000Z',
    });
    render(<AdminInquiryDetailPage />);
    expect(screen.getByText(/에 개인정보를 파기한 문의예요\. 연락처·제목·본문·답변은 되살릴 수 없어요\./)).toBeInTheDocument();
    // 쓰기 권한이 있어도 답변·상태를 바꾸지 못한다(서버 409 INQUIRY_PURGED 와 같은 규칙).
    expect(screen.getByRole('button', { name: /답변 등록/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: '상태 변경' })).toBeDisabled();
    expect(screen.getByText('개인정보를 파기한 문의라 답변이나 상태를 바꿀 수 없어요.')).toBeInTheDocument();
  });

  it('파기되지 않은 문의에는 파기 표시가 없고 쓰기 권한자는 답변할 수 있다', () => {
    mockInquiryDetail();
    render(<AdminInquiryDetailPage />);
    expect(screen.queryByText(/개인정보를 파기한 문의예요/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /답변 등록/ })).toBeEnabled();
  });

  it('답변 입력과 상태 select 가 접근 가능한 이름으로 찾힌다', () => {
    mockInquiryDetail();
    render(<AdminInquiryDetailPage />);
    expect(screen.getByRole('textbox', { name: '답변 내용' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '문의 처리 상태' })).toBeInTheDocument();
  });

  it('신고 대상이 사용자면 어드민 사용자 상세로 가는 링크가 보인다', () => {
    mockInquiryDetail({ relatedType: 'user', relatedId: 'user-77', reportedTeam: null });
    render(<AdminInquiryDetailPage />);

    expect(screen.getByRole('link', { name: '신고 대상 사용자 열기' })).toHaveAttribute('href', '/admin/users/user-77');
  });

  it('신고가 아닌 문의에 연결된 대상은 연결된 대상으로 부른다', () => {
    mockInquiryDetail({ category: 'match', reportReason: null, relatedType: 'match', relatedId: 'match-5', reportedTeam: null });
    render(<AdminInquiryDetailPage />);

    expect(screen.getByRole('link', { name: '연결된 매치 열기' })).toHaveAttribute('href', '/admin/matches/match-5');
  });

  it('신고 대상이 후기면 링크 없이 어느 후기인지 식별자를 알려 준다', () => {
    mockInquiryDetail({ relatedType: 'review', relatedId: 'review-42', reportedTeam: null });
    render(<AdminInquiryDetailPage />);

    expect(screen.getByText(/신고 대상 후기/)).toBeInTheDocument();
    expect(screen.getByText('review-42')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /열기$/ })).not.toBeInTheDocument();
  });

  it('후기를 쓴 사용자·팀을 찾았으면 그 어드민 상세 링크를 함께 준다', () => {
    mockInquiryDetail({
      relatedType: 'review',
      relatedId: 'review-42',
      reportedTeam: null,
      relatedReview: { reviewId: 'review-42', reviewerUser: { userId: 'user-5', name: '작성자' }, reviewerTeam: { teamId: 'team-3', name: '작성 FC' } },
    });
    render(<AdminInquiryDetailPage />);

    expect(screen.getByText('review-42')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '후기 작성자 작성자 열기' })).toHaveAttribute('href', '/admin/users/user-5');
    expect(screen.getByRole('link', { name: '후기 작성 팀 작성 FC 열기' })).toHaveAttribute('href', '/admin/teams/team-3');
    // 대상 팀 조치(차단·정지)는 신고 대상 팀이 정해진 문의에만 있다 — 후기 작성 팀을 대상 팀으로 삼지 않는다.
    expect(screen.getByText('신고 대상 팀을 알 수 없어요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /팀 정지|대신 차단/ })).not.toBeInTheDocument();
  });

  it('후기 작성 팀이 없으면 작성자 링크만, 후기가 사라졌으면 번호만 보인다', () => {
    mockInquiryDetail({
      relatedType: 'review',
      relatedId: 'review-42',
      reportedTeam: null,
      relatedReview: { reviewId: 'review-42', reviewerUser: { userId: 'user-5', name: null }, reviewerTeam: null },
    });
    const { unmount } = render(<AdminInquiryDetailPage />);
    expect(screen.getByRole('link', { name: '후기 작성자 이름 없음 열기' })).toHaveAttribute('href', '/admin/users/user-5');
    expect(screen.queryByRole('link', { name: /후기 작성 팀/ })).not.toBeInTheDocument();
    unmount();

    mockInquiryDetail({ relatedType: 'review', relatedId: 'review-42', reportedTeam: null, relatedReview: null });
    render(<AdminInquiryDetailPage />);
    expect(screen.getByText('review-42')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /후기 작성/ })).not.toBeInTheDocument();
  });

  it('후기 식별자가 신고 식별자 규칙에 맞지 않으면 그대로 보여 주지 않는다', () => {
    mockInquiryDetail({ relatedType: 'review', relatedId: '<img src=x>', reportedTeam: null });
    render(<AdminInquiryDetailPage />);

    expect(screen.queryByText(/신고 대상 후기/)).not.toBeInTheDocument();
    expect(screen.queryByText('<img src=x>')).not.toBeInTheDocument();
  });

  it('어드민에 상세가 없는 대상(팀 컨택)은 링크를 그리지 않는다', () => {
    mockInquiryDetail();
    render(<AdminInquiryDetailPage />);

    expect(screen.queryByRole('link', { name: /열기$/ })).not.toBeInTheDocument();
  });

  it('신고 상세에 대상 팀의 누적 요약이 보인다', () => {
    mockInquiryDetail();
    render(<AdminInquiryDetailPage />);

    expect(screen.getByText(/최근 30일/)).toBeInTheDocument();
    expect(screen.getByText(/3건/)).toBeInTheDocument();
    expect(screen.getByText(/스팸·광고 2/)).toBeInTheDocument();
    expect(screen.getByText(/괴롭힘·욕설 1/)).toBeInTheDocument();
  });

  it('건수가 0인 사유는 요약 문구에 나오지 않는다', () => {
    mockInquiryDetail({
      reportedTeam: {
        teamId: 'team-9',
        name: '수상한FC',
        status: 'active',
        windowDays: 30,
        recentReportCount: 2,
        reasonBreakdown: { spam: 2 },
      },
    });
    render(<AdminInquiryDetailPage />);

    expect(screen.queryByText(/괴롭힘·욕설/)).not.toBeInTheDocument();
  });

  it('status:write 가 없으면 조치 버튼이 보이지 않는다', () => {
    adminMeMock.mockReturnValue({ data: { capabilities: ['overview:read'] } });
    mockInquiryDetail();
    render(<AdminInquiryDetailPage />);

    expect(screen.queryByRole('button', { name: '신고한 팀 대신 차단' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '팀 정지' })).not.toBeInTheDocument();
    // 요약 자체는 조회 권한만으로도 보여야 한다 — 숨는 건 조치뿐이다.
    expect(screen.getByText('수상한FC')).toBeInTheDocument();
  });

  it('대리 차단은 확인 단계를 거쳐 inquiryId 로 호출된다', async () => {
    const mutate = vi.fn();
    blockMock.mockReturnValue({ mutate, isPending: false });
    mockInquiryDetail();
    const user = userEvent.setup();
    render(<AdminInquiryDetailPage />);

    await user.click(screen.getByRole('button', { name: '신고한 팀 대신 차단' }));
    expect(mutate).not.toHaveBeenCalled(); // 한 번 눌러선 실행되지 않는다

    await user.click(within(screen.getByRole('group', { name: '차단 확인' })).getByRole('button', { name: '차단' }));
    expect(mutate).toHaveBeenCalledWith('inq-1', expect.objectContaining({ onError: expect.any(Function) }));
  });

  it('취소를 누르면 차단 확인이 닫히고 mutate 가 불리지 않는다', async () => {
    const mutate = vi.fn();
    blockMock.mockReturnValue({ mutate, isPending: false });
    mockInquiryDetail();
    const user = userEvent.setup();
    render(<AdminInquiryDetailPage />);

    await user.click(screen.getByRole('button', { name: '신고한 팀 대신 차단' }));
    await user.click(within(screen.getByRole('group', { name: '차단 확인' })).getByRole('button', { name: '취소' }));

    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '신고한 팀 대신 차단' })).toBeInTheDocument();
  });

  it('팀 정지도 확인 단계를 거쳐 suspended 상태로, 대상 팀 id 로 호출된다', async () => {
    const mutate = vi.fn();
    suspendMock.mockReturnValue({ mutate, isPending: false });
    mockInquiryDetail();
    const user = userEvent.setup();
    render(<AdminInquiryDetailPage />);

    await user.click(screen.getByRole('button', { name: '팀 정지' }));
    expect(mutate).not.toHaveBeenCalled();

    await user.click(within(screen.getByRole('group', { name: '정지 확인' })).getByRole('button', { name: '정지' }));
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'team-9', status: 'suspended' }),
      expect.objectContaining({ onError: expect.any(Function) }),
    );
  });

  it('이미 정지된 팀은 정지 버튼 대신 안내를 보여준다', () => {
    mockInquiryDetail({
      reportedTeam: {
        teamId: 'team-9',
        name: '수상한FC',
        status: 'suspended',
        windowDays: 30,
        recentReportCount: 3,
        reasonBreakdown: { spam: 2, harassment: 1 },
      },
    });
    render(<AdminInquiryDetailPage />);

    expect(screen.queryByRole('button', { name: '팀 정지' })).not.toBeInTheDocument();
    expect(screen.getByText('이 팀은 정지된 상태예요.')).toBeInTheDocument();
    // 차단은 정지와 독립적인 조치라 계속 보인다.
    expect(screen.getByRole('button', { name: '신고한 팀 대신 차단' })).toBeInTheDocument();
  });

  it('대상 팀이 없으면 조치 버튼 대신 안내가 보인다', () => {
    mockInquiryDetail({ reportedTeam: null });
    render(<AdminInquiryDetailPage />);

    expect(screen.getByText('신고 대상 팀을 알 수 없어요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '신고한 팀 대신 차단' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '팀 정지' })).not.toBeInTheDocument();
  });

  it('신고 이외 분류 문의는 신고 대상 팀 섹션 자체가 보이지 않는다', () => {
    mockInquiryDetail({ category: 'account', reportedTeam: null, reportReason: null });
    render(<AdminInquiryDetailPage />);

    expect(screen.queryByRole('region', { name: '신고 대상 팀' })).not.toBeInTheDocument();
  });

  it('답변 등록 후 상태를 바로 종결로 선택하면 답변 등록 뒤 종결까지 한 번에 처리한다', async () => {
    const replyMutate = vi.fn((_vars, opts) => opts?.onSuccess?.());
    const statusMutate = vi.fn((_vars, opts) => opts?.onSuccess?.());
    replyMock.mockReturnValue({ mutate: replyMutate, isPending: false });
    statusMock.mockReturnValue({ mutate: statusMutate, isPending: false });
    mockInquiryDetail();
    const user = userEvent.setup();
    render(<AdminInquiryDetailPage />);

    await user.type(screen.getByRole('textbox', { name: '답변 내용' }), '확인 후 조치했어요.');
    await user.selectOptions(screen.getByRole('combobox', { name: '답변 등록 후 상태' }), 'closed');
    await user.click(screen.getByRole('button', { name: '답변 등록 및 종결' }));

    expect(replyMutate).toHaveBeenCalledWith({ body: '확인 후 조치했어요.' }, expect.any(Object));
    expect(statusMutate).toHaveBeenCalledWith({ status: 'closed' }, expect.any(Object));
    expect(await screen.findByText('답변을 등록하고 문의를 종결했어요.')).toBeInTheDocument();
  });

  it('답변 등록 뒤 종결 처리만 실패하면 입력을 비워 중복 등록을 막고 재시도 안내를 띄운다', async () => {
    const replyMutate = vi.fn((_vars, opts) => opts?.onSuccess?.());
    const statusMutate = vi.fn((_vars, opts) => opts?.onError?.(new Error('종결 실패')));
    replyMock.mockReturnValue({ mutate: replyMutate, isPending: false });
    statusMock.mockReturnValue({ mutate: statusMutate, isPending: false });
    mockInquiryDetail();
    const user = userEvent.setup();
    render(<AdminInquiryDetailPage />);

    const textarea = screen.getByRole('textbox', { name: '답변 내용' });
    await user.type(textarea, '조치 안내드려요.');
    await user.selectOptions(screen.getByRole('combobox', { name: '답변 등록 후 상태' }), 'closed');
    await user.click(screen.getByRole('button', { name: '답변 등록 및 종결' }));

    expect(textarea).toHaveValue('');
    expect(await screen.findByText('답변은 등록됐지만 종결 처리에 실패했어요. (종결 실패)')).toBeInTheDocument();
  });
});
