'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { LIST_HOLD_MAX_MS, LIST_HOLD_RELEASED_ATTRIBUTE, LIST_HOLD_START_ATTRIBUTE } from '@/lib/list-region-memory';

/** `useListRegionPreference` 가 아는 것 — 목록 조회 결과를 받기 전까지의 판정. */
export type ListRegionHoldControl = {
  /** 주소만으로 "내 지역 먼저"를 걸 수 있는 목록. 서버 HTML 과 첫 렌더가 같은 값이다. */
  orderable: boolean;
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
  /** 이 화면을 기본 순서로 고정했다 — 받아 둔 지역 순서 데이터를 대신 세우지 않는다(`listStandIn`). */
  defaultOrder: boolean;
  preferRegionId: string | undefined;
  linkRegionId: string | undefined;
  reveal: () => void;
  /** 지금 순서로 고정한다. */
  settle: () => void;
  /** 기본 순서로 고정한다. */
  giveUp: () => void;
};

/**
 * 네 목록이 공유하는 `placeholderData` — 새 답이 오기 전에 대신 보여 줄 데이터. 순서가 다른 직전 데이터는 쓰지 않는다:
 * 기본 순서로 고정한 화면에서는 지역 순서 대신 기본 순서 seed 를, 카드를 보여 준 뒤 지역 순서를 받는 동안에는
 * 기본 순서 대신 아무것도 세우지 않는다. 판정은 카드를 보여 준 뒤 다시 계산돼도 같아야 한다.
 */
export function listStandIn<T>(
  previous: T | undefined,
  previousKey: readonly unknown[] | undefined,
  filters: object | undefined,
  seed: T | undefined,
  { regionShown, defaultOrder }: { regionShown?: boolean; defaultOrder?: boolean } = {},
): T | undefined {
  // 매치·팀 매치는 지역을 `regionId`(거르기)로, 팀·대회는 `preferRegionId`(순서)로 싣는다.
  const regionOf = (value: unknown) => {
    const params = value as { preferRegionId?: string; regionId?: string } | undefined;
    return params?.preferRegionId ?? params?.regionId;
  };
  const wasRegion = Boolean(regionOf(previousKey?.at(-1)));
  if (defaultOrder && wasRegion) return seed;
  if (regionShown && !wasRegion && regionOf(filters)) return undefined;
  return previous ?? seed;
}

/** `auto`: 첫 페인트의 CSS 가 `<html>` 속성으로 정한다 · `on`: React 가 가린다 · `off`: 보인다. */
export type ListRegionHoldState = 'auto' | 'on' | 'off';

/**
 * 로그인한 기기가 목록을 열 때, 순서가 정해질 때까지(최대 `LIST_HOLD_MAX_MS`) 카드를 가릴지 정한다.
 * 한 번 보여 준 뒤에는 가리지 않는다. `orderKey` 는 지금 보이는 데이터의 순서다 — 카드 묶음의 React key 로 써서,
 * 순서가 바뀔 때는 새 노드가 붙게 한다(남아 있는 카드가 움직이면 화면 밀림으로 잡힌다).
 */
export function useListRegionHold(control: ListRegionHoldControl, dataPending: boolean, hasData: boolean) {
  const { orderable, candidate, failed, orderKnown, hydrated, hydrating, revealed, defaultOrder, preferRegionId, linkRegionId } = control;
  const [orderKey, setOrderKey] = useState(linkRegionId ?? 'default');
  const shownOrder = !dataPending ? preferRegionId ?? 'default' : defaultOrder ? 'default' : orderKey;
  if (shownOrder !== orderKey) setOrderKey(shownOrder);

  // 기본 순서를 기다릴 때도, 남아 있는 카드가 다른 지역 순서면 새 데이터까지 가린다.
  const stale = dataPending && (preferRegionId !== undefined || orderKey !== 'default');
  const waiting = candidate && !failed && (!orderKnown || stale);
  if (candidate) {
    if (failed) control.giveUp();
    else if (!waiting) control.settle();
  // 새 답을 기다리는 중이어도 카드가 보였으면 보여 준 것이다.
  } else if (hydrated && !revealed && !waiting && (hasData || !dataPending)) {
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

  const state: ListRegionHoldState = !hydrated ? (orderable ? 'auto' : 'off') : waiting ? 'on' : 'off';
  return { state, orderKey: shownOrder };
}

export type ListRegionHoldView = ReturnType<typeof useListRegionHold>;
