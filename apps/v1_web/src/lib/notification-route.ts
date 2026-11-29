import { normalizeLeagueDetailHref } from './fixture-detail-route';

export function normalizeNotificationHref(route?: string | null, type?: string | null): string {
  const normalized = (() => {
    if (!route) return type?.includes('review') ? '/my/reviews' : '/notifications';
    if (!isSafeInternalRoute(route)) return '/notifications';
    if (route.startsWith('/chat/rooms/')) return route.replace('/chat/rooms/', '/chat/');
    if (route === '/reviews' || route.startsWith('/reviews?')) return route.replace('/reviews', '/my/reviews');
    if (route.startsWith('/reviews/')) return `/my${route}`;
    if (type?.includes('review') && route === '/my') return '/my/reviews';
    return normalizeLeagueDetailHref(route);
  })();

  // 알림 목록에서 눌러 들어가므로 출처는 추적기가 남긴다 — 주소에는 `from` 을 붙이지 않고 딥링크가 가진 쿼리는 그대로 둔다.
  const isLeagueRoute = !!route && /^\/(?:league-matches|leagues)\/[^/?#]+(?:[?#]|$)/.test(route);
  if (!isLeagueRoute || normalized === '/notifications') return normalized;

  const url = new URL(normalized, 'https://teameet.internal');
  url.searchParams.set('kind', 'league');
  return `${url.pathname}${url.search}${url.hash}`;
}

function isSafeInternalRoute(route: string): boolean {
  if (!route.startsWith('/') || route.startsWith('//') || route.includes('\\')) return false;

  try {
    const parsed = new URL(route, 'https://teameet.internal');
    // `/..//host` 는 정규화하면 pathname 이 `//host`(프로토콜 상대 주소)가 된다.
    return parsed.origin === 'https://teameet.internal' && parsed.pathname.startsWith('/') && !parsed.pathname.startsWith('//');
  } catch {
    return false;
  }
}
