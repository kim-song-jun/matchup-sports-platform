'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { LIST_HOLD_MAX_MS, LIST_HOLD_RELEASED_ATTRIBUTE, LIST_HOLD_START_ATTRIBUTE } from '@/lib/list-region-memory';

/** `useListRegionPreference` 가 아는 것 — 목록 조회 결과를 받기 전까지의 판정. */
export type ListRegionHoldControl = {
  /** 주소만으로 "내 지역 먼저"를 걸 수 있는 목록. 서버 HTML 과 첫 렌더가 같은 값이다. */
  orderable: boolean;
  /** 로그인한 기기의 지역 우선 목록(브라우저에서만 참). */
  eligible: boolean;
  /** 처음 보여 주기 전이고 순서를 아직 고정하지 않았다. */
  candidate: boolean;
  failed: boolean;
  /** 어느 지역 순서를 보여야 하는지 확인됐다. */
  orderKnown: boolean;
  /** 저장소를 읽을 수 있는 렌더인가(서버 HTML·하이드레이션 첫 렌더는 아니다). */
  hydrated: boolean;
  /** 서버 HTML 을 하이드레이션한 마운트인가. */
  hydrating: boolean;
  /** 마운트 뒤 카드를 한 번 보여 줬다. */
  revealed: boolean;
  preferRegionId: string | undefined;
  linkRegionId: string | undefined;
  reveal: () => void;
  /** 지금 순서로 고정한다. */
  settle: () => void;
  /** 기본 순서로 고정한다. */
  giveUp: () => void;
};

/** `auto`: 첫 페인트의 CSS 가 `<html>` 속성으로 정한다 · `on`: React 가 가린다 · `off`: 보인다. */
export type ListRegionHoldState = 'auto' | 'on' | 'off';

/**
 * 로그인한 기기가 목록을 열 때, 순서가 정해질 때까지(최대 `LIST_HOLD_MAX_MS`) 카드를 가릴지 정한다.
 * 한 번 보여 준 뒤에는 가리지 않는다. `orderKey` 는 지금 보이는 데이터의 순서다 — 카드 묶음의 React key 로 써서,
 * 순서가 바뀔 때는 새 노드가 붙게 한다(남아 있는 카드가 움직이면 화면 밀림으로 잡힌다).
 */
export function useListRegionHold(control: ListRegionHoldControl, dataPending: boolean, hasData: boolean) {
  const { orderable, eligible, candidate, failed, orderKnown, hydrated, hydrating, revealed, preferRegionId, linkRegionId } = control;
  const [orderKey, setOrderKey] = useState(linkRegionId ?? 'default');
  const shownOrder = dataPending ? orderKey : preferRegionId ?? 'default';
  if (shownOrder !== orderKey) setOrderKey(shownOrder);

  // 기본 순서를 기다릴 때도, 남아 있는 카드가 다른 지역 순서면 새 데이터까지 가린다.
  const stale = dataPending && (preferRegionId !== undefined || orderKey !== 'default');
  const waiting = candidate && !failed && (!orderKnown || stale);
  // 시간이 다 돼 기본 순서가 됐어도, 곧 바뀔 지역 순서 카드는 보여 주지 않는다.
  const swapping = eligible && !revealed && dataPending && preferRegionId === undefined && orderKey !== 'default';
  const holding = waiting || swapping;
  if (candidate) {
    if (failed) control.giveUp();
    else if (!waiting) control.settle();
  // 새 답을 기다리는 중이어도 카드가 보였으면 보여 준 것이다.
  } else if (hydrated && !revealed && !holding && (hasData || !dataPending)) {
    control.reveal();
  }

  const giveUp = useRef(control.giveUp);
  giveUp.current = control.giveUp;

  useLayoutEffect(() => {
    if (!waiting) return;
    const html = document.documentElement;
    // 하이드레이션한 화면의 3초는 첫 페인트 전 스크립트가 센다 — React 가 뜨기 전에 이미 풀렸으면 그대로 둔다.
    if (hydrating && html.hasAttribute(LIST_HOLD_RELEASED_ATTRIBUTE)) {
      giveUp.current();
      return;
    }
    const startedAt = hydrating ? Number(html.getAttribute(LIST_HOLD_START_ATTRIBUTE) ?? Number.NaN) : Number.NaN;
    const elapsed = Number.isFinite(startedAt) ? Math.max(0, Date.now() - startedAt) : 0;
    const timer = window.setTimeout(() => giveUp.current(), Math.max(0, LIST_HOLD_MAX_MS - elapsed));
    return () => window.clearTimeout(timer);
  }, [waiting, hydrating]);

  const state: ListRegionHoldState = !hydrated ? (orderable ? 'auto' : 'off') : holding ? 'on' : 'off';
  return { state, orderKey: shownOrder };
}

export type ListRegionHoldView = ReturnType<typeof useListRegionHold>;
