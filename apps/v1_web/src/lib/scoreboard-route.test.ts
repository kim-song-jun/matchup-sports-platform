import { describe, expect, it } from 'vitest';
import { DEFAULT_SCOREBOARD_OPTIONS, isScoreboardPath, parseScoreboardParams, scoreboardHref } from './scoreboard-route';

describe('parseScoreboardParams', () => {
  it('기본값과 모르는 값', () => {
    expect(parseScoreboardParams(new URLSearchParams(''))).toEqual({
      mode: 'c',
      field: null,
      theme: 'dark',
      options: DEFAULT_SCOREBOARD_OPTIONS,
    });
    expect(parseScoreboardParams(new URLSearchParams('mode=zz&theme=blue'))).toEqual({
      mode: 'c',
      field: null,
      theme: 'dark',
      options: DEFAULT_SCOREBOARD_OPTIONS,
    });
    expect(parseScoreboardParams(new URLSearchParams('mode=a&field=A구장&theme=light'))).toEqual({
      mode: 'a',
      field: 'A구장',
      theme: 'light',
      options: DEFAULT_SCOREBOARD_OPTIONS,
    });
  });

  it('hide 파라미터로 표시 옵션을 끄고, 모르는 키는 무시한다', () => {
    expect(parseScoreboardParams(new URLSearchParams('hide=fouls,cards,unknown'))).toMatchObject({
      options: {
        standing: true,
        fouls: false,
        cards: false,
        scorers: true,
        clock: true,
      },
    });
  });

  it('mode 는 c·a·b·auto 만 받고 대소문자를 구분한다', () => {
    expect(['c', 'a', 'b', 'auto'].map((mode) => parseScoreboardParams(new URLSearchParams({ mode })).mode)).toEqual([
      'c',
      'a',
      'b',
      'auto',
    ]);
    expect(parseScoreboardParams(new URLSearchParams('mode=A')).mode).toBe('c');
  });

  it('비어 있는 field 는 구장을 고르지 않은 것으로 본다', () => {
    expect(parseScoreboardParams(new URLSearchParams('mode=a&field=')).field).toBeNull();
  });
});

describe('isScoreboardPath', () => {
  it('경로 판정(리그 id 도 같은 경로)', () => {
    expect(['/tournaments/t1/scoreboard', '/tournaments/t1/scoreboard/'].map(isScoreboardPath)).toEqual([true, true]);
    expect(
      ['/tournaments/t1', '/tournaments/t1/scoreboard-x', '/tournaments/t1/scoreboard/a', null, undefined].map(isScoreboardPath),
    ).toEqual([false, false, false, false, false]);
  });
});

describe('scoreboardHref', () => {
  it('기본값은 주소에서 뺀다', () => {
    expect(scoreboardHref('t1')).toBe('/tournaments/t1/scoreboard');
    expect(scoreboardHref('t1', { mode: 'c', field: null, theme: 'dark' })).toBe('/tournaments/t1/scoreboard');
  });

  it('기본값이 아닌 것만 이름을 붙여 인코딩한다', () => {
    expect(scoreboardHref('t1', { mode: 'a', field: 'A구장', theme: 'light' })).toBe(
      '/tournaments/t1/scoreboard?mode=a&field=A%EA%B5%AC%EC%9E%A5&theme=light',
    );
    expect(scoreboardHref('t1', { mode: 'auto' })).toBe('/tournaments/t1/scoreboard?mode=auto');
    expect(scoreboardHref('t1', { theme: 'light' })).toBe('/tournaments/t1/scoreboard?theme=light');
  });

  it('만든 주소는 같은 규칙으로 되읽힌다', () => {
    const href = scoreboardHref('t1', {
      mode: 'b',
      field: 'A구장 & B구장',
      theme: 'light',
      options: { ...DEFAULT_SCOREBOARD_OPTIONS, fouls: false, clock: false },
    });
    const [path, query] = href.split('?');
    expect(isScoreboardPath(path)).toBe(true);
    expect(parseScoreboardParams(new URLSearchParams(query))).toEqual({
      mode: 'b',
      field: 'A구장 & B구장',
      theme: 'light',
      options: { ...DEFAULT_SCOREBOARD_OPTIONS, fouls: false, clock: false },
    });
  });

  it('대회 id 의 경로 구분자는 인코딩해 경로가 바뀌지 않는다', () => {
    expect(isScoreboardPath(scoreboardHref('a/b'))).toBe(true);
    expect(scoreboardHref('a/b')).toBe('/tournaments/a%2Fb/scoreboard');
  });
});
