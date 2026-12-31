'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import type { QueryClient, RefetchOptions } from '@tanstack/react-query';
import {
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Square,
  Target,
  Timer,
  Ellipsis,
  ChevronRight,
} from 'lucide-react';
import { ActionSheet, type ActionSheetAction } from '@/components/v1-ui/action-sheet';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { Button } from '@/components/v1-ui/button';
import type { ConfirmOptions } from '@/components/v1-ui/confirm-modal';
import { readGameResultScore } from '@/lib/game-result-score';

import { hasPendingWork, isTakeoverHeld, type GameOperationsQueueState, type GameSyncState, type TakeoverState } from '@/lib/game-operations-queue';
import {
  elapsedMatchMs,
  freezeCapture,
  isClockSuspicious,
  serverAlignedNowMs,
  type FrozenEventCapture,
} from '@/lib/game-operations-clock';
import { extractErrorCode, isGloballyHandledError } from '@/lib/error-message';
import { randomUuid } from '@/lib/uuid';
import { isV1NetworkError, V1ApiError } from '@/lib/api-client';
import { useV1DataSource } from '@/components/providers/v1-data-source';
import { v1Keys } from '@/lib/query-keys';
import { ActionTargetPicker, type EventCaptureCommitInput } from './action-target-picker';
import { activeCardsOf, cardsCancelledTogether, hasTwoYellows, hasRedCard, isAccumulatedRed, isSecondYellowWithoutRed, isCardAfterSendOff, yellowsHeldBeforeSendOff } from './second-yellow';
import { rosterForSide } from './lineup-grid';
import { ElapsedMatchClock } from './elapsed-match-clock';
import { StartersPanel } from './starters-panel';
import { StartersWarningSheet, startersUndecided, type UndecidedTeam } from './starters-decision';
import { deriveConsoleStatus } from './console-status';
import { ConsoleStatusPanel, type RosterRow } from './console-status-panel';
import { ConsoleScoreCard } from './console-score-card';
import { RecordGrid, type RecordCellKey } from './record-grid';
import { RecordedEventList, eventTypeLabel, hasCancelledRecords } from './recorded-event-list';
import type { EventPlayerChangePanelProps } from './event-player-change-panel';
import { EventTimeCorrectionSheet } from './event-time-correction-sheet';
import { collectEventTimeCorrections, eventClockUpperBoundMs, eventTimeCorrectionErrorMessage, isTimeCorrectionRow } from '@/lib/event-time-correction';
import { SECOND_YELLOW_RED_LABEL } from '@/lib/second-yellow-red';
import { AssistPickerSheet } from './assist-picker-sheet';
import { MatchProgressStrip } from './match-progress-strip';
import { breakLabelBefore, matchProgressSteps, resultProgressSteps } from '@/lib/match-progress-steps';
import { CONSOLE_WIDE_MEDIA_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import {
  HALFTIME_REST_SCOPE_PREFIX,
  MANUAL_REST_SCOPE,
  RestTimerCard,
  RestTimerPresets,
  formatRestCountdown,
  useRestTimer,
  type RestTimerState,
} from './rest-timer';
import { RedCardPenaltyBanner, type PenaltyNowAnchor } from './red-card-penalty-banner';
import { useEventToast, EventToasts, type EventToastItem } from './event-toast';
import { deriveFoulCounts, resolveTeamFoulThreshold, teamFoulFromPeriod } from '@/lib/team-foul-counter';
import {
  countActiveSubstitutions,
  deriveOnPitchParticipantIds,
  deriveSentOffRedCards,
  wasSentOffAt,
  type SentOffRedCard,
} from '@/lib/on-pitch-state';
import { formatMatchClock } from '@/lib/game-operations-clock';
import { endPeriodLabel, isSingleExtraPeriod, pendingExtraPeriodNumber, periodLabel, periodPrefix, regularPeriodCountOf } from './period-label';
import {
  clockCheckConfirmCopy,
  commandConfirmCopy,
  recordNounOf,
  recordedToastCopy,
  sendOffCancelConfirmCopy,
  penaltyShootoutFinishConfirmCopy,
  penaltyShootoutOverrideFinishConfirmCopy,
  penaltyShootoutStartConfirmCopy,
  eventTimeSummary,
  playerLabel,
} from './confirm-copy';
import {
  penaltyScoreBySideId,
  penaltyFinishAvailability,
  type PenaltyKick,
  type PenaltyKickResult,
  type PenaltyShootoutPolicy,
} from '@/lib/penalty-shootout';
import type {
  GameCardColor,
  GameCommandName,
  GameCommandRequest,
  GameDetail,
  GameEventRecord,
  GameEventType,
  GameLineup,
  GameLineupParticipant,
  GameMutationResult,
  GameRevisionMutationResult,
  GameSide,
  GameSideKey,
  GameState,
  TeamMatchGameOperationsContext,
} from '@/types/game-operations';
import type { MatchOutcomeReason } from '@/lib/match-outcome';
import type { V1GameResultRevision } from '@/types/api';

export type GameDetailQueryState = {
  readonly data: GameDetail | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly error: unknown;
  readonly status: 'pending' | 'error' | 'success';
  readonly refetch: (options?: RefetchOptions) => Promise<unknown>;
};

type OperateConsoleSubmitEventInput = {
  type: GameEventType;
  sideId?: string;
  participantId?: string;
  assistParticipantId?: string | null;
  period: number;
  clockMs: number;
  occurredAt: string;
  payload: Record<string, unknown>;
};

export interface OperateConsoleRuntime {
  readonly authUserId: string | undefined;
  readonly resultRevisions: readonly V1GameResultRevision[] | undefined;
  readonly queryClient: Pick<QueryClient, 'getQueryData' | 'setQueryData'>;
  readonly confirm: (options: ConfirmOptions) => Promise<boolean>;
  readonly confirmModal: ReactNode;
  readonly postGameCommand: (
    gameId: string,
    command: GameCommandName,
    body: GameCommandRequest,
    options: { signal?: AbortSignal },
  ) => Promise<GameMutationResult | GameRevisionMutationResult>;
  readonly gameOperationsErrorMessage: (code: string) => string;
  /**
   * Text for an error the console has no per-code copy for. A host whose users are ordinary team owners passes
   * `extractErrorMessage` (English server sentences are hidden); a staff host passes `extractOperatorErrorMessage`.
   */
  readonly errorMessage: (err: unknown, fallback: string) => string;
  readonly isRetryableGameOperationsErrorCode: (code: string, reason?: string | null) => boolean;
  readonly operations: {
    readonly canOperate: boolean;
    readonly connectionStatus: 'connecting' | 'connected' | 'disconnected';
    readonly sync: GameSyncState;
    readonly takeover: TakeoverState;
    readonly queue: GameOperationsQueueState;
    readonly clockOffsetMs: number;
    readonly liveEvents: readonly GameEventRecord[];
    readonly gameSnapshot: { readonly version: number; readonly state: GameState } | null;
    readonly bannerMessage: string | null;
    submitEvent(input: OperateConsoleSubmitEventInput): Promise<string | null>;
    retryFailedEvent(clientEventId: string): void;
    requestTakeover(options?: { readonly force?: boolean }): void;
    reverseEvent(input: { eventId: string; reason: string }): Promise<void>;
    /** MD-QA #187: 시각 정정. 없는 런타임(데모·구형 어댑터)은 "수정"이 기존 "수정·취소"로 물러난다. */
    correctEventTime?(input: { eventId: string; clockMs: number; reason: string }): Promise<void>;
    assignAssist(input: { eventId: string; assistParticipantId: string | null }): Promise<void>;
    /** 경기 중 기록의 선수 바꾸기. 없는 런타임(데모·구형 어댑터)은 "고치기"에 그 탭이 없다. */
    changeEventPlayer?(input: { eventId: string; participantId: string }): Promise<void>;
    /** 경기 중 카드의 팀 파울 여부 바꾸기. 없는 런타임은 "고치기"에 그 탭이 없다. */
    changeCardTeamFoul?(input: { eventId: string; teamFoul: boolean }): Promise<void>;
    applyCommandResult(result: { state: GameState; version: number }): boolean;
  };
}

type LineupQueryState = {
  readonly data: readonly GameLineup[] | undefined;
  readonly isLoading: boolean;
  readonly isFetching?: boolean;
  readonly isError: boolean;
  readonly error: unknown;
  readonly refetch: (options?: RefetchOptions) => Promise<unknown>;
};

export interface OperateConsoleCoreProps {
  readonly gameId: string | null;
  readonly runtime: OperateConsoleRuntime;
  readonly gameDetail: GameDetailQueryState;
  readonly lineupsQuery: LineupQueryState;
  /** Ordinary team-match host only: re-read the public operations roster after start changes its visibility. */
  readonly refreshLineupsAfterStart?: () => Promise<void>;
  readonly leaseRequired: boolean;
  readonly takeoverEnabled: boolean;
  readonly operatorScopeKey: string | null;
  readonly operationContextKey: string | null;
  readonly headerTopClass: string;
  readonly allowPenaltyShootout: boolean;
  readonly hostContext?: TeamMatchGameOperationsContext;
  readonly resultHref?: string;
  readonly resultReviewEnabled: boolean;
  /** Sample hosts drive the console from memory, so the status line must not claim a live server connection. */
  readonly sampleMode?: boolean;
  readonly renderResultReview?: (gameId: string) => ReactNode;
  /** The common Core previously mounted this for both leased operations and ordinary hosts; the ordinary `end` command remains gated. */
  readonly renderAbnormalEndDialog: (props: {
    open: boolean;
    sides: readonly Pick<GameSide, 'id' | 'displayNameSnapshot'>[];
    submitting: boolean;
    onCancel: () => void;
    onConfirm: (input: { reason: MatchOutcomeReason; note: string; forfeitSideId?: string }) => void;
  }) => ReactNode;
  readonly renderKickoffChecklist?: (props: {
    gameId: string;
    sides: readonly GameSide[];
    onRosterError: (message: string) => void;
    disabled: boolean;
  }) => ReactNode;
  readonly renderPenaltyShootoutPanel?: (props: {
    sides: readonly GameSide[];
    kicks: readonly PenaltyKick[];
    firstKickSideId: string | null;
    onSelectFirstKicker: (sideId: string) => void;
    onRecordKick: (sideId: string, result: PenaltyKickResult) => void;
    onUndoLastKick: () => void;
    onFinish: (options: { readonly override: boolean }) => void;
    onCancel: () => void;
    regulationScoreBySideId?: ReadonlyMap<string, number>;
    policy: PenaltyShootoutPolicy;
    finishing: boolean;
  }) => ReactNode;
}

const STATE_LABEL: Record<GameState, string> = {
  SCHEDULED: '시작 전',
  LIVE: '진행 중',
  PAUSED: '일시 중지',
  ENDED: '종료',
  CANCELLED: '취소됨',
};

const COMMAND_LABEL: Record<
  Exclude<GameCommandName, 'end-period' | 'start-period' | 'revert-period'>,
  string
> = {
  start: '경기 시작',
  'revert-start': '경기 시작 취소',
  pause: '일시 중지',
  resume: '재개',
  end: '경기 종료',
};

/** `end-period`/`start-period`는 고정 라벨이 없다 — 화면 전체가 공유하는
 * `periodLabel`(UX 감사 item 4)을 그대로 써서 "전반 종료"/"후반 시작"/
 * "N피리어드 종료"를 만든다(이슈 #375: 구 `nextPeriodCommandLabel` 하나가
 * 종료+시작 라벨을 겸했던 것을 명령이 둘로 나뉜 만큼 함수도 나눈다). */
/** 경기 종료 전 쉬는 구간(하프타임·정규 시간 종료)에도 늦게 기록할 수 있는 사건 — 서버의
 * `BREAK_RECORDABLE_EVENT_TYPES`(골·자책골·카드·파울)와 같아야 한다. 교체는 다음 기간이 이어지는 휴식(하프타임·연장 직전)에만 받는다. */
function isBreakRecordableAction(type: string, periodFollows: boolean): boolean {
  // 서버 `isRecordableDuringBreak` 와 같다.
  return type === 'GOAL' || type === 'OWN_GOAL' || type === 'CARD' || type === 'FOUL' || (periodFollows && type === 'SUBSTITUTION');
}

function endPeriodCommandLabel(currentPeriodNumber: number, periodCount: number | null, singleExtra: boolean): string {
  return endPeriodLabel(currentPeriodNumber, periodCount, singleExtra);
}

/** `nextPeriodNumber`는 지금 HALFTIME이거나 아직 열지 않은 연장 피리어드의 번호다 —
 * currentPeriod(=LIVE 피리어드)가 아니다, 그 구간에는 LIVE인 피리어드가 없기 때문이다. */
function startPeriodCommandLabel(nextPeriodNumber: number, periodCount: number | null, singleExtra: boolean): string {
  return `${periodLabel(nextPeriodNumber, periodCount, singleExtra)} 시작`;
}

function commandLabel(
  command: GameCommandName,
  currentPeriodNumber: number | null,
  nextPeriodNumber: number | null,
  periodCount: number | null,
  singleExtra: boolean,
): string {
  if (command === 'end-period') {
    return endPeriodCommandLabel(currentPeriodNumber ?? 1, periodCount, singleExtra);
  }
  if (command === 'start-period') {
    return startPeriodCommandLabel(nextPeriodNumber ?? 2, periodCount, singleExtra);
  }
  if (command === 'revert-period') {
    return '되돌리기';
  }
  return COMMAND_LABEL[command];
}

/** 명령 버튼 재설계 — 색 하나로만 구분되던 걸(전부 알약 3개) 아이콘까지
 * 더해 한눈에 "무슨 동작인지"를 알 수 있게 한다. 위험도(경기 종료) 자체의
 * 구분은 아이콘이 아니라 색+구분선(아래 렌더 부분)이 계속 맡는다 — 아이콘은
 * 여기서 "정지/재생/다음/멈춤/되돌리기"의 의미만 보탠다. */
const COMMAND_ICON: Record<GameCommandName, typeof Pause> = {
  start: Play,
  'revert-start': RotateCcw,
  pause: Pause,
  resume: Play,
  'end-period': SkipForward,
  'start-period': Play,
  'revert-period': RotateCcw,
  end: Square,
};

/**
 * 액션 우선 리오더 — 예전엔 "선수 탭"이 이 상태를 만들었다(선수+시각 고정).
 * 지금은 "액션 탭"이 만든다: 액션과 시각이 먼저 고정되고, 그다음 화면
 * (`ActionTargetPicker`)에서 "누구"를 고른다. `frozen`은 액션을 누른 그 순간
 * 값이고, 선수를 고르는 동안 다시 얼리지 않는다 — 그게 이 리오더의 요건이다.
 */
interface PendingAction {
  readonly actionType: GameEventType;
  readonly actionLabel: string;
  readonly cardColor?: GameCardColor;
  /** 선수 없이 팀 단위로 기록할 수 있는 이벤트인지 나타낸다. 득점 이벤트는
   * 명시적인 익명 payload로 저장되어 누락 경고와 구분된다. */
  readonly allowTeamOnly: boolean;
  readonly frozen: FrozenEventCapture;
  /** 하프타임에 연 교체 — 기회 계산에서 빠질 수 있다. */
  readonly duringBreak?: boolean;
}

/** 되돌릴 기록을 찾은 결과. `absent` 는 서버가 없다고 확인한 것, `unknown` 은 확인하지 못한 것이다. */
type RecordedEventLookup =
  | { readonly kind: 'found'; readonly event: GameEventRecord; readonly reversed: boolean }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'expired' };

/**
 * 되돌리기가 전송이 끝나기를 기다려 주는 한도. 지나면 그만두고, 그 뒤로는 서버에 되돌리기를 보내지 않는다.
 * 전송 응답 제한(10초)보다 길어야 그 제한에 걸린 기록을 서버 목록에서 확인할 틈이 남는다.
 */
export const UNDO_WAIT_LIMIT_MS = 15_000;

interface UndoWaitLimit {
  readonly expired: boolean;
  /** 한도 안에 끝났으면 true, 한도가 먼저 지났으면 false. */
  readonly wait: (work: Promise<unknown>) => Promise<boolean>;
  readonly clear: () => void;
}

function startUndoWaitLimit(): UndoWaitLimit {
  const state = { expired: false };
  const wakeOnExpiry: Array<() => void> = [];
  const timer = setTimeout(() => {
    state.expired = true;
    wakeOnExpiry.splice(0).forEach((wake) => wake());
  }, UNDO_WAIT_LIMIT_MS);
  return {
    get expired() {
      return state.expired;
    },
    wait: (work) =>
      new Promise<boolean>((resolve) => {
        if (state.expired) {
          resolve(false);
          return;
        }
        wakeOnExpiry.push(() => resolve(false));
        void work.then(() => resolve(!state.expired));
      }),
    clear: () => clearTimeout(timer),
  };
}

/** 뛰는 동안 폰 첫 화면에 두는 한 줄짜리 최근 기록 줄 수. 390×844 에서 기록 격자가 진행 바 위에 남는 한도이고, 나머지는 전체 보기 시트에 있다. */
const COMPACT_RECORD_ROWS = 2;

/** 콘솔의 링크성 글자 버튼(전체 보기 등). 글자 크기는 안쪽 span 이 정한다 — 전역 `button { font: inherit }` 가 버튼에 단 글자 유틸리티를 이긴다. */
const CONSOLE_TEXT_BUTTON_CLASS =
  '-mr-2 flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-0.5 rounded-[var(--radius-control)] px-2 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue500)]';

const STAGE_CAPTION_CLASS = 'break-keep text-[length:var(--font-size-label)] font-medium leading-relaxed text-[var(--text-body)]';
const STAGE_CHIP_CLASS =
  'flex items-center gap-1.5 rounded-lg bg-[var(--surface-soft)] px-3 py-1.5 text-[length:var(--font-size-label)] font-bold text-[var(--text-body)]';

const RECORD_SAVE_FAILED = '기록을 저장하지 못했어요. 연결과 기록 권한을 확인한 뒤 다시 눌러 주세요.';
const UNDO_FAILED = '기록을 되돌리지 못했어요. 기록 목록의 「고치기」에서 취소해 주세요.';
const UNDO_BLOCKED_BY_COMMAND = '진행 요청을 처리하는 중이라 되돌리지 못했어요. 기록 목록의 「고치기」에서 취소해 주세요.';
// 되돌리기 버튼은 누르면 토스트와 함께 사라진다 — 다시 누르라고 하지 않고 기록 목록을 가리킨다.
const UNDO_WAIT_EXPIRED = '기록 전송이 끝나지 않아 되돌리지 못했어요. 기록 목록의 「고치기」에서 취소해 주세요.';
const UNDO_WAIT_EXPIRED_OFFLINE = '연결이 돌아오지 않아 되돌리지 못했어요. 기록 목록의 「고치기」에서 취소해 주세요.';
const UNDO_NO_RESPONSE = '되돌리기 응답을 받지 못했어요. 기록 목록에서 취소됐는지 확인해 주세요.';
const UNDO_CONFLICT = '그사이 경기 기록이 바뀌어 되돌리지 못했어요. 기록 목록의 「고치기」에서 취소해 주세요.';
const UNDO_FAILURE_BY_CODE: Readonly<Record<string, string>> = {
  VERSION_CONFLICT: UNDO_CONFLICT,
  COMMAND_CONCURRENCY_CONFLICT: UNDO_CONFLICT,
  GAME_EVENT_NOT_FOUND: UNDO_FAILED,
  RESULT_ALREADY_OFFICIAL: '결과가 이미 확정돼 되돌릴 수 없어요. 결과 고치기에서 고쳐 주세요.',
};
/** 기록 권한을 잃어 거절된 코드 — 호스트의 코드별 안내가 이유를 그대로 말하고, 다시 보내도 같은 이유로 거절되므로 재시도 안내를 붙이지 않는다. */
const RECORDING_RIGHTS_LOST_CODES: ReadonlySet<string> = new Set([
  'TAKEOVER_TOKEN_EXPIRED',
  'TAKEOVER_SUPERSEDED',
  'TAKEOVER_HELD',
  'STAFF_SCOPE_DENIED',
  'INVALID_ACTOR_SCOPE',
]);

/**
 * Rejections for which the console shows the host's per-code copy instead of the server sentence (the
 * `NON_RETRYABLE_GAME_OPERATIONS_ERROR_CODES` pairing keeps that copy free of a retry hint).
 */
const COMMAND_REJECTION_CODES: ReadonlySet<string> = new Set([
  'ASSIST_INVALID',
  'EVENT_ALREADY_REVERSED',
  'EVENT_PLAYER_CHANGE_NOT_LIVE',
  'EVENT_PLAYER_NOT_CHANGEABLE',
  'EVENT_PLAYER_UNCHANGED',
  'EVENT_PLAYER_CARD_CONFLICT',
  'EVENT_TEAM_FOUL_CHANGE_NOT_LIVE',
  'EVENT_TEAM_FOUL_NOT_CHANGEABLE',
  'EVENT_TEAM_FOUL_UNCHANGED',
  'GAME_EVENT_NOT_FOUND',
  'GAME_PARTICIPANT_NOT_FOUND',
  'GAME_SIDE_NOT_FOUND',
  'GAME_NOT_FOUND',
  'GAME_OUTCOME_REASON_INVALID',
  'TEAM_MATCH_GENERIC_COMMAND_FORBIDDEN',
  'TEAM_MATCH_GENERIC_LINEUP_FORBIDDEN',
]);

