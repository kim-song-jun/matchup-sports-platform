'use client';
import { useState } from 'react';
import { useAddStagePoolFixture, useStagePlan } from '@/hooks/use-stage-plan';
import type { StagePlanView, StagePoolView } from '@/types/stage-plan';
import type { V1AdminBracketFixture } from '@/types/api';
import { AdminButton } from '@/components/admin';
import { AlertBanner } from '@/components/v1-ui/primitives';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { stageControl } from './stage-plan-editor';

const ROUND_PRESETS = ['동점 결정전', '순위 결정전', '플레이오프'] as const;

export function StageFixtureRepair({ tournamentId, view, pool, fixtures }: { tournamentId: string; view: StagePlanView; pool: StagePoolView; fixtures: V1AdminBracketFixture[] }) {
  const api = useStagePlan(tournamentId);
  const addFixture = useAddStagePoolFixture(tournamentId);
  const [selection, setSelection] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [customRound, setCustomRound] = useState('동점 결정전');
  const [homeId, setHomeId] = useState('');
  const [awayId, setAwayId] = useState('');
  const [excludeFromStandings, setExcludeFromStandings] = useState(pool.format === 'league');
  const [addReason, setAddReason] = useState('');
  const [addError, setAddError] = useState('');
  const [addSaved, setAddSaved] = useState(false);
  const { confirm, ConfirmModal } = useConfirm();

  const choices = fixtures.filter(fixture => pool.fixtureIds.includes(fixture.id)).flatMap(fixture => {
    const replay = fixture.status === 'cancelled' || fixture.game?.state === 'CANCELLED' || fixture.game?.latestRevision?.state === 'VOID';
    const removable = fixture.game?.state === 'SCHEDULED' && !fixture.game.hasLiveRecords && !fixture.game.hasOnlyCancelledRecords && !fixture.game.hasOfficialResult && !fixture.game.latestRevision;
    return replay || removable ? [{ value: `${replay ? 'replay' : 'remove'}:${fixture.id}`, label: `${fixture.fixtureNumber}경기 · ${fixture.homeTeamName} vs ${fixture.awayTeamName} · ${replay ? '재경기 만들기' : '미시작 경기 삭제'}` }] : [];
  });
  (pool.removedFixtures ?? []).forEach(fixture => choices.push({ value: `restore:${fixture.id}`, label: `${fixture.fixtureNumber}경기 · ${fixture.round} · 삭제한 경기 복원` }));

  const poolTeamIds = new Set((pool.registrationIds ?? []).filter((id): id is string => Boolean(id)));
  const orderedRegistrations = [...(view.registrations ?? [])].sort((a, b) => {
    const aInPool = poolTeamIds.has(a.id) ? 0 : 1;
    const bInPool = poolTeamIds.has(b.id) ? 0 : 1;
    return aInPool - bInPool || a.team.name.localeCompare(b.team.name, 'ko');
  });

  async function save() {
    if (!selection || !reason.trim() || !await confirm({ title: '경기 구성을 변경할까요?', message: '이전 기록은 보관해요. 복원한 경기의 일정·장소는 다시 확인해 주세요. 빠진 경기가 있으면 다음 단계로 자동 진출하지 않아요.', confirmLabel: '경기 변경 적용' })) return;
    const [action, fixtureId] = selection.split(':');
    try { setError(''); await api.repair.mutateAsync({ expectedRevision: view.revision, fixtureId, action: action as 'remove' | 'restore' | 'replay', reason }); setSelection(''); setReason(''); } catch (cause) { setError(extractOperatorErrorMessage(cause, '경기를 변경하지 못했어요.')); }
  }

  async function submitAddFixture() {
    const trimmedRound = customRound.trim();
    if (!trimmedRound) return;
    if (homeId && awayId && homeId === awayId) {
      setAddError('홈 팀과 원정 팀은 서로 다르게 선택해 주세요.');
      return;
    }
    try {
      setAddError('');
      setAddSaved(false);
      await addFixture.mutateAsync({
        expectedRevision: view.revision,
        poolKey: pool.key,
        round: trimmedRound,
        homeRegistrationId: homeId || null,
        awayRegistrationId: awayId || null,
        excludeFromStandings,
        ...(addReason.trim() ? { reason: addReason.trim() } : {}),
      });
      setHomeId('');
      setAwayId('');
      setAddReason('');
      setAddSaved(true);
    } catch (cause) {
      setAddError(extractOperatorErrorMessage(cause, '추가 경기를 만들지 못했어요.'));
    }
  }

  return (
    <div className="space-y-3">
      <details className="space-y-3">
        <summary className="min-h-11 cursor-pointer py-3 tm-text-label">미시작 경기 삭제·복원 / 취소·무효 재경기</summary>
        <p className="tm-text-caption">진행·공식 결과가 있는 경기는 삭제할 수 없어요. 누락 경기는 복원한 뒤 진행해야 편성을 완료할 수 있어요.</p>
        <label className="block tm-text-label">변경할 경기<select className={stageControl} value={selection} onChange={event => setSelection(event.target.value)}><option value="">{choices.length ? '경기와 작업 선택' : '변경 가능한 경기가 없어요'}</option>{choices.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}</select></label>
        <label className="block tm-text-label">경기 변경 사유<textarea className={stageControl} value={reason} maxLength={500} onChange={event => setReason(event.target.value)} /></label>
        {error && <AlertBanner tone="error" message={error} />}
        <AdminButton variant="secondary" disabled={!selection || !reason.trim() || api.repair.isPending} onClick={() => void save()}>경기 변경 적용</AdminButton>
      </details>

      <details className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-4 py-1">
        <summary className="min-h-11 cursor-pointer py-3 tm-text-label font-semibold">동점 결정전 · 추가 경기 만들기</summary>
        <div className="space-y-3 pb-3">
          <p className="tm-text-caption text-[var(--text-muted)]">
            동점 순위를 가리기 위한 결정전이나 특별 추가 경기를 이 편성에 만들어요. 팀을 비워 두면 미정(TBD) 경기로 생성돼요.
          </p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="추가 경기 라운드 빠른 선택">
            {ROUND_PRESETS.map(preset => (
              <AdminButton
                key={preset}
                type="button"
                variant={customRound === preset ? 'accent' : 'secondary'}
                size="sm"
                onClick={() => {
                  setCustomRound(preset);
                  setAddSaved(false);
                  if (preset === '동점 결정전') setExcludeFromStandings(true);
                }}
              >
                {preset}
              </AdminButton>
            ))}
          </div>
          <label className="block tm-text-label">
            추가 경기 라운드
            <input
              className={stageControl}
              value={customRound}
              maxLength={60}
              disabled={addFixture.isPending}
              onChange={event => {
                setCustomRound(event.target.value);
                setAddSaved(false);
              }}
              placeholder="예: 동점 결정전"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block tm-text-label">
              홈 팀 (선택)
              <select
                className={stageControl}
                value={homeId}
                disabled={addFixture.isPending}
                onChange={event => {
                  setHomeId(event.target.value);
                  setAddError('');
                  setAddSaved(false);
                }}
              >
                <option value="">미정 (TBD)</option>
                {orderedRegistrations.map(reg => (
                  <option key={reg.id} value={reg.id} disabled={Boolean(awayId && awayId === reg.id)}>
                    {reg.team.name}{poolTeamIds.has(reg.id) ? ' · 이 편성 참가' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="block tm-text-label">
              원정 팀 (선택)
              <select
                className={stageControl}
                value={awayId}
                disabled={addFixture.isPending}
                onChange={event => {
                  setAwayId(event.target.value);
                  setAddError('');
                  setAddSaved(false);
                }}
              >
                <option value="">미정 (TBD)</option>
                {orderedRegistrations.map(reg => (
                  <option key={reg.id} value={reg.id} disabled={Boolean(homeId && homeId === reg.id)}>
                    {reg.team.name}{poolTeamIds.has(reg.id) ? ' · 이 편성 참가' : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex min-h-11 items-center gap-2 tm-text-label">
            <input
              type="checkbox"
              checked={excludeFromStandings}
              disabled={addFixture.isPending}
              onChange={event => setExcludeFromStandings(event.target.checked)}
            />
            조별 순위표 승점 집계에서 제외 (동점 결정전 권장)
          </label>
          <label className="block tm-text-label">
            추가 경기 사유 (선택)
            <input
              className={stageControl}
              value={addReason}
              maxLength={500}
              disabled={addFixture.isPending}
              onChange={event => setAddReason(event.target.value)}
              placeholder="예: A조 2위 동점 결정전"
            />
          </label>
          {addError && <AlertBanner tone="error" message={addError} />}
          {addSaved && <p role="status" className="tm-text-caption font-semibold text-[var(--blue700)]">추가 경기를 만들었어요.</p>}
          <AdminButton
            type="button"
            variant="secondary"
            disabled={!customRound.trim() || addFixture.isPending}
            onClick={() => void submitAddFixture()}
          >
            {addFixture.isPending ? '만드는 중…' : '추가 경기 만들기'}
          </AdminButton>
        </div>
      </details>
      {ConfirmModal}
    </div>
  );
}
