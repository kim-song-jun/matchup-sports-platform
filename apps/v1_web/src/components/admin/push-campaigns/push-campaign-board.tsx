'use client';

import { useEffect, useMemo, useState } from 'react';
import { Moon, Plus } from 'lucide-react';
import { useAdminPushCampaignList, useAdminPushCampaignSummary, type PushCampaignScope } from '@/hooks/use-admin-push-campaigns';
import { useV1MasterRegions, useV1MasterSports } from '@/hooks/use-v1-api';
import { adminPushCampaignStatusLabel } from '@/lib/admin-labels';
import {
  BOARD_LANES,
  DONE_LANE_STATUSES,
  formFromCampaign,
  formatCampaignTime,
  isKstQuietHour,
  nextKstNineAm,
  type AudienceNames,
  type DoneLaneStatus,
} from '@/lib/push-campaign';
import { AlertBanner } from '@/components/v1-ui/primitives';
import type { PushCampaignDetail, PushCampaignListItem } from '@/types/admin-push-campaign';
import { AdminButton } from '../admin-button';
import { AdminSelect } from '../admin-select';
import { AdminToasts, useAdminToast } from '../admin-toast';
import { BracketInspectorDrawer } from '../bracket-canvas/bracket-inspector-drawer';
import { PushCampaignComposer, type ComposerEditing, type ComposerOutcome } from './push-campaign-composer';
import { PushCampaignDetailPanel } from './push-campaign-detail-panel';
import { PushCampaignLane } from './push-campaign-lane';
import { PushCampaignLegacyDetail } from './push-campaign-legacy-detail';
import { SegmentedChoice } from './push-campaign-segmented';

type ScopeChoice = 'all' | PushCampaignScope;

type Panel =
  | { kind: 'detail'; source: 'campaign' | 'legacy'; id: string }
  | { kind: 'compose'; editing: ComposerEditing | null; key: number };

/** Re-reads the clock once a minute so the night banner and "tonight" labels follow the real time without a refresh. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function useAudienceNames(): AudienceNames {
  const sports = useV1MasterSports();
  const regions = useV1MasterRegions();
  return useMemo(
    () => ({
      sports: new Map((sports.data ?? []).map((sport) => [sport.id, sport.name])),
      regions: new Map((regions.data ?? []).map((region) => [region.id, region.name])),
    }),
    [sports.data, regions.data],
  );
}

export interface PushCampaignBoardProps {
  /** Only owner and ops write; support gets the same board without the compose button. */
  canWrite: boolean;
  isOwner: boolean;
}

