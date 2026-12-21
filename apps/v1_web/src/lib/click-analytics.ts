import { trackEvent } from './analytics';

/**
 * Click tracking for labelled controls. A control opts in with `{...gaClick('sport_chip', { option })}`;
 * one capture-phase listener turns a click on it into a GA event. Nothing else is read from the DOM:
 * no text, ids, names or URLs. Every value sent must be listed here, and anything else is dropped.
 *
 * Funnel entry buttons (`*_start`) are sent under their own event name so GA can mark them as key
 * events; every other control is sent as `ui_click` with `control`. `value` is avoided on purpose —
 * GA reserves it for monetary values.
 */

const SPORT_OPTIONS = [
  'all', 'soccer', 'futsal', 'running', 'swimming', 'basketball', 'badminton', 'tennis', 'baseball',
  'volleyball', 'cycling', 'golf', 'other',
] as const;

type ControlSpec = {
  readonly options?: readonly string[];
  readonly sections?: readonly string[];
};

const START_CONTROLS = {
  match_create_start: {},
  match_apply_start: {},
  team_match_create_start: {},
  team_match_apply_start: {},
  team_create_start: {},
  team_join_start: { options: ['signed_in', 'signed_out'] },
  tournament_apply_start: { options: ['first', 'retry'] },
} as const satisfies Record<string, ControlSpec>;

const UI_CONTROLS = {
  // Shell
  nav_tab: { options: ['home', 'matches', 'tournaments', 'teams', 'my'] },
  nav_search: {},
  nav_notifications: {},
  // Home
  home_weather_refresh: {},
  home_record_consent: { options: ['open', 'learn', 'decline', 'dismiss'] },
  // Lists
  match_type_segment: { options: ['team', 'personal'] },
  competition_kind_segment: { options: ['all', 'tournament', 'league'] },
  sport_chip: { options: SPORT_OPTIONS },
  my_team_chip: {},
  filter_open: {},
  filter_chip: { options: ['region', 'sort', 'gender', 'level', 'kind', 'status', 'sport', 'period', 'format', 'fee'] },
  filter_apply: {},
  filter_reset: {},
  recruit_sort: { options: ['my_position', 'deadline', 'recent'] },
  list_card: { sections: ['list', 'feature', 'nearby', 'recruiting'] },
  load_more: {},
  page: {},
  empty_cta: {},
  events_hub: {},
  // Detail screens
  detail_chat: {},
  detail_share: {},
  detail_contact: {},
  detail_team_link: {},
  detail_tab: { options: ['home', 'records', 'info'] },
  detail_bracket: {},
  detail_results: {},
  detail_awards: {},
  tournament_apply_step: {},
  // Search
  search_result: { sections: ['tournament', 'match', 'team_match', 'team', 'league'] },
  // Chat
  chat_category: { options: ['all', 'personal_match', 'team_match', 'team', 'team_contact'] },
  chat_room_open: { sections: ['pinned', 'list', 'ended', 'ended_matches'] },
  chat_ended_toggle: {},
  chat_pin: {},
  chat_mute: {},
  chat_leave: {},
  chat_send: {},
  // My and notifications
  my_shortcut: { options: ['chat', 'teams', 'activity', 'player_card'] },
  my_todo: { options: ['phone', 'review', 'invite'] },
  my_schedule: { options: ['prev', 'next', 'this_week', 'all', 'expand', 'collapse'] },
  notification_go: {},
  notification_read_all: {},
  notification_settings: {},
  app_install_guide: {},
  // Public pages
  notice_filter: { options: ['all', 'update', 'info'] },
} as const satisfies Record<string, ControlSpec>;

export type StartControl = keyof typeof START_CONTROLS;
export type UiControl = keyof typeof UI_CONTROLS;
export type ClickControl = StartControl | UiControl;

const CONTROLS: Readonly<Record<string, ControlSpec>> = { ...START_CONTROLS, ...UI_CONTROLS };

export const CLICK_CONTROL_NAMES: readonly ClickControl[] = Object.keys(CONTROLS) as ClickControl[];

type ClickDetail = { option?: string; position?: number; section?: string };

/** Data attributes for a tracked control. Spread them onto the element (Next `Link` forwards them). */
export function gaClick(control: ClickControl, detail: ClickDetail = {}): Record<string, string> {
  const attrs: Record<string, string> = { 'data-ga': control };
  if (detail.option !== undefined) attrs['data-ga-option'] = detail.option;
  if (detail.position !== undefined) attrs['data-ga-position'] = String(detail.position);
  if (detail.section !== undefined) attrs['data-ga-section'] = detail.section;
  return attrs;
}

