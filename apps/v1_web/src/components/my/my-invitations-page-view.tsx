import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { AlertBanner, EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { TeamAvatar } from '@/components/v1-ui/team-avatar';
import type { MyInvitationsViewModel } from './my.types';
import { AppBackLink } from '@/components/v1-ui/app-back-link';

export function MyInvitationsPageView({ model }: { model: MyInvitationsViewModel }) {
  // 셸 승격(U36): title/activeTab/bottomNav/backHref는 route-chrome/fragments/my-home.ts로 옮겼다(정적).
  return (
      <div className="tm-my-shell">
        {/* Desktop page head */}
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={"/my"}>
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">받은 초대</h1>
        </div>
        {model.notice ? <div style={{ marginBottom: 12 }}><AlertBanner message={model.notice} tone="warning" /></div> : null}
        {/* 오류는 EmptyState 가 아니라 ErrorState 로 — 회색 인박스 아이콘은 "없음"으로 읽힌다(2026-09-04 감사). */}
        {model.error ? (
          <ErrorState
            title="초대 목록을 불러오지 못했어요"
            message="잠시 후 다시 시도해 주세요."
            onRetry={model.onRetry}
            retryLabel="다시 불러오기"
          />
        ) : model.invitations.length === 0 ? (
          <EmptyState
            fill
            illustration={{ name: 'auth-welcome' }}
            title="받은 초대가 없어요"
            sub="초대를 받으면 여기에 떠요."
            cta="팀 둘러보기"
            ctaHref="/teams"
          />
        ) : (
          <div className="tm-my-list-stack">
            {model.invitations.map((invitation) => (
              <div key={invitation.invitationId} className="tm-invitation-card">
                <div className="tm-invitation-card-head">
                  <TeamAvatar teamId={invitation.teamId} name={invitation.teamName} logoUrl={invitation.logoUrl} size="lg" />
                  <div className="tm-invitation-meta">
                    <div className="tm-invitation-meta-name">{invitation.teamName}</div>
                    <div className="tm-invitation-meta-sub">{invitation.invitedByName}님이 초대했어요</div>
                    <div className="tm-invitation-meta-date">{invitation.dateLabel}</div>
                  </div>
                </div>
                {invitation.message ? (
                  <div className="tm-invitation-message">{invitation.message}</div>
                ) : null}
                <div className="tm-invitation-actions">
                  <button
                    /* 카드마다 primary 가 하나씩 생겨 화면에 주요 CTA 가 N개였다(§14) — outline 으로 낮춘다. */
                    className="tm-btn tm-btn-sm tm-btn-outline"
                    type="button"
                    disabled={invitation.actionPending}
                    onClick={() => model.onAccept(invitation.invitationId)}
                    aria-label={`${invitation.teamName} 초대 수락`}
                  >
                    수락
                  </button>
                  <button
                    className="tm-btn tm-btn-sm tm-btn-ghost"
                    type="button"
                    disabled={invitation.actionPending}
                    onClick={() => model.onDecline(invitation.invitationId)}
                    aria-label={`${invitation.teamName} 초대 거절`}
                  >
                    거절
                  </button>
                </div>
                {invitation.actionPending ? (
                  <div className="tm-text-caption" role="status" aria-live="polite" style={{ marginTop: 8 }}>
                    처리 중…
                  </div>
                ) : null}
                {invitation.actionError ? (
                  <div style={{ marginTop: 8 }}><AlertBanner message={invitation.actionError} /></div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
  );
}
