'use client';

import Link from 'next/link';
import { adminAuditActorHref, adminAuditTargetHref } from '@/lib/admin-audit-links';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { useModalA11y } from '@/components/v1-ui/use-modal-a11y';
import { useV1AdminActionLogs, useV1AdminOperationAudits } from '@/hooks/admin/use-v1-admin-console';
import { useV1AdminStatusChangeLogs } from '@/hooks/admin/use-v1-admin-moderation';
import type { AdminListFilters, V1AdminLog, V1AdminStatusChangeLog } from '@/types/api';
import { adminActionLabel, adminTargetTypeLabel, OPERATION_AUDIT_FILTER_TARGET_TYPES } from '@/lib/admin-labels';
import { formatAdminDateTimeShort } from '@/lib/date-utils';
import {
  AdminButton,
  AdminDataTable,
  AdminEmpty,
  AdminFilterBar,
  AdminSearchInput,
  AdminStatusPill,
  AdminUnderlineTabs,
} from '@/components/admin';
import { useAdminListQuery } from '@/hooks/use-admin-list-query';
import { buildActionAuditCsv, buildStatusAuditCsv, downloadCsvFile } from './audit-log-csv';

// ── Types ─────────────────────────────────────────────────────────────────
/** 필터 칩으로 고를 수 있는 값. 서버가 기록하는 targetType 전체가 아니라 자주 쓰는 것만이다. */
type TargetTypeFilter =
  | (typeof OPERATION_AUDIT_FILTER_TARGET_TYPES)[number]
  | ''
  | 'user'
  | 'match'
  | 'team'
  | 'team_match'
  | 'tournament'
  | 'admin'
  | 'notice'
  | 'popup'
  | 'inquiry';

interface FilterOption {
  value: TargetTypeFilter;
  label: string;
}

type TabKey = 'action' | 'operation' | 'status' | 'game';

interface Tab {
  key: TabKey;
  label: string;
}

// ── Constants ─────────────────────────────────────────────────────────────
/**
 * 필터 칩은 **자주 쓰는 대상만** 고른 목록이다. 백엔드가 기록하는 targetType 은 40종이
 * 넘어서(관리자 설정·약관·푸시 로그 등) 전부 칩으로 늘어놓으면 고르기 더 어려워진다 —
 * 여기 없는 값은 '전체'에 그대로 포함된다.
 */
const TARGET_TYPE_OPTIONS: FilterOption[] = [
  { value: '', label: '전체' },
  { value: 'user', label: '회원' },
  { value: 'match', label: '매치' },
  { value: 'team', label: '팀' },
  { value: 'team_match', label: '팀매치' },
  { value: 'tournament', label: '대회' },
  { value: 'admin', label: '관리자' },
  { value: 'notice', label: '공지' },
  { value: 'popup', label: '팝업' },
  { value: 'inquiry', label: '문의' },
];

const OPERATION_TARGET_TYPE_OPTIONS: FilterOption[] = [
  { value: '', label: '전체' },
  ...OPERATION_AUDIT_FILTER_TARGET_TYPES.map((value) => ({ value, label: adminTargetTypeLabel(value) })),
];

const TABS: Tab[] = [
  { key: 'action', label: '운영 활동' },
  { key: 'operation', label: '운영 감사' },
  { key: 'game', label: '경기 시작 취소' },
  { key: 'status', label: '상태 변경' },
];

// ── Helpers ───────────────────────────────────────────────────────────────
function shortId(id: string | null | undefined): string {
  if (!id) return '—';
  return `${id.slice(0, 8)}…`;
}

/** ID 는 축약해 보여주되 전문을 title 로 달아 둔다 — 축약본만으로는 대상을 특정할 수 없다. */
function IdCell({ id, href }: { id: string | null | undefined; href?: string | null }) {
  if (!id) return <span className="text-[var(--text-muted)]">—</span>;
  const cls = 'font-mono text-[length:var(--font-size-micro)]';
  // 링크를 걸 수 있는 대상만 링크가 된다 — 상세 화면이 없거나 targetId 가 그 라우트의
  // id 가 아닌 타입은 그대로 텍스트다(잘못된 링크는 없는 링크보다 나쁘다).
  if (!href) {
    return <span className={`${cls} text-[var(--text-muted)]`} title={id}>{shortId(id)}</span>;
  }
  return (
    <Link
      href={href}
      onClick={(event) => event.stopPropagation()}
      title={id}
      className={`${cls} text-[var(--blue700)] underline underline-offset-2 hover:bg-[var(--blue50)] rounded px-0.5 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2`}
    >
      {shortId(id)}
    </Link>
  );
}

