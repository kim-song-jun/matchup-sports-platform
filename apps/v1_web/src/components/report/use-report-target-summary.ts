'use client';

import { useV1Match, useV1PublicProfile, useV1TeamDetail, useV1TeamMatch } from '@/hooks/use-v1-api';
import type { ReportTarget } from '@/lib/report-target';

export type ReportTargetSummary =
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  | { status: 'ready'; name: string; imageUrl: string | null };

// 훅은 조건부로 부를 수 없어 네 종류를 모두 부르되, 대상이 아닌 쪽은 빈 식별자로 꺼 둔다(`enabled: Boolean(id)`).
export function useReportTargetSummary(target: ReportTarget | null): ReportTargetSummary {
  const idFor = (type: ReportTarget['type']) => (target?.type === type ? target.id : '');
  const user = useV1PublicProfile(idFor('user'));
  const team = useV1TeamDetail(idFor('team'));
  const match = useV1Match(idFor('match'));
  const teamMatch = useV1TeamMatch(idFor('team_match'));

  if (!target) return { status: 'loading' };
  switch (target.type) {
    case 'user':
      return summarize(user, (data) => ({ name: data.displayName, imageUrl: data.profileImageUrl }));
    case 'team':
      return summarize(team, (data) => ({ name: data.name, imageUrl: data.profile?.logoUrl ?? null }));
    case 'match':
      return summarize(match, (data) => ({ name: data.title, imageUrl: null }));
    case 'team_match':
      return summarize(teamMatch, (data) => ({ name: data.title, imageUrl: null }));
  }
}

function summarize<T>(
  query: { data: T | undefined; isError: boolean; refetch: () => unknown },
  read: (data: T) => { name: string; imageUrl: string | null },
): ReportTargetSummary {
  if (query.data) return { status: 'ready', ...read(query.data) };
  if (query.isError) return { status: 'error', retry: () => void query.refetch() };
  return { status: 'loading' };
}
