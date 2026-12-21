'use client';

import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { myJoinApplicationStatusLabel } from '@/lib/v1-status-labels';
import { useV1MyJoinApplications, useV1WithdrawMyJoinApplication } from '@/hooks/use-v1-api';
import { usePendingIds } from '@/hooks/use-pending-ids';
import { formatMonthDay } from '@/lib/date-utils';
import type { V1MyJoinApplication } from '@/types/api';
import { MyJoinApplicationsPageView } from './my-join-applications-page-view';
import type { MyJoinApplicationItem, MyJoinApplicationsViewModel } from './my.types';

export function MyJoinApplicationsPageClient() {
  const query = useV1MyJoinApplications();
  const withdraw = useV1WithdrawMyJoinApplication();
  const { confirm, ConfirmModal } = useConfirm();

  // 아이템별 취소 pending (usePendingIds 주석에 단일 id 방식의 결함 설명)
  const pendingApplications = usePendingIds();

  const onWithdraw = (applicationId: string) => {
    const application = (query.data?.items ?? []).find((item) => item.applicationId === applicationId);
    if (!application) return;
    void confirm({
      title: '가입 신청 취소',
      message: `${application.team.name}에 보낸 가입 신청을 취소할까요?`,
      confirmLabel: '신청 취소',
      tone: 'danger',
    }).then((ok) => {
      if (!ok) return;
      pendingApplications.start(applicationId);
      withdraw.mutate(
        { applicationId, teamId: application.teamId, reason: 'team_join_withdrawn_from_v1_web_my_page' },
        { onSettled: () => pendingApplications.finish(applicationId) },
      );
    });
  };

  const model: MyJoinApplicationsViewModel = {
    applications: (query.data?.items ?? []).map((item) =>
      toMyJoinApplicationItem(item, pendingApplications.has(item.applicationId)),
    ),
    loading: query.isLoading,
    error: query.isError,
    onWithdraw,
    onRetry: () => void query.refetch(),
  };

  return (
    <>
      {ConfirmModal}
      <MyJoinApplicationsPageView model={model} />
    </>
  );
}

/**
 * 상태별 "그래서 지금 어떻게 되는 건지"를 한 줄로 알려준다.
 * 상태 라벨만 있으면 승인됐다는 사실은 알아도 다음에 뭘 해야 할지 모른다.
 */
const JOIN_APPLICATION_HINTS: Record<string, string> = {
  requested: '팀장·매니저가 확인하고 있어요. 승인되면 알림으로 알려드릴게요.',
  approved: '가입이 승인됐어요. 이제 팀 활동에 참여할 수 있어요.',
  rejected: '이번에는 승인되지 않았어요. 다시 신청할 수 있어요.',
  withdrawn: '내가 취소한 신청이에요. 다시 신청할 수 있어요.',
  expired: '신청이 만료됐어요. 다시 신청할 수 있어요.',
};

function joinApplicationStatusTone(status: string): MyJoinApplicationItem['statusTone'] {
  if (status === 'requested') return 'pending';
  if (status === 'approved') return 'approved';
  if (status === 'rejected') return 'rejected';
  return 'neutral';
}

function toMyJoinApplicationItem(
  application: V1MyJoinApplication,
  actionPending: boolean,
): MyJoinApplicationItem {
  return {
    applicationId: application.applicationId,
    teamId: application.teamId,
    teamName: application.team.name,
    logoUrl: application.team.logoUrl ?? null,
    status: application.status,
    statusLabel: myJoinApplicationStatusLabel(application.status),
    statusTone: joinApplicationStatusTone(application.status),
    statusHint: JOIN_APPLICATION_HINTS[application.status] ?? '신청이 처리됐어요.',
    message: application.message,
    dateLabel: formatMonthDay(application.createdAt) ?? '',
    actionPending,
  };
}
