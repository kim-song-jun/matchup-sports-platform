'use client';

import { useEffect, useState } from 'react';
import { ShieldCheck, ShieldMinus, Shield, RotateCcw } from 'lucide-react';
import {
  useV1AdminMe,
  useV1AdminAdmins,
  useV1GrantAdmin,
  useV1UpdateAdminRole,
  useV1RemoveAdminFromRoster,
} from '@/hooks/admin/use-v1-admin-console';
import { useV1AdminUsers } from '@/hooks/admin/use-v1-admin-moderation';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { formatAdminDate } from '@/lib/date-utils';
import { adminErrorMessage } from '@/lib/admin-error-messages';
import { useAdminListQuery } from '@/hooks/use-admin-list-query';
import {
  ADMIN_FIELD_LABEL_BASE_CLASS,
  ADMIN_TEXTAREA_CLASS,
  AdminBoardListSkeleton,
  AdminButton,
  AdminDialog,
  AdminPageHeader,
  AdminFilterBar,
  AdminDataTable,
  AdminRowMenu,
  AdminSelect,
  AdminStatusPill,
  AdminReasonModal,
  AdminEmpty,
  STATUS_META,
  useAdminToast,
  AdminToasts,
} from '@/components/admin';
import { EntityPicker, type EntityPickerItem } from '@/components/admin/entity-picker';
import type { V1AdminRow } from '@/types/api';

const ADMIN_STATUS_FILTER_OPTIONS = [
  { value: '', label: '전체' },
  { value: 'active', label: '활성' },
  { value: 'suspended', label: '정지' },
  { value: 'revoked', label: '회수' },
];

function formatUserTitle(row: {
  nickname: string | null;
  displayName: string | null;
  onboardingStatus?: string | null;
}): string {
  if (row.nickname || row.displayName) return row.nickname ?? row.displayName ?? '';
  if (row.onboardingStatus === 'social_terms_required') return '가입 진행 중 · 약관 미동의';
  if (row.onboardingStatus === 'social_profile_required') return '가입 진행 중 · 프로필 미완료';
  return '프로필 없음';
}

// ── Role badge ─────────────────────────────────────────────────────────────
function AdminRoleBadge({ role }: { role: 'owner' | 'ops' | 'support' }) {
  if (role === 'owner') {
    return (
      <span className="inline-flex items-center gap-1 bg-[var(--blue50)] text-[var(--blue700)] text-[length:var(--font-size-micro)] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap">
        <ShieldCheck size={11} aria-hidden="true" />
        최고운영자
      </span>
    );
  }
  if (role === 'ops') {
    return (
      <span className="inline-flex items-center gap-1 bg-[var(--surface-soft)] text-[var(--text-body)] text-[length:var(--font-size-micro)] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap">
        <Shield size={11} aria-hidden="true" />
        운영
      </span>
    );
  }
  // support
  return (
    <span className="tm-on-tint inline-flex items-center gap-1 bg-[var(--surface-soft)] text-[var(--text-muted)] text-[length:var(--font-size-micro)] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap">
      <ShieldMinus size={11} aria-hidden="true" />
      지원
    </span>
  );
}

// ── Grant modal (user-search + role + reason) ──────────────────────────────
interface GrantModalProps {
  open: boolean;
  onClose: () => void;
  onGrantSuccess: () => void;
  onShowToast: (message: string, variant?: 'success' | 'error') => void;
}

