/**
 * Query parameter that carries a notification id on a push link. The web app reads it once
 * to record the open (`POST /notifications/:id/opened`) and strips it from the address bar.
 * `apps/v1_web/src/lib/push-open.ts` reads the same name.
 */
export const PUSH_OPEN_QUERY_PARAM = 'nid';

// eslint-disable-next-line no-control-regex -- rejecting control characters is the point.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;
const IN_APP_BASE = 'https://app.invalid';

/**
 * True only for a path that stays on this origin once a browser parses it. URL parsing drops tab
 * and newline, so `/\n/evil.example` looks relative but resolves to `https://evil.example`.
 */
function isInAppPath(url: string): boolean {
  if (!url.startsWith('/') || url.includes('\\') || CONTROL_CHARACTERS.test(url)) return false;
  const resolved = new URL(url, IN_APP_BASE);
  return resolved.origin === IN_APP_BASE && !resolved.pathname.startsWith('//');
}

/**
 * Sets the notification id on an in-app link, replacing any `nid` already there so the web
 * app cannot read a stale one. Anything that is not an in-app path (absolute, protocol-relative,
 * backslash, control characters, empty) is returned unchanged — an id must never travel to
 * another origin.
 */
export function withPushOpenId(url: string | undefined, notificationId: string | undefined): string | undefined {
  if (!url || !notificationId || !isInAppPath(url)) return url;
  const hashAt = url.indexOf('#');
  const beforeHash = hashAt === -1 ? url : url.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : url.slice(hashAt);
  const queryAt = beforeHash.indexOf('?');
  const path = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt);
  const query = new URLSearchParams(queryAt === -1 ? '' : beforeHash.slice(queryAt + 1));
  query.set(PUSH_OPEN_QUERY_PARAM, notificationId);
  return `${path}?${query.toString()}${hash}`;
}
