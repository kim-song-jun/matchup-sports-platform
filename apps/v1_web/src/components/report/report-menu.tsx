'use client';

import { Flag } from 'lucide-react';
import { ActionMenu } from '@/components/v1-ui/action-menu';
import { MoreIcon } from '@/components/v1-ui/icons';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { isUnauthenticatedError } from '@/lib/api-client';
import { buildReportHref, reportActionLabel, type ReportTarget } from '@/lib/report-target';
import { getLoginPathForRedirect } from '@/lib/session-storage';

/**
 * 상세 화면 ⋯ 메뉴의 「신고하기」 — 대상이 채워진 신고 양식으로 보낸다.
 *
 * 내 프로필에서는 스스로 그리지 않는다. 매치·팀 같은 소유는 화면이 아는 값이라 호출하는 쪽이 아예 그리지 않는다.
 * 비회원은 로그인 화면을 거쳐 같은 양식으로 돌아온다.
 */
export function ReportMenu({
  target,
  triggerClassName = 'tm-btn tm-btn-icon tm-btn-ghost',
}: {
  target: ReportTarget;
  triggerClassName?: string;
}) {
  const authMe = useV1AuthMe({ retry: false, retryOnMount: false });
  if (target.type === 'user' && authMe.data?.user?.id === target.id) return null;

  const reportHref = buildReportHref(target);
  const href = isUnauthenticatedError(authMe.error) ? getLoginPathForRedirect(reportHref) : reportHref;

  return (
    <ActionMenu
      label="더보기"
      align="end"
      surface="compact-popover"
      actions={[
        {
          key: 'report',
          label: reportActionLabel(target),
          destructive: true,
          icon: <Flag size={18} aria-hidden="true" className="text-[var(--red700)]" />,
          href,
        },
      ]}
      trigger={({ onToggle, ...aria }) => (
        <button type="button" className={triggerClassName} aria-label="더보기" onClick={onToggle} {...aria}>
          <MoreIcon size={20} />
        </button>
      )}
    />
  );
}
