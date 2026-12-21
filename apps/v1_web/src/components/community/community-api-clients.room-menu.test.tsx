import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatMessagesPage } from '@/test/msw/handlers';
import type { V1ChatRoomDetail } from '@/types/api';
import { ChatRoomPageClient } from './community-api-clients';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/chat/room-m',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/v1-socket', () => ({
  getV1Socket: () => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn() }),
  disconnectV1Socket: vi.fn(),
}));
vi.setConfig({ testTimeout: 15_000 });

const timestamp = '2026-12-21T00:00:00.000Z';
const INDEFINITE = '9999-12-31T23:59:59.999Z';

/** The room as the server holds it, and every request the room menu sent. */
const room = {
  roomType: 'team_match' as V1ChatRoomDetail['roomType'],
  canLeave: true,
  leaveBlockedReason: null as V1ChatRoomDetail['leaveBlockedReason'],
  detailStatus: 200,
  mutedUntil: null as string | null,
  patches: [] as unknown[],
  patchStatus: 200,
  patchGate: undefined as Promise<void> | undefined,
  leaves: 0,
  leaveStatus: 200,
};

const detail = (): V1ChatRoomDetail => ({
  roomId: 'room-m',
  roomType: room.roomType,
  title: '주말 팀 매치',
  status: 'active',
  teamContact: null,
  linkedTarget: { type: room.roomType === 'team' ? 'team' : 'team_match', id: 'target-1', title: '주말 팀 매치', route: '/team-matches/target-1' },
  composer: { canSend: true, blockedReason: null },
  canLeave: room.canLeave,
  leaveBlockedReason: room.leaveBlockedReason,
  me: { participantId: 'p-1', status: 'active', pinned: false, mutedUntil: room.mutedUntil, lastReadMessageId: null },
  participants: [],
});

const failure = (statusCode: number) => HttpResponse.json(
  { status: 'error', statusCode, code: 'INTERNAL_ERROR', message: 'Internal server error', timestamp },
  { status: statusCode },
);

const server = setupServer(
  http.get('*/api/v1/chat/rooms/room-m', () => (room.detailStatus === 200
    ? HttpResponse.json({ status: 'success', data: detail(), timestamp })
    : failure(room.detailStatus))),
  http.get('*/api/v1/chat/rooms/room-m/messages', ({ request }) => (room.detailStatus === 200
    ? HttpResponse.json({ status: 'success', data: chatMessagesPage([], new URL(request.url).searchParams), timestamp })
    : failure(room.detailStatus))),
  http.patch('*/api/v1/chat/rooms/room-m/me', async ({ request }) => {
    const body = await request.json() as { mutedUntil?: string | null };
    room.patches.push(body);
    await room.patchGate;
    if (room.patchStatus !== 200) return failure(room.patchStatus);
    room.mutedUntil = body.mutedUntil ?? null;
    return HttpResponse.json({
      status: 'success',
      data: { roomId: 'room-m', status: 'active', pinned: false, mutedUntil: room.mutedUntil, lastReadMessageId: null },
      timestamp,
    });
  }),
  http.post('*/api/v1/chat/rooms/room-m/leave', () => {
    room.leaves += 1;
    return room.leaveStatus === 200
      ? HttpResponse.json({ status: 'success', data: { roomId: 'room-m', status: 'left', leftAt: timestamp }, timestamp })
      : failure(room.leaveStatus);
  }),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

const clients: QueryClient[] = [];
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  Object.assign(room, {
    roomType: 'team_match', canLeave: true, leaveBlockedReason: null, detailStatus: 200, mutedUntil: null, patches: [], patchStatus: 200, patchGate: undefined, leaves: 0, leaveStatus: 200,
  });
  router.replace.mockClear();
});
afterEach(() => {
  cleanup();
  for (const client of clients) client.clear();
  clients.length = 0;
  server.resetHandlers();
  vi.unstubAllEnvs();
});

function openRoomMenu() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><ChatRoomPageClient roomId="room-m" /></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: '채팅방 메뉴' }));
  return client;
}
const muteSwitch = () => screen.findByRole('switch', { name: /이 방 알림 끄기/ });
const leaveRow = () => screen.findByRole('button', { name: /채팅방 나가기/ });

