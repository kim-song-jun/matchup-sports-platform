'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/v1-ui/button';
import { extractOperatorErrorMessageUnlessGated } from '@/lib/error-message';
import { FOCUSABLE_SELECTOR, useModalA11y } from '@/components/v1-ui/use-modal-a11y';
import { formatMatchClock } from '@/lib/game-operations-clock';
import { wasSentOffAt, type SentOffRedCard } from '@/lib/on-pitch-state';
import type { GameEventRecord, GameLineupParticipant } from '@/types/game-operations';
import { jerseyText } from './player-label';
import { participantIdentityName } from './participant-identity';
import { periodPrefix } from './period-label';
import { SentOffConfirmPanel } from './sent-off-confirm-panel';

export interface AssistPickerSheetProps {
  readonly open: boolean;
  readonly event: GameEventRecord;
  readonly scorerName: string;
  /** 어느 팀 골인지 — 엉뚱한 골에 어시스트를 다는 사고를 막는 맥락. */
  readonly teamName?: string;
  /** 언제 넣은 골인지(예: "전반 12:03"). 같은 선수가 여러 번 넣었을 때 구분한다. */
  readonly whenLabel?: string;
  readonly teammates: readonly GameLineupParticipant[];
  /** 레드카드를 받은 선수와 그 시각. 골 **이전(같은 시각 포함)에** 퇴장한 선수를 고르면 어시스트로 올리기 전에
   * 한 번 더 확인한다 — 어시스트는 골 뒤에 붙이는 기록이라, 골 이후에 퇴장한 선수는 정상이므로 시각으로 가른다. */
  readonly sentOffRedCards?: ReadonlyMap<string, SentOffRedCard>;
  /** 정규 피리어드 수 — 확인 문구의 퇴장 시각 말머리("후반")에 쓴다. */
  readonly periodCount?: number | null;
  readonly onAttach: (assistParticipantId: string) => Promise<void>;
  /** `onAttach` 실패를 시트 안 문구로 바꾼다. null 이면 안내 창이 따로 뜨는 오류라 시트에 그리지 않는다. 생략하면 운영자 화면 기본 문구. */
  readonly failureMessage?: (err: unknown, fallback: string) => string | null;
  readonly onClose: () => void;
}

/**
 * action-target-picker.tsx의 시각 언어를 재사용하되,
 * "이미 확정된 GOAL을 되돌리고 어시스트를 넣어 재기록한다"는 두 단계 조작을
 * 사용자에게는 한 번의 선택으로 보여준다.
 */
