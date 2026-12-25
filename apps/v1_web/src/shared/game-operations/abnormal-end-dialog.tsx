'use client';

import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/v1-ui/button';
import { useModalA11y } from '@/components/v1-ui/use-modal-a11y';
import { type MatchOutcomeReason, matchOutcomeReasonLabel } from '@/lib/match-outcome';

/**
 * 몰수·중단으로 경기를 끝낼 때 **사유를 받는** 다이얼로그.
 *
 * 1차 대회(2026-08-15~16) 회고 "몰수·중단 등 특수 상황 처리". 지금까지 운영자는
 * 몰수를 임의 점수(3-0 등)로 수기 입력하는 수밖에 없었고, 정상 종료와 구분되지 않아
 * **왜 그 점수인지 근거가 시스템에 남지 않았다** — 이의제기가 들어오면 방어할 기록이
 * 없었다는 뜻이다.
 *
 * 2026-08-23 사용자 결정(Q3): 종목별 표준 스코어를 자동 부여하지 않는다. 점수는 그대로
 * 운영자가 정하되 **사유를 필수로** 남긴다. 그래서 이 다이얼로그의 핵심은 예쁜 폼이
 * 아니라 "사유 없이는 확인 버튼이 눌리지 않는다"는 것 하나다 — 서버도 같은 규칙을
 * 강제한다(GAME_OUTCOME_NOTE_REQUIRED). 프런트 가드만 두면 API 직접 호출로 그대로
 * 우회되므로 양쪽에 둔다.
 *
 * 기존 `useConfirm` 을 쓰지 않은 이유: 그건 boolean 만 돌려주는 확인 모달이라 자유
 * 텍스트를 받을 수 없다. 사유 입력이 이 기능의 전부라 확인 모달로는 대체 불가다.
 */

/** 이 다이얼로그가 고르는 값이 곧 검토·공개 화면에 표시되는 값이다 — 같은 타입을 쓴다. */
export type AbnormalEndReason = MatchOutcomeReason;

/** 라벨은 `lib/match-outcome` 한 곳에서 가져온다 — 여기에 문구를 따로 적으면 운영자가
 *  고른 이름과 관전자가 보는 이름이 갈린다. 힌트 문장은 이 화면에서만 쓰이므로 여기 둔다. */
const REASON_OPTIONS: ReadonlyArray<{ value: AbnormalEndReason; label: string; hint: string }> = [
  { value: 'FORFEIT', label: matchOutcomeReasonLabel('FORFEIT'), hint: '한 팀이 경기를 수행하지 않아 종결해요.' },
  { value: 'ABANDONED', label: matchOutcomeReasonLabel('ABANDONED'), hint: '날씨·사고 등으로 끝까지 진행하지 못했어요.' },
];

export interface AbnormalEndDialogProps {
  readonly open: boolean;
  readonly onCancel: () => void;
  readonly sides: readonly { id: string; displayNameSnapshot: string }[];
  readonly onConfirm: (input: { reason: AbnormalEndReason; note: string; forfeitSideId?: string }) => void;
  readonly submitting?: boolean;
}

