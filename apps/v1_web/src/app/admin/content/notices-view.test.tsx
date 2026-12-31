import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1AdminNoticeRow } from '@/types/api';
import { NoticesView } from './notices-view';

const deleteMutateMock = vi.fn();

const notice: V1AdminNoticeRow = {
  noticeId: 'notice-1',
  audience: 'public',
  category: '안내',
  title: '서비스 점검 안내',
  body: '점검이 있어요.',
  content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '점검이 있어요.' }] }] },
  contentVersion: 1,
  status: 'published',
  publishedAt: '2026-11-01T00:00:00.000Z',
  archivedAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
};

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/admin/content',
}));
vi.mock('@/hooks/use-admin-can-write', () => ({ useAdminCanWrite: () => true }));
vi.mock('@/hooks/use-temporary-content-assets', () => ({
  useTemporaryContentAssets: () => ({
    uploadImage: vi.fn(),
    discard: vi.fn(async () => undefined),
    commit: vi.fn(async () => undefined),
    cleanupError: '',
    clearCleanupError: vi.fn(),
    isUploading: false,
    isCleaning: false,
  }),
}));
vi.mock('@/components/content/rich-text-editor', () => ({ RichTextEditor: () => <div data-testid="rich-text-editor" /> }));
vi.mock('@/components/admin/admin-content-preview', () => ({ AdminContentPreview: () => null }));
vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminNotices: () => ({
    data: {
      items: [notice],
      pageInfo: { hasNext: false, nextCursor: null },
      summary: { total: 1, byStatus: { published: 1, draft: 0, archived: 0 } },
    },
    isPending: false,
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useV1CreateAdminNotice: () => ({ mutate: vi.fn(), isPending: false }),
  useV1UpdateAdminNotice: () => ({ mutate: vi.fn(), isPending: false }),
  useV1DeleteAdminNotice: () => ({ mutate: deleteMutateMock, isPending: false }),
}));

describe('NoticesView 공지 쓰기 칸 설명', () => {
  beforeEach(() => {
    deleteMutateMock.mockReset();
  });

  it('새 공지를 쓸 때는 설명 줄이 없고, 고칠 때만 「내용과 발행 상태를 수정해요」가 나온다', async () => {
    const user = userEvent.setup();
    render(<NoticesView />);

    expect(screen.getByRole('region', { name: '공지 작성' })).toBeInTheDocument();
    expect(screen.queryByText(/팝업과 별도로 공지 목록에 발행돼요/)).not.toBeInTheDocument();
    expect(screen.queryByText('선택한 공지의 내용과 발행 상태를 수정해요.')).not.toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: /수정/ })[0]);

    expect(screen.getByRole('region', { name: '공지 수정' })).toBeInTheDocument();
    expect(screen.getByText('선택한 공지의 내용과 발행 상태를 수정해요.')).toBeInTheDocument();
  });

  it('공지 삭제 확인 모달을 거쳐 삭제 요청을 실행한다', async () => {
    const user = userEvent.setup();
    render(<NoticesView />);

    await user.click(screen.getAllByRole('button', { name: '서비스 점검 안내 삭제' })[0]);
    const dialog = await screen.findByRole('dialog', { name: '공지를 삭제할까요?' });
    await user.click(within(dialog).getByRole('button', { name: '삭제' }));

    expect(deleteMutateMock).toHaveBeenCalledWith('notice-1', expect.any(Object));
  });

  it('공지 작성 중 내용을 바꾼 뒤 다른 공지 수정을 누르면 미저장 이탈 확인 모달을 띄운다', async () => {
    const user = userEvent.setup();
    render(<NoticesView />);

    await user.type(screen.getByPlaceholderText('공지 제목'), '임시 초안 제목');
    await user.click(screen.getAllByRole('button', { name: /수정/ })[0]);

    const dialog = await screen.findByRole('dialog', { name: '작성 중인 내용이 사라져요. 나갈까요?' });
    await user.click(within(dialog).getByRole('button', { name: '계속 작성' }));
    expect(screen.getByRole('region', { name: '공지 작성' })).toBeInTheDocument();
    expect(screen.getByDisplayValue('임시 초안 제목')).toBeInTheDocument();

    // 한 번 나가기를 승인해 전환한 뒤 다시 수정해도 가드가 재무장돼야 한다.
    await user.click(screen.getAllByRole('button', { name: /수정/ })[0]);
    const leaveDialog = await screen.findByRole('dialog', { name: '작성 중인 내용이 사라져요. 나갈까요?' });
    await user.click(within(leaveDialog).getByRole('button', { name: '나가기' }));
    expect(await screen.findByRole('region', { name: '공지 수정' })).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText('공지 제목'), ' (재수정)');
    await user.click(screen.getByRole('button', { name: '취소' }));
    expect(await screen.findByRole('dialog', { name: '작성 중인 내용이 사라져요. 나갈까요?' })).toBeInTheDocument();
  });
});
