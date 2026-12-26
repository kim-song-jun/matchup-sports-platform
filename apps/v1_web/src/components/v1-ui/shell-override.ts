'use client';
import { useLayoutEffect, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import type { V1NavTab } from './shell';

export type ShellOverride = {
  title?: ReactNode;
  activeTab?: V1NavTab;
  floatingSlot?: ReactNode;
  topbarActions?: ReactNode;
  // `desktopHead` 가 켜진 화면의 데스크톱 헤더 오른쪽 끝. 모바일 머리줄은 `topbarActions` 가 맡는다.
  desktopHeadAction?: ReactNode;
  hasNewNotification?: boolean;
  desktopHead?: boolean;
  // route-chrome 에서 모바일 머리줄을 껐더라도(`topBar: false`) 이 화면만은 머리줄이 필요할 때 — 404 의 뒤로가기가 머리줄에 있다.
  topBar?: boolean;
  // 화면이 아는 값(검색 파라미터·불러온 데이터)으로 정하는 기본 뒤로가기 목적지. 들어온 화면이 없을 때만 쓰이고,
  // 있으면 AppBackLink 가 그 화면으로 간다. 다른 override 필드와 동일하게 `??` 병합(app-shell-frame.tsx)이라
  // 테이블의 backHref를 "뒤로가기 버튼 없음"으로 지울 수는 없다 — 필요해지면 필드 전체를 함께 재설계한다.
  backHref?: string;
};

type Snapshot = { pathname: string; override: ShellOverride };
const EMPTY: Snapshot = { pathname: '', override: {} };

let current: Snapshot = EMPTY;
const listeners = new Set<() => void>();

function setOverride(next: Snapshot) {
  current = next;
  listeners.forEach((l) => l());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function getSnapshot() { return current; }
// 서버는 요청마다 다른 값을 볼 수 없다 — 모듈 스코프 store는 같은 Node 프로세스가 처리하는
// 여러 동시 요청이 공유하므로, 여기서 실제 override를 읽으면 사용자 A의 대회명이 사용자
// B의 SSR HTML에 새는 교차 요청 오염이 생긴다. 그래서 SSR은 항상 빈 스냅숏만 보고 테이블의
// title이 첫 페인트에 쓰인다 — 이 라우트들의 실제 fetch는 오늘도 클라이언트 전용(React
// Query)이므로 승격 전/후 SSR 결과는 동일하다(회귀 아님).
function getServerSnapshot() { return EMPTY; }

/** 페이지가 커밋된 뒤, 페인트 전에 셸의 동적 제목/액션을 반영한다.
 * 렌더 도중 store 구독자(조상)를 갱신하면 React 경고와 중단된 렌더의 값 누출이 생긴다.
 * children 참조는 셸의 store 갱신으로 바뀌지 않아 페이지를 다시 렌더하지 않는다.
 */
export function useShellOverride(override: ShellOverride): void {
  const pathname = usePathname();
  useLayoutEffect(() => {
    const snapshot = { pathname, override };
    setOverride(snapshot);
    return () => {
      // 다른 페이지가 이미 게시한 값을 이전 페이지의 cleanup이 지우지 않는다.
      if (current === snapshot) setOverride(EMPTY);
    };
  });
}

/** AppShellFrame 전용 판독. pathname이 안 맞으면(=다른 라우트가 남긴 값) 빈 override로
 *  취급한다 — 별도 "리셋" effect 없이 라우트 전환 순간 자동으로 정리되는 이유. */
export function useShellOverrideForRoute(pathname: string): ShellOverride {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return snapshot.pathname === pathname ? snapshot.override : {};
}
