'use client';

import type { ReactNode } from 'react';
import { AlertTriangle, Megaphone, Moon } from 'lucide-react';
import {
  describeAudience,
  formatCampaignTime,
  isKstQuietHour,
  engagementLabel,
  sendTimingLabel,
  type AudienceNames,
} from '@/lib/push-campaign';
import type { PushCampaignListItem } from '@/types/admin-push-campaign';

type TagTone = 'neutral' | 'amber' | 'blue' | 'red';

const TAG_TONE: Record<TagTone, string> = {
  neutral: 'tm-on-tint bg-[var(--surface-soft)] text-[var(--text-muted)]',
  amber: 'bg-[var(--tint-orange)] text-[var(--orange700)]',
  blue: 'bg-[var(--blue50)] text-[var(--blue700)]',
  red: 'bg-[var(--red50)] text-[var(--red700)]',
};

/** A tag always carries words (and an icon when it is a warning), so color is never the only signal. */
function Tag({ tone, icon, children }: { tone: TagTone; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={`inline-flex min-h-6 items-center gap-1 rounded-md px-2 py-0.5 text-[length:var(--font-size-caption)] font-semibold ${TAG_TONE[tone]}`}>
      {icon}
      {children}
    </span>
  );
}

function statusTag(item: PushCampaignListItem, now: Date): { text: string; tone: TagTone } {
  if (item.source === 'legacy') return { text: formatCampaignTime(item.sentAt), tone: 'neutral' };
  switch (item.status) {
    case 'draft': return { text: '초안', tone: 'neutral' };
    case 'pending_approval': return { text: '승인 대기', tone: 'amber' };
    case 'scheduled': return { text: sendTimingLabel(item, now), tone: 'blue' };
    case 'sending': return { text: '발송 중', tone: 'blue' };
    case 'sent': return { text: formatCampaignTime(item.sentAt), tone: 'neutral' };
    case 'rejected': return { text: '반려', tone: 'red' };
    case 'expired': return { text: '만료', tone: 'neutral' };
    case 'cancelled': return { text: '취소됨', tone: 'red' };
  }
}

function countLabel(count: number | null): string | null {
  return count === null ? null : `${count.toLocaleString()}명`;
}

function metaLine(item: PushCampaignListItem, names: AudienceNames, now: Date): string {
  if (item.source === 'legacy') {
    const sent = item.recipients === null ? '발송 건수 미보관' : `${item.recipients.toLocaleString()}건`;
    return [sent, engagementLabel(item.opened, item.read)].join(' · ');
  }
  const author = item.createdBy?.name ?? '운영자';
  const audience = describeAudience(item, names);
  // A one-person audience already reads "민수님 1명"; repeating it as an estimate adds nothing.
  const expected = item.target === 'user' ? null : countLabel(item.estimatedRecipients);
  const parts: Array<string | null> = [];
  switch (item.status) {
    case 'draft':
    case 'rejected':
    case 'expired':
    case 'cancelled':
      parts.push(author, audience, expected ? `예상 ${expected}` : null);
      break;
    case 'pending_approval':
      parts.push(author, sendTimingLabel(item, now), expected);
      break;
    case 'scheduled':
      parts.push(item.approvedBy?.name ? `승인 ${item.approvedBy.name}` : author, expected);
      break;
    case 'sending':
      parts.push(`${item.recipients.toLocaleString()}건 보냈어요`, expected ? `예상 ${expected}` : null);
      break;
    case 'sent':
      parts.push(`${item.recipients.toLocaleString()}건`, engagementLabel(item.opened, item.read));
      break;
  }
  return parts.filter(Boolean).join(' · ');
}

export interface PushCampaignCardProps {
  item: PushCampaignListItem;
  selected: boolean;
  /** This admin can approve it right now (server-filtered, so author and ad-owner rules are already applied). */
  awaitingMyApproval: boolean;
  now: Date;
  names: AudienceNames;
  onOpen: (item: PushCampaignListItem) => void;
}

export function PushCampaignCard({ item, selected, awaitingMyApproval, now, names, onOpen }: PushCampaignCardProps) {
  const tag = statusTag(item, now);
  const stamp = item.source === 'campaign' ? (item.sentAt ?? item.submittedAt ?? item.createdAt) : item.sentAt;
  const urgentAtNight = item.urgent && isKstQuietHour(new Date(stamp));
  const title = item.title ?? '제목 미보관';
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(item)}
        aria-current={selected ? 'true' : undefined}
        className={[
          'flex min-h-[44px] w-full flex-col gap-1.5 rounded-xl border bg-[var(--card-surface)] p-3 text-left transition-colors',
          'hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
          selected ? 'border-[var(--blue500)] ring-2 ring-[var(--blue500)]' : 'border-[var(--list-row-border)]',
        ].join(' ')}
      >
        <span className="flex flex-wrap items-center gap-1.5">
          <Tag tone={tag.tone}>{tag.text}</Tag>
          {awaitingMyApproval && <Tag tone="blue">내 승인 필요</Tag>}
          {item.isAdvertisement && <Tag tone="neutral" icon={<Megaphone size={12} aria-hidden="true" />}>광고</Tag>}
          {item.urgent && (
            <Tag tone="red" icon={urgentAtNight ? <Moon size={12} aria-hidden="true" /> : <AlertTriangle size={12} aria-hidden="true" />}>
              {urgentAtNight ? '야간 긴급' : '긴급'}
            </Tag>
          )}
          {item.source === 'legacy' && <Tag tone="neutral">이전 방식 발송</Tag>}
        </span>
        <span className="line-clamp-2 break-words text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">{title}</span>
        <span className="text-[length:var(--font-size-caption)] leading-snug text-[var(--text-muted)] tabular-nums">{metaLine(item, names, now)}</span>
      </button>
    </li>
  );
}
