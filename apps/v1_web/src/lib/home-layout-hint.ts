/**
 * 홈의 늦게 나타나는 블록(다음 경기 · 안내 카드)을 지난 방문에 봤는지와 그 높이를 기억해, 다음 방문의 불러오는 중 화면이 그 자리만 잡게 한다.
 *
 * 서버 렌더 HTML 은 누가 여는지 모르므로 두 모양을 다 담고, 어느 쪽을 보일지는 `<html>` 의 속성과 CSS 가 정한다
 * (`app/desktop/home.css`). 속성은 첫 페인트 전 인라인 스크립트(`HOME_LAYOUT_INIT_SCRIPT`)가 붙이고, 이 파일과
 * `session-storage.ts` 가 저장할 때마다 같이 고친다 — 하이드레이션을 기다리면 그때 화면이 바뀌어 밀림이 된다.
 */
export type HomeTopCardsMemory = {
  nextGame: boolean;
  /** 유도 배너 자리에 있던 카드(남은 후기 · 팀 초대 · 가입 신청 · 기록 공개)의 뼈대 — 버튼이 옆에 하나면 `single`, 아래 줄에 있으면 `double`. */
  pendingReviews: 'single' | 'double' | null;
  /** 블록마다 마지막으로 잰 높이(px)와 그때의 창 폭. 글자가 몇 줄로 접히는지는 폭이 정하므로 폭이 같을 때만 쓴다. */
  heights: HomeBlockHeights;
};

/** 답이 온 뒤에야 높이가 정해지는 블록 — 맨 위 카드 묶음. */
export const HOME_HEIGHT_BLOCKS = ['top'] as const;
export type HomeHeightBlock = (typeof HOME_HEIGHT_BLOCKS)[number];
type HomeBlockHeights = Partial<Record<HomeHeightBlock | 'width', number>>;
/** `<html>` 의 CSS 변수 이름 머리 — `app/desktop/home.css` 의 `[data-home-reserve]` 규칙이 읽는다. */
export const HOME_HEIGHT_VARIABLE = '--tm-home-height-';

export const HOME_LAYOUT_MEMORY_KEY = 'teameet.home.layout';
export const SESSION_ATTRIBUTE = 'data-v1-session';
export const HOME_NEXT_ATTRIBUTE = 'data-home-next';
export const HOME_REVIEWS_ATTRIBUTE = 'data-home-reviews';
/** 맨 위 카드의 답을 기다리는 최대 시간(ms). */
export const HOME_HOLD_MAX_MS = 3000;

/** 기억이 없을 때(첫 방문) 잡는 자리 — 로그인 홈의 가장 흔한 완성 모양. 인라인 스크립트도 같은 값을 쓴다. */
export const DEFAULT_HOME_TOP_CARDS: HomeTopCardsMemory = { nextGame: true, pendingReviews: 'double', heights: {} };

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
  applyHeights(memory.heights);
}

function applyHeights(heights: HomeBlockHeights) {
  for (const block of HOME_HEIGHT_BLOCKS) {
    const height = heights.width === window.innerWidth ? heights[block] : undefined;
    if (typeof height === 'number') document.documentElement.style.setProperty(HOME_HEIGHT_VARIABLE + block, `${height}px`);
    else document.documentElement.style.removeProperty(HOME_HEIGHT_VARIABLE + block);
  }
}

/** 저장된 기억. 없거나 깨졌으면 기본 모양이고, 뒤에 생긴 칸(`heights`)이 없는 예전 기억은 그 칸만 기본값을 쓴다(인라인 스크립트와 같은 규칙). */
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
    heights: stored.heights ?? DEFAULT_HOME_TOP_CARDS.heights,
  };
}

/** 쓰는 곳이 둘(카드 유무는 홈 클라이언트, 높이는 블록)이라 넘긴 칸만 바꾸고 나머지는 저장된 값을 지킨다. */
export function writeHomeTopCardsMemory(patch: Partial<HomeTopCardsMemory>) {
  const memory = { ...readHomeTopCardsMemory(), ...patch };
  applyAttributes(memory);
  try {
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify(memory));
  } catch (error) {
    console.warn('홈 화면 자리 기억을 저장하지 못했어요. 다음 방문은 기본 자리로 그려요.', error);
  }
}

/** 창 폭이 달라졌으면 다른 블록의 옛 높이는 버린다 — 새 폭의 높이로 읽히지 않게. */
export function writeHomeBlockHeight(block: HomeHeightBlock, height: number) {
  const { heights } = readHomeTopCardsMemory();
  const width = window.innerWidth;
  writeHomeTopCardsMemory({ heights: { ...(heights.width === width ? heights : {}), width, [block]: height } });
}

/** 첫 페인트 스크립트는 문서를 열 때만 창 폭을 본다 — 앱 안에서 홈으로 돌아왔을 때 지금 폭의 높이만 남긴다. */
export function refreshHomeBlockHeights() {
  applyHeights(readHomeTopCardsMemory().heights);
}

/** 로그아웃 때 지운다 — 같은 기기의 다음 사람이 앞사람의 모양(다음 경기·후기 유무)을 물려받지 않게. */
export function clearHomeTopCardsMemory() {
  if (typeof window === 'undefined') return;
  applyAttributes(DEFAULT_HOME_TOP_CARDS);
  try {
    window.localStorage.removeItem(HOME_LAYOUT_MEMORY_KEY);
  } catch (error) {
    console.warn('홈 화면 자리 기억을 지우지 못했어요.', error);
  }
}
