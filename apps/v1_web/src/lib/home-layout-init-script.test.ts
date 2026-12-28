import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOME_HEIGHT_BLOCKS, HOME_LAYOUT_MEMORY_KEY, writeHomeBlockHeight, writeHomeTopCardsMemory } from './home-layout-hint';
import { HOME_LAYOUT_INIT_SCRIPT } from './home-layout-init-script';
import { clearStoredV1Session, saveStoredV1Session, V1_SESSION_HINT_KEY, V1_USER_ID_KEY } from './session-storage';

const html = document.documentElement;

function runInitScript() {
  new Function(HOME_LAYOUT_INIT_SCRIPT)();
  return {
    session: html.getAttribute('data-v1-session'),
    next: html.getAttribute('data-home-next'),
    reviews: html.getAttribute('data-home-reviews'),
  };
}

describe('HOME_LAYOUT_INIT_SCRIPT', () => {
  it('초기 스크립트의 고정 블록 목록이 모든 홈 높이 키와 일치한다', () => {
    const heights = Object.fromEntries(HOME_HEIGHT_BLOCKS.map((key, index) => [key, 100 + index]));
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify({
      nextGame: true, pendingReviews: null, heights: { ...heights, width: window.innerWidth, extra: 999 },
    }));
    runInitScript();
    for (const [key, value] of Object.entries(heights)) {
      expect(html.style.getPropertyValue(`--tm-home-height-${key}`)).toBe(`${value}px`);
      html.style.removeProperty(`--tm-home-height-${key}`);
    }
    expect(html.style.getPropertyValue('--tm-home-height-extra')).toBe('');
  });

  beforeEach(() => {
    window.localStorage.clear();
    for (const name of ['data-v1-session', 'data-home-next', 'data-home-reviews']) html.removeAttribute(name);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('힌트가 없으면 손님, 있으면 로그인 — 기억이 없을 때는 가장 흔한 모양(다음 경기 + 버튼 둘)', () => {
    expect(runInitScript()).toEqual({ session: 'guest', next: '1', reviews: 'double' });

    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    expect(runInitScript()).toEqual({ session: 'member', next: '1', reviews: 'double' });
  });

  it('저장된 모양을 따르고, 모양이 깨진 값은 무시한다', () => {
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify({ nextGame: false, pendingReviews: null }));
    expect(runInitScript()).toMatchObject({ next: '0', reviews: 'none' });

    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify({ nextGame: 'yes', pendingReviews: 'triple' }));
    expect(runInitScript()).toMatchObject({ next: '1', reviews: 'double' });
  });

  it('없어진 칸(featured·chatRooms)이 남은 예전 기억도 맨 위 카드 모양은 따른다', () => {
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify({ nextGame: false, pendingReviews: 'single', featured: true, featuredMatch: false, chatRooms: 1 }));
    expect(runInitScript()).toMatchObject({ next: '0', reviews: 'single' });
  });

  it('모양 기억이 깨져도 로그인한 사람은 로그인으로 두고 모양만 기본값', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, '{not json');
    expect(runInitScript()).toEqual({ session: 'member', next: '1', reviews: 'double' });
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

describe('로그인·로그아웃이 속성과 기억을 함께 고친다', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('로그아웃하면 기억을 지워 다음 사람이 앞사람의 카드 모양을 물려받지 않는다', () => {
    saveStoredV1Session({ userId: 'user-1' });
    expect(html.getAttribute('data-v1-session')).toBe('member');
    writeHomeTopCardsMemory({ nextGame: false, pendingReviews: 'single' });
    expect(html.getAttribute('data-home-reviews')).toBe('single');

    clearStoredV1Session();

    expect(window.localStorage.getItem(HOME_LAYOUT_MEMORY_KEY)).toBeNull();
    expect(runInitScript()).toEqual({ session: 'guest', next: '1', reviews: 'double' });
  });

  it('로그아웃 직후 같은 문서에서도 속성이 바로 손님·기본 모양으로 바뀐다', () => {
    saveStoredV1Session({ userId: 'user-1' });
    writeHomeTopCardsMemory({ nextGame: false, pendingReviews: null });

    clearStoredV1Session();

    expect(html.getAttribute('data-v1-session')).toBe('guest');
    expect(html.getAttribute('data-home-next')).toBe('1');
    expect(html.getAttribute('data-home-reviews')).toBe('double');
  });
});

