'use client';

import { useV1DataSource } from '@/components/providers/v1-data-source';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Shuffle } from 'lucide-react';
import { AdminButton, AdminDialog } from '@/components/admin';
import { ScopedLink } from '@/components/providers/navigation-scope';
import { WizardStepper, type WizardStep } from '@/components/admin/wizard-stepper';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useV1AdminTournamentRegistrations } from '@/hooks/admin/use-v1-admin-tournaments';
import { useV1ApplyBracketTemplate } from '@/hooks/use-v1-bracket-canvas';
import { V1ApiError } from '@/lib/api-client';
import { FLEXIBLE_KNOCKOUT_MAX_TEAMS, flexibleKnockoutCounts } from '@/lib/bracket-template-counts';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { randomUuid } from '@/lib/uuid';
import { randomIndex } from '@/lib/random-index';
import { distributeGroupSeeds } from '@/lib/seeded-group-assignment';
import type { FlexibleBracketInput, FlexibleBracketPreview } from '@/types/api';
import type { BracketTemplateDialogProps } from './bracket-template-dialog';

const WIZARD_STEPS: readonly WizardStep[] = [
  { title: '참가 팀 수', description: '인원과 방식 확인' },
  { title: '조 편성과 진출', description: '조 구성·3·4위전' },
  { title: '팀 배정', description: '시드·참가팀 선택' },
  { title: '전체 미리보기', description: '대진 확인 후 생성' },
];

type Group = NonNullable<FlexibleBracketInput['groups']>[number] & { legs: 1 | 2 };
type Draft = { input: FlexibleBracketInput | null; revision: number };
const inputClass = 'tm-input min-h-[44px] w-full';
// `.tm-input` 은 층 밖에서 15px 을 지정해 Tailwind 유틸이 이길 수 없다. iOS 는 16px 미만 입력에 포커스하면 화면을 확대한다.
const inputStyle = { fontSize: 'var(--font-size-input)' } as const;
const draw = () => crypto.getRandomValues(new Uint32Array(1))[0];
const KNOCKOUT_SHAPE_NOTE: Record<number, string> = {
  2: '결승만 — 2팀이 결승 1경기를 치러요.',
  3: '3팀 토너먼트 — 1팀은 부전승으로 결승에 올라가요.',
};
function distribute(total: number, count: number): Group[] {
  return Array.from({ length: count }, (_, i) => {
    const capacity = Math.floor(total / count) + Number(i < total % count);
    return { name: `${String.fromCharCode(65 + i)}조`, capacity, advanceCount: Math.min(2, capacity - 1), legs: 1 };
  });
}