/** Error text inside the console: the host's per-code copy for known rejections, otherwise the host's error-message policy. */
function consoleErrorMessage(
  err: unknown,
  fallback: string,
  copyForCode: (code: string) => string,
  policy: (err: unknown, fallback: string) => string,
): string {
  const code = extractErrorCode(err);
  if (code !== null && (RECORDING_RIGHTS_LOST_CODES.has(code) || COMMAND_REJECTION_CODES.has(code))) return copyForCode(code);
  return policy(err, fallback);
}

/** 되돌리기 실패 안내. 한글 안내만 그대로 쓰고(운영자 정책은 서버 영어 원문을 낼 수 있다), 아니면 코드별 문구나 기본 문구로 바꾼다. */
function undoFailureMessage(err: unknown, describe: (err: unknown, fallback: string) => string): string {
  const code = extractErrorCode(err);
  if (code !== null && UNDO_FAILURE_BY_CODE[code] !== undefined) return UNDO_FAILURE_BY_CODE[code];
  const message = describe(err, UNDO_FAILED);
  return /[가-힣]/.test(message) ? message : UNDO_FAILED;
}

/** 진행 명령 REST 응답을 기다리는 한도. 이벤트 전송의 ack 한도(`SEND_ACK_TIMEOUT_MS`)와 같다. */
export const COMMAND_RESPONSE_TIMEOUT_MS = 10_000;

interface PendingCommandRetry {
  readonly gameId: string;
  readonly userId: string | undefined;
  readonly command: GameCommandName;
  readonly body: GameCommandRequest;
  readonly label: string;
}

// 선발·후보를 나누지 않아 「들어올 수 있는 선수」는 피치 밖이 아니라 아직 교체에 안 쓴 선수다.
function deriveSubstitutedParticipantIds(events: readonly GameEventRecord[]): ReadonlySet<string> {
  const reversedIds = new Set(
    events
      .map((event) => event.reversesEventId)
      .filter((id): id is string => id !== null && id !== undefined),
  );
  return new Set(
    events
      .filter((event) => event.type === 'SUBSTITUTION' && !reversedIds.has(event.id))
      .flatMap((event) => [event.participantId, event.payload.outParticipantId])
      .filter((id): id is string => typeof id === 'string'),
  );
}

const ACTION_BUTTONS: ReadonlyArray<{
  readonly type: GameEventType;
  readonly label: string;
  readonly cardColor?: GameCardColor;
  readonly allowTeamOnly: boolean;
}> = [
  { type: 'GOAL', label: '골', allowTeamOnly: true },
  { type: 'OWN_GOAL', label: '자책골', allowTeamOnly: true },
  { type: 'CARD', label: '옐로카드', cardColor: 'YELLOW', allowTeamOnly: false },
  { type: 'CARD', label: '레드카드', cardColor: 'RED', allowTeamOnly: false },
  { type: 'FOUL', label: '파울', allowTeamOnly: true },
  // 선수 교체 — allowTeamOnly는 항상 false다: 나갈 선수/들어올 선수 둘 다
  // 반드시 지정해야 하고(백엔드 assertSubstitution이 강제), "선수 지정 없이"
  // 경로는 이 이벤트 타입에 의미가 없다.
  { type: 'SUBSTITUTION', label: '교체', allowTeamOnly: false },
];

