'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AdminButton, AdminEmpty } from '@/components/admin';
import { groupPriceRules, shiftDate } from '@/components/rentals/owner/price-rules';
import { lengthLabel, minuteLabel, slotRange, WEEKDAYS, won } from '@/components/rentals/rental-format';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import {
  useCreateOpenTime,
  useDeleteOpenTime,
  useRentalSlots,
  useUpdateOpenTime,
} from '@/hooks/use-v1-rental';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { DATE_INPUT_MAX, toKstDateString } from '@/lib/kst-calendar';
import type { RentalCourt, RentalOpenTime, RentalPriceRule, RentalVenue } from '@/types/rental';

const INPUT =
  'h-9 w-full rounded-lg border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] text-[var(--text-strong)]';
const CARD = 'min-w-0 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)]';
const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-[var(--blue500)] focus-visible:outline-offset-2';

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const START_MINUTES = Array.from({ length: 48 }, (_, i) => i * 30); // 00:00 ~ 23:30
const END_MINUTES = Array.from({ length: 48 }, (_, i) => (i + 1) * 30); // 00:30 ~ 24:00
const DISPLAY_WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;
const WEEKDAY_PRESETS: ReadonlyArray<{ label: string; days: number[] }> = [
  { label: '평일', days: [1, 2, 3, 4, 5] },
  { label: '주말', days: [6, 0] },
  { label: '매일', days: [1, 2, 3, 4, 5, 6, 0] },
];

interface EditRuleDraft {
  startMinute: number;
  endMinute: number;
  priceWon: string;
  validFrom: string;
  validUntil: string;
}

function isValidDateOnly(value: string): boolean {
  if (!DATE_ONLY_RE.test(value)) return false;
  const ts = Date.parse(`${value}T12:00:00Z`);
  return !Number.isNaN(ts) && new Date(ts).toISOString().slice(0, 10) === value;
}

function optionsWithMinute(base: readonly number[], current: number): number[] {
  if (base.includes(current)) return [...base];
  return [...base, current].sort((a, b) => a - b);
}

function parseOptionalPrice(raw: string): { ok: true; value: number | null } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 0 || num > 10_000_000) {
    return { ok: false, message: '가격은 0원 이상 10,000,000원 이하 정수로 입력해 주세요.' };
  }
  return { ok: true, value: num };
}

function sortOpenTimes(times: RentalOpenTime[]): RentalOpenTime[] {
  return [...times].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'weekly' ? -1 : 1;
    if (a.kind === 'weekly') {
      const da = ((a.weekday ?? 0) + 6) % 7;
      const db = ((b.weekday ?? 0) + 6) % 7;
      if (da !== db) return da - db;
    } else {
      const dateCmp = (a.date ?? '').localeCompare(b.date ?? '');
      if (dateCmp !== 0) return dateCmp;
    }
    return a.startMinute - b.startMinute || a.endMinute - b.endMinute;
  });
}

function openTimeLabel(item: RentalOpenTime): string {
  if (item.kind === 'weekly') {
    const dayName = WEEKDAYS[item.weekday ?? 0] ?? '';
    return `매주 ${dayName}요일`;
  }
  return item.date ?? '특정 날짜';
}

