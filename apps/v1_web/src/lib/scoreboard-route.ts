export type ScoreboardMode = 'c' | 'a' | 'b' | 'auto';
export type ScoreboardTheme = 'dark' | 'light';

export interface ScoreboardParams {
  mode: ScoreboardMode;
  field: string | null;
  theme: ScoreboardTheme;
}

const SCOREBOARD_MODES: readonly ScoreboardMode[] = ['c', 'a', 'b', 'auto'];

const DEFAULT_PARAMS: ScoreboardParams = { mode: 'c', field: null, theme: 'dark' };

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

export function parseScoreboardParams(input: { get(name: string): string | null }): ScoreboardParams {
  const mode = input.get('mode');
  const field = input.get('field');
  return {
    mode: isScoreboardMode(mode) ? mode : DEFAULT_PARAMS.mode,
    field: field ? field : DEFAULT_PARAMS.field,
    theme: input.get('theme') === 'light' ? 'light' : DEFAULT_PARAMS.theme,
  };
}

/** 기본값은 주소에서 뺀다 — 같은 화면은 항상 같은 주소로 만들어진다. */
export function scoreboardHref(tournamentId: string, params: Partial<ScoreboardParams> = {}): string {
  const query = new URLSearchParams();
  if (params.mode && params.mode !== DEFAULT_PARAMS.mode) query.set('mode', params.mode);
  if (params.field) query.set('field', params.field);
  if (params.theme && params.theme !== DEFAULT_PARAMS.theme) query.set('theme', params.theme);
  const path = `/tournaments/${encodeURIComponent(tournamentId)}/scoreboard`;
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}