export function FlexibleBracketWizard(props: BracketTemplateDialogProps & { onLegacy: () => void }) {
  const { v1Get, v1Post, v1Put } = useV1DataSource();
  const { open, tournamentId, format, onClose, onApplied, showToast, onLegacy, hasExistingBracket } = props;
  const base = `/admin/tournaments/${encodeURIComponent(tournamentId)}/bracket/template`;
  const [step, setStep] = useState(0);
  const minCount = format === 'group_knockout' ? 4 : 2;
  const maxCount = format === 'knockout' ? FLEXIBLE_KNOCKOUT_MAX_TEAMS : 64;
  const clampCount = (value?: number) => {
    if (!value || !Number.isInteger(value)) return 8;
    return Math.min(maxCount, Math.max(minCount, value));
  };
  const initialTotal = clampCount(props.plannedTeamCount || props.confirmedTeamCount || 8);
  const [count, setCount] = useState(initialTotal);
  const [groups, setGroups] = useState<Group[]>(() => distribute(initialTotal, Math.max(2, Math.ceil(initialTotal / 4))));
  const [thirdPlace, setThirdPlace] = useState(false);
  const [fifthPlace, setFifthPlace] = useState(false);
  const canAddFifth = format === 'group_knockout' && groups.length === 2 && groups.every(group => group.capacity >= 3 && group.advanceCount === 2);
  const [seed, setSeed] = useState(0);
  const [seedPolicy, setSeedPolicy] = useState<'random' | 'seeded'>('random');
  const [assignNow, setAssignNow] = useState(false);
  const [assignments, setAssignments] = useState<string[]>([]);
  const [groupSeeds, setGroupSeeds] = useState<string[]>([]);
  const [revision, setRevision] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [step1Edited, setStep1Edited] = useState(false);
  const [staleClearedNote, setStaleClearedNote] = useState(false);
  const [drawCount, setDrawCount] = useState(0);
  const [teamQuery, setTeamQuery] = useState('');
  const [acknowledgeRematches, setAcknowledgeRematches] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const touched = useRef(false);
  const request = useRef<{ input: string; id: string } | null>(null);
  const wasOpen = useRef(false);
  const apply = useV1ApplyBracketTemplate(tournamentId);
  const { confirm, ConfirmModal } = useConfirm();
  const registrations = useV1AdminTournamentRegistrations(open ? tournamentId : '');
  const teams = (registrations.data?.items ?? []).filter((team) => team.status === 'confirmed');
  const draft = useQuery({ queryKey: ['bracket-draft', tournamentId], queryFn: () => v1Get<Draft>(`${base}/draft`), enabled: open });
  const normalizedAssignments = Array.from({ length: Number.isInteger(count) && count > 0 ? count : 0 }, (_, i) => assignments[i] || null);
  const hasAnyAssigned = normalizedAssignments.some(Boolean);
  const input: FlexibleBracketInput = { schemaVersion: 2, kind: format === 'group_knockout' ? 'group_knockout' : 'knockout',
    participantCount: count, ...(format === 'knockout' ? { size: count } : { groups }), thirdPlace,
    ...(canAddFifth && fifthPlace ? { fifthPlace: true } : {}),
    drawSeed: seed, seedPolicy, ...(assignNow && hasAnyAssigned ? { registrationIds: normalizedAssignments } : {}) };
  const serialized = JSON.stringify(input);
  const preview = useMutation({ mutationFn: (payload: FlexibleBracketInput) => v1Post<FlexibleBracketPreview>(`${base}/preview`, payload) });
  const save = useMutation({ mutationFn: () => v1Put<Draft>(`${base}/draft`, { ...input, expectedRevision: revision }),
    onSuccess: (saved) => { setRevision(saved.revision); setDirty(false); void draft.refetch(); showToast('설정 초안을 저장했어요.', 'success'); },
    onError: (e) => setError(extractOperatorErrorMessage(e, '초안을 저장하지 못했어요.')) });
  const busy = apply.isPending || preview.isPending || save.isPending || recovering;
  async function close() {
    if (busy) return;
    if (dirty && !await confirm({ title: '설정 닫기', message: '저장하지 않은 설정이 있어요. 닫기 전에 초안 저장을 할 수 있어요. 지금 나갈까요?', confirmLabel: '나가기' })) return;
    onClose();
  }
  useEffect(() => {
    if (open && !wasOpen.current) {
      setStep(0);
      setSeed(draw());
      setDrawCount(0);
      setError('');
      setDirty(false);
      setStep1Edited(false);
      setStaleClearedNote(false);
      setTeamQuery('');
      touched.current = false;
      setRevision(null);
      preview.reset();
      request.current = null;
    }
    wasOpen.current = open;
  }, [open]); // A new draw is explicit when starting a new wizard session.
  useEffect(() => {
    if (open && !touched.current && (props.plannedTeamCount || (props.confirmedTeamCountStatus !== 'pending' && props.confirmedTeamCountStatus !== 'error'))) {
      const total = clampCount(props.plannedTeamCount || props.confirmedTeamCount || 8);
      setCount(total); setGroups(distribute(total, Math.max(2, Math.ceil(total / 4))));
      setAssignments([]); setGroupSeeds([]); setAssignNow(false); setThirdPlace(false); setFifthPlace(false);
    }
  }, [open, props.plannedTeamCount, props.confirmedTeamCount, props.confirmedTeamCountStatus]);
  useEffect(() => { if (draft.data && revision === null) setRevision(draft.data.revision); }, [draft.data, revision]);
  const total = groups.reduce((sum, group) => sum + group.capacity, 0);
  const finalists = format === 'knockout' ? count : groups.reduce((sum, group) => sum + group.advanceCount, 0);
  useEffect(() => { if (finalists < 4) setThirdPlace(false); }, [finalists]);
  useEffect(() => { if (!canAddFifth) setFifthPlace(false); }, [canAddFifth]);
  // 조별은 조 2개 이상·조당 2팀 이상이라 합계가 4팀 미만일 수 없다.
  const validCount = Number.isInteger(count) && count >= minCount && count <= maxCount;
  const knockoutSummary = format === 'knockout' && validCount ? flexibleKnockoutCounts(count, thirdPlace) : null;
  const validGroups = format === 'knockout' || (total === count && groups.length >= 2 && groups.length <= 16
    && new Set(groups.map((group) => group.name.trim())).size === groups.length
    && groups.every((group) => group.name.trim() && Number.isInteger(group.capacity) && group.capacity >= 2 && group.capacity <= 8
      && Number.isInteger(group.advanceCount) && group.advanceCount >= 1 && group.advanceCount < group.capacity && [1, 2].includes(group.legs)));
  const assignedNonEmpty = normalizedAssignments.filter((id): id is string => id !== null);
  const validAssignment = !assignNow || (new Set(assignedNonEmpty).size === assignedNonEmpty.length
    && assignedNonEmpty.every((id) => teams.some((team) => team.id === id)));
  const valid = validCount && validGroups && validAssignment && (!thirdPlace || finalists >= 4);
  const currentPreview = preview.data && preview.variables && JSON.stringify(preview.variables) === serialized ? preview.data : null;
  const candidates = Array.from({ length: 15 }, (_, i) => i + 2).filter((n) => Math.floor(count / n) >= 2 && Math.ceil(count / n) <= 8);
  const mark = () => { touched.current = true; setDirty(true); setError(''); };
  function updateParticipantCount(nextCount: number) {
    setCount(nextCount);
    setStaleClearedNote(false);
    if (
      format === 'group_knockout' &&
      !step1Edited &&
      Number.isInteger(nextCount) &&
      nextCount >= minCount &&
      nextCount <= maxCount
    ) {
      setGroups((prev) =>
        distribute(nextCount, Math.max(2, Math.ceil(nextCount / 4))).map((group, idx) => ({
          ...group,
          legs: prev[idx]?.legs ?? 1,
        })),
      );
      if (assignments.some(Boolean) || groupSeeds.some(Boolean)) {
        setAssignments([]);
        setGroupSeeds([]);
        setStaleClearedNote(true);
      }
    }
    mark();
  }
  async function redrawBracket(repreview = false) {
    const nextSeed = draw();
    setSeed(nextSeed);
    setDrawCount((n) => n + 1);
    mark();
    if (repreview) {
      try {
        await preview.mutateAsync({ ...input, drawSeed: nextSeed });
        setAcknowledgeRematches(false);
      } catch (e) {
        setError(extractOperatorErrorMessage(e, '미리보기를 불러오지 못했어요.'));
      }
    }
  }
  const restore = async () => {
    const fresh = await draft.refetch();
    const saved = fresh.data?.input;
    if (!saved || saved.schemaVersion !== 2 || saved.kind !== input.kind) return;
    touched.current = true;
    setStep1Edited(false);
    setStaleClearedNote(false);
    setCount(saved.participantCount);
    setGroups(saved.groups?.map(group => ({ ...group, legs: group.legs ?? saved.legs ?? 1 })) ?? distribute(saved.participantCount, 2));
    setFifthPlace(Boolean(saved.fifthPlace)); setThirdPlace(saved.thirdPlace); setSeed(saved.drawSeed); setSeedPolicy(saved.seedPolicy);
    setAssignNow(Boolean(saved.registrationIds)); setAssignments(saved.registrationIds?.map(id => id ?? '') ?? []); setGroupSeeds([]); setRevision(fresh.data!.revision); setDirty(false);
  };
  async function changeGroupCount(groupCount: number) {
    if (assignments.some(Boolean) && !await confirm({ title: '조 편성 변경', message: '조 수를 바꾸면 현재 팀 배정이 초기화돼요. 다시 편성할까요?', confirmLabel: '다시 편성' })) return;
    setGroups(distribute(count, groupCount).map((group, i) => ({ ...group, legs: groups[i]?.legs ?? 1 })));
    setAssignments([]); setGroupSeeds([]); setStep1Edited(true); setStaleClearedNote(false); mark();
  }
  function fillTeams(seeded: boolean) {
    const activeSeeds = groupSeeds.filter(Boolean);
    if (seeded && groupSeeds.slice(0, groupSeeds.findLastIndex(Boolean) + 1).some(id => !id)) {
      setError('시드는 1번부터 빈 순서 없이 선택해 주세요.'); return;
    }
    const seedSet = new Set(activeSeeds);
    const others = teams.map((team) => team.id).filter((id) => !seedSet.has(id));
    for (let i = others.length - 1; i > 0; i--) { const j = randomIndex(i + 1); [others[i], others[j]] = [others[j], others[i]]; }
    const pool = [...activeSeeds, ...others].slice(0, count);
    if (format !== 'group_knockout') {
      const shuffled = [...pool];
      for (let i = shuffled.length - 1; i > 0; i--) { const j = randomIndex(i + 1); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
      setAssignments(Array.from({ length: count }, (_, i) => shuffled[i] ?? ''));
      mark();
      return;
    }
    try { setAssignments(distributeGroupSeeds(groups.map(group => group.capacity), seeded ? activeSeeds : [], pool)); mark(); }
    catch (e) { setError(extractOperatorErrorMessage(e, '시드 배정을 확인해 주세요.')); }
  }
  async function next() {
    if (step === 2) {
      if (!valid) return;
      try { await preview.mutateAsync(input); setAcknowledgeRematches(false); setStep(3); setError(''); } catch (e) { setError(extractOperatorErrorMessage(e, '미리보기를 불러오지 못했어요.')); }
    } else setStep(step + 1);
  }
  async function generate() {
    if (!currentPreview || !valid || (currentPreview.warnings?.length && !acknowledgeRematches)) return;
    if (hasExistingBracket && !await confirm({ title: '기존 대진 교체', message: '기존 경기와 자리·일정이 새 대진으로 교체돼요. 시작했거나 결과가 있는 경기는 교체할 수 없어요.', confirmLabel: '교체', tone: 'danger' })) return;
    if (!request.current || request.current.input !== serialized) request.current = { input: serialized, id: randomUuid() };
    const payload = { ...input, requestId: request.current.id, previewHash: currentPreview.previewHash, replaceExisting: hasExistingBracket, acknowledgeRematches };
    const finish = (result: { fixtures: number }) => { setDirty(false); showToast(`${result.fixtures}경기 대진을 만들었어요.`, 'success'); onApplied?.(); onClose(); };
    try {
      finish(await apply.mutateAsync(payload));
    } catch (e) {
      if (e instanceof V1ApiError && (e.statusCode === 0 || e.statusCode === 408 || e.statusCode >= 500)) {
        setRecovering(true);
        try {
          const status = await v1Get<{ completed: boolean }>(`${base}/requests/${encodeURIComponent(payload.requestId)}`);
          if (status.completed) { finish(await apply.mutateAsync(payload)); return; }
        } catch (recoveryError) {
          setError(extractOperatorErrorMessage(recoveryError, '생성 결과를 확인하지 못했어요. 같은 설정으로 다시 시도해 주세요.')); return;
        } finally { setRecovering(false); }
      }
      setError(extractOperatorErrorMessage(e, '생성 결과를 확인하지 못했어요. 같은 설정으로 다시 시도해 주세요.'));
    }
  }
  const normalizedTeamQuery = teamQuery.trim().toLowerCase();
  const filteredTeams = normalizedTeamQuery
    ? teams.filter((team) => (team.teamName ?? '이름 없는 팀').toLowerCase().includes(normalizedTeamQuery))
    : teams;
  const assignmentSlots = format === 'knockout' ? Array.from({ length: validCount ? count : 0 }, (_, i) => `${i + 1}번 시드`)
    : groups.flatMap((group) => Array.from({ length: Number.isInteger(group.capacity) && group.capacity >= 2 && group.capacity <= 8 ? group.capacity : 0 }, (_, i) => `${group.name} ${i + 1}번`));
  // 확인창 portal을 마지막에 두어 같은 modal 레이어에서 설정창 위로 올라오게 한다.
  return (
    <>
      <AdminDialog
        open={open}
        title="전체 대진 만들기"
        size="xl"
        className="max-w-6xl"
        bodyClassName="p-0"
        pending={busy}
        closeLabel="모달 닫기"
        onRequestClose={() => void close()}
        onClose={onClose}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <AdminButton variant="secondary" disabled={busy || !valid || revision === null} onClick={() => save.mutate()}>
              초안 저장
            </AdminButton>
            <div className="flex gap-2">
              {step > 0 && (
                <AdminButton variant="secondary" disabled={busy} onClick={() => setStep(step - 1)}>
                  이전
                </AdminButton>
              )}
              {step < 3 ? (
                <AdminButton
                  variant="primary"
                  disabled={busy || !validCount || (step >= 1 && !validGroups) || (step === 2 && !valid)}
                  onClick={() => void next()}
                >
                  {preview.isPending ? '불러오는 중…' : '다음'}
                </AdminButton>
              ) : (
                <AdminButton
                  variant="primary"
                  disabled={busy || !currentPreview || !valid || Boolean(currentPreview.warnings?.length && !acknowledgeRematches)}
                  onClick={() => void generate()}
                >
                  {apply.isPending ? '만드는 중…' : '이 설정으로 대진 만들기'}
                </AdminButton>
              )}
            </div>
          </div>
        }
      >
        <div key={step}>
          <fieldset disabled={busy} className="min-w-0 space-y-5 p-5">
            <WizardStepper
              steps={WIZARD_STEPS}
              currentStep={step}
              onSelect={(idx) => setStep(idx)}
              isLocked={(idx) => idx >= step}
              ariaLabel="대진 단계 이동"
            />
            {error && <p role="alert" className="tm-text-caption text-[var(--red700)]">{error}</p>}
            {recovering && <p role="status" className="tm-text-caption">서버에 저장된 생성 결과를 확인하고 있어요.</p>}
            {draft.isError && <p role="alert">저장된 초안을 불러오지 못했어요. <button type="button" className="min-h-11 underline" onClick={() => void draft.refetch()}>다시 불러오기</button></p>}
            {step === 0 && <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start lg:gap-5 space-y-4 lg:space-y-0">
              <div className="space-y-4">
                <label className="block tm-text-label">참가 팀 수<input aria-label="참가 팀 수" className={inputClass} style={inputStyle} type="number" min={minCount} max={maxCount} step={1} value={count || ''} onChange={(e) => updateParticipantCount(Number(e.target.value))} /></label>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="빠른 팀 수 선택">
                  {[4, 6, 8, 12, 16, 20, 24, 32, 64, 128].filter((preset) => preset >= minCount && preset <= maxCount).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => updateParticipantCount(preset)}
                      className={`inline-flex h-8 items-center rounded-lg border px-2.5 text-[length:var(--font-size-caption)] font-semibold tabular-nums transition-colors ${
                        count === preset
                          ? 'border-[var(--blue500)] bg-[var(--blue50)] text-[var(--blue700)]'
                          : 'border-[var(--border)] bg-[var(--card-surface)] text-[var(--text-body)] hover:bg-[var(--surface-soft)]'
                      }`}
                    >
                      {preset}팀
                    </button>
                  ))}
                </div>
                <p className="tm-text-caption">계획 {count || 0}팀 · 확정 참가 {props.confirmedTeamCount ?? 0}팀 · {minCount}~{maxCount}팀으로 만들 수 있어요.</p>
                {staleClearedNote && (
                  <p role="status" className="tm-text-caption text-[var(--blue700)]">
                    참가 팀 수가 바뀌어 조 편성을 다시 맞췄고, 이전 팀 배정은 비웠어요.
                  </p>
                )}
                {format === 'knockout' && validCount && KNOCKOUT_SHAPE_NOTE[count] && <p className="tm-text-caption">{KNOCKOUT_SHAPE_NOTE[count]}</p>}
                {!validCount && <p role="alert" className="tm-text-caption text-[var(--red700)]">{minCount}~{maxCount} 사이의 정수를 입력해 주세요.</p>}
                <div className="flex flex-wrap gap-3">
                  {draft.data?.input?.schemaVersion === 2 && (
                    <AdminButton variant="secondary" disabled={draft.isFetching} onClick={() => void restore()}>
                      저장한 설정 불러오기
                    </AdminButton>
                  )}
                  {format === 'group_knockout' && <button type="button" className="min-h-11 text-[var(--blue700)] underline" onClick={onLegacy}>기존 20팀 조 간 비교 12강 설정</button>}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] px-3 py-2.5">
                  <p className="tm-text-caption text-[var(--text-body)]">
                    여러 조·패자부활·128팀 대진은 &apos;여러 단계&apos; 방식으로 바꿀 수 있어요.
                  </p>
                  {props.onSwitchToStaged ? (
                    <AdminButton
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        onClose();
                        props.onSwitchToStaged!();
                      }}
                    >
                      여러 단계로 바꾸기
                    </AdminButton>
                  ) : (
                    <ScopedLink
                      href={`/admin/tournaments/${encodeURIComponent(tournamentId)}/bracket?switch=1`}
                      onClick={onClose}
                      className="inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)] hover:bg-[var(--grey100)]"
                    >
                      여러 단계로 바꾸기
                    </ScopedLink>
                  )}
                </div>
              </div>
              <aside className="rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-4 space-y-2.5">
                <p className="text-[length:var(--font-size-caption)] font-bold text-[var(--blue700)]">대진 구조 요약</p>
                <dl className="space-y-1.5 text-[length:var(--font-size-caption)]">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">진행 방식</dt>
                    <dd className="font-semibold text-[var(--text-strong)]">{format === 'knockout' ? '단판 토너먼트' : '조별리그 → 결선'}</dd>
                  </div>
                  {knockoutSummary ? (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--text-muted)]">시작 라운드 · 경기</dt>
                      <dd className="font-semibold tabular-nums text-[var(--text-strong)]">
                        {knockoutSummary.width === 2 ? '결승' : `${knockoutSummary.width}강`} · {knockoutSummary.fixtures}경기
                      </dd>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">예상 부전승</dt>
                    <dd className="font-semibold tabular-nums text-[var(--text-strong)]">
                      {knockoutSummary ? `${knockoutSummary.byes}자리` : format === 'group_knockout' ? '조 편성 단계에서 계산' : '-'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">팀 미확정 생성</dt>
                    <dd className="font-semibold text-[var(--blue700)]">가능 (빈 자리 선생성)</dd>
                  </div>
                </dl>
              </aside>
            </div>}
            {step === 1 && <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start lg:gap-5 space-y-4 lg:space-y-0">
              <div className="space-y-4">
                {format === 'group_knockout' && <>
                  <label className="block tm-text-label">조 수<select aria-label="조 수" className={inputClass} style={inputStyle} value={groups.length} onChange={(e) => void changeGroupCount(Number(e.target.value))}>
                    {candidates.map((n) => <option key={n} value={n}>{n}개 조</option>)}
                  </select></label>
                  <div className="flex flex-wrap gap-2" aria-label="조 편성 추천">
                    {[...candidates].sort((a, b) => Math.abs(count / a - 4) - Math.abs(count / b - 4)).slice(0, 3).map((n) => (
                      <AdminButton key={n} variant="secondary" size="sm" onClick={() => void changeGroupCount(n)}>
                        {n}개 조 · {distribute(count, n).map((g) => g.capacity).join('·')}팀
                      </AdminButton>
                    ))}
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">{groups.map((group, index) => <fieldset key={index} className="grid min-w-0 grid-cols-3 gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-3 sm:grid-cols-4">
                    <legend className="tm-text-label px-1 font-semibold">{group.name || `${index + 1}번째 조`}</legend>
                    {(['name', 'capacity', 'advanceCount'] as const).map((field, i) => <label key={field} className="tm-text-caption">{['조 이름', '팀 수', '진출 수'][i]}<input aria-label={`${index + 1}번째 조 ${['이름', '팀 수', '진출 수'][i]}`} className={inputClass} style={inputStyle} type={field === 'name' ? 'text' : 'number'} value={group[field]} min={field === 'capacity' ? 2 : 1} max={field === 'capacity' ? 8 : field === 'advanceCount' ? group.capacity - 1 : undefined} maxLength={80}
                      onChange={(e) => { setStep1Edited(true); setGroups(groups.map((g, j) => j !== index ? g : { ...g, [field]: field === 'name' ? e.target.value : Number(e.target.value) })); mark(); }} /></label>)}
                    <label className="col-span-3 tm-text-caption sm:col-span-1">회전<select aria-label={`${index + 1}번째 조 회전`} className={inputClass} style={inputStyle} value={group.legs}
                      onChange={(e) => { setStep1Edited(true); setGroups(groups.map((g, j) => j !== index ? g : { ...g, legs: Number(e.target.value) as 1 | 2 })); mark(); }}><option value={1}>1회전</option><option value={2}>2회전</option></select></label>
                    <p className="col-span-3 tm-text-caption text-[var(--text-muted)] sm:col-span-4">{group.capacity * (group.capacity - 1) / 2 * group.legs}경기 · 팀당 {(group.capacity - 1) * group.legs}경기 · {Math.round(group.advanceCount / group.capacity * 100)}% 진출</p>
                  </fieldset>)}</div>
                  {!validGroups && <p role="alert" className="tm-text-caption text-[var(--red700)]">조별 팀 수 합계를 맞추고, 각 조 진출 수는 1팀 이상·조 팀 수보다 적게 설정해 주세요.</p>}
                </>}
                <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={thirdPlace} disabled={finalists < 4} onChange={(e) => { setThirdPlace(e.target.checked); mark(); }} />3·4위전도 만들기</label>
                {canAddFifth && <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={fifthPlace} onChange={(e) => { setFifthPlace(e.target.checked); mark(); }} />5·6위전도 만들기 (각 조 3위)</label>}
                {finalists < 4 && <p className="tm-text-caption">결선 4팀 이상일 때 3·4위전을 만들 수 있어요.</p>}
              </div>
              <aside className="rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-4 space-y-2 lg:sticky lg:top-0">
                <p className="text-[length:var(--font-size-caption)] font-bold text-[var(--blue700)]">편성·진출 계산</p>
                {format === 'group_knockout' && <p className="tm-text-label font-semibold text-[var(--text-strong)]">참가 {count}팀 중 {total}팀 편성 · 결선 {finalists}팀</p>}
                <p className="tm-text-body">결선 {finalists}팀 · 부전승 {finalists >= 2 ? 2 ** Math.ceil(Math.log2(finalists)) - finalists : 0}팀</p>
              </aside>
            </div>}
            {step === 2 && <div className="space-y-4">
              <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="팀 배정 방식">
                <button
                  type="button"
                  role="radio"
                  aria-checked={!assignNow}
                  onClick={() => { setAssignNow(false); mark(); }}
                  className={`rounded-xl border p-3.5 text-left transition-colors ${!assignNow ? 'border-[var(--blue500)] bg-[var(--blue50)]' : 'border-[var(--border)] bg-[var(--card-surface)] hover:bg-[var(--surface-soft)]'}`}
                >
                  <p className="text-[length:var(--font-size-label)] font-bold text-[var(--text-strong)]">빈 대진 먼저 만들기 (팀 미확정 가능)</p>
                  <p className="mt-1 tm-text-caption text-[var(--text-muted)]">빈 대진을 먼저 만들고 팀은 나중에 배정해요.</p>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={assignNow}
                  onClick={() => { setAssignNow(true); mark(); }}
                  className={`rounded-xl border p-3.5 text-left transition-colors ${assignNow ? 'border-[var(--blue500)] bg-[var(--blue50)]' : 'border-[var(--border)] bg-[var(--card-surface)] hover:bg-[var(--surface-soft)]'}`}
                >
                  <p className="text-[length:var(--font-size-label)] font-bold text-[var(--text-strong)]">확정 참가팀을 지금 배정하기</p>
                  <p className="mt-1 tm-text-caption text-[var(--text-muted)]">확정된 팀만 일부 넣고 나머지는 빈 자리로 남길 수 있어요.</p>
                </button>
              </div>
              {format === 'knockout' && <label className="block tm-text-label">결선 시드 방식<select className={inputClass} style={inputStyle} value={seedPolicy} onChange={(e) => { setSeedPolicy(e.target.value as 'random' | 'seeded'); mark(); }}><option value="random">무작위 추첨</option><option value="seeded">시드 우선</option></select></label>}
              {format === 'group_knockout' && <p className="tm-text-caption">조별 순위가 높은 팀부터 부전승을 배정하고, 같은 순위는 추첨해요. 같은 조 팀은 가능한 늦게 만나도록 편성해요.</p>}
              <div className="flex flex-wrap items-center gap-2.5">
                <AdminButton variant="secondary" icon={<Shuffle size={14} />} onClick={() => void redrawBracket(false)}>
                  결선 추첨 다시 하기
                </AdminButton>
                {drawCount > 0 && (
                  <span role="status" className="tm-text-caption font-semibold text-[var(--blue700)] tabular-nums">
                    추첨 시드 #{drawCount} · 대진이 다시 섞였어요
                  </span>
                )}
              </div>
              {assignNow && <>
                {registrations.isError && <p role="alert">참가팀을 불러오지 못했어요.</p>}
                {registrations.isPending && <p role="status">확정 참가팀을 불러오고 있어요.</p>}
                <p className="tm-text-caption text-[var(--text-muted)]">확정 {teams.length}팀 중 {assignedNonEmpty.length}팀 배정 · {Math.max(0, count - assignedNonEmpty.length)}자리 미정 (나중에 대진에서 채울 수 있어요)</p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-2">
                    <AdminButton variant="secondary" size="sm" disabled={teams.length === 0} onClick={() => fillTeams(false)}>
                      참가팀 무작위 배정
                    </AdminButton>
                    {hasAnyAssigned && (
                      <AdminButton variant="secondary" size="sm" onClick={() => { setAssignments([]); mark(); }}>
                        배정 비우기
                      </AdminButton>
                    )}
                  </div>
                  <input
                    type="search"
                    aria-label="팀 이름 검색"
                    value={teamQuery}
                    onChange={(e) => setTeamQuery(e.target.value)}
                    placeholder="팀 이름 검색…"
                    className="tm-input min-h-[44px] w-full sm:w-56"
                    style={inputStyle}
                  />
                </div>
                {format === 'group_knockout' && <details className="space-y-3"><summary className="min-h-11 cursor-pointer tm-text-label">시드팀을 조별로 분산하기</summary>
                  <p className="tm-text-caption">시드 순서대로 서로 다른 조에 배정하고, 남은 팀은 추첨해요. 배정 후 아래에서 직접 수정할 수 있어요.</p>
                  <div className="grid gap-2 sm:grid-cols-2">{groups.map((_, i) => <label key={i} className="tm-text-label">{i + 1}번 시드팀<select className={inputClass} style={inputStyle} value={groupSeeds[i] ?? ''} onChange={(e) => setGroupSeeds(Array.from({ length: groups.length }, (_, j) => j === i ? e.target.value : groupSeeds[j] ?? ''))}><option value="">시드 없음</option>{teams.map(team => <option key={team.id} value={team.id} disabled={groupSeeds.some((id, j) => id === team.id && j !== i)}>{team.teamName ?? '이름 없는 팀'}</option>)}</select></label>)}</div>
                  <AdminButton variant="secondary" size="sm" disabled={teams.length === 0 || !groupSeeds.some(Boolean)} onClick={() => fillTeams(true)}>
                    시드 분산 적용
                  </AdminButton>
                </details>}
                {teams.length === 0 && !hasAnyAssigned ? (
                  <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] px-3 py-2.5 tm-text-caption text-[var(--text-body)]">
                    아직 확정된 참가팀이 없어요. 「빈 대진 먼저 만들기」를 선택하거나 이대로 다음으로 가면 모든 자리가 미정으로 생성돼요.
                  </p>
                ) : (
                  <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 ${assignmentSlots.length > 24 ? 'max-h-96 overflow-y-auto pr-1' : ''}`}>{assignmentSlots.map((label, i) => {
                    const pickedId = assignments[i] ?? '';
                    const options = pickedId && !filteredTeams.some((team) => team.id === pickedId)
                      ? [...filteredTeams, ...teams.filter((team) => team.id === pickedId)]
                      : filteredTeams;
                    return <label key={i} className="tm-text-label">{label}<select className={inputClass} style={inputStyle} value={pickedId} onChange={(e) => { const ids = Array.from({ length: count }, (_, j) => assignments[j] ?? ''); ids[i] = e.target.value; setAssignments(ids); mark(); }}><option value="">팀 선택</option>{options.map((team) => <option key={team.id} value={team.id} disabled={assignments.some((id, j) => id === team.id && j !== i)}>{team.teamName ?? '이름 없는 팀'}</option>)}</select></label>;
                  })}</div>
                )}
                {!validAssignment && <p role="alert" className="tm-text-caption">각 자리에 서로 다른 확정 참가팀을 선택해 주세요.</p>}
              </>}
            </div>}
            {step === 3 && currentPreview && <div className="lg:grid lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)] lg:items-start lg:gap-6">
              <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
                <p className="tm-text-body font-bold">총 {currentPreview.counts.fixtures}경기 · 참가 {input.participantCount}팀 · 부전승 {currentPreview.byeSlots.length}팀</p>
                <p className="tm-text-caption text-[var(--text-muted)]">일정과 장소는 생성 후 경기별로 설정해요. 조별 순위 출처는 결과가 확정된 뒤 실제 팀으로 배정해요.</p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <AdminButton variant="secondary" size="sm" icon={<Shuffle size={14} />} disabled={preview.isPending} onClick={() => void redrawBracket(true)}>
                    결선 추첨 다시 하기
                  </AdminButton>
                  {drawCount > 0 && (
                    <span role="status" className="tm-text-caption font-semibold text-[var(--blue700)] tabular-nums">
                      추첨 시드 #{drawCount} · 대진이 다시 섞였어요
                    </span>
                  )}
                </div>
                {Boolean(currentPreview.warnings?.length) && <div className="space-y-2 border-t border-[var(--border)] pt-3"><ul className="tm-text-caption text-[var(--orange700)]">{currentPreview.warnings!.map((warning) => <li key={warning}>{warning}</li>)}</ul>
                  <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={acknowledgeRematches} onChange={(e) => setAcknowledgeRematches(e.target.checked)} />같은 조 재대결 가능성을 확인했어요.</label>
                </div>}
              </div>
              <div className="mt-4 min-w-0 lg:mt-0">
                <BracketPlanReview plan={currentPreview} input={input} teams={teams} />
              </div>
            </div>}
          </fieldset>
        </div>
      </AdminDialog>
      {ConfirmModal}
    </>
  );
}

function BracketPlanReview({ plan, input, teams }: { plan: FlexibleBracketPreview; input: FlexibleBracketInput; teams: { id: string; teamName?: string | null }[] }) {
  const entrySlots = input.kind === 'knockout' ? [...plan.slots].sort((a, b) => a.position - b.position) : plan.slots.filter((slot) => slot.kind === 'ENTRY');
  const slotLabel = (key: string) => {
    const slot = plan.slots.find((row) => row.key === key)!;
    const registration = input.registrationIds?.[entrySlots.indexOf(slot)] ?? null;
    const team = registration ? teams.find((row) => row.id === registration)?.teamName : undefined;
    const group = plan.groups.find((row) => row.key === (slot.sourceGroupKey ?? slot.groupKey));
    const unassignedSuffix = input.registrationIds && !slot.sourceGroupKey && registration === null ? ' · 미정' : '';
    const fallback = slot.sourceGroupKey ? `${group?.name} ${slot.position}위` : `${group?.phase === 'group' ? `${group.name} ` : ''}${slot.position}번 자리${unassignedSuffix}`;
    return `${team ?? fallback}${slot.byeSortOrder != null ? ' · 부전승' : ''}`;
  };
  return <div className="grid gap-3 md:grid-cols-2">
    {plan.groups.map((group, idx) => <details key={group.key} open={plan.fixtures.length <= 40 || idx === 0} className="rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-3">
      <summary className="min-h-11 cursor-pointer tm-text-label font-bold text-[var(--text-strong)]">{group.name}{group.advanceCount ? ` · 상위 ${group.advanceCount}팀 진출` : ''}</summary>
      <ul className="mt-2 grid gap-1.5">{plan.fixtures.filter((fixture) => fixture.groupKey === group.key).map((fixture) => <li key={fixture.key} className="rounded-lg border border-[var(--border)] bg-[var(--card-surface)] px-2.5 py-1.5 tm-text-caption font-medium text-[var(--text-body)]">
        #{fixture.fixtureNumber} · {(['HOME', 'AWAY'] as const).map((side) => {
          const slot = side === 'HOME' ? fixture.homeSlotKey : fixture.awaySlotKey;
          if (slot) return slotLabel(slot);
          const edge = plan.edges.find((row) => row.targetFixtureKey === fixture.key && row.targetSide === side);
          return `#${plan.fixtures.find((row) => row.key === edge?.sourceFixtureKey)?.fixtureNumber} ${edge?.outcome === 'LOSER' ? '패자' : '승자'}`;
        }).join(' vs ')}
      </li>)}</ul>
    </details>)}
  </div>;
}
