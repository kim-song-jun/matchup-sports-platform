import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LIST_REGION_ATTRIBUTE,
  LIST_REGION_INIT_SCRIPT,
  LIST_REGION_MEMORY_KEY,
  applyListRegionMemory,
  readListRegionMemory,
  writeListRegionMemory,
  type ListRegionMemory,
} from './list-region-memory';
import type { MyTeamRegion } from './list-region-preference';
import { clearStoredV1Session, saveStoredV1Session } from './session-storage';

const SEOUL: ListRegionMemory = { userId: 'u1', status: 'ready', provinceId: 'r-seoul', provinceName: '서울' };
const NONE: ListRegionMemory = { userId: 'u1', status: 'none' };
const unknown: MyTeamRegion = { status: 'unknown' };
const runInitScript = () => new Function(LIST_REGION_INIT_SCRIPT)();
const attribute = () => document.documentElement.getAttribute(LIST_REGION_ATTRIBUTE);

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute(LIST_REGION_ATTRIBUTE);
  vi.restoreAllMocks();
});

describe('저장된 지역 기억', () => {
  it.each([[SEOUL], [NONE]])('쓴 값을 읽고 첫 페인트 전 스크립트가 같은 상태를 붙인다', (memory) => {
    writeListRegionMemory(memory);
    expect(readListRegionMemory()).toEqual(memory);
    document.documentElement.removeAttribute(LIST_REGION_ATTRIBUTE);
    runInitScript();
    expect(attribute()).toBe(memory.status);
  });

  it.each([
    ['깨진 JSON', '{'],
    ['계정 없음', '{"status":"none"}'],
    ['모르는 상태', '{"userId":"u1","status":"later"}'],
    ['시/도 없는 ready', '{"userId":"u1","status":"ready","provinceId":"r-seoul"}'],
  ])('%s 은 없는 것으로 본다', (_label, raw) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    window.localStorage.setItem(LIST_REGION_MEMORY_KEY, raw);
    expect(readListRegionMemory()).toBeNull();
    runInitScript();
    expect(attribute()).toBeNull();
  });

  it('저장된 다른 칸은 돌려주지 않는다', () => {
    window.localStorage.setItem(LIST_REGION_MEMORY_KEY, JSON.stringify({ ...SEOUL, district: '마포구' }));
    expect(readListRegionMemory()).toEqual(SEOUL);
  });

  it('로그아웃하면 기억과 자리 속성을 지운다', () => {
    writeListRegionMemory(SEOUL);
    clearStoredV1Session();
    expect(window.localStorage.getItem(LIST_REGION_MEMORY_KEY)).toBeNull();
    expect(readListRegionMemory()).toBeNull();
    expect(attribute()).toBeNull();
  });

  it('다른 계정의 세션을 저장하면 기억을 지운다', () => {
    writeListRegionMemory(SEOUL);
    saveStoredV1Session({ userId: 'u2' });
    expect(readListRegionMemory()).toBeNull();
    expect(attribute()).toBeNull();
  });

  it('같은 계정의 세션을 저장하면 기억을 둔다', () => {
    writeListRegionMemory(SEOUL);
    saveStoredV1Session({ userId: 'u1' });
    expect(readListRegionMemory()).toEqual(SEOUL);
    expect(attribute()).toBe('ready');
  });
});

describe('applyListRegionMemory', () => {
  const apply = (over: Partial<Parameters<typeof applyListRegionMemory>[0]>) =>
    applyListRegionMemory({ memory: SEOUL, live: unknown, authPending: true, userId: undefined, profileFailed: false, ...over });

  it('계정을 확인하는 동안과 같은 계정의 프로필을 기다리는 동안 기억을 쓴다', () => {
    const remembered = { status: 'ready', provinceId: 'r-seoul', provinceName: '서울', savedName: '서울' };
    expect(apply({})).toEqual({ myRegion: remembered, signedIn: true });
    expect(apply({ authPending: false, userId: 'u1' })).toEqual({ myRegion: remembered, signedIn: true });
    expect(apply({ authPending: false, userId: 'u1', profileFailed: true })).toEqual({ myRegion: remembered, signedIn: true });
  });

  it('실제 답이 있으면 그 답이 이긴다', () => {
    const live: MyTeamRegion = { status: 'none' };
    expect(apply({ live, authPending: false, userId: 'u1' })).toEqual({ myRegion: live, signedIn: true });
  });

  it('다른 계정이거나 계정이 없으면 쓰지 않는다', () => {
    expect(apply({ authPending: false, userId: 'u2' })).toEqual({ myRegion: unknown, signedIn: true });
    expect(apply({ authPending: false })).toEqual({ myRegion: unknown, signedIn: false });
  });

  it('프로필 조회가 실패하면 지역 없음 기억으로 설정을 권하지 않는다', () => {
    expect(apply({ memory: NONE, authPending: false, userId: 'u1', profileFailed: true }).myRegion).toEqual(unknown);
    expect(apply({ memory: NONE }).myRegion).toEqual({ status: 'none' });
  });
});

describe('첫 페인트 전 카드 가림 해제 시계', () => {
  it('시각을 남기고 3초 뒤에 풀림 속성을 붙인다 — 저장소가 깨졌어도', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const html = document.documentElement;
    html.removeAttribute('data-list-hold-released');
    window.localStorage.setItem(LIST_REGION_MEMORY_KEY, '{broken');
    runInitScript();
    expect(html.getAttribute('data-list-hold-start')).toBe(String(Date.now()));
    vi.advanceTimersByTime(2999);
    expect(html.hasAttribute('data-list-hold-released')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(html.hasAttribute('data-list-hold-released')).toBe(true);
    html.removeAttribute('data-list-hold-released');
    html.removeAttribute('data-list-hold-start');
    vi.useRealTimers();
  });
});
