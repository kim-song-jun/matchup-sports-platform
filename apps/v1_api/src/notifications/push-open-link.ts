/**
 * Query parameter that carries a notification id on a push link. The web app reads it once
 * to record the open (`POST /notifications/:id/opened`) and strips it from the address bar.
 * `apps/v1_web/src/lib/push-open.ts` reads the same name.
 */
export const PUSH_OPEN_QUERY_PARAM = 'nid';

/**
 * Sets the notification id on an in-app link, replacing any `nid` already there so the web
 * app cannot read a stale one. Anything the clients would refuse as an in-app route
 * (absolute, protocol-relative, backslash, empty) is returned unchanged — an id must never
 * travel to another origin.
 */
export function withPushOpenId(url: string | undefined, notificationId: string | undefined): string | undefined {
  if (!url || !notificationId) return url;
  if (!url.startsWith('/') || url.startsWith('//') || url.includes('\\')) return url;
  const hashAt = url.indexOf('#');
  const beforeHash = hashAt === -1 ? url : url.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : url.slice(hashAt);
  const queryAt = beforeHash.indexOf('?');
  const path = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt);
  const query = new URLSearchParams(queryAt === -1 ? '' : beforeHash.slice(queryAt + 1));
  query.set(PUSH_OPEN_QUERY_PARAM, notificationId);
  return `${path}?${query.toString()}${hash}`;
}
