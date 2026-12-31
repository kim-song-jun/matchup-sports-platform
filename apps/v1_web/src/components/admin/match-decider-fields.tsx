'use client';

import { useId } from 'react';
import { Minus, Plus } from 'lucide-react';
import { SegmentedChoice, SplitButtons } from '@/components/admin/period-split-buttons';
import {
  deciderError,
  deciderFlowText,
  deciderPayloadOf,
  SHOOTOUT_KICKS_MAX,
  SHOOTOUT_KICKS_MIN,
  type MatchDeciderForm,
} from '@/lib/match-decider';
import { onlyDigits } from '@/lib/number-format';
import { switchPeriodCount } from '@/lib/tournament-period-phases';

const titleCls = 'text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]';
const hintCls = 'text-[length:var(--font-size-caption)] text-[var(--text-muted)]';
const labelCls = 'text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]';
const inputCls = (invalid: boolean) =>
  `h-[var(--admin-field-h,44px)] w-full rounded-xl border bg-[var(--card-surface)] px-3 pr-10 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] text-[var(--text-strong)] focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50 ${
    invalid ? 'border-[var(--red700)] focus:border-[var(--red700)]' : 'border-[var(--border)] focus:border-blue-500'
  }`;
const unitCls = 'pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[length:var(--font-size-label)] text-[var(--text-muted)]';
const stepperCls =
  'relative tm-admin-hit inline-flex h-[var(--admin-control-h,44px)] w-[var(--admin-control-h,44px)] shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--card-surface)] text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:opacity-40';

