import { PUBLIC_LIVE_POLL_INTERVAL_MS } from '@/lib/public-live-polling';
import type { ScoreboardOptionKey } from '@/lib/scoreboard-route';

/** 전광판 표시 항목 토글 메타(진입 시트 · 상단 설정 메뉴 공용). */
export const SCOREBOARD_OPTION_META: readonly { key: ScoreboardOptionKey; label: string }[] = [
  { key: 'standing', label: '순위 · 골득실' },
  { key: 'fouls', label: '팀 파울' },
  { key: 'cards', label: '경고 · 퇴장' },
  { key: 'scorers', label: '득점자' },
  { key: 'clock', label: '경기 시계' },
];

/** 맥은 브라우저 전체 화면이 Ctrl+⌘+F 이고, 그 밖의 PC·TV 브라우저는 F11 이다. 서버에서는 늘 F11 이라 마운트 뒤에만 부른다. */
export function fullscreenShortcut(): string {
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform;
  return /mac/i.test(platform) ? 'Ctrl+⌘+F' : 'F11 키';
}

/** 주소창 없이 띄우는 법 안내(진입 시트 · 첫 화면 안내 공용). 웹페이지는 주소창을 지울 수 없어 전체 화면이나 홈 화면 앱으로만 푼다. */
export function tvGuide(): { desktopButton: string; desktopKey: string; mobile: string; refused: string } {
  const shortcut = fullscreenShortcut();
  return {
    desktopButton: `TV·PC 브라우저: 화면 오른쪽 위 「전체 화면」 버튼 또는 ${shortcut}`,
    desktopKey: `TV·PC 브라우저: ${shortcut}를 눌러 전체 화면을 켜요`,
    mobile: '태블릿·폰: 공유 → 「홈 화면에 추가」로 열면 주소창이 없어요',
    refused: `전체 화면을 열지 못했어요. ${shortcut}나 브라우저 메뉴로 열어 주세요`,
  };
}

/**
 * 폰을 세로로 든 좁은 화면. `scoreboard.module.css` 의 세로 규칙이 같은 질의 문구를 쓴다(스타일 시험이 둘이 같은지 지킨다).
 * 태블릿(768)·세로 TV 는 폭이 넘어 TV 비율 무대를 그대로 쓴다.
 */
export const PORTRAIT_NARROW_QUERY = '(orientation: portrait) and (max-width: 600px)';

/** 전광판의 모든 시간 상수. 화면·훅은 여기 값만 쓰고 리터럴을 두지 않는다. */
export const SCOREBOARD_TIMING = {
  /** 끝난 경기를 처음 본 뒤 결과를 계속 보여 주는 시간 */
  resultHoldMs: 60_000,
  cRightPageMs: 15_000,
  cLeftLiveMs: 20_000,
  bPageMs: 15_000,
  autoCMs: 45_000,
  autoBPageMs: 15_000,
  autoAMs: 10_000,
  /** 띠가 떠 있는 시간(종류별) */
  bannerMs: { goal: 8_000, red: 6_000, ended: 6_000, shootout: 6_000, yellow: 4_000 },
  bannerGapMs: 600,
  /** 줄 선 띠가 이만큼 기다려도 못 나오면 버린다 */
  maxWaitMs: { goal: 40_000, other: 20_000 },
  offlineAfterFailures: 2,
  rebaselineGapMs: 25_000,
  liveMatchPollMs: 2_000,
  livePollMs: PUBLIC_LIVE_POLL_INTERVAL_MS,
  slowPollMs: 30_000,
  detailPollMs: 30_000,
  cursorIdleMs: 3_000,
  /** 처음 열 때의 전체 화면 안내를 아무도 안 누르면 이만큼 뒤 접는다 — 무인 TV 가 점수를 계속 가리지 않게 */
  fullscreenGateMs: 15_000,
  clockBackwardToleranceMs: 2_000,
  maxRttCompensationMs: 5_000,
  autoInterruptExtraMs: 2_000,
  autoMaxConsecutiveJumps: 3,
  schedulePageLimit: 100,
  scheduleMaxPages: 5,
  /** 골 난 칸의 테두리를 켜 두는 시간. 숫자 굴림·상태 칩 바뀜 표시도 같은 시간 달아 둔다(키프레임은 그 안에 끝난다) */
  ringMs: 2_400,
  goalChipMs: 8_000,
  cancelChipMs: 6_000,
  /** 띠가 들어오는 시간(`sb-banner-in`) */
  bannerInMs: 320,
  /** 띠가 끝나기 이만큼 전부터 나가기 시작한다(`sb-banner-out`) */
  bannerOutMs: 240,
  loadingDelayMs: 2_000,
} as const;

