import { describe, expect, it } from 'vitest';
import { anchorClock, formatBoardClock, shownElapsedMs } from './scoreboard-clock';

const live = { periodNumber: 2, elapsedMs: 125_000, isPaused: false };

describe('전광판 시계', () => {
  it('1초씩 흐르고 표기는 후반 2:08', () => {
    const a = anchorClock(null, live, 0)!;
    expect(shownElapsedMs(a, 3_000, null)).toBe(128_000);
    expect(formatBoardClock(a, 3_000, null, 2)).toBe('후반 2:08');
  });

  it('일시 중지면 멈추고, 끊김(frozenAtMs) 뒤로는 흐르지 않는다', () => {
    const paused = anchorClock(null, { ...live, isPaused: true }, 0)!;
    expect(shownElapsedMs(paused, 9_000, null)).toBe(125_000);

    const running = anchorClock(null, live, 0)!;
    expect(shownElapsedMs(running, 9_000, 1_000)).toBe(126_000);
    // 받은 시각보다 앞선 끊김 시각은 시계를 되감지 않는다
    expect(shownElapsedMs(running, 9_000, -500)).toBe(125_000);
  });

  it('2초 이하로 뒤로 간 응답은 거꾸로 돌리지 않는다', () => {
    const a = anchorClock(null, live, 0)!; // 3초 뒤 보이는 값 128_000
    const kept = anchorClock(a, { ...live, elapsedMs: 127_300 }, 3_000)!;
    expect(kept.elapsedMs).toBe(128_000);
    expect(shownElapsedMs(kept, 4_000, null)).toBe(129_000);

    // 경계: 정확히 2초 작으면 아직 이어 간다, 2초를 넘으면 정정으로 보고 바로 맞춘다
    expect(anchorClock(a, { ...live, elapsedMs: 126_000 }, 3_000)!.elapsedMs).toBe(128_000);
    expect(anchorClock(a, { ...live, elapsedMs: 125_999 }, 3_000)!.elapsedMs).toBe(125_999);
    expect(anchorClock(a, { ...live, elapsedMs: 120_000 }, 3_000)!.elapsedMs).toBe(120_000);
  });

  it('앞서 가는 응답은 그대로 따라간다', () => {
    const a = anchorClock(null, live, 0)!;
    expect(anchorClock(a, { ...live, elapsedMs: 131_000 }, 3_000)!.elapsedMs).toBe(131_000);
  });

  it('구간이 바뀌면 새 값, clock 이 없으면 null', () => {
    const first = anchorClock(null, { periodNumber: 1, elapsedMs: 900_000, isPaused: false }, 0)!;
    const second = anchorClock(first, { periodNumber: 2, elapsedMs: 1_000, isPaused: false }, 1_000)!;
    expect(second).toMatchObject({ periodNumber: 2, elapsedMs: 1_000, anchoredAtMs: 1_000 });
    expect(anchorClock(first, null, 1_000)).toBeNull();
    // 다른 구간의 값과는 이어 붙이지 않는다 — 값이 가까워도 새 응답 그대로
    expect(anchorClock(first, { periodNumber: 2, elapsedMs: 900_500, isPaused: false }, 1_000)!.elapsedMs).toBe(900_500);
  });

  it('일시 중지 응답으로 바뀌어도 거꾸로 가지 않고 그 값에서 멈춘다', () => {
    const a = anchorClock(null, live, 0)!;
    const paused = anchorClock(a, { ...live, elapsedMs: 127_000, isPaused: true }, 3_000)!;
    expect(shownElapsedMs(paused, 20_000, null)).toBe(128_000);
  });

  it('단판은 앞말 없이 12:34, 구간 수를 모르면 전·후반 말머리', () => {
    const single = anchorClock(null, { periodNumber: 1, elapsedMs: 754_000, isPaused: false }, 0)!;
    expect(formatBoardClock(single, 0, null, 1)).toBe('12:34');
    expect(formatBoardClock(single, 0, null, null)).toBe('전반 12:34');
    expect(formatBoardClock(single, 0, null)).toBe('전반 12:34');
  });

  it('304 캐시 응답(serverNowMs · 시계 동일)은 기존 닻을 유지해 되감지 않고, 새 serverNowMs 는 다시 맞춘다', () => {
    const initial = anchorClock(null, live, 1_000, 1_000_000)!;
    // 20초 뒤 브라우저 HTTP 캐시가 304 로 직전 본문(serverNowMs=1_000_000, elapsedMs=125_000)을 돌려줘도 기존 닻 유지
    const cached304 = anchorClock(initial, live, 21_000, 1_000_000);
    expect(cached304).toBe(initial);
    expect(shownElapsedMs(cached304!, 21_000, null)).toBe(145_000);

    // 실제 200 새 응답(새 serverNowMs)으로 서버 정정 시계가 오면 새 닻으로 맞춘다
    const corrected200 = anchorClock(cached304, { ...live, elapsedMs: 120_000 }, 23_000, 1_022_000)!;
    expect(corrected200).not.toBe(initial);
    expect(corrected200.elapsedMs).toBe(120_000);
    expect(corrected200.serverNowMs).toBe(1_022_000);
  });
});
