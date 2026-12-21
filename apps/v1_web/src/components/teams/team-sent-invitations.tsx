'use client';

import { useState } from 'react';
import { AlertBanner, EmptyState } from '@/components/v1-ui/primitives';
import type { ConfirmOptions } from '@/components/v1-ui/confirm-modal';
import { UserAvatar } from '@/components/v1-ui/user-avatar';
import { useV1CancelTeamInvitation, useV1TeamInvitations } from '@/hooks/use-v1-api';
import { usePendingIds } from '@/hooks/use-pending-ids';
import { formatTournamentDateTimeShort } from '@/lib/date-utils';
import { isGloballyHandledError } from '@/lib/error-message';
import { teamErrorMessage } from '@/lib/team-error-messages';
import { sentInvitationStatusLabel } from '@/lib/v1-status-labels';

/**
 * 멤버 모으기 화면의 「보낸 초대」·「지난 초대」 — 초대 링크·여러 명 초대 아래에서 보낸 초대가 어떻게 됐는지 이어서 본다.
 * 멤버 관리의 초대 탭에 있던 목록을 그대로 옮겨 왔다(초대 탭은 없앴다).
 */
export function TeamSentInvitations({
  teamId,
  confirm,
  onToast,
}: {
  teamId: string;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  onToast: (text: string) => void;
}) {
  const invitations = useV1TeamInvitations(teamId);
  const cancelInvitation = useV1CancelTeamInvitation(teamId);
  // 아이템별 취소 pending — 두 초대를 연달아 취소해도 먼저 시작한 카드의 pending 이 풀리지 않는다(usePendingIds 주석 참고).
  const cancelling = usePendingIds();
  const [error, setError] = useState<string | null>(null);

  const items = invitations.data?.items ?? [];
  const pastItems = invitations.data?.pastItems ?? [];

  const cancel = async (invitationId: string, displayName: string) => {
    const ok = await confirm({ title: '초대 취소', message: `${displayName}님에 대한 초대를 취소할까요?`, confirmLabel: '초대 취소', tone: 'danger' });
    if (!ok) return;
    cancelling.start(invitationId);
    setError(null);
    cancelInvitation.mutate(
      { invitationId },
      {
        onSuccess: () => onToast(`${displayName}님에 대한 초대를 취소했어요`),
        onError: (err) => {
          if (!isGloballyHandledError(err)) setError(teamErrorMessage(err, '초대를 취소하지 못했어요. 잠시 후 다시 시도해 주세요.'));
        },
        onSettled: () => cancelling.finish(invitationId),
      },
    );
  };

  return (
    <section style={{ marginTop: 28 }}>
      <div className="tm-text-label">보낸 초대</div>
      <div className="tm-text-caption" style={{ marginTop: 3, marginBottom: 12 }}>아직 수락되지 않은 초대예요.</div>
      {error ? <div style={{ marginBottom: 12 }}><AlertBanner message={error} /></div> : null}
      {invitations.isLoading ? (
        <div style={{ display: 'grid', gap: 12 }} aria-busy="true" aria-label="초대 목록 불러오는 중">
          {[0, 1].map((i) => (
            <div key={i} className="tm-review-skeleton" style={{ height: 64, borderRadius: 'var(--radius-field)' }} aria-hidden="true" />
          ))}
        </div>
      ) : invitations.isError ? (
        <EmptyState
          title="초대 목록을 불러오지 못했어요"
          sub="잠시 후 다시 시도해 주세요."
          cta="다시 시도"
          onCta={() => void invitations.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState illustration={{ name: 'chat-empty' }} title="보낸 초대가 없어요" sub="이름·이메일로 초대하면 여기에 표시돼요." />
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {items.map((item) => {
            const displayName = item.invitedUser.displayName;
            return (
              <div key={item.invitationId} className="tm-invitation-card">
                <div className="tm-invitation-card-head">
                  <UserAvatar size={40} className="tm-member-initial" />
                  <div className="tm-invitation-meta">
                    <span className="tm-invitation-meta-name">{displayName}</span>
                    <span className="tm-invitation-meta-date">{formatTournamentDateTimeShort(item.createdAt) ?? '날짜 미정'} 초대</span>
                  </div>
                  {/* 비색상 지표: 텍스트 '초대 중' 병기 */}
                  <span className="tm-invitation-status tm-invitation-status-pending" aria-label="초대 상태: 초대 중">
                    초대 중
                  </span>
                </div>
                {item.message ? <div className="tm-invitation-message">{item.message}</div> : null}
                <div className="tm-invitation-actions">
                  <button
                    className="tm-btn tm-btn-sm tm-btn-danger"
                    type="button"
                    disabled={cancelling.has(item.invitationId)}
                    onClick={() => void cancel(item.invitationId, displayName)}
                    aria-label={`${displayName}님 초대 취소`}
                    style={{ minHeight: 44 }}
                  >
                    {cancelling.has(item.invitationId) ? '취소 중…' : '초대 취소'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 지난 초대 — 목록에서 사라진 초대가 왜 없어졌는지(수락·거절·취소) 최근 30일만 남긴다 */}
      {!invitations.isLoading && !invitations.isError && pastItems.length > 0 ? (
        <>
          <div className="tm-text-label" style={{ marginTop: 20 }}>지난 초대</div>
          <div className="tm-text-caption" style={{ marginTop: 3, marginBottom: 12 }}>최근 30일에 끝난 초대예요.</div>
          <ul aria-label="지난 초대" style={{ display: 'grid', gap: 12, listStyle: 'none', margin: 0, padding: 0 }}>
            {pastItems.map((item) => (
              <li key={item.invitationId} className="tm-invitation-card">
                <div className="tm-invitation-card-head">
                  <UserAvatar size={40} className="tm-member-initial" />
                  <div className="tm-invitation-meta">
                    <span className="tm-invitation-meta-name">{item.invitedUser.displayName}</span>
                    <span className="tm-invitation-meta-date">{formatTournamentDateTimeShort(item.closedAt) ?? '날짜 미정'}</span>
                  </div>
                  <span className="tm-badge tm-badge-grey">{sentInvitationStatusLabel(item.status)}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
