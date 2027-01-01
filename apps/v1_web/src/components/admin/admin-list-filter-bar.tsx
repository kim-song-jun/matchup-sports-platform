'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { MD_UP_MEDIA_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { AdminButton } from './admin-button';
import { AdminFilterBar, type AdminFilterBarProps } from './admin-filter-bar';

export interface AdminDetailFilterTag {
  readonly key: string;
  /** 조건 이름과 고른 값이 함께 읽히는 글자 — 예: `공개 여부: 숨김`. */
  readonly label: string;
  readonly onRemove: () => void;
}

export interface AdminListFilterBarProps
  extends Pick<
    AdminFilterBarProps,
    | 'searchLabel'
    | 'searchPlaceholder'
    | 'searchValue'
    | 'onSearchChange'
    | 'statusOptions'
    | 'activeStatus'
    | 'onStatusChange'
  > {
  /** 「상세 필터」 패널의 영역 이름(스크린리더) — 예: `대회 상세 필터`. */
  readonly detailLabel: string;
  /** 768px 이상에서 칩 줄 오른쪽에 그대로 펼쳐 두는 나머지 조건. 없으면 모든 폭에서 「상세 필터」 로 묶는다. */
  readonly inline?: ReactNode;
  /** 768px 미만에서 「상세 필터」 패널 안에 놓는 같은 조건들 — 줄마다 `AdminDetailFilterRow`. */
  readonly panel: ReactNode;
  /** 지금 걸린 상세 조건 하나당 하나. 개수가 「상세 필터」 버튼의 숫자가 되고, 누르면 그 조건만 풀린다. */
  readonly tags: readonly AdminDetailFilterTag[];
  /** 검색어·상태·상세 조건 중 하나라도 걸려 있는지 — 「필터 초기화」 를 보일지 정한다. */
  readonly hasAnyFilter: boolean;
  readonly onReset: () => void;
  /** 패널 아래 줄 왼쪽, 「닫기」 옆에 두는 짧은 안내. */
  readonly panelNote?: ReactNode;
}

/** 패널 안 한 줄 — 조건 이름 아래에 컨트롤을 꽉 채워 놓는다. 컨트롤이 자기 이름(`aria-label`)을 가져야 한다. */
export function AdminDetailFilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span aria-hidden="true" className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">
        {label}
      </span>
      {children}
    </div>
  );
}

/**
 * 어드민 목록의 검색·상태 칩·나머지 조건 줄. 768px 이상은 나머지 조건을 칩 줄 오른쪽에 펼쳐 두고,
 * 폰(또는 `inline` 이 없을 때)은 「상세 필터」 하나로 묶는다(버튼 숫자·걸린 조건 태그·필터 초기화·패널).
 */
export function AdminListFilterBar({ inline, panel, detailLabel, tags, hasAnyFilter, onReset, panelNote, ...bar }: AdminListFilterBarProps) {
  const wide = useMediaQuery(MD_UP_MEDIA_QUERY);
  if (wide && inline !== undefined) {
    return (
      <AdminFilterBar
        {...bar}
        rightSlot={
          <div className="flex flex-wrap items-center gap-1.5">
            {inline}
            {hasAnyFilter ? (
              <AdminButton variant="ghost" size="sm" onClick={onReset} icon={<RotateCcw size={13} aria-hidden="true" />}>
                필터 초기화
              </AdminButton>
            ) : null}
          </div>
        }
      />
    );
  }
  return <DetailFilterBar {...bar} detailLabel={detailLabel} panel={panel} tags={tags} hasAnyFilter={hasAnyFilter} onReset={onReset} panelNote={panelNote} />;
}

type DetailFilterBarProps = Omit<AdminListFilterBarProps, 'inline'>;

function DetailFilterBar({ panel, detailLabel, tags, hasAnyFilter, onReset, panelNote, ...bar }: DetailFilterBarProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const count = tags.length;
  const emphasized = open || count > 0;

  useEffect(() => {
    if (!open) return;
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    function handleOutside(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handleOutside);
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative flex flex-col gap-2.5">
      <AdminFilterBar
        {...bar}
        rightSlot={
          <div className="flex items-center gap-1.5">
            <AdminButton
              variant={emphasized ? 'subtle' : 'secondary'}
              size="sm"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen((prev) => !prev)}
              icon={<SlidersHorizontal size={14} aria-hidden="true" />}
              className={emphasized ? 'ring-1 ring-blue-500/40' : undefined}
            >
              <span>상세 필터</span>
              {count > 0 && (
                <span className="ml-1 rounded-full bg-[var(--static-blue)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-bold tabular-nums leading-none text-[var(--static-white)]">
                  {count}
                </span>
              )}
            </AdminButton>
            {hasAnyFilter ? (
              <AdminButton variant="ghost" size="sm" onClick={onReset} icon={<RotateCcw size={13} aria-hidden="true" />}>
                필터 초기화
              </AdminButton>
            ) : null}
          </div>
        }
      />

      {count > 0 && (
        <div role="group" aria-label="적용된 상세 필터" className="flex flex-wrap items-center gap-1.5">
          {tags.map((tag) => (
            <button
              key={tag.key}
              type="button"
              aria-label={`${tag.label} 해제`}
              onClick={tag.onRemove}
              className="tm-admin-hit relative inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--tint-blue-border)] bg-[var(--blue50)] px-2.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--blue700)] transition-colors hover:bg-[var(--blue100)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
            >
              <span>{tag.label}</span>
              <X size={12} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}

      {open && (
        <div
          id={panelId}
          role="region"
          aria-label={detailLabel}
          className="flex flex-col gap-3.5 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-4"
        >
          {panel}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
            {panelNote ? <div className="tm-text-caption text-[var(--text-muted)]">{panelNote}</div> : <span aria-hidden="true" />}
            <AdminButton variant="subtle" size="sm" onClick={() => setOpen(false)}>
              닫기
            </AdminButton>
          </div>
        </div>
      )}
    </div>
  );
}
