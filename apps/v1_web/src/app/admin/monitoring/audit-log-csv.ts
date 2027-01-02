import { adminActionLabel, adminTargetTypeLabel } from '@/lib/admin-labels';
import { formatAdminDateTimeShort } from '@/lib/date-utils';
import type { V1AdminLog, V1AdminStatusChangeLog } from '@/types/api';

const FORMULA_PREFIX = /^[ \t\r\n]*[=+\-@]|^[\t\r]/;

/** RFC 4180 CSV 이스케이프 + 엑셀 수식 인젝션 방어. */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (FORMULA_PREFIX.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

export function buildActionAuditCsv(rows: ReadonlyArray<V1AdminLog>, includeGameName: boolean): string {
  const headers = [
    '시각',
    '대상',
    '액션',
    '액션 코드',
    '대상 ID',
    '실행자',
    ...(includeGameName ? ['경기명'] : []),
    '사유',
  ];
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) =>
      [
        formatAdminDateTimeShort(row.createdAt),
        adminTargetTypeLabel(row.targetType),
        adminActionLabel(row.actionType),
        row.actionType,
        row.targetId ?? '',
        row.adminUserId ?? row.actorUserId ?? '',
        ...(includeGameName ? [row.gameName ?? ''] : []),
        row.reason ?? '',
      ]
        .map(escapeCsvCell)
        .join(','),
    ),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

export function buildStatusAuditCsv(rows: ReadonlyArray<V1AdminStatusChangeLog>): string {
  const headers = ['시각', '대상', '이전 상태', '변경 상태', '대상 ID', '실행자', '사유'];
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) =>
      [
        formatAdminDateTimeShort(row.createdAt),
        adminTargetTypeLabel(row.targetType),
        row.fromStatus,
        row.toStatus,
        row.targetId,
        row.adminUserId ?? row.actorUserId ?? '',
        row.reason ?? '',
      ]
        .map(escapeCsvCell)
        .join(','),
    ),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

export function downloadCsvFile(csv: string, filename: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Safari/WebKit은 클릭 직후 비동기 다운로드 핸드오프를 시작하므로 동기 revoke 시 다운로드가 실패할 수 있다.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
