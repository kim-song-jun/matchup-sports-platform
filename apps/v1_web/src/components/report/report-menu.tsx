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
 * 내 프로필에서는 그리지 않는다. 내가 누구인지 아직 모르는 동안(로딩·서버 오류)에도 그리지 않아 내 프로필에서 깜빡이지 않는다.
 * 매치·팀 같은 소유는 화면이 아는 값이라 호출하는 쪽이 아예 그리지 않는다.
 * 비회원(401)은 로그인 화면을 거쳐 같은 양식으로 돌아온다.
 * 한 화면에 여럿이면(후기 목록) `label` 로 서로 구분되는 이름을 준다.
 */
export function ReportMenu({
  target,
  label = '더보기',
  triggerClassName = 'tm-btn tm-btn-icon tm-btn-ghost',
}: {
  target: ReportTarget;
  label?: string;
  triggerClassName?: string;
}) {
  const authMe = useV1AuthMe({ retry: false, retryOnMount: false });
  const guest = isUnauthenticatedError(authMe.error);
  if (target.type === 'user') {
    const identityUnknown = authMe.isPending || (authMe.isError && !guest);
    if (identityUnknown || authMe.data?.user?.id === target.id) return null;
  }

  const reportHref = buildReportHref(target);
  const href = guest ? getLoginPathForRedirect(reportHref) : reportHref;

  return (
    <ActionMenu
      label={label}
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
        <button type="button" className={triggerClassName} aria-label={label} onClick={onToggle} {...aria}>
          <MoreIcon size={20} />
        </button>
      )}
    />
  );
}
