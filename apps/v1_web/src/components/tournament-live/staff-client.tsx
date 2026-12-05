'use client';

import { useMemo, useState } from 'react';
import { MapPin, UserPlus } from 'lucide-react';
import {
  useV1CreateTournamentField,
  useV1ImportTournamentFieldPlaces,
  useV1UpdateTournamentField,
  useV1GrantTournamentStaff,
  useV1RevokeTournamentStaff,
  useV1TournamentFields,
  useV1TournamentStaffAssignments,
} from '@/hooks/use-v1-api';
import { extractErrorMessage, extractErrorMessageUnlessGated } from '@/lib/error-message';
import { formatAdminDateTime } from '@/lib/date-utils';
import { TOURNAMENT_STAFF_ENTRY_LABEL, tournamentStaffEntryDestination } from '@/lib/tournament-staff-entry-label';
import { useTournamentOpsRole } from '@/components/tournament-ops/role-context';
import { OpsPageHeader } from '@/components/tournament-ops/ops-page-header';
import { staffRoleLabel } from '@/components/tournament-ops/badges';
import { GrantStaffModal, type GrantableRoleOption } from '@/components/tournament-ops/grant-staff-modal';
import { RevokeStaffModal } from '@/components/tournament-ops/revoke-staff-modal';
import { AdminEmpty } from '@/components/admin/admin-empty';
import { AdminListSkeleton, AdminTableSkeleton } from '@/components/admin/admin-skeleton';
import { useAdminToast, AdminToasts } from '@/components/admin/admin-toast';
import type {
  V1GrantTournamentStaffPayload,
  V1TournamentField,
  V1TournamentStaffAssignment,
  V1TournamentStaffRole,
} from '@/types/api';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useOperationsTournamentDetail } from './result-public-view';
import { ErrorState, SectionTitle } from '@/components/v1-ui/primitives';

interface Props {
  tournamentId: string;
}

function isActive(assignment: V1TournamentStaffAssignment): boolean {
  if (assignment.revokedAt !== null) return false;
  if (assignment.expiresAt === null) return true;
  return new Date(assignment.expiresAt).getTime() > Date.now();
}

function assignmentStatusLabel(assignment: V1TournamentStaffAssignment): { label: string; tone: 'green' | 'red' | 'gray' } {
  if (assignment.revokedAt !== null) return { label: '해제됨', tone: 'red' };
  if (assignment.expiresAt !== null && new Date(assignment.expiresAt).getTime() <= Date.now()) {
    return { label: '만료됨', tone: 'gray' };
  }
  return { label: '활성', tone: 'green' };
}

const STATUS_TONE_CLASSES = {
  green: 'bg-[var(--green50)] text-[var(--green700)]',
  red: 'bg-[var(--red50)] text-[var(--red700)]',
  gray: 'bg-[var(--surface-soft)] text-[var(--text-muted)]',
} as const;

/** platform_ops는 누구든, tournament_director는 director를 제외한 배정만 해제할 수 있어요. */
function canRevoke(role: V1TournamentStaffRole, target: V1TournamentStaffAssignment): boolean {
  if (!isActive(target)) return false;
  if (role === 'PLATFORM_OPS') return true;
  if (role === 'TOURNAMENT_DIRECTOR') return target.role !== 'TOURNAMENT_DIRECTOR';
  return false;
}

/**
 * 구장 안내 · 등록 · 목록 — #373.
 *
 * 구장은 경기가 실제로 열리는 코트다. 구장 담당자(FIELD_OPERATOR)는 담당 구장이
 * 있어야만 배정되는데(grant-staff-modal.tsx 의 requiresField), 구장을 등록할 화면이 어디에도
 * 없어 선택지가 늘 비어 있었고 배정을 끝낼 수 없었다. 백엔드 POST .../fields 는 이미 있다.
 *
 * 등록은 플랫폼 운영자만 통과한다(tournament-operations-fields.service.ts 의
 * authorizeFieldManagement → FIELD_MANAGEMENT_DENIED). 그래서 폼도 그 역할에만 열고,
 * 대회 운영자에게는 목록과 "누구에게 요청해야 하는지"를 대신 보여준다 — 눌러 보고 403 을
 * 받는 버튼은 만들지 않는다.
 */
