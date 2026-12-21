import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOME_FEATURED_HOLD_MAX_MS, HOME_HOLD_RELEASED_ATTRIBUTE, HOME_LAYOUT_MEMORY_KEY, writeHomeTopCardsMemory } from './home-layout-hint';
import { HOME_LAYOUT_INIT_SCRIPT } from './home-layout-init-script';
import { clearStoredV1Session, saveStoredV1Session, V1_SESSION_HINT_KEY, V1_USER_ID_KEY } from './session-storage';

const html = document.documentElement;

function runInitScript() {
  new Function(HOME_LAYOUT_INIT_SCRIPT)();
  return {
    session: html.getAttribute('data-v1-session'),
    next: html.getAttribute('data-home-next'),
    reviews: html.getAttribute('data-home-reviews'),
    featured: html.getAttribute('data-home-featured'),
    chat: html.getAttribute('data-home-chat'),
  };
}

describe('HOME_LAYOUT_INIT_SCRIPT', () => {
  beforeEach(() => {
    window.localStorage.clear();
    for (const name of ['data-v1-session', 'data-home-next', 'data-home-reviews', 'data-home-featured', 'data-home-chat']) html.removeAttribute(name);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('힌트가 없으면 손님, 있으면 로그인 — 기억이 없을 때는 가장 흔한 모양(다음 경기 + 버튼 둘)이고 추천은 모름', () => {
    expect(runInitScript()).toEqual({ session: 'guest', next: '1', reviews: 'double', featured: 'unknown', chat: '3' });

    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    expect(runInitScript()).toEqual({ session: 'member', next: '1', reviews: 'double', featured: 'unknown', chat: '3' });
  });

  it('저장된 모양을 따르고, 모양이 깨진 값은 무시한다', () => {
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify({ nextGame: false, pendingReviews: null, featured: false }));
    expect(runInitScript()).toMatchObject({ next: '0', reviews: 'none', featured: '0' });

    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify({ nextGame: 'yes', pendingReviews: 'triple', featured: false }));
    expect(runInitScript()).toMatchObject({ next: '1', reviews: 'double', featured: 'unknown' });

  });

  it('채팅 줄 수는 0~3 의 정수만 따르고, 범위 밖이거나 없는 값은 기본(3줄)으로 둔다', () => {
    const remember = (chatRooms: unknown) =>
      window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify({ nextGame: false, pendingReviews: null, featured: true, chatRooms }));

    for (const rooms of [0, 1, 2, 3]) {
      remember(rooms);
      expect(runInitScript().chat).toBe(String(rooms));
    }
    for (const bad of [4, -1, 1.5, '2', null]) {
      remember(bad);
      expect(runInitScript().chat).toBe('3');
    }
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify({ nextGame: false, pendingReviews: null }));
    expect(runInitScript()).toMatchObject({ next: '0', chat: '3' });
  });

  it('추천 칸이 없거나 쓸 수 없는 예전 기억은 맨 위 카드 모양은 따르고 추천은 모름으로 둔다', () => {
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify({ nextGame: false, pendingReviews: 'single' }));
    expect(runInitScript()).toMatchObject({ next: '0', reviews: 'single', featured: 'unknown' });

    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify({ nextGame: false, pendingReviews: 'single', featured: 'no' }));
    expect(runInitScript()).toMatchObject({ featured: 'unknown' });

    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify({ nextGame: false, pendingReviews: 'single', featured: null }));
    expect(runInitScript()).toMatchObject({ featured: 'unknown' });
  });

  it('모양 기억이 깨져도 로그인한 사람은 로그인으로 두고 모양만 기본값', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, '{not json');
    expect(runInitScript()).toEqual({ session: 'member', next: '1', reviews: 'double', featured: 'unknown', chat: '3' });
  });

  it('운영 빌드는 로그인 힌트(teameet.v1.session=active)만 보고, 깨진 모양 기억에도 로그인을 유지한다', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    const { HOME_LAYOUT_INIT_SCRIPT: productionScript } = await import('./home-layout-init-script');
    vi.unstubAllEnvs();
    const run = () => {
      new Function(productionScript)();
      return html.getAttribute('data-v1-session');
    };

    window.localStorage.setItem(V1_SESSION_HINT_KEY, 'active');
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, '{not json');
    expect(run()).toBe('member');
    expect(html.getAttribute('data-home-reviews')).toBe('double');

    window.localStorage.removeItem(V1_SESSION_HINT_KEY);
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    expect(run()).toBe('guest');
  });

  it('저장소를 읽을 수 없으면 손님 화면으로 둔다', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(runInitScript().session).toBe('guest');
  });
});