export function AbnormalEndDialog({ open, sides, onCancel, onConfirm, submitting = false }: AbnormalEndDialogProps) {
  const titleId = useId();
  const noteId = useId();
  const [reason, setReason] = useState<AbnormalEndReason>('FORFEIT');
  const [note, setNote] = useState('');
  const [forfeitSideId, setForfeitSideId] = useState('');

  // ESC·backdrop 닫기, Tab 포커스 트랩, 스크롤 잠금, 초기 포커스는 공용 훅으로 이관했다.
  // (기존에 직접 두고 있던 ESC keydown 리스너와 Tab 트랩 querySelectorAll 루프는 제거 —
  // 훅과 이중으로 걸리면 안 된다.)
  const { dialogRef, initialFocusRef: noteRef, onBackdropClick } = useModalA11y<
    HTMLTextAreaElement,
    HTMLDivElement
  >({
    open,
    onClose: onCancel,
    pending: submitting,
  });

  // 열릴 때마다 초기화한다 — 직전 경기의 사유가 남아 있으면 그대로 확정될 수 있다.
  // 포커스 이동은 훅이 initialFocusRef(=noteRef)로 대신 처리한다.
  useEffect(() => {
    if (!open) return;
    setReason('FORFEIT');
    setNote('');
    setForfeitSideId('');
  }, [open]);

  if (!open) return null;

  const trimmed = note.trim();
  const needsForfeitSide = reason === 'FORFEIT';
  const canSubmit = trimmed.length > 0 && (!needsForfeitSide || forfeitSideId !== '') && !submitting;

  return (
    <div
      className="tm-modal-scrim fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim-dark-32)] p-4 sm:items-center"
      style={{ paddingBottom: 'calc(16px + var(--v1-shell-safe-bottom, 0px))' }}
      role="presentation"
      onClick={onBackdropClick}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        // 낮은 화면(키보드가 올라온 폰)에서도 버튼 줄이 화면 안에 남게 본문만 스크롤한다.
        style={{ maxHeight: 'calc(100dvh - 48px)' }}
        className="tm-modal-panel flex w-full max-w-md flex-col rounded-2xl bg-[var(--card-surface)] p-5 shadow-[var(--shadow-modal)]"
      >
        {/* text-strong 을 명시한다 — 지금은 body 상속색(--foreground)과 값이 같아 화면은
            달라지지 않지만(라이트 둘 다 --grey900, 다크 둘 다 #f2f4f6), 형제 다이얼로그 셋
            (assist/penalty/action-target)이 전부 명시하고 있어 이 하나만 상속에 기대면
            두 토큰이 갈라지는 날 여기만 조용히 드리프트한다. */}
        <h2 id={titleId} className="shrink-0 text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">
          몰수·중단으로 끝내기
        </h2>
        <div className="-mx-1 mt-2 min-h-0 flex-1 overflow-y-auto px-1">
        <p className="text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
          {needsForfeitSide
            ? '몰수는 기권한 팀 0점, 상대 3점(3:0)으로 확정돼요(상대가 이미 3골 차 이상 앞서 있으면 적어 둔 점수 그대로예요).'
            : '점수는 지금 기록된 값 그대로 확정돼요.'}{' '}
          사유는 공개 경기 기록에 함께 남아요.
        </p>

        <fieldset className="mt-4">
          <legend className="text-[length:var(--font-size-body-sm)] font-semibold">종료 종류</legend>
          <div className="mt-2 flex flex-col gap-2">
            {REASON_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={[
                  'flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border px-3 py-2',
                  reason === option.value
                    ? 'border-[var(--blue500)] bg-[var(--blue50)]'
                    : 'border-[var(--border)]',
                ].join(' ')}
              >
                <input
                  type="radio"
                  name="abnormal-end-reason"
                  value={option.value}
                  checked={reason === option.value}
                  onChange={() => setReason(option.value)}
                  className="mt-1"
                />
                <span>
                  <span className="block text-[length:var(--font-size-body-sm)] font-medium">{option.label}</span>
                  <span className="block text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{option.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {needsForfeitSide ? (
          <fieldset className="mt-4">
            <legend className="text-[length:var(--font-size-body-sm)] font-semibold">
              기권한 팀 <span className="text-[var(--red500)]">(필수)</span>
            </legend>
            <div className="mt-2 flex flex-col gap-2">
              {sides.map((side) => (
                <label
                  key={side.id}
                  className={[
                    'flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg border px-3 py-2',
                    forfeitSideId === side.id
                      ? 'border-[var(--blue500)] bg-[var(--blue50)]'
                      : 'border-[var(--border)]',
                  ].join(' ')}
                >
                  <input
                    type="radio"
                    name="abnormal-end-forfeit-side"
                    value={side.id}
                    checked={forfeitSideId === side.id}
                    onChange={() => setForfeitSideId(side.id)}
                  />
                  <span className="text-[length:var(--font-size-body-sm)] font-medium">{side.displayNameSnapshot}</span>
                </label>
              ))}
            </div>
            {forfeitSideId === '' ? (
              <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">기권한 팀을 골라야 끝낼 수 있어요.</p>
            ) : null}
          </fieldset>
        ) : null}

        <div className="mt-4">
          <label htmlFor={noteId} className="text-[length:var(--font-size-body-sm)] font-semibold">
            사유 <span className="text-[var(--red500)]">(필수)</span>
          </label>
          <textarea
            id={noteId}
            ref={noteRef}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            placeholder="예) 원정팀이 킥오프 15분 경과까지 미출석"
            className="mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-[length:var(--font-size-input)]"
          />
          {/* 왜 못 누르는지 말해 준다 — 비활성 버튼만 두면 운영자가 현장에서 이유를 못 찾는다. */}
          {trimmed.length === 0 ? (
            <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              사유를 적어야 끝낼 수 있어요.
            </p>
          ) : null}
        </div>
        </div>

        <div className="mt-5 flex shrink-0 gap-2">
          <Button variant="outline" block onClick={onCancel} disabled={submitting}>
            취소
          </Button>
          <Button
            variant="danger"
            block
            disabled={!canSubmit}
            loading={submitting}
            onClick={() => onConfirm(needsForfeitSide ? { reason, note: trimmed, forfeitSideId } : { reason, note: trimmed })}
          >
            이대로 끝내기
          </Button>
        </div>
      </div>
    </div>
  );
}