function TournamentFieldsSection({
  tournamentId,
  fields,
  isPending,
  canCreate,
  queryError,
  onRetry,
}: {
  tournamentId: string;
  fields: V1TournamentField[];
  isPending: boolean;
  canCreate: boolean;
  queryError?: string;
  onRetry: () => void;
}) {
  // 등록·수정은 canCreate(활성 플랫폼 운영자)만 누르고 이 사람은 게이트 면제라 오류를 그대로 그린다.
  const create = useV1CreateTournamentField(tournamentId);
  const updateField = useV1UpdateTournamentField(tournamentId);
  const importPlaces = useV1ImportTournamentFieldPlaces(tournamentId);
  const [name, setName] = useState('');
  const [editingFieldId, setEditingFieldId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { confirm, ConfirmModal } = useConfirm();

  const trimmedEditName = editingName.trim();
  const isDuplicateEditName =
    editingFieldId !== null &&
    trimmedEditName.length > 0 &&
    fields.some((f) => f.id !== editingFieldId && f.name.trim().toLowerCase() === trimmedEditName.toLowerCase());

  function startEditField(field: V1TournamentField) {
    setError(null);
    setNotice(null);
    setEditingFieldId(field.id);
    setEditingName(field.name);
  }

  function handleRenameSubmit(e: React.FormEvent, field: V1TournamentField) {
    e.preventDefault();
    if (!trimmedEditName || isDuplicateEditName || updateField.isPending) return;
    if (trimmedEditName === field.name.trim()) {
      setEditingFieldId(null);
      return;
    }
    setError(null);
    setNotice(null);
    updateField.mutate(
      { fieldId: field.id, expectedVersion: field.version ?? 0, name: trimmedEditName, syncAssignedFixtures: true },
      {
        onSuccess: (updated) => {
          setEditingFieldId(null);
          setNotice(`${updated.name} 구장 이름을 바꿨어요.`);
        },
        onError: (mutationError) => {
          setError(extractErrorMessage(mutationError, '구장 이름을 바꾸지 못했어요.'));
        },
      },
    );
  }

  function handleToggleFieldActive(field: V1TournamentField) {
    if (updateField.isPending) return;
    const nextActive = field.active === false;
    setError(null);
    setNotice(null);
    updateField.mutate(
      { fieldId: field.id, expectedVersion: field.version ?? 0, active: nextActive },
      {
        onSuccess: (updated) => {
          setNotice(nextActive ? `${updated.name} 구장을 다시 사용해요.` : `${updated.name} 구장을 사용 안 함으로 바꿨어요.`);
        },
        onError: (mutationError) => {
          setError(extractErrorMessage(mutationError, '구장 상태를 바꾸지 못했어요.'));
        },
      },
    );
  }

  const trimmedName = name.trim();
  // Match the server's trimmed/case-insensitive name check before submitting.
  const isDuplicateName = fields.some(
    (field) => field.name.trim().toLowerCase() === trimmedName.toLowerCase() && trimmedName.length > 0,
  );
  const canSubmit = trimmedName.length > 0 && !isDuplicateName && !create.isPending && !importPlaces.isPending && !queryError && !isPending;

  // Confirm the exact name used by both fixture settings and staff assignment.
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    const ok = await confirm({
      title: `'${trimmedName}' 구장을 등록할까요?`,
      message: '등록한 구장을 경기 설정과 스태프 배정에서 선택할 수 있어요.',
      confirmLabel: '등록하기',
    });
    if (!ok) return;
    setError(null);
    setNotice(null);
    create.mutate(
      {
        // scopeKey 는 서버가 만들어 주지 않는 안정 식별자이고 소문자/숫자/-/_ 만 허용한다
        // (CreateTournamentFieldDto 의 SCOPE_KEY_PATTERN). 한국어 이름에서 그 규칙에 맞는
        // 코드를 만들 방법이 없어 충돌하지 않는 값을 대신 만든다 — 운영자가 외울 필요가
        // 없는 내부 키라서 화면에는 이름만 쓴다.
        scopeKey: `field-${Date.now().toString(36)}`,
        name: trimmedName,
        sortOrder: fields.length,
      },
      {
        onSuccess: (field) => {
          setName('');
          setNotice(`${field.name} 구장을 등록했어요.`);
        },
        onError: (mutationError) => {
          setError(extractErrorMessage(mutationError, '구장을 등록하지 못했어요.'));
        },
      },
    );
  }

  return (
    <section
      aria-labelledby="tournament-fields-heading"
      className="bg-[var(--card-surface)] rounded-2xl border border-[var(--list-row-border)] px-4 py-4 flex flex-col gap-3"
    >
      <div className="flex items-start gap-2">
        <span className="text-blue-500 mt-0.5 shrink-0" aria-hidden="true">
          <MapPin size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <div role="heading" aria-level={2}><SectionTitle id="tournament-fields-heading" title="구장" compact /></div>
          <p className="text-[length:var(--font-size-label)] text-[var(--text-muted)] mt-0.5">
            경기 설정과 스태프 배정에서 이 구장을 골라요.
          </p>
        </div>
      </div>

      {queryError ? <ErrorState compact message={queryError} onRetry={onRetry} /> : isPending ? (
        <p className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">구장을 불러오는 중이에요…</p>
      ) : fields.length === 0 ? (
        <p className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">
          아직 등록된 구장이 없어요.{' '}
          {canCreate ? '아래에서 먼저 등록해 주세요.' : '플랫폼 운영자에게 등록을 요청해 주세요.'}
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="list">
          {fields.map((field) => {
            const isEditing = canCreate && editingFieldId === field.id;
            if (isEditing) {
              return (
                <li key={field.id} className="w-full">
                  <form onSubmit={(e) => handleRenameSubmit(e, field)} noValidate className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] p-2">
                    <input
                      type="text"
                      aria-label={`${field.name} 새 이름`}
                      value={editingName}
                      onChange={(e) => setEditingName(e.target.value)}
                      maxLength={120}
                      disabled={updateField.isPending}
                      className="tm-text-input h-[44px] min-h-[44px] min-w-[160px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[var(--text-strong)] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                    <button
                      type="submit"
                      disabled={!trimmedEditName || isDuplicateEditName || updateField.isPending}
                      className="tm-btn tm-btn-sm tm-btn-primary min-h-[44px] px-3"
                    >
                      {updateField.isPending ? '저장 중…' : '저장'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingFieldId(null)}
                      disabled={updateField.isPending}
                      className="tm-btn tm-btn-sm tm-btn-neutral min-h-[44px] px-3"
                    >
                      취소
                    </button>
                  </form>
                </li>
              );
            }
            return (
              <li
                key={field.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--list-row-border)] bg-[var(--surface-soft)]/50 px-3 py-1.5 text-[length:var(--font-size-label)] text-[var(--text-body)]"
              >
                <span className={field.active === false ? 'line-through text-[var(--text-muted)]' : 'font-medium text-[var(--text-strong)]'}>{field.name}</span>
                {field.active === false ? (
                  <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">사용 안 함</span>
                ) : null}
                {canCreate ? (
                  <span className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`${field.name} 이름 변경`}
                      onClick={() => startEditField(field)}
                      disabled={updateField.isPending}
                      className="min-h-[44px] px-1.5 text-[length:var(--font-size-caption)] font-medium text-[var(--blue700)] hover:underline focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
                    >
                      이름 변경
                    </button>
                    <button
                      type="button"
                      aria-label={field.active === false ? `${field.name} 다시 사용` : `${field.name} 사용 안 함`}
                      onClick={() => handleToggleFieldActive(field)}
                      disabled={updateField.isPending}
                      className="min-h-[44px] px-1.5 text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)] hover:text-[var(--text-strong)] hover:underline focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
                    >
                      {field.active === false ? '다시 사용' : '사용 안 함'}
                    </button>
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {canCreate && !queryError && (
        <button type="button" className="tm-btn tm-btn-md tm-btn-outline" disabled={isPending || importPlaces.isPending || create.isPending}
          onClick={() => {
            setError(null); setNotice(null);
            importPlaces.mutate(undefined, {
              onSuccess: (result) => setNotice(`경기 장소 ${result.addedCount}개를 추가했어요. 이미 등록된 장소는 ${result.existingCount}개예요.${result.updatedCount > 0 ? ` 장소 정보 ${result.updatedCount}개를 갱신했어요.` : ''}`),
              onError: (err) => setError(extractErrorMessage(err, '기존 경기 장소를 가져오지 못했어요.')),
            });
          }}>{importPlaces.isPending ? '경기 장소 가져오는 중…' : '기존 경기 장소 추가'}</button>
      )}
      {canCreate && !queryError && (
        <form onSubmit={handleSubmit} noValidate className="flex flex-col sm:flex-row gap-2">
          <label htmlFor="tournament-field-name" className="sr-only">
            구장 이름
          </label>
          <input
            id="tournament-field-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            disabled={create.isPending}
            placeholder="예: 구장 1, A구장"
            aria-invalid={isDuplicateName}
            aria-describedby={isDuplicateName ? 'tournament-field-name-duplicate' : undefined}
            className="h-[44px] min-h-[44px] flex-none sm:flex-1 sm:min-w-0 px-3 text-base sm:text-sm bg-[var(--card-surface)] border border-[var(--border)] rounded-xl text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-colors disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!canSubmit}
            className={[
              'h-[44px] px-4 rounded-xl text-sm font-semibold transition-colors shrink-0',
              'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
              canSubmit
                ? 'bg-[var(--button-fill-primary)] text-[var(--button-text-primary)] hover:bg-[var(--button-fill-primary-hover)]'
                : 'bg-[var(--grey100)] text-[var(--text-caption)] cursor-not-allowed',
            ].join(' ')}
          >
            {create.isPending ? '등록 중…' : '구장 추가'}
          </button>
        </form>
      )}

      {isDuplicateName && (
        <p
          id="tournament-field-name-duplicate"
          className="text-[length:var(--font-size-label)] text-[var(--red700)]"
          role="alert"
        >
          이미 같은 이름의 구장이 있어요. 등록된 구장을 선택하거나 다른 이름을 써주세요.
        </p>
      )}

      {error !== null && (
        <p className="text-[length:var(--font-size-label)] text-[var(--red700)]" role="alert">
          {error}
        </p>
      )}
      {notice !== null && (
        <p className="text-[length:var(--font-size-label)] text-[var(--text-body)]" role="status">
          {notice}
        </p>
      )}
      {ConfirmModal}
    </section>
  );
}

export function StaffClient({ tournamentId }: Props) {
  const role = useTournamentOpsRole();
  const staff = useV1TournamentStaffAssignments(tournamentId);
  const fields = useV1TournamentFields(tournamentId);
  const tournament = useOperationsTournamentDetail(tournamentId);
  const grant = useV1GrantTournamentStaff(tournamentId);
  const revoke = useV1RevokeTournamentStaff(tournamentId);
  const { toasts, showToast, dismiss } = useAdminToast();
  const [onlyActiveStaff, setOnlyActiveStaff] = useState(false);

  const [grantOpen, setGrantOpen] = useState(false);
  const [grantError, setGrantError] = useState<string | null>(null);
  // 토스트는 3.5초 뒤 사라진다 — "배정된 사람이 어디로 들어가면 되는지"는 그 자리에서
  // 전달해야 하는 안내라, 다음 배정 전까지 남는 문장으로 따로 보여준다.
  const [grantNotice, setGrantNotice] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<V1TournamentStaffAssignment | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const canManage = role === 'PLATFORM_OPS' || role === 'TOURNAMENT_DIRECTOR';

  const grantableRoles: GrantableRoleOption[] = useMemo(() => {
    const options: GrantableRoleOption[] = [];
    if (role === 'PLATFORM_OPS') {
      options.push({ value: 'TOURNAMENT_DIRECTOR', label: staffRoleLabel('TOURNAMENT_DIRECTOR') });
    }
    if (canManage) {
      options.push(
        { value: 'FIELD_OPERATOR', label: staffRoleLabel('FIELD_OPERATOR') },
        { value: 'SUPPORT_READONLY', label: staffRoleLabel('SUPPORT_READONLY') },
      );
    }
    return options;
  }, [role, canManage]);

  const fieldNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const field of fields.data?.items ?? []) map.set(field.id, field.name);
    return map;
  }, [fields.data?.items]);

  const items = staff.data?.items ?? [];
  const hasInactiveStaff = items.some((assignment) => !isActive(assignment));
  const visibleItems = onlyActiveStaff ? items.filter(isActive) : items;

  function handleGrantSubmit(payload: V1GrantTournamentStaffPayload) {
    setGrantError(null);
    grant.mutate(payload, {
      onSuccess: () => {
        setGrantOpen(false);
        showToast('스태프를 배정했어요.');
        setGrantNotice(
          `배정했어요. 그분은 마이페이지 → “${TOURNAMENT_STAFF_ENTRY_LABEL}”에서 ${tournamentStaffEntryDestination(payload.role, tournament.data?.kind)} 들어갈 수 있어요.`,
        );
      },
      onError: (error) => {
        // 게이트 오류는 전역 안내 창이 설명한다 — 창 안에 같은 뜻을 한 번 더 그리지 않는다.
        setGrantError(extractErrorMessageUnlessGated(error, '스태프 배정에 실패했어요.'));
      },
    });
  }

  function handleRevokeSubmit(reason: string) {
    if (!revokeTarget) return;
    setRevokeError(null);
    revoke.mutate(
      { assignmentId: revokeTarget.id, payload: { expectedVersion: revokeTarget.version, reason } },
      {
        onSuccess: () => {
          setRevokeTarget(null);
          showToast('배정을 해제했어요.');
        },
        onError: (error) => {
          setRevokeError(extractErrorMessageUnlessGated(error, '배정 해제에 실패했어요.'));
        },
      },
    );
  }

  return (
    <div className="tm-content-enter flex flex-col gap-5">
      <OpsPageHeader
        tournamentTitle={tournament.data?.title}
        title="스태프·구장"
        action={
          canManage ? (
            <button
              type="button"
              onClick={() => {
                setGrantError(null);
                setGrantOpen(true);
              }}
              className="flex items-center gap-2 h-[44px] px-4 rounded-xl bg-[var(--button-fill-primary)] hover:bg-[var(--button-fill-primary-hover)] text-[var(--button-text-primary)] text-[length:var(--font-size-body-sm)] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 shrink-0"
            >
              <UserPlus size={16} aria-hidden="true" />
              스태프 배정
            </button>
          ) : null
        }
      />

      {grantNotice !== null && (
        <p
          role="status"
          className="bg-[var(--blue50)] text-[var(--blue700)] rounded-2xl px-4 py-3 text-[length:var(--font-size-label)] leading-relaxed"
        >
          {grantNotice}
        </p>
      )}

      {staff.isPending ? (
        <>
          <div className="hidden lg:block">
            <AdminTableSkeleton rows={4} cols={5} />
          </div>
          <div className="lg:hidden bg-[var(--card-surface)] rounded-2xl border border-[var(--border)] overflow-hidden">
            <AdminListSkeleton rows={4} />
          </div>
        </>
      ) : staff.isError ? (
        <ErrorState message={extractErrorMessage(staff.error, '스태프 목록을 불러오지 못했어요.')} onRetry={() => void staff.refetch()} />
      ) : items.length === 0 ? (
        <div className="bg-[var(--card-surface)] rounded-2xl border border-[var(--border)] overflow-hidden">
          <AdminEmpty title="배정된 스태프가 없어요" />
        </div>
      ) : (
        <>
          {hasInactiveStaff ? (
            <div className="flex items-center justify-between gap-2">
              <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                표시 {visibleItems.length}명 / 전체 {items.length}명
              </p>
              <button
                type="button"
                aria-pressed={onlyActiveStaff}
                onClick={() => setOnlyActiveStaff((prev) => !prev)}
                className={`inline-flex min-h-[36px] items-center rounded-lg border px-2.5 text-[length:var(--font-size-caption)] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 ${
                  onlyActiveStaff
                    ? 'border-[var(--blue500)] bg-[var(--blue50)] text-[var(--blue700)]'
                    : 'border-[var(--list-row-border)] bg-[var(--card-surface)] text-[var(--text-body)] hover:bg-[var(--surface-soft)]'
                }`}
              >
                활성만 보기
              </button>
            </div>
          ) : null}
          {/* ── 데스크톱 표 (lg+) ────────────────────────────────────── */}
          <div className="hidden lg:block bg-[var(--card-surface)] rounded-2xl border border-[var(--list-row-border)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-max min-w-full text-sm text-[var(--text-body)]">
                <thead className="sticky top-0 bg-[var(--card-surface-muted)] border-b border-[var(--list-row-border)]">
                  <tr>
                    <th scope="col" className="px-4 py-3 text-left font-semibold text-[var(--text-muted)] text-[length:var(--font-size-caption)]">
                      스태프 · 역할
                    </th>
                    <th scope="col" className="px-4 py-3 text-left font-semibold text-[var(--text-muted)] text-[length:var(--font-size-caption)]">
                      담당 범위
                    </th>
                    <th scope="col" className="px-4 py-3 text-left font-semibold text-[var(--text-muted)] text-[length:var(--font-size-caption)]">
                      만료
                    </th>
                    <th scope="col" className="px-4 py-3 text-left font-semibold text-[var(--text-muted)] text-[length:var(--font-size-caption)]">
                      상태
                    </th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold text-[var(--text-muted)] text-[length:var(--font-size-caption)]">
                      작업
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--list-row-border)]">
                  {visibleItems.map((assignment) => {
                    const status = assignmentStatusLabel(assignment);
                    return (
                      <tr key={assignment.id}>
                        <td className="px-4 py-3 align-middle">
                          {/* 담당자를 userId 앞 8자로만 보여주면 표에서 누가 누구인지 알 수 없다.
                              닉네임이 있으면 그것을 보여주고, 없을 때만 종전 식별자 조각으로 남긴다 —
                              닉네임이 공개 신원으로 쓸 수 있는 유일한 값이다(D-03/D-11).
                              같은 역할이 여러 명일 때 행을 구분하는 건 이름이므로 이름을 위에 둔다. */}
                          <p className="font-medium text-[var(--text-strong)]">
                            {assignment.nickname ?? `${assignment.userId.slice(0, 8)}…`}
                          </p>
                          <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{staffRoleLabel(assignment.role)}</p>
                        </td>
                        <td className="px-4 py-3 align-middle">
                          {assignment.fieldId
                            ? fieldNameById.get(assignment.fieldId) ?? '구장'
                            : assignment.fixtureIds.length > 0
                              ? `경기 ${assignment.fixtureIds.length}건`
                              : '대회 전체'}
                        </td>
                        <td className="px-4 py-3 align-middle tabular-nums">
                          {assignment.expiresAt ? formatAdminDateTime(assignment.expiresAt) : '없음'}
                        </td>
                        <td className="px-4 py-3 align-middle">
                          <span
                            className={[
                              'inline-flex items-center rounded-full px-2 py-0.5 text-[length:var(--font-size-caption)] font-medium',
                              STATUS_TONE_CLASSES[status.tone],
                            ].join(' ')}
                          >
                            {status.label}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right align-middle">
                          {canRevoke(role, assignment) && (
                            <button
                              type="button"
                              onClick={() => {
                                setRevokeError(null);
                                setRevokeTarget(assignment);
                              }}
                              className="inline-flex items-center justify-center min-h-[44px] px-3 text-sm text-[var(--red700)] font-semibold focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
                            >
                              해제
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* ── 모바일/태블릿 카드 목록 (<lg) ───────────────────────────── */}
          <ul className="lg:hidden flex flex-col gap-2" role="list">
            {visibleItems.map((assignment) => {
              const status = assignmentStatusLabel(assignment);
              return (
                <li
                  key={assignment.id}
                  className="bg-[var(--card-surface)] rounded-xl border border-[var(--list-row-border)] px-4 py-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      {/* 스태프 목록에서 먼저 찾는 건 "누구"다 — 역할이 제목이면 같은 역할이
                          여러 명일 때 카드가 전부 똑같아 보인다. 이름을 제목으로 올린다.
                          데스크톱 표와 같은 규칙 — 닉네임이 있으면 이름, 없을 때만 식별자 조각. */}
                      <p className="font-medium text-[var(--text-strong)] truncate">
                        {assignment.nickname ?? `${assignment.userId.slice(0, 8)}…`}
                      </p>
                      <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{staffRoleLabel(assignment.role)}</p>
                    </div>
                    <span
                      className={[
                        'inline-flex items-center rounded-full px-2 py-0.5 text-[length:var(--font-size-caption)] font-medium shrink-0',
                        STATUS_TONE_CLASSES[status.tone],
                      ].join(' ')}
                    >
                      {status.label}
                    </span>
                  </div>
                  <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mt-1">
                    {assignment.fieldId
                      ? fieldNameById.get(assignment.fieldId) ?? '구장'
                      : assignment.fixtureIds.length > 0
                        ? `경기 ${assignment.fixtureIds.length}건`
                        : '대회 전체'}
                    {assignment.expiresAt ? ` · ${formatAdminDateTime(assignment.expiresAt)}까지` : ''}
                  </p>
                  {canRevoke(role, assignment) && (
                    <button
                      type="button"
                      onClick={() => {
                        setRevokeError(null);
                        setRevokeTarget(assignment);
                      }}
                      className="mt-2 min-h-[44px] px-3 text-sm text-[var(--red700)] font-semibold border-t border-[var(--border)] pt-2 w-full text-left focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
                    >
                      배정 해제
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      <TournamentFieldsSection
        tournamentId={tournamentId}
        fields={fields.isError ? [] : fields.data?.items ?? []}
        isPending={fields.isPending}
        canCreate={role === 'PLATFORM_OPS'}
        queryError={fields.isError ? extractErrorMessage(fields.error, '구장 목록을 불러오지 못했어요.') : undefined}
        onRetry={() => void fields.refetch()}
      />

      {canManage && (
        <GrantStaffModal
          open={grantOpen}
          onClose={() => setGrantOpen(false)}
          onSubmit={handleGrantSubmit}
          tournamentId={tournamentId}
          roleOptions={grantableRoles}
          tournamentKind={tournament.data?.kind}
          fields={fields.data?.items ?? []}
          canCreateField={role === 'PLATFORM_OPS'}
          pending={grant.isPending}
          errorMessage={grantError}
        />
      )}

      <RevokeStaffModal
        open={revokeTarget !== null}
        onClose={() => setRevokeTarget(null)}
        onSubmit={handleRevokeSubmit}
        targetLabel={
          revokeTarget
            ? `${staffRoleLabel(revokeTarget.role)} (${revokeTarget.nickname ?? `${revokeTarget.userId.slice(0, 8)}…`})`
            : ''
        }
        pending={revoke.isPending}
        errorMessage={revokeError}
      />

      <AdminToasts toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