describe('채팅방 ⋯ 메뉴 — 알림 끄기·나가기', () => {
  it('경기 채팅방 메뉴에 알림 끄기 스위치, 차단 관리, 나가기가 모두 있다', async () => {
    openRoomMenu();
    expect(await muteSwitch()).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('button', { name: /채팅 차단 관리/ })).toBeInTheDocument();
    expect(await leaveRow()).toBeInTheDocument();
  });

  // The menu follows the server's answer, not the room type: an ended contact room (`team_contact`) can be left, a
  // platform match's operator (`team_match`) cannot.
  it.each([
    ['팀 채팅방', 'team', 'TEAM_CHAT_LEAVE_NOT_ALLOWED'],
    ['진행 중인 팀 컨택 방', 'team_contact', 'TEAM_CONTACT_ACTIVE'],
    ['플랫폼 주관 팀 매치의 운영자', 'team_match', 'PLATFORM_OPERATOR_REQUIRED'],
  ] as const)('%s: 서버가 나갈 수 없다고 하면 알림만 끌 수 있고 나가기 줄이 없다', async (_label, roomType, reason) => {
    Object.assign(room, { roomType, canLeave: false, leaveBlockedReason: reason });
    openRoomMenu();
    await muteSwitch();
    expect(screen.queryByRole('button', { name: /채팅방 나가기/ })).toBeNull();
  });

  it('끝난 팀 컨택 방은 서버가 나가도 된다고 하므로 나가기 줄이 보인다', async () => {
    Object.assign(room, { roomType: 'team_contact', canLeave: true, leaveBlockedReason: null });
    openRoomMenu();
    expect(await leaveRow()).toBeInTheDocument();
  });

  it('방을 불러오지 못하면 알림 끄기·나가기 줄은 없고 차단 관리만 남는다', async () => {
    room.detailStatus = 403;
    openRoomMenu();
    expect(await screen.findByRole('button', { name: /채팅 차단 관리/ })).toBeInTheDocument();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('button', { name: /채팅방 나가기/ })).toBeNull();
  });

  it('이미 꺼 둔 방은 스위치가 켜진 채로 열리고, 한 번 더 누르면 알림을 다시 켠다', async () => {
    room.mutedUntil = INDEFINITE;
    openRoomMenu();
    const toggle = await muteSwitch();
    expect(toggle).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(toggle);
    await waitFor(() => expect(room.patches).toEqual([{ mutedUntil: null }]));
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
  });

  it('스위치는 응답을 기다리지 않고 바로 바뀌고, 꺼 달라는 요청에는 끝나지 않는 시각이 실린다', async () => {
    let release = () => {};
    room.patchGate = new Promise<void>((resolve) => { release = resolve; });
    openRoomMenu();
    const toggle = await muteSwitch();

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
    expect(room.patches).toEqual([{ mutedUntil: INDEFINITE }]);

    release();
    await waitFor(() => expect(room.mutedUntil).toBe(INDEFINITE));
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });

  it('서버가 거절하면 스위치가 원래대로 돌아가고 시트 안에 이유가 보이며, 시트를 닫았다 열면 사라진다', async () => {
    room.patchStatus = 500;
    openRoomMenu();
    const toggle = await muteSwitch();

    fireEvent.click(toggle);
    expect(await screen.findByRole('alert')).toHaveTextContent('알림 설정을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.');
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    fireEvent.click(screen.getByRole('button', { name: '채팅방 메뉴' }));
    expect(await muteSwitch()).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('요청이 끝나기 전에 시트를 닫으면, 늦게 실패해도 다음에 여는 시트에는 옛 이유가 없고 이유는 안내로 보인다', async () => {
    let fail = () => {};
    room.patchStatus = 500;
    room.patchGate = new Promise<void>((resolve) => { fail = resolve; });
    openRoomMenu();
    fireEvent.click(await muteSwitch());
    await waitFor(() => expect(room.patches).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    fireEvent.click(screen.getByRole('button', { name: '채팅방 메뉴' }));
    fail();

    expect((await screen.findByText('알림 설정을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.')).closest('[role="status"]')).not.toBeNull();
    expect(await muteSwitch()).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('나가기는 시트를 닫고 확인을 받은 뒤에만 요청하고, 취소하면 아무 일도 없다', async () => {
    openRoomMenu();
    fireEvent.click(await leaveRow());

    const dialog = await screen.findByRole('dialog', { name: '채팅방에서 나갈까요?' });
    expect(screen.queryByRole('dialog', { name: '채팅방 메뉴' })).toBeNull();
    expect(room.leaves).toBe(0);

    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '채팅방에서 나갈까요?' })).toBeNull());
    expect(room.leaves).toBe(0);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('확인하면 나가기를 한 번 요청하고 채팅 목록으로 돌아간다', async () => {
    openRoomMenu();
    fireEvent.click(await leaveRow());
    const dialog = await screen.findByRole('dialog', { name: '채팅방에서 나갈까요?' });

    fireEvent.click(within(dialog).getByRole('button', { name: '나가기' }));

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/chat'));
    expect(room.leaves).toBe(1);
  });

  it('나가기가 실패하면 목록으로 가지 않고 안내를 보인다', async () => {
    room.leaveStatus = 500;
    openRoomMenu();
    fireEvent.click(await leaveRow());
    const dialog = await screen.findByRole('dialog', { name: '채팅방에서 나갈까요?' });

    fireEvent.click(within(dialog).getByRole('button', { name: '나가기' }));

    expect(await screen.findByText('채팅방에서 나가지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeInTheDocument();
    expect(room.leaves).toBe(1);
    expect(router.replace).not.toHaveBeenCalled();
  });
});
