'use client';

import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Archive, FilePlus2, Save, ScrollText, Send, ShieldCheck } from 'lucide-react';
import {
  AdminButton,
  AdminEmpty,
  AdminSearchInput,
  AdminSelect,
  AdminStatusPill,
  AdminTableSkeleton,
  AdminToasts,
  useAdminToast,
} from '@/components/admin';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useUnsavedChangesGuard } from '@/components/v1-ui/use-unsaved-changes-guard';
import {
  useV1AdminTerms,
  useV1ChangeAdminTermsStatus,
  useV1CreateAdminTermsPolicy,
  useV1CreateAdminTermsVersion,
  useV1UpdateAdminTermsDraft,
  useV1UpdateAdminTermsPolicy,
} from '@/hooks/admin/use-v1-admin-console';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { TermsDocumentBody } from '@/components/auth/terms-document-body';
import type {
  V1AdminTermsDocument,
  V1AdminTermsPlacementPayload,
  V1AdminTermsPolicy,
  V1ManagedTermsContext,
  V1ManagedTermsRequirement,
} from '@/types/api';

const contextLabel: Record<V1ManagedTermsContext, string> = {
  signup: '회원가입',
  tournament_application: '대회 신청',
  footer: '하단 메뉴',
};
const requirementLabel: Record<V1ManagedTermsRequirement, string> = {
  required: '필수',
  optional: '선택',
  display_only: '열람 전용',
};
const statusLabel = { draft: '초안', published: '발행', archived: '보관' } as const;

function requirementsForContext(context: V1ManagedTermsContext): V1ManagedTermsRequirement[] {
  return context === 'footer' ? ['display_only'] : ['required', 'optional'];
}

function nextVersion(value: string) {
  const match = /^v(\d+)\.(\d+)$/.exec(value.trim());
  return match ? `v${match[1]}.${Number(match[2]) + 1}` : '';
}

