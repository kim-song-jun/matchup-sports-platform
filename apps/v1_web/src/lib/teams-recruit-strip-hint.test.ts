import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TEAMS_RECRUIT_STRIP_ATTRIBUTE,
  TEAMS_RECRUIT_STRIP_INIT_SCRIPT,
  TEAMS_RECRUIT_STRIP_MEMORY_KEY,
  writeRecruitStripMemory,
} from './teams-recruit-strip-hint';

const html = document.documentElement;
const attribute = () => html.getAttribute(TEAMS_RECRUIT_STRIP_ATTRIBUTE);

function runInitScript() {
  new Function(TEAMS_RECRUIT_STRIP_INIT_SCRIPT)();
  return attribute();
}

beforeEach(() => {
  window.localStorage.clear();
  html.removeAttribute(TEAMS_RECRUIT_STRIP_ATTRIBUTE);
  vi.restoreAllMocks();
});

describe('teams-recruit-strip-hint', () => {
  it('기억이 없거나(첫 방문) 깨졌으면 자리를 잡는다', () => {
    expect(runInitScript()).toBe('1');

    window.localStorage.setItem(TEAMS_RECRUIT_STRIP_MEMORY_KEY, '{not json');
    expect(runInitScript()).toBe('1');
  });

  it('남긴 답과 인라인 스크립트의 답이 같다', () => {
    writeRecruitStripMemory(false);
    expect(attribute()).toBe('0');
    expect(runInitScript()).toBe('0');

    writeRecruitStripMemory(true);
    expect(attribute()).toBe('1');
    expect(runInitScript()).toBe('1');
  });

  it('저장에 실패해도 이번 화면의 속성은 맞춘다', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });

    writeRecruitStripMemory(false);
    expect(attribute()).toBe('0');
  });
});
