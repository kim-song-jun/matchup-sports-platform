/**
 * 로그인 홈 맨 위 카드(다음 경기 · 남은 후기)를 지난 방문에 봤는지 기억해, 다음 방문의 불러오는 중 화면이 그 자리만 잡게 한다.
 *
 * 서버 렌더 HTML 은 누가 여는지 모르므로 두 모양을 다 담고, 어느 쪽을 보일지는 `<html>` 의 속성과 CSS 가 정한다
 * (`app/desktop/home.css`). 속성은 첫 페인트 전 인라인 스크립트(`HOME_LAYOUT_INIT_SCRIPT`)가 붙이고, 이 파일과
 * `session-storage.ts` 가 저장할 때마다 같이 고친다 — 하이드레이션을 기다리면 그때 화면이 바뀌어 밀림이 된다.
 */
export type HomeTopCardsMemory = {
  nextGame: boolean;
  /** 남은 후기 카드의 버튼 배치 — 하나면 한 줄, 둘이면 아래 줄에 나란히라 높이가 다르다. */
  pendingReviews: 'single' | 'double' | null;
};

export const HOME_LAYOUT_MEMORY_KEY = 'teameet.home.layout';
export const SESSION_ATTRIBUTE = 'data-v1-session';
export const HOME_NEXT_ATTRIBUTE = 'data-home-next';
export const HOME_REVIEWS_ATTRIBUTE = 'data-home-reviews';

/** 기억이 없을 때(첫 방문) 잡는 자리 — 로그인 홈의 가장 흔한 완성 모양. 인라인 스크립트도 같은 값을 쓴다. */
export const DEFAULT_HOME_TOP_CARDS: HomeTopCardsMemory = { nextGame: true, pendingReviews: 'double' };

export function homeTopCardsAttributes(memory: HomeTopCardsMemory): Record<string, string> {
  return {
    [HOME_NEXT_ATTRIBUTE]: memory.nextGame ? '1' : '0',
    [HOME_REVIEWS_ATTRIBUTE]: memory.pendingReviews ?? 'none',
  };
}

function applyAttributes(memory: HomeTopCardsMemory) {
  for (const [name, value] of Object.entries(homeTopCardsAttributes(memory))) {
    document.documentElement.setAttribute(name, value);
  }
}

export function writeHomeTopCardsMemory(memory: HomeTopCardsMemory) {
  applyAttributes(memory);
  try {
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify(memory));
  } catch (error) {
    console.warn('홈 화면 자리 기억을 저장하지 못했어요. 다음 방문은 기본 자리로 그려요.', error);
  }
}

/** 로그아웃 때 지운다 — 같은 기기의 다음 사람이 앞사람의 카드 모양(다음 경기·후기 유무)을 물려받지 않게. */
export function clearHomeTopCardsMemory() {
  if (typeof window === 'undefined') return;
  applyAttributes(DEFAULT_HOME_TOP_CARDS);
  try {
    window.localStorage.removeItem(HOME_LAYOUT_MEMORY_KEY);
  } catch (error) {
    console.warn('홈 화면 자리 기억을 지우지 못했어요.', error);
  }
}