export function OperateConsoleCore({
  gameId,
  runtime,
  gameDetail,
  lineupsQuery,
  refreshLineupsAfterStart,
  leaseRequired,
  takeoverEnabled,
  operatorScopeKey,
  operationContextKey,
  headerTopClass,
  allowPenaltyShootout,
  hostContext,
  resultHref,
  resultReviewEnabled,
  sampleMode = false,
  renderResultReview,
  renderAbnormalEndDialog,
  renderKickoffChecklist,
  renderPenaltyShootoutPanel,
}: OperateConsoleCoreProps) {
  const { v1Api } = useV1DataSource();
  const {
    operations: ops,
    queryClient,
    authUserId: myUserId,
    resultRevisions,
    confirm,
    confirmModal,
    postGameCommand,
    gameOperationsErrorMessage,
    errorMessage,
    isRetryableGameOperationsErrorCode,
  } = runtime;
  const describeError = useCallback(
    (err: unknown, fallback: string) => consoleErrorMessage(err, fallback, gameOperationsErrorMessage, errorMessage),
    [gameOperationsErrorMessage, errorMessage],
  );
  const canOperate = !leaseRequired
    ? ops.canOperate
    : takeoverEnabled && ops.canOperate && isTakeoverHeld(ops.takeover);
  // 진행 명령은 실시간 연결이 있을 때만 보낸다. 끊긴 동안엔 takeover 갱신이 서버에 닿지 않고
  // 다른 운영자의 기록도 받지 못한다 — 골·카드는 이 기기 큐에 모였다가 연결되면 나간다.
  const realtimeConnected = ops.connectionStatus === 'connected';
  // 플랫폼 운영자(서버가 판정한 actorRole)는 끊긴 동안에도 진행 명령을 보낸다(2026-10-01 사용자 결정).
  // 명령은 REST 라 소켓 없이 닿지만, 갱신 못 한 takeover 토큰이 만료되면 서버가 거절하므로 토큰은 여전히 필요하다.
  const offlineCommandAllowed = gameDetail.data?.actorRole === 'platform_ops';
  const commandPathOpen = !leaseRequired || realtimeConnected || offlineCommandAllowed;

  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  // 선수 선택 창을 열었을 때 배정된 팀 명단이 비어 있으면(진출 직후 낡은 캐시 등) 즉시 다시 불러온다.
  const pendingActionOccurredAt = pendingAction?.frozen.occurredAt ?? null;
  const lineupsRefetchRef = useRef(lineupsQuery.refetch);
  lineupsRefetchRef.current = lineupsQuery.refetch;
  const latestSidesRef = useRef(gameDetail.data?.sides);
  latestSidesRef.current = gameDetail.data?.sides;
  const latestLineupsRef = useRef(lineupsQuery.data);
  latestLineupsRef.current = lineupsQuery.data;
  useEffect(() => {
    if (pendingActionOccurredAt === null) return;
    const currentSides = latestSidesRef.current ?? [];
    const currentLineups = latestLineupsRef.current ?? [];
    const hasEmptySide = currentSides.some(
      (side) => side.teamId !== null && rosterForSide(currentLineups, side.id).length === 0,
    );
    if (hasEmptySide) {
      void lineupsRefetchRef.current();
    }
  }, [pendingActionOccurredAt]);
  const [commandError, setCommandError] = useState<string | null>(null);
  // 기록·되돌리기 실패 안내. 진행 명령의 오류와 따로 둬서 다음 기록을 할 때 지운다 — 지난 실패가 상태 줄에 남지 않게.
  const [recordError, setRecordError] = useState<{ readonly kind: 'save' | 'undo'; readonly message: string } | null>(null);
  const [commandPending, setCommandPending] = useState(false);
  const [pendingCommandRetry, setPendingCommandRetry] = useState<PendingCommandRetry | null>(null);
  const commandBlocked = commandPending || pendingCommandRetry !== null;
  const commandUnavailable = !canOperate || commandBlocked || !commandPathOpen;
  // 확인 창이 떠 있는 사이 연결이 끊기거나 takeover 가 다시 발급될 수 있다. 창을 연 렌더의 값은
  // 낡았으므로 명령은 보내는 순간의 연결·토큰으로 판단하고 그 토큰을 싣는다.
  const commandGateRef = useRef<{ connected: boolean; pathOpen: boolean; token: string | null }>({
    connected: false,
    pathOpen: false,
    token: null,
  });
  useLayoutEffect(() => {
    commandGateRef.current = {
      connected: realtimeConnected,
      pathOpen: commandPathOpen,
      token: leaseRequired && takeoverEnabled && ops.takeover.status === 'held'
        ? ops.takeover.token
        : null,
    };
  }, [leaseRequired, realtimeConnected, commandPathOpen, takeoverEnabled, ops.takeover]);
  // 몰수·중단 종료 다이얼로그. 사유 자유 텍스트를 받아야 해서 useConfirm(boolean)으로는 안 된다.
  const [abnormalEndOpen, setAbnormalEndOpen] = useState(false);
  const [startersWarning, setStartersWarning] = useState<{ readonly teams: readonly UndecidedTeam[]; readonly scope: ReturnType<typeof captureCommandScope> } | null>(null);
  const [startersRequest, setStartersRequest] = useState<{ readonly sideId: string; readonly seq: number } | null>(null);
  const chooseStarters = useCallback((sideId: string) => {
    setStartersRequest((previous) => ({ sideId, seq: (previous?.seq ?? 0) + 1 }));
  }, []);
  const [moreOpen, setMoreOpen] = useState(false);
  const [allRecordsOpen, setAllRecordsOpen] = useState(false);
  const [restSheetOpen, setRestSheetOpen] = useState(false);
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const isTabletOrDesktop = useMediaQuery('(min-width: 768px)');
  // 폰(640 미만)만 진행 버튼을 화면 아래에 고정한다. 그보다 넓으면 아래 바가 떠 보이므로 시계 줄로 올린다.
  const isWide = useMediaQuery(CONSOLE_WIDE_MEDIA_QUERY);

  const gameState = ops.gameSnapshot?.state ?? gameDetail.data?.state ?? null;
  const gameVersion = ops.gameSnapshot?.version ?? gameDetail.data?.version ?? 0;
  const gameDetailBehind = (gameDetail.data?.version ?? 0) < gameVersion;
  // 확인 창이 떠 있거나 승부차기를 입력하는 동안 다른 기록이 커밋되면 버전이 올라간다. 창을 연 렌더의
  // 값으로 보내면 서버가 409 VERSION_CONFLICT 를 주므로, 보내는 순간의 버전을 ref 로 읽는다.
  const gameVersionRef = useRef(gameVersion);
  const commandScopeGenerationRef = useRef(0);
  const commandAttemptRef = useRef(0);
  const commandInFlightRef = useRef(false);
  const commandMountedRef = useRef(false);
  const commandCanOperateRef = useRef(canOperate);
  const realtimeAuthorization = gameDetail.data?.realtimeAuthorization;
  const realtimeAuthorizationSubjectVersion = realtimeAuthorization && realtimeAuthorization.kind !== 'unavailable'
    ? realtimeAuthorization.subjectVersion
    : null;
  const commandIdentityKey = JSON.stringify([
    gameId,
    myUserId ?? null,
    leaseRequired,
    operationContextKey,
    operatorScopeKey,
    gameDetail.data?.id ?? null,
    gameDetail.data?.sourceType ?? null,
    gameDetail.data?.actorRole ?? null,
    hostContext?.teamMatchId ?? null,
    hostContext?.gameId ?? null,
    hostContext?.status ?? null,
    hostContext?.isStandalone ?? null,
    hostContext?.viewerCanManageHost ?? null,
  ]);
  const commandScopeKey = JSON.stringify([
    gameId,
    myUserId ?? null,
    leaseRequired,
    operationContextKey,
    operatorScopeKey,
    gameDetail.data?.id ?? null,
    gameDetail.data?.sourceType ?? null,
    gameDetail.data?.actorRole ?? null,
    gameDetail.data?.realtimeAuthorization?.kind ?? null,
    realtimeAuthorizationSubjectVersion,
    hostContext?.teamMatchId ?? null,
    hostContext?.gameId ?? null,
    hostContext?.status ?? null,
    hostContext?.isStandalone ?? null,
    hostContext?.viewerCanManageHost ?? null,
  ]);
  const commandScopeKeyRef = useRef(commandScopeKey);
  const commandIdentityKeyRef = useRef(commandIdentityKey);
  useEffect(() => {
    gameVersionRef.current = gameVersion;
  }, [gameVersion]);

  useLayoutEffect(() => {
    commandMountedRef.current = true;
    return () => {
      commandMountedRef.current = false;
      commandScopeGenerationRef.current += 1;
      commandAttemptRef.current += 1;
    };
  }, []);

  useLayoutEffect(() => {
    const scopeChanged = commandScopeKeyRef.current !== commandScopeKey;
    commandIdentityKeyRef.current = commandIdentityKey;
    if (scopeChanged) {
      commandScopeKeyRef.current = commandScopeKey;
      commandScopeGenerationRef.current += 1;
      commandAttemptRef.current += 1;
      commandInFlightRef.current = false;
      setPendingCommandRetry(null);
      setCommandError(null);
      setRecordError(null);
      setCommandPending(false);
    }
    commandCanOperateRef.current = canOperate;
  }, [commandIdentityKey, commandScopeKey, canOperate]);

  const captureCommandScope = useCallback(() => ({
    generation: commandScopeGenerationRef.current,
    key: commandScopeKeyRef.current,
    identityKey: commandIdentityKeyRef.current,
    gameId,
  }), [gameId]);
  const isCommandScopeCurrent = useCallback((scope: ReturnType<typeof captureCommandScope>) =>
    commandMountedRef.current &&
    commandScopeGenerationRef.current === scope.generation &&
    commandScopeKeyRef.current === scope.key &&
    commandIdentityKeyRef.current === scope.identityKey &&
    scope.gameId === gameId &&
    commandCanOperateRef.current,
  [gameId]);
  const isCommandIdentityCurrent = useCallback((scope: ReturnType<typeof captureCommandScope>) =>
    commandMountedRef.current &&
    commandIdentityKeyRef.current === scope.identityKey &&
    scope.gameId === gameId,
  [gameId]);
  const commandGateFailureMessage = useCallback((command: GameCommandName, label: string) => {
    const gate = commandGateRef.current;
    if (!leaseRequired && command === 'end') {
      return '일반 팀매치에서는 콘솔에서 경기를 종료할 수 없어요. 결과 보내기에서 경기 기록을 제출해 주세요.';
    }
    if (!gate.pathOpen) {
      if (leaseRequired && !gate.connected && gate.token === null) {
        return `연결이 끊긴 사이 기록 권한이 만료돼 ‘${label}’ 요청을 보내지 않았어요. 다시 연결되면 권한을 새로 받아요.`;
      }
      return `실시간 연결이 끊겨 있어 ‘${label}’ 요청을 보내지 않았어요. 연결되면 다시 눌러 주세요.`;
    }
    if (leaseRequired && gate.token === null) {
      return gate.connected
        ? `기록 권한을 다시 확인하는 중이라 ‘${label}’ 요청을 보내지 않았어요. 권한을 받으면 다시 눌러 주세요.`
        : `연결이 끊긴 사이 기록 권한이 만료돼 ‘${label}’ 요청을 보내지 않았어요. 다시 연결되면 권한을 새로 받아요.`;
    }
    return `기록 권한이 바뀌었어요. ‘${label}’ 요청을 다시 확인해 주세요.`;
  }, [leaseRequired]);

  // T1-0: a period only counts as "current" once the server has marked it
  // LIVE (via executeCommand's start/start-period). Falling back to "the
  // highest period number" was the root cause of every captured event
  // landing on the last period at clockMs 0 — see the design doc's §2.8.
  const currentPeriod = useMemo(() => {
    const periods = gameDetail.data?.periods ?? [];
    return periods.find((period) => period.state === 'LIVE') ?? null;
  }, [gameDetail.data?.periods]);

  // 풀이 진행 중인 LIVE 피리어드가 없으면 표시 기준은 미래 피리어드(1번 고정)가
  // 아니라 마지막으로 완료된 피리어드다. HALFTIME에서는 다음 피리어드가 아직
  // 시작되지 않았으므로 직전 ENDED 피리어드를 계속 보여주고, 모든 피리어드가
  // ENDED인 정규시간 종료 상태에서도 마지막 피리어드의 이벤트를 유지한다.
  const periodForDisplay = useMemo(() => {
    const periods = gameDetail.data?.periods ?? [];
    if (currentPeriod !== null) return currentPeriod;
    const halftime = periods.find((period) => period.state === 'HALFTIME') ?? null;
    const ended = periods
      .filter((period) => period.state === 'ENDED' && (halftime === null || period.number < halftime.number))
      .sort((left, right) => right.number - left.number)[0];
    return ended ?? halftime ?? null;
  }, [currentPeriod, gameDetail.data?.periods]);

  // 이슈 #375 — end-period가 다음 피리어드를 SCHEDULED가 아니라 HALFTIME으로
  // 옮긴다. currentPeriod와 배타적이다(한 번에 최대 하나만 참일 수 있다: 어떤
  // 피리어드도 LIVE가 아니면서 정확히 하나가 HALFTIME이거나, 그 반대다).
  const halftimePeriod = useMemo(() => {
    if (gameDetailBehind) return null;
    const periods = gameDetail.data?.periods ?? [];
    return periods.find((period) => period.state === 'HALFTIME') ?? null;
  }, [gameDetailBehind, gameDetail.data?.periods]);

  const hasNextPeriod = useMemo(() => {
    if (currentPeriod === null) return false;
    const periods = gameDetail.data?.periods ?? [];
    return periods.some((period) => period.number === currentPeriod.number + 1);
  }, [currentPeriod, gameDetail.data?.periods]);

  // 정규 피리어드 수 — 1이면 단판이라 화면이 "전반" 대신 "경기"·"정규 시간 종료"로 부른다.
  const periodCount = useMemo(
    () => regularPeriodCountOf(gameDetail.data?.periods.length ?? 0, gameDetail.data?.periodDurations),
    [gameDetail.data?.periods.length, gameDetail.data?.periodDurations],
  );

  // 종료 흐름 개편(사용자 결정 2) — "후반은 끝났지만 결과는 아직 확정 전"인
  // 중간 단계. 새 상태 컬럼도 새 enum 값도 없다: 마지막 피리어드를
  // `end-period`로 닫으면(다음 피리어드가 없으므로 HALFTIME 승격이 생략된다)
  // **게임은 LIVE인데 LIVE도 HALFTIME도 아닌 피리어드만 남는** 조합이 되고,
  // 그 조합 자체가 곧 "정규 시간 종료"다(백엔드 `endCurrentPeriod` doc 참고).
  // `gameState !== 'LIVE'`를 먼저 배제해야 한다 — 경기가 ENDED된 뒤에도
  // 모든 피리어드는 ENDED이므로 그 상태까지 이 값이 참이 되면 종료된 경기에
  // "경기 종료" 버튼이 다시 살아난다.
  // 연장 설정이 있는 경기는 정규 시간 뒤의 연장 행이 `SCHEDULED` 로 남는다 — 동점일 때만 열고, 아니면 그대로 끝낸다.
  const singleExtra = isSingleExtraPeriod(gameDetail.data?.periodDurations);
  const pendingExtra = useMemo(
    () =>
      gameState === 'LIVE' && !gameDetailBehind
        ? pendingExtraPeriodNumber(gameDetail.data?.periods ?? [], gameDetail.data?.periodDurations)
        : null,
    [gameState, gameDetailBehind, gameDetail.data?.periods, gameDetail.data?.periodDurations],
  );
  const nextPeriodNumber = halftimePeriod?.number ?? pendingExtra;
  const regulationEnded = useMemo(() => {
    if (gameState !== 'LIVE' || gameDetailBehind) return false;
    const periods = gameDetail.data?.periods ?? [];
    if (periods.length === 0) return false;
    return pendingExtra !== null || periods.every((period) => period.state === 'ENDED');
  }, [gameState, gameDetailBehind, gameDetail.data?.periods, pendingExtra]);

  // UX 감사 item 6 — 경기장에서 가장 먼저 봐야 할 정보 중 하나인데도 헤더에
  // 점수가 아예 없었다. 확정 이벤트에서 파생하되, `on-pitch-state.ts`가 쓰는
  // 것과 동일한 규칙으로 되돌려진(reversed) 이벤트는 제외한다 — 서버
  // `scoreFromEvents`(games.service.ts)와 같은 정의다(어시스트 사후 기록이
  // GOAL을 되돌렸다 재기록하는 동안 잠깐 스코어가 흔들리지 않아야 한다는
  // 요건과도 맞는다).
  const scoreBySideId = useMemo(() => {
    const sidesList = gameDetail.data?.sides ?? [];
    // Realtime scoreboard bug (2026-08) hardening: `GameEventRecord.
    // reversesEventId`/`.id` are typed `string | null` — never `undefined`
    // — but that's a compile-time promise, not a runtime guarantee for data
    // that crossed an untyped WS boundary. The actual bug (fixed at its
    // source in `RealtimeGateway.acknowledgeGameEvent`, see that function's
    // comment) was a self-committed event missing BOTH fields: `undefined
    // !== null` let its own `reversesEventId` slip into this set, and
    // `.has(event.id)` then matched it — and every OTHER `id: undefined`
    // event — against itself, silently excluding real goals from the score.
    // Guarding `undefined` here too keeps this exact silent-exclusion
    // failure mode from recurring if a future WS/REST path repeats that
    // mistake — it does not paper over the source bug, which is still fixed
    // upstream.
    const reversedIds = new Set(
      ops.liveEvents
        .map((event) => event.reversesEventId)
        .filter((id): id is string => id !== null && id !== undefined),
    );
    const score = new Map<string, number>(sidesList.map((side) => [side.id, 0]));
    for (const event of ops.liveEvents) {
      // Note: NOT excluding `event.id === undefined` here — a malformed
      // event missing `id` is still a real, valid goal that must count
      // (that's the whole point of this fix). What must never happen is an
      // `undefined` id being treated as "this exact event was reversed" —
      // handled above by keeping `undefined` out of `reversedIds` in the
      // first place, not by disqualifying events that lack an `id`.
      if (
        (event.type !== 'GOAL' && event.type !== 'OWN_GOAL') ||
        event.sideId === null ||
        event.sideId === undefined ||
        reversedIds.has(event.id)
      ) {
        continue;
      }
      score.set(event.sideId, (score.get(event.sideId) ?? 0) + 1);
    }
    return score;
  }, [gameDetail.data?.sides, ops.liveEvents]);

  const penaltyShootoutTied = useMemo(() => {
    if (!allowPenaltyShootout) return false;
    const sidesList = gameDetail.data?.sides ?? [];
    if (sidesList.length !== 2) return false;
    return (scoreBySideId.get(sidesList[0].id) ?? 0) === (scoreBySideId.get(sidesList[1].id) ?? 0);
  }, [allowPenaltyShootout, gameDetail.data?.sides, scoreBySideId]);
  // 승부를 가려야 하는 경기가 동점이면 승부차기보다 연장이 먼저다. 서버도 같은 조건으로만 연장을 연다.
  const extraTimeStartable = pendingExtra !== null && penaltyShootoutTied;

  // alpha "452′" 사고 대응 — 현재 피리어드의 설정된 길이(분). `periodDurations`는
  // `GameDetail.periods`와 배열 인덱스로 정렬된다(`GamePeriodDuration` 타입
  // 문서 참고) — 값을 못 읽었거나(레거시 config, 아직 이 필드를 안 주는 목
  // 테스트 등) 그 피리어드 항목이 비정상이면 `null`이고, 그때는 확인 게이트를
  // 그냥 건너뛴다(값을 지어내지 않는다).
  const currentPeriodDurationMinutes = useMemo(() => {
    if (currentPeriod === null) return null;
    const durations = gameDetail.data?.periodDurations ?? null;
    const entry = durations?.[currentPeriod.number - 1] ?? null;
    return entry?.durationMinutes ?? null;
  }, [currentPeriod, gameDetail.data?.periodDurations]);

  // 퇴장 패널티 카운트다운(풋살 등 롤링 교체 종목) — 퇴장 뒤 2분 또는 상대 득점까지 한 명 모자란 채 뛰므로,
  // 시계 아래에서 보충 가능 시점을 바로 읽게 한다. 종목명이 아니라 `substitutionPolicy.mode`로 켠다(교체 버튼과 같은 기준).
  // 서버 상태가 없고 이벤트 로그와 경기 시계에서 매초 다시 계산한다(`lib/red-card-penalty.ts`).
  // 이미 끝난 피리어드는 **실제로 진행된 시간**을 쓴다 — 전반을 설정 길이(20분)보다 일찍 끝냈는데 20:00으로 보면 퇴장 뒤 흐른 시간이
  // 부풀려져 하프타임에 패널티가 사라진다. 계산은 경기 시계(`elapsedMatchMs`)와 같고 끝난 시각을 기준으로 한다.
  // 아직 안 끝났거나 시각을 모르면 설정 길이로 돌아간다.
  const penaltyPeriodLengthMs = useCallback(
    (period: number): number | null => {
      const row = gameDetail.data?.periods.find((candidate) => candidate.number === period);
      if (row !== undefined && row.state === 'ENDED' && row.startedAt !== null && row.endedAt !== null) {
        return elapsedMatchMs({
          referenceNowMs: new Date(row.endedAt).getTime(),
          periodStartedAtMs: new Date(row.startedAt).getTime(),
          pausedTotalMs: row.pausedTotalMs,
          pausedAtMs: row.pausedAt === null ? null : new Date(row.pausedAt).getTime(),
        });
      }
      const minutes = gameDetail.data?.periodDurations?.[period - 1]?.durationMinutes;
      return typeof minutes === 'number' ? minutes * 60_000 : null;
    },
    [gameDetail.data?.periods, gameDetail.data?.periodDurations],
  );
  const eventClockCorrections = useMemo(() => collectEventTimeCorrections(ops.liveEvents), [ops.liveEvents]);
  const penaltyClockMsOf = useCallback(
    (event: GameEventRecord) => eventClockCorrections.get(event.id)?.currentClockMs ?? event.clockMs,
    [eventClockCorrections],
  );
  const penaltyAnchor = useMemo<PenaltyNowAnchor | null>(() => {
    // 일시 중지(`PAUSED`) 중에도 패널티는 그대로 보여야 한다 — 시계와 함께 멈춘 값에 "일시 중지 중"을 적는다.
    if (
      gameDetail.data?.substitutionPolicy?.mode !== 'rolling' ||
      (gameState !== 'LIVE' && gameState !== 'PAUSED') ||
      (regulationEnded && pendingExtra === null)
    ) {
      return null;
    }
    if (currentPeriod !== null && currentPeriod.startedAt !== null) {
      return {
        kind: 'live',
        period: currentPeriod.number,
        periodStartedAtMs: new Date(currentPeriod.startedAt).getTime(),
        offsetMs: ops.clockOffsetMs,
        pausedTotalMs: currentPeriod.pausedTotalMs,
        pausedAtMs: currentPeriod.pausedAt === null ? null : new Date(currentPeriod.pausedAt).getTime(),
      };
    }
    // 하프타임에는 흐르는 경기 시간이 없다 — 직전 피리어드가 끝난 시점에 멈춘 값을 보여 준다.
    if (nextPeriodNumber !== null) {
      const previousLengthMs = penaltyPeriodLengthMs(nextPeriodNumber - 1);
      return previousLengthMs === null ? null : { kind: 'frozen', period: nextPeriodNumber - 1, clockMs: previousLengthMs };
    }
    return null;
  }, [gameDetail.data?.substitutionPolicy?.mode, gameState, regulationEnded, pendingExtra, nextPeriodNumber, currentPeriod, ops.clockOffsetMs, penaltyPeriodLengthMs]);

  // 하프타임이거나 정규 시간이 끝났어도(모든 피리어드 ENDED, 경기는 아직 LIVE) 경기 종료 전에는
  // 빠진 골·카드·파울을 넣을 수 있어야 한다(2026-11-18 사용자 확정). 사건은 방금 끝난 피리어드
  // (하프타임이면 직전 피리어드, 정규 시간 종료면 마지막 피리어드)에 붙고, 시각은 그 피리어드의
  // 정규 시간 끝으로 굳힌다(설정 길이와 실제로 뛴 시간 중 짧은 쪽). 서버도 같은 상한을 검사한다
  // (`assertEventReferences`의 PERIOD_ALREADY_ENDED 예외).
  const breakEndCapture = useMemo(() => {
    const periods = gameDetail.data?.periods ?? [];
    let target: (typeof periods)[number] | undefined;
    if (regulationEnded) {
      target = periods.filter((period) => period.state === 'ENDED').sort((a, b) => b.number - a.number)[0];
    } else if (halftimePeriod !== null) {
      target = periods.find((period) => period.number === halftimePeriod.number - 1 && period.state === 'ENDED');
    }
    if (target === undefined) return null;
    const configuredMinutes = gameDetail.data?.periodDurations?.[target.number - 1]?.durationMinutes ?? null;
    const playedMs = target.startedAt !== null && target.endedAt !== null
      ? Math.max(0, new Date(target.endedAt).getTime() - new Date(target.startedAt).getTime() - Math.max(0, target.pausedTotalMs))
      : null;
    const clockMs = configuredMinutes !== null
      ? Math.min(configuredMinutes * 60_000, playedMs ?? Number.POSITIVE_INFINITY)
      : playedMs;
    return clockMs === null ? null : { period: target.number, clockMs };
  }, [regulationEnded, halftimePeriod, gameDetail.data?.periods, gameDetail.data?.periodDurations]);

  const [expiredPeriodId, setExpiredPeriodId] = useState<string | null>(null);
  const [periodExpiryError, setPeriodExpiryError] = useState<string | null>(null);
  const [periodExpiryPending, setPeriodExpiryPending] = useState(false);
  const [periodExpiryRetry, setPeriodExpiryRetry] = useState(0);
  const currentPeriodId = currentPeriod?.id ?? null;
  const periodExpired = !gameDetailBehind && gameState === 'LIVE' && currentPeriodId !== null && currentPeriodId === expiredPeriodId;
  // 축구는 정규 시간이 지나도 자동으로 끝나지 않는다 — 종료 버튼만 강조하고, 서버 종료를 기다리지 않는다.
  const stoppageTime = gameDetail.data?.stoppageTime === true;
  const periodAutoEnds = periodExpired && !stoppageTime;
  const periodRefreshNeeded = periodAutoEnds || gameDetailBehind;
  const handlePeriodExpiryChange = useCallback((expired: boolean) => {
    setExpiredPeriodId(expired ? currentPeriodId : null);
  }, [currentPeriodId]);
  const applyCommandResult = ops.applyCommandResult;
  const detailGameId = gameDetail.data?.id;
  const detailState = gameDetail.data?.state;
  const detailVersion = gameDetail.data?.version;
  const snapshotVersion = ops.gameSnapshot?.version;
  useLayoutEffect(() => {
    if (gameId === null || detailGameId !== gameId || detailState === undefined || detailVersion === undefined || detailVersion <= (snapshotVersion ?? 0)) return;
    // 일반 상세가 worker의 더 최신 전환을 먼저 알릴 수 있어요. 같은 경기의
    // 상태·버전을 함께 수락하고, 같은 배치의 최신 소켓 버전은 훅이 보호해요.
    applyCommandResult({ state: detailState, version: detailVersion });
  }, [gameId, detailGameId, detailState, detailVersion, snapshotVersion, applyCommandResult]);
  const periodReadGenerationRef = useRef(0);
  const periodStartedAt = currentPeriod?.startedAt;
  const periodPausedAt = currentPeriod?.pausedAt;
  const periodPausedTotalMs = currentPeriod?.pausedTotalMs;
  useLayoutEffect(() => {
    periodReadGenerationRef.current += 1;
    return () => { periodReadGenerationRef.current += 1; };
  }, [gameId, myUserId, currentPeriodId, periodStartedAt, periodPausedAt, periodPausedTotalMs, gameState]);

  useEffect(() => {
    setPeriodExpiryError(null);
    setPeriodExpiryPending(false);
    if (!periodRefreshNeeded || gameId === null) return;
    let active = true;
    let inFlight = false;
    let controller: AbortController | null = null;
    const generation = periodReadGenerationRef.current;
    const ownsRead = () => active && generation === periodReadGenerationRef.current;
    // 기간 본문은 소켓 스냅숏에 없으므로 만료 또는 버전 지연 동안 상세를 읽는다.
    // refetch는 반환 전에 캐시를 쓰므로, 직접 조회한 뒤 동기 수락을 거쳐 공개한다.
    // 다른 metadata 조회가 소켓보다 오래된 기간을 덮어도 최신 상세를 다시 확인한다.
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      const abort = new AbortController();
      controller = abort;
      const timeout = setTimeout(() => abort.abort(), COMMAND_RESPONSE_TIMEOUT_MS);
      setPeriodExpiryPending(true);
      try {
        const result = await v1Api<GameDetail>(`/games/${gameId}`, { method: 'GET', signal: abort.signal });
        if (!ownsRead() || abort.signal.aborted || result.id !== gameId) return;
        const key = v1Keys.game(gameId);
        const cached = queryClient.getQueryData<GameDetail>(key);
        if (result.version < (cached?.version ?? 0) || !applyCommandResult(result)) return;
        queryClient.setQueryData<GameDetail>(key, (current) =>
          result.version < (current?.version ?? 0) ? undefined : result,
        );
        setPeriodExpiryError(null);
      } catch (error) {
        if (ownsRead()) {
          setPeriodExpiryError(abort.signal.aborted
            ? '서버 상태 확인이 늦어지고 있어요. 다시 확인해 주세요.'
            : describeError(error, '기간 종료 상태를 불러오지 못했어요. 다시 확인해 주세요.'));
        }
      } finally {
        clearTimeout(timeout);
        inFlight = false;
        if (ownsRead()) setPeriodExpiryPending(false);
      }
    };
    void refresh();
    const interval = setInterval(() => void refresh(), 5_000);
    return () => {
      active = false;
      clearInterval(interval);
      controller?.abort();
    };
  }, [periodRefreshNeeded, currentPeriodId, periodStartedAt, periodPausedAt, periodPausedTotalMs, gameState, gameId, myUserId, queryClient, applyCommandResult, periodExpiryRetry, v1Api, describeError]);

  const commandsForState: readonly GameCommandName[] = useMemo(() => {
    // 이슈 #375 — 하프타임은 gameState==='LIVE'인 채로 지속되는 실제 상태라
    // (요건 3 테스트: "LIVE 중에는 보이지 않는다"의 반례가 되지 않도록)
    // gameState 스위치보다 먼저 갈라야 한다. `pause`는 이 구간에서
    // 뜻이 없어(멈출 LIVE 피리어드가 없다) 뺀다 — 백엔드도 같은 이유로
    // 거부한다(games.service.ts executeCommand의 PERIOD_NOT_STARTED 가드).
    if (gameState === 'LIVE' && halftimePeriod !== null) {
      return ['start-period', 'revert-period', 'end'];
    }
    // 종료 흐름 개편(사용자 결정 2) — 정규 시간이 끝난 중간 단계에서는
    // 남은 동작이 "경기 종료"(또는 결선 무승부면 그 자리를 대신하는
    // 승부차기 입력)뿐이다. 되돌릴 피리어드 전환이 없으므로
    // `revert-period`도 넣지 않는다(백엔드가 PERIOD_REVERT_NOT_AVAILABLE로
    // 거부한다 — 누를 수 없는 버튼을 만들지 않는다).
    if (gameState === 'LIVE' && extraTimeStartable) {
      return ['start-period', 'end'];
    }
    if (gameState === 'LIVE' && regulationEnded) {
      return ['end'];
    }
    switch (gameState) {
      case 'SCHEDULED':
        return ['start'];
      case 'LIVE':
        // 다음 걸음은 마지막 피리어드에서도 `end-period`(=“후반 종료”)다 — 승부차기를 넣을
        // 자리가 그 뒤에 있다. `end`는 주 조작이 아니라 ⋯ 시트의 조기 종료로만 나가므로
        // 피리어드와 무관하게 넣는다(후반에만 빠지면 조기 종료·몰수가 일시 중지를 거쳐야 보였다).
        return ['pause', 'end-period', 'end'];
      case 'PAUSED':
        // 일시 중지 중의 `end`는 정상 종료 흐름이 아니라 "경기를 더 진행할
        // 수 없어 중단한다"는 예외 경로다(부상·기상 등). 정상 흐름을 3단계로
        // 쪼갠 뒤에도 이 탈출구는 남긴다 — 다만 결선 무승부라면 아래
        // `endBlockedReason`이 막고 사유를 알려준다(그대로 종료하면 브래킷
        // 진출자를 정할 수 없다).
        return ['resume', 'end'];
      default:
        return [];
    }
  }, [gameState, halftimePeriod, regulationEnded, extraTimeStartable]);
  const availableCommands = !leaseRequired
    ? commandsForState.filter((command) => command !== 'end')
    : commandsForState;

  /** 풋살 — 카드를 기록할 때 팀 파울에 넣을지 묻고, "고치기"에서 바꿀 수 있다. */
  const cardTeamFoulChoice = gameDetail.data?.cardTeamFoulChoice === true;
  const teamFoulsTracked = gameDetail.data?.teamFoulsTracked !== false;
  // 풋살 연장은 후반 팀 파울을 이어 센다 — 화면·카드 질문·고치기가 같은 첫 피리어드를 쓴다.
  const foulFromPeriod = (period: number) => teamFoulFromPeriod(period, periodCount, cardTeamFoulChoice);
  const foulPeriod = periodForDisplay?.number ?? 1;
  const foulFrom = foulFromPeriod(foulPeriod);
  const foulCounts = useMemo(
    () => deriveFoulCounts(ops.liveEvents, foulPeriod, foulFrom),
    [ops.liveEvents, foulPeriod, foulFrom],
  );

  // 선수 교체: "지금 피치 위" 는 저장된 컬럼이 아니라 started + 확정 SUBSTITUTION
  // 이벤트를 접은 파생값이다(요건 3) — ActionTargetPicker의 1단계(나갈 선수)/
  // 2단계(들어올 선수) 필터와 빠른 교체 모드 양쪽이 이 하나의 계산을 공유한다.
  const allParticipants = useMemo(
    () => (lineupsQuery.data ?? []).flatMap((lineup) => lineup.participants),
    [lineupsQuery.data],
  );
  const onPitchParticipantIds = useMemo(
    () => deriveOnPitchParticipantIds(allParticipants, ops.liveEvents),
    [allParticipants, ops.liveEvents],
  );
  // 퇴장한 선수 → 레드카드 시각. 선수 목록의 "퇴장" 칩, 기록 전 재확인 문구("후반 8:12에 퇴장"),
  // 어시스트가 퇴장 전 골인지 가르는 데 같이 쓴다.
  const sentOffRedCards = useMemo(
    () => deriveSentOffRedCards(ops.liveEvents, ops.queue.items),
    [ops.liveEvents, ops.queue.items],
  );
  const sentOffParticipantIds = useMemo(() => new Set(sentOffRedCards.keys()), [sentOffRedCards]);
  // 교체를 적은 팀(취소한 것은 빼고)은 선발이 잠긴다 — 서버도 팀별로 막는다.
  const substitutionLockedSideIds = useMemo(() => {
    const reversed = new Set(ops.liveEvents.map((event) => event.reversesEventId));
    return new Set(ops.liveEvents.flatMap((event) =>
      event.type === 'SUBSTITUTION' && !reversed.has(event.id) && event.sideId ? [event.sideId] : []));
  }, [ops.liveEvents]);

  // 쓴 교체 기회의 시점들 — 서버 `substitutionWindowKeys` 와 같은 계산이다.
  const substitutionWindowsBySideId = useMemo(() => {
    const halftimeFree = gameDetail.data?.substitutionPolicy?.halftimeSubstitutionFree === true;
    const reversed = new Set(ops.liveEvents.map((event) => event.reversesEventId));
    const bySide: Record<string, Set<string>> = {};
    for (const event of ops.liveEvents) {
      if (event.type !== 'SUBSTITUTION' || reversed.has(event.id) || !event.sideId) continue;
      if (halftimeFree && event.payload.duringBreak === true) continue;
      (bySide[event.sideId] ??= new Set()).add(`${event.period}:${event.clockMs}`);
    }
    return bySide;
  }, [gameDetail.data?.substitutionPolicy?.halftimeSubstitutionFree, ops.liveEvents]);

  const substitutionUsedBySideId = useMemo(() => {
    const bySide: Record<string, number> = {};
    for (const side of gameDetail.data?.sides ?? []) {
      bySide[side.id] = countActiveSubstitutions(side.id, ops.liveEvents);
    }
    return bySide;
  }, [gameDetail.data?.sides, ops.liveEvents]);
  const substitutedParticipantIds = useMemo(
    () => gameDetail.data?.substitutionPolicy?.mode === 'limited'
      ? deriveSubstitutedParticipantIds(ops.liveEvents)
      : new Set<string>(),
    [gameDetail.data?.substitutionPolicy?.mode, ops.liveEvents],
  );



  /* 종료된 경기의 확정 결과 — 승부차기는 골 이벤트가 아니라 `end` 커맨드의
   * `payload.penalties`로 결과 리비전에 저장된다. 그래서 위 `scoreBySideId`(이벤트
   * 파생)로는 절대 복원되지 않는다: 승부차기를 입력하고 종료하면 패널이 닫히면서
   * 방금 기록한 값이 이 화면에서 완전히 사라졌다(알파 실측 — 서버에는 남아 있었다).
   *
   * 경기가 끝난 뒤에만 조회한다(그 전에는 결과 리비전 자체가 없다). 조회 권한은
   * 이 콘솔을 여는 것과 같은 `read` 권한이라 필드 담당자도 그대로 통과한다. */
  const gameEnded = gameState === 'ENDED';

  const confirmedResultScore = useMemo(() => {
    if (!gameEnded) return null;
    const revisions = resultRevisions ?? [];
    if (revisions.length === 0) return null;
    // 확정본이 있으면 그걸 따른다 — 정정으로 점수가 바뀐 경기에서 "가장 최신 리비전"은
    // 아직 확정 전 초안일 수 있고, 그 초안을 결과로 보여주면 화면이 공식 결과와
    // 어긋난다. 확정 전(운영 콘솔로 막 종료한 직후)에는 확정본이 아직 없으므로
    // 최신 리비전(서버 정렬: revision 내림차순)을 쓴다.
    //
    // 확정본 id 를 목록에서 못 찾으면 아무것도 보여주지 않는다(최신으로 폴백하지
    // 않는다). `GET /games/:id/result-revisions` 는 그 경기의 리비전을 페이지네이션
    // 없이 전부 돌려주고 `currentOfficialRevisionId` 는 같은 경기의 리비전만 가리키므로
    // 정상 경로에서는 못 찾을 수 없다 — 못 찾았다는 건 데이터가 어긋났다는 뜻이고,
    // 그 상태에서 초안일 수도 있는 다른 리비전의 승부차기 점수를 "결과"로 그리면
    // 화면이 공식 결과와 다른 값을 단언하게 된다. 결과 표시에서 그건 빈 칸보다 나쁘다.
    const officialId = gameDetail.data?.currentOfficialRevisionId ?? null;
    const chosen = officialId ? revisions.find((revision) => revision.id === officialId) : revisions[0];
    return readGameResultScore(chosen?.score);
  }, [gameEnded, resultRevisions, gameDetail.data?.currentOfficialRevisionId]);
  const confirmedPenalties = confirmedResultScore?.penalties ?? null;

  // 점수 카드의 스코어. 경기 중에는 기록에서 센 값이고, 끝난 뒤 결과를 고치면 기록은 그대로라
  // 결과 리비전이 있으면 그 점수를 따른다.
  const headerScoreBySideId = useMemo(() => {
    if (confirmedResultScore === null) return scoreBySideId;
    return new Map(
      (gameDetail.data?.sides ?? []).map((side) => [
        side.id,
        side.sideKey === 'HOME' ? confirmedResultScore.home : confirmedResultScore.away,
      ]),
    );
  }, [confirmedResultScore, gameDetail.data?.sides, scoreBySideId]);

  /**
   * F66 fix: 결과가 실제로 OFFICIAL(확정)까지 갔는지 — 게임이 끝났다고 곧바로
   * 확정된 건 아니다(검토·승인 단계가 남아 있을 수 있다). 위 `confirmedPenalties`와
   * 같은 재료(currentOfficialRevisionId + 그 리비전의 실제 state)를 쓴다. `RecordedEventList`가
   * 이 값을 받아 되돌리기 버튼을 감춘다 — 서버(games.service.ts reverseEvent)도 확정 후엔
   * 409 RESULT_ALREADY_OFFICIAL로 거부하므로, 눌러 보고서야 아는 대신 미리 감춘다.
   */
  const resultOfficialized = useMemo(() => {
    if (!gameEnded) return false;
    const officialId = gameDetail.data?.currentOfficialRevisionId ?? null;
    if (officialId === null) return false;
    const revisions = resultRevisions ?? [];
    return revisions.some((revision) => revision.id === officialId && revision.state === 'OFFICIAL');
  }, [gameEnded, gameDetail.data?.currentOfficialRevisionId, resultRevisions]);

  /* 확정된 승부차기의 선축 사이드. 저장값은 `sideKey`(`'HOME'|'AWAY'`)이므로 여기서
     사이드 목록과 맞춰 실제 팀으로 되돌린다. 선축이 없던 시절에 저장된 경기(그리고 중첩
     백필 형태)는 `null` — 모르는 것을 지어내지 않고 표시 자체를 생략한다. */
  const confirmedFirstKicker = useMemo(() => {
    const sideKey = confirmedPenalties?.firstKickSideKey;
    if (sideKey === undefined) return null;
    return (gameDetail.data?.sides ?? []).find((side) => side.sideKey === sideKey) ?? null;
  }, [confirmedPenalties, gameDetail.data?.sides]);

  // 과제 2 — 승부차기 시작 버튼 노출 조건. `regulationEnded`(설정된 피리어드가 모두 ENDED +
  // 게임은 여전히 LIVE)일 때만 열린다 — 뛰는 중에는 승부차기 입력이 열리지 않는다.
  // 연장은 별도 피리어드 타입이 아니라 `periodDurations[i].extraTime` 로 구분되는 설정된
  // 피리어드이므로, 연장이 있는 경기는 그 연장 피리어드까지 끝나야 `regulationEnded` 다.
  //
  // The host adapter supplies this capability from the server's fixture classification.
  // The shared console only decides whether the two sides are tied at regulation end.

  const penaltyShootoutEligible = penaltyShootoutTied && regulationEnded && !extraTimeStartable;
  /** 지금 뛰는 구간이 마지막 정규 구간이고 다음이 연장인가 — 이 종료는 되돌릴 수 없다. */
  const entersExtraTime =
    currentPeriod !== null &&
    gameDetail.data?.periodDurations?.[currentPeriod.number]?.extraTime === true &&
    gameDetail.data.periodDurations[currentPeriod.number - 1]?.extraTime !== true;

  // 요구사항 4 — 결선 무승부인데 승부차기가 비어 있으면 경기 종료를 막는다.
  // 예전엔 그대로 보냈고, 서버도 받아 리비전을 SUBMITTED로 저장한 뒤
  // 브래킷 프로젝션이 `BRACKET_RESULT_DRAW_UNSUPPORTED`로 6회 재시도하다
  // outbox 잡이 조용히 POISONED가 됐다(운영자에게는 "종료 성공"으로 보인다).
  // 백엔드도 같은 조건을 409 `TOURNAMENT_PENALTY_REQUIRED`로 막지만
  // (`GamesService.applyPenalties`), 여기서 먼저 눌리지 않게 해 왕복 자체를
  // 없앤다. `penaltyShootoutEligible`인 상태에서는 애초에 "경기 종료" 대신
  // "승부차기 시작"이 렌더되므로 막을 것이 없다 — 남는 건 하프타임·일시
  // 중지처럼 아직 정규 시간이 안 끝난 예외 종료 경로다.
  const endBlockedReason: string | null =
    penaltyShootoutTied && !penaltyShootoutEligible
      ? '결선 경기는 무승부로 끝낼 수 없어요. 남은 경기 시간을 마친 뒤 승부차기 결과를 입력해 주세요.'
      : null;

  // 킥별 기록은 서버에 남지 않는다(옵션 B — `@/lib/penalty-shootout.ts` doc
  // 참고). `null` = 패널이 닫혀 있음, 빈 배열 `[]` = 패널이 열려 있고 아직
  // 킥이 없음 — 이 하나의 상태로 "열림 여부"와 "킥 목록"을 함께 표현해 별도
  // boolean을 두지 않는다.
  const [penaltyKicks, setPenaltyKicks] = useState<PenaltyKick[] | null>(null);
  // 선축(동전 던지기 결과). 킥 목록과 달리 이 값은 **서버에 남는다** —
  // `end` 커맨드의 `payload.penalties.firstKickSideKey`로 실려 리비전에 저장된다.
  // 패널이 닫혀 있는 동안에는 의미가 없으므로 패널을 열 때마다 초기화한다.
  const [firstKickSideId, setFirstKickSideId] = useState<string | null>(null);
  // 이 대회의 종료 판정 정책. 서버가 pinned config에서 해석해 내려준다. 응답에 없으면
  // (구버전 배포·캐시된 쿼리) FIFA 정규로 읽는다 — 이전 동작보다 엄격한 쪽이라 안전한
  // 폴백이다(`GameDetail.penaltyShootoutPolicy` doc 참고).
  // useMemo인 이유: 매 렌더 새 객체를 만들면 이 값을 dep으로 쓰는 콜백
  // (`handleFinishPenaltyShootout`)이 매번 새로 만들어진다.
  const penaltyEarlyStop = gameDetail.data?.penaltyShootoutPolicy?.earlyStop ?? true;
  const penaltyInitialKicks = gameDetail.data?.penaltyShootoutPolicy?.initialKicks;
  const penaltyPolicy = useMemo(
    () => ({ earlyStop: penaltyEarlyStop, initialKicks: penaltyInitialKicks }),
    [penaltyEarlyStop, penaltyInitialKicks],
  );


  // 다른 기기가 기록 중이면 콘솔은 보기 모드로 열린다. 가져오기는 확인을 거친 이 경로뿐이다.
  const takeoverHandoff = leaseRequired && ops.takeover.status === 'denied' && TAKEOVER_HANDOFF_CODES.has(ops.takeover.code) ? ops.takeover : null;
  const takeOverFromHolder = useCallback(async () => {
    const holder = takeoverHandoff?.holderName;
    const ok = await confirm({
      title: '이 기기에서 기록할까요?',
      message: `${holder ? `${holder}님의` : '다른'} 기기는 보기만 할 수 있게 돼요. 같은 경기를 두 곳에서 기록하지 않도록 먼저 확인해 주세요.`,
      confirmLabel: '이 기기에서 기록하기',
    });
    if (ok) ops.requestTakeover({ force: true });
  }, [confirm, ops, takeoverHandoff?.holderName]);

  // 기록 시각이 수상한지(경기 시간의 보통 길이를 크게 넘는지)만 계산한다 — 확인은 `handleCommit` 이 띄운다.
  // 경기 시간 길이를 못 읽었으면 판단 근거가 없으므로 경고 없이 통과시킨다.
  const clockWarningMinutes = useCallback(
    (clockMs: number): number | null => {
      if (currentPeriodDurationMinutes === null || !isClockSuspicious(clockMs, currentPeriodDurationMinutes)) {
        return null;
      }
      return currentPeriodDurationMinutes;
    },
    [currentPeriodDurationMinutes],
  );

  // 되돌리기와 기록 전송은 둘 다 지금 버전을 싣는다. 같은 버전으로 겹치면 서버가 한쪽을 거절하므로
  // 되돌리기는 큐가 빈 뒤에 보내고, 새 기록은 서버에 가 있는 되돌리기가 끝난 뒤에 큐에 넣는다.
  const reverseInFlightRef = useRef<Promise<void> | null>(null);
  const handleSelectAction = useCallback(
    (button: (typeof ACTION_BUTTONS)[number]) => {
      if (commandBlocked || reverseInFlightRef.current !== null) return;
      // 뛰는 경기 시간이 없으면 기록 시각을 고정할 서버 기준이 없다 — 쉬는 구간에 허용된 기록만 직전 구간 끝 시각으로 받는다.
      if (currentPeriod === null && breakEndCapture !== null && isBreakRecordableAction(button.type, halftimePeriod !== null || extraTimeStartable)) {
        setPendingAction({
          actionType: button.type,
          actionLabel: button.label,
          cardColor: button.cardColor,
          allowTeamOnly: button.allowTeamOnly,
          frozen: {
            period: breakEndCapture.period,
            clockMs: breakEndCapture.clockMs,
            occurredAt: new Date(serverAlignedNowMs(Date.now(), ops.clockOffsetMs)).toISOString(),
          },
          duringBreak: halftimePeriod !== null || extraTimeStartable,
        });
        return;
      }
      if (currentPeriod === null || currentPeriod.startedAt === null) return;
      const periodStartedAtMs = new Date(currentPeriod.startedAt).getTime();
      // 액션 우선 리오더의 핵심: 여기서 얼린다 — "누구"를 고르는 다음 화면이
      // 아무리 오래 열려 있어도 이 값은 다시 계산되지 않는다.
      const frozen = freezeCapture({
        clientNowMs: Date.now(),
        offsetMs: ops.clockOffsetMs,
        period: currentPeriod.number,
        periodStartedAtMs,
        pausedTotalMs: currentPeriod.pausedTotalMs,
        pausedAtMs: currentPeriod.pausedAt === null ? null : new Date(currentPeriod.pausedAt).getTime(),
      });
      setPendingAction({
        actionType: button.type,
        actionLabel: button.label,
        cardColor: button.cardColor,
        allowTeamOnly: button.allowTeamOnly,
        frozen,
      });
    },
    [commandBlocked, ops.clockOffsetMs, currentPeriod, breakEndCapture, halftimePeriod, extraTimeStartable],
  );

  const { toasts, showToast, dismiss, pause, resume } = useEventToast();

  // 쉬는 시간은 하프타임이 되면 스스로 시작한다. 범위는 `gameDetailBehind` 로 가리지 않은 원본 상세에서 읽는다 —
  // 하프타임에 늦은 기록을 넣으면 상세가 잠깐 뒤처지는데, 그때 범위가 사라지면 타이머가 처음부터 다시 돈다.
  const restHalftimePeriodId =
    gameState === 'LIVE'
      ? ((gameDetail.data?.periods ?? []).find((period) => period.state === 'HALFTIME')?.id ?? null)
      : null;
  const restHalftimeScope = restHalftimePeriodId === null ? null : `${HALFTIME_REST_SCOPE_PREFIX}${restHalftimePeriodId}`;
  const rest = useRestTimer({
    // 경기 정보를 읽는 동안에는 열쇠를 주지 않는다 — 범위를 아직 몰라 저장된 하프타임 타이머를 지워 버린다.
    storageKey: gameId !== null && gameDetail.data !== undefined ? `teameet.v1.restTimer:${gameId}` : null,
    autoStart: restHalftimeScope === null ? null : { scope: restHalftimeScope },
  });
  const restKind = rest.state.kind;
  const endRest = rest.end;
  const previousRestKindRef = useRef(restKind);
  useEffect(() => {
    const previous = previousRestKindRef.current;
    previousRestKindRef.current = restKind;
    // 하프타임 카드와 열린 시트는 스스로 알린다. 경기 중에 닫아 둔 타이머가 끝났을 때만 토스트로 알린다.
    if (previous !== 'running' || restKind !== 'finished' || restHalftimeScope !== null || restSheetOpen) return;
    showToast('쉬는 시간이 끝났어요');
    endRest();
  }, [restKind, restHalftimeScope, restSheetOpen, showToast, endRest]);
  const [assistTarget, setAssistTarget] = useState<{ event: GameEventRecord } | null>(null);
  // MD-QA #187: "수정" 시트의 대상. 시각 정정과 기록 취소를 한 시트에서 고른다.
  const [editTarget, setEditTarget] = useState<GameEventRecord | null>(null);
  // 경고 누적 퇴장 합친 줄의 수정이면 `editTarget` 은 레드이고 여기에 함께 옮길 두 번째 옐로가 들어 있다(아니면 빈 배열).
  const [editLinked, setEditLinked] = useState<readonly GameEventRecord[]>([]);

  // 토스트의 되돌리기는 토스트를 띄운 렌더의 클로저로 남는다 — 누르는 순간의 기록 목록을 ref 로 읽는다.
  const liveEventsRef = useRef(ops.liveEvents);
  useEffect(() => {
    liveEventsRef.current = ops.liveEvents;
  }, [ops.liveEvents]);
  // 확인 시트를 기다리는 사이 버전이 올라가므로, 그 뒤의 큐 적재는 최신 `ops`로 한다.
  // 큐 항목마다 적재 시점의 gameSnapshot.version 이 expectedVersion 으로 박히므로,
  // 앞 이벤트가 확정되기 전에 뒤 이벤트를 적재하면 서버가 VERSION_CONFLICT 로 거절한다.
  const opsRef = useRef(ops);
  const queueIdleWaitersRef = useRef<Array<() => void>>([]);
  // 커밋과 함께 맞춘다 — 토스트가 뜬 직후의 누름이 방금 넣은 기록을 큐에서 못 보면 서버에 없는 기록으로 넘겨짚는다.
  useLayoutEffect(() => {
    opsRef.current = ops;
  }, [ops]);
  useEffect(() => {
    if (hasPendingWork(ops.queue)) return;
    const waiters = queueIdleWaitersRef.current;
    queueIdleWaitersRef.current = [];
    waiters.forEach((release) => release());
  }, [ops]);
  const waitForQueueIdle = useCallback(
    () =>
      hasPendingWork(opsRef.current.queue)
        ? new Promise<void>((resolve) => queueIdleWaitersRef.current.push(resolve))
        : Promise.resolve(),
    [],
  );
  // 방금 적재한 이벤트가 서버에 확정(acked)됐는지, 실패(failed)했는지. 큐에서 사라지면(재수화 등) 확정을 알 수 없어 실패로 본다.
  const eventSettledWaitersRef = useRef<Array<() => void>>([]);
  useEffect(() => {
    const waiters = eventSettledWaitersRef.current;
    eventSettledWaitersRef.current = [];
    waiters.forEach((check) => check());
  }, [ops]);
  const waitForEventSettled = useCallback(
    (clientEventId: string) =>
      new Promise<'acked' | 'failed'>((resolve) => {
        let seen = false;
        const check = () => {
          const item = opsRef.current.queue.items.find((candidate) => candidate.clientEventId === clientEventId);
          // 방금 적재한 항목은 다음 렌더 전까지 큐에 보이지 않는다 — 한 번 본 뒤에 사라진 것만 실패다.
          if (item) seen = true;
          if (item?.status === 'failed' || (!item && seen)) resolve('failed');
          else if (item?.status === 'acked') resolve('acked');
          else eventSettledWaitersRef.current.push(check);
        };
        check();
      }),
    [],
  );

  // 방금 적재한 기록이 서버 기록 목록에 나타날 때까지 기다린다(확정 직후 목록 반영까지의 틈).
  const waitForRecordedEvent = useCallback(
    (clientEventId: string, timeoutMs: number) =>
      new Promise<GameEventRecord | null>((resolve) => {
        let done = false;
        const timer = setTimeout(() => {
          done = true;
          resolve(null);
        }, timeoutMs);
        const check = () => {
          if (done) return;
          const event = opsRef.current.liveEvents.find((candidate) => candidate.clientEventId === clientEventId);
          if (event === undefined) {
            eventSettledWaitersRef.current.push(check);
            return;
          }
          done = true;
          clearTimeout(timer);
          resolve(event);
        };
        check();
      }),
    [],
  );

  const commandBlockedRef = useRef(commandBlocked);
  useLayoutEffect(() => {
    commandBlockedRef.current = commandBlocked;
  }, [commandBlocked]);
  // 토스트가 사라지는 동안 버튼이 잠깐 남아 두 번 눌릴 수 있다 — 같은 기록을 두 번 되돌리지 않는다.
  const undoStartedRef = useRef(new Set<string>());
  // `sending` 은 되돌리기 요청이 서버에 가 있는 동안이다 — 그동안만 기록 격자를 막고, 다른 전송을 기다리는 동안에는 막지 않는다.
  const [undoActivity, setUndoActivity] = useState({ running: 0, sending: 0 });
  const undoPhase = undoActivity.sending > 0 ? 'sending' : undoActivity.running > 0 ? 'waiting' : null;
  // 선수 시트를 열어 둔 채 되돌리기가 시작되면 격자를 막아도 이 길로 기록이 들어온다 — 기다린다고 알린다.
  const waitForReverseInFlight = useCallback(async () => {
    if (reverseInFlightRef.current !== null) showToast('되돌리기를 마치면 바로 기록할게요.');
    while (reverseInFlightRef.current !== null) await reverseInFlightRef.current;
  }, [showToast]);

  // 서버 기록 목록을 직접 읽어 이 기록이 저장됐는지 확인한다. 읽지 못하면 없다고 단정하지 않는다(`unknown`).
  const lookUpRecordedEvent = useCallback(
    async (clientEventId: string): Promise<RecordedEventLookup> => {
      if (!gameId) return { kind: 'unknown' };
      const abort = new AbortController();
      const abortTimer = setTimeout(() => abort.abort(), COMMAND_RESPONSE_TIMEOUT_MS);
      try {
        const page = await v1Api<{ events?: readonly GameEventRecord[]; version?: number; state?: GameState }>(
          `/games/${gameId}/events`,
          { method: 'GET', signal: abort.signal },
        );
        if (!Array.isArray(page.events)) return { kind: 'unknown' };
        // 이 기기가 놓친 커밋만큼 버전을 맞춘다 — 옛 버전으로 되돌리기를 보내면 서버가 거절한다.
        if (typeof page.version === 'number' && page.state !== undefined) {
          opsRef.current.applyCommandResult({ state: page.state, version: page.version });
        }
        const event = page.events.find((candidate) => candidate.clientEventId === clientEventId);
        if (event === undefined) return { kind: 'absent' };
        return { kind: 'found', event, reversed: page.events.some((candidate) => candidate.reversesEventId === event.id) };
      } catch {
        return { kind: 'unknown' };
      } finally {
        clearTimeout(abortTimer);
      }
    },
    [gameId, v1Api],
  );

  // 되돌릴 기록의 실제 상태를 정한다: 화면 목록 → (전송 중이면 끝날 때까지) → 서버 목록 순서로 본다.
  // 큐가 「전송 실패」로 표시한 기록도 응답만 잃었을 뿐 서버에는 저장됐을 수 있어, 실패 표시만으로 없다고 하지 않는다.
  const resolveRecordedEvent = useCallback(
    async (clientEventId: string, limit: UndoWaitLimit): Promise<RecordedEventLookup> => {
      const inList = (): RecordedEventLookup | null => {
        const events = opsRef.current.liveEvents;
        const event = events.find((candidate) => candidate.clientEventId === clientEventId);
        return event === undefined
          ? null
          : { kind: 'found', event, reversed: events.some((candidate) => candidate.reversesEventId === event.id) };
      };
      const statusInQueue = () =>
        opsRef.current.queue.items.find((item) => item.clientEventId === clientEventId)?.status ?? null;
      const listed = inList();
      if (listed !== null) return listed;
      const status = statusInQueue();
      if (status === 'queued' || status === 'sending') {
        showToast('기록을 보내는 중이에요. 서버에 닿으면 되돌릴게요.');
        if (!(await limit.wait(waitForEventSettled(clientEventId)))) return { kind: 'expired' };
      }
      // 확정 응답과 목록 반영 사이의 틈은 잠깐 기다린다.
      if (statusInQueue() === 'acked') await waitForRecordedEvent(clientEventId, 3_000);
      return inList() ?? lookUpRecordedEvent(clientEventId);
    },
    [showToast, waitForEventSettled, waitForRecordedEvent, lookUpRecordedEvent],
  );

  /**
   * 방금 한 기록을 되돌린다. 여러 건이면 뒤에서부터 — 레드를 먼저 되돌려야 도중에 멈춰도 근거 없는 레드가 남지 않는다.
   * 서버가 없다고 확인한 기록·이미 취소한 기록은 되돌렸다고 말하지 않는다.
   */
  const undoRecord = useCallback(
    async (clientEventIds: readonly string[], noun: string) => {
      if (clientEventIds.some((id) => undoStartedRef.current.has(id))) return;
      clientEventIds.forEach((id) => undoStartedRef.current.add(id));
      // message 가 null 이면 잠금만 풀고 안내는 싣지 않는다(안내 창이 따로 알리는 게이트 거절).
      const stop = (message: string | null) => {
        // 끝내지 못했으면 잠금을 푼다 — 다시 누르면 이미 취소된 기록은 건너뛰고 남은 것만 보낸다.
        clientEventIds.forEach((id) => undoStartedRef.current.delete(id));
        setRecordError(message === null ? null : { kind: 'undo', message });
      };
      if (commandBlockedRef.current) {
        stop(UNDO_BLOCKED_BY_COMMAND);
        return;
      }
      setRecordError(null);
      setUndoActivity((activity) => ({ ...activity, running: activity.running + 1 }));
      // 첫 요청을 보낼 때부터 이 되돌리기가 끝날 때까지 새 기록을 세워 둔다 — 여러 건을 잇달아 되돌리는 사이에도 끼어들지 않게.
      const records: { release: (() => void) | null } = { release: null };
      const holdRecords = () => {
        if (records.release !== null) return;
        let resolveHeld: () => void = () => undefined;
        const held = new Promise<void>((resolve) => {
          resolveHeld = resolve;
        });
        reverseInFlightRef.current = held;
        setUndoActivity((activity) => ({ ...activity, sending: activity.sending + 1 }));
        records.release = () => {
          if (reverseInFlightRef.current === held) reverseInFlightRef.current = null;
          setUndoActivity((activity) => ({ ...activity, sending: activity.sending - 1 }));
          resolveHeld();
        };
      };
      const stopExpired = () =>
        stop(opsRef.current.connectionStatus === 'connected' ? UNDO_WAIT_EXPIRED : UNDO_WAIT_EXPIRED_OFFLINE);
      try {
        let reversed = 0;
        for (const clientEventId of [...clientEventIds].reverse()) {
          const limit = startUndoWaitLimit();
          let giveUp: ReturnType<typeof setTimeout> | undefined;
          try {
            const found = await resolveRecordedEvent(clientEventId, limit);
            if (found.kind === 'expired') {
              stopExpired();
              return;
            }
            if (found.kind === 'absent') {
              stop('서버에 저장되지 않은 기록이라 되돌릴 것이 없어요. 뒤늦게 기록 목록에 나타나면 「고치기」에서 취소해 주세요.');
              return;
            }
            if (found.kind === 'unknown') {
              stop('전송 결과를 아직 확인하지 못했어요. 기록 목록에 나타나면 「고치기」에서 취소해 주세요.');
              return;
            }
            if (found.reversed) continue;
            const eventId = found.event.id;
            if (hasPendingWork(opsRef.current.queue)) {
              showToast('다른 기록을 보내는 중이에요. 다 보내면 되돌릴게요.');
              if (!(await limit.wait(waitForQueueIdle()))) {
                stopExpired();
                return;
              }
              // 기다리는 사이 다른 길로 취소됐을 수 있다.
              if (opsRef.current.liveEvents.some((candidate) => candidate.reversesEventId === eventId)) continue;
            }
            // 서버 목록을 읽는 데 오래 걸려 한도를 넘겼을 수도 있다.
            if (limit.expired) {
              stopExpired();
              return;
            }
            // 기다리는 사이 진행 요청이 시작됐을 수 있다.
            if (commandBlockedRef.current) {
              stop(UNDO_BLOCKED_BY_COMMAND);
              return;
            }
            holdRecords();
            const request = opsRef.current.reverseEvent({ eventId, reason: `${noun} 기록 되돌리기` });
            // API 요청에는 제한 시간이 없다 — 응답이 끝내 안 오면 기록 버튼을 풀고 결과를 모른다고 알린다.
            const outcome = await Promise.race([
              request.then(() => 'reversed' as const),
              new Promise<'no-response'>((resolve) => {
                giveUp = setTimeout(() => resolve('no-response'), COMMAND_RESPONSE_TIMEOUT_MS);
              }),
            ]);
            if (outcome === 'no-response') {
              stop(UNDO_NO_RESPONSE);
              return;
            }
            reversed += 1;
          } catch (err) {
            // 다른 길로 이미 취소된 기록이다 — 실패가 아니다.
            if (extractErrorCode(err) === 'EVENT_ALREADY_REVERSED') continue;
            stop(isGloballyHandledError(err) ? null : undoFailureMessage(err, describeError));
            return;
          } finally {
            limit.clear();
            clearTimeout(giveUp);
          }
        }
        showToast(reversed > 0 ? '되돌렸어요' : '이미 취소한 기록이에요');
      } finally {
        records.release?.();
        setUndoActivity((activity) => ({ ...activity, running: activity.running - 1 }));
      }
    },
    [showToast, resolveRecordedEvent, waitForQueueIdle, describeError],
  );

  // 기록은 확인 없이 저장하고 5초 되돌리기로 복구한다. 확인을 남기는 예외는 수상한 시계뿐이다
  // (퇴장한 선수·두 번째 옐로 확인은 선택 시트 안에서 끝난다). 옐로 2장이면 언제나 퇴장이라 두 번째 옐로에는 레드를 이어서 적는다.
  const handleCommit = useCallback(
    async (input: EventCaptureCommitInput) => {
      if (commandBlocked) return;
      setPendingAction(null);
      setRecordError(null);
      const sidesNow = gameDetail.data?.sides ?? [];
      const lineupsNow = lineupsQuery.data ?? [];
      const warningMinutes = clockWarningMinutes(input.clockMs);
      if (
        warningMinutes !== null &&
        !(await confirm(clockCheckConfirmCopy(input, sidesNow, lineupsNow, warningMinutes, periodCount, singleExtra)))
      ) {
        return;
      }
      const sendsOff = isSecondYellowWithoutRed(liveEventsRef.current, opsRef.current.queue.items, input);
      // 끊긴 채 적은 기록은 이 기기 큐에만 있다 — 서버 되돌리기를 약속하지 않는다.
      const connected = opsRef.current.connectionStatus === 'connected';
      await waitForReverseInFlight();
      const recordedId = await opsRef.current.submitEvent(input);
      if (recordedId === null) {
        setRecordError({ kind: 'save', message: RECORD_SAVE_FAILED });
        return;
      }
      const recordedIds = [recordedId];
      let noun = recordNounOf(input);
      if (sendsOff) {
        // 서버는 레드 앞에 옐로가 있는지 보지 않는다 — 옐로가 확정되기 전에 레드를 적재하면 옐로가 실패해도
        // 레드만 남고, 옐로를 다시 보내면 기록 순서가 뒤집힌다.
        if (!connected) {
          showToast(recordedToastCopy(input, sidesNow, lineupsNow, SECOND_YELLOW_RED_LABEL).offlineMessage, {
            description: `${teamFoulNote(input)}연결되면 옐로와 레드를 차례로 보내요. 그때까지 이 화면을 닫지 마세요`,
          });
        }
        if ((await waitForEventSettled(recordedId)) !== 'acked') {
          showToast('옐로 기록이 실패했어요. 옐로를 다시 보낸 뒤 레드를 기록해 주세요.');
          return;
        }
        await waitForQueueIdle();
        await waitForReverseInFlight();
        // 기다리는 사이 레드를 따로 기록했으면 두 번 적지 않는다.
        const alreadyRed =
          input.participantId !== undefined && hasRedCard(liveEventsRef.current, opsRef.current.queue.items, input.participantId);
        const redId = alreadyRed ? null : await opsRef.current.submitEvent({ ...input, payload: { card: 'RED' } });
        if (redId !== null) {
          recordedIds.push(redId);
          noun = SECOND_YELLOW_RED_LABEL;
        } else if (!alreadyRed) {
          setRecordError({ kind: 'save', message: RECORD_SAVE_FAILED });
        }
        if (!connected) return;
      }
      const copy = recordedToastCopy(input, sidesNow, lineupsNow, noun);
      if (!connected) {
        showToast(copy.offlineMessage, { description: `${teamFoulNote(input)}연결되면 보내요` });
        return;
      }
      showToast(copy.message, {
        description: `${teamFoulNote(input)}잘못 눌렀으면 5초 안에 되돌려요`,
        action: { label: '되돌리기', onClick: () => void undoRecord(recordedIds, noun) },
      });
    },
    [commandBlocked, showToast, confirm, waitForQueueIdle, waitForEventSettled, waitForReverseInFlight, undoRecord, gameDetail.data?.sides, lineupsQuery.data, clockWarningMinutes, periodCount],
  );

  // 여러 명 교체 — 하나씩 차례로 보낸다(동시에 보내면 버전이 겹친다). 되돌리기는 한 번에 전부.
  const submitBatch = useCallback(
    async (inputs: readonly EventCaptureCommitInput[], noun: string) => {
      if (commandBlocked || inputs.length === 0) return;
      setPendingAction(null);
      setRecordError(null);
      const sidesNow = gameDetail.data?.sides ?? [];
      const lineupsNow = lineupsQuery.data ?? [];
      const first = inputs[0]!;
      const warningMinutes = clockWarningMinutes(first.clockMs);
      if (
        warningMinutes !== null &&
        !(await confirm(clockCheckConfirmCopy(first, sidesNow, lineupsNow, warningMinutes, periodCount, singleExtra)))
      ) {
        return;
      }
      const connected = opsRef.current.connectionStatus === 'connected';
      await waitForReverseInFlight();
      const recordedIds: string[] = [];
      for (const [index, input] of inputs.entries()) {
        const recordedId = await opsRef.current.submitEvent(input);
        if (recordedId === null) {
          setRecordError({ kind: 'save', message: RECORD_SAVE_FAILED });
          break;
        }
        recordedIds.push(recordedId);
        if (connected && index < inputs.length - 1) {
          if ((await waitForEventSettled(recordedId)) !== 'acked') break;
          await waitForQueueIdle();
        }
      }
      if (recordedIds.length === 0) return;
      if (!connected) {
        showToast(`${noun} 기록을 이 기기에 적었어요`, { description: '연결되면 보내요' });
        return;
      }
      showToast(`${noun} 기록을 저장했어요`, {
        description: '잘못 눌렀으면 5초 안에 되돌려요',
        action: { label: '되돌리기', onClick: () => void undoRecord(recordedIds, noun) },
      });
    },
    [commandBlocked, showToast, confirm, waitForQueueIdle, waitForEventSettled, waitForReverseInFlight, undoRecord, gameDetail.data?.sides, lineupsQuery.data, clockWarningMinutes, periodCount],
  );

  // 이슈 #376 — 예전엔 ops.reverseEvent(되돌리기) + ops.submitEvent(재제출) 두 번
  // 왕복했다: 같은 렌더의 ops 클로저를 공유하다 보니 submitEvent가 reverseEvent의
  // 버전 갱신을 반영하지 못한 stale expectedVersion을 큐에 넣어 구조적으로
  // VERSION_CONFLICT가 나거나(운이 나쁠 때가 아니라 매번), 목록엔 원본·CORRECTION·
  // 신규 GOAL 세 행이 남았다. ops.assignAssist 한 번 호출로 원본 GOAL의
  // assistParticipantId만 in-place로 채우므로 그 레이스 자체가 사라진다.
  const attachAssist = useCallback(
    async (event: GameEventRecord, assistParticipantId: string) => {
      if (commandBlocked) return;
      await ops.assignAssist({ eventId: event.id, assistParticipantId });
    },
    [commandBlocked, ops],
  );

  /** 선수 바꾸기와 그 되돌리기. 새 선수가 어시스트였으면 서버가 어시스트를 비우므로, 되돌릴 때 어시스트도 돌려놓는다. */
  const changePlayer = async (event: GameEventRecord, participantId: string) => {
    const change = ops.changeEventPlayer;
    if (change === undefined) return;
    if (commandBlocked) throw new Error('다른 작업을 처리하고 있어요. 잠시 후 다시 시도해 주세요.');
    await change({ eventId: event.id, participantId });
    const previousId = event.participantId;
    const clearedAssistId = event.assistParticipantId === participantId ? participantId : null;
    const undo = async () => {
      if (previousId === null) return;
      try {
        await change({ eventId: event.id, participantId: previousId });
        if (clearedAssistId !== null) await ops.assignAssist({ eventId: event.id, assistParticipantId: clearedAssistId });
        showToast('되돌렸어요');
      } catch (err) {
        if (!isGloballyHandledError(err)) showToast(describeError(err, '되돌리지 못했어요. 기록 목록에서 다시 고쳐 주세요.'));
      }
    };
    showToast('선수를 바꿨어요', {
      tone: 'success',
      description: clearedAssistId === null ? undefined : '이 골의 어시스트는 비워졌어요',
      // 선수 모름으로는 되돌릴 수 없다 — 그때는 되돌리기를 내지 않는다.
      action: previousId === null ? undefined : { label: '되돌리기', onClick: () => void undo() },
    });
  };

  /** 카드의 팀 파울 여부 바꾸기와 그 되돌리기. 고른 적 없던 카드는 팀 파울로 세던 기록이라 되돌리면 "넣기"가 된다. */
  const changeTeamFoul = async (event: GameEventRecord, teamFoul: boolean) => {
    const change = ops.changeCardTeamFoul;
    if (change === undefined) return;
    if (commandBlocked) throw new Error('다른 작업을 처리하고 있어요. 잠시 후 다시 시도해 주세요.');
    await change({ eventId: event.id, teamFoul });
    const undo = async () => {
      try {
        await change({ eventId: event.id, teamFoul: !teamFoul });
        showToast('되돌렸어요');
      } catch (err) {
        if (!isGloballyHandledError(err)) showToast(describeError(err, '되돌리지 못했어요. 기록 목록에서 다시 고쳐 주세요.'));
      }
    };
    showToast(teamFoul ? '팀 파울에 넣었어요' : '팀 파울에서 뺐어요', {
      tone: 'success',
      action: { label: '되돌리기', onClick: () => void undo() },
    });
  };

  const handleReverseEvent = useCallback(
    async (event: GameEventRecord) => {
      if (commandBlocked) return;
      const together = cardsCancelledTogether(ops.liveEvents, event);
      if (together.length > 1) {
        const fromYellow = event.payload.card === 'YELLOW';
        const cancelledIds = new Set(together.map((card) => card.id));
        const yellowsLeft = activeCardsOf(ops.liveEvents, event.participantId ?? '').filter(
          (card) => card.payload.card === 'YELLOW' && !cancelledIds.has(card.id),
        ).length;
        if (!(await confirm(sendOffCancelConfirmCopy({ fromYellow, yellowsLeft })))) return;
        // 레드를 먼저 되돌린다 — 도중에 멈춰도 근거 없는 레드가 남지 않는다.
        for (const [index, card] of together.entries()) {
          try {
            await ops.reverseEvent({ eventId: card.id, reason: `${eventTypeLabel(card)} 기록 취소` });
          } catch (err) {
            if (index === 0) throw err;
            showToast('레드카드는 취소했지만 옐로카드는 못 취소했어요. 기록 목록에서 옐로카드를 취소해 주세요.');
          }
        }
        return;
      }
      const label =
        event.type === 'GOAL'
          ? '골'
          : event.type === 'OWN_GOAL'
            ? '자책골'
            : event.type === 'CARD'
              ? '카드'
              : event.type === 'FOUL'
                ? '파울'
                : '교체';
      const ok = await confirm({
        title: `${label} 기록을 취소할까요?`,
        message:
          event.type === 'SUBSTITUTION'
            ? '취소 기록이 감사 로그에 남아요.'
            : '취소 기록이 감사 로그에 남아요. 취소 후 올바른 기록을 다시 입력해 주세요.',
        confirmLabel: '기록 취소',
        tone: 'danger',
      });
      if (!ok) return;
      await ops.reverseEvent({ eventId: event.id, reason: `${label} 기록 취소` });
    },
    [commandBlocked, confirm, ops, showToast],
  );

  const hasOpenModal =
    pendingAction !== null ||
    abnormalEndOpen ||
    moreOpen ||
    allRecordsOpen ||
    restSheetOpen ||
    editTarget !== null ||
    assistTarget !== null ||
    penaltyKicks !== null;

  const undoShortcutRef = useRef<{
    hasOpenModal: boolean;
    canOperate: boolean;
    commandBlocked: boolean;
    undoPhase: 'waiting' | 'sending' | null;
    resultOfficialized: boolean;
    connectionStatus: 'connecting' | 'connected' | 'disconnected';
    toasts: readonly EventToastItem[];
    liveEvents: readonly GameEventRecord[];
    dismiss: (id: number) => void;
    onReverseEvent: (event: GameEventRecord) => Promise<void>;
  } | null>(null);
  useLayoutEffect(() => {
    undoShortcutRef.current = {
      hasOpenModal,
      canOperate,
      commandBlocked,
      undoPhase,
      resultOfficialized,
      connectionStatus: ops.connectionStatus,
      toasts,
      liveEvents: ops.liveEvents,
      dismiss,
      onReverseEvent: handleReverseEvent,
    };
  }, [
    hasOpenModal,
    canOperate,
    commandBlocked,
    undoPhase,
    resultOfficialized,
    ops.connectionStatus,
    toasts,
    ops.liveEvents,
    dismiss,
    handleReverseEvent,
  ]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'z') return;

      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const ctx = undoShortcutRef.current;
      if (!ctx) return;
      if (ctx.hasOpenModal || document.querySelector('[aria-modal="true"], [role="dialog"]') !== null) return;
      if (!ctx.canOperate || ctx.commandBlocked || ctx.undoPhase !== null || ctx.resultOfficialized) return;

      const undoToast = [...ctx.toasts].reverse().find((item) => !item.exiting && item.action?.label === '되돌리기');
      if (undoToast?.action) {
        event.preventDefault();
        ctx.dismiss(undoToast.id);
        undoToast.action.onClick();
        return;
      }

      if (ctx.connectionStatus !== 'connected') return;
      const lastReset = ctx.liveEvents.reduce(
        (seq, ev) =>
          ev.type === 'CORRECTION' && ev.payload?.reason === '경기 시작 취소' && typeof ev.payload.commandId === 'string'
            ? Math.max(seq, ev.sequence)
            : seq,
        0,
      );
      const scopedEvents = lastReset > 0 ? ctx.liveEvents.filter((ev) => ev.sequence > lastReset) : ctx.liveEvents;
      const reversedIds = new Set(
        scopedEvents.flatMap((ev) => (typeof ev.reversesEventId === 'string' ? [ev.reversesEventId] : [])),
      );
      const latestReversible = [...scopedEvents]
        .reverse()
        .find((ev) => ev.type !== 'CORRECTION' && !isTimeCorrectionRow(ev) && !reversedIds.has(ev.id));
      if (!latestReversible) return;

      event.preventDefault();
      void ctx.onReverseEvent(latestReversible);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Task 166 BE-3: 롤링 교체 종목은 교체를 기록하지 않는다(정본 §3) — 서버가 422
  // `SUBSTITUTION_NOT_TRACKED` 로 거부하므로 버튼을 남기면 **누를 수 있는데 항상 실패하는**
  // 액션이 된다. 종목 목록을 화면에 하드코딩하지 않고 서버가 이미 내려주는
  // `substitutionPolicy.mode` 로 가른다(`games.service.ts` 가 대회 설정에서 파생한다).
  const substitutionTracked = gameDetail.data?.substitutionPolicy?.mode !== 'rolling';
  const visibleActionButtons = useMemo(
    () => (substitutionTracked ? ACTION_BUTTONS : ACTION_BUTTONS.filter((b) => b.type !== 'SUBSTITUTION')),
    [substitutionTracked],
  );


  // 이미 확인을 거친 명령을 그대로 실행한다 — 확인 문구는 명령마다 달라 호출부(`confirmAndRunCommand`,
  // 승부차기 종료)가 띄운다. 확인 없이 부르는 명령은 그 자체가 되돌리기인 `revert-period` 뿐이다.
  // `payload` 는 `end` 가 승부차기 결과·몰수 사유를 싣는 통로이고, 반환값은 서버가 받아들였는지다.
  const handleRunCommand = useCallback(
    async (
      command: GameCommandName,
      payload: Record<string, unknown> = {},
      replayBody?: GameCommandRequest,
      confirmedScope?: ReturnType<typeof captureCommandScope>,
    ): Promise<boolean> => {
      const scope = confirmedScope ?? captureCommandScope();
      if (!gameId) return false;
      // 라벨은 실행 "전" currentPeriod/halftimePeriod 기준으로 미리 굳혀둔다 —
      // end-period/start-period 명령이 성공하면 refetch 후 currentPeriod·
      // halftimePeriod가 곧장 바뀌어서(하프타임 진입/탈출), 완료 후에 다시
      // 계산하면 "방금 무엇을 끝냈는지"가 아니라 "다음에 뭘 할 수 있는지"로
      // 라벨이 뒤바뀐다.
      const label = commandLabel(command, currentPeriod?.number ?? null, nextPeriodNumber, periodCount, singleExtra);
      if (!isCommandScopeCurrent(scope)) {
        if (isCommandIdentityCurrent(scope)) setCommandError(commandGateFailureMessage(command, label));
        return false;
      }
      if (pendingCommandRetry !== null && replayBody === undefined) return false;
      if (commandInFlightRef.current) return false;
      const gate = commandGateRef.current;
      if (!gate.pathOpen || (leaseRequired && gate.token === null) || (!leaseRequired && command === 'end')) {
        // 확인까지 누른 명령이 조용히 끝나면 운영자는 나간 줄 안다(G6-V6) — 보내지 않았다고 남긴다.
        setCommandError(commandGateFailureMessage(command, label));
        return false;
      }
      commandInFlightRef.current = true;
      setCommandPending(true);
      setCommandError(null);
      let commandBody: GameCommandRequest = replayBody ?? {
        expectedVersion: gameVersionRef.current,
        clientCommandId: randomUuid(),
        ...(leaseRequired ? { takeoverToken: gate.token! } : {}),
        occurredAt: new Date(Date.now() + ops.clockOffsetMs).toISOString(),
        payload,
      };
      const attemptGeneration = scope.generation;
      const attemptId = ++commandAttemptRef.current;
      // Authorization can expire while this request is already in flight. It
      // still owns cleanup for the same mounted screen, command identity and
      // attempt; the authorization check remains on send/retry and response
      // side effects below. Scope changes and a newer attempt revoke cleanup.
      const ownsAttemptForCleanup = () =>
        commandMountedRef.current &&
        commandScopeGenerationRef.current === attemptGeneration &&
        commandScopeKeyRef.current === scope.key &&
        commandIdentityKeyRef.current === scope.identityKey &&
        scope.gameId === gameId &&
        commandAttemptRef.current === attemptId;
      const ownsAttempt = () =>
        isCommandScopeCurrent(scope) &&
        commandScopeGenerationRef.current === attemptGeneration &&
        commandAttemptRef.current === attemptId;
      // fetch 에는 제한 시간이 없어 망이 먹통이면 요청이 끝없이 걸린다. 끊어서 "응답을 못 받음"으로
      // 드러내면 아래 재시도가 같은 clientCommandId 로 다시 보내고, 이미 처리됐다면 서버가 재생한다.
      const send = async (body: GameCommandRequest) => {
        if (!ownsAttempt()) return null;
        const abort = new AbortController();
        const abortTimer = setTimeout(() => abort.abort(), COMMAND_RESPONSE_TIMEOUT_MS);
        try {
          return await postGameCommand(gameId, command, body, { signal: abort.signal });
        } finally {
          clearTimeout(abortTimer);
        }
      };
      try {
        let result: Awaited<ReturnType<typeof postGameCommand>> | null;
        try {
          try {
            result = await send(commandBody);
            if (result === null) return false;
          } catch (error) {
            // 서버 멱등 해시는 토큰·occurredAt 까지 본문 전체라, 재시도는 처음 본문 그대로여야 저장된 결과가
            // 재생된다. 이 두 거절은 멱등 조회를 지난 뒤에만 나오므로 첫 요청이 저장되지 않았다는 뜻이고,
            // 같은 본문은 앞으로도 저장될 수 없다 — 같은 clientCommandId 에 지금의 토큰·시각을 실어 다시 보낸다.
            const current = commandGateRef.current;
            const code = error instanceof V1ApiError ? error.code : null;
            const refreshable =
              code === 'CLOCK_DRIFT' ||
              (leaseRequired && code === 'TAKEOVER_TOKEN_EXPIRED' && current.token !== commandBody.takeoverToken);
            if (
              replayBody === undefined ||
              !refreshable ||
              !current.pathOpen ||
              (leaseRequired && current.token === null) ||
              !ownsAttempt()
            ) {
              throw error;
            }
            commandBody = {
              ...commandBody,
              ...(leaseRequired ? { takeoverToken: current.token! } : {}),
              occurredAt: new Date(Date.now() + ops.clockOffsetMs).toISOString(),
            };
            result = await send(commandBody);
            if (result === null) return false;
          }
        } catch (error) {
          if (ownsAttempt()) {
            const uncertain = !(error instanceof V1ApiError) || isV1NetworkError(error) || error.statusCode === 408 || error.statusCode >= 500;
            // 활동 정보·휴대폰 인증 게이트는 안내 창이 따로 알려 주니 콘솔 안내 줄에 같은 뜻을 싣지 않는다.
            setCommandError(
              uncertain || isGloballyHandledError(error)
                ? null
                : error instanceof V1ApiError && error.code === 'VERSION_CONFLICT'
                  ? '다른 화면에서 경기가 바뀌었어요. 새로고침해 주세요.'
                  : describeError(error, '명령을 처리하지 못했어요. 다시 시도해 주세요.'),
            );
            setPendingCommandRetry(
              uncertain
                ? { gameId, userId: myUserId, command, body: commandBody, label }
                : null,
            );
          }
          return false;
        }
        if (!ownsAttempt()) return false;
        // UX 감사 — 커맨드 성공은 소켓으로 브로드캐스트되지 않는다(REST
        // 전용, D-10). `gameState`는 `ops.gameSnapshot?.state`를
        // `gameDetail.data?.state`보다 우선하므로, 아래 refetch만으로는
        // 화면이 안 바뀐다(alpha 실측: "재개 완료"는 떴는데 계속 "일시
        // 중지"로 보임, 새로고침해야 풀림) — REST 응답을 그 자리에서
        // gameSnapshot에 반영해야 헤더/버튼이 즉시 갱신된다.
        ops.applyCommandResult(result);
        // The command is committed before the auxiliary refetch. Clear the
        // retry now so a refetch failure cannot resend a committed command
        // with a new version and create a false VERSION_CONFLICT.
        setPendingCommandRetry(null);
        if (command === 'pause') {
          showToast('경기를 일시 중지했어요');
        } else if (command === 'resume') {
          showToast('경기를 재개했어요');
        }
        if (command === 'revert-start' || (command === 'end' && Object.prototype.hasOwnProperty.call(commandBody.payload, 'penalties'))) {
          setPenaltyKicks(null);
          setFirstKickSideId(null);
        }
        try {
          // refetch 는 기본값이면 실패해도 resolve 한다 — 그러면 아래 안내가 뜨지 않는다.
          await gameDetail.refetch({ throwOnError: true });
        } catch {
          if (ownsAttempt()) {
            setCommandError('명령은 저장됐지만 최신 상태를 불러오지 못했어요. 화면을 새로고침해 주세요.');
          }
        }
        if (!ownsAttempt()) return false;
        if (command === 'start' && refreshLineupsAfterStart !== undefined) {
          try {
            await refreshLineupsAfterStart();
          } catch {
            if (ownsAttempt()) {
              setCommandError('경기는 시작됐지만 최신 경기 명단을 불러오지 못했어요. 명단을 다시 불러와 주세요.');
            }
          }
        }
        if (!ownsAttempt()) return false;
        // 마지막 경기 시간을 닫는 종료는 서버에 되감을 다음 구간이 없어 되돌릴 수 없다 — 누르면 실패만 하는
        // 되돌리기를 붙이지 않는다. 되돌리기가 거절되면(다음 구간에 이미 기록이 있음) 공용 오류 안내로 뜬다.
        if (command === 'end-period' && hasNextPeriod && !entersExtraTime) {
          showToast(`${label}했어요`, {
            action: {
              label: '되돌리기',
              onClick: () => {
                void handleRunCommandRef.current('revert-period');
              },
            },
          });
        }
        return true;
      } finally {
        if (ownsAttemptForCleanup()) {
          commandInFlightRef.current = false;
          setCommandPending(false);
        }
      }
    },
    [gameId, myUserId, ops, gameDetail, currentPeriod, halftimePeriod, nextPeriodNumber, entersExtraTime, singleExtra, hasNextPeriod, periodCount, pendingCommandRetry, showToast, leaseRequired, captureCommandScope, isCommandScopeCurrent, isCommandIdentityCurrent, commandGateFailureMessage, refreshLineupsAfterStart, describeError],
  );

  // 진행 명령 버튼의 진입점 — 단계 전환 명령별 확인 문구를 보여 주고 확인해야만 실행한다.
  // `revert-period`·`pause`·`resume` 은 즉시 실행한다(`handleRunCommand` 직접 호출).
  const confirmAndRunCommand = useCallback(
    async (command: Exclude<GameCommandName, 'revert-period' | 'pause' | 'resume'>) => {
      if (commandBlocked) return;
      const confirmedScope = captureCommandScope();
      const label = commandLabel(command, currentPeriod?.number ?? null, nextPeriodNumber, periodCount, singleExtra);
      if (command === 'revert-start') {
        const reversed = new Set(ops.liveEvents.map(event => event.reversesEventId));
        const counts = new Map<string, number>();
        for (const event of ops.liveEvents) {
          if (event.type === 'CORRECTION' || event.type === 'TIME_CORRECTION' || reversed.has(event.id)) continue;
          const name = ({ GOAL: '골', OWN_GOAL: '자책골', CARD: '카드', SUBSTITUTION: '교체', FOUL: '파울',
            PERIOD_START: '경기 시간 시작', PERIOD_END: '경기 시간 종료', PAUSE: '일시 중지', RESUME: '재개' })[event.type];
          counts.set(name, (counts.get(name) ?? 0) + 1);
        }
        const summary = [...counts].map(([name, count]) => `${name} ${count}건`).join(', ') || '없음';
        const versionAtOpen = gameVersionRef.current;
        const confirmation = '취소한다';
        const ok = await confirm({
          title: '경기 시작을 취소할까요?',
          message: `무효 처리할 경기 기록: ${summary}. 경기 시계를 초기화하고 시작 전으로 돌아가요.`,
          confirmLabel: '경기 시작 취소',
          tone: 'danger',
          confirmationText: confirmation,
        });
        if (!ok) return;
        // 확인 창이 보여 준 기록 요약이 낡았으면 보내지 않는다.
        if (gameVersionRef.current !== versionAtOpen) {
          setCommandError('경기 기록이 바뀌었어요. 취소할 기록을 다시 확인해 주세요.');
          return;
        }
        await handleRunCommand('revert-start', { confirmation }, undefined, confirmedScope);
        return;
      }
      const copy = commandConfirmCopy(command, label, {
        sides: gameDetail.data?.sides ?? [],
        scoreBySideId,
        // 같은 `end-period` 커맨드라도 "전반 종료"(하프타임으로 넘어감,
        // 되돌릴 수 있음)와 "후반 종료"(정규 시간이 끝남, 되돌릴 수 없음)는
        // 사용자에게 전혀 다른 일이다 — 문구가 그 차이를 정확히 말해야 한다.
        isFinalPeriod: !hasNextPeriod || entersExtraTime,
        extraTimeFollows: entersExtraTime && penaltyShootoutTied,
        opensExtraTime: command === 'start-period' && halftimePeriod === null,
        breakLabel: breakLabelBefore(
          command === 'start-period' ? (nextPeriodNumber ?? 2) : (currentPeriod?.number ?? 1) + 1,
          periodCount,
        ),
        penaltyShootoutPossible: penaltyShootoutTied,
        substitutionTracked,
      });
      const limit = command === 'start' ? gameDetail.data?.starterLimit ?? null : null;
      const undecidedTeams = limit === null ? [] : (gameDetail.data?.sides ?? []).flatMap((side) => {
        const roster = rosterForSide(lineupsQuery.data ?? [], side.id);
        return startersUndecided(roster, limit) ? [{ sideId: side.id, name: side.displayNameSnapshot, playerCount: roster.length }] : [];
      });
      if (undecidedTeams.length > 0) {
        setStartersWarning({ teams: undecidedTeams, scope: confirmedScope });
        return;
      }
      if (!(await confirm(copy))) return;
      await handleRunCommand(command, {}, undefined, confirmedScope);
    },
    [ops.liveEvents, commandBlocked, confirm, currentPeriod, halftimePeriod, nextPeriodNumber, entersExtraTime, singleExtra, hasNextPeriod, periodCount, gameDetail.data?.sides, gameDetail.data?.starterLimit, lineupsQuery.data, scoreBySideId, penaltyShootoutTied, substitutionTracked, handleRunCommand, captureCommandScope, isCommandScopeCurrent],
  );

  // 승부차기 시작 — 서버에는 아무것도 보내지 않지만(패널을 여는 로컬 상태 전환) 진행 단계를 바꾸므로 확인을 거친다.
  const handleStartPenaltyShootout = useCallback(async () => {
    if (commandBlocked) return;
    const copy = penaltyShootoutStartConfirmCopy(gameDetail.data?.sides ?? [], scoreBySideId);
    if (!(await confirm(copy))) return;
    setPenaltyKicks([]);
    // 선축은 매번 다시 고른다 — 직전 승부차기(취소했던 것)의 선택이 남아 있으면
    // 운영자가 동전을 던지지도 않고 그대로 진행하게 된다.
    setFirstKickSideId(null);
  }, [commandBlocked, confirm, gameDetail.data?.sides, scoreBySideId]);

  // 패널을 닫는다 — 취소는 사이드 이펙트가 없으므로(아직 아무것도 서버에
  // 보내지 않았다) 확인을 거치지 않는다. ActionTargetPicker의 onCancel과
  // 같은 원칙이다.
  const handleCancelPenaltyShootout = useCallback(() => {
    setPenaltyKicks(null);
  }, []);

  const handleRecordPenaltyKick = useCallback((sideId: string, result: PenaltyKickResult) => {
    if (commandBlocked) return;
    setPenaltyKicks((current) => (current === null ? current : [...current, { sideId, result }]));
  }, [commandBlocked]);

  // 요구사항 3(과제 2) — 오조작 복구. 로컬 상태 되감기일 뿐이라 확인이 없다
  // (revert-period와 같은 이유 — 되돌리기 자체가 이미 교정 행동이다).
  const handleUndoPenaltyKick = useCallback(() => {
    if (commandBlocked) return;
    setPenaltyKicks((current) => (current === null || current.length === 0 ? current : current.slice(0, -1)));
  }, [commandBlocked]);

  // 승부차기 종료 — 이 순간에야 `end` 커맨드가 실제로 나간다. `home`/`away`는
  // 배열 순서가 아니라 `sideKey`로 매핑한다(백엔드 `scoreFromEvents`/
  // `GameScore`가 sideKey 기준이지 sides 배열 순서 기준이 아니다 — 순서로
  // 매핑하면 HOME/AWAY가 뒤바뀐 채로 기록될 수 있다).
  const handleFinishPenaltyShootout = useCallback(async (options: { readonly override: boolean }) => {
    if (penaltyKicks === null) return;
    const sidesList = gameDetail.data?.sides ?? [];
    const homeSide = sidesList.find((side) => side.sideKey === 'HOME');
    const awaySide = sidesList.find((side) => side.sideKey === 'AWAY');
    if (homeSide === undefined || awaySide === undefined) return;
    const score = penaltyScoreBySideId(penaltyKicks);
    const homeScore = score.get(homeSide.id) ?? 0;
    const awayScore = score.get(awaySide.id) ?? 0;
    // 패널의 "승부차기 종료" 버튼과 **같은 술어**를 여기서도 한 번 더 본다 — 버튼
    // 비활성만으로는 막을 수 없는 경로(포커스된 채 Enter, 확인 모달 대기 중 상태 변화)가
    // 남기 때문이다. 이 판정은 서버가 할 수 없다(총점 두 개만 저장한다).
    const availability = penaltyFinishAvailability(penaltyKicks, sidesList, firstKickSideId, penaltyPolicy);
    // `BLOCKED`는 어느 버튼으로 왔든 거부한다 — 보낼 값이 없거나(사이드·선축 미정) 서버가
    // 되돌릴 값(동점)이라, 우회 종료라도 통과시키면 실패하는 요청만 늘어난다.
    if (availability === 'BLOCKED') return;
    // 자동 종료 버튼으로 온 요청은 규칙상 결판난 상태에서만 통과시킨다. `OVERRIDABLE`을
    // 여기서 걸러야, 모달이 열려 있는 동안 킥이 되돌려져 상태가 뒤로 간 경우에도
    // "그래도 종료"를 누른 적 없는 운영자가 우회 경로로 끌려가지 않는다.
    if (availability === 'OVERRIDABLE' && !options.override) return;
    // 선축은 사이드 id가 아니라 `sideKey`로 보낸다 — 저장되는 곳이 `score.penalties`라
    // 점수(home/away)와 같은 기준틀이어야 하고, 게임별로 달라지는 id를 결과 스냅샷에
    // 박아 두면 나중에 그 값을 읽는 화면이 사이드 목록 없이는 해석할 수 없다.
    const firstKickSideKey = firstKickSideId === awaySide.id ? 'AWAY' : 'HOME';
    const firstKickSide = firstKickSideKey === 'AWAY' ? awaySide : homeSide;
    // 문구는 `options.override`가 아니라 **현재 상태**(`availability`)로 고른다 — 운영자가
    // "그래도 종료"를 누른 뒤 그사이 상태가 결판으로 바뀌었다면 보여줄 것은 평범한 종료
    // 확인이지, 안 끝났다는 경고가 아니다.
    // 확인 문구와 서버 payload가 **같은 숫자**를 쓰게 한 곳에서 센다 — 따로 세면
    // 모달이 보여준 킥 수와 실제로 저장되는 킥 수가 갈릴 수 있다.
    const homeKicks = penaltyKicks.filter((kick) => kick.sideId === homeSide.id).length;
    const awayKicks = penaltyKicks.filter((kick) => kick.sideId === awaySide.id).length;
    const copy =
      availability === 'OVERRIDABLE'
        ? penaltyShootoutOverrideFinishConfirmCopy(
            homeSide,
            awaySide,
            homeScore,
            awayScore,
            homeKicks,
            awayKicks,
            firstKickSide,
          )
        : penaltyShootoutFinishConfirmCopy(homeSide, awaySide, homeScore, awayScore, firstKickSide);
    if (!(await confirm(copy))) return;
    // F65 fix: 예전엔 여기서 곧바로 setPenaltyKicks(null)을 부른 뒤 handleRunCommand를
    // await했다 — 그 사이 네트워크 끊김·409 충돌로 서버 요청이 실패해도 킥 8개와 선축은
    // 이미 지워진 뒤였다(handleRunCommand는 실패를 삼키고 배너만 세울 뿐 이 호출부로
    // 알리지 않았다, 킥 단위 기록은 서버에 없어 복구 불가). 이제 handleRunCommand가
    // 성공 여부를 돌려주므로, **서버가 실제로 받아들였을 때만** 패널을 닫는다 — 실패하면
    // 패널이 그대로 열려 있어 운영자가 재시도하거나 킥을 다시 입력할 필요가 없다.
    const succeeded = await handleRunCommand('end', {
      penalties: {
        home: homeScore,
        away: awayScore,
        firstKickSideKey,
        // 킥 수를 함께 보내야 서버도 같은 술어로 결판을 판정할 수 있다 — 총점 두 개로는
        // "홈 1킥 1:0 / 원정 0킥"과 "각 5킥 1:0"이 같은 값이라, 이게 없으면 화면의
        // 가드가 프런트 단독이 되어 API 직접 호출로 그대로 우회된다.
        takenHome: homeKicks,
        takenAway: awayKicks,
        // 우회로 닫았다는 사실을 **기록에 남긴다**. 서버는 이 값을 `score.penalties`에
        // 그대로 저장하므로 리비전에 영구히 남아, 나중에 "이 결과는 왜 규칙과 다른가"에
        // 답할 수 있다. 규칙대로 끝난 종료에는 싣지 않는다(키 부재가 곧 "우회 아님").
        ...(availability === 'OVERRIDABLE' ? { operatorOverride: true } : {}),
      },
    });
    if (succeeded) {
      setPenaltyKicks(null);
    }
  }, [penaltyKicks, firstKickSideId, penaltyPolicy, gameDetail.data?.sides, confirm, handleRunCommand]);

  // 이슈 #375 — Copilot review 패턴 재사용(PR #276, 위 liveEventsRef와 같은
  // 이유): 되돌리기 토스트의 onClick이 "토스트를 띄운 그 순간의"
  // handleRunCommand 클로저를 그대로 들고 몇 초를 살아있으면, 그사이
  // gameVersion이 바뀌어도(end-period 성공 자체가 버전을 올린다) 반영되지
  // 않아 되돌리기 요청이 낡은 expectedVersion으로 나가 충돌한다 — ref로
  // 항상 최신 함수를 가리키게 한다.
  const handleRunCommandRef = useRef(handleRunCommand);
  useEffect(() => {
    handleRunCommandRef.current = handleRunCommand;
  }, [handleRunCommand]);

  const retryPendingCommand = useCallback(() => {
    if (
      pendingCommandRetry === null ||
      pendingCommandRetry.gameId !== gameId ||
      pendingCommandRetry.userId !== myUserId
    ) return;
    void handleRunCommandRef.current(
      pendingCommandRetry.command,
      pendingCommandRetry.body.payload,
      pendingCommandRetry.body,
    );
  }, [gameId, myUserId, pendingCommandRetry]);


  const sides = gameDetail.data?.sides ?? [];
  const homeTeamId = sides.find((side) => side.sideKey === 'HOME')?.teamId;
  const awayTeamId = sides.find((side) => side.sideKey === 'AWAY')?.teamId;
  const startBlockedByTeams = !homeTeamId || !awayTeamId || homeTeamId === awayTeamId;
  const lineups = lineupsQuery.data ?? [];

  if (lineupsQuery.isLoading || (gameId && gameDetail.isLoading)) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
        불러오는 중이에요…
      </div>
    );
  }

  if (lineupsQuery.isError) {
    // 담당 범위 밖(다른 구장 경기)은 다시 불러와도 같은 답이라 '다시 시도'를 두지 않는다(MD-QA #171).
    const scopeDenied = extractErrorCode(lineupsQuery.error) === 'STAFF_SCOPE_DENIED';
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center gap-2 px-4 text-center">
        <p className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-body)]">
          {scopeDenied
            ? gameOperationsErrorMessage('STAFF_SCOPE_DENIED')
            : describeError(lineupsQuery.error, '경기 정보를 불러오지 못했어요.')}
        </p>
        {scopeDenied ? null : (
          <Button size="md" variant="outline" onClick={() => void lineupsQuery.refetch()}>
            다시 시도
          </Button>
        )}
      </div>
    );
  }

  if (!gameId) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
        아직 생성된 경기 정보가 없어요.
      </div>
    );
  }

  const matchInPlay = gameState === 'LIVE' || gameState === 'PAUSED';
  const starterLimit = gameDetail.data?.starterLimit ?? null;
  const teamFoulCard =
    cardTeamFoulChoice && ops.changeCardTeamFoul !== undefined ? teamFoulCardOf(editTarget, editLinked, ops.liveEvents) : null;
  const halftime = halftimePeriod !== null && gameState === 'LIVE';
  const labelOf = (command: GameCommandName) =>
    commandLabel(command, currentPeriod?.number ?? null, nextPeriodNumber, periodCount, singleExtra);

  // 진행 바에는 지금 단계의 명령만 둔다 — 일시 중지와 "다음 걸음" 하나(시작·종료·재개·후반 시작).
  // 정규 시간이 끝나면 다음 걸음은 "경기 종료"(동점 결선이면 "승부차기 시작")다.
  const stepCommands = availableCommands.filter((command) => command !== 'end');
  const nextStepCommand = stepCommands.find((command) => command !== 'pause' && command !== 'revert-period') ?? null;
  const commandBarVisible = availableCommands.length > 0;

  // 자주 누르지 않거나 되돌리기 어려운 동작은 더보기 시트에 모은다. 위험한 것은 묶음 제목과 빨간 글자로 가른다.
  const endAvailable = availableCommands.includes('end');
  const DANGER_GROUP = '되돌리기 어려운 동작';
  const moreActions: ActionSheetAction[] = [];
  // 하프타임에는 카드가 화면에 있다. 카드를 끝낸 뒤에는 여기서 다시 잴 수 있다.
  const restCardVisible = restHalftimeScope !== null && restKind !== 'idle';
  if (matchInPlay && !restCardVisible) {
    moreActions.push({
      key: 'rest-timer',
      label: '쉬는 시간 재기',
      description:
        restKind === 'finished'
          ? '쉬는 시간이 끝났어요'
          : '부상·작전 시간처럼 잠깐 멈출 때',
      onSelect: () => {
        setMoreOpen(false);
        setRestSheetOpen(true);
      },
    });
  }
  if (matchInPlay) {
    moreActions.push({
      key: 'all-records',
      label: '기록 전체 보기·고치기',
      description: '시각 고치기, 기록 취소',
      onSelect: () => {
        setMoreOpen(false);
        setAllRecordsOpen(true);
      },
    });
  }
  if (availableCommands.includes('revert-period') && halftimePeriod !== null) {
    const endedLabel = endPeriodCommandLabel(halftimePeriod.number - 1, periodCount, singleExtra);
    moreActions.push({
      key: 'revert-period',
      label: `${endedLabel} 되돌리기`,
      description: '쉬는 시간을 끝내고 방금 마친 경기 시간으로 돌아가요',
      disabled: commandUnavailable,
      onSelect: () => {
        setMoreOpen(false);
        // 확인 없이 실행하는 명령은 `revert-period` 하나뿐이다 — 그 자체가 되돌리기다.
        void handleRunCommand('revert-period');
      },
    });
  }
  if (endAvailable && !regulationEnded) {
    moreActions.push({
      key: 'early-end',
      label: '경기 일찍 끝내기',
      description: '정규 시간 전에 마쳐요 · 되돌릴 수 없어요',
      destructive: true,
      groupLabel: DANGER_GROUP,
      disabled: commandUnavailable || endBlockedReason !== null,
      disabledReason: endBlockedReason,
      onSelect: () => {
        setMoreOpen(false);
        void confirmAndRunCommand('end');
      },
    });
  }
  if (endAvailable && !penaltyShootoutEligible) {
    moreActions.push({
      key: 'abnormal-end',
      label: '몰수·중단으로 끝내기',
      description: '사유를 남기고 마쳐요',
      destructive: true,
      groupLabel: DANGER_GROUP,
      disabled: commandUnavailable,
      onSelect: () => {
        setMoreOpen(false);
        setAbnormalEndOpen(true);
      },
    });
  }
  if (leaseRequired && canOperate && matchInPlay && !sampleMode) {
    moreActions.push({
      key: 'revert-start',
      label: '경기 시작 취소',
      description: '적은 기록을 지우고 시작 전으로',
      destructive: true,
      groupLabel: DANGER_GROUP,
      disabled: commandUnavailable,
      onSelect: () => {
        setMoreOpen(false);
        void confirmAndRunCommand('revert-start');
      },
    });
  }

  // 교체를 기록하는 종목은 격자 여섯째 칸이 「교체」라 더보기가 진행 바의 ⋯ 로 간다.
  const gridCells = [
    ...visibleActionButtons.map((button) => ({
      key: (button.type === 'CARD' ? (button.cardColor ?? 'YELLOW') : button.type) as RecordCellKey,
      label: button.label,
      disabled:
        !canOperate ||
        commandBlocked ||
        undoPhase === 'sending' ||
        (currentPeriod === null && !(breakEndCapture !== null && isBreakRecordableAction(button.type, halftimePeriod !== null || extraTimeStartable))),
    })),
    ...(substitutionTracked ? [] : [{ key: 'MORE' as const, label: '더보기' }]),
  ];
  const handleGridSelect = (key: RecordCellKey) => {
    if (key === 'MORE') {
      setMoreOpen(true);
      return;
    }
    const button = visibleActionButtons.find(
      (candidate) => (candidate.type === 'CARD' ? candidate.cardColor : candidate.type) === key,
    );
    if (button !== undefined) handleSelectAction(button);
  };

  // 서버 기록 목록에 이미 있는 기록은 「보내지 못한 기록」이 아니다 — 응답만 잃은 것이다.
  const recordedClientEventIds = new Set(ops.liveEvents.map((event) => event.clientEventId));
  const unconfirmedQueueItems = ops.queue.items.filter((item) => !recordedClientEventIds.has(item.clientEventId));
  const consoleStatus = deriveConsoleStatus({
    gameState,
    leaseRequired,
    takeoverEnabled,
    sampleMode,
    takeover: ops.takeover,
    handoff: takeoverHandoff === null ? null : { code: takeoverHandoff.code, holderName: takeoverHandoff.holderName },
    connection: ops.connectionStatus,
    offlineCommandAllowed,
    canOperate,
    syncGap: ops.sync.status === 'gap',
    behind: gameDetailBehind,
    periodExpired: periodAutoEnds,
    expiryError: periodRefreshNeeded ? periodExpiryError : null,
    startBlockedByTeams,
    commandError,
    recordError,
    bannerMessage: ops.bannerMessage,
    retryLabel: pendingCommandRetry?.label ?? null,
    queue: {
      waiting: unconfirmedQueueItems.filter((item) => item.status === 'queued' || item.status === 'sending').length,
      failed: unconfirmedQueueItems.filter((item) => item.status === 'failed').length,
    },
    undo: undoPhase,
    endPeriodLabel: endPeriodCommandLabel(currentPeriod?.number ?? 1, periodCount, singleExtra),
    gameOperationsErrorMessage,
  });
  // 명단의 단일 출처: 선수 시트가 쓰는 목록(`rosterForSide`)을 그대로 센다. 뛰는 동안에만 보여 준다 —
  // 시작 전에는 킥오프 준비 패널이 명단이다.
  const rosterRows: readonly RosterRow[] | null = matchInPlay
    ? sides.map((side) => ({
        sideId: side.id,
        label: `${side.sideKey === 'HOME' ? '홈' : '원정'} · ${side.displayNameSnapshot}`,
        count: rosterForSide(lineups, side.id).length,
      }))
    : null;

  // 단계 문구 — 지금 단계에서 알아야 할 것만 점수 카드 안에 한 줄로 적는다. 다음 행동 이름은 하단 진행 버튼이 말한다.
  let stageCaption: ReactNode = null;
  if (gameState === 'ENDED') {
    stageCaption = <MatchProgressStrip steps={resultProgressSteps({ official: resultOfficialized })} label="경기 진행 단계" labels="all" />;
  } else if (halftime && halftimePeriod !== null) {
    stageCaption = (
      // 폰에서는 한 문장씩 줄을 나눠 뒷문장 끝이 혼자 다음 줄로 떨어지지 않게 한다.
      <p className={STAGE_CAPTION_CLASS}>
        <span className="block sm:inline">
          빠진 기록은 지금 남겨도 {periodLabel(halftimePeriod.number - 1, periodCount, singleExtra)} 끝 시각이에요.
        </span>
        {teamFoulsTracked ? (
          <>
            {' '}
            <span className="block sm:inline">
              {periodLabel(halftimePeriod.number, periodCount, singleExtra)} 팀 파울은 {foulFromPeriod(halftimePeriod.number) < halftimePeriod.number ? '이어서' : '0부터'} 세요.
            </span>
          </>
        ) : null}
      </p>
    );
  } else if (regulationEnded) {
    stageCaption = extraTimeStartable ? (
      <p className={STAGE_CAPTION_CLASS}>무승부예요. 연장전으로 이어가요.</p>
    ) : penaltyShootoutEligible ? (
      <p className={STAGE_CAPTION_CLASS}>무승부예요.</p>
    ) : leaseRequired ? (
      <p className={STAGE_CAPTION_CLASS}>기록을 확인한 뒤 경기를 끝내 주세요.</p>
    ) : (
      // 결과 제출 화면으로 가는 버튼은 카드 바닥의 「결과 보내기」 하나다.
      <p className={STAGE_CAPTION_CLASS}>기록을 확인한 뒤 결과를 보내 주세요.</p>
    );
  } else if (
    currentPeriod === null &&
    !gameDetailBehind &&
    !startBlockedByTeams &&
    gameState !== 'CANCELLED'
  ) {
    stageCaption = <p className={STAGE_CAPTION_CLASS}>경기를 시작해 주세요.</p>;
  }

  // 진행 단계 줄 — 뛰는 동안 점수 아래에 둔다. 위치를 못 읽는 순간(상세가 뒤처진 때 등)에는 지어내지 않고 줄을 뺀다.
  // 연장 행은 승부를 가려야 하는 경기에서만 단계가 된다. 열지 않고 끝나기로 정해지면 줄에서 뺀다.
  const isExtraRow = (number: number) => gameDetail.data?.periodDurations?.[number - 1]?.extraTime === true;
  const extraTimeEntered = (gameDetail.data?.periods ?? []).some(
    (period) => isExtraRow(period.number) && period.state !== 'SCHEDULED',
  );
  const extraTimeRuledOut = !allowPenaltyShootout || (regulationEnded && !extraTimeStartable);
  const progressSteps = matchInPlay
    ? matchProgressSteps({
        periods: (gameDetail.data?.periods ?? [])
          .filter((period) => !(isExtraRow(period.number) && period.state === 'SCHEDULED' && !extraTimeEntered && extraTimeRuledOut))
          .map((period) => ({
            number: period.number,
            label: periodLabel(period.number, periodCount, singleExtra),
            conditional: isExtraRow(period.number) && !extraTimeEntered && !extraTimeStartable,
          })),
        regularPeriodCount: periodCount,
        livePeriodNumber: currentPeriod?.number ?? null,
        breakBeforePeriodNumber: halftimePeriod?.number ?? (extraTimeStartable ? pendingExtra : null),
        regulationEnded: regulationEnded && !extraTimeStartable,
        allowPenaltyShootout,
        penaltyShootoutEligible,
      })
    : [];
  const progressStrip = progressSteps.some((step) => step.state === 'current') ? (
    <MatchProgressStrip steps={progressSteps} label="경기 진행 단계" />
  ) : null;

  const clockSlot =
    currentPeriod && currentPeriod.startedAt ? (
      <ElapsedMatchClock
        periodNumber={currentPeriod.number}
        periodStartedAtMs={new Date(currentPeriod.startedAt).getTime()}
        offsetMs={ops.clockOffsetMs}
        pausedTotalMs={currentPeriod.pausedTotalMs}
        pausedAtMs={currentPeriod.pausedAt === null ? null : new Date(currentPeriod.pausedAt).getTime()}
        periodCount={periodCount}
        singleExtra={singleExtra}
        periodDurationMinutes={currentPeriodDurationMinutes}
        stoppageTime={stoppageTime}
        onExpiryChange={handlePeriodExpiryChange}
      />
    ) : regulationEnded || (halftime && progressStrip === null) ? (
      // 뛰는 경기 시간이 없어 잴 시계가 없다 — 이 칩이 그 이유를 말한다. 쉬는 단계는 단계 줄이 말하므로 줄을 못 그릴 때만 칩이 대신한다.
      <span className={STAGE_CHIP_CLASS}>
        <Timer size={16} aria-hidden="true" />
        {halftime && halftimePeriod !== null
          ? breakLabelBefore(halftimePeriod.number, periodCount)
          : extraTimeEntered ? '연장전 종료' : '정규 시간 종료'}
      </span>
    ) : null;

  // 경기가 정상으로 흐르는 동안은 시계·단계 줄·정규 종료 칩이 지금 상태를 말하므로 「진행 중」 배지를 숨긴다.
  // 일시 중지는 시계가 멈춘 구간을 그리고 있으면 시계 옆 「일시 중지」 배지가 말한다(상세가 아직 멈춤을 못 받았으면 이 배지가 남는다).
  // 종료는 결과 단계 줄(stageCaption)이 지금 단계를 말한다. 시작 전·취소와 시계도 칩도 단계 줄도 없는 진행 중은 이 배지가 유일한 표시다.
  const clockShowsPause = clockSlot !== null && currentPeriod?.pausedAt != null;
  const stateBadge =
    (gameState === 'LIVE' && (clockSlot !== null || progressStrip !== null)) ||
    (gameState === 'PAUSED' && clockShowsPause) ||
    gameState === 'ENDED'
      ? null
      : gameState
        ? STATE_LABEL[gameState]
        : '-';

  // 승부차기는 정규 시간 점수와 다른 값이라 스코어에 섞지 않고 따로 적는다. 선축을 모르는 옛 기록은 그 조각을 생략한다.
  const penaltyChip = confirmedPenalties ? (
    <span
      className={`${STAGE_CHIP_CLASS} tabular-nums`}
      aria-label={`승부차기 ${sides
        .map((side) => `${side.displayNameSnapshot} ${penaltyScoreForSide(side, confirmedPenalties)}점`)
        .join(', ')}${confirmedFirstKicker === null ? '' : `, 선축 ${confirmedFirstKicker.displayNameSnapshot}`}`}
    >
      <Target size={16} aria-hidden="true" />
      승부차기 {sides.map((side) => penaltyScoreForSide(side, confirmedPenalties)).join(':')}
      {confirmedFirstKicker === null ? null : (
        <span className="font-semibold">· 선축 {confirmedFirstKicker.displayNameSnapshot}</span>
      )}
    </span>
  ) : null;

  // 주 버튼은 파란 채움 하나(`tm-console-primary`), 일시 중지는 회색 채움, 시간 경과 전 구간 종료는 절제된 외곽선 버튼이다.
  const renderCommandButton = (command: GameCommandName, primary: boolean, subdued = false) => {
    const Icon = COMMAND_ICON[command];
    const isPrimary = primary && !subdued;
    return (
      <Button
        key={command}
        size="md"
        variant={isPrimary ? 'primary' : subdued ? 'outline' : 'neutral'}
        className={[
          'whitespace-nowrap',
          primary ? 'flex-1 max-sm:!min-h-12 sm:flex-none' : '',
          isPrimary ? 'tm-console-primary' : '',
        ].filter(Boolean).join(' ')}
        // 빈 명단은 선수 모름으로 기록한다. 시작에는 양 팀 배정만 필요하다.
        disabled={commandUnavailable || (command === 'start' && startBlockedByTeams)}
        loading={commandPending}
        onClick={() => void (
          command === 'revert-period' || command === 'pause' || command === 'resume'
            ? handleRunCommand(command)
            : confirmAndRunCommand(command)
        )}
      >
        {!commandPending ? <Icon size={14} aria-hidden="true" /> : null}
        {labelOf(command)}
      </Button>
    );
  };

  const pauseButton = stepCommands.includes('pause') ? renderCommandButton('pause', false) : null;
  const nextStepButton =
    nextStepCommand !== null ? (
      renderCommandButton(
        nextStepCommand,
        true,
        nextStepCommand === 'end-period' && matchInPlay && !periodExpired,
      )
    ) : regulationEnded && penaltyShootoutEligible ? (
      <Button
        key="penalty-start"
        size="md"
        variant="primary"
        className="tm-console-primary flex-1 whitespace-nowrap max-sm:!min-h-12 sm:flex-none"
        disabled={commandUnavailable}
        onClick={() => void handleStartPenaltyShootout()}
      >
        <Target size={14} aria-hidden="true" />
        승부차기 시작
      </Button>
    ) : regulationEnded && endAvailable ? (
      // 정규 시간 뒤의 경기 종료도 지금 누를 다음 걸음이라 같은 파랑이다. 되돌릴 수 없다는 경고는 확인 창이 맡는다.
      <Button
        key="end"
        size="md"
        variant="primary"
        className="tm-console-primary flex-1 whitespace-nowrap max-sm:!min-h-12 sm:flex-none"
        disabled={commandUnavailable || endBlockedReason !== null}
        loading={commandPending}
        onClick={() => void confirmAndRunCommand('end')}
      >
        {!commandPending ? <Square size={14} aria-hidden="true" /> : null}
        {labelOf('end')}
      </Button>
    ) : null;
  const moreCommandButton =
    substitutionTracked && moreActions.length > 0 ? (
      <button
        type="button"
        aria-label="더보기"
        aria-haspopup="dialog"
        onClick={() => setMoreOpen(true)}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-control)] bg-[var(--button-fill-neutral)] text-[var(--button-text-neutral)] transition-colors hover:bg-[var(--grey150)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 max-sm:h-12 max-sm:w-12"
      >
        <Ellipsis size={18} aria-hidden="true" />
      </button>
    ) : null;

  // 폰(640 미만)에서는 일시 중지만 시계 옆에 두고 다음 걸음은 화면 아래 바에 고정한다(엄지 자리).
  // 그보다 넓으면 아래 바가 혼자 떠 보이므로 진행 버튼을 모두 시계 줄에 모은다 — 카드가 화면 위에 붙어 있어 늘 보인다.
  const commandBar =
    commandBarVisible && !isWide && (nextStepButton !== null || moreCommandButton !== null) ? (
      <div
        role="group"
        aria-label="경기 진행 조작"
        data-console-guide="commands"
        className="fixed inset-x-0 bottom-0 z-20 flex items-center gap-2 border-t border-[var(--border)] bg-[var(--card-surface)] px-4 pt-3 pb-[calc(1rem+var(--v1-shell-safe-bottom))]"
      >
        {nextStepButton}
        {moreCommandButton}
      </div>
    ) : null;
  const clockActions = !commandBarVisible ? null : isWide ? (
    <div role="group" aria-label="경기 진행 조작" data-console-guide="commands" className="flex shrink-0 items-center gap-2">
      {pauseButton}
      {nextStepButton}
      {moreCommandButton}
    </div>
  ) : (
    pauseButton
  );

  // 기록 목록 하나를 첫 화면(최근 몇 줄)과 전체 보기 시트가 같이 쓴다. 시트에서 고치기를 누르면 시트를 먼저 닫는다.
  const renderEventList = (options: { compact?: boolean; fromSheet?: boolean } = {}) => {
    const leaveSheet = () => {
      if (options.fromSheet === true) setAllRecordsOpen(false);
    };
    return (
      <RecordedEventList
        appearance="plain"
        order="newest-first"
        events={ops.liveEvents}
        sides={sides}
        lineups={lineups}
        periodCount={periodCount}
        singleExtra={singleExtra}
        compact={options.compact}
        // 기록 카드는 되돌린 골과 「기록 취소」 줄을 빼고, 전체 보기 시트에서만 회색으로 보여 준다.
        cancelledRecords={options.fromSheet === true ? 'show' : 'hide'}
        maxRows={options.compact === true ? COMPACT_RECORD_ROWS : undefined}
        onAttachAssist={
          canOperate
            ? (event) => {
                leaveSheet();
                setAssistTarget({ event });
              }
            : undefined
        }
        onEditEvent={
          canOperate && ops.correctEventTime !== undefined
            ? (event, linkedEvents) => {
                leaveSheet();
                setEditTarget(event);
                setEditLinked(linkedEvents ?? []);
              }
            : undefined
        }
        onReverseEvent={
          canOperate
            ? (event) => {
                leaveSheet();
                void handleReverseEvent(event);
              }
            : undefined
        }
        disabled={commandBlocked}
        resultOfficialized={resultOfficialized}
      />
    );
  };
  // 뛰는 동안 폰 첫 화면에는 한 줄짜리 최근 기록만 둔다 — 태블릿·넓은 화면(오른쪽 열)과 끝난 경기는 전부 보여 준다.
  const recentOnly = matchInPlay && !isTabletOrDesktop;
  const showAllRecords = (recentOnly || hasCancelledRecords(ops.liveEvents)) && ops.liveEvents.length > 0;
  const showScheduleSingleColumn = gameState === 'SCHEDULED' && ops.liveEvents.length === 0;
  // 흰 카드 한 장. 순서(최신이 위)는 목록이 보여 주므로 제목에 적지 않는다. 링크성 버튼은 회색 글자 + › 다(파랑은 지금 할 일에만).
  const recordsSection = (
    <section data-console-guide="history" className="rounded-[var(--radius-container)] border border-[var(--list-row-border)] bg-[var(--card-surface)] px-4 pb-1 pt-2 md:max-h-[45vh] md:overflow-y-auto lg:max-h-[calc(100vh-140px)] lg:overflow-y-auto">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h3 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">{recentOnly ? '최근 기록' : '기록'}</h3>
        {showAllRecords ? (
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setAllRecordsOpen(true)}
            className={CONSOLE_TEXT_BUTTON_CLASS}
          >
            <span className="text-[length:var(--font-size-label)] font-semibold">전체 보기</span>
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {renderEventList(recentOnly ? { compact: true } : {})}
    </section>
  );

  return (
    <div
      className={[
        // 카드 사이는 12px(--spacing-3) 하나로 맞춘다. 넓은 화면의 두 열 사이만 24px 다.
        showScheduleSingleColumn
          ? 'tm-content-enter mx-auto flex max-w-3xl flex-col gap-3 lg:max-w-5xl'
          : 'tm-content-enter mx-auto flex max-w-3xl flex-col gap-3 lg:max-w-6xl lg:grid lg:grid-cols-[1.6fr_1fr] lg:items-start lg:gap-6',
        // 폰에서는 고정 진행 바가 본문 끝을 가리지 않게 바 높이만큼 비운다.
        commandBar !== null ? 'pb-[calc(6rem+var(--v1-shell-safe-bottom))]' : 'pb-8',
        // 기록이 몇 줄 없을 때도 기록 격자가 진행 바 가까이에 머물게 한다(격자의 `mt-auto` 와 짝).
        matchInPlay ? 'max-sm:min-h-[calc(100dvh-12rem)]' : '',
      ].join(' ')}
    >
      {/* lg 미만에서는 이 래퍼가 `contents` 라 바깥 세로 스택이 스크롤 흐름을 갖는다 — 래퍼가 점수 카드의
          sticky 기준 상자가 되면 첫 열이 끝나는 곳에서 카드가 밀려 올라간다. lg 부터는 왼쪽 열이 된다. */}
      <div className="contents lg:flex lg:flex-col lg:gap-3">
        <ConsoleScoreCard
          sides={sides}
          scoreBySideId={headerScoreBySideId}
          foulCounts={foulCounts}
          foulThreshold={resolveTeamFoulThreshold(gameDetail.data?.teamFoulThreshold)}
          foulLabel={matchInPlay && teamFoulsTracked ? '팀 파울' : null}
          stateLabel={stateBadge}
          clock={clockSlot}
          penaltyChip={penaltyChip}
          actions={clockActions}
          progress={progressStrip}
          caption={stageCaption}
          footer={
            !leaseRequired && resultHref ? (
              <Link className="tm-btn tm-btn-md tm-btn-neutral" href={resultHref}>
                결과 보내기
              </Link>
            ) : null
          }
          stickyClass={headerTopClass}
          overlay={
            !isWide ? (
              <EventToasts placement="overlay" toasts={toasts} onDismiss={dismiss} onPause={pause} onResume={resume} />
            ) : undefined
          }
        />

        {penaltyAnchor !== null ? (
          <RedCardPenaltyBanner
            events={ops.liveEvents}
            queuedItems={ops.queue.items}
            anchor={penaltyAnchor}
            periodLengthMs={penaltyPeriodLengthMs}
            clockMsOf={penaltyClockMsOf}
            sides={sides}
            lineups={lineups}
          />
        ) : null}

        <ConsoleStatusPanel
          status={consoleStatus}
          roster={rosterRows}
          queue={{
            items: unconfirmedQueueItems,
            onRetry: ops.retryFailedEvent,
            disabled: commandBlocked,
            isRetryableError: isRetryableGameOperationsErrorCode,
          }}
          actions={{
            takeover: () => void takeOverFromHolder(),
            retryCommand: retryPendingCommand,
            retryExpiry: () => setPeriodExpiryRetry((retry) => retry + 1),
          }}
          actionsDisabled={{
            'retry-command': commandPending || !canOperate || !commandPathOpen,
            'retry-expiry': periodExpiryPending,
          }}
        />

        {commandBar}

        {restCardVisible ? <RestTimerCard api={rest} /> : null}

        {/* 모바일(<768px)에서는 최근 기록(2줄)이 기록 격자 바로 위에 온다. 태블릿(768~1023px)에서는 긴 기록 목록이 격자를 아래로 밀지 않도록 기록 격자를 먼저 둔다. 넓은 화면(1024px+)은 오른쪽 열에 기록을 둔다. */}
        {!isDesktop && isTabletOrDesktop ? (
          <>
            {matchInPlay ? <RecordGrid cells={gridCells} onSelect={handleGridSelect} /> : null}
            {showScheduleSingleColumn ? null : recordsSection}
          </>
        ) : (
          <>
            {isDesktop || showScheduleSingleColumn ? null : recordsSection}
            {matchInPlay ? (
              <div className="mt-auto">
                <RecordGrid cells={gridCells} onSelect={handleGridSelect} />
              </div>
            ) : null}
          </>
        )}

        {/* 출전 명단 편집은 킥오프 전에만 띄운다 — 경기가 시작되면 이 자리는 기록이 차지한다. */}
        {canOperate && !sampleMode && starterLimit !== null && (gameState === 'SCHEDULED' || matchInPlay) ? (
          <StartersPanel gameId={gameId!} sides={sides} lineups={lineups} starterLimit={starterLimit} onError={showToast} onSaved={() => lineupsRefetchRef.current()}
            lockedSideIds={substitutionLockedSideIds} openRequest={startersRequest} />
        ) : null}
        {leaseRequired && gameState === 'SCHEDULED' && renderKickoffChecklist?.({
          gameId: gameId ?? '',
          sides,
          onRosterError: (message) => showToast(message),
          disabled: !canOperate || commandBlocked,
        })}

        {/* 경기가 끝나면 콘솔이 그 자리에서 결과 확정 카드로 이어진다. 권한 안내와 서버 권한 검사는 패널이 맡는다. */}
        {gameEnded && resultReviewEnabled && renderResultReview && gameId !== null
          ? renderResultReview(gameId)
          : null}
      </div>

      {isDesktop && !showScheduleSingleColumn ? recordsSection : null}

      <RestTimerCountdown
        open={moreOpen && moreActions.length > 0}
        restState={rest.state}
        actions={moreActions}
        onClose={() => setMoreOpen(false)}
      />
      {allRecordsOpen ? (
        <BottomSheet open title="기록 전체" onClose={() => setAllRecordsOpen(false)}>
          <div className="pb-2">{renderEventList({ fromSheet: true })}</div>
        </BottomSheet>
      ) : null}
      {startersWarning !== null ? (
        <StartersWarningSheet
          teams={startersWarning.teams}
          disabled={commandBlocked}
          onClose={() => setStartersWarning(null)}
          onChoose={() => { setStartersWarning(null); chooseStarters(startersWarning.teams[0]!.sideId); }}
          onStart={() => { setStartersWarning(null); void handleRunCommand('start', {}, undefined, startersWarning.scope); }}
        />
      ) : null}
      {renderAbnormalEndDialog({
        open: abnormalEndOpen,
        sides: gameDetail.data?.sides ?? [],
        submitting: commandBlocked,
        onCancel: () => setAbnormalEndOpen(false),
        onConfirm: ({ reason, note, forfeitSideId }) => {
          setAbnormalEndOpen(false);
          void handleRunCommand('end', {
            outcomeReason: reason,
            outcomeNote: note,
            ...(forfeitSideId !== undefined ? { forfeitSideId } : {}),
          });
        },
      })}
      {restSheetOpen ? (
        <BottomSheet open title="쉬는 시간" onClose={() => setRestSheetOpen(false)}>
          <div className="pb-2">
            {restKind === 'idle' ? (
              <RestTimerPresets
                api={rest}
                scope={restHalftimeScope ?? MANUAL_REST_SCOPE}
                // 하프타임에는 고르는 즉시 화면의 카드가 이어받는다.
                onStarted={restHalftimeScope === null ? undefined : () => setRestSheetOpen(false)}
              />
            ) : (
              <RestTimerCard api={rest} />
            )}
          </div>
        </BottomSheet>
      ) : null}

      {pendingAction && (
        <ActionTargetPicker
          open
          actionLabel={pendingAction.actionLabel}
          actionType={pendingAction.actionType}
          cardColor={pendingAction.cardColor}
          frozen={pendingAction.frozen}
          periodCount={periodCount}
          singleExtra={singleExtra}
          sides={sides}
          lineups={lineups}
          allowTeamOnly={pendingAction.allowTeamOnly}
          onPitchParticipantIds={onPitchParticipantIds}
          substitutedParticipantIds={substitutedParticipantIds}
          substitutionPolicy={gameDetail.data?.substitutionPolicy ?? null}
          substitutionUsedBySideId={substitutionUsedBySideId}
          substitutionWindowsBySideId={substitutionWindowsBySideId}
          duringBreak={pendingAction.duringBreak}
          sentOffParticipantIds={sentOffParticipantIds}
          sentOffRedCards={sentOffRedCards}
          teamFoulChoice={
            cardTeamFoulChoice
              ? {
                  foulsOf: (sideId) => deriveFoulCounts(ops.liveEvents, pendingAction.frozen.period, foulFromPeriod(pendingAction.frozen.period))[sideId] ?? 0,
                  skipFor: (participantId) =>
                    pendingAction.cardColor === 'RED' && hasTwoYellows(ops.liveEvents, ops.queue.items, participantId),
                }
              : undefined
          }
          yellowsHeld={(participantId) => yellowsHeldBeforeSendOff(ops.liveEvents, ops.queue.items, participantId)}
          cardBlocked={(participantId, color) => isCardAfterSendOff(ops.liveEvents, ops.queue.items, participantId, color)}
          lineupPositions={gameDetail.data?.lineupConfig?.positions}
          onRefreshLineups={() => void lineupsQuery.refetch()}
          refreshingLineups={lineupsQuery.isFetching === true}
          onCommit={handleCommit}
          onCommitSubstitutions={(inputs) => void submitBatch(inputs, `${inputs.length}명 교체`)}
          onCommitPenalty={gameDetail.data?.stoppageTime === true ? (inputs) => void submitBatch(inputs, '페널티킥') : undefined}
          starterLimit={starterLimit}
          onChooseStarters={sampleMode ? undefined : (sideId) => { setPendingAction(null); chooseStarters(sideId); }}
          onCancel={() => setPendingAction(null)}
        />
      )}
      {editTarget !== null && ops.correctEventTime !== undefined ? (
        <EventTimeCorrectionSheet
          open
          mode="operator"
          playerChange={
            canOperate && matchInPlay && editLinked.length === 0 && ops.changeEventPlayer !== undefined && isPlayerChangeable(editTarget)
              ? {
                  noun: eventTypeLabel(editTarget),
                  assistParticipantId: editTarget.assistParticipantId,
                  ...playerChangeCandidates({ event: editTarget, events: ops.liveEvents, sides, lineups, sentOffRedCards, periodCount, singleExtra }),
                  onSubmit: (participantId) => changePlayer(editTarget, participantId),
                  failureMessage: (err) =>
                    isGloballyHandledError(err) ? null : describeError(err, '선수를 바꾸지 못했어요. 다시 시도해 주세요.'),
                }
              : undefined
          }
          teamFoulChange={
            canOperate && matchInPlay && teamFoulCard !== null
              ? {
                  otherFouls:
                    (deriveFoulCounts(ops.liveEvents, teamFoulCard.period, foulFromPeriod(teamFoulCard.period))[teamFoulCard.sideId ?? ''] ?? 0) -
                    (teamFoulCard.payload.teamFoul === false ? 0 : 1),
                  selected: teamFoulCard.payload.teamFoul !== false,
                  secondYellow: editLinked.length > 0,
                  onSubmit: (teamFoul) => changeTeamFoul(teamFoulCard, teamFoul),
                  failureMessage: (err) =>
                    isGloballyHandledError(err) ? null : describeError(err, '팀 파울을 바꾸지 못했어요. 다시 시도해 주세요.'),
                }
              : undefined
          }
          title={`${editLinked.length > 0 ? SECOND_YELLOW_RED_LABEL : eventTypeLabel(editTarget)} 기록 고치기`}
          summary={eventTimeSummary(editTarget, sides, lineups, editLinked.length > 0 ? SECOND_YELLOW_RED_LABEL : eventTypeLabel(editTarget))}
          linkedNotice={editLinked.length > 0 ? '옐로카드와 레드카드가 함께 옮겨져요.' : undefined}
          periodLabel={periodLabel(editTarget.period, periodCount, singleExtra)}
          currentClockMs={collectEventTimeCorrections(ops.liveEvents).get(editTarget.id)?.currentClockMs ?? editTarget.clockMs}
          maxClockMs={eventClockUpperBoundMs({
            configuredMinutes: gameDetail.data?.periodDurations?.[editTarget.period - 1]?.durationMinutes ?? null,
            period: gameDetail.data?.periods.find((period) => period.number === editTarget.period) ?? null,
            nowMs: Date.now(),
          })}
          onSubmit={async ({ clockMs, reason }) => {
            if (editLinked.length === 0) {
              await ops.correctEventTime?.({ eventId: editTarget.id, clockMs, reason });
              return;
            }
            // 합친 줄은 옐로, 이어서 레드를 같은 시각으로 옮긴다(저장은 이벤트마다 따로라 두 번 부른다). 이미 그 시각인 기록은
            // 건너뛴다 — 앞 호출만 성공하고 멈춘 뒤 다시 정정해도 레드만 옮겨지도록.
            const corrections = collectEventTimeCorrections(ops.liveEvents);
            const targets = [...editLinked, editTarget].filter(
              (event) => (corrections.get(event.id)?.currentClockMs ?? event.clockMs) !== clockMs,
            );
            for (const [index, event] of targets.entries()) {
              try {
                await ops.correctEventTime?.({ eventId: event.id, clockMs, reason });
              } catch (err) {
                if (index === 0) throw err;
                throw new Error(
                  `옐로카드 시각은 옮겼지만 레드카드 시각은 못 옮겼어요. ${eventTimeCorrectionErrorMessage(err)} 다시 고치면 레드카드만 옮겨요.`,
                );
              }
            }
          }}
          onRequestCancelRecord={() => {
            const target = editTarget;
            setEditTarget(null);
            setEditLinked([]);
            void handleReverseEvent(target);
          }}
          cancelLabel={editLinked.length > 0 ? '경고 누적 퇴장 취소하기' : undefined}
          onClose={() => {
            setEditTarget(null);
            setEditLinked([]);
          }}
        />
      ) : null}
      {assistTarget ? (
        <AssistPickerSheet
          open
          event={assistTarget.event}
          scorerName={playerLabel(assistTarget.event.participantId, lineups)}
          teamName={sides.find((side) => side.id === assistTarget.event.sideId)?.displayNameSnapshot}
          whenLabel={`${periodPrefix(assistTarget.event.period, periodCount, singleExtra)}${formatMatchClock(assistTarget.event.clockMs)}`}
          teammates={teammatesForSide(assistTarget.event.sideId, lineups, assistTarget.event.participantId)}
          sentOffRedCards={sentOffRedCards}
          periodCount={periodCount}
          singleExtra={singleExtra}
          onAttach={(assistParticipantId) => attachAssist(assistTarget.event, assistParticipantId)}
          failureMessage={(err, fallback) => (isGloballyHandledError(err) ? null : describeError(err, fallback))}
          onClose={() => setAssistTarget(null)}
        />
      ) : null}
      {/* 과제 2 — 승부차기 킥 입력 패널. `penaltyKicks !== null`이면 패널이
          열려 있다는 뜻(빈 배열 포함) — `handleStartPenaltyShootout`의
          `setPenaltyKicks([])`가 이 조건을 처음 참으로 만든다. */}
      {penaltyKicks !== null && sides.length === 2 && leaseRequired && renderPenaltyShootoutPanel?.({
        sides,
        kicks: penaltyKicks,
        firstKickSideId,
        onSelectFirstKicker: setFirstKickSideId,
        onRecordKick: handleRecordPenaltyKick,
        onUndoLastKick: handleUndoPenaltyKick,
        onFinish: (options) => void handleFinishPenaltyShootout(options),
        onCancel: handleCancelPenaltyShootout,
        regulationScoreBySideId: scoreBySideId,
        policy: penaltyPolicy,
        finishing: commandBlocked,
      })}
      {confirmModal}
      {isWide ? <EventToasts toasts={toasts} onDismiss={dismiss} onPause={pause} onResume={resume} /> : null}
    </div>
  );
}

