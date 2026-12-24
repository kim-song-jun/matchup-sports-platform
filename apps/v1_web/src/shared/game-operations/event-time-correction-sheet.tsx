'use client';

import { useId, useRef, useState } from 'react';
import { Lock, Minus, Plus } from 'lucide-react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { Button } from '@/components/v1-ui/button';
import { formatMatchClock } from '@/lib/game-operations-clock';
import {
  MINUTE_STEP_MS,
  SECOND_STEP_MS,
  correctionCtaLabel,
  correctionRangeError,
  correctionRangeHint,
  eventTimeCorrectionErrorMessage,
  isClockInRange,
  parseTypedClock,
} from '@/lib/event-time-correction';
import { isGloballyHandledError } from '@/lib/error-message';
import { EventPlayerChangePanel, type EventPlayerChangePanelProps } from './event-player-change-panel';
import { TeamFoulChangePanel, type TeamFoulChangePanelProps } from './team-foul-choice';

export const EVENT_TIME_REASON_MAX_LENGTH = 200;

// globals.css 의 unlayered `button { font: inherit }` 리셋이 Tailwind 레이어 유틸(text-[...]·font-bold)을
// 눌러 버튼 글자가 16px/400 으로 렌더된다(pagination-bar.test.tsx 와 같은 원인). 인라인 style 로 지정한다.
export const TAB_FONT = { fontSize: 'var(--font-size-body-sm)', fontWeight: 700 } as const;
export const CLOCK_FONT = { fontSize: 'calc(var(--font-size-heading) * 1.75)', fontWeight: 800 } as const;

type SheetTab = 'teamFoul' | 'player' | 'time' | 'cancel';

const TAB_LABEL: Record<SheetTab, string> = { teamFoul: '팀 파울', player: '선수 바꾸기', time: '시각 고치기', cancel: '기록 취소' };

export interface EventTimeCorrectionSheetProps {
  readonly open: boolean;
  /** `operator`: 확정 전 운영 콘솔 / `admin`: 확정 뒤 플랫폼 어드민(사유 필수). */
  readonly mode: 'operator' | 'admin';
  /** 시트 제목 — 예: "옐로카드 기록 수정". */
  readonly title: string;
  /** 요약 한 줄 — 예: "2 한달 · 오렌지 FS". */
  readonly summary: string;
  /** 정정은 같은 피리어드 안에서만 된다 — "전반"·"후반"·"경기". */
  readonly periodLabel: string;
  /** 지금 유효한 기록 시각(ms). CTA 의 "→ 앞" 값이다. */
  readonly currentClockMs: number;
  /** 정정 상한(ms). 모르면 null — 서버가 판정한다. */
  readonly maxClockMs: number | null;
  /** 정정 저장. 실패하면 throw — 시트가 해요체 안내를 보여 주고 열어 둔다. */
  readonly onSubmit: (input: { clockMs: number; reason: string }) => Promise<void>;
  /** 운영 콘솔 전용: "기록 취소" 탭의 실행. 없으면(`cancelOptions` 도 없으면) 탭 없이 시간 정정만 보인다. */
  readonly onRequestCancelRecord?: () => void;
  /**
   * 이 기록과 **함께 옮겨지는** 기록이 있다는 안내 한 줄(요약 줄 아래) — 경고 누적 퇴장 합친 줄은 옐로와 레드를 같은
   * 시각으로 옮기므로 "옐로카드와 레드카드가 함께 옮겨져요."를 알린다. 없으면 그 줄이 없다.
   */
  readonly linkedNotice?: string;
  /**
   * "기록 취소" 탭의 선택지. 있으면 단일 "이 기록 취소하기" 대신 선택지마다 버튼을 낸다 — 합친 줄은 "레드카드만
   * 취소"와 "옐로·레드 모두 취소"로 갈린다. 앞쪽일수록 되돌림이 가벼운 선택지다.
   */
  readonly cancelOptions?: ReadonlyArray<{ readonly label: string; readonly onSelect: () => void }>;
  /**
   * 운영 콘솔 전용: "선수 바꾸기" 탭. 경기 중인 골·자책골·카드·파울에만 준다. "팀 파울" 탭이 없으면 이 탭이 처음 열린다.
   */
  readonly playerChange?: Omit<EventPlayerChangePanelProps, 'onDone' | 'onPendingChange'>;
  /** 운영 콘솔 전용: "팀 파울" 탭. 경기 중인 풋살 카드에만 준다. 있으면 이 탭이 처음 열린다. */
  readonly teamFoulChange?: Omit<TeamFoulChangePanelProps, 'onDone' | 'onPendingChange'>;
  readonly onClose: () => void;
}

