'use client';

import { useSyncExternalStore } from 'react';

/**
 * CSS 미디어쿼리 하나의 현재 일치 여부.
 *
 * `useState` + `useEffect` 로 쓰면 첫 렌더가 항상 false 라 데스크톱에서도 모바일 화면이
 * 한 프레임 지나간다. `useSyncExternalStore` 는 서버 스냅샷을 따로 받으므로 하이드레이션
 * 불일치 없이 클라이언트 첫 렌더부터 실제 값을 쓴다.
 *
 * @param query   예: `(min-width: 768px)`
 * @param serverFallback 서버 렌더에서 가정할 값. 이 앱은 모바일이 본무대라 기본 false다.
 */
export function useMediaQuery(query: string, serverFallback = false): boolean {
  return useSyncExternalStore(
    (onChange) => {
      // matchMedia 가 없는 환경(구형 jsdom 등)에서는 구독할 것이 없다 — 항상 fallback.
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => {};
      }
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return serverFallback;
      }
      return window.matchMedia(query).matches;
    },
    () => serverFallback,
  );
}

/**
 * 목록형 화면이 데스크톱 배치로 넘어가는 지점. `app/desktop/tournaments.css` 의
 * `.tm-tournament-list-grid` 가 여러 열로 펴지는 폭과 **같은 값**이어야 한다 —
 * 어긋나면 "카드는 이미 2열인데 하단은 아직 모바일용 무한 스크롤"처럼 화면이 갈린다.
 */
export const DESKTOP_LIST_MEDIA_QUERY = '(min-width: 1024px)';

/** 경기 콘솔이 진행 버튼을 시계 줄에 두는 최소 폭(Tailwind `sm`). 이보다 좁은 폰은 지금 누를 버튼을 화면 아래 바에 고정한다. */
export const CONSOLE_WIDE_MEDIA_QUERY = '(min-width: 640px)';

/** 운영 보드 「목록」 보기가 일곱 칸 표로 그려지는 최소 폭. 이보다 좁으면 상태 배지·버튼이 옆 칸을 덮어 카드 목록을 쓴다. */
export const WIDE_TABLE_MEDIA_QUERY = '(min-width: 1280px)';

/**
 * 어드민 대진 그림이 편집 가능한 캔버스(데스크톱)로 바뀌는 폭. 스펙 D8 — 구조 편집은 768px 이상.
 * Tailwind `md` 와 같은 값이다.
 */
export const BRACKET_CANVAS_WIDE_MEDIA_QUERY = '(min-width: 768px)';

/**
 * 대진 그림에서 칸 패널이 캔버스 옆 열로 붙는 최소 폭. 이보다 좁은 태블릿(768~1023)은 패널을
 * 시트로 띄우고 참가팀 트레이를 접는다 — 옆 열이 없으면 패널이 그림 아래로 밀려 보이지 않는다.
 */
export const BRACKET_CANVAS_SIDE_PANEL_MEDIA_QUERY = '(min-width: 1024px)';

/**
 * 리그 방식 대진 그림에서 순위표·칸 패널이 옆 열로 붙는 최소 폭. 어드민은 좌측 열이 둘(사이드바+하위 메뉴)이라
 * 1440 미만에선 옆 열을 두면 조 두 열이 다 들어가지 않아(alpha 실측 1280 에서 82px 잘림), 시트(순위표 버튼·칸 패널)로 대신한다.
 */
export const BRACKET_LEAGUE_SIDE_COLUMN_MEDIA_QUERY = '(min-width: 1440px)';

/** Tailwind `md` 와 같은 값. 폰(미만)과 태블릿 이상에서 머리말 구성이 갈리는 화면이 쓴다. */
export const MD_UP_MEDIA_QUERY = '(min-width: 768px)';

/**
 * Tailwind `lg` 와 같은 값. 어드민 셸이 사이드바를 보이는(= 데스크톱 셸) 폭 — `admin-shell.tsx` 의 `lg:`.
 * 이보다 좁은 폰·태블릿에서 배치가 갈리는 어드민 화면이 쓴다.
 */
export const LG_UP_MEDIA_QUERY = '(min-width: 1024px)';