/**
 * 승부차기 점수는 `{home, away}` 로 저장되는데 헤더는 `sides` **배열 순서**로 좌우를
 * 정한다(제목 줄 "A vs B"와 순서를 맞추기 위해 홈/원정을 임의로 가정하지 않는다는
 * 기존 규칙). 두 규칙이 어긋나면 정규 점수와 승부차기의 좌우가 뒤바뀌어 보이므로,
 * 배열 순서로 늘어놓되 값은 `sideKey` 로 골라 항상 같은 팀을 가리키게 한다.
 */
function penaltyScoreForSide(
  side: { sideKey: GameSideKey },
  penalties: { home: number; away: number },
): number {
  return side.sideKey === 'HOME' ? penalties.home : penalties.away;
}

/** 테스트 전용 export — 순수 로직이라 OperateConsole 전체를 렌더링하지 않고
 * 이 함수 하나만 검증한다(lineup-revision-state-consistency 회귀 테스트). */
export function teammatesForSide(
  sideId: string | null,
  lineups: readonly GameLineup[],
  excludeParticipantId: string | null,
): readonly GameLineupParticipant[] {
  if (sideId === null) return [];
  // 선수 시트(`LineupGrid`)와 같은 명단을 봐야 한다 — 규칙이 갈리면 시트에 없는 선수가 어시스트 후보로 뜬다.
  return rosterForSide(lineups, sideId).filter((participant) => participant.id !== excludeParticipantId);
}

