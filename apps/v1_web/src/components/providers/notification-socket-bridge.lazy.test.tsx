import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationSocketBridge } from './notification-socket-bridge';

const { socketModuleLoaded, hasSession, memberAccessHint } = vi.hoisted(() => ({
  socketModuleLoaded: vi.fn(),
  hasSession: vi.fn(),
  memberAccessHint: vi.fn(),
}));

// A mock factory runs on the module's first import: a call means the bridge reached the socket code.
vi.mock('@/hooks/use-v1-realtime-socket', () => {
  socketModuleLoaded();
  return { useV1NotificationSocket: vi.fn() };
});
vi.mock('@/lib/session-storage', () => ({
  hasStoredV1Session: hasSession,
  V1_SESSION_CHANGE_EVENT: 'teameet:v1-session-change',
}));
vi.mock('@/hooks/use-member-access', () => ({ hasMemberAccessHint: memberAccessHint }));

const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

describe('NotificationSocketBridge — 소켓 모듈을 불러오지 않는 경우', () => {
  beforeEach(() => {
    hasSession.mockReset().mockReturnValue(true);
    memberAccessHint.mockReset().mockReturnValue(false);
  });

  it('로그인하지 않았으면 소켓 모듈을 불러오지도 않는다', async () => {
    hasSession.mockReturnValue(false);
    render(<NotificationSocketBridge />);
    await settle();
    expect(socketModuleLoaded).not.toHaveBeenCalled();
  });

  it('회원 조회 중인 운영자 화면에서는 소켓 모듈을 불러오지 않는다', async () => {
    memberAccessHint.mockReturnValue(true);
    render(<NotificationSocketBridge />);
    await settle();
    expect(socketModuleLoaded).not.toHaveBeenCalled();
  });
});
