'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LIST_HOLD_MAX_MS, LIST_HOLD_RELEASED_ATTRIBUTE, LIST_HOLD_START_ATTRIBUTE } from '@/lib/list-region-memory';

/** `useListRegionPreference` 가 아는 것 — 목록 조회 결과를 받기 전까지의 판정. */
export type ListRegionHoldControl = {
  viewKey: string;
  /** 주소만으로 "내 지역 먼저"를 걸 수 있는 목록. 서버 HTML 과 첫 렌더가 같은 값이다. */
  orderable: boolean;
  /** 로그인한 기기이고 이 화면의 순서를 아직 고정하지 않았다(브라우저에서만 참). */
  candidate: boolean;
  failed: boolean;
  /** 어느 지역 순서를 보여야 하는지 확인됐다. */
  orderKnown: boolean;
  /** 저장소를 읽을 수 있는 렌더인가(서버 HTML·하이드레이션 첫 렌더는 아니다). */
  hydrated: boolean;
  /** 서버 HTML 이 그려 둔 문서의 첫 화면인가. */
  firstView: boolean;
  preferRegionId: string | undefined;
  linkRegionId: string | undefined;
  /** 지금 순서로 고정한다. */
  settle: () => void;
  /** 기본 순서로 고정한다. */
  giveUp: () => void;
};

/** `auto`: 첫 페인트의 CSS 가 `<html>` 속성으로 정한다 · `on`: React 가 가린다 · `off`: 보인다. */
export type ListRegionHoldState = 'auto' | 'on' | 'off';

/**
 * 로그인한 기기의 목록 카드를 순서가 정해질 때까지(화면마다 최대 `LIST_HOLD_MAX_MS`) 가릴지 정한다.
 * `orderKey` 는 지금 보이는 데이터의 순서다 — 카드 묶음의 React key 로 써서, 순서가 바뀔 때는 새 노드가 붙게 한다
 * (남아 있는 카드가 움직이면 화면 밀림으로 잡힌다).
 */
export function useListRegionHold(control: ListRegionHoldControl, dataPending: boolean) {
  const { viewKey, orderable, candidate, failed, orderKnown, hydrated, firstView, preferRegionId, linkRegionId } = control;
  const [orderKey, setOrderKey] = useState(linkRegionId ?? 'default');
  const shownOrder = dataPending ? orderKey : preferRegionId ?? 'default';
  if (shownOrder !== orderKey) setOrderKey(shownOrder);

  // 기본 순서를 기다릴 때도, 남아 있는 카드가 다른 지역 순서면 새 데이터까지 가린다.
  const stale = dataPending && (preferRegionId !== undefined || orderKey !== 'default');
  const holding = candidate && !failed && (!orderKnown || stale);
  if (candidate && !failed && !holding) control.settle();

  const giveUp = useRef(control.giveUp);
  giveUp.current = control.giveUp;

  useLayoutEffect(() => {
    if (candidate && failed) giveUp.current();
  }, [candidate, failed]);

  useLayoutEffect(() => {
    if (!holding) return;
    const html = document.documentElement;
    // 첫 화면의 3초는 첫 페인트 전 스크립트가 센다 — React 가 뜨기 전에 이미 풀렸으면 그대로 둔다.
    if (firstView && html.hasAttribute(LIST_HOLD_RELEASED_ATTRIBUTE)) {
      giveUp.current();
      return;
    }
    const startedAt = firstView ? Number(html.getAttribute(LIST_HOLD_START_ATTRIBUTE) ?? Number.NaN) : Number.NaN;
    const elapsed = Number.isFinite(startedAt) ? Math.max(0, Date.now() - startedAt) : 0;
    const timer = window.setTimeout(() => giveUp.current(), Math.max(0, LIST_HOLD_MAX_MS - elapsed));
    return () => window.clearTimeout(timer);
  }, [holding, firstView, viewKey]);

  const state: ListRegionHoldState = !hydrated ? (orderable ? 'auto' : 'off') : holding ? 'on' : 'off';
  return { state, orderKey: shownOrder };
}

export type ListRegionHoldView = ReturnType<typeof useListRegionHold>;