function GrantModal({ open, onClose, onGrantSuccess, onShowToast }: GrantModalProps) {
  const [query, setQuery] = useState('');
  const [pickedUser, setPickedUser] = useState<EntityPickerItem | null>(null);
  const [role, setRole] = useState<'ops' | 'support'>('ops');
  const [reason, setReason] = useState('');
  const [grantError, setGrantError] = useState<string | null>(null);

  const grantMutation = useV1GrantAdmin();

  const { data: usersPage, isPending: usersPending } = useV1AdminUsers(
    query ? { q: query, limit: 10 } : undefined,
  );

  // Reset on open (검색어·선택·역할·사유 초기화 + 검색창 초기 포커스는 EntityPicker가
  // ref 전달을 지원하지 않아 훅의 initialFocusRef로 옮길 수 없다 — 기존 방식 유지)
  useEffect(() => {
    if (open) {
      setQuery('');
      setPickedUser(null);
      setRole('ops');
      setReason('');
      setGrantError(null);
      const t = setTimeout(() => document.getElementById('grant-user-search')?.focus(), 60);
      return () => clearTimeout(t);
    }
  }, [open]);

  const trimmedReason = reason.trim();
  const canSubmit = !!pickedUser && trimmedReason.length > 0 && !grantMutation.isPending;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || !pickedUser) return;
    setGrantError(null);
    grantMutation.mutate(
      { userId: pickedUser.id, adminRole: role, reason: trimmedReason },
      {
        onSuccess: () => {
          onShowToast('운영자를 추가했어요.', 'success');
          onGrantSuccess();
          onClose();
        },
        onError: (err) => {
          setGrantError(adminErrorMessage(err, '운영자 추가에 실패했어요.'));
        },
      },
    );
  }

  const userItems: EntityPickerItem[] = (usersPage?.items ?? []).map((user) => ({
    id: user.userId,
    label: user.adminRole ? `${formatUserTitle(user)} (이미 운영자)` : formatUserTitle(user),
    description: user.email ?? undefined,
  }));

  return (
    <AdminDialog
      open={open}
      onClose={() => !grantMutation.isPending && onClose()}
      title="운영자 추가"
      size="md"
      pending={grantMutation.isPending}
      footer={
        <>
          <AdminButton
            variant="subtle"
            onClick={() => !grantMutation.isPending && onClose()}
            disabled={grantMutation.isPending}
          >
            취소
          </AdminButton>
          <AdminButton
            type="submit"
            form="grant-admin-form"
            variant="primary"
            disabled={!canSubmit}
            aria-disabled={!canSubmit}
          >
            {grantMutation.isPending ? '처리 중…' : '운영자 추가'}
          </AdminButton>
        </>
      }
    >
      <form id="grant-admin-form" onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="grant-user-search" className={ADMIN_FIELD_LABEL_BASE_CLASS}>
            회원 검색
          </label>
          <EntityPicker
            id="grant-user-search"
            value={pickedUser}
            onChange={setPickedUser}
            items={userItems}
            onSearch={setQuery}
            loading={usersPending}
            placeholder="닉네임 또는 이메일 검색"
            disabled={grantMutation.isPending}
            emptyText="결과가 없어요."
          />
        </div>

        <AdminSelect
          id="grant-role"
          label="부여할 역할"
          fullWidth
          value={role}
          onChange={(val) => setRole(val as 'ops' | 'support')}
          disabled={grantMutation.isPending}
          options={[
            { value: 'ops', label: '운영 — 상태 변경 등 쓰기 권한 포함' },
            { value: 'support', label: '지원 — 읽기 전용' },
          ]}
        />

        <div className="flex flex-col gap-1.5">
          <label htmlFor="grant-reason" className={ADMIN_FIELD_LABEL_BASE_CLASS}>
            부여 사유{' '}
            <span className="text-[var(--red700)]" aria-hidden="true">*</span>
            <span className="sr-only">(필수)</span>
          </label>
          <textarea
            id="grant-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            rows={3}
            disabled={grantMutation.isPending}
            placeholder="부여 사유를 입력해 주세요."
            className={`${ADMIN_TEXTAREA_CLASS} resize-none`}
            aria-required="true"
          />
          <p className="text-right text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
            {reason.length} / 500
          </p>
        </div>

        {grantError ? (
          <p role="alert" className="rounded-lg bg-[var(--tint-red)] px-3 py-2 text-[length:var(--font-size-caption)] text-[var(--red700)]">
            {grantError}
          </p>
        ) : null}
      </form>
    </AdminDialog>
  );
}

// ── Role-change action modal state ─────────────────────────────────────────
type AdminAction = 'changeRole' | 'revoke' | 'reactivate';

interface ActionModalState {
  row: V1AdminRow;
  action: AdminAction;
}

const PAGE_SIZE = 20;