// Operator consoles are internal traffic and stay untracked. Unknown user routes report as `other`.
const SCREENS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/home$/, 'home'],
  [/^\/matches$/, 'matches'],
  [/^\/matches\/new$/, 'match_create'],
  [/^\/matches\/[^/]+$/, 'match_detail'],
  [/^\/team-matches$/, 'team_matches'],
  [/^\/team-matches\/new$/, 'team_match_create'],
  [/^\/team-matches\/[^/]+$/, 'team_match_detail'],
  [/^\/teams$/, 'teams'],
  [/^\/teams\/recruiting$/, 'team_recruiting'],
  [/^\/teams\/new$/, 'team_create'],
  [/^\/teams\/[^/]+$/, 'team_detail'],
  [/^\/tournaments$/, 'tournaments'],
  [/^\/tournaments\/[^/]+\/apply$/, 'tournament_apply'],
  [/^\/tournaments\/[^/]+\/awards$/, 'tournament_awards'],
  [/^\/tournaments\/[^/]+$/, 'tournament_detail'],
  [/^\/league-matches\/.+$/, 'league_fixture'],
  [/^\/search(\/new)?$/, 'search'],
  [/^\/chat$/, 'chat'],
  [/^\/chat\/[^/]+$/, 'chat_room'],
  [/^\/my$/, 'my'],
  [/^\/my\/matches\/(joined|created)$/, 'my_matches'],
  [/^\/notifications$/, 'notifications'],
  [/^\/notices$/, 'notices'],
  [/^\/notices\/[^/]+$/, 'notice_detail'],
  [/^\/events$/, 'events'],
];
const UNTRACKED_PATH = /^\/(admin|tournament-ops)(\/|$)/;

export function resolveClickScreen(pathname: string): string | null {
  if (UNTRACKED_PATH.test(pathname)) return null;
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  for (const [pattern, screen] of SCREENS) {
    if (pattern.test(path)) return screen;
  }
  return 'other';
}

const MAX_POSITION = 500;

function isDisabled(element: Element): boolean {
  return element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true';
}

function buildControlEvent(
  control: string,
  detail: { option?: string | null; position?: number; section?: string | null },
  pathname: string,
): { name: string; params: Record<string, string | number> } | null {
  if (!Object.hasOwn(CONTROLS, control)) return null;
  const spec = CONTROLS[control];
  const screen = resolveClickScreen(pathname);
  if (!screen) return null;

  const params: Record<string, string | number> = { screen };
  if (detail.option && spec.options?.includes(detail.option)) params.option = detail.option;
  if (detail.section && spec.sections?.includes(detail.section)) params.section = detail.section;
  const { position } = detail;
  if (position !== undefined && Number.isInteger(position) && position >= 1 && position <= MAX_POSITION) params.position = position;

  if (Object.hasOwn(START_CONTROLS, control)) return { name: control, params };
  return { name: 'ui_click', params: { ...params, control } };
}

/** Builds the event for a click on a labelled element, or `null` when nothing may be sent. */
export function buildClickEvent(
  element: Element,
  pathname: string,
): { name: string; params: Record<string, string | number> } | null {
  const control = element.getAttribute('data-ga');
  if (!control || isDisabled(element)) return null;
  const rawPosition = element.getAttribute('data-ga-position');
  return buildControlEvent(control, {
    option: element.getAttribute('data-ga-option'),
    section: element.getAttribute('data-ga-section'),
    position: rawPosition === null ? undefined : Number(rawPosition),
  }, pathname);
}

/**
 * For controls whose meaningful moment is not a click — a `<select>` change, a page number chosen
 * through a callback. Same registry and value checks as a labelled click.
 */
export function trackControl(control: ClickControl, detail: ClickDetail = {}): void {
  if (typeof window === 'undefined') return;
  const built = buildControlEvent(control, detail, window.location.pathname);
  if (built) trackEvent(built.name, built.params);
}

/** One document-level listener for the whole app. Capture phase runs before a link changes the route. */
export function observeClickTracking(): () => void {
  const onClick = (event: MouseEvent) => {
    if (event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    const element = target?.closest('[data-ga]');
    if (!element) return;
    const built = buildClickEvent(element, window.location.pathname);
    if (built) trackEvent(built.name, built.params);
  };
  document.addEventListener('click', onClick, { capture: true });
  return () => document.removeEventListener('click', onClick, { capture: true });
}
