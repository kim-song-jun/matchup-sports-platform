import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { MyPlayerCardSection, useMyPlayerCardAbsent } from './my-player-card-section';
import { useV1PublicProfile } from '@/hooks/use-v1-api';
import { AppBackLink } from '@/components/v1-ui/app-back-link';

export function MyPlayerCardPageView({ userId, name, profileImageUrl, slot }: {
  userId: string;
  name: string;
  profileImageUrl: string | null;
  slot?: { hidden: boolean; shape: 'rect' | 'shield' };
}) {
  const absent = useMyPlayerCardAbsent(userId, slot);
  // 조회 실패는 숨김과 다르다 — 같은 쿼리라 요청은 하나다.
  const publicProfile = useV1PublicProfile(userId);
  const failed = publicProfile.isError && !publicProfile.data;
  return (
    <div className="tm-my-shell tm-content-enter">
      <div className="tm-my-settings-desktop">
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref="/my">
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">선수 카드</h1>
        </div>
        {failed ? (
          <ErrorState message="선수 카드를 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void publicProfile.refetch()} />
        ) : absent ? (
          <EmptyState
            title="선수 카드가 보이지 않아요"
            sub="카드를 숨겼다면 설정에서 다시 켤 수 있어요."
            cta="선수 카드 설정"
            ctaHref="/my/settings/player-card"
          />
        ) : (
          <MyPlayerCardSection userId={userId} displayName={name} profileImageUrl={profileImageUrl} slot={slot} />
        )}
      </div>
    </div>
  );
}
