'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { AdminToastVariant } from '@/components/admin';

export interface LeagueAdminContextValue {
  leagueId: string;
  basePath: string;
  canWrite: boolean;
  showToast: (message: string, variant?: AdminToastVariant) => void;
}

const LeagueAdminContext = createContext<LeagueAdminContextValue | null>(null);

export function LeagueAdminProvider({
  value,
  children,
}: {
  value: LeagueAdminContextValue;
  children: ReactNode;
}) {
  return <LeagueAdminContext.Provider value={value}>{children}</LeagueAdminContext.Provider>;
}

/** 리그 상세 셸(layout) 안에서 공통 경로·권한·토스트를 읽는다. */
export function useLeagueAdmin(): LeagueAdminContextValue {
  const ctx = useContext(LeagueAdminContext);
  if (!ctx) {
    throw new Error('useLeagueAdmin 은 리그 상세 셸(layout) 안에서만 사용할 수 있어요.');
  }
  return ctx;
}

export function useOptionalLeagueAdmin(): LeagueAdminContextValue | null {
  return useContext(LeagueAdminContext);
}
