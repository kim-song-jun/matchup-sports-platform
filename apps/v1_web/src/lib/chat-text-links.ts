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
/** Paths served by the API or the bundler, not pages. Next matches rewrites case-insensitively and decodes escapes. */
const NON_PAGE_PATH = /^\/(?:api|uploads|_next)(?:[/?#]|$)/i;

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
  return path === null || !isPagePath(path.split(/[?#]/, 1)[0]) ? null : { href: path, internal: true };
}

/** A tap must never run an API route: the pathname's escapes are decoded until it is stable; endless or malformed ones are refused. */
function isPagePath(path: string): boolean {
  let current = path;
  try {
    for (let depth = 0; depth < 4; depth++) {
      if (NON_PAGE_PATH.test(current)) return false;
      const decoded = decodeURIComponent(current);
      if (decoded === current) return true;
      current = decoded;
    }
  } catch {
    return false;
  }
  return false;
}