/** 동점일 때 승부를 가리는 설정 — 경기 시간 아래에 놓는다. 값은 호출부가 갖고 저장한다. */
export function MatchDeciderFields({
  value,
  onChange,
  isLeague,
  disabled,
  invalidFieldId,
  pointsLocked = false,
}: {
  value: MatchDeciderForm;
  onChange: (next: MatchDeciderForm) => void;
  isLeague: boolean;
  disabled: boolean;
  /** 저장을 막는 칸(`deciderFieldId`) — 그 칸에 빨간 테두리와 이유를 보인다. */
  invalidFieldId?: string;
  /** 승부차기로 끝난 경기가 있는 리그 — 승점만 잠근다. */
  pointsLocked?: boolean;
}) {
  const id = useId();
  const set = (patch: Partial<MatchDeciderForm>) => onChange({ ...value, ...patch });
  const decides = !isLeague || value.decideDraws;
  const error = deciderError(value, isLeague);
  const shownError = error !== null && invalidFieldId === deciderFieldId(error.field) ? error : null;
  const kicks = Number(value.shootoutKicks) || 0;
  const extraNames = value.extraMinutes.length === 2 ? ['연장 전반', '연장 후반'] : ['연장'];

  return (
    <div className="flex flex-col gap-4">
      {isLeague ? (
        <div className="flex flex-col gap-2">
          <p className={titleCls}>무승부일 때</p>
          <SegmentedChoice
            label="무승부일 때"
            value={value.decideDraws}
            options={[{ value: false, label: '무승부 그대로' }, { value: true, label: '승부 가리기' }]}
            onChange={(decideDraws) => set({ decideDraws })}
            disabled={disabled}
          />
          <p className={hintCls}>
            {value.decideDraws ? '리그 모든 경기에서 연장·승부차기로 승패를 정해요.' : '무승부는 승점 1점씩이에요.'}
          </p>
        </div>
      ) : (
        <p className="rounded-xl bg-[var(--surface-soft)] px-3 py-2 text-[length:var(--font-size-caption)] text-[var(--text-body)]">
          연장·승부차기는 토너먼트 경기(8강·4강·결승 등)에만 적용돼요. 조별리그는 무승부 그대로예요. 이미 시작한 경기는 바뀌지 않아요.
        </p>
      )}

      {decides ? (
        <>
          <div className="flex flex-col gap-3">
            <p className={titleCls}>연장전</p>
            <SegmentedChoice
              label="연장전"
              value={value.extraEnabled}
              options={[{ value: true, label: '진행' }, { value: false, label: '미진행' }]}
              onChange={(extraEnabled) => set({ extraEnabled })}
              disabled={disabled}
            />
            {value.extraEnabled ? (
              <>
                <SplitButtons
                  label="연장 시간 나누기"
                  count={value.extraMinutes.length}
                  onChange={(count) => set({ extraMinutes: switchPeriodCount(value.extraMinutes, count) })}
                  disabled={disabled}
                />
                <div className="grid grid-cols-2 gap-3">
                  {value.extraMinutes.map((minutes, index) => (
                    <div key={extraNames[index]} className="flex min-w-0 flex-col gap-1.5">
                      <label htmlFor={index === 0 ? deciderFieldId('minutes') : `${id}-extra-${index}`} className={labelCls}>{extraNames[index]}</label>
                      <div className="relative">
                        <input
                          id={index === 0 ? deciderFieldId('minutes') : `${id}-extra-${index}`}
                          type="text"
                          inputMode="numeric"
                          aria-label={`${extraNames[index]} (분)`}
                          aria-invalid={shownError?.field === 'minutes'}
                          value={minutes}
                          onChange={(event) =>
                            set({ extraMinutes: value.extraMinutes.map((current, at) => (at === index ? onlyDigits(event.target.value) : current)) })
                          }
                          disabled={disabled}
                          className={inputCls(shownError?.field === 'minutes')}
                        />
                        <span className={unitCls}>분</span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <p className={titleCls}>승부차기 인원</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className={stepperCls}
                aria-label="승부차기 인원 1명 줄이기"
                disabled={disabled || kicks <= SHOOTOUT_KICKS_MIN}
                onClick={() => set({ shootoutKicks: String(Math.min(SHOOTOUT_KICKS_MAX, kicks - 1)) })}
              >
                <Minus size={16} aria-hidden="true" />
              </button>
              <div className="relative w-24">
                <input
                  id={deciderFieldId('kicks')}
                  type="text"
                  inputMode="numeric"
                  aria-label="승부차기 인원"
                  aria-invalid={shownError?.field === 'kicks'}
                  value={value.shootoutKicks}
                  onChange={(event) => set({ shootoutKicks: onlyDigits(event.target.value) })}
                  disabled={disabled}
                  className={inputCls(shownError?.field === 'kicks')}
                />
                <span className={unitCls}>명</span>
              </div>
              <button
                type="button"
                className={stepperCls}
                aria-label="승부차기 인원 1명 늘리기"
                disabled={disabled || kicks >= SHOOTOUT_KICKS_MAX}
                onClick={() => set({ shootoutKicks: String(Math.max(SHOOTOUT_KICKS_MIN, kicks + 1)) })}
              >
                <Plus size={16} aria-hidden="true" />
              </button>
            </div>
            <p className={hintCls}>1~11명. 한 팀이 먼저 차는 횟수예요. 그래도 같으면 1명씩 이어서 차요.</p>
          </div>

          {shownError ? (
            <p className="text-[length:var(--font-size-caption)] text-[var(--red700)]">{shownError.message}</p>
          ) : error === null ? (
            <p className="rounded-xl bg-[var(--blue50)] px-3 py-2 text-[length:var(--font-size-caption)] font-semibold text-[var(--blue700)]">
              {deciderFlowText(deciderPayloadOf(value, isLeague))}
            </p>
          ) : null}

          {isLeague ? (
            <div className="flex flex-col gap-2">
              <p className={titleCls}>승부차기 승점</p>
              <SegmentedChoice
                label="승부차기 승점"
                value={value.shootoutWinPoints}
                options={[{ value: 2, label: '승 2 · 패 1' }, { value: 3, label: '승 3 · 패 0' }]}
                onChange={(shootoutWinPoints) => set({ shootoutWinPoints: shootoutWinPoints === 3 ? 3 : 2 })}
                disabled={disabled || pointsLocked}
              />
              <p className={hintCls}>
                {pointsLocked ? '승부차기로 끝난 경기가 있어 승점은 바꿀 수 없어요. ' : ''}연장에서 끝난 경기는 승 3 · 패 0으로 계산해요.
              </p>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export const deciderFieldId = (field: 'minutes' | 'kicks') => `match-decider-${field}`;
