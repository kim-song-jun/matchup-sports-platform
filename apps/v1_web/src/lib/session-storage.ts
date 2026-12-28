import { SESSION_ATTRIBUTE } from './home-layout-hint';
import { clearListRegionMemory, readListRegionMemory } from './list-region-memory';
import { writeTeamsMyTeamsMemory } from './teams-my-teams-hint';

export const V1_USER_ID_KEY = 'teameet.v1.userId';
export const V1_USER_EMAIL_KEY = 'teameet.v1.userEmail';
export const V1_SESSION_HINT_KEY = 'teameet.v1.session';
export const V1_SESSION_CHANGE_EVENT = 'teameet:v1-session-change';

function notifySessionChange() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(V1_SESSION_CHANGE_EVENT));
}

/** 로그인·로그아웃(이 탭과 다른 탭)을 따라가야 하는 화면용 — `useSyncExternalStore` 의 구독 함수. */
export function subscribeToV1Session(onChange: () => void) {
  window.addEventListener(V1_SESSION_CHANGE_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(V1_SESSION_CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

export type StoredV1Session = {
  userId: string | null;
  userEmail: string | null;
};

export function getStoredV1Session(): StoredV1Session {
  if (typeof window === 'undefined') return { userId: null, userEmail: null };

  try {
    return {
      userId: window.localStorage.getItem(V1_USER_ID_KEY),
      userEmail: window.localStorage.getItem(V1_USER_EMAIL_KEY),
    };
  } catch {
    return { userId: null, userEmail: null };
  }
}

export function hasStoredV1Session() {
  if (typeof window === 'undefined') return false;
  if (process.env.NODE_ENV === 'production') {
    try {
      return window.localStorage.getItem(V1_SESSION_HINT_KEY) === 'active';
    } catch {
      return false;
    }
  }
  const session = getStoredV1Session();
  return Boolean(session.userId || session.userEmail);
}

export function shouldProbeV1Session() {
  return process.env.NODE_ENV === 'production' || hasStoredV1Session();
}

export function saveStoredV1Session(session: { userId: string; userEmail?: string | null }) {
  try {
    window.localStorage.setItem(V1_SESSION_HINT_KEY, 'active');
  } catch {
    // Restricted webviews may block storage writes.
  }
  // Another account's remembered province must not order this one's lists while /auth/me is pending.
  const regionMemory = readListRegionMemory();
  if (regionMemory && regionMemory.userId !== session.userId) clearListRegionMemory();
  // List pages hold their pre-hydration layout by this attribute (HOME_LAYOUT_INIT_SCRIPT sets it on load).
  document.documentElement.setAttribute(SESSION_ATTRIBUTE, 'member');
  if (process.env.NODE_ENV === 'production') {
    try {
      window.localStorage.removeItem(V1_USER_ID_KEY);
      window.localStorage.removeItem(V1_USER_EMAIL_KEY);
    } catch {
      // ignore storage errors
    }
    notifySessionChange();
    return;
  }

  try {
    window.localStorage.setItem(V1_USER_ID_KEY, session.userId);
    if (session.userEmail) {
      window.localStorage.setItem(V1_USER_EMAIL_KEY, session.userEmail);
    } else {
      window.localStorage.removeItem(V1_USER_EMAIL_KEY);
    }
  } catch {
    // ignore storage errors
  }
  notifySessionChange();
}

export function clearStoredV1Session() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(V1_SESSION_HINT_KEY);
  window.localStorage.removeItem(V1_USER_ID_KEY);
  window.localStorage.removeItem(V1_USER_EMAIL_KEY);
  document.documentElement.setAttribute(SESSION_ATTRIBUTE, 'guest');
  writeTeamsMyTeamsMemory(false);
  clearListRegionMemory();
  notifySessionChange();
}

/**
 * `?redirect=` 로 받은 값을 **같은 사이트 안의 경로일 때만** 통과시킨다.
 *
 * 예전에는 금지 문자열을 하나씩 세는 방식이었다(`//` 로 시작하지 않고 `://` 를 담지
 * 않으면 통과). 그 방식은 `/\\evil.com` 을 막지 못했다 -- WHATWG URL 파서는 http(s)
 * 에서 역슬래시를 슬래시와 **똑같이** 취급하므로 이 값은 `https://evil.com/` 으로
 * 해석되는데, 두 번째 글자가 `/` 가 아니라 `\\` 라서 `//` 검사에 걸리지 않았다.
 * alpha 실측으로 재현했다: 로그인 직후 브라우저가 실제로 외부 origin 으로 떠났고,
 * 결과가 동일한 `//evil.com` 은 막히고 있었다.
 *
 * 그래서 금지 목록을 늘리는 대신 **파서에게 직접 묻는다**: 아무 데도 실재하지 않는
 * 기준 origin 에 붙여 해석해 보고, origin 이 그대로면 사이트 내부 경로다. 이렇게 하면
 * `//host`·`/\\host`·`https://host`·`javascript:` 가 한 규칙으로 전부 걸리고,
 * 앞으로 나올 변종에도 파서가 아는 만큼은 따라간다.
 */
const REDIRECT_BASE = new URL('https://redirect-guard.invalid');

export function sanitizeRedirectPath(value: string | null | undefined) {
  if (!value) return null;
  if (!value.startsWith('/')) return null;

  let resolved: URL;
  try {
    resolved = new URL(value, REDIRECT_BASE);
  } catch {
    return null;
  }
  if (resolved.origin !== REDIRECT_BASE.origin) return null;

  // 로그인 화면으로 되돌리면 로그인 → 로그인 고리가 된다.
  if (resolved.pathname.startsWith('/login')) return null;

  // 정규화가 새 외부 주소를 만들 수 있다: `/..//evil.com` 은 위 origin 검사를 통과한 뒤
  // pathname 이 `//evil.com`(프로토콜 상대 URL)이 된다. 돌려줄 값 자체를 다시 검사한다.
  if (resolved.pathname.startsWith('//')) return null;

  // **검증한 값을 그대로 돌려준다.** 원본 문자열을 돌려주면 호출부(router.replace 등)가
  // 그 문자열을 다시 파싱하므로, 내가 본 것과 실제로 쓰이는 것이 두 번의 파싱으로
  // 갈릴 여지가 남는다. 파서가 이미 정규화한 경로를 돌려주면 "검증한 값 == 쓰는 값"이
  // 되어 그 틈 자체가 없어진다.
  return `${resolved.pathname}${resolved.search}${resolved.hash}`;
}

// 소셜 로그인은 외부 화면을 거쳐 돌아오므로 `?redirect=` 가 주소에서 사라진다. 로그인 버튼이 눌린 시점에
// 저장해 두고, 가입 단계(약관·활동 정보)를 마친 화면이 꺼내 쓴다. 탭을 닫으면 사라져야 해서 sessionStorage.
const SAVED_REDIRECT_KEY = 'teameet.v1.savedRedirect';

/** 허용되지 않는 값이면 이전에 저장된 값도 지워, 다른 로그인 시도의 목적지가 남지 않게 한다. */
export function saveRedirectPath(value: string | null | undefined) {
  const redirect = sanitizeRedirectPath(value);
  try {
    if (redirect) window.sessionStorage.setItem(SAVED_REDIRECT_KEY, redirect);
    else window.sessionStorage.removeItem(SAVED_REDIRECT_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getSavedRedirectPath() {
  if (typeof window === 'undefined') return null;
  try {
    return sanitizeRedirectPath(window.sessionStorage.getItem(SAVED_REDIRECT_KEY));
  } catch {
    return null;
  }
}

export function clearSavedRedirectPath() {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(SAVED_REDIRECT_KEY);
  } catch {
    // ignore storage errors
  }
}

function isRequiredAuthPath(path: string) {
  const { pathname, searchParams } = new URL(path, REDIRECT_BASE);
  return ['/onboarding/sport', '/onboarding/level', '/onboarding/region', '/onboarding/confirm', '/signup', '/signup/social'].includes(pathname)
    || (pathname === '/terms' && !searchParams.has('document') && ['signup', 'social', 'renewal'].includes(searchParams.get('mode') ?? ''));
}

const AUTH_REDIRECT_MAX_DEPTH = 8;

function getUltimateAuthRedirect(path: string | null) {
  let cursor = sanitizeRedirectPath(path);
  const visited = new Set<string>();
  for (let depth = 0; cursor && depth < AUTH_REDIRECT_MAX_DEPTH; depth += 1) {
    if (!isRequiredAuthPath(cursor)) return cursor;
    if (visited.has(cursor)) return null;
    visited.add(cursor);
    cursor = sanitizeRedirectPath(new URL(cursor, REDIRECT_BASE).searchParams.get('redirect'));
  }
  return null;
}

/** 필수 단계의 복귀 경로는 원 목적지를 보존하고, 마지막 성공에서만 원 목적지를 소비한다. */
export function resolveAuthContinuationPath(nextRoute?: string | null, requestedRedirect?: string | null) {
  const requested = sanitizeRedirectPath(requestedRedirect);
  const requestedStep = requested && isRequiredAuthPath(requested);
  const destination = getUltimateAuthRedirect(requested) ?? getUltimateAuthRedirect(getSavedRedirectPath());
  const next = sanitizeRedirectPath(nextRoute);
  const continuation = next && next !== '/home'
    ? next : !next && requestedStep ? requested : null;
  if (continuation) {
    if (destination) saveRedirectPath(destination);
    if (requested && requestedStep && continuation !== requested && isRequiredAuthPath(continuation)) {
      const route = new URL(continuation, REDIRECT_BASE);
      if (!route.searchParams.has('redirect')) {
        route.searchParams.set('redirect', requested);
        return `${route.pathname}${route.search}${route.hash}`;
      }
    }
    return continuation;
  }
  clearSavedRedirectPath();
  return destination ?? '/home';
}

export function getCurrentRedirectPath() {
  if (typeof window === 'undefined') return '/home';
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

export function getLoginPathForRedirect(target: string) {
  const redirect = sanitizeRedirectPath(target);
  return redirect ? `/login?redirect=${encodeURIComponent(redirect)}` : '/login';
}

// T6-2: 대회별 tournament-ops 진입 출처. `_gate.tsx`가 `?from=admin` 쿼리를
// 감지한 첫 진입 시점에 기록해 두면, 셸 안에서 다른 nav 항목(결과 검토/스태프
// 등)으로 이동해 쿼리가 사라진 뒤에도 "돌아가기" 목적지가 유지된다.
// sessionStorage를 쓰는 이유는 탭을 닫으면 자연히 사라져야 하기 때문 —
// 다른 대회의 admin 화면을 나중에 열었을 때 엉뚱한 출처가 남아있으면 안 된다.
//
// 출처는 **마지막으로 들어온 경로**가 이긴다. 담당 경기 목록(`staff`)과 운영 보드(`board`)는 같은
// 사람이 둘 다 쓸 수 있어서(디렉터 + 필드 담당자), 목록으로 들어간 기록이 남아 있는 채로 운영 보드에서
// 콘솔을 열면 바로 앞 화면이 아니라 가 본 적 없는 담당 경기 목록으로 돌아가던 문제가 있었다.
const TOURNAMENT_OPS_ORIGIN_PREFIX = 'teameet.v1.tournamentOpsOrigin.';

export type TournamentOpsOrigin = 'admin' | 'staff' | 'board' | 'home';

export function saveTournamentOpsOrigin(tournamentId: string, origin: 'admin' | 'staff' | 'board') {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(`${TOURNAMENT_OPS_ORIGIN_PREFIX}${tournamentId}`, origin);
}

export function getTournamentOpsOrigin(tournamentId: string): TournamentOpsOrigin {
  if (typeof window === 'undefined') return 'home';
  const origin = window.sessionStorage.getItem(`${TOURNAMENT_OPS_ORIGIN_PREFIX}${tournamentId}`);
  return origin === 'admin' || origin === 'staff' || origin === 'board' ? origin : 'home';
}

/**
 * 경기 기록 공개 동의 홈 배너를 X 로 넘긴 시점의 "공개 대기 경기 수".
 *
 * 횟수 상한이 아니라 **새 대기 경기가 생기면 다시 뜬다**(2026-09-30 사용자 결정 -- 예전엔
 * 계정 수명 총 2회였고 설정에 다녀오기만 해도 소진됐다). 영구 종료는 서버에 남는 응답
 * (`hasResponded`)이 맡는다: "공개 안 함"을 누른 사람은 서버가 기억한다.
 *
 * `localStorage` 인 이유는 세션이 끝나도 남아야 해서다. 키는 **계정별**이다 -- 대기 경기 수를
 * 비교하는 값이라, 다른 계정이 남긴 값이 섞이면 수가 적은 계정의 배너가 조용히 사라진다.
 *
 * 값이 깨져 있거나 스토리지 접근이 막힌 경우(프라이빗 모드 등)는 "보여주지 않음" 쪽으로
 * 붙는다 -- 넘겼다는 사실을 기억하지 못하면 방문마다 다시 뜨기 때문이다.
 */
const RECORD_CONSENT_NUDGE_DISMISSED_KEY_PREFIX = 'teameet.v1.recordConsentNudgeDismissed.';

export function recordConsentNudgeDismissedKey(userId: string): string {
  return `${RECORD_CONSENT_NUDGE_DISMISSED_KEY_PREFIX}${userId}`;
}

/** `null` 은 넘긴 적 없음, `undefined` 는 읽을 수 없음(막힘·깨짐)이다. */
function readRecordConsentNudgeDismissedCount(userId: string): number | null | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = window.localStorage.getItem(recordConsentNudgeDismissedKey(userId));
    if (raw === null) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** 넘긴 뒤 대기 경기가 늘었을 때만 다시 보여준다. */
export function shouldShowRecordConsentNudge(userId: string, pendingCount: number): boolean {
  const dismissed = readRecordConsentNudgeDismissedCount(userId);
  if (dismissed === undefined) return false;
  return dismissed === null || pendingCount > dismissed;
}

/** X 로 넘긴다. 이 시점의 대기 경기 수를 기억해 "새 경기"의 기준으로 삼는다. */
export function dismissRecordConsentNudge(userId: string, pendingCount: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(recordConsentNudgeDismissedKey(userId), String(pendingCount));
  } catch {
    // 스토리지가 막혔으면 위 read 가 undefined 를 돌려줘 배너가 뜨지 않는다 -- 반복 노출로 이어지지 않는다.
  }
}

/**
 * 대기 경기가 넘길 때보다 줄었으면(결과 정정 등) 기준을 따라 내린다. 그대로 두면 이후 새 경기가
 * 생겨도 옛 기준에 못 미쳐 배너가 안 뜬다.
 */
export function lowerRecordConsentNudgeDismissal(userId: string, pendingCount: number): void {
  const dismissed = readRecordConsentNudgeDismissedCount(userId);
  if (typeof dismissed === 'number' && dismissed > pendingCount) dismissRecordConsentNudge(userId, pendingCount);
}
