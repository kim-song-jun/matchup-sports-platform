import { sanitizeRedirectPath } from '@/lib/session-storage';
import { findWebAddresses, parseUrl, parseWebAddress, type WebAddress } from '@/lib/web-address';

/**
 * Splits a chat message into plain text and links for the text bubble. Pure string work: nothing is fetched and the
 * text is never changed — a link shows exactly what the sender typed. Which parts are addresses is decided by
 * `findWebAddresses`, the same finder the analytics redaction uses.
 */
export type ChatTextPart =
  | { kind: 'text'; text: string }
  /** `internal` links are same-origin app paths for the router; the others are absolute http(s) addresses. */
  | { kind: 'link'; text: string; href: string; internal: boolean };

const LOCAL_HOST = /^(?:localhost|\[.*\]|\d+(?:\.\d+){3})$/;

/**
 * First path segments of the app pages a chat link may open. The web origin also serves the API, uploads, sockets,
 * route handlers, OAuth callbacks and redirects into them, so a same-origin address is a link only when its first
 * segment is listed; any other is plain text. `leagues` has no folder: it only redirects to `/tournaments/:id`.
 * A test classifies every top-level `src/app` folder and checks `next.config.ts` against this list.
 */
export const CHAT_LINK_PAGE_SEGMENTS: ReadonlySet<string> = new Set([
  'admin', 'chat', 'contact', 'events', 'faq', 'for', 'help', 'home', 'invite', 'landing', 'league-matches', 'leagues',
  'matches', 'my', 'notices', 'notifications', 'search', 'team-matches', 'rentals', 'teams', 'terms', 'tournament-management',
  'tournament-ops', 'tournaments', 'users',
]);

/** The origins that count as this app: its own plus the `www` counterpart (a local origin has no counterpart). */
function ownOrigins(origin: string | null): string[] {
  const url = origin === null ? null : parseUrl(origin);
  if (url === null) return [];
  if (LOCAL_HOST.test(url.hostname)) return [url.origin];
  const sibling = url.hostname.startsWith('www.') ? url.hostname.slice(4) : `www.${url.hostname}`;
  return [url.origin, `${url.protocol}//${sibling}${url.port ? `:${url.port}` : ''}`];
}

/**
 * Splits `text` into plain text and links. `ownOrigin` is the page's own origin (`window.location.origin`): an
 * address on it becomes an in-app path, every other http(s) address stays absolute. Without it nothing is internal.
 */
export function splitChatTextLinks(text: string, ownOrigin: string | null): ChatTextPart[] {
  const origins = ownOrigins(ownOrigin);
  const parts: ChatTextPart[] = [];
  const pushText = (value: string) => {
    if (value === '') return;
    const last = parts[parts.length - 1];
    if (last?.kind === 'text') last.text += value;
    else parts.push({ kind: 'text', text: value });
  };

  let cursor = 0;
  for (const address of findWebAddresses(text)) {
    const link = resolveLink(address, origins);
    pushText(text.slice(cursor, address.start));
    if (link === null) pushText(address.text);
    else parts.push({ kind: 'link', text: address.text, ...link });
    cursor = address.start + address.text.length;
  }
  pushText(text.slice(cursor));
  return parts;
}

function resolveLink(address: WebAddress, origins: readonly string[]): { href: string; internal: boolean } | null {
  const url = parseWebAddress(address);
  if (url === null || url.username || url.password) return null;
  if (!origins.includes(url.origin)) return { href: url.href, internal: false };
  const path = sanitizeRedirectPath(`${url.pathname}${url.search}${url.hash}`);
  return path === null || !isAppPage(path.split(/[?#]/, 1)[0]) ? null : { href: path, internal: true };
}

const DOT_SEGMENT = /(?:^|\/)\.\.?(?:\/|$)/;

/**
 * Whether a pathname is the root or starts with a listed page segment. Escapes are decoded until it is stable (a
 * server decodes them before routing, so `/%61pi/…` is `/api/…`); endless or malformed escapes and a `.`/`..`
 * segment in the decoded path are refused.
 */
function isAppPage(pathname: string): boolean {
  let current = pathname;
  try {
    for (let depth = 0; depth < 4; depth++) {
      const decoded = decodeURIComponent(current);
      if (decoded === current) {
        if (DOT_SEGMENT.test(current)) return false;
        return current === '/' || CHAT_LINK_PAGE_SEGMENTS.has(current.split('/')[1]);
      }
      current = decoded;
    }
  } catch {
    return false;
  }
  return false;
}
