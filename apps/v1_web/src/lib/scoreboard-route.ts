export type ScoreboardMode = 'c' | 'a' | 'b' | 'auto';
export type ScoreboardTheme = 'dark' | 'light';

export const SCOREBOARD_OPTION_KEYS = ['standing', 'fouls', 'cards', 'scorers', 'clock'] as const;
export type ScoreboardOptionKey = (typeof SCOREBOARD_OPTION_KEYS)[number];
export type ScoreboardDisplayOptions = Record<ScoreboardOptionKey, boolean>;

export const DEFAULT_SCOREBOARD_OPTIONS: ScoreboardDisplayOptions = {
  standing: true,
  fouls: true,
  cards: true,
  scorers: true,
  clock: true,
};

export interface ScoreboardParams {
  mode: ScoreboardMode;
  field: string | null;
  theme: ScoreboardTheme;
  options: ScoreboardDisplayOptions;
}

const SCOREBOARD_MODES: readonly ScoreboardMode[] = ['c', 'a', 'b', 'auto'];

const DEFAULT_PARAMS: ScoreboardParams = {
  mode: 'c',
  field: null,
  theme: 'dark',
  options: DEFAULT_SCOREBOARD_OPTIONS,
};

/**
 * 전광판 경로(리그도 같은 경로). THEME_INIT_SCRIPT 가 이 `source` 를 그대로 끼워 쓰므로
 * 패턴은 여기서만 정한다 — 첫 페인트 다크 판정과 앱 셸 쪽 제외 판정이 어긋나지 않게.
 */
export const SCOREBOARD_PATH_PATTERN = /^\/tournaments\/[^/]+\/scoreboard\/?$/;

export function isScoreboardPath(pathname: string | null | undefined): boolean {
  return pathname != null && SCOREBOARD_PATH_PATTERN.test(pathname);
}

function isScoreboardMode(value: string | null): value is ScoreboardMode {
  return SCOREBOARD_MODES.some((mode) => mode === value);
}

function parseHiddenOptions(rawHide: string | null): ScoreboardDisplayOptions {
  if (!rawHide) return DEFAULT_SCOREBOARD_OPTIONS;
  const hidden = new Set(rawHide.split(',').map((token) => token.trim()));
  return {
    standing: !hidden.has('standing'),
    fouls: !hidden.has('fouls'),
    cards: !hidden.has('cards'),
    scorers: !hidden.has('scorers'),
    clock: !hidden.has('clock'),
  };
}

export function parseScoreboardParams(input: { get(name: string): string | null }): ScoreboardParams {
  const mode = input.get('mode');
  const field = input.get('field');
  return {
    mode: isScoreboardMode(mode) ? mode : DEFAULT_PARAMS.mode,
    field: field ? field : DEFAULT_PARAMS.field,
    theme: input.get('theme') === 'light' ? 'light' : DEFAULT_PARAMS.theme,
    options: parseHiddenOptions(input.get('hide')),
  };
}

/** 기본값은 주소에서 뺀다 — 같은 화면은 항상 같은 주소로 만들어진다. */
export function scoreboardHref(tournamentId: string, params: Partial<ScoreboardParams> = {}): string {
  const query = new URLSearchParams();
  if (params.mode && params.mode !== DEFAULT_PARAMS.mode) query.set('mode', params.mode);
  if (params.field) query.set('field', params.field);
  if (params.theme && params.theme !== DEFAULT_PARAMS.theme) query.set('theme', params.theme);
  if (params.options) {
    const hidden = SCOREBOARD_OPTION_KEYS.filter((key) => !params.options![key]);
    if (hidden.length > 0) query.set('hide', hidden.join(','));
  }
  const path = `/tournaments/${encodeURIComponent(tournamentId)}/scoreboard`;
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}
