import Link from 'next/link';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { TeamAvatar } from '@/components/v1-ui/team-avatar';
import type { MyJoinApplicationItem, MyJoinApplicationsViewModel } from './my.types';
import { AppBackLink } from '@/components/v1-ui/app-back-link';

/** 상태 뱃지 톤 → 뱃지 클래스. 색만으로 구분하지 않도록 라벨 텍스트를 항상 함께 렌더한다. */
const JOIN_APPLICATION_BADGE_CLASS: Record<MyJoinApplicationItem['statusTone'], string> = {
  pending: 'tm-badge-orange',
  approved: 'tm-badge-green',
  rejected: 'tm-badge-red',
  neutral: 'tm-badge-grey',
};

export function MyJoinApplicationsPageView({ model }: { model: MyJoinApplicationsViewModel }) {
  // 셸 승격(U36): title/activeTab/bottomNav/backHref는 route-chrome/fragments/my-home.ts로 옮겼다(정적).
  return (
      <div className="tm-my-shell">
        {/* Desktop page head */}
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={"/my"}>
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">보낸 가입 신청</h1>
        </div>
        {model.error ? (
          <ErrorState
            title="가입 신청 목록을 불러오지 못했어요"
            message="잠시 후 다시 시도해 주세요."
            onRetry={model.onRetry}
            retryLabel="다시 불러오기"
          />
        ) : model.loading ? (
          <PageSkeleton variant="list" />
        ) : model.applications.length === 0 ? (
          <EmptyState
            fill
            illustration={{ name: 'auth-welcome' }}
            title="보낸 가입 신청이 없어요"
            sub="신청하면 여기서 진행을 봐요."
            cta="팀 둘러보기"
            ctaHref="/teams"
          />
        ) : (
          <div className="tm-my-list-stack">
            {model.applications.map((application) => (
              <div key={application.applicationId} className="tm-invitation-card tm-join-application-card">
                <div className="tm-invitation-card-head">
                  <TeamAvatar teamId={application.teamId} name={application.teamName} logoUrl={application.logoUrl} size="lg" />
                  <div className="tm-invitation-meta">
                    <Link className="tm-invitation-meta-name tm-join-application-team-link" href={`/teams/${application.teamId}`}>
                      {application.teamName}
                    </Link>
                    <div className="tm-invitation-meta-date">{application.dateLabel} 신청</div>
                  </div>
                  <span className={`tm-badge ${JOIN_APPLICATION_BADGE_CLASS[application.statusTone]}`}>
                    {application.statusLabel}
                  </span>
                </div>
                <p className="tm-join-application-hint">{application.statusHint}</p>
                {application.message ? (
                  <div className="tm-invitation-message">{application.message}</div>
                ) : null}
                {application.status === 'requested' ? (
                  <div className="tm-invitation-actions">
                    <button
                      className="tm-btn tm-btn-sm tm-btn-ghost"
                      type="button"
                      disabled={application.actionPending}
                      onClick={() => model.onWithdraw(application.applicationId)}
                      aria-label={`${application.teamName} 가입 신청 취소`}
                    >
                      신청 취소
                    </button>
                  </div>
                ) : null}
                {application.actionPending ? (
                  <div className="tm-text-caption" role="status" aria-live="polite">
                    처리 중…
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
  );
}