function localDate(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

type DocumentForm = {
  documentId: string | null;
  version: string;
  title: string;
  subtitle: string;
  content: string;
  changeSummary: string;
  effectiveAt: string;
  requiresReconsent: boolean;
  enforcementAt: string;
  status: 'draft' | 'published' | 'archived';
};

const emptyDocument: DocumentForm = {
  documentId: null,
  version: '',
  title: '',
  subtitle: '',
  content: '',
  changeSummary: '',
  effectiveAt: '',
  requiresReconsent: true,
  enforcementAt: '',
  status: 'draft',
};

function documentForm(document: V1AdminTermsDocument): DocumentForm {
  return {
    documentId: document.documentId,
    version: document.version,
    title: document.title,
    subtitle: document.subtitle ?? '',
    content: document.content,
    changeSummary: document.changeSummary ?? '',
    effectiveAt: localDate(document.effectiveAt),
    requiresReconsent: document.requiresReconsent,
    enforcementAt: localDate(document.enforcementAt),
    status: document.status,
  };
}

// 이 필드들 중 일부(437~550행)는 bg-[var(--card-surface)]인 "약관 편집" 섹션(412행) 안에
// 중첩된다 — 필드도 card-surface면 카드 안에 묻혀 경계가 안 보인다(전수검수에서 발견).
// --surface-soft 로 구분하고, disabled 는 --card-surface(더 어두움)로 바꿔 "꺼짐" 느낌을 유지한다.
const fieldClass =
  'min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:bg-[var(--card-surface)] disabled:text-[var(--text-muted)]';

/**
 * 약관 관리 본문. /admin/terms 전용 페이지였다가 콘텐츠 허브(/admin/content)의
 * 탭 본문으로 이식됐다(A안, 2026-08-25) — 페이지 헤더는 허브 소유, '새 약관'
 * 버튼은 폼 상태와 묶여 있어 본문 상단 툴바로 옮겼다.
 */
export function TermsView() {
  const codeHintId = useId();
  const [search, setSearch] = useState('');
  const [context, setContext] = useState('');
  const [selectedPolicyId, setSelectedPolicyId] = useState('');
  const [creatingPolicy, setCreatingPolicy] = useState(false);
  const [policyName, setPolicyName] = useState('');
  const [policyActive, setPolicyActive] = useState(true);
  const [placements, setPlacements] = useState<V1AdminTermsPlacementPayload[]>([]);
  const [form, setForm] = useState<DocumentForm>(emptyDocument);
  const [newCode, setNewCode] = useState('');
  const [statusReason, setStatusReason] = useState('');
  const [baselineSnapshot, setBaselineSnapshot] = useState('');

  const serializeTermsState = (state: {
    creatingPolicy: boolean;
    newCode: string;
    policyName: string;
    policyActive: boolean;
    placements: V1AdminTermsPlacementPayload[];
    form: DocumentForm;
  }) => JSON.stringify(state);

  const currentSnapshot = useMemo(
    () => serializeTermsState({ creatingPolicy, newCode, policyName, policyActive, placements, form }),
    [creatingPolicy, newCode, policyName, policyActive, placements, form],
  );
  const isDirty = Boolean(baselineSnapshot) && currentSnapshot !== baselineSnapshot;
  const { UnsavedChangesModal, confirmLeave } = useUnsavedChangesGuard(isDirty);

  const filters = useMemo(
    () => ({ ...(search.trim() ? { q: search.trim() } : {}), ...(context ? { context } : {}) }),
    [search, context],
  );
  const { data, isPending, isError, error, refetch } = useV1AdminTerms(filters);
  const canWrite = useAdminCanWrite();
  const { toasts, showToast } = useAdminToast();

  const updatePolicy = useV1UpdateAdminTermsPolicy();
  const createPolicy = useV1CreateAdminTermsPolicy();
  const createVersion = useV1CreateAdminTermsVersion();
  const updateDraft = useV1UpdateAdminTermsDraft();
  const changeStatus = useV1ChangeAdminTermsStatus();
  const saving =
    updatePolicy.isPending ||
    createPolicy.isPending ||
    createVersion.isPending ||
    updateDraft.isPending ||
    changeStatus.isPending;

  const selected =
    data?.items.find((policy) => policy.policyId === selectedPolicyId) ?? data?.items[0] ?? null;

  useEffect(() => {
    if (!selected || creatingPolicy) return;
    if (selectedPolicyId !== selected.policyId) setSelectedPolicyId(selected.policyId);
    const nextPlacements = selected.placements.map(({ context: placementContext, requirement, displayOrder, isActive }) => ({
      context: placementContext,
      requirement,
      displayOrder,
      isActive,
    }));
    const current =
      selected.documents.find((document) => document.documentId === selected.currentDocumentId) ??
      selected.documents[0];
    const nextForm = current ? documentForm(current) : emptyDocument;
    setPolicyName(selected.name);
    setPolicyActive(selected.isActive);
    setPlacements(nextPlacements);
    setForm(nextForm);
    setStatusReason('');
    setBaselineSnapshot(
      serializeTermsState({
        creatingPolicy: false,
        newCode: '',
        policyName: selected.name,
        policyActive: selected.isActive,
        placements: nextPlacements,
        form: nextForm,
      }),
    );
  }, [selected?.policyId, creatingPolicy]);

  async function selectPolicy(policy: V1AdminTermsPolicy) {
    if (policy.policyId === selectedPolicyId && !creatingPolicy) return;
    if (isDirty && !(await confirmLeave())) return;
    const nextPlacements = policy.placements.map(({ context: placementContext, requirement, displayOrder, isActive }) => ({
      context: placementContext,
      requirement,
      displayOrder,
      isActive,
    }));
    const current =
      policy.documents.find((document) => document.documentId === policy.currentDocumentId) ??
      policy.documents[0];
    const nextForm = current ? documentForm(current) : emptyDocument;
    setCreatingPolicy(false);
    setSelectedPolicyId(policy.policyId);
    setNewCode('');
    setPolicyName(policy.name);
    setPolicyActive(policy.isActive);
    setPlacements(nextPlacements);
    setForm(nextForm);
    setBaselineSnapshot(
      serializeTermsState({
        creatingPolicy: false,
        newCode: '',
        policyName: policy.name,
        policyActive: policy.isActive,
        placements: nextPlacements,
        form: nextForm,
      }),
    );
  }

  async function beginCreatePolicy() {
    if (isDirty && !(await confirmLeave())) return;
    const nextPlacements: V1AdminTermsPlacementPayload[] = [
      { context: 'signup', requirement: 'required', displayOrder: 0, isActive: true },
    ];
    const nextForm: DocumentForm = { ...emptyDocument, version: 'v1.1' };
    setCreatingPolicy(true);
    setSelectedPolicyId('');
    setNewCode('');
    setPolicyName('');
    setPolicyActive(true);
    setPlacements(nextPlacements);
    setForm(nextForm);
    setStatusReason('');
    setBaselineSnapshot(
      serializeTermsState({
        creatingPolicy: true,
        newCode: '',
        policyName: '',
        policyActive: true,
        placements: nextPlacements,
        form: nextForm,
      }),
    );
  }

  async function beginNewVersion() {
    if (!selected) return;
    if (isDirty && !(await confirmLeave())) return;
    const source =
      selected.documents.find((document) => document.documentId === selected.currentDocumentId) ??
      selected.documents[0];
    const nextForm: DocumentForm = {
      documentId: null,
      version: nextVersion(source?.version ?? ''),
      title: source?.title ?? selected.name,
      subtitle: source?.subtitle ?? '',
      content: source?.content ?? '',
      changeSummary: '',
      effectiveAt: '',
      requiresReconsent: true,
      enforcementAt: '',
      status: 'draft',
    };
    setForm(nextForm);
    setStatusReason('');
    setBaselineSnapshot(
      serializeTermsState({
        creatingPolicy: false,
        newCode,
        policyName,
        policyActive,
        placements,
        form: nextForm,
      }),
    );
  }

  function setPlacement(index: number, patch: Partial<V1AdminTermsPlacementPayload>) {
    setPlacements((current) =>
      current.map((placement, placementIndex) =>
        placementIndex === index ? { ...placement, ...patch } : placement,
      ),
    );
  }

  function setPlacementContext(index: number, placementContext: V1ManagedTermsContext) {
    setPlacement(index, {
      context: placementContext,
      requirement: placementContext === 'footer' ? 'display_only' : 'required',
    });
  }

  async function selectDocument(document: V1AdminTermsDocument) {
    if (document.documentId === form.documentId) return;
    if (isDirty && !(await confirmLeave())) return;
    const nextForm = documentForm(document);
    setForm(nextForm);
    setStatusReason('');
    setBaselineSnapshot((prev) => {
      if (!prev) {
        return serializeTermsState({
          creatingPolicy: false,
          newCode,
          policyName,
          policyActive,
          placements,
          form: nextForm,
        });
      }
      const parsed = JSON.parse(prev) as {
        creatingPolicy: boolean;
        newCode: string;
        policyName: string;
        policyActive: boolean;
        placements: V1AdminTermsPlacementPayload[];
        form: DocumentForm;
      };
      return serializeTermsState({ ...parsed, form: nextForm });
    });
  }

  function savePolicySettings() {
    if (!selected || !policyName.trim() || placements.length === 0) return;
    const submittedName = policyName.trim();
    const submittedActive = policyActive;
    const submittedPlacements = placements.map((placement) => ({ ...placement }));
    updatePolicy.mutate(
      {
        policyId: selected.policyId,
        body: { name: submittedName, isActive: submittedActive, placements: submittedPlacements },
      },
      {
        onSuccess: () => {
          setBaselineSnapshot((prev) => {
            if (!prev) return prev;
            const parsed = JSON.parse(prev) as {
              creatingPolicy: boolean;
              newCode: string;
              policyName: string;
              policyActive: boolean;
              placements: V1AdminTermsPlacementPayload[];
              form: DocumentForm;
            };
            return serializeTermsState({
              ...parsed,
              policyName: submittedName,
              policyActive: submittedActive,
              placements: submittedPlacements,
            });
          });
          showToast('약관 노출 설정을 저장했어요.', 'success');
        },
        onError: (mutationError) =>
          showToast(extractOperatorErrorMessage(mutationError, '약관 설정 저장에 실패했어요.'), 'error'),
      },
    );
  }

  function submitDocument(event: FormEvent) {
    event.preventDefault();
    if (!form.version.trim() || !form.title.trim() || !form.content.trim()) {
      showToast('버전, 제목, 본문을 모두 입력해 주세요.', 'error');
      return;
    }
    const body = {
      version: form.version.trim(),
      title: form.title.trim(),
      subtitle: form.subtitle.trim() || undefined,
      content: form.content,
      changeSummary: form.changeSummary.trim() || undefined,
      effectiveAt: form.effectiveAt ? new Date(form.effectiveAt).toISOString() : null,
      requiresReconsent: form.requiresReconsent,
      enforcementAt: form.enforcementAt ? new Date(form.enforcementAt).toISOString() : null,
    };
    if (creatingPolicy) {
      if (!newCode.trim() || !policyName.trim()) {
        showToast('정책 코드와 관리 이름을 입력해 주세요.', 'error');
        return;
      }
      createPolicy.mutate(
        { ...body, code: newCode.trim(), name: policyName.trim(), placements },
        {
          onSuccess: (policy) => {
            const nextPlacements = policy.placements.map(
              ({ context: placementContext, requirement, displayOrder, isActive }) => ({
                context: placementContext,
                requirement,
                displayOrder,
                isActive,
              }),
            );
            const current =
              policy.documents.find((document) => document.documentId === policy.currentDocumentId) ??
              policy.documents[0];
            const nextForm = current ? documentForm(current) : emptyDocument;
            setCreatingPolicy(false);
            setSelectedPolicyId(policy.policyId);
            setNewCode('');
            setPolicyName(policy.name);
            setPolicyActive(policy.isActive);
            setPlacements(nextPlacements);
            setForm(nextForm);
            setBaselineSnapshot(
              serializeTermsState({
                creatingPolicy: false,
                newCode: '',
                policyName: policy.name,
                policyActive: policy.isActive,
                placements: nextPlacements,
                form: nextForm,
              }),
            );
            showToast('새 약관 정책과 첫 초안을 만들었어요.', 'success');
          },
          onError: (mutationError) =>
            showToast(extractOperatorErrorMessage(mutationError, '새 약관 생성에 실패했어요.'), 'error'),
        },
      );
      return;
    }
    if (!selected) return;
    const mutation = form.documentId ? updateDraft : createVersion;
    const variables = form.documentId
      ? { policyId: selected.policyId, documentId: form.documentId, body }
      : { policyId: selected.policyId, body };
    mutation.mutate(variables as never, {
      onSuccess: (policy: V1AdminTermsPolicy) => {
        const saved = form.documentId
          ? policy.documents.find((document) => document.documentId === form.documentId)
          : policy.documents.find((document) => document.version === body.version);
        if (saved) {
          const nextForm = documentForm(saved);
          setForm(nextForm);
          setBaselineSnapshot(
            serializeTermsState({
              creatingPolicy: false,
              newCode,
              policyName,
              policyActive,
              placements,
              form: nextForm,
            }),
          );
        }
        showToast(form.documentId ? '약관 초안을 저장했어요.' : '새 약관 버전을 만들었어요.', 'success');
      },
      onError: (mutationError) =>
        showToast(extractOperatorErrorMessage(mutationError, '약관 버전 저장에 실패했어요.'), 'error'),
    });
  }

  function submitStatus(status: 'published' | 'archived') {
    if (!selected || !form.documentId || !statusReason.trim()) {
      showToast('상태 변경 사유를 입력해 주세요.', 'error');
      return;
    }
    changeStatus.mutate(
      {
        policyId: selected.policyId,
        documentId: form.documentId,
        body: { status, reason: statusReason.trim() },
      },
      {
        onSuccess: (policy) => {
          const changed = policy.documents.find((document) => document.documentId === form.documentId);
          if (changed) {
            const nextForm = documentForm(changed);
            setForm(nextForm);
            setBaselineSnapshot((prev) => {
              if (!prev) return prev;
              const parsed = JSON.parse(prev) as {
                creatingPolicy: boolean;
                newCode: string;
                policyName: string;
                policyActive: boolean;
                placements: V1AdminTermsPlacementPayload[];
                form: DocumentForm;
              };
              return serializeTermsState({ ...parsed, form: nextForm });
            });
          }
          setStatusReason('');
          showToast(status === 'published' ? '새 버전을 발행했어요.' : '약관 버전을 보관했어요.', 'success');
        },
        onError: (mutationError) =>
          showToast(extractOperatorErrorMessage(mutationError, '상태 변경에 실패했어요.'), 'error'),
      },
    );
  }

  const editable = canWrite && (creatingPolicy || form.status === 'draft');
  const errorMessage = isError ? extractOperatorErrorMessage(error, '약관 목록을 불러오지 못했어요.') : null;

  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(300px,0.85fr)_minmax(0,1.65fr)]">
        <section className="min-w-0 space-y-3" aria-label="약관 정책 목록">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">정책 목록</h2>
            <AdminButton
              variant="primary"
              size="sm"
              onClick={beginCreatePolicy}
              disabled={!canWrite || saving}
              icon={<FilePlus2 size={15} aria-hidden="true" />}
            >
              새 약관
            </AdminButton>
          </div>
          <div className="grid gap-2 sm:grid-cols-[1fr_160px]">
            <AdminSearchInput
              label="약관 검색"
              placeholder="정책명·코드 검색"
              value={search}
              onChange={setSearch}
              className="w-full"
            />
            <AdminSelect
              hideLabel
              ariaLabel="노출 위치 필터"
              value={context}
              onChange={setContext}
              options={[
                { value: '', label: '전체 위치' },
                ...Object.entries(contextLabel).map(([value, label]) => ({ value, label })),
              ]}
            />
          </div>
          {isPending ? <AdminTableSkeleton rows={6} /> : null}
          {errorMessage ? (
            <AdminEmpty
              title="약관을 불러오지 못했어요"
              description={errorMessage}
              // 재시도 버튼이 빈 상태 바깥에 따로 떠 있던 것을 표준 action 슬롯으로.
              action={
                <AdminButton
                  variant="secondary"
                  size="sm"
                  onClick={() => void refetch()}
                >
                  다시 시도
                </AdminButton>
              }
            />
          ) : null}
          {!isPending && !errorMessage && data?.items.length === 0 ? (
            <AdminEmpty title="등록된 약관이 없어요" description="새 약관을 만들어 주세요." />
          ) : null}
          <div className="divide-y divide-[var(--list-row-border)] border-y border-[var(--list-row-border)]">
            {data?.items.map((policy) => {
              const current = policy.documents.find((document) => document.documentId === policy.currentDocumentId);
              const active = !creatingPolicy && selected?.policyId === policy.policyId;
              return (
                <button
                  type="button"
                  key={policy.policyId}
                  onClick={() => selectPolicy(policy)}
                  className={[
                    'w-full px-3 py-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]',
                    active ? 'bg-[var(--surface-soft)]' : 'bg-[var(--card-surface)] hover:bg-[var(--card-surface-muted)]',
                  ].join(' ')}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">{policy.name}</p>
                      <p className="mt-0.5 truncate text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{policy.code}</p>
                    </div>
                    <AdminStatusPill
                      status={current?.status ?? 'draft'}
                      label={current ? `${current.version} · ${statusLabel[current.status]}` : '버전 없음'}
                    />
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {policy.placements.map((placement) => (
                      <span key={placement.placementId} className="rounded-full border border-[var(--list-row-border)] px-2 py-0.5 text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                        {contextLabel[placement.context]} · {requirementLabel[placement.requirement]}
                      </span>
                    ))}
                    <span className="rounded-full bg-[var(--blue50)] px-2 py-0.5 text-[length:var(--font-size-micro)] text-[var(--blue700)]">
                      동의 {policy.documents.reduce((sum, document) => sum + document.consentEventCount, 0).toLocaleString('ko-KR')}건
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <section className="min-w-0 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5" aria-label="약관 편집">
          {!selected && !creatingPolicy ? (
            <AdminEmpty title="관리할 약관을 선택해 주세요" description="왼쪽 목록에서 약관을 선택하거나 새 약관을 만드세요." />
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--list-row-border)] pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <ScrollText size={19} className="text-[var(--blue700)]" aria-hidden="true" />
                    <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">{creatingPolicy ? '새 약관 정책' : selected?.name}</h2>
                  </div>
                  <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">발행한 본문은 고칠 수 없어요.</p>
                </div>
                {!creatingPolicy && canWrite ? (
                  <AdminButton
                    variant="subtle"
                    size="sm"
                    onClick={beginNewVersion}
                    icon={<FilePlus2 size={14} aria-hidden="true" />}
                  >
                    새 버전
                  </AdminButton>
                ) : null}
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                {creatingPolicy ? (
                  <label className="space-y-2">
                    <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]">정책 코드</span>
                    <input className={fieldClass} value={newCode} onChange={(event) => setNewCode(event.target.value)} placeholder="예: signup_marketing" disabled={!canWrite} aria-describedby={codeHintId} />
                    <span id={codeHintId} className="block text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                      코드가 signup_marketing 이면 가입 화면의 광고성 정보 수신 동의(선택)가 돼요. 회원가입 위치는 선택으로만 둘 수 있어요.
                    </span>
                  </label>
                ) : null}
                <label className="space-y-2">
                  <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]">관리 이름</span>
                  <input className={fieldClass} value={policyName} onChange={(event) => setPolicyName(event.target.value)} disabled={!canWrite} />
                </label>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">노출 위치</h3>
                  {!creatingPolicy ? (
                    <label className="flex items-center gap-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                      <input type="checkbox" checked={policyActive} onChange={(event) => setPolicyActive(event.target.checked)} disabled={!canWrite} />
                      정책 활성화
                    </label>
                  ) : null}
                </div>
                {/* 편집 중 행 추가·삭제·재정렬은 없다. 변경 가능한 위치 값으로 key를
                    만들면 select가 재마운트되어 키보드 포커스를 잃는다. */}
                {placements.map((placement, index) => (
                  <div key={index} className="flex flex-wrap items-center gap-3 border-b border-[var(--list-row-border)] py-3">
                    <AdminSelect
                      label="노출 위치"
                      value={placement.context}
                      onChange={(val) => setPlacementContext(index, val as V1ManagedTermsContext)}
                      disabled={!canWrite}
                      options={Object.entries(contextLabel).map(([value, label]) => ({ value, label }))}
                    />
                    <AdminSelect
                      label="동의 유형"
                      value={placement.requirement}
                      onChange={(val) => setPlacement(index, { requirement: val as V1ManagedTermsRequirement })}
                      disabled={!canWrite}
                      options={requirementsForContext(placement.context).map((value) => ({ value, label: requirementLabel[value] }))}
                    />
                    <label className="flex items-center gap-2">
                      <span className="whitespace-nowrap text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]">노출 순서</span>
                      <input
                        className="h-[40px] w-[72px] rounded-xl border border-transparent bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)] tabular-nums transition-colors focus:border-[var(--blue500)] focus:bg-[var(--card-surface)] focus:outline-none focus:ring-2 focus:ring-blue-500/15 disabled:cursor-not-allowed disabled:opacity-50"
                        type="number"
                        min={0}
                        max={1000}
                        value={placement.displayOrder}
                        onChange={(event) => setPlacement(index, { displayOrder: Number(event.target.value) })}
                        disabled={!canWrite}
                      />
                    </label>
                    <label className="tm-on-tint flex min-h-[40px] items-center gap-2 px-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                      <input type="checkbox" checked={placement.isActive} onChange={(event) => setPlacement(index, { isActive: event.target.checked })} disabled={!canWrite} />
                      노출
                    </label>
                  </div>
                ))}
                {!creatingPolicy && canWrite ? (
                  <AdminButton
                    variant="secondary"
                    size="sm"
                    onClick={savePolicySettings}
                    disabled={saving}
                    icon={<ShieldCheck size={14} aria-hidden="true" />}
                  >
                    노출 설정 저장
                  </AdminButton>
                ) : null}
              </div>

              {!creatingPolicy && selected ? (
                <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="약관 버전">
                  {selected.documents.map((document) => (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={form.documentId === document.documentId}
                      key={document.documentId}
                      onClick={() => void selectDocument(document)}
                      className={[
                        'min-h-[44px] shrink-0 rounded-xl border px-3 py-2 text-[length:var(--font-size-caption)] font-semibold',
                        form.documentId === document.documentId ? 'border-[var(--blue500)] bg-[var(--blue50)] text-[var(--blue700)]' : 'border-[var(--list-row-border)] text-[var(--text-muted)]',
                      ].join(' ')}
                    >
                      {document.version} · {statusLabel[document.status]} · 동의 {document.consentEventCount.toLocaleString('ko-KR')}
                    </button>
                  ))}
                  {form.documentId === null ? <span className="shrink-0 rounded-xl bg-[var(--tint-orange)] px-3 py-2 text-[length:var(--font-size-caption)] font-semibold text-[var(--orange700)]">새 초안</span> : null}
                </div>
              ) : null}

              <form className="space-y-4" onSubmit={submitDocument}>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="space-y-2">
                    <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]">버전</span>
                    <input className={fieldClass} value={form.version} onChange={(event) => setForm((current) => ({ ...current, version: event.target.value }))} disabled={!editable} placeholder="v1.2" />
                  </label>
                  <label className="space-y-2">
                    <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]">적용 예정일</span>
                    <input className={fieldClass} type="datetime-local" value={form.effectiveAt} onChange={(event) => setForm((current) => ({ ...current, effectiveAt: event.target.value }))} disabled={!editable} />
                  </label>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="space-y-2">
                    <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]">기존 회원 적용 시점</span>
                    <input className={fieldClass} type="datetime-local" value={form.enforcementAt} onChange={(event) => setForm((current) => ({ ...current, enforcementAt: event.target.value }))} disabled={!editable} />
                  </label>
                  <label className="flex min-h-[44px] items-center gap-2 self-end rounded-xl border border-[var(--list-row-border)] px-3 text-[length:var(--font-size-body-sm)] text-[var(--text-body)]">
                    <input type="checkbox" checked={form.requiresReconsent} onChange={(event) => setForm((current) => ({ ...current, requiresReconsent: event.target.checked }))} disabled={!editable} />
                    기존 동의자도 이 버전에 재동의
                  </label>
                </div>
                <label className="block space-y-2">
                  <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]">표시 제목</span>
                  <input className={fieldClass} value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} disabled={!editable} />
                </label>
                <label className="block space-y-2">
                  <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]">서브 타이틀</span>
                  <input className={fieldClass} value={form.subtitle} onChange={(event) => setForm((current) => ({ ...current, subtitle: event.target.value }))} disabled={!editable} placeholder="전체 조회에서 제목 아래에 표시할 설명" />
                </label>
                <label className="block space-y-2">
                  <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]">변경 요약</span>
                  <input className={fieldClass} value={form.changeSummary} onChange={(event) => setForm((current) => ({ ...current, changeSummary: event.target.value }))} disabled={!editable} placeholder="이 버전에서 바뀐 내용을 기록해 주세요." />
                </label>
                <label className="block space-y-2">
                  <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]">약관 본문</span>
                  <textarea className={`${fieldClass} min-h-[320px] resize-y py-3 leading-6`} value={form.content} onChange={(event) => setForm((current) => ({ ...current, content: event.target.value }))} disabled={!editable} />
                </label>

                {editable ? (
                  <AdminButton
                    type="submit"
                    variant="primary"
                    disabled={saving || !canWrite}
                    icon={<Save size={15} aria-hidden="true" />}
                  >
                    {creatingPolicy ? '정책과 초안 만들기' : form.documentId ? '초안 저장' : '새 버전 만들기'}
                  </AdminButton>
                ) : null}
              </form>

              {!creatingPolicy && form.documentId && canWrite && form.status !== 'archived' ? (
                <div className="space-y-3 border-t border-[var(--list-row-border)] pt-4">
                  <label className="block space-y-2">
                    <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]">상태 변경 사유</span>
                    <input className={fieldClass} value={statusReason} onChange={(event) => setStatusReason(event.target.value)} placeholder="감사 로그에 남을 사유" />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {form.status === 'draft' ? (
                      <AdminButton
                        variant="primary"
                        size="sm"
                        onClick={() => submitStatus('published')}
                        disabled={saving}
                        icon={<Send size={14} aria-hidden="true" />}
                      >
                        발행
                      </AdminButton>
                    ) : null}
                    <AdminButton
                      variant="secondary"
                      size="sm"
                      onClick={() => submitStatus('archived')}
                      disabled={saving}
                      icon={<Archive size={14} aria-hidden="true" />}
                    >
                      보관
                    </AdminButton>
                  </div>
                </div>
              ) : null}

              {/* 미리보기 본문은 자체 스크롤 영역에 담는다. 예전에는 약관 전문을 그대로 펼쳐
                  화면 높이가 4,851px(모바일 8.7화면)까지 늘어났고, 정작 편집 폼이 위쪽 20%로
                  밀려 스크롤을 되감아야 했다(2026-08-17 로컬 실측). */}
              <div className="rounded-2xl border border-[var(--list-row-border)] p-4">
                <p className="mb-3 text-[length:var(--font-size-caption)] font-bold text-[var(--text-muted)]">
                  실제 본문 미리보기
                  <span className="ml-2 font-medium text-[var(--text-muted)]">{form.version || '버전 미입력'}</span>
                </p>
                {/* "실제"라는 라벨에 걸맞게 사용자 화면(terms-client)과 같은 컴포넌트를 그대로
                    그린다 — 예전엔 여기만의 타이포그래피(14px leading-7)로 근사치를 그려
                    운영자가 실화면과 다른 모습을 보고 확신하는 결함이 있었다. */}
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="약관 본문 미리보기"
                  className="mx-auto max-h-[420px] max-w-[680px] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-5 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 md:p-7"
                >
                  <TermsDocumentBody
                    title={form.title || '약관 제목'}
                    subtitle={form.subtitle || null}
                    content={form.content || '약관 본문이 여기에 표시돼요.'}
                  />
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
      <AdminToasts toasts={toasts} />
      {UnsavedChangesModal}
    </>
  );
}
