import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyRecruitStripAttribute,
  TEAMS_RECRUIT_STRIP_ATTRIBUTE,
  TEAMS_RECRUIT_STRIP_INIT_SCRIPT,
  TEAMS_RECRUIT_STRIP_MEMORY_KEY,
  writeRecruitStripMemory,
} from './teams-recruit-strip-hint';

const html = document.documentElement;
const attribute = () => html.getAttribute(TEAMS_RECRUIT_STRIP_ATTRIBUTE);
const stored = () => JSON.parse(window.localStorage.getItem(TEAMS_RECRUIT_STRIP_MEMORY_KEY) ?? 'null');

function runInitScript(search: string) {
  window.history.replaceState(null, '', `/teams${search}`);
  new Function(TEAMS_RECRUIT_STRIP_INIT_SCRIPT)();
  return attribute();
}

beforeEach(() => {
  window.localStorage.clear();
  html.removeAttribute(TEAMS_RECRUIT_STRIP_ATTRIBUTE);
  window.history.replaceState(null, '', '/teams');
  vi.restoreAllMocks();
});

describe('teams-recruit-strip-hint 인라인 스크립트', () => {
  it('기억이 없으면(첫 방문) 자리를 잡는다', () => {
    expect(runInitScript('')).toBe('1');
  });

  it('주소의 종목이 비어 있었다고 기억될 때만 자리를 잡지 않고, 다른 종목에는 영향이 없다', () => {
    window.localStorage.setItem(TEAMS_RECRUIT_STRIP_MEMORY_KEY, JSON.stringify({ all: true, 'sport-run': false }));

    expect(runInitScript('?sportId=sport-run')).toBe('0');
    expect(runInitScript('?sportId=sport-futsal')).toBe('1');
    expect(runInitScript('')).toBe('1');
  });

  it('종목 없는 주소는 전체(all) 기억을 따른다', () => {
    window.localStorage.setItem(TEAMS_RECRUIT_STRIP_MEMORY_KEY, JSON.stringify({ all: false }));

    expect(runInitScript('')).toBe('0');
  });

  it('기억이 깨졌으면 자리를 잡는다', () => {
    window.localStorage.setItem(TEAMS_RECRUIT_STRIP_MEMORY_KEY, '{not json');
    expect(runInitScript('')).toBe('1');

    window.localStorage.setItem(TEAMS_RECRUIT_STRIP_MEMORY_KEY, JSON.stringify({ all: 'no' }));
    expect(runInitScript('')).toBe('1');
  });
});

describe('writeRecruitStripMemory', () => {
  it('종목별로 남기고 그 종목의 <html> 속성을 맞춘다 — 스크립트와 같은 답이어야 한다', () => {
    writeRecruitStripMemory('all', false);
    expect(attribute()).toBe('0');
    writeRecruitStripMemory('sport-futsal', true);
    expect(attribute()).toBe('1');

    expect(stored()).toEqual({ all: false, 'sport-futsal': true });
    expect(runInitScript('')).toBe('0');
    expect(runInitScript('?sportId=sport-futsal')).toBe('1');
  });

  it('종목이 바뀌면 속성을 그 종목의 기억에 맞춘다', () => {
    window.localStorage.setItem(TEAMS_RECRUIT_STRIP_MEMORY_KEY, JSON.stringify({ all: true, 'sport-run': false }));

    applyRecruitStripAttribute('sport-run');
    expect(attribute()).toBe('0');
    applyRecruitStripAttribute('all');
    expect(attribute()).toBe('1');
  });

  it('주소로 들어온 임의 종목이 쌓여도 기억은 상한을 넘지 않는다', () => {
    for (let index = 0; index < 25; index += 1) writeRecruitStripMemory(`sport-${index}`, false);

    expect(Object.keys(stored()).length).toBeLessThanOrEqual(20);
    expect(stored()['sport-24']).toBe(false);
  });

  it('저장소를 못 써도 속성은 맞추고 경고만 남긴다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });

    writeRecruitStripMemory('all', false);

    expect(attribute()).toBe('0');
    expect(warn).toHaveBeenCalled();
  });
});
