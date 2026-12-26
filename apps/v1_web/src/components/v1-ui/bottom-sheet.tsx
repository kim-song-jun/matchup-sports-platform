'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useId,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { decideBackAction, markAppInitiatedBack, suppressNextPop } from '@/lib/navigation-history';
import { useOverlayScopeClass, withOverlayScope } from './overlay-scope';
import { useModalA11y } from './use-modal-a11y';
import { useScrollEdges } from './use-scroll-edges';

interface BottomSheetBaseProps {
  /**
   * 열림·닫힘의 권위는 계속 URL 이다(A안 계약 1) — 이 값은 컴포넌트가 스스로 소유하는
   * 상태가 아니라, 부모가 URL(검색 파라미터 등)에서 유도해 매 렌더 내려주는 파생값이다.
   * false 가 되면 이 컴포넌트는 즉시 언마운트한다 — 별도 퇴장-지연은 두지 않는다.
   * (실제 소비처 5곳 전부 `.tm-filter-sheet-up` 진입 애니메이션만 쓰고, 퇴장은 URL
   * 이동으로 시트 자체가 걷히는 것으로 대신하는 현재 관행과 동일하다. 퇴장 애니메이션이
   * 필요한 시트 — 알림 상세, 취소 확인 모달 — 는 이 컴포넌트가 아니라 `useModalA11y` 의
   * `mounted`/`closing`을 직접 쓰는 별도 패턴을 그대로 유지한다.)
   */
  open: boolean;
  pending?: boolean;
  /** title 머리의 닫기(✕) 버튼을 그리지 않는다 — 바깥(scrim)·드래그·ESC·뒤로가기로 닫는다(팀원 모집 시트, 2026-12-19). */
  hideClose?: boolean;
  /** 사용자 입력 없이 저절로 열리는 시트는 'dialog' — `useModalA11y` 의 같은 옵션. */
  initialFocus?: 'control' | 'dialog';
  children: ReactNode;
}

type BottomSheetCloseProps =
  | {
      /**
       * 시트를 닫은 목록 URL. 시트가 scrim 을 직접 그리고, 드래그·ESC·scrim·시트 안 링크 이동을 모두
       * 여기서 처리한다 — 목적지가 시트를 열기 전 항목이면 history back, 아니면 replace.
       * push 로 닫으면 항목이 하나 더 쌓여 다음 뒤로가기가 시트를 다시 연다.
       */
      closeHref: string;
      onClose?: undefined;
    }
  | {
      /**
       * URL 이 아닌 부모 상태로 여닫는 시트(상세 화면의 ⋯ 메뉴처럼 확인 창을 위에 겹쳐 띄우는 곳).
       * 뒤로가기 닫기는 오버레이 히스토리가 맡는다. 시트 안 링크는 소비처가 `overlayLinkClick` 으로 처리한다.
       */
      onClose: () => void;
      closeHref?: undefined;
    };

/**
 * `title` 또는 `ariaLabel` 중 하나는 반드시 있어야 한다 — dialog 는 접근 가능한 이름이
 * 필수다(WCAG 4.1.2). 타입 레벨에서 강제해 소비처가 둘 다 빠뜨리는 걸 컴파일 타임에 막는다.
 * 5개 실사용처는 전부 자기 헤더(리셋 링크 포함)를 children 안에서 직접 그리므로 `ariaLabel`
 * 만 넘긴다 — `title` 은 헤더까지 이 컴포넌트가 그려줘야 하는 향후 소비처를 위해 남겨 둔다.
 */
export type BottomSheetProps = BottomSheetBaseProps &
  BottomSheetCloseProps &
  (
    | { title: string; ariaLabel?: string }
    | { title?: undefined; ariaLabel: string }
  );

// 시트 높이 대비 비율로 임계치를 잡는다(A안 계약 2) — 고정 px 값은 시트마다 실제 렌더
// 높이가 달라(필터 옵션 개수·폼 필드 개수 등) 체감 난이도가 들쭉날쭉해진다. 실측 높이의
// 32% 를 넘게 끌어야 닫힌다.
const DRAG_CLOSE_RATIO = 0.32;

