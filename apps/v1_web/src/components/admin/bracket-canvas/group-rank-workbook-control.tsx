'use client';
import { BracketSwapPicker } from './bracket-swap-picker';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useV1DataSource } from '@/components/providers/v1-data-source';
import { AdminButton, AdminToolDisclosure } from '@/components/admin';
import { invalidateStagePlanRelatedQueries } from '@/hooks/use-stage-plan';
import type { V1AdminTournamentBracket } from '@/types/api';
import type { rankChanges } from '@/lib/competition-workbook';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { WorkbookFileButtons } from './workbook-file-buttons';

export function GroupRankWorkbookControl({ id, bracket, canWrite }: { id: string; bracket: V1AdminTournamentBracket; canWrite: boolean }) {
  const client = useQueryClient(), { v1Put } = useV1DataSource();
  const [changes,setChanges] = useState<ReturnType<typeof rankChanges>>([]), [busy,setBusy] = useState(false), [message,setMessage] = useState('');
  const seats = bracket.slots.flatMap(s => {
    if (s.kind !== 'GROUP_RANK' || !s.sourceGroupId || s.registrationId) return [];
    const f = bracket.fixtures.find(f => f.homeSlotId === s.id || f.awaySlotId === s.id);
    if (!f || f.game?.state !== 'SCHEDULED') return [];
    return [{ slotId: s.id, game: (f.displayTitle || f.fixtureNumber + '경기') + (f.homeSlotId === s.id ? ' 홈' : ' 원정'), groupId: s.sourceGroupId, rank: s.position }];
  });
  if (!seats.length) return null;
  const label = (key: string) => bracket.groups.find(g => g.id === key)?.name ?? key;
  async function save() {
    if (!canWrite || busy || !changes.length) return;
    setBusy(true);
    try {
      await v1Put('/admin/tournaments/' + encodeURIComponent(id) + '/bracket/workbook/group-ranks', { changes });
      setChanges([]); await invalidateStagePlanRelatedQueries(client,id); setMessage('진출권 자리를 반영했어요.');
    } catch (e) { setMessage(extractOperatorErrorMessage(e,'진출권을 변경하지 못했어요.')); }
    finally { setBusy(false); }
  }
  return (
    <AdminToolDisclosure itemKey="excel-group-ranks" title="조별 진출권 엑셀" description="배정 전 진출 자리를 직접 교환하거나 엑셀로 바꿔요." groupLabel="엑셀" order={12} dirty={changes.length > 0} pending={busy}>
      {canWrite && <BracketSwapPicker title="진출 자리 교환" disabled={busy || changes.length > 0}
        options={seats.map(seat => ({ id: seat.slotId, label: seat.game + ' · ' + label(seat.groupId) + ' ' + seat.rank + '위' }))}
        onSwap={(left, right) => {
          const pair = seats.filter(seat => seat.slotId === left || seat.slotId === right);
          setMessage('');
          setChanges(pair.map((seat, index) => ({
            slotId: seat.slotId, expectedGroupId: seat.groupId, expectedRank: seat.rank,
            groupId: pair[1 - index].groupId, rank: pair[1 - index].rank,
          })));
        }} />}
      <WorkbookFileButtons name="조별 진출권" disabled={busy || changes.length > 0} write={async () => (await import('@/lib/competition-workbook')).rankWorkbook(id,seats,bracket.groups.filter(g => g.phase === 'group'))}
        read={canWrite ? async book => { setChanges([]); setMessage(''); const next = (await import('@/lib/competition-workbook')).rankChanges(book,id,seats); setChanges(next); if (!next.length) setMessage('변경된 자리가 없어요.'); } : undefined} />
      {changes.length > 0 && <><ul>{changes.map(c => <li key={c.slotId}>{seats.find(s => s.slotId === c.slotId)?.game} · {label(c.expectedGroupId)} {c.expectedRank}위 → {label(c.groupId)} {c.rank}위</li>)}</ul><AdminButton disabled={!canWrite || busy} onClick={() => void save()}>진출권 반영</AdminButton><AdminButton variant="secondary" disabled={busy} onClick={() => setChanges([])}>취소</AdminButton></>}
      <p role="status">{message}</p>
    </AdminToolDisclosure>
  );
}