/** 사유는 길면 잘리되 전문을 title 로 보존한다(카드에서는 한 글자만 남아 의미가 사라졌다). */
function ReasonCell({ reason }: { reason: string | null | undefined }) {
  if (!reason) return <span className="text-[var(--text-muted)]">—</span>;
  return (
    <span className="block max-w-[220px] truncate text-[var(--text-muted)]" title={reason}>
      {reason}
    </span>
  );
}

const PAGE_SIZE = 20;

function toKstDayStart(dateStr: string): string | undefined {
  return dateStr ? `${dateStr}T00:00:00+09:00` : undefined;
}

function toKstDayEnd(dateStr: string): string | undefined {
  return dateStr ? `${dateStr}T23:59:59.999+09:00` : undefined;
}

function todayStamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

/**
 * 로그 상세. 목록은 폭을 아끼려 ID 를 8자로 줄이고 사유를 잘라 두는데, 조사할 때 필요한 건
 * 잘리지 않은 값이다 — 행을 누르면 전문과 before/after 를 여기서 펼친다.
 */
function LogDetailModal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  // 조건부 마운트형이라 open은 항상 true — 공용 훅으로 옮기며 이 모달에 없던
  // focus trap과 닫을 때 포커스 복원(WCAG 2.4.3)도 함께 얻는다.
  const { dialogRef, initialFocusRef: closeRef, onBackdropClick } = useModalA11y<HTMLButtonElement>({
    open: true,
    onClose,
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--scrim-dark-32)] backdrop-blur-[2px]"
      onClick={onBackdropClick}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="audit-log-detail-title"
        className="flex max-h-[85vh] w-full max-w-[560px] flex-col overflow-hidden rounded-2xl bg-[var(--card-surface)] shadow-[0_8px_32px_rgba(20,28,45,0.14)]"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <h2 id="audit-log-detail-title" className="truncate text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">
            {title}
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex gap-3 py-2">
      <dt className="w-[92px] shrink-0 text-[length:var(--font-size-label)] text-[var(--text-muted)]">{label}</dt>
      <dd className="min-w-0 flex-1 break-all text-[length:var(--font-size-body-sm)] text-[var(--text-strong)]">{value}</dd>
    </div>
  );
}

function StateBlock({ label, value }: { label: string; value: unknown }) {
  if (value === null || value === undefined) return null;
  return (
    <section className="mt-4">
      <h3 className="mb-2 text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">{label}</h3>
      <pre className="max-h-[220px] overflow-auto rounded-xl bg-[var(--surface-soft)] p-3 font-mono text-[length:var(--font-size-micro)] leading-relaxed text-[var(--text-body)]">
        {JSON.stringify(value, null, 2)}
      </pre>
    </section>
  );
}

function ActionLogDetailModal({ log, onClose }: { log: V1AdminLog | null; onClose: () => void }) {
  if (!log) return null;
  return (
    <LogDetailModal title={adminActionLabel(log.actionType)} onClose={onClose}>
      <dl>
        <DetailRow label="시각" value={formatAdminDateTimeShort(log.createdAt)} />
        <DetailRow label="대상" value={adminTargetTypeLabel(log.targetType)} />
        <DetailRow label="대상 ID" value={<span className="font-mono">{log.targetId ?? '—'}</span>} />
        <DetailRow label="실행자" value={<span className="font-mono">{log.adminUserId ?? log.actorUserId ?? '—'}</span>} />
        <DetailRow label="액션" value={<span className="font-mono">{log.actionType}</span>} />
        {log.gameName ? <DetailRow label="경기명" value={log.gameName} /> : null}
        {log.actionType === 'GAME_REVERT_START' ? null : <DetailRow label="사유" value={log.reason ?? '—'} />}
      </dl>
      <StateBlock label="변경 전" value={log.beforeState} />
      <StateBlock label="변경 후" value={log.afterState} />
    </LogDetailModal>
  );
}

