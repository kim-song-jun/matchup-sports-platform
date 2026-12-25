import { act, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PORTRAIT_NARROW_QUERY } from './scoreboard-constants';
import { useFullscreen, useIdleCursor, useKeepAwake, useNow, usePortraitNarrow, usePrefersReducedMotion } from './use-board-env';

// 브라우저 API(Screen Wake Lock·Fullscreen·matchMedia)는 jsdom 에 없다 — 아래 스텁이 불가피한 브라우저 API mock 이다.

function stubVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
}

describe('useNow', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] }));
  afterEach(() => vi.useRealTimers());

  it('마운트하면 지금 시각, 그 뒤 주기마다 갱신한다', () => {
    vi.setSystemTime(Date.parse('2026-12-06T05:08:21.000Z'));
    const { result } = renderHook(() => useNow(1000));
    expect(result.current).toBe(Date.parse('2026-12-06T05:08:21.000Z'));

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(result.current).toBe(Date.parse('2026-12-06T05:08:24.000Z'));
  });
});

describe('useKeepAwake', () => {
  const originalWakeLock = Object.getOwnPropertyDescriptor(navigator, 'wakeLock');
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubVisibility('visible');
  });
  afterEach(() => {
    if (originalWakeLock) Object.defineProperty(navigator, 'wakeLock', originalWakeLock);
    else Reflect.deleteProperty(navigator, 'wakeLock');
    warn.mockRestore();
    Reflect.deleteProperty(document, 'visibilityState');
  });

  function stubWakeLock(request: ReturnType<typeof vi.fn>) {
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
  }

  function sentinel() {
    return { released: false, release: vi.fn(async () => {}) };
  }

  it('열 때 화면 켜 두기를 요청하고, 화면이 다시 보일 때마다 다시 요청한다', async () => {
    const first = sentinel();
    const second = sentinel();
    const request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    stubWakeLock(request);

    const { result } = renderHook(() => useKeepAwake());
    await act(async () => {});
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenLastCalledWith('screen');
    expect(result.current).toBe('active');

    stubVisibility('hidden');
    act(() => {
      fireEvent(document, new Event('visibilitychange'));
    });
    expect(request).toHaveBeenCalledTimes(1);

    stubVisibility('visible');
    await act(async () => {
      fireEvent(document, new Event('visibilitychange'));
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(first.release).toHaveBeenCalledTimes(1);
    expect(result.current).toBe('active');
  });

  it('닫을 때 잡고 있던 것을 놓는다', async () => {
    const held = sentinel();
    stubWakeLock(vi.fn().mockResolvedValue(held));
    const { unmount } = renderHook(() => useKeepAwake());
    await act(async () => {});

    unmount();

    expect(held.release).toHaveBeenCalledTimes(1);
  });

  it('브라우저가 지원하지 않으면 unsupported 이고 경고를 남긴다', async () => {
    Reflect.deleteProperty(navigator, 'wakeLock');
    const { result } = renderHook(() => useKeepAwake());
    await act(async () => {});

    expect(result.current).toBe('unsupported');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('요청이 거절되면 denied 이고 경고를 남긴다', async () => {
    stubWakeLock(vi.fn().mockRejectedValue(new Error('NotAllowedError')));
    const { result } = renderHook(() => useKeepAwake());
    await act(async () => {});

    expect(result.current).toBe('denied');
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('useIdleCursor', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => vi.useRealTimers());

  it('가만히 있으면 숨기고, 마우스·키보드·터치가 움직이면 다시 보인다', () => {
    const { result } = renderHook(() => useIdleCursor(3000));
    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(2999);
    });
    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(true);

    act(() => {
      fireEvent.mouseMove(document.body);
    });
    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(result.current).toBe(true);

    act(() => {
      fireEvent.keyDown(document.body, { key: 'Tab' });
    });
    expect(result.current).toBe(false);
  });

  it('움직일 때마다 3초를 새로 센다', () => {
    const { result } = renderHook(() => useIdleCursor(3000));

    act(() => {
      vi.advanceTimersByTime(2000);
      fireEvent.mouseMove(document.body);
      vi.advanceTimersByTime(2000);
    });

    expect(result.current).toBe(false);
  });

  it('닫으면 이벤트와 타이머를 정리한다', () => {
    const { unmount } = renderHook(() => useIdleCursor(3000));
    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('useFullscreen', () => {
  const requestFullscreen = vi.fn(async () => {});
  const exitFullscreen = vi.fn(async () => {});
  let fullscreenElement: Element | null = null;

  beforeEach(() => {
    fullscreenElement = null;
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreenElement });
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exitFullscreen });
    Object.defineProperty(document.documentElement, 'requestFullscreen', { configurable: true, value: requestFullscreen });
  });
  afterEach(() => {
    for (const name of ['fullscreenEnabled', 'fullscreenElement', 'exitFullscreen']) Reflect.deleteProperty(document, name);
    Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
    vi.clearAllMocks();
  });

  it('지원하면 누를 때 문서 전체를 전체 화면으로, 이미 전체 화면이면 끝낸다', () => {
    const { result } = renderHook(() => useFullscreen());
    expect(result.current).toMatchObject({ supported: true, active: false });

    act(() => result.current.toggle());
    expect(requestFullscreen).toHaveBeenCalledTimes(1);

    fullscreenElement = document.documentElement;
    act(() => {
      fireEvent(document, new Event('fullscreenchange'));
    });
    expect(result.current.active).toBe(true);

    act(() => result.current.toggle());
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
  });

  it('지원하지 않으면 supported 가 false 다', () => {
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: false });
    const { result } = renderHook(() => useFullscreen());

    expect(result.current.supported).toBe(false);
  });

  it('enter 는 성공하면 true, 브라우저가 거절하면 경고를 남기고 false 를 돌려준다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useFullscreen());

    await expect(result.current.enter()).resolves.toBe(true);
    requestFullscreen.mockRejectedValueOnce(new Error('denied'));
    await expect(result.current.enter()).resolves.toBe(false);

    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('접두사 API 만 있는 브라우저(Safari 16.4 이전)도 지원·진입·상태·이벤트를 따라간다', async () => {
    Reflect.deleteProperty(document, 'fullscreenEnabled');
    Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
    const webkitRequestFullscreen = vi.fn();
    let webkitElement: Element | null = null;
    Object.defineProperty(document, 'webkitFullscreenEnabled', { configurable: true, value: true });
    Object.defineProperty(document, 'webkitFullscreenElement', { configurable: true, get: () => webkitElement });
    Object.defineProperty(document.documentElement, 'webkitRequestFullscreen', { configurable: true, value: webkitRequestFullscreen });
    try {
      const { result } = renderHook(() => useFullscreen());
      expect(result.current).toMatchObject({ supported: true, active: false });

      await expect(result.current.enter()).resolves.toBe(true);
      expect(webkitRequestFullscreen).toHaveBeenCalledTimes(1);

      webkitElement = document.documentElement;
      act(() => {
        fireEvent(document, new Event('webkitfullscreenchange'));
      });
      expect(result.current.active).toBe(true);
    } finally {
      for (const name of ['webkitFullscreenEnabled', 'webkitFullscreenElement']) Reflect.deleteProperty(document, name);
      Reflect.deleteProperty(document.documentElement, 'webkitRequestFullscreen');
    }
  });

  it('요청 API 가 아예 없으면 enter 는 false 다', async () => {
    Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useFullscreen());

    await expect(result.current.enter()).resolves.toBe(false);
    warn.mockRestore();
  });

  it('요청이 거절되면 경고를 남기고 버튼 동작은 계속 가능하다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    requestFullscreen.mockRejectedValueOnce(new Error('denied'));
    const { result } = renderHook(() => useFullscreen());

    await act(async () => result.current.toggle());

    expect(warn).toHaveBeenCalledTimes(1);
    expect(result.current.active).toBe(false);
    warn.mockRestore();
  });
});

