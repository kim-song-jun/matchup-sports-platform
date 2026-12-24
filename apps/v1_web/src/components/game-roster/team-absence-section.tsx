'use client';

import { useState } from 'react';
import { Button } from '@/components/v1-ui/button';
import { AlertBanner, EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { useV1TeamSchedules } from '@/hooks/use-v1-api';
import { useV1RevokeMemberUnavailability, useV1TeamUpcomingUnavailability, type V1TeamUnavailabilityItem } from '@/hooks/use-v1-game-roster';
import { gameRosterErrorMessageUnlessGated } from '@/lib/game-roster-errors';
import { formatExclusiveEndRangeShort } from '@/lib/date-utils';
import { toKstDateString } from '@/lib/kst-calendar';
import { gameRosterReasonLabel } from '@/lib/v1-status-labels';
import listStyles from '@/app/teams/[id]/match-management/team-match-management.module.css';
import { countSchedules, upcomingScheduleFilters } from './member-unavailability-sheet';

/** 멤버 관리 「결장」 탭 — 결장 중·예정인 멤버와 등록 입구. 본인 결장은 서버가 막아 취소 버튼을 내지 않는다. */
export function TeamAbsenceSection({ teamId, viewerUserId, nameOf, onRegister, onRevoked }: {
  teamId: string;
  viewerUserId: string | null;
  nameOf: (userId: string) => string;
  onRegister: () => void;
  onRevoked: (displayName: string) => void;
}) {
  const absences = useV1TeamUpcomingUnavailability(teamId);
  const schedules = useV1TeamSchedules(teamId, upcomingScheduleFilters(toKstDateString(new Date())));
  const [error, setError] = useState<string | null>(null);
  const items = absences.data?.items ?? [];
  return (
    <section className="tm-member-section" aria-label="결장" style={{ display: 'grid', gap: 12 }}>
      <p className="tm-text-caption" style={{ margin: 0 }}>결장 기간에는 대회·리그, 매치, 팀 활동에서 자동으로 불참이 돼요.</p>
      {error ? <AlertBanner tone="error" message={error} /> : null}
      {absences.isPending ? (
        <div className="tm-review-skeleton" role="status" aria-label="결장 멤버 불러오는 중" style={{ height: 72, borderRadius: 'var(--radius-container)' }} />
      ) : absences.isError ? (
        <ErrorState title="결장 멤버를 불러오지 못했어요" message="잠시 후 다시 시도해 주세요." onRetry={() => void absences.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title="결장 중인 멤버가 없어요" sub="부상이나 여행으로 빠지는 멤버의 기간을 등록해 주세요." />
      ) : (
        <ul className={listStyles.list}>
          {items.map((item) => (
            <AbsenceRow
              key={item.id}
              teamId={teamId}
              item={item}
              name={nameOf(item.userId)}
              affected={countSchedules(schedules.data, { startsAtMs: Date.parse(item.startsAt), endsAtMs: Date.parse(item.endsAt) })}
              canRevoke={item.userId !== viewerUserId}
              onError={setError}
              onRevoked={onRevoked}
            />
          ))}
        </ul>
      )}
      <Button variant="primary" size="lg" block onClick={onRegister}>결장 기간 등록</Button>
    </section>
  );
}

function AbsenceRow({ teamId, item, name, affected, canRevoke, onError, onRevoked }: {
  teamId: string;
  item: V1TeamUnavailabilityItem;
  name: string;
  affected: string | null;
  canRevoke: boolean;
  onError: (message: string | null) => void;
  onRevoked: (displayName: string) => void;
}) {
  const revoke = useV1RevokeMemberUnavailability(teamId, item.userId);
  const now = Date.parse(item.startsAt) <= Date.now();
  const detail = [gameRosterReasonLabel(item.reason), affected ? `${affected} 불참` : null].filter(Boolean).join(' · ');

  async function cancel() {
    onError(null);
    try {
      await revoke.mutateAsync(item.id);
      onRevoked(name);
    } catch (caught) {
      onError(gameRosterErrorMessageUnlessGated(caught, '결장 기간을 취소하지 못했어요. 잠시 후 다시 시도해 주세요.'));
    }
  }

  return (
    <li className={listStyles.row}>
      <div className={listStyles.rowLink}>
        <span className={`${listStyles.rowTitle} tm-text-label`}>{name}</span>
        <span className={listStyles.rowMeta}>
          <span className={`tm-badge tm-badge-sm ${now ? 'tm-badge-orange' : 'tm-badge-grey'}`}>{now ? '결장 중' : '예정'}</span>
          <span className="tm-text-caption">{formatExclusiveEndRangeShort(item.startsAt, item.endsAt) ?? '결장 기간'}</span>
        </span>
        {detail ? <span className="tm-text-caption">{detail}</span> : null}
      </div>
      {canRevoke ? (
        <Button variant="outline" size="sm" loading={revoke.isPending} onClick={() => void cancel()} aria-label={`${name} 결장 취소`} style={{ flex: 'none', minHeight: 44 }}>
          취소
        </Button>
      ) : null}
    </li>
  );
}