export const SCOREBOARD_LAYOUT = {
  /** 경기 중인 행은 이름 아래 칩 줄만큼 높다 — 행의 무게를 경기 중이 아니면 1, 경기 중이면 1 + 이 값으로 센다 */
  standingsLiveRowWeight: 0.65,
  matchdayRowsPerPage: 8,
  otherFieldsMax: 3,
  bracketColumnsPerPage: 4,
  /** 결선 한 칸에 그리는 경기 수. 넘으면 오른쪽 판에 쪽을 더 만든다 */
  bracketMatchesPerColumn: 8,
  /**
   * 무게(행 수 + 경기 중인 행 × `standingsLiveRowWeight`)가 이 값까지는 순위표 글자를 가장 크게, 그다음 값까지는 중간으로, 넘으면 촘촘하게.
   * 한 쪽의 무게 합은 `standingsDenseRows` 를 넘지 않는다 — 넘으면 쪽을 고르게 나눈다
   */
  standingsRoomyRows: 6,
  standingsNormalRows: 8,
  /** 촘촘한 단계가 판 안에 담는 최대 무게 — 한 쪽의 상한 */
  standingsDenseRows: 10,
  /** 한 칸에 이 수를 넘는 경기가 있으면 대진 카드를 촘촘하게 */
  bracketRoomyMatches: 4,
  /** 한 구장 화면의 띠 칸 「다음 경기」에 올리는 경기 수 */
  aNextMax: 2,
  /** 구장 격자의 띠 칸 「방금 끝난 경기」에 올리는 경기 수 */
  recentStripMax: 3,
  /** 한 팀 득점자 줄이 이 수까지는 가장 크게, 그다음 단계까지는 작게, 넘으면 두 열로 */
  aScorersRoomyMax: 3,
  aScorersCompactMax: 5,
  /** 주소의 구장을 못 찾았다는 안내에 싣는 글자 수 — 주소로 긴 글을 화면에 올리지 못하게 */
  fieldParamDisplayMax: 40,
} as const;

/** C 오른쪽 판의 한 쪽에 담는 양 — 쪽을 나누는 기준(`rightPanelPages`). */
export interface RightPanelLayout {
  /** 순위표 한 쪽의 무게 상한(`standingsLoad`) */
  standingsPageLoad: number;
  bracketColumnsPerPage: number;
  bracketMatchesPerColumn: number;
  matchdayRowsPerPage: number;
}

export const TV_RIGHT_PANEL_LAYOUT: RightPanelLayout = {
  standingsPageLoad: SCOREBOARD_LAYOUT.standingsDenseRows,
  bracketColumnsPerPage: SCOREBOARD_LAYOUT.bracketColumnsPerPage,
  bracketMatchesPerColumn: SCOREBOARD_LAYOUT.bracketMatchesPerColumn,
  matchdayRowsPerPage: SCOREBOARD_LAYOUT.matchdayRowsPerPage,
};

/** 폰 세로에서는 오른쪽 판이 TV 의 절반도 안 되는 높이라 쪽을 잘게 나눈다. 판은 이 양이 한 쪽 안에 들게 그린다(`scoreboard.module.css` 의 세로 규칙). */
export const PORTRAIT_RIGHT_PANEL_LAYOUT: RightPanelLayout = {
  standingsPageLoad: 4,
  bracketColumnsPerPage: 1,
  bracketMatchesPerColumn: 2,
  matchdayRowsPerPage: 3,
};

/** 폰 세로에서 띠 칸 「다음 일정」 대신 오른쪽 판이 한 쪽으로 보이는 예정 경기 수 */
export const PORTRAIT_NEXT_MATCHES = 3;