describe('usePrefersReducedMotion', () => {
  const originalMatchMedia = window.matchMedia;
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  function stubMatchMedia(initial: boolean) {
    let matches = initial;
    const listeners = new Set<() => void>();
    window.matchMedia = ((query: string) => ({
      get matches() {
        return matches;
      },
      media: query,
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    })) as unknown as typeof window.matchMedia;
    return (next: boolean) => {
      matches = next;
      for (const listener of listeners) listener();
    };
  }

  it('움직임 줄이기 설정을 읽고, 바뀌면 따라간다', () => {
    const change = stubMatchMedia(true);
    const { result } = renderHook(() => usePrefersReducedMotion());
    expect(result.current).toBe(true);

    act(() => change(false));

    expect(result.current).toBe(false);
  });
});

describe('usePortraitNarrow', () => {
  const originalMatchMedia = window.matchMedia;
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  /** 폰 세로 질의에만 `matches` 로 답하고, 다른 질의는 늘 거짓으로 답하는 matchMedia 스텁 */
  function stubNarrow(initial: boolean) {
    let narrow = initial;
    const listeners = new Set<() => void>();
    const asked: string[] = [];
    window.matchMedia = ((query: string) => {
      asked.push(query);
      return {
        get matches() {
          return narrow && query === PORTRAIT_NARROW_QUERY;
        },
        media: query,
        addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
      };
    }) as unknown as typeof window.matchMedia;
    return {
      asked,
      listeners,
      set: (next: boolean) => {
        narrow = next;
        for (const listener of listeners) listener();
      },
    };
  }

  it('스타일시트와 같은 질의(PORTRAIT_NARROW_QUERY)로 읽고, 화면을 돌리면 따라간다', () => {
    const env = stubNarrow(true);
    const { result } = renderHook(() => usePortraitNarrow());
    expect(result.current).toBe(true);
    expect(new Set(env.asked)).toEqual(new Set([PORTRAIT_NARROW_QUERY]));

    act(() => env.set(false));
    expect(result.current).toBe(false);
    act(() => env.set(true));
    expect(result.current).toBe(true);
  });

  it('언마운트하면 변경 구독을 푼다', () => {
    const env = stubNarrow(false);
    const { unmount } = renderHook(() => usePortraitNarrow());
    expect(env.listeners.size).toBe(1);

    unmount();

    expect(env.listeners.size).toBe(0);
  });
});
