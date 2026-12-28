'use client';

import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { retryTransientFailure } from '@/lib/api-client';
import { hasStoredV1Session, subscribeToV1Session } from '@/lib/session-storage';

// 상단 바는 조회 없이 값만 읽는다 — 조회는 앱 Provider 한 곳이 한다.
const MyPhotoContext = createContext<string | null>(null);

/** 로그인한 사람의 프로필 사진 주소. 없거나 로그인 전이면 null. */
export function useMyPhotoUrl() {
  return useContext(MyPhotoContext);
}

export function MyPhotoProvider({ children }: { children: ReactNode }) {
  const signedIn = useSyncExternalStore(subscribeToV1Session, hasStoredV1Session, () => false);
  // 가입 게이트와 같은 /auth/me 조회를 쓴다 — 먼저 시작한 쪽의 재시도 설정이 적용되므로 게이트와 같게 둔다.
  // 로그아웃해도 캐시는 남으므로 값은 세션 힌트로 한 번 더 거른다.
  const authMe = useV1AuthMe({ enabled: signedIn, retry: retryTransientFailure });
  const photoUrl = signedIn ? authMe.data?.profile?.avatarUrl?.trim() || null : null;
  return <MyPhotoContext.Provider value={photoUrl}>{children}</MyPhotoContext.Provider>;
}
