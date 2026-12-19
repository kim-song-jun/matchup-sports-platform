import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScoreboardAutoRetry } from './scoreboard-auto-retry';
import { SCOREBOARD_TIMING } from './scoreboard-constants';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe('ScoreboardAutoRetry — 첫 열기부터 404·서버 오류인 TV 가 스스로 다시 받는다', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    router.refresh.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('느린 받기 주기가 지나야 서버 화면을 다시 받고, 그 뒤에도 주기마다 한 번씩 받는다', () => {
    render(<ScoreboardAutoRetry />);

    advance(SCOREBOARD_TIMING.slowPollMs - 1);
    expect(router.refresh).not.toHaveBeenCalled();

    advance(1);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    advance(2 * SCOREBOARD_TIMING.slowPollMs);
    expect(router.refresh).toHaveBeenCalledTimes(3);
  });

  it('탭이 숨겨져 있어도 멈추지 않는다 — TV 는 계속 켜져 있다', () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    render(<ScoreboardAutoRetry />);

    advance(SCOREBOARD_TIMING.slowPollMs);

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('언마운트되면 더 받지 않는다', () => {
    const { unmount } = render(<ScoreboardAutoRetry />);
    advance(SCOREBOARD_TIMING.slowPollMs);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    unmount();
    advance(5 * SCOREBOARD_TIMING.slowPollMs);

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('오류 경계가 reset 을 주면 다시 받을 때마다 경계도 함께 되돌린다', () => {
    const reset = vi.fn();
    render(<ScoreboardAutoRetry reset={reset} />);

    advance(SCOREBOARD_TIMING.slowPollMs);

    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