function CourtOpenTimesBody({
  court,
  onToast,
  onBusyChange,
}: {
  court: RentalCourt;
  onToast: (message: string, variant?: 'success' | 'error') => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const canWrite = useAdminCanWrite();
  const createOpenTime = useCreateOpenTime();
  const updateOpenTime = useUpdateOpenTime();
  const deleteOpenTime = useDeleteOpenTime();
  const { confirm, ConfirmModal } = useConfirm();

  const [today] = useState(() => toKstDateString(new Date()));
  const [previewDate, setPreviewDate] = useState(today);
  const slots = useRentalSlots(court.id, previewDate);

  // Add form state
  const [kind, setKind] = useState<'weekly' | 'date'>('weekly');
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [specificDate, setSpecificDate] = useState(today);
  const [startMinute, setStartMinute] = useState(18 * 60);
  const [endMinute, setEndMinute] = useState(22 * 60);
  const [priceWon, setPriceWon] = useState('');
  const [validFrom, setValidFrom] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [batchPending, setBatchPending] = useState(false);

  // 다중 요일 순차 저장 중 중복 제출·언마운트 후 잔여 요청을 막는다.
  const batchPendingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      onBusyChange(false);
    };
  }, [onBusyChange]);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<EditRuleDraft | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const pending = batchPending || createOpenTime.isPending || updateOpenTime.isPending || deleteOpenTime.isPending;

  const sortedOpenTimes = useMemo(() => sortOpenTimes(court.openTimes), [court.openTimes]);

  // 구장주 화면(`/rentals/owner`)과 동일한 규칙 묶기 유틸로 상시 매주 규칙을 한눈에 요약한다.
  const groupedWeeklySummary = useMemo(() => {
    const rules: RentalPriceRule[] = court.openTimes
      .filter((t) => t.kind === 'weekly' && t.weekday !== null && !t.validFrom && !t.validUntil)
      .map((t) => ({
        id: t.id,
        weekday: t.weekday!,
        startMinute: t.startMinute,
        endMinute: t.endMinute,
        priceWon: t.priceWon ?? court.priceWon,
      }));
    return groupPriceRules(rules);
  }, [court.openTimes, court.priceWon]);

  function toggleDays(days: number[]) {
    setWeekdays((current) =>
      days.every((d) => current.includes(d))
        ? current.filter((d) => !days.includes(d))
        : [...new Set([...current, ...days])],
    );
  }

  function startEdit(item: RentalOpenTime) {
    setEditingId(item.id);
    setEditDraft({
      startMinute: item.startMinute,
      endMinute: item.endMinute,
      priceWon: item.priceWon === null ? '' : String(item.priceWon),
      validFrom: item.validFrom ?? '',
      validUntil: item.validUntil ?? '',
    });
    setEditError(null);
  }

  async function submitAdd() {
    if (batchPendingRef.current) return;
    if (startMinute >= endMinute) {
      setFormError('끝나는 시각은 시작 시각보다 늦어야 해요.');
      return;
    }
    const parsedPrice = parseOptionalPrice(priceWon);
    if (!parsedPrice.ok) {
      setFormError(parsedPrice.message);
      return;
    }

    if (kind === 'weekly') {
      if (weekdays.length === 0) {
        setFormError('요일을 하나 이상 선택해 주세요.');
        return;
      }
      if ((validFrom && !isValidDateOnly(validFrom)) || (validUntil && !isValidDateOnly(validUntil))) {
        setFormError('적용 기간 날짜를 YYYY-MM-DD 형식으로 정확히 입력해 주세요.');
        return;
      }
      if (validFrom && validUntil && validFrom > validUntil) {
        setFormError('적용 종료일은 시작일보다 빠를 수 없어요.');
        return;
      }
      setFormError(null);
      batchPendingRef.current = true;
      setBatchPending(true);
      onBusyChange(true);
      const orderedDays = [...weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      let savedCount = 0;
      try {
        for (const day of orderedDays) {
          if (!mountedRef.current) return;
          try {
            await createOpenTime.mutateAsync({
              courtId: court.id,
              body: {
                kind: 'weekly',
                weekday: day,
                startMinute,
                endMinute,
                priceWon: parsedPrice.value,
                validFrom: validFrom || null,
                validUntil: validUntil || null,
              },
            });
            savedCount += 1;
          } catch (error) {
            if (!mountedRef.current) return;
            const reason = extractOperatorErrorMessage(error, '영업시간을 저장하지 못했어요.');
            const msg =
              savedCount > 0
                ? `${savedCount}건 저장 후 ${WEEKDAYS[day]}요일에서 실패했어요: ${reason}`
                : reason;
            // 이미 저장된 요일은 선택에서 빼 두어 재시도 시 중복 행이 생기지 않게 한다.
            if (savedCount > 0) setWeekdays(orderedDays.slice(savedCount));
            setFormError(msg);
            onToast(msg, 'error');
            return;
          }
        }
        if (!mountedRef.current) return;
        setPriceWon('');
        onToast(`매주 영업시간 ${savedCount}건을 추가했어요.`);
      } finally {
        batchPendingRef.current = false;
        if (mountedRef.current) {
          setBatchPending(false);
          onBusyChange(false);
        }
      }
      return;
    }

    if (!isValidDateOnly(specificDate)) {
      setFormError('날짜를 YYYY-MM-DD 형식으로 정확히 선택해 주세요.');
      return;
    }
    setFormError(null);
    try {
      await createOpenTime.mutateAsync({
        courtId: court.id,
        body: {
          kind: 'date',
          date: specificDate,
          startMinute,
          endMinute,
          priceWon: parsedPrice.value,
        },
      });
      if (!mountedRef.current) return;
      setPriceWon('');
      onToast(`${specificDate} 영업시간을 추가했어요.`);
    } catch (error) {
      if (!mountedRef.current) return;
      const msg = extractOperatorErrorMessage(error, '영업시간을 저장하지 못했어요.');
      setFormError(msg);
      onToast(msg, 'error');
    }
  }

  async function submitEdit(item: RentalOpenTime) {
    if (!editDraft) return;
    if (editDraft.startMinute >= editDraft.endMinute) {
      setEditError('끝나는 시각은 시작 시각보다 늦어야 해요.');
      return;
    }
    const parsedPrice = parseOptionalPrice(editDraft.priceWon);
    if (!parsedPrice.ok) {
      setEditError(parsedPrice.message);
      return;
    }
    if (item.kind === 'weekly') {
      if (
        (editDraft.validFrom && !isValidDateOnly(editDraft.validFrom)) ||
        (editDraft.validUntil && !isValidDateOnly(editDraft.validUntil))
      ) {
        setEditError('적용 기간 날짜를 YYYY-MM-DD 형식으로 정확히 입력해 주세요.');
        return;
      }
      if (editDraft.validFrom && editDraft.validUntil && editDraft.validFrom > editDraft.validUntil) {
        setEditError('적용 종료일은 시작일보다 빠를 수 없어요.');
        return;
      }
    }
    setEditError(null);
    try {
      await updateOpenTime.mutateAsync({
        id: item.id,
        body:
          item.kind === 'weekly'
            ? {
                startMinute: editDraft.startMinute,
                endMinute: editDraft.endMinute,
                priceWon: parsedPrice.value,
                validFrom: editDraft.validFrom || null,
                validUntil: editDraft.validUntil || null,
              }
            : {
                startMinute: editDraft.startMinute,
                endMinute: editDraft.endMinute,
                priceWon: parsedPrice.value,
              },
      });
      if (!mountedRef.current) return;
      setEditingId(null);
      setEditDraft(null);
      onToast('영업시간과 가격을 저장했어요.');
    } catch (error) {
      if (!mountedRef.current) return;
      const msg = extractOperatorErrorMessage(error, '영업시간을 수정하지 못했어요.');
      setEditError(msg);
      onToast(msg, 'error');
    }
  }

  async function handleDelete(item: RentalOpenTime) {
    const ok = await confirm({
      title: '여는 시간을 지울까요?',
      message: `${openTimeLabel(item)} ${minuteLabel(item.startMinute)}~${minuteLabel(item.endMinute)} 규칙을 지워요. 이미 잡힌 예약은 그대로 유지되고 앞으로 받을 예약만 닫혀요.`,
      confirmLabel: '지우기',
      cancelLabel: '취소',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deleteOpenTime.mutateAsync(item.id);
      if (!mountedRef.current) return;
      if (editingId === item.id) {
        setEditingId(null);
        setEditDraft(null);
      }
      onToast('여는 시간을 지웠어요.');
    } catch (error) {
      if (!mountedRef.current) return;
      onToast(extractOperatorErrorMessage(error, '여는 시간을 지우지 못했어요.'), 'error');
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
      <div className={CARD}>
        {/* 상시 요일별 가격 요약 (구장주 화면과 동일 grouping) */}
        <div className="border-b border-[var(--border)] px-4 py-3.5 md:px-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
              {court.name} 영업시간·가격
            </h2>
            <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              {lengthLabel(court.slotMinutes)} 기준 · 기본{' '}
              <strong className="font-semibold tabular-nums text-[var(--text-strong)]">{won(court.priceWon)}</strong>
            </span>
          </div>

          {groupedWeeklySummary.length > 0 ? (
            <dl className="mt-3 divide-y divide-[var(--border)] border-t border-[var(--border)] text-[length:var(--font-size-caption)]">
              {groupedWeeklySummary.map((group) => (
                <div key={group.key} className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-[var(--text-body)]">{group.label}</dt>
                  <dd className="font-semibold tabular-nums text-[var(--text-strong)]">{won(group.priceWon)}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>

        {/* 개별 규칙 목록 */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3 md:px-5">
          <h3 className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
            등록된 규칙 ({sortedOpenTimes.length}건)
          </h3>
          {!canWrite ? (
            <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              조회만 가능한 계정이에요.
            </span>
          ) : null}
        </div>

        {sortedOpenTimes.length === 0 ? (
          <AdminEmpty
            title="등록된 영업시간이 없어요"
            description="매주 반복 또는 특정 날짜 규칙을 추가하면 대관 가능 시간이 열려요."
          />
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {sortedOpenTimes.map((item) => {
              const isEditing = canWrite && editingId === item.id && editDraft !== null;
              return (
                <li key={item.id} className="px-4 py-3 md:px-5">
                  {isEditing ? (
                    <div role="region" className="space-y-3" aria-label={`${openTimeLabel(item)} 규칙 수정`}>
                      <p className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">
                        {openTimeLabel(item)} 수정
                      </p>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <label className="flex flex-col gap-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                          시작 시각
                          <select
                            className={INPUT}
                            value={editDraft.startMinute}
                            onChange={(e) => setEditDraft((d) => (d ? { ...d, startMinute: Number(e.target.value) } : d))}
                            disabled={pending}
                          >
                            {optionsWithMinute(START_MINUTES, editDraft.startMinute).map((m) => (
                              <option key={m} value={m}>
                                {minuteLabel(m)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex flex-col gap-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                          종료 시각
                          <select
                            className={INPUT}
                            value={editDraft.endMinute}
                            onChange={(e) => setEditDraft((d) => (d ? { ...d, endMinute: Number(e.target.value) } : d))}
                            disabled={pending}
                          >
                            {optionsWithMinute(END_MINUTES, editDraft.endMinute).map((m) => (
                              <option key={m} value={m}>
                                {minuteLabel(m)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex flex-col gap-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                          이 시간대 가격(원)
                          <input
                            className={INPUT}
                            inputMode="numeric"
                            placeholder={`비우면 기본 ${won(court.priceWon)}`}
                            value={editDraft.priceWon}
                            onChange={(e) =>
                              setEditDraft((d) => (d ? { ...d, priceWon: e.target.value.replace(/\D/g, '') } : d))
                            }
                            disabled={pending}
                          />
                        </label>
                        {item.kind === 'weekly' ? (
                          <>
                            <label className="flex flex-col gap-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                              적용 시작일 (선택)
                              <input
                                type="date"
                                max={DATE_INPUT_MAX}
                                className={INPUT}
                                value={editDraft.validFrom}
                                onChange={(e) => setEditDraft((d) => (d ? { ...d, validFrom: e.target.value } : d))}
                                disabled={pending}
                              />
                            </label>
                            <label className="flex flex-col gap-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                              적용 종료일 (선택)
                              <input
                                type="date"
                                max={DATE_INPUT_MAX}
                                className={INPUT}
                                value={editDraft.validUntil}
                                onChange={(e) => setEditDraft((d) => (d ? { ...d, validUntil: e.target.value } : d))}
                                disabled={pending}
                              />
                            </label>
                          </>
                        ) : null}
                      </div>
                      {editError ? (
                        <p role="alert" className="text-[length:var(--font-size-caption)] text-[var(--red700)]">
                          {editError}
                        </p>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-2">
                        <AdminButton size="sm" variant="primary" disabled={pending} onClick={() => void submitEdit(item)}>
                          규칙 저장
                        </AdminButton>
                        <AdminButton
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() => {
                            setEditingId(null);
                            setEditDraft(null);
                            setEditError(null);
                          }}
                        >
                          취소
                        </AdminButton>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2 text-[length:var(--font-size-label)]">
                          <span className="font-semibold text-[var(--text-strong)]">{openTimeLabel(item)}</span>
                          <span className="tabular-nums text-[var(--text-body)]">
                            {minuteLabel(item.startMinute)}~{minuteLabel(item.endMinute)}
                          </span>
                          <span className="tabular-nums font-semibold text-[var(--text-strong)]">
                            {item.priceWon === null ? `기본 ${won(court.priceWon)}` : won(item.priceWon)}
                          </span>
                        </div>
                        {item.kind === 'weekly' && (item.validFrom || item.validUntil) ? (
                          <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                            적용 기간: {item.validFrom ?? '제한 없음'} ~ {item.validUntil ?? '제한 없음'}
                          </p>
                        ) : null}
                      </div>
                      {canWrite ? (
                        <div className="flex items-center gap-1.5">
                          <AdminButton size="sm" variant="secondary" disabled={pending} onClick={() => startEdit(item)}>
                            수정
                          </AdminButton>
                          <AdminButton
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            onClick={() => void handleDelete(item)}
                          >
                            삭제
                          </AdminButton>
                        </div>
                      ) : null}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {/* 새 영업시간 추가 폼 */}
        {canWrite ? (
          <div role="region" className="space-y-3 border-t border-[var(--border)] px-4 py-4 md:px-5" aria-label="영업시간 추가">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[length:var(--font-size-label)] font-bold text-[var(--text-strong)]">
                영업시간 추가
              </h3>
              <div className="inline-flex rounded-lg border border-[var(--border)] p-0.5" role="group" aria-label="규칙 종류">
                {(
                  [
                    ['weekly', '매주 반복'],
                    ['date', '특정 날짜'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={kind === value}
                    disabled={pending}
                    onClick={() => {
                      setKind(value);
                      setFormError(null);
                    }}
                    className={`tm-admin-hit relative h-8 rounded-md px-3 text-[length:var(--font-size-caption)] font-semibold transition-colors disabled:opacity-50 ${FOCUS_RING} ${
                      kind === value
                        ? 'bg-[var(--blue50)] text-[var(--blue700)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-strong)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {kind === 'weekly' ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="요일 선택">
                  {WEEKDAY_PRESETS.map((preset) => {
                    const active = preset.days.every((d) => weekdays.includes(d));
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        aria-pressed={active}
                        disabled={pending}
                        onClick={() => toggleDays(preset.days)}
                        className={`tm-admin-hit relative h-8 rounded-lg border px-2.5 text-[length:var(--font-size-caption)] font-semibold transition-colors disabled:opacity-50 ${FOCUS_RING} ${
                          active
                            ? 'border-[var(--blue500)] bg-[var(--blue50)] text-[var(--blue700)]'
                            : 'border-[var(--border)] text-[var(--text-body)] hover:border-[var(--text-muted)]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                  <span aria-hidden="true" className="mx-1 h-4 w-px bg-[var(--border)]" />
                  {DISPLAY_WEEKDAYS.map((day) => {
                    const active = weekdays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={active}
                        disabled={pending}
                        onClick={() => toggleDays([day])}
                        className={`tm-admin-hit relative h-8 w-8 rounded-lg border text-[length:var(--font-size-caption)] font-semibold transition-colors disabled:opacity-50 ${FOCUS_RING} ${
                          active
                            ? 'border-[var(--blue500)] bg-[var(--blue50)] text-[var(--blue700)]'
                            : 'border-[var(--border)] text-[var(--text-body)] hover:border-[var(--text-muted)]'
                        }`}
                      >
                        {WEEKDAYS[day]}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="max-w-xs">
                <label className="flex flex-col gap-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                  날짜
                  <input
                    type="date"
                    max={DATE_INPUT_MAX}
                    className={INPUT}
                    value={specificDate}
                    onChange={(e) => setSpecificDate(e.target.value)}
                    disabled={pending}
                  />
                </label>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                시작 시각
                <select
                  className={INPUT}
                  value={startMinute}
                  onChange={(e) => setStartMinute(Number(e.target.value))}
                  disabled={pending}
                >
                  {START_MINUTES.map((m) => (
                    <option key={m} value={m}>
                      {minuteLabel(m)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                종료 시각
                <select
                  className={INPUT}
                  value={endMinute}
                  onChange={(e) => setEndMinute(Number(e.target.value))}
                  disabled={pending}
                >
                  {END_MINUTES.map((m) => (
                    <option key={m} value={m}>
                      {minuteLabel(m)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                이 시간대 가격(원)
                <input
                  className={INPUT}
                  inputMode="numeric"
                  placeholder={`비우면 기본 ${won(court.priceWon)}`}
                  value={priceWon}
                  onChange={(e) => setPriceWon(e.target.value.replace(/\D/g, ''))}
                  disabled={pending}
                />
              </label>
            </div>

            {kind === 'weekly' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                  적용 시작일 (선택)
                  <input
                    type="date"
                    max={DATE_INPUT_MAX}
                    className={INPUT}
                    value={validFrom}
                    onChange={(e) => setValidFrom(e.target.value)}
                    disabled={pending}
                  />
                </label>
                <label className="flex flex-col gap-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                  적용 종료일 (선택)
                  <input
                    type="date"
                    max={DATE_INPUT_MAX}
                    className={INPUT}
                    value={validUntil}
                    onChange={(e) => setValidUntil(e.target.value)}
                    disabled={pending}
                  />
                </label>
              </div>
            ) : null}

            {formError ? (
              <p role="alert" className="text-[length:var(--font-size-caption)] text-[var(--red700)]">
                {formError}
              </p>
            ) : null}

            <div>
              <AdminButton size="sm" variant="primary" disabled={pending} onClick={() => void submitAdd()}>
                {kind === 'weekly' ? '매주 영업시간 추가' : '특정 날짜 추가'}
              </AdminButton>
            </div>
          </div>
        ) : null}
      </div>

      {/* 우측 날짜별 빈 시간·할인 가격 미리보기 */}
      <aside className={CARD} aria-label="날짜별 빈 시간 미리보기">
        <div className="space-y-2.5 border-b border-[var(--border)] px-4 py-3.5">
          <div>
            <h2 className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
              날짜별 빈 시간 미리보기
            </h2>
            <p className="mt-0.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              임박 할인이 적용된 실제 노출 금액을 확인해요.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <AdminButton
              size="sm"
              variant="secondary"
              aria-label="이전 날짜"
              onClick={() => setPreviewDate((d) => (isValidDateOnly(d) ? shiftDate(d, -1) : today))}
            >
              이전
            </AdminButton>
            <input
              type="date"
              max={DATE_INPUT_MAX}
              aria-label="미리보기 날짜"
              className={`${INPUT} min-w-0 flex-1`}
              value={previewDate}
              onChange={(e) => {
                if (isValidDateOnly(e.target.value)) setPreviewDate(e.target.value);
              }}
            />
            <AdminButton
              size="sm"
              variant="secondary"
              aria-label="다음 날짜"
              onClick={() => setPreviewDate((d) => (isValidDateOnly(d) ? shiftDate(d, 1) : today))}
            >
              다음
            </AdminButton>
          </div>
        </div>

        <div className="px-4 py-3">
          {slots.isLoading ? (
            <p className="py-6 text-center text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              시간표를 불러오는 중이에요…
            </p>
          ) : slots.isError ? (
            <div role="alert" className="space-y-2 py-4 text-center">
              <p className="text-[length:var(--font-size-caption)] text-[var(--red700)]">
                시간표를 불러오지 못했어요.
              </p>
              <AdminButton size="sm" variant="secondary" onClick={() => void slots.refetch()}>
                다시 시도
              </AdminButton>
            </div>
          ) : !slots.data || slots.data.slots.length === 0 ? (
            <p className="py-6 text-center text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              이 날은 여는 시간이 없어요.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {slots.data.slots.map((slot) => {
                const stateLabel =
                  slot.state === 'free' ? '비어 있음' : slot.state === 'booked' ? '예약됨' : '지남';
                const stateTone =
                  slot.state === 'free'
                    ? 'text-[var(--blue700)]'
                    : slot.state === 'booked'
                      ? 'text-[var(--orange700)]'
                      : 'text-[var(--text-caption)]';
                return (
                  <li key={slot.startsAt} className="flex items-center justify-between gap-2 py-2.5 text-[length:var(--font-size-caption)]">
                    <div className="min-w-0">
                      <p className="font-semibold tabular-nums text-[var(--text-strong)]">
                        {slotRange(slot.startsAt, slot.endsAt)}
                      </p>
                      <p className={`font-medium ${stateTone}`}>{stateLabel}</p>
                    </div>
                    <div className="text-right tabular-nums">
                      <p className="font-semibold text-[var(--text-strong)]">{won(slot.amountWon)}</p>
                      {slot.discountPercent > 0 ? (
                        <p className="text-[var(--text-muted)]">
                          정가 {won(slot.baseAmountWon)} · {slot.discountPercent}% 할인
                        </p>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      {ConfirmModal}
    </div>
  );
}

export function VenueOpenTimesPanel({
  venue,
  selectedCourtId,
  onSelectCourt,
  onToast,
  onGoToCourts,
}: {
  venue: RentalVenue;
  selectedCourtId: string | null;
  onSelectCourt: (courtId: string) => void;
  onToast: (message: string, variant?: 'success' | 'error') => void;
  onGoToCourts: () => void;
}) {
  const canWrite = useAdminCanWrite();
  const [batchBusy, setBatchBusy] = useState(false);
  const court = venue.courts.find((c) => c.id === selectedCourtId) ?? venue.courts[0] ?? null;

  if (!court) {
    return (
      <div className={`${CARD} max-w-5xl`}>
        <AdminEmpty
          title={canWrite ? '코트를 먼저 등록해 주세요' : '등록된 코트가 없어요'}
          description="영업시간과 가격은 코트별로 설정해요."
          action={
            canWrite ? (
              <AdminButton size="sm" variant="primary" onClick={onGoToCourts}>
                코트 관리로 이동
              </AdminButton>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="코트 선택">
        {venue.courts.map((c) => {
          const active = c.id === court.id;
          return (
            <button
              key={c.id}
              type="button"
              aria-pressed={active}
              disabled={batchBusy}
              onClick={() => onSelectCourt(c.id)}
              className={`h-9 rounded-lg border px-3 text-[length:var(--font-size-label)] font-semibold transition-colors disabled:opacity-50 ${FOCUS_RING} ${
                active
                  ? 'border-[var(--blue500)] bg-[var(--blue50)] text-[var(--blue700)]'
                  : 'border-[var(--list-row-border)] bg-[var(--card-surface)] text-[var(--text-body)] hover:text-[var(--text-strong)]'
              }`}
            >
              {c.name}
              <span
                className={`ml-1.5 text-[length:var(--font-size-caption)] tabular-nums ${
                  active ? 'text-[var(--blue700)]' : 'text-[var(--text-muted)]'
                }`}
              >
                {c.openTimes.length}
              </span>
            </button>
          );
        })}
      </div>

      <CourtOpenTimesBody key={court.id} court={court} onToast={onToast} onBusyChange={setBatchBusy} />
    </div>
  );
}