function clampToRange(clockMs: number, maxClockMs: number | null): number {
  const floored = Math.max(0, clockMs);
  return maxClockMs === null ? floored : Math.min(floored, maxClockMs);
}

/**
 * MD-QA #187 — 기록된 사건의 시각 정정 바텀시트(사용자 선택: B안).
 *
 * 큰 시각 + 44px 둥근 ± 버튼(분 1 / 초 10)으로 맞추고, 큰 폭 이동은 시각을 탭해 숫자로 직접
 * 입력한다. 범위 밖이거나 그대로면 CTA 가 비활성이고 안내 문구가 오류색·오류 문장으로 바뀐다.
 * 컬러만으로 전하지 않는다 — 문장이 함께 바뀌고 `aria-invalid`·`aria-describedby` 로 이어 둔다.
 */
export function EventTimeCorrectionSheet({
  open,
  mode,
  title,
  summary,
  periodLabel,
  currentClockMs,
  maxClockMs,
  onSubmit,
  onRequestCancelRecord,
  linkedNotice,
  cancelOptions,
  playerChange,
  teamFoulChange,
  onClose,
}: EventTimeCorrectionSheetProps) {
  const idPrefix = useId();
  const hintId = `${idPrefix}-hint`;
  const reasonId = `${idPrefix}-reason`;
  const tabId = (key: SheetTab) => `${idPrefix}-tab-${key}`;
  const panelId = `${idPrefix}-panel`;
  const tabs: readonly SheetTab[] = [
    ...(teamFoulChange === undefined ? [] : (['teamFoul'] as const)),
    ...(playerChange === undefined ? [] : (['player'] as const)),
    'time',
    'cancel',
  ];
  const [selectedTab, setTab] = useState<SheetTab>(tabs[0]);
  // 시트를 연 사이 경기가 끝나면 팀 파울·선수 바꾸기가 사라진다 — 시각 고치기로 물러난다.
  const tab: SheetTab = tabs.includes(selectedTab) ? selectedTab : 'time';
  const [clockMs, setClockMs] = useState(currentClockMs);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [draftInvalid, setDraftInvalid] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draftMessageId = useId();
  const typedInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const showTabs = mode === 'operator' && (onRequestCancelRecord !== undefined || cancelOptions !== undefined);
  const inRange = isClockInRange(clockMs, maxClockMs);
  const unchanged = clockMs === currentClockMs;
  const trimmedReason = reason.trim();
  const reasonMissing = mode === 'admin' && trimmedReason.length === 0;
  const canSubmit = inRange && !unchanged && !reasonMissing && !pending;
  const isAdmin = mode === 'admin';

  const step = (deltaMs: number) => {
    setError(null);
    setClockMs((value) => clampToRange(value + deltaMs, maxClockMs));
  };

  const beginTyping = () => {
    if (pending) return;
    setDraft('');
    setDraftInvalid(false);
    setEditing(true);
    // 입력창이 그려진 다음 프레임에 포커스한다.
    window.requestAnimationFrame(() => typedInputRef.current?.focus());
  };

  const commitTyping = () => {
    const parsed = parseTypedClock(draft);
    if (draft.trim().length > 0 && parsed === null) {
      setDraftInvalid(true);
      return;
    }
    if (parsed !== null) {
      setError(null);
      // 범위 밖 값도 그대로 보여 준다 — 눌러서 지워 버리면 무엇이 틀렸는지 알 수 없다. CTA 가 막고 안내가 말한다.
      setClockMs(parsed);
    }
    setEditing(false);
    setDraftInvalid(false);
  };

  const submit = async () => {
    if (!canSubmit) return;
    setPending(true);
    setError(null);
    try {
      await onSubmit({
        clockMs,
        reason: isAdmin
          ? trimmedReason
          : `경기 중 기록 시각 고치기 (${formatMatchClock(currentClockMs)} → ${formatMatchClock(clockMs)})`,
      });
      onClose();
    } catch (err) {
      // 활동 정보·휴대폰 인증 게이트는 안내 창이 따로 알린다 — 같은 뜻을 시트에 또 싣지 않는다.
      setError(isGloballyHandledError(err) ? null : eventTimeCorrectionErrorMessage(err));
      setPending(false);
    }
  };

  const hintIsError = !inRange;
  const roundButton =
    'flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-soft)] text-[var(--text-strong)] transition-colors hover:bg-[var(--card-surface)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue500)] disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <BottomSheet open onClose={pending ? () => undefined : onClose} title={title}>
      <div className="flex flex-col gap-3.5 pt-1">
        <div className="flex items-center gap-2">
          <p style={{ overflowWrap: 'anywhere' }} className="min-w-0 flex-1 break-keep text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-body)]">
            {summary}
          </p>
          {isAdmin ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--surface-soft)] px-2 py-0.5 text-[length:var(--font-size-caption)] font-bold text-[var(--text-strong)]">
              <Lock size={11} aria-hidden="true" />
              확정된 결과
            </span>
          ) : (
            <span className="shrink-0 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              기록 {periodLabel} {formatMatchClock(currentClockMs)}
            </span>
          )}
        </div>

        {linkedNotice !== undefined && tab !== 'teamFoul' ? (
          <p className="text-[length:var(--font-size-caption)] font-semibold text-[var(--blue700)]">{linkedNotice}</p>
        ) : null}

        {showTabs ? (
          <div
            role="tablist"
            aria-label="기록 고치는 방법"
            className="grid auto-cols-fr grid-flow-col gap-1 rounded-[var(--radius-control)] bg-[var(--surface-soft)] p-1"
          >
            {tabs.map((key, index) => (
              <button
                key={key}
                id={tabId(key)}
                type="button"
                role="tab"
                aria-selected={tab === key}
                aria-controls={panelId}
                tabIndex={tab === key ? 0 : -1}
                disabled={pending}
                style={TAB_FONT}
                onClick={() => setTab(key)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                    event.preventDefault();
                    const step = event.key === 'ArrowRight' ? 1 : -1;
                    const next = tabs[(index + step + tabs.length) % tabs.length];
                    setTab(next);
                    document.getElementById(tabId(next))?.focus();
                  }
                }}
                className={`min-h-[44px] rounded-[var(--radius-chip)] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue500)] ${
                  tab === key
                    ? 'bg-[var(--card-surface)] text-[var(--text-strong)]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {TAB_LABEL[key]}
              </button>
            ))}
          </div>
        ) : null}

        <div
          id={panelId}
          role={showTabs ? 'tabpanel' : undefined}
          aria-labelledby={showTabs ? tabId(tab) : undefined}
          className="flex flex-col gap-3.5"
        >
          {tab === 'teamFoul' && teamFoulChange !== undefined ? (
            <TeamFoulChangePanel {...teamFoulChange} onPendingChange={setPending} onDone={onClose} />
          ) : tab === 'player' && playerChange !== undefined ? (
            <EventPlayerChangePanel {...playerChange} onPendingChange={setPending} onDone={onClose} />
          ) : tab === 'cancel' && showTabs ? (
            <div className="flex flex-col gap-3">
              <p className="text-[length:var(--font-size-body-sm)] text-[var(--text-body)]">
                {playerChange === undefined ? '시각이 아니라 기록 자체가' : '선수나 시각이 아니라 기록 자체가'} 잘못됐다면 취소하고 올바른 기록을 다시 입력해 주세요. 취소 기록이 감사 로그에 남아요.
              </p>
              {cancelOptions !== undefined ? (
                cancelOptions.map((option, index) => (
                  <Button
                    key={option.label}
                    variant={index === cancelOptions.length - 1 ? 'danger' : 'outline'}
                    size="lg"
                    block
                    onClick={option.onSelect}
                  >
                    {option.label}
                  </Button>
                ))
              ) : (
                <Button variant="danger" size="lg" block onClick={() => onRequestCancelRecord?.()}>
                  이 기록 취소하기
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-center gap-3.5 pt-1.5">
                <span className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-muted)]">
                  {periodLabel}
                </span>
                {editing ? (
                  <div className="flex flex-col items-center gap-1">
                    <input
                      ref={typedInputRef}
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      enterKeyHint="done"
                      value={draft}
                      maxLength={6}
                      aria-label="고칠 시각 숫자로 입력 (예: 930은 9분 30초)"
                      aria-invalid={draftInvalid}
                      aria-describedby={draftMessageId}
                      placeholder={formatMatchClock(clockMs)}
                      onChange={(event) => {
                        setDraft(event.target.value.replace(/\D/g, ''));
                        setDraftInvalid(false);
                      }}
                      onBlur={commitTyping}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          commitTyping();
                        }
                      }}
                      className="h-14 w-40 rounded-xl border border-[var(--blue500)] bg-[var(--card-surface)] text-center text-[length:var(--font-size-heading)] font-extrabold tabular-nums text-[var(--text-strong)] outline-none"
                    />
                    <span
                      id={draftMessageId}
                      className={`text-[length:var(--font-size-caption)] ${draftInvalid ? 'font-semibold text-[var(--red700)]' : 'text-[var(--text-muted)]'}`}
                    >
                      {draftInvalid ? '초는 59까지만 쓸 수 있어요.' : '숫자만 입력해요. 예) 930 → 9:30'}
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={beginTyping}
                    disabled={pending}
                    aria-label={`고칠 시각 ${formatMatchClock(clockMs)}. 눌러서 숫자로 직접 입력`}
                    style={CLOCK_FONT}
                    className="min-h-[56px] rounded-xl px-3 leading-none tracking-tight tabular-nums text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue500)]"
                  >
                    {formatMatchClock(clockMs)}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-[44px_1fr_44px] items-center gap-2">
                <button type="button" className={roundButton} aria-label="1분 빼기" disabled={pending || clockMs <= 0} onClick={() => step(-MINUTE_STEP_MS)}>
                  <Minus size={20} aria-hidden="true" />
                </button>
                <span className="text-center text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">분</span>
                <button type="button" className={roundButton} aria-label="1분 더하기" disabled={pending || (maxClockMs !== null && clockMs >= maxClockMs)} onClick={() => step(MINUTE_STEP_MS)}>
                  <Plus size={20} aria-hidden="true" />
                </button>
              </div>
              <div className="grid grid-cols-[44px_1fr_44px] items-center gap-2">
                <button type="button" className={roundButton} aria-label="10초 빼기" disabled={pending || clockMs <= 0} onClick={() => step(-SECOND_STEP_MS)}>
                  <Minus size={20} aria-hidden="true" />
                </button>
                <span className="text-center text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">초 (10초 단위)</span>
                <button type="button" className={roundButton} aria-label="10초 더하기" disabled={pending || (maxClockMs !== null && clockMs >= maxClockMs)} onClick={() => step(SECOND_STEP_MS)}>
                  <Plus size={20} aria-hidden="true" />
                </button>
              </div>

              <p
                id={hintId}
                className={`text-[length:var(--font-size-caption)] ${hintIsError ? 'font-semibold text-[var(--red700)]' : 'text-[var(--text-muted)]'}`}
              >
                {hintIsError ? correctionRangeError(periodLabel, maxClockMs) : correctionRangeHint(periodLabel, maxClockMs)}
              </p>

              {isAdmin ? (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={reasonId} className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
                    고친 이유 <span className="font-medium text-[var(--text-muted)]">(필수)</span>
                  </label>
                  <textarea
                    id={reasonId}
                    value={reason}
                    maxLength={EVENT_TIME_REASON_MAX_LENGTH}
                    rows={2}
                    disabled={pending}
                    placeholder="예) 심판 기록지 대조 결과 9분 경고"
                    onChange={(event) => setReason(event.target.value)}
                    className="w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue500)]"
                  />
                  <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                    공개 화면과 결과 변경 이력에 반영돼요. 점수·카드 수는 바뀌지 않아요.
                  </p>
                </div>
              ) : null}

              {error !== null ? (
                <p role="alert" className="text-[length:var(--font-size-caption)] font-semibold text-[var(--red700)]">
                  {error}
                </p>
              ) : null}

              <Button
                variant="primary"
                size="lg"
                block
                disabled={!canSubmit}
                loading={pending}
                aria-describedby={hintId}
                onClick={() => void submit()}
              >
                {unchanged ? '시각을 바꾸면 고칠 수 있어요' : correctionCtaLabel(currentClockMs, clockMs)}
              </Button>
            </>
          )}
        </div>
      </div>
    </BottomSheet>
  );
}
