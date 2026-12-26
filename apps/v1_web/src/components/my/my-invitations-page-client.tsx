'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { describeInvitationActionError } from './invitation-action-error';
import { useV1AcceptTeamInvitation, useV1DeclineTeamInvitation, useV1ReceivedInvitations } from '@/hooks/use-v1-api';
import { usePendingIds } from '@/hooks/use-pending-ids';
import { formatMonthDay } from '@/lib/date-utils';
import type { V1ReceivedInvitation } from '@/types/api';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { MyInvitationsPageView } from './my-invitations-page-view';
import type { MyInvitationItem } from './my.types';

export function MyInvitationsPageClient() {
  const query = useV1ReceivedInvitations();
  const accept = useV1AcceptTeamInvitation();
  const decline = useV1DeclineTeamInvitation();
  const { confirm, ConfirmModal } = useConfirm();
  const router = useRouter();

  // 아이템별 pending — 전역 boolean이면 무관한 카드까지 잠기고, 단일 id면 두 건을
  // 연달아 처리할 때 뒤엣것이 앞엣것의 pending을 덮어쓴다(usePendingIds 주석 참조).
  const pendingInvitations = usePendingIds();
  // 실패 안내: 카드가 남는 오류는 그 카드 아래에, 이미 처리돼 카드가 사라질 오류는 목록 위 한 줄에 둔다.
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const startAction = (invitationId: string) => {
    setCardErrors(({ [invitationId]: _cleared, ...rest }) => rest);
    setNotice(null);
    pendingInvitations.start(invitationId);
  };

  const onActionError = (invitationId: string, action: 'accept' | 'decline', error: unknown) => {
    const described = describeInvitationActionError(error, action);
    if (!described) return;
    if (described.settled) {
      setNotice(described.message);
      void query.refetch();
    } else {
      setCardErrors((current) => ({ ...current, [invitationId]: described.message }));
    }
  };

  const onAccept = (invitationId: string) => {
    startAction(invitationId);
    accept.mutate({ invitationId }, {
      onSuccess: (result) => {
        if (result.teamId) {
          router.push(`/teams/${result.teamId}`);
        } else {
          void query.refetch();
        }
      },
      onError: (error) => onActionError(invitationId, 'accept', error),
      onSettled: () => pendingInvitations.finish(invitationId),
    });
  };

  const onDecline = (invitationId: string) => {
    const invitation = (query.data?.items ?? []).find((item) => item.invitationId === invitationId);
    const teamName = invitation?.team.name ?? '팀';
    confirm({
      title: '초대 거절',
      message: `${teamName}의 초대를 거절할까요?`,
      confirmLabel: '거절',
      tone: 'danger',
    }).then((ok) => {
      if (ok) {
        startAction(invitationId);
        decline.mutate({ invitationId }, {
          onError: (error) => onActionError(invitationId, 'decline', error),
          onSettled: () => pendingInvitations.finish(invitationId),
        });
      }
    });
  };

  const onRetry = () => void query.refetch();

  if (query.isPending) {
    return <PageSkeleton variant="list" />;
  }

  const model = {
    invitations: (query.data?.items ?? []).map((item) => toMyInvitationItem(item, pendingInvitations.has(item.invitationId), cardErrors[item.invitationId] ?? null)),
    error: query.isError,
    notice,
    onAccept,
    onDecline,
    onRetry,
  };

  return (
    <>
      {ConfirmModal}
      <MyInvitationsPageView model={model} />
    </>
  );
}

function toMyInvitationItem(invitation: V1ReceivedInvitation, actionPending: boolean, actionError: string | null): MyInvitationItem {
  return {
    invitationId: invitation.invitationId,
    teamId: invitation.team.teamId,
    teamName: invitation.team.name,
    logoUrl: invitation.team.logoUrl ?? null,
    invitedByName: invitation.invitedBy.displayName,
    message: invitation.message,
    dateLabel: formatMonthDay(invitation.createdAt) ?? '',
    actionPending,
    actionError,
  };
}