function StatusLogDetailModal({
  log,
  onClose,
}: {
  log: V1AdminStatusChangeLog | null;
  onClose: () => void;
}) {
  if (!log) return null;
  return (
    <LogDetailModal
      title={`${adminTargetTypeLabel(log.targetType)} 상태 변경`}
      onClose={onClose}
    >
      <dl>
        <DetailRow label="시각" value={formatAdminDateTimeShort(log.createdAt)} />
        <DetailRow label="대상" value={adminTargetTypeLabel(log.targetType)} />
        <DetailRow label="대상 ID" value={<span className="font-mono">{log.targetId}</span>} />
        <DetailRow
          label="변경"
          value={
            <span className="flex items-center gap-2">
              <AdminStatusPill status={log.fromStatus} />
              <span className="text-[var(--text-muted)]" aria-hidden="true">→</span>
              <AdminStatusPill status={log.toStatus} />
            </span>
          }
        />
        <DetailRow
          label="실행자"
          value={<span className="font-mono">{log.adminUserId ?? log.actorUserId ?? '—'}</span>}
        />
        <DetailRow label="사유" value={log.reason ?? '—'} />
      </dl>
    </LogDetailModal>
  );
}

// ── Action log panel ──────────────────────────────────────────────────────
function ActionLogPanel({
  targetType,
  searchQuery,
  fromDate,
  toDate,
  gameStartReverts = false,
  operationAudits = false,
}: {
  targetType: TargetTypeFilter;
  searchQuery: string;
  fromDate: string;
  toDate: string;
  gameStartReverts?: boolean;
  operationAudits?: boolean;
}) {
  // 커서 누적("더 보기") 대신 페이지 단위 교체다. 로그는 "어디쯤 보고 있는지"와 총량을
  // 알아야 조사가 되는데, 누적 목록은 그 감각을 주지 못한다.
  // 페이지 상태·리셋·pagination 조립은 공용 훅 소관 — 두 패널이 각자 재구현하던 로직.
  const { page, resetToFirstPage, buildPagination } = useAdminListQuery({ pageSize: PAGE_SIZE });
  const [selected, setSelected] = useState<V1AdminLog | null>(null);

  useEffect(() => {
    resetToFirstPage();
  }, [targetType, searchQuery, fromDate, toDate, resetToFirstPage]);

  const fromIso = toKstDayStart(fromDate);
  const toIso = toKstDayEnd(toDate);
  const filters: AdminListFilters = {
    ...(targetType ? { targetType } : {}),
    ...(searchQuery ? { q: searchQuery } : {}),
    ...(fromIso ? { from: fromIso } : {}),
    ...(toIso ? { to: toIso } : {}),
    page,
    limit: PAGE_SIZE,
  };

  const actionQuery = useV1AdminActionLogs(filters, gameStartReverts, !operationAudits);
  const operationQuery = useV1AdminOperationAudits(filters, operationAudits);
  const { data, isPending, isFetching, isError, refetch } = operationAudits ? operationQuery : actionQuery;
  const rows = data?.items ?? [];
  const pageInfo = data?.pageInfo;

  const errorMessage = isError && rows.length === 0 ? '감사 로그를 불러오지 못했어요.' : undefined;
  const tabKey = gameStartReverts ? 'game' : operationAudits ? 'operation' : 'action';

  function handleExportCsv() {
    if (rows.length === 0) return;
    const csv = buildActionAuditCsv(rows, gameStartReverts || operationAudits);
    downloadCsvFile(csv, `teameet-audit-${tabKey}-${todayStamp()}.csv`);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <AdminButton
          type="button"
          variant="secondary"
          size="sm"
          icon={<Download size={14} aria-hidden="true" />}
          disabled={rows.length === 0 || isFetching}
          onClick={handleExportCsv}
        >
          CSV 내보내기
        </AdminButton>
      </div>
      {/* 로그는 시간 축을 따라 훑는 데이터다. 카드 그리드로는 같은 항목끼리 세로로
          정렬되지 않아 비교가 안 되고, 좁은 카드 폭에 맞추느라 시각·ID·사유가 모두
          잘려 나갔다(사유는 한 글자만 남았다). 데스크톱은 표, 모바일은 카드 스택으로
          렌더하는 AdminDataTable 로 옮긴다. */}
      <AdminDataTable<V1AdminLog>
        rows={rows}
        keyExtractor={(r) => r.actionLogId}
        tableMaxWidth="max-w-none"
        fitContainer
        stickyActions={false}
        renderMobileCard={(row) => (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <AdminStatusPill status={row.targetType} label={adminTargetTypeLabel(row.targetType)} />
              <span className="shrink-0 text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
                {formatAdminDateTimeShort(row.createdAt)}
              </span>
            </div>
            <p className="truncate text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
              {adminActionLabel(row.actionType)}
            </p>
            {row.gameName ? (
              <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-body)]">{row.gameName}</p>
            ) : null}
            {row.reason ? (
              <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">{row.reason}</p>
            ) : null}
          </div>
        )}
        columns={[
          {
            key: 'createdAt',
            header: '시각',
            width: 'w-[140px]',
            sortValue: (row) => row.createdAt,
            render: (row) => (
              <span className="whitespace-nowrap text-[var(--text-muted)]">{formatAdminDateTimeShort(row.createdAt)}</span>
            ),
          },
          {
            key: 'targetType',
            header: '대상',
            width: 'w-[112px]',
            sortValue: (row) => adminTargetTypeLabel(row.targetType),
            render: (row) => (
              <AdminStatusPill status={row.targetType} label={adminTargetTypeLabel(row.targetType)} />
            ),
          },
          {
            key: 'action',
            header: '액션',
            sortValue: (row) => adminActionLabel(row.actionType),
            render: (row) => (
              // 나머지 열이 고정 폭이라, 최소 폭이 없으면 좁은 화면에서 이 열만 한 글자 폭까지 눌린다.
              <span className="block min-w-[140px] break-keep font-medium text-[var(--text-strong)]">{adminActionLabel(row.actionType)}</span>
            ),
          },
          {
            key: 'targetId',
            header: '대상 ID',
            width: 'w-[120px]',
            sortValue: (row) => row.targetId ?? '',
            render: (row) => <IdCell id={row.targetId} href={adminAuditTargetHref(row.targetType, row.targetId)} />,
          },
          {
            key: 'adminUserId',
            header: '실행자',
            width: 'w-[120px]',
            sortValue: (row) => row.adminUserId ?? row.actorUserId ?? '',
            render: (row) => <IdCell id={row.adminUserId ?? row.actorUserId} href={adminAuditActorHref(row.actorUserId)} />,
          },
          ...(gameStartReverts || operationAudits
            ? [{ key: 'gameName', header: '경기명', sortValue: (row: V1AdminLog) => row.gameName ?? '', render: (row: V1AdminLog) => <ReasonCell reason={row.gameName} /> }]
            : []),
          // 경기 시작 취소 명령은 사유를 받지 않아 그 탭에는 채울 값이 없다.
          ...(gameStartReverts
            ? []
            : [{ key: 'reason', header: '사유', sortValue: (row: V1AdminLog) => row.reason ?? '', render: (row: V1AdminLog) => <ReasonCell reason={row.reason} /> }]),
        ]}
        loading={isPending && rows.length === 0}
        empty={
          <AdminEmpty
            title="로그가 없어요"
            description="해당 조건의 운영 활동이 없어요."
          />
        }
        error={errorMessage}
        onRetry={() => void refetch()}
        skeletonRows={8}
        onRowClick={setSelected}
        rowClickLabel={(row) => `${adminActionLabel(row.actionType)} 로그 상세 보기`}
        pagination={buildPagination(pageInfo, isFetching)}
      />

      <ActionLogDetailModal log={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

// ── Status change log panel ───────────────────────────────────────────────
function StatusLogPanel({
  targetType,
  searchQuery,
  fromDate,
  toDate,
}: {
  targetType: TargetTypeFilter;
  searchQuery: string;
  fromDate: string;
  toDate: string;
}) {
  const { page, resetToFirstPage, buildPagination } = useAdminListQuery({ pageSize: PAGE_SIZE });
  const [selected, setSelected] = useState<V1AdminStatusChangeLog | null>(null);

  useEffect(() => {
    resetToFirstPage();
  }, [targetType, searchQuery, fromDate, toDate, resetToFirstPage]);

  const fromIso = toKstDayStart(fromDate);
  const toIso = toKstDayEnd(toDate);
  const filters: AdminListFilters = {
    ...(targetType ? { targetType } : {}),
    ...(searchQuery ? { q: searchQuery } : {}),
    ...(fromIso ? { from: fromIso } : {}),
    ...(toIso ? { to: toIso } : {}),
    page,
    limit: PAGE_SIZE,
  };

  const { data, isPending, isFetching, isError, refetch } = useV1AdminStatusChangeLogs(filters);
  const rows = data?.items ?? [];
  const pageInfo = data?.pageInfo;

  const errorMessage =
    isError && rows.length === 0 ? '상태 변경 로그를 불러오지 못했어요.' : undefined;

  function handleExportCsv() {
    if (rows.length === 0) return;
    const csv = buildStatusAuditCsv(rows);
    downloadCsvFile(csv, `teameet-audit-status-${todayStamp()}.csv`);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <AdminButton
          type="button"
          variant="secondary"
          size="sm"
          icon={<Download size={14} aria-hidden="true" />}
          disabled={rows.length === 0 || isFetching}
          onClick={handleExportCsv}
        >
          CSV 내보내기
        </AdminButton>
      </div>
      <AdminDataTable<V1AdminStatusChangeLog>
        rows={rows}
        keyExtractor={(r) => r.statusChangeLogId}
        tableMaxWidth="max-w-none"
        fitContainer
        stickyActions={false}
        renderMobileCard={(row) => (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <AdminStatusPill status={row.targetType} label={adminTargetTypeLabel(row.targetType)} />
              <span className="shrink-0 text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
                {formatAdminDateTimeShort(row.createdAt)}
              </span>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
              <AdminStatusPill status={row.fromStatus} />
              <span className="text-[var(--text-muted)] text-[length:var(--font-size-micro)]" aria-hidden="true">→</span>
              <AdminStatusPill status={row.toStatus} />
            </div>
            {row.reason ? (
              <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">{row.reason}</p>
            ) : null}
          </div>
        )}
        rowTone={(row) =>
          row.toStatus === 'cancelled' || row.toStatus === 'blocked' || row.toStatus === 'deleted'
            ? 'danger'
            : row.toStatus === 'suspended' || row.toStatus === 'withdrawal_pending'
              ? 'warning'
              : undefined
        }
        columns={[
          {
            key: 'createdAt',
            header: '시각',
            width: 'w-[140px]',
            sortValue: (row) => row.createdAt,
            render: (row) => (
              <span className="whitespace-nowrap text-[var(--text-muted)]">{formatAdminDateTimeShort(row.createdAt)}</span>
            ),
          },
          {
            key: 'targetType',
            header: '대상',
            width: 'w-[112px]',
            sortValue: (row) => adminTargetTypeLabel(row.targetType),
            render: (row) => (
              <AdminStatusPill status={row.targetType} label={adminTargetTypeLabel(row.targetType)} />
            ),
          },
          {
            key: 'transition',
            header: '변경',
            sortValue: (row) => `${row.fromStatus ?? ''}→${row.toStatus ?? ''}`,
            render: (row) => (
              <span className="flex items-center gap-1 flex-wrap">
                <AdminStatusPill status={row.fromStatus} />
                <span className="text-[var(--text-muted)] text-[length:var(--font-size-micro)]" aria-hidden="true">→</span>
                <AdminStatusPill status={row.toStatus} />
              </span>
            ),
          },
          {
            key: 'targetId',
            header: '대상 ID',
            width: 'w-[120px]',
            sortValue: (row) => row.targetId ?? '',
            render: (row) => <IdCell id={row.targetId} href={adminAuditTargetHref(row.targetType, row.targetId)} />,
          },
          {
            key: 'actor',
            header: '실행자',
            width: 'w-[120px]',
            sortValue: (row) => row.adminUserId ?? row.actorUserId ?? '',
            render: (row) => (
              <IdCell
                id={row.adminUserId ?? row.actorUserId}
                href={row.adminUserId ? null : adminAuditActorHref(row.actorUserId)}
              />
            ),
          },
          {
            key: 'reason',
            header: '사유',
            sortValue: (row) => row.reason ?? '',
            render: (row) => <ReasonCell reason={row.reason} />,
          },
        ]}
        loading={isPending && rows.length === 0}
        empty={
          <AdminEmpty
            title="로그가 없어요"
            description="해당 조건의 상태 변경 기록이 없어요."
          />
        }
        error={errorMessage}
        onRetry={() => void refetch()}
        skeletonRows={8}
        onRowClick={setSelected}
        rowClickLabel={(row) => `${adminTargetTypeLabel(row.targetType)} 상태 변경 상세 보기`}
        pagination={buildPagination(pageInfo, isFetching)}
      />

      <StatusLogDetailModal log={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

// ── View ──────────────────────────────────────────────────────────────────
/**
 * 감사 로그 본문(운영 활동/상태 변경 세그먼트 + 대상 필터 + 패널).
 * /admin/audit 전용 페이지였다가 모니터링 허브(/admin/monitoring?tab=audit)의
 * 탭 본문으로 이식됐다 — 페이지 헤더는 허브가 소유하므로 여기엔 없다.
 */
export function AuditLogView() {
  const [activeTab, setActiveTab] = useState<TabKey>('action');
  const [targetType, setTargetType] = useState<TargetTypeFilter>('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  function handleTabChange(tab: TabKey) {
    setActiveTab(tab);
    setTargetType(''); // Reset filter on tab switch
  }

  const hasFilters = Boolean(search.trim() || fromDate || toDate || targetType);

  function handleResetFilters() {
    setSearch('');
    setDebouncedSearch('');
    setFromDate('');
    setToDate('');
    setTargetType('');
  }

  return (
    <>
      {/* ── Tab underline bar (Option A AdminUnderlineTabs) ─────────────── */}
      <AdminUnderlineTabs<TabKey>
        idPrefix="audit"
        ariaLabel="감사 로그 종류"
        items={TABS}
        activeKey={activeTab}
        onChange={handleTabChange}
        className="mb-3.5"
      />

      {/* ── Search + Date range bar ─────────────────────────────────────── */}
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="min-w-[220px] flex-1">
          <AdminSearchInput
            label="감사 로그 검색"
            placeholder="대상 ID·액션·사유 검색"
            value={search}
            onChange={setSearch}
          />
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]">시작일</span>
          <input
            type="date"
            aria-label="시작일"
            value={fromDate}
            max={toDate || undefined}
            onChange={(event) => setFromDate(event.target.value)}
            className="h-[36px] rounded-lg border border-[var(--border)] bg-[var(--card-surface)] px-2.5 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-body-sm)] text-[var(--text-strong)] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]">종료일</span>
          <input
            type="date"
            aria-label="종료일"
            value={toDate}
            min={fromDate || undefined}
            onChange={(event) => setToDate(event.target.value)}
            className="h-[36px] rounded-lg border border-[var(--border)] bg-[var(--card-surface)] px-2.5 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-body-sm)] text-[var(--text-strong)] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </label>
        {hasFilters ? (
          <AdminButton type="button" variant="ghost" size="sm" onClick={handleResetFilters}>
            필터 초기화
          </AdminButton>
        ) : null}
      </div>

      {/* ── Target type filter chips — 수제 칩을 공용 AdminFilterBar 로 교체.
          마크업이 AdminFilterBar 의 statusOptions 렌더와 구조적으로 동일했다. ── */}
      {activeTab !== 'game' && <div className="mb-5">
        <AdminFilterBar
          variant="plain"
          hideSearch
          searchValue=""
          onSearchChange={() => undefined}
          statusGroupLabel="대상 유형 필터"
          statusOptions={activeTab === 'operation' ? OPERATION_TARGET_TYPE_OPTIONS : TARGET_TYPE_OPTIONS}
          activeStatus={targetType}
          onStatusChange={(value) => setTargetType(value as TargetTypeFilter)}
        />
      </div>}

      {/* ── Tab panels ───────────────────────────────────────────── */}
      {TABS.map((tab) => (
        <div
          key={tab.key}
          id={`audit-panel-${tab.key}`}
          role="tabpanel"
          aria-labelledby={`audit-tab-${tab.key}`}
          hidden={activeTab !== tab.key}
        >
          {tab.key === 'game' ? (
            activeTab === 'game' && (
              <ActionLogPanel
                targetType=""
                searchQuery={debouncedSearch}
                fromDate={fromDate}
                toDate={toDate}
                gameStartReverts
              />
            )
          ) : tab.key === 'operation' ? (
            activeTab === 'operation' && (
              <ActionLogPanel
                targetType={targetType}
                searchQuery={debouncedSearch}
                fromDate={fromDate}
                toDate={toDate}
                operationAudits
              />
            )
          ) : tab.key === 'action' ? (
            activeTab === 'action' && (
              <ActionLogPanel
                targetType={targetType}
                searchQuery={debouncedSearch}
                fromDate={fromDate}
                toDate={toDate}
              />
            )
          ) : (
            activeTab === 'status' && (
              <StatusLogPanel
                targetType={targetType}
                searchQuery={debouncedSearch}
                fromDate={fromDate}
                toDate={toDate}
              />
            )
          )}
        </div>
      ))}
    </>
  );
}