/** 카드 기록 토스트에 덧붙이는 말 — 방금 고른 답을 그 자리에서 다시 확인하게 한다. 묻지 않은 기록이면 빈 문자열. */
function teamFoulNote(input: EventCaptureCommitInput): string {
  if (typeof input.payload.teamFoul !== 'boolean') return '';
  return input.payload.teamFoul ? '팀 파울에 넣었어요. ' : '팀 파울에 넣지 않았어요. ';
}

/**
 * "고치기"의 팀 파울 탭이 고칠 카드. 합친 줄(경고 누적 퇴장)은 두 번째 옐로이고, 짝을 못 찾아 따로 보이는
 * 경고 누적 레드는 팀 파울로 세지 않으므로 없다. 시트를 연 뒤 바뀐 값을 읽도록 지금 목록에서 다시 찾는다.
 */
function teamFoulCardOf(
  target: GameEventRecord | null,
  linked: readonly GameEventRecord[],
  events: readonly GameEventRecord[],
): GameEventRecord | null {
  const picked = linked[0] ?? target;
  const card = picked === null ? undefined : events.find((event) => event.id === picked.id);
  if (card === undefined || card.type !== 'CARD' || card.sideId === null || isAccumulatedRed(events, card)) return null;
  return card;
}

function isPlayerChangeable(event: GameEventRecord): boolean {
  return event.type === 'GOAL' || event.type === 'OWN_GOAL' || event.type === 'CARD' || event.type === 'FOUL';
}

