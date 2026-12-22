'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LIST_HOLD_MAX_MS, LIST_HOLD_RELEASED_ATTRIBUTE, LIST_HOLD_START_ATTRIBUTE } from '@/lib/list-region-memory';

/** `useListRegionPreference` 가 아는 것 — 목록 조회 결과를 받기 전까지의 판정. */
export type ListRegionHoldControl = {
  /** 주소만으로 "내 지역 먼저"를 걸 수 있는 목록. 서버 HTML 과 첫 렌더가 같은 값이다. */
  orderable: boolean;
  /** 로그인한 기기라 가릴 대상이다(브라우저에서만 참). */
  candidate: boolean;
  failed: boolean;
  unresolved: boolean;
  /** 저장소를 읽을 수 있는 렌더인가(서버 HTML·하이드레이션 첫 렌더는 아니다). */
  hydrated: boolean;
  /** 서버 HTML 을 이어받아 뜬 화면인가(화면 안 이동이 아니라 첫 화면). */
  hydrating: boolean;
  preferRegionId: string | undefined;
  linkRegionId: string | undefined;
  /** 기본 순서로 확정한다. */
  giveUp: () => void;
};

/** `auto`: 첫 페인트의 CSS 가 `<html>` 속성으로 정한다 · `on`: React 가 가린다 · `off`: 보인다. */
export type ListRegionHoldState = 'auto' | 'on' | 'off';

/**
 * 로그인한 기기의 목록 카드를 순서가 정해질 때까지(최대 `LIST_HOLD_MAX_MS`) 가릴지 정한다.
 * `orderKey` 는 지금 보이는 데이터의 순서다 — 카드 묶음의 React key 로 써서, 순서가 바뀔 때는 새 노드가 붙게 한다
 * (남아 있는 카드가 움직이면 화면 밀림으로 잡힌다).
 */
export function useListRegionHold(control: ListRegionHoldControl, dataPending: boolean) {
  const { orderable, candidate, failed, unresolved, hydrated, hydrating, preferRegionId, linkRegionId } = control;
  // 한 번 보인 목록은 다시 가리지 않는다 — 필터를 바꾸는 동안 앞 카드를 유지한다.
  const [revealed, setRevealed] = useState(false);
  const waiting = candidate && !failed && (unresolved || (preferRegionId !== undefined && dataPending));
  if (candidate && !failed && !waiting && !revealed) setRevealed(true);
  const holding = waiting && !revealed;

  const latest = useRef({ control, dataPending });
  latest.current = { control, dataPending };
  const release = () => {
    const { control: now, dataPending: stillPending } = latest.current;
    // 지역 순서 데이터가 이미 와 있으면 그대로 보여 준다.
    if (now.preferRegionId === undefined || stillPending) now.giveUp();
    setRevealed(true);
  };

  useLayoutEffect(() => {
    if (candidate && failed && !revealed) release();
  });

  useLayoutEffect(() => {
    if (!holding) return;
    const html = document.documentElement;
    // 첫 화면의 3초는 첫 페인트 전 스크립트가 센다 — React 가 뜨기 전에 이미 풀렸으면 그대로 둔다.
    if (hydrating && html.hasAttribute(LIST_HOLD_RELEASED_ATTRIBUTE)) {
      release();
      return;
    }
    const startedAt = hydrating ? Number(html.getAttribute(LIST_HOLD_START_ATTRIBUTE) ?? Number.NaN) : Number.NaN;
    const elapsed = Number.isFinite(startedAt) ? Math.max(0, Date.now() - startedAt) : 0;
    const timer = window.setTimeout(release, Math.max(0, LIST_HOLD_MAX_MS - elapsed));
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- release 는 ref 로 최신 값을 읽는다.
  }, [holding, hydrating]);

  const [orderKey, setOrderKey] = useState(linkRegionId ?? 'default');
  const shownOrder = dataPending ? orderKey : preferRegionId ?? 'default';
  if (shownOrder !== orderKey) setOrderKey(shownOrder);

  const state: ListRegionHoldState = !hydrated ? (orderable ? 'auto' : 'off') : holding ? 'on' : 'off';
  return { state, orderKey: shownOrder };
}

export type ListRegionHoldView = ReturnType<typeof useListRegionHold>;
