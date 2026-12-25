import type { ReactNode } from 'react';

/**
 * 폰의 운영 보드 머리말. 상단 바가 이미 「운영 보드」라고 말하므로 제목 자리는 대회명·날짜가 쓰고,
 * 이 화면의 h1 이 된다(데스크톱의 `OpsPageHeader` 는 이 컴포넌트가 그려지지 않을 때만 쓰인다).
 * 오른쪽 끝에는 「설정」 패널 하나(`actions`)만 둔다.
 */
export function OperationsBoardPhoneHeader({
  title,
  stats,
  caption,
  blockedReason,
  actions,
}: {
  readonly title: string;
  readonly stats: string;
  readonly caption: string;
  /** 참가자 화면이 404 가 되는 이유 — 있으면 머리말에 글자로 남긴다. */
  readonly blockedReason: string | null;
  readonly actions: ReactNode;
}) {
  return (
    <header className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <h1 title={title} className="truncate text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
          {title}
        </h1>
        <p className="mt-0.5 text-[length:var(--font-size-body-sm)] text-[var(--text-body)]">{stats}</p>
        <p className="text-[length:var(--font-size-caption)] text-[var(--text-body)]">{caption}</p>
        {blockedReason !== null ? (
          <p className="mt-1 text-[length:var(--font-size-label)] text-[var(--text-body)]">{blockedReason}</p>
        ) : null}
      </div>
      {actions}
    </header>
  );
}
