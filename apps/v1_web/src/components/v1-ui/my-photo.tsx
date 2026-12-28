'use client';

import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { hasStoredV1Session, subscribeToV1Session } from '@/lib/session-storage';

// 상단 바는 조회 없이 값만 읽는다 — 조회는 앱 Provider 한 곳이 한다.
const MyPhotoContext = createContext<string | null>(null);

/** 로그인한 사람의 프로필 사진 주소. 없거나 로그인 전이면 null. */
export function useMyPhotoUrl() {
  return useContext(MyPhotoContext);
}

export function MyPhotoProvider({ children }: { children: ReactNode }) {
  const signedIn = useSyncExternalStore(subscribeToV1Session, hasStoredV1Session, () => false);
  // 가입 게이트가 이미 부르는 /auth/me 를 같이 쓴다. 로그아웃해도 캐시는 남으므로 값은 세션 힌트로 한 번 더 거른다.
  const authMe = useV1AuthMe({ enabled: signedIn, retry: false, retryOnMount: false });
  const photoUrl = signedIn ? authMe.data?.profile?.avatarUrl?.trim() || null : null;
  return <MyPhotoContext.Provider value={photoUrl}>{children}</MyPhotoContext.Provider>;
}
