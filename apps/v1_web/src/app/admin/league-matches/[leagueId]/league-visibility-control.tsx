'use client';

import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useV1UpdateLeagueVisibility } from '@/hooks/use-v1-api';
import { CompetitionVisibilityControl } from '@/components/admin/competition-visibility-control';

export function LeagueVisibilityControl({ leagueId, isPublic }: { leagueId: string; isPublic: boolean }) {
  const canWrite = useAdminCanWrite();
  const updateVisibility = useV1UpdateLeagueVisibility(leagueId);
  return (
    <CompetitionVisibilityControl
      isPublic={isPublic}
      canWrite={canWrite}
      publicDescription="목록·검색·홈에 보여요."
      privateDescription="일반 사용자에게 숨겨져요. 관리자 운영과 대진 정보는 유지돼요."
      mutation={updateVisibility}
    />
  );
}
