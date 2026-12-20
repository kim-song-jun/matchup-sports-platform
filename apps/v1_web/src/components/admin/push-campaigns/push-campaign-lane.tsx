'use client';

import { useState, type ReactNode } from 'react';
import { useAdminPushCampaignList, type PushCampaignScope } from '@/hooks/use-admin-push-campaigns';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { SENT_WINDOW_MS, type AudienceNames } from '@/lib/push-campaign';
import type { PushCampaignListItem, PushCampaignStatus } from '@/types/admin-push-campaign';
import { AdminButton } from '../admin-button';
import { AdminInlineError } from '../admin-inline-error';
import { PushCampaignCard } from './push-campaign-card';

const EMPTY_COPY: Record<PushCampaignStatus, string> = {
  draft: '초안이 없어요',
  pending_approval: '승인 대기 중인 발송이 없어요',
  scheduled: '예약된 발송이 없어요',
  sending: '',
  sent: '발송 기록이 없어요',
  rejected: '반려된 발송이 없어요',
  expired: '만료된 발송이 없어요',
  cancelled: '취소된 발송이 없어요',
};

interface LaneSectionProps {
  status: PushCampaignStatus;
  scope: PushCampaignScope | undefined;
  /** Hide the section while it has nothing to show (the "sending" strip only appears when something is in flight). */
  hideWhenEmpty?: boolean;
  /** Ids this admin can approve now; marks those cards. */
  approvalIds: ReadonlySet<string>;
  selectedKey: string | null;
  now: Date;
  names: AudienceNames;
  onOpen: (item: PushCampaignListItem) => void;
}

function CardList({ items, selectedKey, approvalIds, now, names, onOpen }: Pick<LaneSectionProps, 'selectedKey' | 'approvalIds' | 'now' | 'names' | 'onOpen'> & { items: PushCampaignListItem[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => (
        <PushCampaignCard
          key={`${item.source}:${item.id}`}
          item={item}
          selected={selectedKey === `${item.source}:${item.id}`}
          awaitingMyApproval={item.source === 'campaign' && approvalIds.has(item.id)}
          now={now}
          names={names}
          onOpen={onOpen}
        />
      ))}
    </ul>
  );
}

function LaneSection({ status, scope, hideWhenEmpty = false, approvalIds, selectedKey, now, names, onOpen }: LaneSectionProps) {
  const query = useAdminPushCampaignList(status, scope);
  const [showOlder, setShowOlder] = useState(false);
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  if (hideWhenEmpty && items.length === 0 && !query.isError) return null;

  // The sent lane is titled "최근 7일", so only that window is listed by default; older sends sit behind one button.
  const windowed = status === 'sent';
  const cutoff = now.getTime() - SENT_WINDOW_MS;
  const isRecent = (item: PushCampaignListItem) => item.sentAt !== null && Date.parse(item.sentAt) >= cutoff;
  const recent = windowed ? items.filter(isRecent) : items;
  const older = windowed ? items.filter((item) => !isRecent(item)) : [];
  const cardProps = { selectedKey, approvalIds, now, names, onOpen };

  let body: ReactNode;
  if (query.isPending) {
    body = <p role="status" className="py-4 text-center text-[length:var(--font-size-caption)] text-[var(--text-muted)]">불러오고 있어요…</p>;
  } else if (query.isError && !query.data) {
    body = <AdminInlineError message={extractOperatorErrorMessage(query.error, '발송 목록을 불러오지 못했어요.')} onRetry={() => void query.refetch()} />;
  } else if (items.length === 0) {
    body = <p className="py-4 text-center text-[length:var(--font-size-label)] text-[var(--text-muted)]">{EMPTY_COPY[status]}</p>;
  } else {
    body = (
      <>
        {recent.length > 0 ? (
          <CardList items={recent} {...cardProps} />
        ) : (
          <p className="py-4 text-center text-[length:var(--font-size-label)] text-[var(--text-muted)]">최근 7일 발송이 없어요</p>
        )}
        {older.length > 0 && (
          <div className="flex flex-col gap-2">
            <AdminButton variant="secondary" size="sm" aria-expanded={showOlder} onClick={() => setShowOlder((open) => !open)} className="self-center">
              {showOlder ? '이전 발송 접기' : '이전 발송 보기'}
            </AdminButton>
            {showOlder && <CardList items={older} {...cardProps} />}
          </div>
        )}
      </>
    );
  }

  const moreAvailable = query.hasNextPage && (older.length === 0 || showOlder);
  return (
    <div className="flex flex-col gap-2">
      {body}
      {query.isError && query.data && (
        <AdminInlineError message="최신 목록을 불러오지 못했어요. 지금 보관된 목록을 보여 주고 있어요." onRetry={() => void query.refetch()} />
      )}
      {moreAvailable && (
        <AdminButton variant="secondary" size="sm" disabled={query.isFetching} onClick={() => void query.fetchNextPage()} className="self-center">
          {query.isFetchingNextPage ? '불러오는 중…' : '더 보기'}
        </AdminButton>
      )}
    </div>
  );
}

export interface PushCampaignLaneProps {
  title: string;
  /** Count from the summary endpoint — the list below is paged, so its length is not the lane's size. */
  count: string | null;
  statuses: readonly PushCampaignStatus[];
  scope: PushCampaignScope | undefined;
  /** Rendered next to the title (the last lane's state switch). */
  headerExtra?: ReactNode;
  approvalIds: ReadonlySet<string>;
  selectedKey: string | null;
  now: Date;
  names: AudienceNames;
  onOpen: (item: PushCampaignListItem) => void;
}

export function PushCampaignLane({ title, count, statuses, scope, headerExtra, approvalIds, selectedKey, now, names, onOpen }: PushCampaignLaneProps) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-3 rounded-2xl border border-[var(--list-row-border)] bg-[var(--surface-soft)] p-3">
      <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 px-1">
        <h2 className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
          {title}
          {count && <span className="ml-2 text-[length:var(--font-size-caption)] font-semibold tabular-nums text-[var(--text-muted)]">{count}</span>}
        </h2>
        {headerExtra}
      </div>
      {statuses.map((status) => (
        <LaneSection
          key={status}
          status={status}
          scope={scope}
          hideWhenEmpty={status === 'sending'}
          approvalIds={approvalIds}
          selectedKey={selectedKey}
          now={now}
          names={names}
          onOpen={onOpen}
        />
      ))}
    </section>
  );
}
