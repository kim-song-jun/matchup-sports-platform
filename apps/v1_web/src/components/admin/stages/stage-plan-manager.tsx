'use client';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useStagePlan } from '@/hooks/use-stage-plan';
import { useV1AdminBracket } from '@/hooks/admin/use-v1-admin-tournaments';
import { AdminButton, AdminStatusPill, useAdminPageActionItems } from '@/components/admin';
import { ScopedLink } from '@/components/providers/navigation-scope';
import { AlertBanner, ErrorState, SectionTitle } from '@/components/v1-ui/primitives';
import { ACTION_MENU_DESKTOP_QUERY } from '@/components/v1-ui/action-menu';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useMediaQuery } from '@/hooks/use-media-query';
import { stageOriginRankLabel, stagePlanCounts } from '@/lib/stage-plan';
import { poolNeedsTieDecision } from '@/lib/stage-ties';
import { resolveTournamentLiveBase } from '@/lib/tournament-live-routes';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { StagePlanView, StagePoolView } from '@/types/stage-plan';
import { stageControl } from './stage-plan-editor';
import { StagePeriodSettings } from './stage-period-settings';
import { StageStructureEditor } from './stage-structure-editor';
import { StageFixtureRepair } from './stage-fixture-repair';
import { StageSixTeamControl } from './stage-six-team-control';
import { SegmentedTabs } from '@/components/v1-ui/segmented-tabs';
type PoolLabels = { name: string; stageName: string; rankStart: string };
type ConfirmedDecision = { reason: string; override: boolean };
type PoolDraft = PoolLabels & { ids: string[]; reason: string; override: boolean; basis: string; labels: PoolLabels; confirmed: ConfirmedDecision };
const assignmentBasis = (pool: StagePoolView) => JSON.stringify([pool.sourceVersion, pool.registrationIds, pool.assigned, pool.stale]);
const serverIds = (pool: StagePoolView) => Array.from({ length: pool.capacity }, (_, i) => pool.registrationIds[i] ?? '');
const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);
function poolReadiness(pool: StagePoolView): { status: string; label: string } {
  if (pool.stale) return { status: 'result_change_requested', label: '변경 확인' };
  if (poolNeedsTieDecision(pool)) return { status: 'result_not_entered', label: '동률' };
  if (pool.assigned) return { status: 'confirmed', label: '확정' };
  const unassignedCount = Math.max(0, pool.capacity - pool.registrationIds.filter(Boolean).length);
  return { status: 'result_draft', label: `미배정 ${unassignedCount}` };
}
/** `initialPoolKey` opens that pool with its decision fields scrolled to the top (tie entry links). Bump `initialPoolRequestId` to re-apply the same key. */
export function StagePlanManager({ tournamentId, canWrite, canOverride = false, compactNavigation = false, settingsPanel = false, tournamentStatus, initialPoolKey, initialPoolRequestId = 0, onSaved, onNotify }: { tournamentId: string; canWrite: boolean; canOverride?: boolean; compactNavigation?: boolean; /** On a phone (<768px) the reload action moves into the screen's settings panel and the operations-board link, which the header already has, is dropped. */ settingsPanel?: boolean; tournamentStatus?: string; initialPoolKey?: string; initialPoolRequestId?: number; onSaved?: () => void; onNotify?: (message: string, variant?: 'success' | 'error') => void }) {
  // Written before the shared cache updates, so the render that shows the new server state already knows it is ours.
  const ownResult = useRef<StagePlanView | null>(null);
  const api = useStagePlan(tournamentId, { onResult: result => { ownResult.current = result; } }), bracket = useV1AdminBracket(tournamentId);
  const { confirm, ConfirmModal } = useConfirm();
  const [key, setKey] = useState(initialPoolKey ?? ''), [error, setError] = useState('');
  const [focusPoolKey, setFocusPoolKey] = useState(initialPoolKey);
  const [panel, setPanel] = useState('teams');
  const initializedPanel = useRef(false);
  const drafts = useRef<Record<string, PoolDraft>>({});
  const [editorEpoch, setEditorEpoch] = useState(0);
  const pathname = usePathname();
  const operationsHref = `${resolveTournamentLiveBase(pathname, tournamentId)}/operations`;
  const editable = canWrite && tournamentStatus !== 'completed' && tournamentStatus !== 'cancelled';
  const view = api.view.data;
  const wideLayout = useMediaQuery(ACTION_MENU_DESKTOP_QUERY);
  const phonePanel = settingsPanel && !wideLayout;
  useAdminPageActionItems(
    'stage-plan-manager',
    phonePanel
      ? [{ key: 'stage-reload', label: '최신 구성 불러오기', description: '저장하지 않은 입력은 최신 내용으로 바뀌어요.', groupLabel: '대진 구성', onSelect: () => void reload() }]
      : [],
    20,
  );
  useEffect(() => {
    if (!view || initializedPanel.current) return;
    initializedPanel.current = true;
    if (compactNavigation && editable && !initialPoolKey && !view.pools.some((p) => p.generated)) {
      setPanel('structure');
    }
  }, [view, compactNavigation, editable, initialPoolKey]);
  // The inline workspace stays mounted, so a later tie link or 「단계·편성 편집」 only changes this prop.
  // Each open action is a new request, so the same key opened again (after moving to another pool/panel) still applies.
  const appliedInitialPool = useRef(`${initialPoolRequestId}:${initialPoolKey ?? ''}`);
  useEffect(() => {
    const request = `${initialPoolRequestId}:${initialPoolKey ?? ''}`;
    if (request === appliedInitialPool.current) return;
    appliedInitialPool.current = request;
    if (!initialPoolKey) return;
    setKey(initialPoolKey);
    setFocusPoolKey(initialPoolKey);
    setPanel('teams');
  }, [initialPoolKey, initialPoolRequestId]);
  if (!view) return api.view.isError ? <ErrorState message={extractOperatorErrorMessage(api.view.error, '단계 구성을 불러오지 못했어요.')} onRetry={() => void api.view.refetch()} /> : <p role="status">단계 구성을 불러오고 있어요.</p>;
  const pool = view.pools.find(p => p.key === key) ?? view.pools[0];
  const counts = stagePlanCounts(view.config);
  const hasGenerated = view.pools.some(p => p.generated);
  // A pool still waiting on a tie decision opens with its decision fields in view, the same as the tie entry links.
  function selectPool(next: string) {
    setKey(next);
    const target = view?.pools.find(p => p.key === next);
    setFocusPoolKey(target && poolNeedsTieDecision(target) ? next : undefined);
  }
  async function reload() {
    if (!await confirm({ title: '최신 구성으로 다시 불러올까요?', message: '저장하지 않은 입력은 최신 서버 내용으로 바뀌어요.', confirmLabel: '다시 불러오기' })) return;
    const result = await api.view.refetch();
    if (!result.isError) { drafts.current = {}; setEditorEpoch(epoch => epoch + 1); }
  }
  async function generate() {
    if (!view || !await confirm({ title: '단계별 대진을 생성할까요?', message: `${counts.fixtures}경기를 참가팀 미정 상태로 만들어요. 참가팀과 경기 일정은 별도로 설정하고, 시작 전 편성은 구성 수정에서 변경할 수 있어요.`, confirmLabel: '대진 생성' })) return;
    try { setError(''); await api.generate.mutateAsync({ expectedRevision: view.revision }); onNotify?.('단계별 대진을 생성했어요.', 'success'); onSaved?.(); } catch (e) { setError(extractOperatorErrorMessage(e, '대진을 생성하지 못했어요.')); }
  }
  async function randomize() {
    const partial = view && view.registrations.length < counts.teams;
    const message = partial
      ? `현재 확정된 ${view.registrations.length}팀을 첫 단계 조·편성에 균형 있게 나눠 넣고 나머지 자리는 미정 초안으로 남겨요. 시작한 경기가 있으면 변경할 수 없어요.`
      : '확정된 전체 참가팀을 첫 단계의 각 편성에 나눠 넣어요. 시작한 경기가 있으면 변경할 수 없어요.';
    if (!view || !await confirm({ title: '첫 단계 참가팀을 무작위로 배정할까요?', message, confirmLabel: '무작위 배정' })) return;
    try { setError(''); await api.randomize.mutateAsync({ expectedRevision: view.revision }); onNotify?.('첫 단계 참가팀을 무작위로 배정했어요.', 'success'); onSaved?.(); } catch (e) { setError(extractOperatorErrorMessage(e, '무작위 배정에 실패했어요.')); }
  }
  async function setAutomation(enabled: boolean) {
    if (!view || !await confirm({ title: enabled ? '공식 순위 자동 진출을 켤까요?' : '자동 진출을 끌까요?', message: '공식 순위가 한 팀으로 결정되고 미배정인 다음 편성만 자동 확정해요. 기존 배정과 초안·시작한 경기는 보존해요.', confirmLabel: enabled ? '자동 진출 켜기' : '자동 진출 끄기' })) return;
    try { setError(''); await api.automation.mutateAsync({ expectedRevision: view.revision, enabled }); onNotify?.(enabled ? '공식 순위 자동 진출을 켰어요.' : '공식 순위 자동 진출을 껐어요.', 'success'); onSaved?.(); } catch (e) { setError(extractOperatorErrorMessage(e, '자동 진출 설정에 실패했어요.')); }
  }
  return <div className="space-y-5">
    {!compactNavigation && <SectionTitle title="단계별 대진 관리" />}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="tm-text-label text-[var(--text-body)]">
        <strong className="font-bold text-[var(--text-strong)]">{counts.teams}팀 · {view.config.stages.length}단계 · {counts.fixtures}경기</strong>
        {' '}· 풀리그 승점은 편성마다 새로 시작해요.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {editable && !hasGenerated && <AdminButton variant="primary" size="sm" disabled={api.generate.isPending || api.view.isError} onClick={() => void generate()}>{api.generate.isPending ? '생성 중…' : '단계별 대진 생성'}</AdminButton>}
        {!phonePanel && <AdminButton variant="secondary" size="sm" onClick={() => void reload()}>최신 구성 불러오기</AdminButton>}
        {!phonePanel && (
          <ScopedLink
            href={operationsHref}
            className="tm-tap-44 inline-flex h-[36px] items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)] transition-colors hover:bg-[var(--surface-soft)]"
          >
            경기 운영 보드
          </ScopedLink>
        )}
      </div>
    </div>
    {error && <AlertBanner tone="error" message={error} />}
    {api.view.isError && <AlertBanner tone="warning" message="최신 정보를 불러오지 못했어요. 새로 불러온 뒤 진행해 주세요." />}
    {compactNavigation && <SegmentedTabs ariaLabel="단계 관리 항목" role="tablist" items={[{ id: 'teams', label: '참가팀 배정' }, { id: 'settings', label: '경기 설정' }, ...(editable ? [{ id: 'structure', label: '구성 수정' }] : [])]} activeId={panel} onSelect={setPanel} />}
    <div hidden={compactNavigation && panel !== 'teams'} className="space-y-4">
    <div className="flex flex-wrap gap-2">
      {editable && <AdminButton variant="secondary" size="sm" disabled={api.automation?.isPending || api.view.isError} onClick={() => void setAutomation(!view.config.autoAdvance)}>공식 순위 자동 진출: {view.config.autoAdvance ? '켜짐' : '꺼짐'}</AdminButton>}
      {editable && hasGenerated && <AdminButton variant="secondary" size="sm" disabled={api.randomize?.isPending || view.pools.some(p => p.stageIndex === 0 && p.started) || view.registrations.length === 0 || view.registrations.length > counts.teams} onClick={() => void randomize()}>첫 단계 무작위 배정</AdminButton>}
    </div>
    {view.pools.length > 1 ? (
      <div className="space-y-2.5">
        <div className="flex flex-wrap gap-2" role="group" aria-label="편성 준비 상태">
          {view.pools.map((p) => {
            const readiness = poolReadiness(p);
            const selected = pool?.key === p.key;
            return (
              <button
                key={p.key}
                type="button"
                data-stage-nav=""
                aria-pressed={selected}
                onClick={() => selectPool(p.key)}
                className={`tm-tap-44 inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-3 py-1.5 text-[length:var(--font-size-caption)] font-semibold transition-colors ${
                  selected
                    ? 'border-[var(--blue500)] bg-[var(--blue50)] text-[var(--blue700)]'
                    : 'border-[var(--border)] bg-[var(--card-surface)] text-[var(--text-body)] hover:bg-[var(--surface-soft)]'
                }`}
              >
                <span>{p.name}</span>
                <AdminStatusPill status={readiness.status} label={readiness.label} />
              </button>
            );
          })}
        </div>
        <label className="block tm-text-label">관리할 편성<select data-stage-nav="" className={stageControl} value={pool?.key ?? ''} onChange={e => selectPool(e.target.value)}>{view.config.stages.map(s => <optgroup key={s.key} label={s.name}>{s.pools.map(p => <option key={p.key} value={p.key}>{p.name} · {p.format === 'league' ? '풀리그' : '토너먼트'}</option>)}</optgroup>)}</select></label>
      </div>
    ) : pool ? (
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="편성 준비 상태">
        <span className="inline-flex min-h-[36px] items-center gap-2 rounded-xl border border-[var(--tint-blue-border)] bg-[var(--blue50)] px-3 py-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--blue700)]">
          <span>{pool.name} · {pool.format === 'league' ? '풀리그' : '토너먼트'}</span>
          <AdminStatusPill status={poolReadiness(pool).status} label={poolReadiness(pool).label} />
        </span>
      </div>
    ) : null}
    {pool && <StagePoolAssignment key={`assignment:${tournamentId}:${pool.key}:${editorEpoch}`} pool={pool} view={view} ownPool={ownResult.current?.pools.find(p => p.key === pool.key)} focusDecision={focusPoolKey === pool.key} onDecisionFocused={() => setFocusPoolKey(undefined)} initialDraft={drafts.current[`${tournamentId}:${pool.key}`]} onDraftChange={draft => { drafts.current[`${tournamentId}:${pool.key}`] = draft; }} canWrite={canWrite && !api.view.isError} canAssign={editable && !api.view.isError} canOverride={canOverride} onSaved={onSaved} onNotify={onNotify} onRename={names => api.rename.mutateAsync({ ...names, poolKey: pool.key, expectedRevision: view.revision })} onSave={registrationIds => api.assign.mutateAsync({ ...registrationIds, poolKey: pool.key, expectedRevision: view.revision, sourceVersion: pool.sourceVersion })} />}
    </div>
    {compactNavigation && panel === 'settings' && view.pools.length > 1 && <label className="block tm-text-label">관리할 편성<select data-stage-nav="" className={stageControl} value={pool?.key ?? ''} onChange={e => setKey(e.target.value)}>{view.config.stages.map(s => <optgroup key={s.key} label={s.name}>{s.pools.map(p => <option key={p.key} value={p.key}>{p.name}</option>)}</optgroup>)}</select></label>}
    <div hidden={compactNavigation && panel !== 'settings'} className="space-y-4">
    {editable && pool?.generated && <StageFixtureRepair key={`repair:${pool.key}:${view.revision}`} tournamentId={tournamentId} view={view} pool={pool} fixtures={bracket.data?.fixtures ?? []} />}
    {pool?.sixTeamFinalBye && <StageSixTeamControl key={`six:${pool.key}:${view.revision}`} tournamentId={tournamentId} view={view} pool={pool} canWrite={editable} />}
    <StagePeriodSettings tournamentId={tournamentId} plan={view.config} canWrite={editable} />
    </div>
    {editable && <div hidden={compactNavigation && panel !== 'structure'}><StageStructureEditor key={`structure:${tournamentId}:${editorEpoch}`} tournamentId={tournamentId} view={view} defaultOpen={compactNavigation} onNotify={onNotify} /></div>}
    {ConfirmModal}
  </div>;
}
function StagePoolAssignment({ pool, view, ownPool, focusDecision, onDecisionFocused, initialDraft, onDraftChange, canWrite, canAssign, canOverride, onSaved, onNotify, onRename, onSave }: { pool: StagePoolView; view: StagePlanView; ownPool?: StagePoolView; focusDecision: boolean; onDecisionFocused: () => void; initialDraft?: PoolDraft; onDraftChange: (draft: PoolDraft) => void; canWrite: boolean; canAssign: boolean; canOverride: boolean; onSaved?: () => void; onNotify?: (message: string, variant?: 'success' | 'error') => void; onRename: (names: { name: string; stageName: string; overallRankStart?: number | null }) => Promise<StagePlanView>; onSave: (input: { registrationIds: Array<string | null>; reason?: string; acknowledgeStartedCorrection?: boolean; draft?: boolean; overrideCandidates?: boolean }) => Promise<StagePlanView> }) {
  const poolLabels = { name: pool.name, stageName: pool.stageName, rankStart: pool.overallRankStart === undefined ? '' : String(pool.overallRankStart) };
  const initialLabel = (field: keyof PoolLabels) => initialDraft && initialDraft[field] !== initialDraft.labels[field] ? initialDraft[field] : poolLabels[field];
  const [ids, setIds] = useState(() => initialDraft?.ids ?? serverIds(pool));
  const [reason, setReason] = useState(initialDraft?.reason ?? ''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState(false), [draftSaved, setDraftSaved] = useState(false), [namesSaved, setNamesSaved] = useState(false);
  const [name, setName] = useState(() => initialLabel('name')), [stageName, setStageName] = useState(() => initialLabel('stageName')), [override, setOverride] = useState(initialDraft?.override ?? false);
  const [rankStart, setRankStart] = useState(() => initialLabel('rankStart'));
  const [basis, setBasis] = useState(initialDraft?.basis ?? assignmentBasis(pool));
  const [confirmed, setConfirmed] = useState<ConfirmedDecision>(() => initialDraft?.confirmed ?? { reason: '', override: false });
  useEffect(() => { setSaved(false); setDraftSaved(false); }, [ids, reason, override]);
  useEffect(() => { setNamesSaved(false); }, [name, stageName, rankStart]);
  const labels = useRef(poolLabels);
  useEffect(() => {
    const previous = labels.current, next = { name: pool.name, stageName: pool.stageName, rankStart: pool.overallRankStart === undefined ? '' : String(pool.overallRankStart) };
    setName(current => current === previous.name ? next.name : current);
    setStageName(current => current === previous.stageName ? next.stageName : current);
    setRankStart(current => current === previous.rankStart ? next.rankStart : current);
    labels.current = next;
  }, [pool.name, pool.stageName, pool.overallRankStart]);
  useEffect(() => { onDraftChange({ ids, reason, name, stageName, override, rankStart, basis, labels: labels.current, confirmed }); }, [ids, reason, name, stageName, override, rankStart, basis, confirmed, onDraftChange]);
  const currentBasis = assignmentBasis(pool);
  // The server now shows this operator's own result (random draw, save): follow it instead of warning about someone else.
  const ownChange = basis !== currentBasis && ownPool !== undefined && assignmentBasis(ownPool) === currentBasis;
  useEffect(() => {
    if (!ownChange) return;
    const next = serverIds(pool);
    setIds(current => sameIds(current, next) ? current : next);
    setBasis(currentBasis);
  }, [ownChange, currentBasis, pool]);
  const assignmentChanged = basis !== currentBasis && !ownChange;
  const decisionRef = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (!focusDecision) return;
    decisionRef.current?.scrollIntoView({ block: 'start' });
    onDecisionFocused();
  }, [focusDecision, onDecisionFocused]);
  const finalStage = pool.stageIndex === view.config.stages.length - 1;
  const rankChanged = rankStart !== (pool.overallRankStart === undefined ? '' : String(pool.overallRankStart));
  const rankInvalid = rankStart !== '' && (!Number.isInteger(Number(rankStart)) || Number(rankStart) < 1 || Number(rankStart) > stagePlanCounts(view.config).teams);
  const { confirm, ConfirmModal } = useConfirm();
  const disabled = !canAssign || !pool.generated || pool.started || busy || assignmentChanged;
  // Re-sending the confirmed teams and reason only rewrites the audit record. A stale confirmation still needs re-confirming.
  const confirmedAlready = canAssign && pool.generated && !pool.started && pool.assigned && !pool.stale && sameIds(ids, serverIds(pool)) && reason === confirmed.reason && override === confirmed.override;
  const acceptSavedAssignment = (next: StagePlanView) => { const current = next.pools.find(item => item.key === pool.key); if (current) setBasis(assignmentBasis(current)); };
  const others = new Set(view.pools.filter(p => p.stageKey === pool.stageKey && p.key !== pool.key).flatMap(p => p.registrationIds));
  const teamName = (id: string) => view.registrations.find(r => r.id === id)?.team.name ?? '확정 명단에 없는 팀';
  const ready = ids.every(Boolean) && new Set(ids).size === pool.capacity;
  async function save() {
    if (!ready || !await confirm({ title: `${pool.name} 참가팀을 확정할까요?`, message: ids.map((id, i) => `${i + 1}번: ${teamName(id)}`).join('\n'), confirmLabel: '참가팀 확정' })) return;
    try { setBusy(true); setError(''); acceptSavedAssignment(await onSave({ registrationIds: ids, reason, ...(override ? { overrideCandidates: true } : {}) })); setConfirmed({ reason, override }); setSaved(true); setDraftSaved(false); onNotify?.(`${pool.name} 참가팀을 확정했어요.`, 'success'); onSaved?.(); } catch (e) { setError(extractOperatorErrorMessage(e, '참가팀을 확정하지 못했어요.')); } finally { setBusy(false); }
  }
  async function saveDraft() {
    try { setBusy(true); setError(''); acceptSavedAssignment(await onSave({ registrationIds: ids.map(id => id || null), reason, draft: true, ...(override ? { overrideCandidates: true } : {}) })); setSaved(false); setDraftSaved(true); onNotify?.('배정 초안을 저장했어요.', 'success'); onSaved?.(); } catch (e) { setError(extractOperatorErrorMessage(e, '배정 초안을 저장하지 못했어요.')); } finally { setBusy(false); }
  }
  async function saveNames() {
    try { setBusy(true); setError(''); await onRename({ name, stageName, ...(finalStage ? { overallRankStart: rankStart === '' ? null : Number(rankStart) } : {}) }); setNamesSaved(true); onNotify?.('표시 설정을 저장했어요.', 'success'); onSaved?.(); } catch (e) { setError(extractOperatorErrorMessage(e, '표시 설정을 저장하지 못했어요.')); } finally { setBusy(false); }
  }
  async function acknowledgeCorrection() {
    if (!reason.trim() || !await confirm({ title: '현재 참가팀을 유지하고 바뀐 결과의 영향을 확인할까요?', message: '이미 시작한 편성의 참가팀과 경기 기록을 유지해요. 이전 단계의 변경된 공식 결과를 확인한 사유를 감사 기록에 남겨요.', confirmLabel: '참가팀 유지 확인' })) return;
    try { setBusy(true); setError(''); acceptSavedAssignment(await onSave({ registrationIds: pool.registrationIds as string[], reason, acknowledgeStartedCorrection: true })); setSaved(true); setDraftSaved(false); onNotify?.('현재 참가팀 유지를 확인했어요.', 'success'); onSaved?.(); } catch (e) { setError(extractOperatorErrorMessage(e, '바뀐 결과의 영향을 확인하지 못했어요.')); } finally { setBusy(false); }
  }
  const assignedCount = ids.filter(Boolean).length;
  return <section className="space-y-4">
    <SectionTitle title={`${pool.stageName} · ${pool.name}`} />
    {canWrite && (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-soft)]/50 p-4 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="tm-text-label">단계 이름<input className={stageControl} value={stageName} maxLength={60} disabled={busy} onChange={e => setStageName(e.target.value)} /></label>
          <label className="tm-text-label">편성 이름<input className={stageControl} value={name} maxLength={60} disabled={busy} onChange={e => setName(e.target.value)} /></label>
          {finalStage && <label className="tm-text-label sm:col-span-2">전체 순위 시작 번호<input className={stageControl} type="number" min={1} max={stagePlanCounts(view.config).teams} value={rankStart} disabled={busy} onChange={event => setRankStart(event.target.value)} /><span className="tm-text-caption text-[var(--text-muted)]">비워 두면 이 편성의 순위만 표시해요.</span></label>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
          {namesSaved ? (
            <p role="status" className="tm-text-caption font-semibold text-[var(--blue700)]">표시 설정을 저장했어요.</p>
          ) : (
            <span className="tm-text-caption text-[var(--text-muted)]">단계·편성 이름을 바꾼 뒤 저장하세요.</span>
          )}
          <AdminButton variant="secondary" size="sm" disabled={busy || !name.trim() || !stageName.trim() || rankInvalid || name === pool.name && stageName === pool.stageName && !rankChanged} onClick={() => void saveNames()}>표시 설정 저장</AdminButton>
        </div>
      </div>
    )}
    {pool.stale && <AlertBanner tone="warning" message="배정 이후 이전 단계 결과나 참가팀이 바뀌었어요. 시작 전이라면 공식 순위로 추천하고 다시 확정해 주세요. 이미 시작했다면 현재 참가팀을 유지하는 사유를 남겨 바뀐 결과의 영향을 확인해 주세요." />}
    {!pool.generated && <p className="tm-text-label">단계별 대진을 생성한 뒤 참가팀을 배정해요.</p>}
    {pool.started && <p className="tm-text-label">시작했거나 기록이 있는 편성이에요. 참가팀 배정은 고정돼요.</p>}
    {pool.stageIndex > 0 && <p className="tm-text-label">이전 단계의 공식 결과가 모두 반영돼야 추천할 수 있어요. 동률 자리는 후보 중에서 결정하고 사유를 남겨요.</p>}
    {error && <AlertBanner tone="error" message={error} />}
    {assignmentChanged && <AlertBanner tone="warning" message="서버의 참가팀 배정이나 진출 출처가 바뀌었어요. 입력은 보존했으며 최신 구성을 다시 불러온 뒤 배정해 주세요." />}
    {canAssign && pool.started && pool.stale && pool.assigned && pool.stageIndex > 0 && <div className="space-y-3"><label className="block tm-text-label">참가팀 유지 사유<textarea className={stageControl} maxLength={500} value={reason} disabled={busy} onChange={e => setReason(e.target.value)} /></label><AdminButton variant="secondary" disabled={busy || !reason.trim() || pool.candidates.some(c => !c.length)} onClick={() => void acknowledgeCorrection()}>현재 참가팀 유지 · 영향 확인</AdminButton></div>}
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="tm-text-label font-bold text-[var(--text-strong)]">자리별 참가팀 배정</h4>
        <span className="rounded-full bg-[var(--surface-soft)] px-2.5 py-0.5 text-[length:var(--font-size-micro)] font-bold tabular-nums text-[var(--text-body)]">
          {assignedCount} / {pool.capacity}팀 배정
        </span>
      </div>
      <fieldset ref={decisionRef} disabled={disabled} className="grid min-w-0 gap-3 sm:grid-cols-2 [&>button]:sm:col-span-2 [&>div]:sm:col-span-2">
        {canOverride && pool.stageIndex > 0 && <label className="flex min-h-11 items-center gap-2 tm-text-label"><input type="checkbox" checked={override} onChange={e => setOverride(e.target.checked)} />공식 후보 밖 예외 배정 · 사유 필수</label>}
        {pool.stageIndex > 0 && <AdminButton variant="secondary" disabled={pool.candidates.some(c => !c.length)} onClick={() => setIds(pool.candidates.map(c => c.length === 1 ? c[0] : ''))}>공식 순위로 추천 배정</AdminButton>}
        {ids.map((id, index) => {
          const origin = pool.sources[index], originPool = view.config.stages.flatMap(s => s.pools).find(p => p.key === origin?.poolKey);
          const isDirectEntry = origin?.directEntry === true;
          const allowed = pool.stageIndex === 0 || override
            ? view.registrations.map(r => r.id)
            : isDirectEntry
              ? (pool.candidates[index]?.length ? pool.candidates[index] : view.registrations.map(r => r.id))
              : pool.candidates[index] ?? [];
          const seatLabel = isDirectEntry
            ? ' · 시드 직행 (이 단계부터 참가)'
            : origin
              ? ` · ${originPool ? stageOriginRankLabel(originPool, origin.rank) : `이전 편성 ${origin.rank}위`}`
              : '';
          return <label key={index} className="block tm-text-label">{index + 1}번 자리{seatLabel}<select className={stageControl} value={id} onChange={e => setIds(ids.map((r, i) => i === index ? e.target.value : r))}>
            <option value="">{pool.stageIndex > 0 && !isDirectEntry && !allowed.length ? '공식 결과 확정 대기' : '팀 선택'}</option>
            {[...new Set([...allowed, ...(id ? [id] : [])])].map(r => <option key={r} value={r} disabled={!allowed.includes(r) || others.has(r) || ids.some((picked, i) => i !== index && picked === r)}>{teamName(r)}{!allowed.includes(r) ? ' · 최신 출처 확인 필요' : ''}</option>)}
          </select></label>;
        })}
        {(override || pool.candidates.some(c => c.length > 1)) && <label className="block tm-text-label">{override ? '예외 배정 사유' : '동률 결정 사유'}<textarea className={stageControl} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>}
        {canAssign && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
            <div className="min-w-0">
              {saved && <p role="status" className="tm-text-caption font-semibold text-[var(--blue700)]">참가팀을 확정했어요.</p>}
              {draftSaved && <p role="status" className="tm-text-caption font-semibold text-[var(--blue700)]">배정 초안을 저장했어요.</p>}
              {confirmedAlready && <p className="tm-text-caption text-[var(--text-muted)]">이미 확정한 참가팀이에요. 자리나 사유를 바꾸면 다시 확정할 수 있어요.</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <AdminButton variant="secondary" disabled={!pool.generated || pool.started || busy || override && !reason.trim()} onClick={() => void saveDraft()}>미정 자리 포함 초안 저장</AdminButton>
              <AdminButton variant="primary" disabled={!ready || !pool.generated || pool.started || busy || confirmedAlready || (override || pool.candidates.some(c => c.length > 1)) && !reason.trim()} onClick={() => void save()}>{busy ? '확정 중…' : '이 편성 참가팀 확정'}</AdminButton>
            </div>
          </div>
        )}
      </fieldset>
    </div>
    {ConfirmModal}
  </section>;
}
