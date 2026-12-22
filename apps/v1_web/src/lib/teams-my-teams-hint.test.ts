import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TEAMS_MY_TEAMS_ATTRIBUTE,
  TEAMS_MY_TEAMS_INIT_SCRIPT,
  TEAMS_MY_TEAMS_MEMORY_KEY,
  writeTeamsMyTeamsMemory,
} from './teams-my-teams-hint';

const html = document.documentElement;
const attribute = () => html.getAttribute(TEAMS_MY_TEAMS_ATTRIBUTE);

function runInitScript() {
  html.removeAttribute(TEAMS_MY_TEAMS_ATTRIBUTE);
  new Function(TEAMS_MY_TEAMS_INIT_SCRIPT)();
  return attribute();
}

beforeEach(() => {
  window.localStorage.clear();
  html.removeAttribute(TEAMS_MY_TEAMS_ATTRIBUTE);
  vi.restoreAllMocks();
});

describe('teams-my-teams-hint 인라인 스크립트', () => {
  it('기억이 없으면(첫 방문·손님) 자리를 잡지 않는다', () => {
    expect(runInitScript()).toBe('0');
  });

  it('지난 방문에 내 팀 줄이 있었다고 기억하면 자리를 잡는다', () => {
    window.localStorage.setItem(TEAMS_MY_TEAMS_MEMORY_KEY, '1');
    expect(runInitScript()).toBe('1');
  });

  it('깨진 값이나 저장소 오류는 자리를 잡지 않는 쪽이다', () => {
    window.localStorage.setItem(TEAMS_MY_TEAMS_MEMORY_KEY, 'yes');
    expect(runInitScript()).toBe('0');

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    expect(runInitScript()).toBe('0');
  });
});

describe('writeTeamsMyTeamsMemory', () => {
  it('있음은 키와 속성을 남기고, 없음은 키를 지운다 — 스크립트와 같은 답이어야 한다', () => {
    writeTeamsMyTeamsMemory(true);
    expect(attribute()).toBe('1');
    expect(window.localStorage.getItem(TEAMS_MY_TEAMS_MEMORY_KEY)).toBe('1');
    expect(runInitScript()).toBe('1');

    writeTeamsMyTeamsMemory(false);
    expect(attribute()).toBe('0');
    expect(window.localStorage.getItem(TEAMS_MY_TEAMS_MEMORY_KEY)).toBeNull();
    expect(runInitScript()).toBe('0');
  });

  it('저장소를 못 써도 속성은 맞추고 경고만 남긴다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });

    writeTeamsMyTeamsMemory(true);

    expect(attribute()).toBe('1');
    expect(warn).toHaveBeenCalled();
  });
});
