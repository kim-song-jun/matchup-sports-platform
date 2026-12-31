import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1AdminInquiryDetail } from '@/types/api';
import { InquiryQuickDrawer } from './inquiry-quick-drawer';

const state = vi.hoisted(() => ({
  canWrite: true,
  inquiry: null as V1AdminInquiryDetail | null,
  replyMutate: vi.fn(),
  statusMutate: vi.fn(),
  refetch: vi.fn(),
}));

vi.mock('@/hooks/use-admin-can-write', () => ({ useAdminCanWrite: () => state.canWrite }));
vi.mock('@/hooks/admin/use-v1-admin-moderation', () => ({
  useV1AdminInquiry: () => ({
    data: state.inquiry,
    isPending: false,
    isError: false,
    error: null,
    refetch: state.refetch,
  }),
  useV1ReplyAdminInquiry: () => ({ mutate: state.replyMutate, isPending: false }),
  useV1ChangeAdminInquiryStatus: () => ({ mutate: state.statusMutate, isPending: false }),
}));

const BASE_INQUIRY: V1AdminInquiryDetail = {
  inquiryId: 'inq-10',
  userId: 'user-1',
  isGuest: false,
  requesterName: '홍길동',
  requesterEmail: 'hong@example.test',
  guestEmail: null,
  guestPhone: null,
  category: 'report',
  title: '팀 신고 접수',
  status: 'received',
  relatedType: 'team',
  relatedId: 'team-1',
  reportReason: 'spam',
  replyCount: 0,
  createdAt: '2026-12-30T01:00:00.000Z',
  updatedAt: '2026-12-30T01:00:00.000Z',
  closedAt: null,
  purgedAt: null,
  body: '광고 메시지를 반복해서 보냅니다.',
  contact: null,
  replies: [],
  reportedTeam: {
    teamId: 'team-1',
    name: '스팸FC',
    status: 'active',
    windowDays: 30,
    recentReportCount: 4,
    reasonBreakdown: { spam: 4 },
  },
  relatedReview: null,
};

describe('InquiryQuickDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.canWrite = true;
    state.inquiry = BASE_INQUIRY;
  });

  it('평면 dl 요약과 본문, 전체 상세 열기 링크를 표시하고 1-step 답변 및 종결을 수행한다', async () => {
    state.replyMutate.mockImplementation((_vars, opts) => opts?.onSuccess?.());
    state.statusMutate.mockImplementation((_vars, opts) => opts?.onSuccess?.());
    const onToast = vi.fn();
    const user = userEvent.setup();

    render(<InquiryQuickDrawer inquiryId="inq-10" open onClose={vi.fn()} onToast={onToast} />);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('광고 메시지를 반복해서 보냅니다.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '전체 상세 열기' })).toHaveAttribute('href', '/admin/inquiries/inq-10');

    await user.type(screen.getByLabelText('빠른 답변'), '조치 완료했어요.');
    await user.selectOptions(screen.getByRole('combobox', { name: '답변 등록 후 상태' }), 'closed');
    await user.click(screen.getByRole('button', { name: '답변 등록 및 종결' }));

    expect(state.replyMutate).toHaveBeenCalledWith({ body: '조치 완료했어요.' }, expect.any(Object));
    expect(state.statusMutate).toHaveBeenCalledWith({ status: 'closed' }, expect.any(Object));
    expect(onToast).toHaveBeenCalledWith('답변을 등록하고 문의를 종결했어요.', 'success');
  });

  it('답변 실패 시 드로어 내부 role=alert 로 오류를 직접 노출한다', async () => {
    state.replyMutate.mockImplementation((_vars, opts) => opts?.onError?.(new Error('권한 오류')));
    const user = userEvent.setup();

    render(<InquiryQuickDrawer inquiryId="inq-10" open onClose={vi.fn()} onToast={vi.fn()} />);

    await user.type(screen.getByLabelText('빠른 답변'), '테스트 답변');
    await user.click(screen.getByRole('button', { name: '답변 등록' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('권한 오류');
  });

  it('읽기 전용(support)이거나 파기된 문의는 답변 폼과 빠른 상태 변경을 숨긴다', () => {
    state.canWrite = false;
    const { unmount } = render(<InquiryQuickDrawer inquiryId="inq-10" open onClose={vi.fn()} onToast={vi.fn()} />);
    expect(screen.queryByLabelText('빠른 답변')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '바로 종결' })).not.toBeInTheDocument();
    unmount();

    state.canWrite = true;
    state.inquiry = { ...BASE_INQUIRY, purgedAt: '2026-12-31T00:00:00.000Z' };
    render(<InquiryQuickDrawer inquiryId="inq-10" open onClose={vi.fn()} onToast={vi.fn()} />);
    expect(screen.queryByLabelText('빠른 답변')).not.toBeInTheDocument();
    expect(screen.getByText('개인정보를 파기한 문의라 답변이나 상태를 바꿀 수 없어요.')).toBeInTheDocument();
  });
});
