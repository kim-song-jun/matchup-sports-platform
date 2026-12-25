'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { detectNativeShell } from '@/lib/native-bridge';
import { bindSoftNavigator, ensureColdStartParent, installNavigationHistory, subscribeLocation } from '@/lib/navigation-history';
import { installOverlayHistory } from '@/lib/overlay-history';
import { resolveRouteChrome } from '@/lib/route-chrome';
import { sanitizeRedirectPath } from '@/lib/session-storage';
import { ROOT_TAB_HREFS } from './shell';

/** 콜드스타트 부모 — 헤더 뒤로가기의 기본 목적지(route-chrome backHref). 루트 탭은 없다. */
export function resolveColdStartParent(pathname: string): string | null {
  if (ROOT_TAB_HREFS.includes(pathname)) return null;
  const resolved = resolveRouteChrome(pathname);
  const backHref = resolved?.chrome.backHref;
  if (!resolved || !backHref) return null;
  return typeof backHref === 'function' ? backHref(resolved.params) : backHref;
}

/**
 * 예전 링크·공유 주소가 달고 있던 `?from=<앱 안 경로>` 꼬리를 뺀 쿼리(`?` 포함, 남는 게 없으면 빈 문자열).
 * 뺄 것이 없으면 null. 경로가 아닌 값(`from=admin` 같은 표식)은 다른 용도라 건드리지 않는다.
 */
export function withoutLegacyFromParam(search: string): string | null {
  const params = new URLSearchParams(search);
  const values = params.getAll('from');
  if (!values.some((value) => sanitizeRedirectPath(value) !== null)) return null;
  const kept = values.filter((value) => sanitizeRedirectPath(value) === null);
  params.delete('from');
  kept.forEach((value) => params.append('from', value));
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** 루트 레이아웃 전용 부수효과 — 히스토리 추적·오버레이 표식 건너뛰기 설치, 콜드스타트 부모 삽입, 옛 `?from=` 꼬리 정리. 항상 null. */
export function NavigationHistoryTracker() {
  const router = useRouter();

  useEffect(() => {
    installNavigationHistory();
    installOverlayHistory();
    const unbind = bindSoftNavigator((url) => router.replace(url));
    // 앱 셸에서만 부모 항목을 끼운다 — 검색 결과 등 외부에서 곧장 들어온 웹 방문자는 브라우저 뒤로가 원래 사이트로 가야 한다.
    if (detectNativeShell() !== null) ensureColdStartParent(resolveColdStartParent(window.location.pathname));
    const dropLegacyFrom = () => {
      const { pathname, search, hash } = window.location;
      const cleaned = withoutLegacyFromParam(search);
      if (cleaned !== null) window.history.replaceState(window.history.state, '', `${pathname}${cleaned}${hash}`);
    };
    dropLegacyFrom();
    const unsubscribe = subscribeLocation(dropLegacyFrom);
    return () => {
      unsubscribe();
      unbind();
    };
  }, [router]);

  return null;
}
