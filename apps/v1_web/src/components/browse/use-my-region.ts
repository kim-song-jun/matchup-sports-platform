'use client';

import { useV1MasterRegions, useV1Profile } from '@/hooks/use-v1-api';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { retryTransientFailure } from '@/lib/api-client';
import { resolveMyTeamRegion } from '@/lib/list-region-preference';

/** 저장한 활동 지역(시/도). 비로그인·미설정·조회 실패는 `regionId` 가 없다(전체). */
export function useMyRegion(): { pending: boolean; regionId?: string } {
  const authMe = useV1AuthMe({ enabled: true, retry: retryTransientFailure });
  const signedIn = Boolean(authMe.data?.user?.id) && !authMe.isError;
  const profile = useV1Profile({ enabled: signedIn });
  const regions = useV1MasterRegions();
  const pending = authMe.isPending || (signedIn && (profile.isPending || regions.isPending));
  const mine = resolveMyTeamRegion({
    unresolved: pending,
    saved: signedIn ? profile.data?.regions : undefined,
    master: regions.data ?? [],
  });
  return { pending, regionId: mine.status === 'ready' ? mine.provinceId : undefined };
}
