/**
 * Allow-list of pages anyone can view. Only these stay usable while the first `/auth/me` answer is pending; every other
 * path, including a new page, is covered. Leave out sign-in pages, signup and terms steps, and anything uncertain.
 * Not access control: the server guards decide what may be written.
 */
export const PUBLIC_PAGE_PATTERNS: readonly string[] = [
  '/home',
  '/landing',
  '/search',
  '/search/new',
  '/events',
  '/faq',
  '/help',
  '/help/glossary',
  '/help/guides/[slug]',
  '/for/organizers',
  '/for/players',
  '/for/teams',
  '/contact',
  '/notices',
  '/notices/[id]',
  '/account-deletion',
  '/field-console-demo',
  '/tournament-ops-demo',
  '/tournament-ops-demo/[section]',
  '/matches',
  '/matches/[id]',
  '/team-matches',
  '/team-matches/[id]',
  '/team-matches/[id]/record',
  '/teams',
  '/teams/recruiting',
  '/teams/[id]',
  '/teams/[id]/records',
  '/teams/[id]/schedules',
  '/teams/[id]/schedules/[scheduleId]',
  '/invite/[token]',
  '/tournaments',
  '/tournaments/campaigns/[slug]',
  '/tournaments/[id]',
  '/tournaments/[id]/awards',
  '/tournaments/[id]/bracket',
  '/tournaments/[id]/matches/[fixtureId]',
  '/tournaments/[id]/results',
  '/tournaments/[id]/reviews',
  '/tournaments/[id]/scoreboard',
  '/league-matches',
  '/league-matches/[leagueId]/awards',
  '/league-matches/[leagueId]/fixtures/[fixtureId]',
  '/users/[id]',
  '/users/[id]/card',
  '/users/[id]/records',
];

// `new` is never a dynamic value: without this `/teams/[id]` would also open the create page `/teams/new`.
const toExpression = (pattern: string) =>
  new RegExp(`^${pattern.replace(/\[[^\]]+\]/g, '(?!new(?:/|$))[^/]+')}$`);

const EXPRESSIONS = PUBLIC_PAGE_PATTERNS.map(toExpression);

export function isPublicPagePath(pathname: string): boolean {
  return EXPRESSIONS.some((expression) => expression.test(pathname));
}
