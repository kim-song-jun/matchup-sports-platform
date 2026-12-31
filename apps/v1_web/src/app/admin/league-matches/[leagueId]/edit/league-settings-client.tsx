'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { AdminButton, AdminEmpty, AdminPageSkeleton, AdminToasts } from '@/components/admin';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useUnsavedChangesGuard } from '@/components/v1-ui/use-unsaved-changes-guard';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useLeagueSettings, useUpdateLeagueSettings } from '@/hooks/use-league-settings';
import { GenderCategoryField } from '@/components/admin/gender-category-field';
import { ScoreboardDisplayOptionsField, toScoreboardDisplayOptionsDraft } from '@/components/admin/scoreboard-display-options-field';
import { useV1MasterRegions } from '@/hooks/use-v1-api';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { isoToKstDatetimeLocal, kstDatetimeLocalToIso, toKstDateString } from '@/lib/kst-calendar';
import { toDistrictRegionOptions } from '@/lib/v1-regions';
import type { LeagueSettings } from '@/types/league-settings';
import type { V1TournamentGenderCategory } from '@/types/api';
import { useLeagueToast } from '../league-admin-context';
import { LeagueBasicFields, leagueInputClass, leagueLabelClass } from '../../league-basic-fields';
import {
  LeaguePlannedFixtureField,
  LeagueRosterLimitField,
  LeagueTeamCapacityField,
  leagueTeamCapacityError,
  rosterLimitError,
  type RosterLimitValue,
} from '../../league-settings-fields';

function draftOf(data: LeagueSettings) {
  const rosterLimit: RosterLimitValue = {
    unlimited: data.maxPlayers === null,
    minPlayers: String(data.minPlayers ?? 1),
    maxPlayers: data.maxPlayers === null ? '20' : String(data.maxPlayers),
  };
  return { title: data.title, rulesText: data.rulesText, regionId: data.regionId ?? '',
    startsOn: data.startsOn ? toKstDateString(new Date(data.startsOn)) : '',
    endsOn: data.endsOn ? toKstDateString(new Date(data.endsOn)) : '',
    deadline: isoToKstDatetimeLocal(data.registrationDeadlineAt),
    plannedFixtureCount: data.plannedFixtureCount?.toString() ?? '', maxTeams: data.maxTeams?.toString() ?? '',
    rosterLimit,
    // 성별을 받기 전에 만든 리그는 null 이다 — 비워 둔 채 다른 칸도 저장할 수 있어야 한다.
    genderCategory: (data.genderCategory ?? '') as V1TournamentGenderCategory | '',
    scoreboardDisplayOptions: toScoreboardDisplayOptionsDraft(data.scoreboardDisplayOptions),
  };
}
export default function LeagueSettingsClient({ leagueId }: { leagueId: string }) {
  const query = useLeagueSettings(leagueId);
  const [revision, setRevision] = useState(0);
  // 저장하면 폼을 새 스냅샷으로 다시 그리므로 토스트는 폼 밖에 둔다.
  const { hasShellToast, toasts, showToast } = useLeagueToast();
  if (query.isPending) return <AdminPageSkeleton />;
  if (!query.data) return <AdminEmpty title="리그 정보를 불러오지 못했어요"
    description={extractOperatorErrorMessage(query.error, '잠시 후 다시 시도해 주세요.')}
    action={<AdminButton variant="secondary" onClick={() => query.refetch()}>다시 시도</AdminButton>} />;
  return <>
    <SettingsForm key={`${leagueId}:${revision}`} leagueId={leagueId} initial={query.data}
      reload={async () => { const result = await query.refetch(); if (result.error) throw result.error; setRevision(value => value + 1); }}
      onSaved={() => { setRevision(value => value + 1); showToast('리그 정보를 저장했어요.'); }} />
    {!hasShellToast && <AdminToasts toasts={toasts} />}
  </>;
}

