import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_INIT_SCRIPT, THEME_STORAGE_KEY } from './theme';

// 인라인 스크립트가 첫 페인트 전에 실제로 하는 일을 본다 — 문자열 모양이 아니라 실행 결과를 확인한다.
function runInitScript(url: string) {
  history.replaceState({}, '', url);
  new Function(THEME_INIT_SCRIPT)();
  return document.documentElement.classList.contains('dark');
}

describe('THEME_INIT_SCRIPT', () => {
  beforeEach(() => {
    document.documentElement.classList.remove('dark');
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    history.replaceState({}, '', '/');
  });

  it('전광판 경로는 저장된 테마와 상관없이 다크, theme=light 만 라이트', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    expect(runInitScript('/tournaments/t1/scoreboard')).toBe(true);

    document.documentElement.classList.remove('dark');
    expect(runInitScript('/tournaments/t1/scoreboard/?mode=a&theme=blue')).toBe(true);

    document.documentElement.classList.remove('dark');
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    expect(runInitScript('/tournaments/t1/scoreboard?theme=light')).toBe(false);
  });

  it('전광판 경로에서는 사용자의 테마 설정을 읽지 않는다', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    runInitScript('/tournaments/t1/scoreboard');
    expect(getItem).not.toHaveBeenCalled();
  });

  it('다른 경로는 저장된 선호도를 따른다', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    expect(runInitScript('/home')).toBe(true);

    document.documentElement.classList.remove('dark');
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    expect(runInitScript('/home')).toBe(false);

    // 전광판과 이름만 비슷한 경로는 전광판이 아니다.
    document.documentElement.classList.remove('dark');
    expect(runInitScript('/tournaments/t1/scoreboard-x?theme=dark')).toBe(false);
    expect(runInitScript('/tournaments/t1')).toBe(false);
  });

  it('저장값이 없으면 기본값(라이트)이다', () => {
    expect(runInitScript('/home')).toBe(false);
  });
});