export function PushCampaignBoard({ canWrite, isOwner }: PushCampaignBoardProps) {
  const now = useNow();
  const names = useAudienceNames();
  const summary = useAdminPushCampaignSummary();
  const { toasts, showToast } = useAdminToast();
  const [scope, setScope] = useState<ScopeChoice>('all');
  const [doneStatus, setDoneStatus] = useState<DoneLaneStatus>('sent');
  const [panel, setPanel] = useState<Panel | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [composeKey, setComposeKey] = useState(0);

  // Which pending cards this admin can approve right now — the server applies the author and ad-owner rules.
  // Every page is loaded so a card past the first page keeps its mark.
  const mine = useAdminPushCampaignList('pending_approval', 'approval');
  const { hasNextPage: moreApprovals, isFetchingNextPage: loadingApprovals, isFetchNextPageError: approvalsFailed, fetchNextPage: loadMoreApprovals } = mine;
  useEffect(() => {
    if (moreApprovals && !loadingApprovals && !approvalsFailed) void loadMoreApprovals();
  }, [moreApprovals, loadingApprovals, approvalsFailed, loadMoreApprovals]);
  const approvalIds = useMemo(() => new Set((mine.data?.pages ?? []).flatMap((page) => page.items.map((item) => item.id))), [mine.data]);

  const counts = summary.data;
  const awaitingMine = counts?.awaitingMyApproval ?? 0;
  const apiScope: PushCampaignScope | undefined = scope === 'all' ? undefined : scope;
  const lanes = scope === 'approval' ? BOARD_LANES.filter((lane) => lane.key === 'pending') : BOARD_LANES;
  const selectedKey = panel?.kind === 'detail' ? `${panel.source}:${panel.id}` : null;
  const quiet = isKstQuietHour(now);

  function laneCount(key: (typeof BOARD_LANES)[number]['key']): string | null {
    if (!counts) return null;
    switch (key) {
      case 'draft': return `${counts.draft}건`;
      case 'pending': return `${counts.pendingApproval}건`;
      case 'scheduled': return `${counts.scheduled + counts.sending}건`;
      case 'done': return doneStatus === 'sent' ? `최근 7일 ${counts.sentLast7Days}건` : null;
    }
  }

  function openCompose(editing: ComposerEditing | null) {
    const key = composeKey + 1;
    setComposeKey(key);
    setPanel({ kind: 'compose', editing, key });
  }

  function editDetail(detail: PushCampaignDetail) {
    openCompose({ id: detail.id, version: detail.version, status: detail.status, form: formFromCampaign(detail) });
  }

  function handleFinished(outcome: ComposerOutcome) {
    const { detail } = outcome;
    if (outcome.kind === 'draft') {
      showToast('초안을 저장했어요.', 'success');
      setPanel(null);
      return;
    }
    if (outcome.kind === 'submitted' && outcome.replayed) {
      setNotice('10분 안에 같은 내용을 보냈어요. 새로 보내지 않고, 먼저 보낸 발송을 열어 드렸어요.');
      setPanel({ kind: 'detail', source: 'campaign', id: detail.id });
      return;
    }
    setNotice(null);
    setPanel(null);
    if (outcome.kind === 'urgent') showToast('긴급 공지를 보냈어요.', 'success');
    else if (detail.status === 'pending_approval') showToast('승인을 요청했어요. 다른 owner·ops 가 승인하면 보내요.', 'success');
    else if (detail.status === 'scheduled') showToast(`${formatCampaignTime(detail.scheduledAt)}에 보내도록 예약했어요.`, 'success');
    else showToast('보내고 있어요.', 'success');
  }

  function openItem(item: PushCampaignListItem) {
    setPanel({ kind: 'detail', source: item.source, id: item.id });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SegmentedChoice
          label="보기"
          value={scope}
          options={[
            { value: 'all', label: '모두' },
            { value: 'created', label: '내가 만든 것' },
            { value: 'approval', label: `내가 승인할 것${awaitingMine > 0 ? ` ${awaitingMine}` : ''}` },
          ]}
          onChange={setScope}
        />
        {canWrite && (
          <AdminButton variant="primary" icon={<Plus size={16} aria-hidden="true" />} onClick={() => openCompose(null)}>
            새 발송
          </AdminButton>
        )}
      </div>

      {quiet && (
        <div className="flex items-start gap-2 rounded-xl bg-[var(--blue50)] px-4 py-3 text-[length:var(--font-size-label)] text-[var(--blue700)]" role="note">
          <Moon size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <p>
            지금은 야간(21시~9시)이에요. 일반 공지는 승인돼도 {formatCampaignTime(nextKstNineAm(now).toISOString())}에 나가요. 광고는 밤에 보낼 수 없고, 긴급 공지는 바로 보낼 수 있어요.
          </p>
        </div>
      )}
      {notice && <AlertBanner message={notice} tone="warning" />}

      <div className={`grid gap-3 ${lanes.length === 1 ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4'}`}>
        {lanes.map((lane) => (
          <PushCampaignLane
            key={lane.key}
            title={lane.key === 'done' ? adminPushCampaignStatusLabel(doneStatus) : lane.title}
            count={laneCount(lane.key)}
            statuses={lane.key === 'done' ? [doneStatus] : lane.statuses}
            scope={apiScope}
            headerExtra={
              lane.key === 'done' ? (
                <AdminSelect
                  ariaLabel="마지막 칸에서 볼 상태"
                  hideLabel
                  value={doneStatus}
                  onChange={(next) => setDoneStatus(next as DoneLaneStatus)}
                  className="min-h-[44px]"
                  options={DONE_LANE_STATUSES.map((status) => ({ value: status, label: adminPushCampaignStatusLabel(status) }))}
                />
              ) : undefined
            }
            approvalIds={approvalIds}
            selectedKey={selectedKey}
            now={now}
            names={names}
            onOpen={openItem}
          />
        ))}
      </div>

      <BracketInspectorDrawer open={panel?.kind === 'detail'} onClose={() => setPanel(null)} ariaLabel="발송 상세">
        {panel?.kind === 'detail' &&
          (panel.source === 'legacy' ? (
            <PushCampaignLegacyDetail id={panel.id} onClose={() => setPanel(null)} />
          ) : (
            <PushCampaignDetailPanel id={panel.id} now={now} names={names} onClose={() => setPanel(null)} onEdit={editDetail} onToast={showToast} />
          ))}
      </BracketInspectorDrawer>

      {panel?.kind === 'compose' && (
        <PushCampaignComposer
          key={panel.key}
          open
          editing={panel.editing}
          isOwner={isOwner}
          adTemplateApproved={counts?.adTemplateApproved ?? false}
          now={now}
          onClose={() => setPanel(null)}
          onFinished={handleFinished}
        />
      )}

      <AdminToasts toasts={toasts} />
    </div>
  );
}