function SettingsForm({ leagueId, initial, reload, onSaved }: { leagueId: string; initial: LeagueSettings; reload: () => Promise<void>; onSaved: () => void }) {
  const id = useId();
  const canWrite = useAdminCanWrite();
  const regions = useV1MasterRegions();
  const regionOptions = toDistrictRegionOptions(regions.data ?? []);
  // Keep the exact snapshot/version while dirty so cache updates never clobber a draft;
  // when clean, resync if a sibling card on /edit (#rules) updated the same tournament record.
  const [snapshot, setSnapshot] = useState(initial);
  const [original, setOriginal] = useState(() => draftOf(initial));
  const [draft, setDraft] = useState(original);
  const [error, setError] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const save = useUpdateLeagueSettings(leagueId);
  const lock = useRef(false);
  const { confirm, ConfirmModal } = useConfirm();
  const dirty = JSON.stringify(draft) !== JSON.stringify(original);
  useEffect(() => {
    if (dirty || initial.updatedAt === snapshot.updatedAt) return;
    const next = draftOf(initial);
    setSnapshot(initial);
    setOriginal(next);
    setDraft(next);
  }, [dirty, initial, snapshot.updatedAt]);
  const { UnsavedChangesModal } = useUnsavedChangesGuard(dirty);
  const ended = snapshot.status === 'completed' || snapshot.status === 'cancelled';
  const busy = save.isPending || reloading;
  // 끝난 리그는 이름·설명·지역만 고칠 수 있다. 나머지는 순위·정산 기록의 근거라 잠근다.
  const disabled = !canWrite || busy;
  const lockedDisabled = disabled || ended;
  const change = (key: keyof typeof draft, value: string) => setDraft(current => ({ ...current, [key]: value }));
  const teamCapacityInvalid = leagueTeamCapacityError(draft.maxTeams);
  const rosterLimitInvalid = rosterLimitError(draft.rosterLimit);
  const rosterLimitChanged = JSON.stringify(draft.rosterLimit) !== JSON.stringify(original.rosterLimit);
  const scoreboardOptionsChanged =
    JSON.stringify(draft.scoreboardDisplayOptions) !== JSON.stringify(original.scoreboardDisplayOptions);
  const plannedFixtureCountInvalid = draft.plannedFixtureCount.trim() !== ''
    && !(/^\d+$/.test(draft.plannedFixtureCount.trim())
      && Number(draft.plannedFixtureCount) >= 1
      && Number(draft.plannedFixtureCount) <= 500);
  const hint = !draft.title.trim() ? '리그 이름을 입력해 주세요.'
    : !draft.regionId ? '지역을 선택해 주세요.'
    : !draft.startsOn || !draft.endsOn ? '시작일과 종료일을 입력해 주세요.'
    : draft.endsOn < draft.startsOn ? '종료일은 시작일보다 빠를 수 없어요.'
    : teamCapacityInvalid ? teamCapacityInvalid
    : rosterLimitInvalid ? rosterLimitInvalid
    : plannedFixtureCountInvalid ? '총 경기 수는 1~500 사이로 입력해 주세요.'
    : null;
  const discard = async () => !dirty || await confirm({ title: '수정 내용을 버릴까요?', message: '저장하지 않은 입력이 사라져요.', confirmLabel: '수정 내용 버리기' });
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (disabled || !dirty || hint || lock.current) return;
    lock.current = true;
    setError(null);
    try {
      await save.mutateAsync({ expectedUpdatedAt: snapshot.updatedAt, title: draft.title.trim(), rulesText: draft.rulesText,
        regionId: draft.regionId,
        startsOn: draft.startsOn === original.startsOn && snapshot.startsOn ? snapshot.startsOn : new Date(`${draft.startsOn}T00:00:00.000+09:00`).toISOString(),
        endsOn: draft.endsOn === original.endsOn && snapshot.endsOn ? snapshot.endsOn : new Date(`${draft.endsOn}T23:59:59.999+09:00`).toISOString(),
        registrationDeadlineAt: draft.deadline === original.deadline ? snapshot.registrationDeadlineAt : kstDatetimeLocalToIso(draft.deadline),
        plannedFixtureCount: draft.plannedFixtureCount.trim() === '' ? null : Number(draft.plannedFixtureCount),
        maxTeams: draft.maxTeams.trim() === '' ? null : Number(draft.maxTeams),
        ...(rosterLimitChanged ? {
          minPlayers: draft.rosterLimit.unlimited ? 1 : Number(draft.rosterLimit.minPlayers),
          maxPlayers: draft.rosterLimit.unlimited ? null : Number(draft.rosterLimit.maxPlayers),
        } : {}),
        ...(draft.genderCategory !== '' && draft.genderCategory !== original.genderCategory ? { genderCategory: draft.genderCategory } : {}),
        ...(scoreboardOptionsChanged ? { scoreboardDisplayOptions: draft.scoreboardDisplayOptions } : {}),
      });
      // 저장 응답이 캐시에 들어가 있어 다시 그리면 새 updatedAt 으로 이어서 고칠 수 있다.
      onSaved();
    } catch (cause) { setError(extractOperatorErrorMessage(cause, '리그 정보를 저장하지 못했어요.')); }
    finally { lock.current = false; }
  };
  return <div className="tm-content-enter max-w-5xl">
    {!canWrite && <p role="status">조회 권한으로 접속했어요. 기본 정보를 수정하려면 쓰기 권한이 필요해요.</p>}
    {ended && <p role="status" className="mb-4 tm-text-label text-[var(--text-muted)]">끝났거나 취소된 리그는 이름·설명·지역만 수정할 수 있어요. 기간·신청 마감·총 경기 수·참가팀 정원·명단 인원·성별은 순위와 정산 기록의 근거라서 잠겨 있어요.</p>}
    <form onSubmit={submit} className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start" aria-busy={busy}>
      <div className="space-y-5 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5">
        <LeagueBasicFields
          value={{ ...draft, sportId: snapshot.sportName }}
          onChange={(field, value) => { if (field !== 'sportId') change(field, value); }}
          sports={[{ id: snapshot.sportName, name: snapshot.sportName }]}
          regions={regionOptions}
          sportLocked
          sportHint="리그를 만든 뒤에는 종목을 바꿀 수 없어요."
          disabled={disabled}
          periodDisabled={lockedDisabled}
        />
        <GenderCategoryField value={draft.genderCategory} onChange={value => change('genderCategory', value)} disabled={lockedDisabled}
          hint="바꿔도 이미 올린 명단은 그대로예요." />
        {regions.isError && <p role="alert" className="flex flex-wrap items-center gap-2 text-[length:var(--font-size-caption)] text-[var(--red700)]">지역 목록을 불러오지 못했어요. <AdminButton variant="secondary" size="sm" disabled={busy} onClick={() => regions.refetch()}>지역 다시 불러오기</AdminButton></p>}
        <fieldset disabled={disabled} className="min-w-0 space-y-5" aria-label="운영 안내">
          <div>
            <label className={leagueLabelClass} htmlFor={id + '-rules'}>설명·운영 안내</label>
            <textarea id={id + '-rules'} className={leagueInputClass + ' tm-create-input-multiline'} rows={5} maxLength={10000} value={draft.rulesText} onChange={e => change('rulesText', e.target.value)} />
          </div>
        </fieldset>
      </div>
      <div className="space-y-5 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5">
        <LeaguePlannedFixtureField value={draft.plannedFixtureCount} onChange={value => change('plannedFixtureCount', value)} disabled={lockedDisabled} />
        <p className="tm-text-caption text-[var(--text-muted)]">총 경기 수나 기간을 바꿔도 기존 경기의 수와 일정은 바뀌지 않아요.</p>
        <LeagueTeamCapacityField value={draft.maxTeams} onChange={value => change('maxTeams', value)} disabled={lockedDisabled} />
        <LeagueRosterLimitField
          value={draft.rosterLimit}
          onChange={patch => setDraft(current => ({ ...current, rosterLimit: { ...current.rosterLimit, ...patch } }))}
          disabled={lockedDisabled}
        />
        <fieldset disabled={lockedDisabled} className="min-w-0 space-y-5" aria-label="모집 조건">
          <div>
            <label className={leagueLabelClass} htmlFor={id + '-deadline'}>신청 마감 (한국 시간)</label>
            <input id={id + '-deadline'} className={leagueInputClass} type="datetime-local" max="9999-12-31T23:59" value={draft.deadline} onChange={e => change('deadline', e.target.value)} />
            <p className="mt-1 tm-text-caption text-[var(--text-muted)]">비워 두면 마감 시각 없이 「접수 마감하기」를 누를 때까지 신청을 받아요.</p>
          </div>
        </fieldset>
      </div>
      <div className="lg:col-span-2 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5">
        <ScoreboardDisplayOptionsField
          value={draft.scoreboardDisplayOptions}
          onChange={(next) => setDraft(current => ({ ...current, scoreboardDisplayOptions: next }))}
          disabled={disabled}
          hint="리그 진행 중이나 끝난 뒤에도 언제든 바꿀 수 있어요."
        />
      </div>
      {hint && <p role="status" className="lg:col-span-2 tm-text-label text-[var(--text-muted)]">{hint}</p>}
      {error && <p role="alert" className="lg:col-span-2 tm-text-label text-[var(--red700)]">{error}</p>}
      <div
        className={
          dirty
            ? 'lg:col-span-2 sticky bottom-4 z-[var(--z-raised)] flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)]/95 p-4 backdrop-blur-sm'
            : 'lg:col-span-2 flex flex-wrap items-center justify-end gap-2'
        }
      >
        {dirty ? (
          <p role="status" className="mr-auto text-[length:var(--font-size-caption)] font-medium text-[var(--blue700)]">
            저장하지 않은 변경사항이 있어요.
          </p>
        ) : null}
        <AdminButton
          variant="secondary"
          type="button"
          className="w-full sm:w-auto"
          disabled={busy}
          onClick={async () => {
            if (!(await discard())) return;
            setReloading(true); setError(null);
            try { await reload(); } catch (cause) { setError(extractOperatorErrorMessage(cause, '최신 정보를 불러오지 못했어요.')); }
            finally { setReloading(false); }
          }}
        >
          최신 정보 다시 불러오기
        </AdminButton>
        <AdminButton
          variant="primary"
          type="submit"
          className="w-full sm:w-auto"
          disabled={disabled || !dirty || !!hint}
        >
          {save.isPending ? '저장 중…' : '변경사항 저장'}
        </AdminButton>
      </div>
    </form>
    {ConfirmModal}
    {UnsavedChangesModal}
  </div>;
}
