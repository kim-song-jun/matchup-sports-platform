/**
 * Kept in its own file: once the API reveals a live session the detection flag stays set for the module's lifetime.
 */
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { v1Get } from '@/lib/api-client';
import { MemberAccessBannerSlot } from './member-access-banner-slot';

vi.mock('@/lib/v1-socket', () => ({ disconnectV1Socket: vi.fn() }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear(); });

function ChatRooms() {
  useQuery({ queryKey: ['v1', 'chat', 'rooms'], queryFn: () => v1Get('/chat/rooms') });
  return null;
}

it('shows the return banner without the stored hint once any request is refused as a member view', async () => {
  const timestamp = new Date().toISOString();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('/admin/member-access')
    ? new Response(JSON.stringify({ status: 'success', data: { active: true, label: '대상 회원', userId: 'target-member' }, timestamp }), { status: 200 })
    : new Response(JSON.stringify({ status: 'error', statusCode: 403, code: 'MEMBER_ACCESS_CHAT_DENIED', message: '회원 조회 중에는 채팅을 볼 수 없어요.', timestamp }), { status: 403 })));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  expect(window.localStorage.getItem('teameet.member-access')).toBeNull();

  render(<QueryClientProvider client={client}><MemberAccessBannerSlot /><ChatRooms /></QueryClientProvider>);

  expect(await screen.findByText('대상 회원 회원 화면 조회 중 · 조회 전용', {}, { timeout: 5000 })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '관리자 복귀' })).toBeEnabled();
});
