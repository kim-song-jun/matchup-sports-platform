'use client';

import { useId, useRef, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useV1DataSource } from '@/components/providers/v1-data-source';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { AdminButton } from '@/components/admin';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { v1Keys } from '@/lib/query-keys';
import type { V1AdminBracketFixture, V1AdminBracketGroup } from '@/types/api';

type Fixture = V1AdminBracketFixture;

function available(f: Fixture) {
  return f.game?.state === 'SCHEDULED' && !f.game.latestRevision && !f.game.hasLiveRecords && !f.game.hasOnlyCancelledRecords && !f.game.hasOfficialResult && !f.result &&
    !['completed', 'archived', 'cancelled'].includes(f.status);
}

function assignment(f: Fixture) {
  return [f.homeRegistrationId, f.awayRegistrationId, f.homeSlotId, f.awaySlotId].join('|');
}

export function GroupFixtureTeamSwap({ tournamentId, groups, fixtures, teamNames, showToast, fixtureId, onSwapped, onPendingChange, disabled = false }: {
  tournamentId: string; groups: readonly V1AdminBracketGroup[]; fixtures: readonly Fixture[]; teamNames: (fixture: Fixture) => string;
  showToast: (message: string, variant: 'success' | 'error') => void;
  /** 경기 상세에서는 현재 경기를 첫 번째 경기로 고정한다. */
  fixtureId?: string;
  onSwapped?: () => void;
  onPendingChange?: (pending: boolean) => void;
  disabled?: boolean;
}) {
  const { v1Post } = useV1DataSource();
  const { confirm, ConfirmModal } = useConfirm();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState<Fixture | null>(null);
  const [saving, setSaving] = useState(false);
  const choosing = useRef(false);
  const id = useId();
  const current = fixtureId ? fixtures.find(f => f.id === fixtureId) : undefined;
  const groupRows = groups.filter(g => g.phase === 'group' && (!fixtureId || g.id === current?.groupId));
  if (!groupRows.length) return null;
  const eligibleGroups = groupRows.filter(g => fixtures.filter(f => f.groupId === g.id && available(f)).length >= 2);
  const selected = current ?? first;
  const blockedReason = fixtureId && !current ? '경기 정보를 다시 불러와 주세요.'
    : current && !available(current) ? '시작됐거나 결과·기록이 있는 경기는 교환할 수 없어요.'
    : !eligibleGroups.length ? '같은 조에 시작 전이고 결과·기록이 없는 경기가 두 개 이상 있어야 교환할 수 있어요.'
    : null;
  const stageManaged = groupRows.some(g => g.bracketTrack?.startsWith('stage:'));

  async function choose(second: Fixture) {
    if (disabled || blockedReason || choosing.current) return;
    if (!selected) { setFirst(second); return; }
    if (selected.id === second.id) { if (!current) setFirst(null); return; }
    if (saving || selected.groupId !== second.groupId) return;
    choosing.current = true;
    const preview = (target: Fixture, source: Fixture) =>
      target.fixtureNumber + '번 경기: ' + teamNames(target) + ' → ' + teamNames(source);
    const confirmed = await confirm({ title: '두 경기의 팀 조합을 교환할까요?', confirmLabel: '팀 조합 교환하기',
      message: [preview(selected, second), preview(second, selected), '두 경기의 홈·원정 팀 조합 전체를 맞바꿔요. 경기 번호, 시간, 구장은 유지돼요.'].join('\n') });
    if (!confirmed) { choosing.current = false; return; }
    setSaving(true);
    onPendingChange?.(true);
    let swapped = false;
    try {
      await v1Post('/admin/tournaments/' + tournamentId + '/group-fixture-team-swap', {
        firstFixtureId: selected.id, secondFixtureId: second.id,
        firstAssignment: assignment(selected), secondAssignment: assignment(second),
      });
      swapped = true;
      showToast('두 경기의 팀 조합을 교환했어요.', 'success');
    } catch (error) {
      showToast(extractOperatorErrorMessage(error, '팀 조합을 교환하지 못했어요.'), 'error');
    } finally {
      setFirst(null);
      try {
        await Promise.all([v1Keys.adminTournamentBracket(tournamentId), v1Keys.tournament(tournamentId),
          v1Keys.adminTournament(tournamentId)].map(queryKey => client.invalidateQueries({ queryKey }, { throwOnError: true })));
      } catch (error) {
        showToast(extractOperatorErrorMessage(error, '최신 대진 정보를 불러오지 못했어요. 다시 불러와 주세요.'), 'error');
      } finally {
        setSaving(false);
        choosing.current = false;
        onPendingChange?.(false);
      }
      if (swapped) { setOpen(false); onSwapped?.(); }
    }
  }

  return <section className="flex min-w-0 flex-col gap-2" aria-label="조별 팀 변경·교환">
    {ConfirmModal}
    <AdminButton variant={open ? 'primary' : 'secondary'} className="self-start" aria-expanded={open} aria-controls={open ? `${id}-choices` : undefined}
      aria-describedby={`${id}-hint`} disabled={saving || disabled || blockedReason !== null}
      onClick={() => { setOpen(!open); setFirst(null); }}>팀 조합 교환</AdminButton>
    <p id={`${id}-hint`} className="tm-text-caption text-[var(--text-muted)]">{blockedReason ?? '같은 조의 두 경기에서 홈·원정 팀 조합 전체를 맞바꿔요.'}</p>
    {stageManaged ? <p className="tm-text-caption text-[var(--text-muted)]">개별 참가팀은 「팀 채우기 → 단계·진출팀 관리」에서 변경해 주세요. 자리 변경은 연결된 경기들에 함께 반영돼요.</p> : current && (current.homeSlotId || current.awaySlotId) ? <p className="tm-text-caption text-[var(--text-muted)]">다른 자리에 배정된 팀과 경기 조합을 바꾸려면 팀 조합 교환을 이용해 주세요. 팀 자리 변경은 연결된 경기들에 함께 반영돼요.</p> : null}
    {open && !blockedReason && <div id={`${id}-choices`} className="grid gap-3">
      <p role="status">{selected ? '팀 조합을 교환할 다른 경기를 선택해 주세요.' : '팀 조합을 옮길 경기를 선택해 주세요.'}</p>
      {eligibleGroups.filter(group => !selected || selected.groupId === group.id).map(group =>
        <fieldset key={group.id} className="grid gap-2 sm:grid-cols-2">
          <legend className="tm-text-label">{group.name}</legend>
          {fixtures.filter(f => f.groupId === group.id && available(f) && (!current || f.id !== current.id)).map(f =>
            <AdminButton type="button" key={f.id} variant="secondary" aria-pressed={selected?.id === f.id} disabled={saving || disabled}
              className="justify-between" onClick={() => void choose(f)}>
              <span>{f.fixtureNumber}번 경기 · {teamNames(f)}</span>
              {selected && selected.id !== f.id && <ArrowLeftRight size={16} aria-label="교환" />}
            </AdminButton>)}
        </fieldset>)}
    </div>}
  </section>;
}
