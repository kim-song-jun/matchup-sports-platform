import type { MyTeamRegion } from './list-region-preference';

/**
 * 목록의 "내 지역 먼저"가 쓰는 시/도를 이 기기에 기억해, 다음 방문이 `/auth/me` → `/me/profile` → 지역 목록을 기다리지 않게 한다.
 * 기억은 임시값이다 — 실제 답이 오면 그 답이 이기고, 다른 계정이거나 로그아웃이면 버린다.
 *
 * 서버 HTML 은 누구에게나 같아야 한다(docs/ops/edge-cloudfront.md §3). 그래서 지역은 브라우저에서만 읽고,
 * 첫 페인트의 안내 줄 자리는 `<html>` 속성과 CSS 가 정한다(`.tm-list-region-reserve`).
 */
export const LIST_REGION_MEMORY_KEY = 'teameet.list.region';
export const LIST_REGION_ATTRIBUTE = 'data-list-region';

/** 로그인한 기기의 목록 카드를 순서가 정해질 때까지 가려 두는 최대 시간(ms). */
export const LIST_HOLD_MAX_MS = 3000;
/** 첫 페인트 전 스크립트가 시계를 건 시각(epoch ms). 이 값이 없으면 CSS 는 카드를 가리지 않는다. */
export const LIST_HOLD_START_ATTRIBUTE = 'data-list-hold-start';
/** 위 시간이 지나면 붙는다 — React 가 늦거나 못 떠도 서버 카드가 보인다. */
export const LIST_HOLD_RELEASED_ATTRIBUTE = 'data-list-hold-released';

export type ListRegionMemory =
  | { userId: string; status: 'ready'; provinceId: string; provinceName: string }
  | { userId: string; status: 'none' };

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

// `useSyncExternalStore` 의 스냅샷이라 저장된 글자가 같으면 같은 객체를 돌려줘야 한다.
let cachedRaw: string | null = null;
let cachedMemory: ListRegionMemory | null = null;
const listeners = new Set<() => void>();

export function subscribeListRegionMemory(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function parse(raw: string): ListRegionMemory | null {
  try {
    const stored = JSON.parse(raw) as Record<string, unknown> | null;
    if (!stored || !isText(stored.userId)) return null;
    if (stored.status === 'none') return { userId: stored.userId, status: 'none' };
    if (stored.status === 'ready' && isText(stored.provinceId) && isText(stored.provinceName)) {
      return { userId: stored.userId, status: 'ready', provinceId: stored.provinceId, provinceName: stored.provinceName };
    }
  } catch (error) {
    console.warn('내 지역 기억이 깨져 있어요. 프로필을 받은 뒤에 지역 순서를 적용해요.', error);
  }
  return null;
}

export function readListRegionMemory(): ListRegionMemory | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(LIST_REGION_MEMORY_KEY);
  } catch (error) {
    console.warn('내 지역 기억을 읽지 못했어요. 프로필을 받은 뒤에 지역 순서를 적용해요.', error);
    return null;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedMemory = raw ? parse(raw) : null;
  }
  return cachedMemory;
}

export function writeListRegionMemory(memory: ListRegionMemory) {
  document.documentElement.setAttribute(LIST_REGION_ATTRIBUTE, memory.status);
  try {
    window.localStorage.setItem(LIST_REGION_MEMORY_KEY, JSON.stringify(memory));
  } catch (error) {
    console.warn('내 지역 기억을 저장하지 못했어요. 다음 방문은 프로필을 받은 뒤에 지역 순서를 적용해요.', error);
  }
  listeners.forEach((listener) => listener());
}

export function clearListRegionMemory() {
  if (typeof window === 'undefined') return;
  document.documentElement.removeAttribute(LIST_REGION_ATTRIBUTE);
  try {
    window.localStorage.removeItem(LIST_REGION_MEMORY_KEY);
  } catch (error) {
    console.warn('내 지역 기억을 지우지 못했어요.', error);
  }
  listeners.forEach((listener) => listener());
}

/**
 * 실제 답(`live`)을 아직 모를 때만 기억을 대신 쓴다. 계정을 확인하는 중이거나, 확인한 계정이 기억의 주인일 때다.
 * 프로필 조회가 실패하면 '지역 없음' 기억은 쓰지 않는다 — 그사이 지역을 정한 사람에게 설정을 권하게 된다.
 */
export function applyListRegionMemory({ memory, live, authPending, userId, profileFailed }: {
  memory: ListRegionMemory | null;
  live: MyTeamRegion;
  authPending: boolean;
  userId: string | undefined;
  profileFailed: boolean;
}): { myRegion: MyTeamRegion; signedIn: boolean } {
  const asLive = { myRegion: live, signedIn: Boolean(userId) };
  if (live.status !== 'unknown' && !authPending) return asLive;
  if (!memory || !(authPending || memory.userId === userId)) return asLive;
  if (memory.status === 'none') {
    return profileFailed ? asLive : { myRegion: { status: 'none' }, signedIn: true };
  }
  const { provinceId, provinceName } = memory;
  return { myRegion: { status: 'ready', provinceId, provinceName, savedName: provinceName }, signedIn: true };
}

/** 첫 페인트 전에 `<html>` 속성을 붙이고 목록 카드 가림의 해제 시계를 건다. 상수 문자열만 담는다(외부 입력 없음). 기억이 없거나 깨졌으면 붙이지 않는다. */
export const LIST_REGION_INIT_SCRIPT = `(function(){var e=document.documentElement;e.setAttribute('${LIST_HOLD_START_ATTRIBUTE}',String(Date.now()));setTimeout(function(){e.setAttribute('${LIST_HOLD_RELEASED_ATTRIBUTE}','1');},${LIST_HOLD_MAX_MS});try{var m=JSON.parse(window.localStorage.getItem('${LIST_REGION_MEMORY_KEY}'));if(m&&m.userId&&(m.status==='none'||(m.status==='ready'&&m.provinceId&&m.provinceName)))e.setAttribute('${LIST_REGION_ATTRIBUTE}',m.status);}catch(x){}})();`;