// ── Page ──────────────────────────────────────────────────────────────────
export default function AdminAdminsPage() {
  const { data: adminMe, isPending: mePending } = useV1AdminMe();

  // 검색 debounce·상태 필터·page 리셋·페이지네이션 조립은 공용 훅이 담당한다.
  // (이 페이지는 검색 미지원이라 hideSearch 유지 — 훅의 상태 필터·페이지 리셋만 쓴다.)
  const { activeStatus, setActiveStatus, filters, buildPagination } = useAdminListQuery({
    pageSize: PAGE_SIZE,
  });

  // Modal state
  const [grantModalOpen, setGrantModalOpen] = useState(false);
  const [actionModal, setActionModal] = useState<ActionModalState | null>(null);

  const { toasts, showToast } = useAdminToast();
  const { confirm, ConfirmModal } = useConfirm();
  const removeAdmin = useV1RemoveAdminFromRoster();
  async function confirmRemoval(row: V1AdminRow) {
    const confirmed = await confirm({
      title: '관리자 명단에서 영구 삭제할까요?',
      details: [row.nickname ?? row.displayName, row.email].filter(Boolean).join(' · ') || row.userId,
      message: '명단에서 삭제하면 되돌릴 수 없어요. 회원 계정과 이전 운영 기록은 유지돼요.',
      confirmationText: '영구 삭제',
      confirmLabel: '영구 삭제',
      tone: 'danger',
    });
    if (confirmed) removeAdmin.mutate(row.userId, {
      onSuccess: () => showToast('관리자 명단에서 삭제했어요.', 'success'),
      onError: (err) => showToast(adminErrorMessage(err, '삭제하지 못했어요.'), 'error'),
    });
  }
  const updateAdminRole = useV1UpdateAdminRole();

  const {
    data: firstPage,
    isPending: listPending,
    isFetching: listFetching,
    isError,
    error,
    refetch,
  } = useV1AdminAdmins(filters);

  // ── Loading / gate states ────────────────────────────────────────────────
  if (mePending) {
    return <AdminBoardListSkeleton rows={5} />;
  }

  // Owner-only gate: non-owners get access denied inside the page
  if (adminMe && adminMe.adminRole !== 'owner') {
    return (
      <AdminEmpty
        title="최고운영자 전용이에요"
        description="이 페이지는 최고운영자만 접근할 수 있어요. 권한을 확인해 주세요."
      />
    );
  }

  // ── Data ─────────────────────────────────────────────────────────────────
  const rows = firstPage?.items ?? [];
  const pageInfo = firstPage?.pageInfo;
  const statusOptions = ADMIN_STATUS_FILTER_OPTIONS.map((option) => ({
    ...option,
    count: option.value ? firstPage?.summary.byStatus[option.value] : firstPage?.summary.total,
  }));

  const myAdminUserId = adminMe?.adminUserId;

  // Role-change modal submit
  function handleActionSubmit(status: string, reason: string) {
    if (!actionModal) return;
    const { row, action } = actionModal;

    let vars: Parameters<typeof updateAdminRole.mutate>[0];
    if (action === 'revoke') {
      vars = { userId: row.userId, status: 'revoked', reason };
    } else if (action === 'reactivate') {
      vars = { userId: row.userId, status: 'active', reason };
    } else {
      // changeRole: status from the select (ops / support)
      vars = { userId: row.userId, adminRole: status as 'ops' | 'support', reason };
    }

    const successMessage =
      action === 'revoke' ? '권한을 회수했어요.' :
      action === 'reactivate' ? '권한을 재부여했어요.' :
      '역할을 변경했어요.';

    updateAdminRole.mutate(vars, {
      onSuccess: () => {
        setActionModal(null);
        showToast(successMessage, 'success');
      },
      onError: (err) => {
        showToast(adminErrorMessage(err, '처리에 실패했어요.'), 'error');
      },
    });
  }

  // Role change status options (only ops / support are assignable, not owner)
  const roleChangeOptions = [
    { value: 'ops', label: '운영' },
    { value: 'support', label: '지원' },
  ];

  const errorMessage = isError
    ? adminErrorMessage(error, '운영자 목록을 불러오지 못했어요.')
    : undefined;

  // Determine initial status option for action modal
  function actionModalConfig(modal: ActionModalState): {
    title: string;
    currentStatus?: string;
    statusOptions: { value: string; label: string }[];
  } {
    if (modal.action === 'revoke') {
      return {
        title: '운영자 회수',
        currentStatus: 'revoked',
        statusOptions: [{ value: 'revoked', label: '회수' }],
      };
    }
    if (modal.action === 'reactivate') {
      return {
        title: '권한 재부여',
        currentStatus: 'active',
        statusOptions: [{ value: 'active', label: '활성화' }],
      };
    }
    // changeRole
    return {
      title: '역할 변경',
      currentStatus: modal.row.adminRole === 'ops' ? 'support' : 'ops',
      statusOptions: roleChangeOptions,
    };
  }

  return (
    <>
      <AdminPageHeader
        eyebrow="설정"
        title="관리자 관리"
        description="운영자·지원 권한을 부여하고 관리해요."
        action={
          <AdminButton
            variant="primary"
            icon={<ShieldCheck size={16} aria-hidden="true" />}
            onClick={() => setGrantModalOpen(true)}
          >
            운영자 추가
          </AdminButton>
        }
      />

      <div className="tm-content-enter flex flex-col gap-4">
        <AdminFilterBar hideSearch searchValue={''} onSearchChange={() => undefined} statusOptions={statusOptions} activeStatus={activeStatus} onStatusChange={setActiveStatus} />

        {/* Card list */}
        <AdminDataTable<V1AdminRow>
          rows={rows}
          keyExtractor={(row) => row.adminUserId}
          tableMaxWidth="max-w-none"
          fitContainer
          stickyActions={false}
          rowTone={(row) =>
            row.status === 'revoked' ? 'danger' : row.status === 'suspended' ? 'warning' : undefined
          }
          renderMobileCard={(row) => (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <AdminRoleBadge role={row.adminRole} />
                  <AdminStatusPill status={row.status} />
                </div>
                <span className="shrink-0 text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
                  부여 {formatAdminDate(row.grantedAt)}
                </span>
              </div>
              <p className="truncate text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
                {formatUserTitle(row)}
              </p>
              {row.email ? (
                <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                  {row.email}
                </p>
              ) : null}
            </div>
          )}
          columns={[
            {
              key: 'user',
              header: '운영자',
              sortValue: (row) => formatUserTitle(row),
              render: (row) => (
                <div className="min-w-0">
                  <span className="block truncate font-medium text-[var(--text-strong)]">
                    {formatUserTitle(row)}
                  </span>
                  {row.email ? (
                    <span className="block truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]" title={row.email}>
                      {row.email}
                    </span>
                  ) : null}
                </div>
              ),
            },
            {
              key: 'adminRole',
              header: '권한',
              width: 'w-[112px]',
              sortValue: (row) => (row.adminRole === 'owner' ? '최고운영자' : row.adminRole === 'ops' ? '운영' : '지원'),
              render: (row) => <AdminRoleBadge role={row.adminRole} />,
            },
            {
              key: 'status',
              header: '상태',
              width: 'w-[88px]',
              sortValue: (row) => STATUS_META[row.status]?.label ?? row.status,
              render: (row) => <AdminStatusPill status={row.status} />,
            },
            {
              key: 'grantedAt',
              header: '부여',
              width: 'w-[112px]',
              sortValue: (row) => row.grantedAt,
              render: (row) => (
                <span className="whitespace-nowrap text-[var(--text-muted)]">
                  {formatAdminDate(row.grantedAt)}
                </span>
              ),
            },
            {
              key: 'revokedAt',
              header: '회수',
              width: 'w-[112px]',
              render: (row) => (
                <span className="whitespace-nowrap text-[var(--text-muted)]">
                  {row.revokedAt ? formatAdminDate(row.revokedAt) : '—'}
                </span>
              ),
            },
          ]}
          renderActions={(row) => {
            // Hide actions for owner rows — owner role cannot be changed via UI
            if (row.adminRole === 'owner') return null;
            // Hide actions for own row (self-modification guard)
            if (row.adminUserId === myAdminUserId) return null;

            return row.status === 'active' ? (
              <AdminRowMenu
                label={row.nickname ?? '운영자'}
                actions={[
                  {
                    key: 'change-role',
                    label: '역할 변경',
                    onSelect: () => setActionModal({ row, action: 'changeRole' }),
                  },
                  {
                    key: 'revoke',
                    label: '권한 회수',
                    destructive: true,
                    onSelect: () => setActionModal({ row, action: 'revoke' }),
                  },
                ]}
              />
            ) : row.status === 'revoked' ? (
              <AdminRowMenu label={row.nickname ?? '운영자'} actions={[
                { key: 'reactivate', label: '재부여', onSelect: () => setActionModal({ row, action: 'reactivate' }) },
                { key: 'remove', label: '관리자 명단에서 영구 삭제', destructive: true, onSelect: () => void confirmRemoval(row) },
              ]} />
            ) : (
              <AdminButton
                variant="accent"
                size="sm"
                icon={<RotateCcw size={13} aria-hidden="true" />}
                onClick={() => setActionModal({ row, action: 'reactivate' })}
                aria-label={`${row.nickname ?? '운영자'} 권한 재부여`}
              >
                재부여
              </AdminButton>
            );
          }}
          loading={listPending && rows.length === 0}
          empty={
            <AdminEmpty
              title="운영자가 없어요"
              description="운영자 추가 버튼을 눌러 운영자를 등록해 보세요."
            />
          }
          error={errorMessage}
          onRetry={() => void refetch()}
          skeletonRows={5}
          pagination={buildPagination(pageInfo, listFetching)}
        />
      </div>

      {ConfirmModal}
      {/* Grant modal */}
      <GrantModal
        open={grantModalOpen}
        onClose={() => setGrantModalOpen(false)}
        onGrantSuccess={() => {
          void refetch();
        }}
        onShowToast={showToast}
      />

      {/* Role-change / revoke / reactivate modal */}
      {actionModal && (
        <AdminReasonModal
          open={true}
          {...actionModalConfig(actionModal)}
          onSubmit={handleActionSubmit}
          onClose={() => {
            if (!updateAdminRole.isPending) setActionModal(null);
          }}
          pending={updateAdminRole.isPending}
        />
      )}

      {/* Toasts */}
      <AdminToasts toasts={toasts} />
    </>
  );
}