// 시트 안의 버튼·링크·스크롤 가능한 입력 위에서 시작한 포인터는 드래그로 삼지 않는다 —
// 안 그러면 "적용하기" 버튼을 누르려는 손가락이 미세하게라도 움직일 때마다 시트가 따라
// 흔들리고, 실기기에서는 탭 인식 자체가 씹힌다.
// label 도 포함한다: 캡처하면 click 이 시트로 재지정돼 label 이 감싼 라디오·체크박스가 선택되지 않는다.
const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, label, [role="button"]';

/**
 * BottomSheet — URL 이 열림·닫힘을 소유하는 필터 시트에 드래그-닫기 손잡이를 더한
 * controlled 컴포넌트(A안). `.tm-filter-sheet` 의 기존 치수·모서리·그림자·진입 애니메이션은
 * 그대로 두고(globals.css), 드래그 중 손가락을 따라가는 동작과 임계치 판정만 더한다.
 *
 * scrim(`<Link href={closeHref}>`)은 이 컴포넌트가 그린다 — JS 없이도 닫히고, JS 가 있으면
 * 시트 안 링크와 같은 규칙(back 또는 replace)으로 닫는다. 드래그 손잡이(`.tm-filter-sheet-handle`)는
 * children 쪽에서 그린다.
 *
 * 스냅 포인트(중간 정지)는 만들지 않는다(A안 계약 3) — 중간 상태는 URL 로 표현할 수
 * 없으므로 임계치 미만이면 무조건 원위치, 초과면 무조건 닫는다.
 */
