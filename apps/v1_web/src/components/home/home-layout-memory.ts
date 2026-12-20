import type { HomeReservedSlots } from './home.types';

const HOME_LAYOUT_MEMORY_KEY = 'teameet.home.layout';

/**
 * 기억이 없을 때(첫 방문·서버 렌더) 잡는 자리. 로그인 홈의 가장 흔한 완성 모양(다음 경기 + 남은 후기)이다.
 * 서버 렌더와 하이드레이션 첫 렌더가 같은 값을 써야 하므로 저장소는 마운트 뒤에만 읽는다.
 */
export const DEFAULT_HOME_RESERVED_SLOTS: HomeReservedSlots = { nextGame: true, pendingReviews: 'double' };

function isReservedSlots(value: unknown): value is HomeReservedSlots {
  if (typeof value !== 'object' || value === null) return false;
  const { nextGame, pendingReviews } = value as Record<string, unknown>;
  return typeof nextGame === 'boolean' && (pendingReviews === null || pendingReviews === 'single' || pendingReviews === 'double');
}

export function readHomeLayoutMemory(): HomeReservedSlots | null {
  try {
    const raw = window.localStorage.getItem(HOME_LAYOUT_MEMORY_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return isReservedSlots(parsed) ? parsed : null;
  } catch (error) {
    console.warn('홈 화면 자리 기억을 읽지 못했어요. 기본 자리로 그려요.', error);
    return null;
  }
}

export function writeHomeLayoutMemory(slots: HomeReservedSlots) {
  try {
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify(slots));
  } catch (error) {
    console.warn('홈 화면 자리 기억을 저장하지 못했어요. 다음 방문은 기본 자리로 그려요.', error);
  }
}
