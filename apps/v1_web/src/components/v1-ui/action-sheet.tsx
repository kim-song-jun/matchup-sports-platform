'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useId, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { closeOverlayThenNavigate, overlayLinkClick } from '@/lib/overlay-history';
import { useOverlayScopeClass, withOverlayScope } from './overlay-scope';
import { useModalA11y } from './use-modal-a11y';
import { useScrollEdges } from './use-scroll-edges';

interface ActionSheetActionBase {
  readonly key: string;
  readonly label: string;
  readonly description?: string;
  /** 되돌릴 수 없는 동작은 라벨을 빨강으로 낮춰 다른 행동과 구분한다. */
  readonly destructive?: boolean;
  /** 묶음 이름 — 앞 항목과 다르면 이 항목 위에 소제목을 둔다(예: 되돌리기 어려운 동작을 따로 떼기). */
  readonly groupLabel?: string;
  /** 라벨 왼쪽에 놓는 아이콘/로고. 장식이면 `alt=""`·`aria-hidden` 으로 넘긴다(라벨이 의미를 말한다). */
  readonly icon?: ReactNode;
}

export type ActionSheetAction =
  | (ActionSheetActionBase & {
      readonly onSelect: () => void;
      readonly disabled?: boolean;
      /** 비활성일 때 왜 못 누르는지. 비활성 버튼만 두면 현장에서 이유를 못 찾는다. */
      readonly disabledReason?: string | null;
      /** 있으면 행 오른쪽에 켜짐/꺼짐 스위치를 그리고 `role="switch"` 로 읽힌다(공개 여부처럼 상태를 바로 바꾸는 항목). */
      readonly checked?: boolean;
      readonly href?: undefined;
      readonly externalHref?: undefined;
    })
  | (ActionSheetActionBase & {
      /** 다른 화면으로 가는 항목 — 링크로 그려 새 탭·복사 같은 브라우저 기본 동작을 살린다. */
      readonly href: string;
      readonly onSelect?: undefined;
      readonly disabled?: undefined;
      readonly disabledReason?: undefined;
      readonly checked?: undefined;
      readonly externalHref?: undefined;
    })
  | (ActionSheetActionBase & {
      /** 앱 밖(다른 사이트·지도 앱)으로 가는 항목 — next/link 가 아닌 순수 `<a>` 로 그리고 누르면 시트를 닫는다. */
      readonly externalHref: string;
      /** true 면 새 탭(`noopener noreferrer`). */
      readonly newTab?: boolean;
      readonly href?: undefined;
      readonly onSelect?: undefined;
      readonly disabled?: undefined;
      readonly disabledReason?: undefined;
      readonly checked?: undefined;
    });

export interface ActionSheetProps {
  readonly open: boolean;
  /** 시트 제목 겸 dialog 접근 이름. */
  readonly title: string;
  /** 제목 아래 한 줄 — 누구·무엇에 대한 시트인지(역할·등번호 등). */
  readonly subtitle?: string;
  /** 제목 아래·항목 위의 읽기 전용 영역(진행 막대 같은 요약). */
  readonly header?: ReactNode;
  readonly actions: readonly ActionSheetAction[];
  readonly onClose: () => void;
}

const ROW_CLASS =
  'flex min-h-[56px] w-full flex-row items-center gap-3 rounded-xl border border-[var(--border)] px-4 py-2 text-left transition-colors hover:bg-[var(--surface-soft)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2';

/**
 * ⋯ 더보기 시트 — 자주 누르지 않거나 잘못 누르면 되돌릴 수 없는 동작을 주 조작 줄에서 떼어
 * 둔다(운영 콘솔의 종료 계열, 운영 보드 행의 결과 정정·명단).
 *
 * 열림은 URL 이 아니라 부모의 로컬 상태가 소유한다(그래서 URL 이 소유하는 `BottomSheet` 가
 * 아니라 다른 상태 기반 시트들처럼 `useModalA11y` 를 쓴다). 동작을 고르면 부모가 시트를 먼저
 * 닫아야 뒤이어 뜨는 확인 창과 겹치지 않는다 — 링크 항목은 `overlayLinkClick` 으로 이동하며 시트가 닫힌다.
 */