describe('추천 아래 비우기의 상한 — React 가 뜨기 전에도 인라인 스크립트가 건다', () => {
  const released = () => html.hasAttribute(HOME_HOLD_RELEASED_ATTRIBUTE);

  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    for (const name of ['data-v1-session', 'data-home-featured', HOME_HOLD_RELEASED_ATTRIBUTE]) html.removeAttribute(name);
    window.history.pushState({}, '', '/home');
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    window.history.pushState({}, '', '/');
  });

  it('홈 문서를 받은 로그인 첫 방문은 3초가 지나면 풀림 속성이 붙는다', () => {
    runInitScript();
    expect(html.getAttribute('data-home-featured')).toBe('unknown');
    expect(released()).toBe(false);

    vi.advanceTimersByTime(2999);
    expect(released()).toBe(false);

    vi.advanceTimersByTime(1);
    expect(released()).toBe(true);
  });

  it('비울 일이 없으면 풀림 속성을 붙이지 않는다 — 추천 기억이 있을 때·손님·홈이 아닌 문서', () => {
    const settle = () => {
      runInitScript();
      vi.advanceTimersByTime(HOME_FEATURED_HOLD_MAX_MS * 2);
      return released();
    };

    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify({ nextGame: true, pendingReviews: null, featured: false }));
    expect(settle()).toBe(false);

    window.localStorage.clear();
    expect(settle()).toBe(false);
    expect(html.getAttribute('data-v1-session')).toBe('guest');

    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    window.history.pushState({}, '', '/matches');
    expect(settle()).toBe(false);
    expect(html.getAttribute('data-v1-session')).toBe('member');

    window.history.pushState({}, '', '/home');
    expect(settle()).toBe(true);
  });

  it('로그아웃하면 풀림 속성을 지워 다음 로그인의 첫 방문도 다시 비울 수 있다', () => {
    runInitScript();
    vi.advanceTimersByTime(HOME_FEATURED_HOLD_MAX_MS);
    expect(released()).toBe(true);

    clearStoredV1Session();

    expect(released()).toBe(false);
  });
});

describe('로그인·로그아웃이 속성과 기억을 함께 고친다', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('로그아웃하면 기억을 지워 다음 사람이 앞사람의 카드 모양을 물려받지 않는다', () => {
    saveStoredV1Session({ userId: 'user-1' });
    expect(html.getAttribute('data-v1-session')).toBe('member');
    writeHomeTopCardsMemory({ nextGame: false, pendingReviews: 'single', featured: false, chatRooms: 0 });
    expect(html.getAttribute('data-home-reviews')).toBe('single');
    expect(html.getAttribute('data-home-chat')).toBe('0');
    expect(html.getAttribute('data-home-featured')).toBe('0');

    clearStoredV1Session();

    expect(window.localStorage.getItem(HOME_LAYOUT_MEMORY_KEY)).toBeNull();
    expect(runInitScript()).toEqual({ session: 'guest', next: '1', reviews: 'double', featured: 'unknown', chat: '3' });
  });

  it('로그아웃 직후 같은 문서에서도 속성이 바로 손님·기본 모양으로 바뀐다', () => {
    saveStoredV1Session({ userId: 'user-1' });
    writeHomeTopCardsMemory({ nextGame: false, pendingReviews: null, featured: false, chatRooms: 0 });

    clearStoredV1Session();

    expect(html.getAttribute('data-v1-session')).toBe('guest');
    expect(html.getAttribute('data-home-chat')).toBe('3');
    expect(html.getAttribute('data-home-next')).toBe('1');
    expect(html.getAttribute('data-home-reviews')).toBe('double');
    expect(html.getAttribute('data-home-featured')).toBe('unknown');
  });
});

describe('writeHomeTopCardsMemory — 쓰는 곳이 둘이라 넘긴 칸만 바꾼다', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  const stored = () => JSON.parse(window.localStorage.getItem(HOME_LAYOUT_MEMORY_KEY) ?? 'null');

  it('추천 칸만 써도 맨 위 카드 칸이 지워지지 않고, 그 반대도 같다', () => {
    writeHomeTopCardsMemory({ nextGame: false, pendingReviews: 'single' });
    writeHomeTopCardsMemory({ featured: false });
    writeHomeTopCardsMemory({ chatRooms: 1 });
    expect(stored()).toEqual({ nextGame: false, pendingReviews: 'single', featured: false, chatRooms: 1 });
    expect(html.getAttribute('data-home-chat')).toBe('1');

    writeHomeTopCardsMemory({ nextGame: true, pendingReviews: null });
    expect(stored()).toEqual({ nextGame: true, pendingReviews: null, featured: false, chatRooms: 1 });
    expect(html.getAttribute('data-home-featured')).toBe('0');
  });

  it('맨 위 카드만 써도 추천은 모름으로 남는다 — 추천이 정해지기 전에 「없음」이 저장되지 않는다', () => {
    writeHomeTopCardsMemory({ nextGame: false, pendingReviews: null });

    expect(stored()).toEqual({ nextGame: false, pendingReviews: null, featured: null, chatRooms: 3 });
    expect(html.getAttribute('data-home-featured')).toBe('unknown');
    expect(runInitScript()).toMatchObject({ next: '0', featured: 'unknown' });

    writeHomeTopCardsMemory({ featured: true });
    expect(html.getAttribute('data-home-featured')).toBe('1');
    expect(runInitScript()).toMatchObject({ featured: '1' });
  });

  it('기억이 깨져 있으면 기본 모양 위에 넘긴 칸만 얹는다', () => {
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, '{not json');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    writeHomeTopCardsMemory({ featured: false });

    expect(stored()).toEqual({ nextGame: true, pendingReviews: 'double', featured: false, chatRooms: 3 });
  });
});
