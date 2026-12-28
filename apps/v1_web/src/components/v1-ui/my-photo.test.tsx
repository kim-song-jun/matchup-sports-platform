import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearStoredV1Session, saveStoredV1Session } from '@/lib/session-storage';
import { MyPhotoProvider, useMyPhotoUrl } from './my-photo';

// 로그아웃 뒤에도 조회 캐시는 남는다 — 그 상황을 그대로 흉내 낸다.
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1AuthMe: () => ({ data: { profile: { avatarUrl: '/me.webp' } } }),
}));

function Probe() {
  return <p>{useMyPhotoUrl() ?? '없음'}</p>;
}

describe('MyPhotoProvider', () => {
  afterEach(() => act(() => clearStoredV1Session()));

  it('로그인한 동안에만 사진 주소를 주고, 새로고침 없이 로그아웃하면 거둔다', () => {
    render(<MyPhotoProvider><Probe /></MyPhotoProvider>);
    expect(screen.getByText('없음')).toBeInTheDocument();

    act(() => saveStoredV1Session({ userId: 'user-1' }));
    expect(screen.getByText('/me.webp')).toBeInTheDocument();

    act(() => clearStoredV1Session());
    expect(screen.getByText('없음')).toBeInTheDocument();
  });
});
