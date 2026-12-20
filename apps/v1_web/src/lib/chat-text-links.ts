import { sanitizeRedirectPath } from '@/lib/session-storage';

/**
 * Finds the web addresses in a chat message so the text bubble can render them as links. Pure string work: nothing
 * is fetched and the text is never changed — a link shows exactly what the sender typed.
 *
 * The cut rule mirrors the server's share-link parser (`share-link.parser.ts`): an address ends at the first
 * character that is not printable ASCII, so a Korean particle or full-width mark glued to it is not part of it, and
 * ASCII sentence punctuation at the end is left out. Address characters are the same in both files; a test pins that.
 *
 * No lookbehind (iOS 16.0 shells run Safari < 16.4) and no `u` flag (`i` + `u` would let `ſ` and the Kelvin sign
 * fold into ASCII letters).
 */
export type ChatTextPart =
  | { kind: 'text'; text: string }
  /** `internal` links are same-origin app paths for the router; the others are absolute http(s) addresses. */
  | { kind: 'link'; text: string; href: string; internal: boolean };

const ADDRESS = /https?:\/\/(?:(?![<>"'`])[\x21-\x7e])+|(^|[^\w@.\-/:%])((?:www\.|alpha\.)?teameet\.co\.kr(?![\w@-]|\.[\w-])(?::\d{1,5})?(?:[/?#](?:(?![<>"'`])[\x21-\x7e])*)?)/gi;
const TRAILING_PUNCTUATION = /[.,;:!?)\]]+$/;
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

function parseUrl(input: string): URL | null {
  try {
    return new URL(input);
  } catch {
    // `URL.canParse` is not in iOS 16 Safari; an unparseable address is simply not a link.
    return null;
  }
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
  for (const match of text.matchAll(ADDRESS)) {
    const bare = match[2] !== undefined;
    const start = match.index + (bare ? match[1].length : 0);
    const candidate = (bare ? match[2] : match[0]).replace(TRAILING_PUNCTUATION, '');
    const link = resolveLink(candidate, bare, origins);
    pushText(text.slice(cursor, start));
    if (link === null) pushText(candidate);
    else parts.push({ kind: 'link', text: candidate, ...link });
    cursor = start + candidate.length;
  }
  pushText(text.slice(cursor));
  return parts;
}

function resolveLink(candidate: string, bare: boolean, origins: readonly string[]): { href: string; internal: boolean } | null {
  const url = parseUrl(bare ? `https://${candidate}` : candidate);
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
