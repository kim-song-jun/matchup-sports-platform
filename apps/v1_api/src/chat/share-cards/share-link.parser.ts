import { isWellFormedInviteLinkToken } from '../../teams/team-invite-link-token';

/**
 * Finds the first Teameet address in a chat message and says which card it could become. Pure string work: it never
 * fetches anything, never decodes percent escapes, and never returns the original text — an invite token is the only
 * secret that leaves it, as a field of the result.
 */

export type ShareLinkTarget =
  | { kind: 'match' | 'team_match' | 'team' | 'tournament' | 'player_card'; targetId: string }
  | { kind: 'team_schedule'; targetId: string; teamId: string }
  | { kind: 'fixture'; targetId: string; competitionId: string }
  | { kind: 'team_invite'; token: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An absolute http(s) address, or a root-relative path that starts a line or follows whitespace (never `//host`).
 * Our paths are printable ASCII, so a candidate ends at the first other character: a Korean particle or a full-width
 * mark glued to the address (`…/matches/<id>에서`, `…<id>。`) is not part of it. No `u` flag: with `iu` the class would
 * also match `ſ` and the Kelvin sign, which fold to ASCII letters.
 */
const CANDIDATE = /https?:\/\/(?:(?![<>"'`])[\x21-\x7e])+|(?<=^|\s)\/[a-z](?:(?![<>"'`])[\x21-\x7e])*/gi;
/** ASCII sentence punctuation and closing brackets that end up glued to a pasted address. */
function trimTrailingPunctuation(candidate: string): string {
  let end = candidate.length;
  while (end > 0 && '.,;:!?)]'.includes(candidate.charAt(end - 1))) end--;
  return candidate.slice(0, end);
}
const RELATIVE_BASE = 'https://relative.invalid';

const LOCAL_HOST = /^(?:localhost|\[.*\]|\d+(?:\.\d+){3})$/;

/**
 * The origins a pasted absolute address may have: the app's own origin from `FRONTEND_URL` plus its `www` counterpart.
 * Without a configured origin only relative paths are recognised.
 */
export function shareLinkOrigins(frontendUrl: string | undefined): string[] {
  if (!frontendUrl || !URL.canParse(frontendUrl)) return [];
  const url = new URL(frontendUrl);
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return [];
  if (LOCAL_HOST.test(url.hostname)) return [url.origin];
  const sibling = url.hostname.startsWith('www.') ? url.hostname.slice(4) : `www.${url.hostname}`;
  return [url.origin, `${url.protocol}//${sibling}${url.port ? `:${url.port}` : ''}`];
}

export function configuredShareLinkOrigins(): string[] {
  return shareLinkOrigins(process.env.FRONTEND_URL);
}

/** The first address in `text` that is one of ours and names a shareable page; later addresses are never looked at. */
export function parseFirstTeameetLink(text: string, allowedOrigins: readonly string[]): ShareLinkTarget | null {
  for (const match of text.matchAll(CANDIDATE)) {
    const path = ownPath(trimTrailingPunctuation(match[0]), allowedOrigins);
    const target = path === null ? null : targetOfPath(path);
    if (target !== null) return target;
  }
  return null;
}

/** The pathname of an address that belongs to this app, or null for any other host, scheme, credentials or port. */
function ownPath(candidate: string, allowedOrigins: readonly string[]): string | null {
  const relative = candidate.startsWith('/');
  const input = relative ? `${RELATIVE_BASE}${candidate}` : candidate;
  if (!URL.canParse(input)) return null;
  const url = new URL(input);
  if (url.username || url.password) return null;
  return (relative ? [RELATIVE_BASE] : allowedOrigins).includes(url.origin) ? url.pathname : null;
}

function targetOfPath(pathname: string): ShareLinkTarget | null {
  const segments = pathname.replace(/\/$/, '').split('/').slice(1);
  if (segments[0] === 'v1') segments.shift();
  const id = (value: string | undefined) => (value !== undefined && UUID.test(value) ? value.toLowerCase() : null);
  const [head, a, b, c] = segments;
  const first = id(a);

  switch (segments.length) {
    case 2:
      if (head === 'invite' && isWellFormedInviteLinkToken(a)) return { kind: 'team_invite', token: a };
      if (first === null) return null;
      if (head === 'matches') return { kind: 'match', targetId: first };
      if (head === 'team-matches') return { kind: 'team_match', targetId: first };
      if (head === 'teams') return { kind: 'team', targetId: first };
      if (head === 'tournaments' || head === 'league-matches' || head === 'leagues') return { kind: 'tournament', targetId: first };
      return null;
    case 3:
      return head === 'users' && b === 'card' && first !== null ? { kind: 'player_card', targetId: first } : null;
    case 4: {
      const last = id(c);
      if (first === null || last === null) return null;
      if (head === 'teams' && b === 'schedules') return { kind: 'team_schedule', teamId: first, targetId: last };
      if ((head === 'tournaments' && b === 'matches') || (head === 'league-matches' && b === 'fixtures')) {
        return { kind: 'fixture', competitionId: first, targetId: last };
      }
      return null;
    }
    default:
      return null;
  }
}