export function ActionSheet({ open, title, subtitle, header, actions, onClose }: ActionSheetProps) {
  const titleId = useId();
  const scopeClass = useOverlayScopeClass();
  const pathname = usePathname();
  const { dialogRef, onBackdropClick } = useModalA11y<HTMLElement, HTMLDivElement>({ open, onClose });
  // 항목이 제목 밑으로 스크롤됐을 때만 목록 위에 선을 긋는다(쉬는 동안은 선 없이 한 면).
  const { ref: listRef, scrolled } = useScrollEdges<HTMLUListElement>();

  if (!open || typeof document === 'undefined') return null;

  // body 로 올린다 — 스크롤 영역 같은 조상이 스태킹 컨텍스트이면(iOS 웹뷰 등) 안쪽 z-index 가 밖의
  // 하단 고정 CTA·상단바와 겨루지 못해 시트가 그 아래에 깔린다(ConfirmModal 과 같은 이유).
  return createPortal(
    <div
      className={withOverlayScope('fixed inset-0 flex items-end justify-center bg-gray-900/50 sm:items-center sm:p-4', scopeClass)}
      style={{ zIndex: 'var(--z-modal)' }}
      onClick={onBackdropClick}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-[85vh] w-full max-w-[440px] flex-col rounded-t-2xl bg-[var(--card-surface)] p-5 sm:rounded-2xl"
        style={{ paddingBottom: 'calc(20px + var(--v1-shell-safe-bottom, 0px))' }}
      >
        <div className={`flex items-center justify-between gap-2 ${subtitle ? '' : 'mb-3'}`}>
          <h2
            id={titleId}
            className="min-w-0 text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]"
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {subtitle ? (
          <p className="mb-3 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{subtitle}</p>
        ) : null}
        {header ? <div className="mb-3">{header}</div> : null}
        <ul
          ref={listRef}
          className="flex flex-col gap-2 overflow-y-auto overscroll-contain border-t"
          style={{ borderTopColor: scrolled ? 'var(--border)' : 'transparent' }}
        >
          {actions.map((action, index) => (
            <li key={action.key}>
              {action.groupLabel && action.groupLabel !== actions[index - 1]?.groupLabel ? (
                <p className="mb-2 mt-2 text-[length:var(--font-size-caption)] font-bold text-[var(--text-muted)]">{action.groupLabel}</p>
              ) : null}
              {action.externalHref !== undefined ? (
                <a
                  href={action.externalHref}
                  target={action.newTab ? '_blank' : undefined}
                  rel={action.newTab ? 'noopener noreferrer' : undefined}
                  className={ROW_CLASS}
                  onClick={externalLinkClick(action.externalHref, Boolean(action.newTab), onClose)}
                >
                  <ActionLabel action={action}>{action.description}</ActionLabel>
                </a>
              ) : action.href !== undefined ? (
                // 오버레이 안 링크는 일반 push 가 아니라 이 경로로 이동한다 — 시트의 뒤로가기 표식 항목이 새
                // 페이지 앞에 남아 다음 뒤로가기가 죽은 정류장에 서는 것을 막는다.
                <Link href={action.href} className={ROW_CLASS} onClick={overlayLinkClick(action.href, pathname ?? '', onClose)}>
                  <ActionLabel action={action}>{action.description}</ActionLabel>
                </Link>
              ) : (
                <button
                  type="button"
                  disabled={action.disabled}
                  onClick={action.onSelect}
                  className={ROW_CLASS}
                  role={action.checked !== undefined ? 'switch' : undefined}
                  aria-checked={action.checked}
                >
                  <ActionLabel action={action}>
                    {action.disabled && action.disabledReason ? action.disabledReason : action.description}
                  </ActionLabel>
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body,
  );
}

/**
 * 같은 탭에서 바깥으로 나가는 링크는 시트를 닫는 back 과 이동이 겹치면 브라우저가 이동을 취소하거나
 * 되돌아온다 — 닫기의 back 이 끝난 뒤 이동한다. 새 탭·수정키 클릭은 이 페이지 기록을 건드리지 않아 그대로 둔다.
 */
function externalLinkClick(href: string, newTab: boolean, close: () => void) {
  return (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (newTab || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      close();
      return;
    }
    event.preventDefault();
    void closeOverlayThenNavigate(close, () => window.location.assign(href));
  };
}

export function ActionLabel({ action, children }: { action: ActionSheetAction; children: ReactNode }) {
  return (
    <>
      {action.icon ? <span className="flex shrink-0 items-center">{action.icon}</span> : null}
      <span className="flex min-w-0 flex-col items-start">
        <span
          className={[
            'text-[length:var(--font-size-body-sm)] font-bold',
            action.destructive ? 'text-[var(--red700)]' : 'text-[var(--text-strong)]',
          ].join(' ')}
        >
          {action.label}
        </span>
        {children ? (
          <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{children}</span>
        ) : null}
      </span>
      {action.checked !== undefined ? (
        <span aria-hidden="true" className={`tm-toggle ml-auto ${action.checked ? 'tm-toggle-on' : ''}`} />
      ) : null}
    </>
  );
}
