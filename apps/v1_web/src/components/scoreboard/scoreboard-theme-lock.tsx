'use client';

import { useForcedTheme } from '@/components/providers/theme-provider';
import { parseScoreboardParams } from '@/lib/scoreboard-route';

/** 서버 렌더에는 주소의 쿼리가 없어 다크로 둔다 — 효과는 마운트 뒤에만 돌아 HTML 은 어긋나지 않는다. */
function themeFromLocation() {
  return typeof window === 'undefined' ? 'dark' : parseScoreboardParams(new URLSearchParams(window.location.search)).theme;
}

/** 로딩·404 처럼 전광판 본체가 없는 화면에서도 TV 의 테마를 주소 값으로 붙든다. */
export function ScoreboardThemeLock() {
  useForcedTheme(themeFromLocation());
  return null;
}
