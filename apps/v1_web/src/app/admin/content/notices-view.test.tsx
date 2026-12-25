import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { V1AdminNoticeRow } from '@/types/api';
import { NoticesView } from './notices-view';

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
}));

describe('NoticesView 공지 쓰기 칸 설명', () => {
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
});