export function BottomSheet(props: BottomSheetProps) {
  const { open, pending = false, hideClose = false, initialFocus, closeHref, onClose, children, title, ariaLabel } = props;
  const router = useRouter();
  const scopeClass = useOverlayScopeClass();

  const navigate = useCallback(
    (href: string) => {
      if (decideBackAction(href) === 'back') {
        suppressNextPop(); // 같은 목록으로 돌아가는 닫기 — 페이지 전환·스크롤 복원 대상이 아니다.
        markAppInitiatedBack(); // iOS 에서 네이티브 스와이프로 오분류되지 않게.
        router.back();
        return;
      }
      router.replace(href);
    },
    [router],
  );
  const onRequestClose = useCallback(() => {
    if (pending) return;
    if (onClose) onClose();
    else if (closeHref !== undefined) navigate(closeHref);
  }, [closeHref, navigate, onClose, pending]);

  // 시트 안의 링크(칩·초기화·적용·닫기)는 push 대신 navigate 로 — 시트 항목을 쌓지 않는다.
  // 시트 밖 다른 화면으로 나가는 링크는 `data-sheet-exit` 로 표시한다 — 가로채지 않으므로 그 링크 자체의 이동(push)이
  // 돌고, 돌아오면 시트가 열린 그 목록이 남아 있다. replace 로 가로채면 시트 항목이 사라져 돌아올 곳을 잃는다.
  const onLinkClick = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.('a');
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      if (anchor.hasAttribute('data-sheet-exit')) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      event.preventDefault();
      navigate(`${url.pathname}${url.search}`);
    },
    [navigate],
  );
  const idPrefix = useId();
  const titleId = title ? `${idPrefix}-bottom-sheet-title` : undefined;

  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const startYRef = useRef(0);
  const activePointerIdRef = useRef<number | null>(null);

  // 마운트 자체는 이미 부모가(URL 에서 유도한 `open`) 통제하므로, 훅에는 항상 open:true
  // 로 고정해 훅 고유의 지연-언마운트(mounted/closing) 경로는 쓰지 않는다 — ESC·focus
  // trap·스크롤 잠금·초기 포커스만 그대로 재사용한다(모달 접근성 인프라는 이미 검증된
  // 자산이므로 새로 만들지 않는다). backdrop 클릭 닫기는 scrim 이 별도 `<Link>` 이므로
  // 훅의 onBackdropClick 은 쓰지 않는다.
  // 부모 상태로 여는 시트는 실제 open 을 넘겨 오버레이 히스토리(뒤로가기 닫기)에 올린다.
  const { dialogRef, initialFocusRef } = useModalA11y<HTMLButtonElement, HTMLElement>({
    open: onClose ? open : true,
    onClose: onRequestClose,
    pending,
    initialFocus,
    closeOnBack: Boolean(onClose), // URL 시트는 열림이 URL 항목이라 뒤로가기가 이미 닫는다.
  });

  // 시트 자체가 스크롤 상자다. 내용이 고정 머리 밑으로 들어가면 표시를 달아 머리 아래 선을 그린다(globals.css).
  const { ref: scrollEdgesRef, scrolled } = useScrollEdges<HTMLElement>();
  const sheetRef = useCallback(
    (node: HTMLElement | null) => {
      dialogRef.current = node;
      const detach = scrollEdgesRef(node);
      return () => {
        dialogRef.current = null; // 객체 ref 처럼 떼어 낸다 — 모달 훅이 닫힌 뒤 안쪽 여부를 이 값으로 가른다.
        detach?.();
      };
    },
    [dialogRef, scrollEdgesRef],
  );

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (pending) return;
    const target = event.target;
    if (target instanceof Element && target.closest(INTERACTIVE_SELECTOR)) return;
    // 내용이 긴 시트는 본문 스와이프를 스크롤에 양보하고 손잡이에서만 닫는다.
    // 손잡이가 없는 기존 시트는 원래의 드래그 동작을 유지한다.
    const handle = event.currentTarget.querySelector('.tm-filter-sheet-handle');
    if (handle && (!(target instanceof Element) || !handle.contains(target))) return;
    startYRef.current = event.clientY;
    activePointerIdRef.current = event.pointerId;
    setIsDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }, [pending]);

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    // 아래로만 끌린다 — 위로 당겨 늘어나면 안 된다(A안 계약 2).
    setDragOffset(Math.max(0, event.clientY - startYRef.current));
  }, []);

  const endDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (activePointerIdRef.current !== event.pointerId) return;
      activePointerIdRef.current = null;
      setIsDragging(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      const sheetHeight = dialogRef.current?.getBoundingClientRect().height ?? 0;
      const crossedThreshold = sheetHeight > 0 && dragOffset > sheetHeight * DRAG_CLOSE_RATIO;
      if (crossedThreshold && !pending) {
        // 부모가 네비게이션으로 실제로 닫는다 — 이 오프셋 값은 그대로 둔다. 즉시 0 으로
        // 되돌리면 닫히기 직전 한 프레임 동안 시트가 제자리로 튀었다가 사라져 보인다.
        onRequestClose();
        return;
      }
      // 임계치 미달 — 제자리로 복귀한다. is-dragging 클래스를 뗀 지금부터 `.tm-filter-sheet`
      // 의 transition 이 다시 적용되므로 CSS 가 자연스럽게 되돌려준다.
      setDragOffset(0);
    },
    [dialogRef, dragOffset, onRequestClose, pending],
  );

  if (!open) return null;

  return (
    <>
    {closeHref !== undefined ? (
      <Link className={withOverlayScope('tm-filter-scrim', scopeClass)} href={closeHref} aria-label="필터 닫기" onClick={onLinkClick} />
    ) : (
      <div className={withOverlayScope('tm-filter-scrim', scopeClass)} aria-hidden="true" onClick={onRequestClose} />
    )}
    <div className={withOverlayScope('tm-filter-layer', scopeClass)} onClickCapture={closeHref !== undefined ? onLinkClick : undefined}>
      <section
        ref={sheetRef}
        data-scrolled={scrolled ? 'true' : undefined}
        className={`tm-filter-sheet tm-scrollable-drag-sheet${isDragging ? ' is-dragging' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title ? undefined : ariaLabel}
        aria-labelledby={titleId}
        tabIndex={initialFocus === 'dialog' ? -1 : undefined}
        style={dragOffset > 0 ? { transform: `translateY(${dragOffset}px)` } : undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {/* title 을 넘기는 시트는 헤더를 이 컴포넌트가 그리므로 드래그 손잡이도 여기서 앞에 둔다. */}
        {title ? <div className="tm-filter-sheet-handle" aria-hidden="true" /> : null}
        {title ? (
          <div className="tm-filter-sheet-head" style={hideClose ? { marginBottom: 16, minHeight: 0 } : { marginBottom: 4 }}>
            <p id={titleId} className="tm-text-body-lg" style={{ fontWeight: 700, color: 'var(--text-strong)' }}>
              {title}
            </p>
            {hideClose ? null : <button
              ref={initialFocusRef}
              disabled={pending}
              type="button"
              aria-label="닫기"
              onClick={onRequestClose}
              className="tm-btn tm-btn-icon tm-btn-ghost"
            >
              ✕
            </button>}
          </div>
        ) : null}
        {children}
      </section>
    </div>
    </>
  );
}