/**
 * "선수 바꾸기" 후보. 자책골은 점수를 얻은 팀의 상대 팀 명단이다. 카드는 다른 카드가 살아 있는 선수가 얽히면
 * 경고 누적의 짝이 깨지므로 서버(`EVENT_PLAYER_CARD_CONFLICT`)와 같은 기준으로 미리 막는다.
 */
function playerChangeCandidates({
  event,
  events,
  sides,
  lineups,
  sentOffRedCards,
  periodCount,
  singleExtra,
}: {
  readonly event: GameEventRecord;
  readonly events: readonly GameEventRecord[];
  readonly sides: ReadonlyArray<{ readonly id: string }>;
  readonly lineups: readonly GameLineup[];
  readonly sentOffRedCards: ReadonlyMap<string, SentOffRedCard>;
  readonly periodCount: number | null | undefined;
  readonly singleExtra: boolean;
}): Pick<EventPlayerChangePanelProps, 'candidates' | 'blockedReason'> {
  const sideId = event.type === 'OWN_GOAL' ? (sides.find((side) => side.id !== event.sideId)?.id ?? null) : event.sideId;
  const reversedIds = new Set(events.map((item) => item.reversesEventId));
  const cardHolders = new Set(
    event.type === 'CARD'
      ? events.filter((item) => item.type === 'CARD' && item.id !== event.id && !reversedIds.has(item.id)).map((item) => item.participantId)
      : [],
  );
  if (event.participantId !== null && cardHolders.has(event.participantId)) {
    return {
      candidates: [],
      blockedReason: '이 선수는 다른 카드도 있어서 선수를 바꿀 수 없어요. 기록을 취소하고 다시 기록해 주세요.',
    };
  }
  const candidates = teammatesForSide(sideId, lineups, null).map((participant) => {
    if (participant.id === event.participantId) return { participant, note: '지금 선수', disabled: true };
    if (cardHolders.has(participant.id)) return { participant, note: '다른 카드 있음', disabled: true };
    const red = sentOffRedCards.get(participant.id);
    return {
      participant,
      note: participant.id === event.assistParticipantId ? '어시스트한 선수' : undefined,
      sentOffWhen:
        red !== undefined && wasSentOffAt(red, event) ? `${periodPrefix(red.period, periodCount, singleExtra)}${formatMatchClock(red.clockMs)}` : undefined,
    };
  });
  return { candidates };
}

