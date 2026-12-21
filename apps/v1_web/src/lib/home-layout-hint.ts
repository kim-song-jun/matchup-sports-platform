/**
 * 홈의 늦게 나타나는 블록(다음 경기 · 남은 후기 · 오늘의 추천 · 최근 채팅 줄 수)을 지난 방문에 봤는지 기억해, 다음 방문의 불러오는 중 화면이 그 자리만 잡게 한다.
 *
 * 서버 렌더 HTML 은 누가 여는지 모르므로 두 모양을 다 담고, 어느 쪽을 보일지는 `<html>` 의 속성과 CSS 가 정한다
 * (`app/desktop/home.css`). 속성은 첫 페인트 전 인라인 스크립트(`HOME_LAYOUT_INIT_SCRIPT`)가 붙이고, 이 파일과
 * `session-storage.ts` 가 저장할 때마다 같이 고친다 — 하이드레이션을 기다리면 그때 화면이 바뀌어 밀림이 된다.
 */
export type HomeTopCardsMemory = {
  nextGame: boolean;
  /** 남은 후기 카드의 버튼 배치 — 하나면 한 줄, 둘이면 아래 줄에 나란히라 높이가 다르다. */
  pendingReviews: 'single' | 'double' | null;
  /**
   * 「오늘의 추천」 블록이 있었는지 — 추천이 없는 계정의 불러오는 중 화면이 약 300px 를 잡았다 접으며 아래를 끌어올리지 않게 한다.
   * `null` 은 기억이 없는 첫 방문이다: 있을지 없을지 모르므로 자리는 잡되, 그 아래는 정해질 때까지 그리지 않는다(`app/desktop/home.css`).
   */
  featured: boolean | null;
  /** 「최근 채팅」이 보여 준 방 수(0 = 빈 상태) — 불러오는 중 화면이 그 줄 수만큼 자리를 잡아 채팅 아래가 밀리지 않게 한다. */
  chatRooms: number;
};

export const HOME_LAYOUT_MEMORY_KEY = 'teameet.home.layout';
export const SESSION_ATTRIBUTE = 'data-v1-session';
export const HOME_NEXT_ATTRIBUTE = 'data-home-next';
export const HOME_REVIEWS_ATTRIBUTE = 'data-home-reviews';
/** 값: `1`(추천이 있었다) · `0`(없었다) · `unknown`(기억 없음). */
export const HOME_FEATURED_ATTRIBUTE = 'data-home-featured';
export const HOME_FEATURED_UNKNOWN = 'unknown';
export const HOME_CHAT_ATTRIBUTE = 'data-home-chat';
/** 첫 방문에 추천 블록 아래를 보이지 않게 두는 최대 시간(ms) — 인라인 스크립트와 홈 화면이 같은 값을 쓴다. */
export const HOME_FEATURED_HOLD_MAX_MS = 3000;
/** 위 시간이 지나면 인라인 스크립트가 `<html>` 에 붙인다 — React 가 뜨기 전에도(또는 못 떠도) 비워 둔 곳을 풀어 주는 장치다. */
export const HOME_HOLD_RELEASED_ATTRIBUTE = 'data-home-hold-released';

/** 홈 「최근 채팅」이 한 번에 보여 주는 방 수의 상한 — 줄 수를 자르는 곳과 자리 기억이 같은 값을 쓴다. */
export const HOME_CHAT_ROW_LIMIT = 3;

/** 기억이 없을 때(첫 방문) 잡는 자리 — 로그인 홈의 가장 흔한 완성 모양. 추천 블록만은 흔한 모양이 없어(모름) 아래를 비워 둔다. 인라인 스크립트도 같은 값을 쓴다. */
export const DEFAULT_HOME_TOP_CARDS: HomeTopCardsMemory = { nextGame: true, pendingReviews: 'double', featured: null, chatRooms: HOME_CHAT_ROW_LIMIT };

