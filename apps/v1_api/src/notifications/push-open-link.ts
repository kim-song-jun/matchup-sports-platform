/**
 * Query parameter that carries a notification id on a push link. The web app reads it once
 * to record the open (`POST /notifications/:id/opened`) and strips it from the address bar.
 * `apps/v1_web/src/lib/push-open.ts` reads the same name.
 */
export const PUSH_OPEN_QUERY_PARAM = 'nid';

/**
 * Appends the notification id to an in-app link. Anything that is not a same-origin path
 * (absolute URL, protocol-relative, empty) is returned unchanged — the clients refuse those
 * links anyway, and an id must never travel to another origin.
 */
export function withPushOpenId(url: string | undefined, notificationId: string | undefined): string | undefined {
  if (!url || !notificationId) return url;
  if (!url.startsWith('/') || url.startsWith('//')) return url;
  const hashAt = url.indexOf('#');
  const path = hashAt === -1 ? url : url.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : url.slice(hashAt);
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}${PUSH_OPEN_QUERY_PARAM}=${encodeURIComponent(notificationId)}${hash}`;
}
