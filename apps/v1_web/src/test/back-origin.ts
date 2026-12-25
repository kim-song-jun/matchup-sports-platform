/**
 * 테스트용 "들어온 화면" 설정 — 헤더 뒤로가기의 목적지는 추적기가 이 탭에서 화면 이동을 지켜보며 남긴 origin 이다.
 * 주소(`?from=`)로 흉내 내지 않고 실제 history 이동으로 만든다.
 */
import { __resetNavigationHistoryForTests, installNavigationHistory } from '@/lib/navigation-history';

/** 이 탭의 첫 화면으로 연다(새 탭·공유 링크·검색 결과) — 들어온 화면이 없어 뒤로가기는 화면의 기본 목적지로 간다. */
export function openColdTab(url: string): void {
  __resetNavigationHistoryForTests();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', url);
}

/** `origin` 화면에서 `current` 로 이동해 들어온 것처럼 연다 — 뒤로가기 목적지가 `origin` 이 된다. */
export function enterFrom(origin: string, current: string): void {
  openColdTab(origin);
  installNavigationHistory();
  window.history.pushState({}, '', current);
}
