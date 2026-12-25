'use client';

import { useV1Profile } from '@/hooks/use-v1-api';
import { MyPlayerCardPageView } from './my-player-card-page-view';
import { ErrorState } from '@/components/v1-ui/primitives';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';

export function MyPlayerCardPageClient() {
  const profile = useV1Profile();

  if (profile.isError) {
    return <ErrorState message="프로필 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void profile.refetch()} />;
  }
  if (!profile.data) return <PageSkeleton variant="list" />;

  return (
    <MyPlayerCardPageView
      userId={profile.data.userId}
      name={profile.data.profile.nickname?.trim() || profile.data.profile.displayName}
      profileImageUrl={profile.data.profile.profileImageUrl ?? null}
      slot={profile.data.playerCardSlot}
    />
  );
}