describe('writeHomeTopCardsMemory — 쓰는 곳이 둘이라 넘긴 칸만 바꾼다', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  const stored = () => JSON.parse(window.localStorage.getItem(HOME_LAYOUT_MEMORY_KEY) ?? 'null');

  it('카드 칸만 써도 재어 둔 높이가 지워지지 않고, 그 반대도 같다', () => {
    writeHomeTopCardsMemory({ nextGame: false, pendingReviews: 'single' });
    writeHomeBlockHeight('top', 370);
    writeHomeTopCardsMemory({ nextGame: true });
    expect(stored()).toEqual({ nextGame: true, pendingReviews: 'single', heights: { width: window.innerWidth, top: 370 } });
  });

  it('기억이 깨져 있으면 기본 모양 위에 넘긴 칸만 얹는다', () => {
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, '{not json');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    writeHomeTopCardsMemory({ nextGame: false });

    expect(stored()).toEqual({ nextGame: false, pendingReviews: 'double', heights: {} });
  });
});

describe('블록 높이 기억 — 같은 창 폭의 로그인한 사람에게만 첫 페인트부터 쓴다', () => {
  const heightVars = () =>
    Object.fromEntries(HOME_HEIGHT_BLOCKS.map((block) => [block, html.style.getPropertyValue(`--tm-home-height-${block}`)]).filter(([, value]) => value !== ''));
  const firstPaintHeights = (heights: unknown) => {
    html.removeAttribute('style');
    window.localStorage.setItem(HOME_LAYOUT_MEMORY_KEY, JSON.stringify({ nextGame: true, pendingReviews: 'double', heights }));
    runInitScript();
    return heightVars();
  };

  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    html.removeAttribute('style');
  });

  it('잰 블록만 변수로 붙이고, 창 폭이 다르거나 쓸 수 없는 값이면 붙이지 않는다', () => {
    const width = window.innerWidth;
    expect(firstPaintHeights({ width, top: 370.5, featured: 428 })).toEqual({ top: '370.5px' });
    expect(firstPaintHeights({ width: width + 1, top: 370 })).toEqual({});
    expect(firstPaintHeights({ width, top: '370' })).toEqual({});
    for (const old of [undefined, null, 'tall']) expect(firstPaintHeights(old)).toEqual({});
  });

  it('손님에게는 기억이 남아 있어도 붙이지 않는다', () => {
    window.localStorage.removeItem(V1_USER_ID_KEY);
    expect(firstPaintHeights({ width: window.innerWidth, top: 370 })).toEqual({});
  });

  it('블록을 재어도 카드 기억은 남고, 창 폭이 바뀐 뒤에는 옛 폭의 높이를 버린다', () => {
    writeHomeTopCardsMemory({ nextGame: false, pendingReviews: 'single' });
    writeHomeBlockHeight('top', 370);
    const stored = () => JSON.parse(window.localStorage.getItem(HOME_LAYOUT_MEMORY_KEY) ?? 'null');
    expect(stored()).toMatchObject({ nextGame: false, pendingReviews: 'single', heights: { width: window.innerWidth, top: 370 } });
    expect(heightVars()).toEqual({ top: '370px' });

    const before = window.innerWidth;
    vi.stubGlobal('innerWidth', before + 100);
    try {
      writeHomeBlockHeight('top', 354);
      expect(stored().heights).toEqual({ width: before + 100, top: 354 });
      expect(heightVars()).toEqual({ top: '354px' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('로그아웃하면 붙여 둔 높이도 지운다', () => {
    saveStoredV1Session({ userId: 'user-1' });
    writeHomeBlockHeight('top', 370);
    clearStoredV1Session();
    expect(heightVars()).toEqual({});
  });
});