export function AssistPickerSheet({
  open,
  event,
  scorerName,
  teamName,
  whenLabel,
  teammates,
  sentOffRedCards,
  periodCount,
  onAttach,
  failureMessage = extractOperatorErrorMessageUnlessGated,
  onClose,
}: AssistPickerSheetProps) {
  const [pending, setPending] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  // 골 시점에 이미 퇴장해 있던 선수를 골랐을 때 "그래도 추가할까요?"를 기다리는 선택. 이 동안 목록 자리에 확인 패널이 뜬다.
  const [sentOffPending, setSentOffPending] = useState<GameLineupParticipant | null>(null);
  /* 목록이 실제로 넘칠 때만 아래쪽 페이드와 "아래로 더 있어요"를 켠다. 예전에는
     둘 다 무조건 켜져 있어(페이드는 상시, 문구는 `teammates.length > 4` 어림짐작),
     4명이 딱 들어맞는 화면에서도 마지막 선수가 반쯤 지워져 "잘렸다"처럼 보였다
     (2026-08-18 390px 실화면). 초깃값은 측정 전에도 그럴듯한 어림짐작을 쓰고,
     마운트 뒤 실제 scrollHeight 로 덮어쓴다. */
  const listRef = useRef<HTMLDivElement>(null);
  const [listOverflows, setListOverflows] = useState(teammates.length > 4);
  const measureOverflow = useCallback(() => {
    const el = listRef.current;
    if (el === null) return;
    setListOverflows(el.scrollHeight > el.clientHeight + 1);
  }, []);
  useEffect(() => {
    measureOverflow();
    const el = listRef.current;
    if (el === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measureOverflow);
    observer.observe(el);
    return () => observer.disconnect();
    // 퇴장 확인 패널이 목록을 걷어 냈다가 돌려놓으면 새 요소이므로 다시 잰다.
  }, [measureOverflow, teammates.length, sentOffPending]);
  const [error, setError] = useState<string | null>(null);

  // ESC·focus trap·스크롤 잠금·포커스 복원을 공용 훅에 맡긴다. 이 시트에는
  // 그 넷이 전부 없었다 — Tab 이 뒤 화면으로 새고, 닫아도 포커스가 돌아오지
  // 않으며, 뒤 콘솔이 같이 스크롤됐다.
  // 렌더 게이트는 open 그대로 둔다: 부모도 조건부로 마운트하므로 mounted 로
  // 바꾸면 퇴장 애니메이션이 없는데 아무것도 안 보이는 지연만 생긴다.
  const { dialogRef, onBackdropClick } = useModalA11y<HTMLElement, HTMLDivElement>({
    open,
    onClose,
    pending: pending !== null,
  });

  // 확인 패널이 목록을 걷어 내면 방금 누른 선수 버튼이 사라져 포커스가 body 로 떨어진다. 목록으로 돌아올 때
  // 처음 열었을 때와 같은 첫 컨트롤로 옮긴다(ActionTargetPicker 와 같은 방식). "그래도 계속"으로 빠져나가는
  // 경우는 모든 컨트롤이 pending 으로 잠겨 있어 옮길 대상이 없다.
  const wasConfirmingRef = useRef(false);
  useEffect(() => {
    const returnedToList = wasConfirmingRef.current && sentOffPending === null;
    wasConfirmingRef.current = sentOffPending !== null;
    if (returnedToList && open) dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus();
  }, [open, sentOffPending, dialogRef]);

  if (!open) return null;

  // Copilot review (PR #276): the parent conditionally renders this sheet
  // (`{assistTarget ? <AssistPickerSheet ... /> : null}`), so calling
  // onClose() actually unmounts it, not just hides it. If the backdrop/X
  // close it while pick() is still awaiting onAttach, the finally/catch
  // below would setState on an unmounted component and, worse, any failure
  // would never reach the user. Block the close paths while a pick is in
  // flight instead.
  //
  // Issue #376: attachAssist() used to be a two-step reverse-then-resubmit
  // (this comment originally warned about a reversed-but-not-yet-resubmitted
  // goal if closed mid-flight) -- it is now a single atomic
  // `ops.assignAssist` REST call (`GamesService.assignGoalAssist`), so an
  // interrupted pick can no longer leave the goal in a half-reversed state.
  // The in-flight guard itself stays: setState-after-unmount and a silently
  // dropped failure are still worth preventing for any async call here.
  const closeIfIdle = () => {
    if (pending === null) onClose();
  };

  const pick = async (teammate: GameLineupParticipant) => {
    setPending(teammate.id);
    setError(null);
    try {
      await onAttach(teammate.id);
      onClose();
    } catch (err) {
      // 활동 정보·휴대폰 인증 게이트는 안내 창이 따로 알려 주니 시트 안에 같은 뜻의 오류를 겹쳐 그리지 않는다.
      setError(failureMessage(err, '어시스트를 추가하지 못했어요. 다시 시도해 주세요.'));
    } finally {
      setPending(null);
    }
  };

  // 골을 넣은 시각에 이미 퇴장해 있던 선수는 어시스트로 올리기 전에 한 번 더 확인한다.
  const choose = (teammate: GameLineupParticipant) => {
    if (wasSentOffAt(sentOffRedCards?.get(teammate.id), { period: event.period, clockMs: event.clockMs })) {
      setSentOffPending(teammate);
      return;
    }
    void pick(teammate);
  };
  const sentOffRed = sentOffPending === null ? undefined : sentOffRedCards?.get(sentOffPending.id);

  const filteredTeammates = (() => {
    const keyword = searchQuery.trim().toLowerCase();
    if (!keyword) return teammates;
    return teammates.filter((teammate) => {
      const display = `${jerseyText(teammate.jerseyNumber)} ${participantIdentityName(teammate)}`.toLowerCase();
      return display.includes(keyword);
    });
  })();

  return (
    <div
      className="tm-modal-scrim fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim-dark-32)] sm:items-center sm:p-4"
      onClick={onBackdropClick}
    >
      {/* max-h-[85vh] + flex 컬럼: 헤더와 "어시스트 없이 두기"는 고정하고 선수 목록만
          스크롤한다. 예전에는 목록에 max-h-56(224px) 고정값만 걸려 있어, 화면이 아무리
          커도 5명이 넘으면 아래가 잘리고 더 있다는 신호조차 없었다(2026-08-18 실화면). */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="assist-picker-title"
        className="tm-modal-panel flex max-h-[85vh] w-full max-w-[440px] flex-col rounded-t-2xl bg-[var(--card-surface)] p-5 pb-[calc(1.25rem+var(--v1-shell-safe-bottom,0px))] shadow-[var(--shadow-modal)] sm:max-w-[520px] sm:rounded-2xl"
      >
        <div className="mb-1 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 id="assist-picker-title" className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">
              {scorerName}의 골, 어시스트한 선수는?
            </h2>
            {teamName || whenLabel ? (
              <p className="mt-0.5 truncate text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                {[teamName, whenLabel].filter(Boolean).join(' · ')}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={closeIfIdle}
            disabled={pending !== null}
            aria-label="닫기"
            className="flex h-11 w-11 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-soft)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {error ? (
          <p role="alert" className="mb-2 text-[length:var(--font-size-caption)] font-medium text-[var(--red700)]">
            {error}
          </p>
        ) : null}
        {/* 가장 흔한 판단은 "어시스트가 없었다" 이다. 예전에는 그 경우 X(닫기)를 눌러야
            했는데, 그게 "어시스트 없음"인지 "골 기록 취소"인지 화면에 적혀 있지 않았다.
            골은 이미 기록돼 있으므로 이 버튼은 그대로 닫기와 같은 동작이되, 무엇을
            선택하는 것인지 이름을 준다. */}
        {sentOffPending !== null ? (
          <SentOffConfirmPanel
            playerName={participantIdentityName(sentOffPending)}
            sentOffWhen={
              sentOffRed === undefined ? null : `${periodPrefix(sentOffRed.period, periodCount)}${formatMatchClock(sentOffRed.clockMs)}`
            }
            noun="어시스트"
            verb="추가"
            onBack={() => setSentOffPending(null)}
            onContinue={() => {
              const chosen = sentOffPending;
              setSentOffPending(null);
              void pick(chosen);
            }}
          />
        ) : (
          <>
            <button
              type="button"
              onClick={closeIfIdle}
              disabled={pending !== null}
              className="mb-2 min-h-[44px] w-full shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] px-4 text-[var(--text-strong)] transition-colors hover:bg-[var(--card-surface)] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
            >
              <span className="text-[length:var(--font-size-body-sm)] font-bold">어시스트 없이 두기</span>
            </button>
            {teammates.length >= 6 ? (
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="선수 이름·등번호 검색"
                aria-label="선수 이름·등번호 검색"
                className="mb-2 min-h-[44px] w-full shrink-0 rounded-[var(--radius-input)] border border-[var(--list-row-border)] bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:border-[var(--blue500)] focus:bg-[var(--card-surface)] focus:outline-none"
              />
            ) : null}
            <div
              ref={listRef}
              className={`grid min-h-0 flex-1 grid-cols-1 content-start gap-2 overflow-y-auto sm:grid-cols-2 ${
                listOverflows ? '[mask-image:linear-gradient(to_bottom,black_calc(100%-24px),transparent)]' : ''
              }`}
              role="list"
            >
              {filteredTeammates.length === 0 ? (
                <p className="col-span-full py-4 text-center text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
                  조건에 맞는 선수가 없어요
                </p>
              ) : (
                filteredTeammates.map((teammate) => (
                  <Button
                    key={teammate.id}
                    size="md"
                    variant="outline"
                    loading={pending === teammate.id}
                    disabled={pending !== null}
                    onClick={() => choose(teammate)}
                  >
                    <span className="inline-block min-w-[1.25rem] text-right tabular-nums text-[var(--text-muted)]">
                      {jerseyText(teammate.jerseyNumber)}
                    </span>
                    {participantIdentityName(teammate)}
                  </Button>
                ))
              )}
            </div>
            {listOverflows ? (
              <p className="mt-1 shrink-0 text-center text-[length:var(--font-size-caption)] text-[var(--text-muted)]" aria-hidden="true">
                아래로 더 있어요
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