export function homeTopCardsAttributes(memory: HomeTopCardsMemory): Record<string, string> {
  return {
    [HOME_NEXT_ATTRIBUTE]: memory.nextGame ? '1' : '0',
    [HOME_REVIEWS_ATTRIBUTE]: memory.pendingReviews ?? 'none',
    [HOME_FEATURED_ATTRIBUTE]: memory.featured === null ? HOME_FEATURED_UNKNOWN : memory.featured ? '1' : '0',
    [HOME_CHAT_ATTRIBUTE]: String(memory.chatRooms),
  };
}

function applyAttributes(memory: HomeTopCardsMemory) {
  for (const [name, value] of Object.entries(homeTopCardsAttributes(memory))) {
    document.documentElement.setAttribute(name, value);
  }
}

/** 방 수로 쓸 수 있는 값(0 이상 상한 이하의 정수). 인라인 스크립트도 같은 규칙으로 거른다. */
function isChatRoomCount(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= HOME_CHAT_ROW_LIMIT;
}

/** 저장된 기억. 없거나 깨졌으면 기본 모양이고, 뒤에 생긴 칸(`featured`·`chatRooms`)이 없거나 쓸 수 없는 값인 예전 기억은 그 칸만 기본값을 쓴다(인라인 스크립트와 같은 규칙). */
function readHomeTopCardsMemory(): HomeTopCardsMemory {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(HOME_LAYOUT_MEMORY_KEY);
  } catch (error) {
    console.warn('홈 화면 자리 기억을 읽지 못했어요. 기본 자리로 그려요.', error);
    return DEFAULT_HOME_TOP_CARDS;
  }
  if (!raw) return DEFAULT_HOME_TOP_CARDS;
  let stored: Partial<HomeTopCardsMemory> | null;
  try {
    stored = JSON.parse(raw);
  } catch (error) {
    console.warn('홈 화면 자리 기억이 깨져 있어요. 기본 자리로 그려요.', error);
    return DEFAULT_HOME_TOP_CARDS;
  }
  const validReviews = stored?.pendingReviews === null || stored?.pendingReviews === 'single' || stored?.pendingReviews === 'double';
  if (!stored || typeof stored.nextGame !== 'boolean' || !validReviews) return DEFAULT_HOME_TOP_CARDS;
  return {
    nextGame: stored.nextGame,
    pendingReviews: stored.pendingReviews ?? null,
    featured: typeof stored.featured === 'boolean' ? stored.featured : null,
    chatRooms: isChatRoomCount(stored.chatRooms) ? stored.chatRooms : DEFAULT_HOME_TOP_CARDS.chatRooms,
  };
}

/** 쓰는 곳이 둘(맨 위 카드·채팅 줄 수는 홈 클라이언트, 추천 블록은 홈 화면)이라 넘긴 칸만 바꾸고 나머지는 저장된 값을 지킨다. */
export function writeHomeTopCardsMemory(patch: Partial<HomeTopCardsMemory>) {
  const memory = { ...readHomeTopCardsMemory(), ...patch };
  applyAttributes(memory);
  try {
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify(memory));
  } catch (error) {
    console.warn('홈 화면 자리 기억을 저장하지 못했어요. 다음 방문은 기본 자리로 그려요.', error);
  }
}

/** 로그아웃 때 지운다 — 같은 기기의 다음 사람이 앞사람의 모양(다음 경기·후기·추천 유무)을 물려받지 않게. */
export function clearHomeTopCardsMemory() {
  if (typeof window === 'undefined') return;
  applyAttributes(DEFAULT_HOME_TOP_CARDS);
  document.documentElement.removeAttribute(HOME_HOLD_RELEASED_ATTRIBUTE);
  try {
    window.localStorage.removeItem(HOME_LAYOUT_MEMORY_KEY);
  } catch (error) {
    console.warn('홈 화면 자리 기억을 지우지 못했어요.', error);
  }
}
