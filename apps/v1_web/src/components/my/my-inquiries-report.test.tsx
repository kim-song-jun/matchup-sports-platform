import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MyInquiryCreateClient } from './my-inquiries-client';

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/my/inquiries/new' }));

const api = vi.hoisted(() => ({
  create: vi.fn(),
  profile: { data: undefined as { displayName: string; profileImageUrl: string | null } | undefined, isError: false, refetch: vi.fn() },
}));
const idle = { data: undefined, isError: false, refetch: vi.fn() };
vi.mock('@/hooks/use-v1-api', () => ({
  useV1CreateInquiry: () => ({ mutate: api.create, isPending: false }),
  useV1Inquiries: () => idle,
  useV1Inquiry: () => idle,
  useV1PublicProfile: (id: string) => (id ? api.profile : idle),
  useV1TeamDetail: () => idle,
  useV1Match: () => idle,
  useV1TeamMatch: () => idle,
}));

beforeEach(() => {
  vi.clearAllMocks();
  api.profile.data = { displayName: '홍길동', profileImageUrl: null };
  api.profile.isError = false;
});

const target = { type: 'user', id: 'u-2' } as const;

describe('신고 진입점에서 연 문의 양식', () => {
  it('대상을 보여 주고 유형을 신고로 고정하며 제목을 대상 이름으로 채운다', () => {
    render(<MyInquiryCreateClient reportTarget={target} />);

    expect(screen.getByText('홍길동')).toBeInTheDocument();
    expect(screen.getByText('사용자 · 프로필에서 신고')).toBeInTheDocument();
    const category = screen.getByLabelText('문의 유형') as HTMLSelectElement;
    expect(category.value).toBe('report');
    expect(category).toBeDisabled();
    expect(screen.getByLabelText('제목')).toHaveValue('홍길동 신고');
  });

  it('사유를 고르지 않으면 접수하지 않고 안내한다', () => {
    render(<MyInquiryCreateClient reportTarget={target} />);
    fireEvent.change(screen.getByLabelText('내용'), { target: { value: '약속 장소에 나오지 않았어요.' } });

    fireEvent.click(screen.getByRole('button', { name: '접수하기' }));

    expect(screen.getByRole('alert')).toHaveTextContent('신고 사유를 골라 주세요.');
    expect(api.create).not.toHaveBeenCalled();
  });

  it('고른 사유와 대상을 신고 접수 요청에 실어 보낸다', () => {
    render(<MyInquiryCreateClient reportTarget={target} />);
    fireEvent.click(screen.getByRole('button', { name: '괴롭힘·욕설' }));
    expect(screen.getByRole('button', { name: '괴롭힘·욕설' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText('내용'), { target: { value: '채팅에서 욕설을 했어요.' } });

    fireEvent.click(screen.getByRole('button', { name: '접수하기' }));

    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.create.mock.calls[0][0]).toEqual({
      category: 'report',
      title: '홍길동 신고',
      body: '채팅에서 욕설을 했어요.',
      contact: '계정 정보',
      relatedType: 'user',
      relatedId: 'u-2',
      reportReason: 'harassment',
    });
  });

  it('후기에서 연 신고는 후기 id 를 대상으로 보내고, 양식에는 후기를 남긴 사용자를 보여 준다', () => {
    render(<MyInquiryCreateClient reportTarget={{ type: 'user', id: 'u-2', from: 'review', reviewId: 'rev-7' }} />);

    expect(screen.getByText('홍길동')).toBeInTheDocument();
    expect(screen.getByText('사용자 · 후기에서 신고')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '괴롭힘·욕설' }));
    fireEvent.change(screen.getByLabelText('내용'), { target: { value: '보복성 후기예요.' } });
    fireEvent.click(screen.getByRole('button', { name: '접수하기' }));

    expect(api.create.mock.calls[0][0]).toMatchObject({
      category: 'report',
      title: '홍길동님이 남긴 후기 신고',
      relatedType: 'review',
      relatedId: 'rev-7',
      reportReason: 'harassment',
    });
  });

  it('사용자가 고친 제목은 그대로 보낸다', () => {
    render(<MyInquiryCreateClient reportTarget={target} />);
    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '노쇼 반복' } });
    fireEvent.click(screen.getByRole('button', { name: '기타' }));
    fireEvent.change(screen.getByLabelText('내용'), { target: { value: '세 번 연속이에요.' } });

    fireEvent.click(screen.getByRole('button', { name: '접수하기' }));

    expect(api.create.mock.calls[0][0]).toMatchObject({ title: '노쇼 반복', reportReason: 'other' });
  });

  it('대상을 불러오지 못하면 접수를 막고 다시 불러오기를 준다', () => {
    api.profile.data = undefined;
    api.profile.isError = true;
    render(<MyInquiryCreateClient reportTarget={target} />);

    expect(screen.getByRole('alert')).toHaveTextContent('신고 대상을 불러오지 못했어요.');
    // 접수 버튼이 말없이 잠기지 않게 이유를 버튼 위에서도 알려 준다.
    expect(screen.getByRole('status')).toHaveTextContent('신고 대상을 확인하지 못해 지금은 접수할 수 없어요.');
    expect(screen.getByRole('button', { name: '접수하기' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(api.profile.refetch).toHaveBeenCalledTimes(1);
  });

  it('대상 이름을 기다리는 동안은 접수 버튼이 잠긴다', () => {
    api.profile.data = undefined;
    render(<MyInquiryCreateClient reportTarget={target} />);

    expect(screen.getByRole('status')).toHaveTextContent('신고 대상을 불러오고 있어요.');
    expect(screen.queryByText(/지금은 접수할 수 없어요/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '접수하기' })).toBeDisabled();
  });
});

describe('신고 대상 없이 연 문의 양식', () => {
  it('대상 카드·사유 칩 없이 유형을 고를 수 있고 대상 필드를 보내지 않는다', () => {
    render(<MyInquiryCreateClient />);

    expect(screen.queryByText('신고 대상')).toBeNull();
    expect(screen.queryByRole('button', { name: '괴롭힘·욕설' })).toBeNull();
    expect(screen.getByLabelText('문의 유형')).toBeEnabled();

    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '계정 문의' } });
    fireEvent.change(screen.getByLabelText('내용'), { target: { value: '로그인이 안 돼요.' } });
    fireEvent.click(screen.getByRole('button', { name: '접수하기' }));

    const payload = api.create.mock.calls[0][0];
    expect(payload).toMatchObject({ category: 'account', title: '계정 문의' });
    expect(payload).not.toHaveProperty('relatedType');
    expect(payload).not.toHaveProperty('reportReason');
  });
});
