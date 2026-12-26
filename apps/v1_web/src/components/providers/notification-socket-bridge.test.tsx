import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NotificationSocketBridge } from './notification-socket-bridge';

const { socketHook } = vi.hoisted(() => ({ socketHook: vi.fn() }));

vi.mock('@/hooks/use-v1-realtime-socket', () => ({ useV1NotificationSocket: socketHook }));
vi.mock('@/lib/session-storage', () => ({
  hasStoredV1Session: () => true,
  V1_SESSION_CHANGE_EVENT: 'teameet:v1-session-change',
}));
vi.mock('@/hooks/use-member-access', () => ({ hasMemberAccessHint: () => false }));

describe('NotificationSocketBridge', () => {
  it('로그인 세션이 있으면 소켓 모듈을 불러와 알림 소켓을 연결한다', async () => {
    render(<NotificationSocketBridge />);
    await waitFor(() => expect(socketHook).toHaveBeenCalled());
  });
});