/** 더보기 시트가 열려 있고 쉬는 시간이 흐르는 동안만 1초마다 남은 시간을 갱신한다 — 콘솔 루트 재렌더를 막는다. */
function RestTimerCountdown({
  open,
  restState,
  actions,
  onClose,
}: {
  readonly open: boolean;
  readonly restState: RestTimerState;
  readonly actions: readonly ActionSheetAction[];
  readonly onClose: () => void;
}) {
  const [, setTick] = useState(0);
  const isRunning = open && restState.kind === 'running';
  useEffect(() => {
    if (!isRunning) return;
    const interval = setInterval(() => setTick((tick) => tick + 1), 1_000);
    return () => clearInterval(interval);
  }, [isRunning]);

  const resolvedActions =
    isRunning && restState.kind === 'running'
      ? actions.map((action) =>
          action.key === 'rest-timer'
            ? { ...action, description: `${formatRestCountdown(Math.max(0, restState.endAtMs - Date.now()))} 남았어요` }
            : action,
        )
      : actions;

  return <ActionSheet open={open && resolvedActions.length > 0} title="더보기" actions={resolvedActions} onClose={onClose} />;
}

/** 다른 운영자(또는 내 다른 화면)가 쥐고 있어 보기 모드인 거부 코드. 자동 재요청하지 않는다. */
const TAKEOVER_HANDOFF_CODES: ReadonlySet<string> = new Set(['TAKEOVER_HELD', 'TAKEOVER_SUPERSEDED']);
