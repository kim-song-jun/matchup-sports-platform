'use client';

import { useEffect, useId, useState } from 'react';
import { PeriodField, type DatePeriod } from '@/components/v1-ui/period-field';
import { AlertBanner } from '@/components/v1-ui/primitives';
import { Button } from '@/components/v1-ui/button';
import { useModalA11y } from '@/components/v1-ui/use-modal-a11y';
import { useV1TeamSchedules } from '@/hooks/use-v1-api';
import {
  useV1CreateMemberUnavailability,
  useV1MemberUnavailability,
  useV1RevokeMemberUnavailability,
  type V1MemberUnavailability,
} from '@/hooks/use-v1-game-roster';
import { formatExclusiveEndRangeShort } from '@/lib/date-utils';
import { DAY_MS, kstMidnightMs, toKstDateString } from '@/lib/kst-calendar';
import type { V1TeamSchedulesPage } from '@/types/api';
import { gameRosterErrorMessageUnlessGated } from '@/lib/game-roster-errors';
import {
  MEMBER_UNAVAILABILITY_REASON_OPTIONS,
  gameRosterActorRoleLabel,
  gameRosterReasonLabel,
  type MemberUnavailabilityReason,
} from '@/lib/v1-status-labels';

/**
 * 결장 기간 등록 시트(Task 179 팀 C) — 팀장·매니저·플랫폼 운영자만 연다(본인 것은 서버가 막는다).
 * 기간은 KST 날짜 단위다: 시작일 0시(포함) ~ 마지막 날 다음 0시(미포함). 그 사이 시작하는
 * 대회·리그, 매치, 팀 활동에서 자동으로 불참이 되고, 나중에 잡히는 일정에도 걸린다.
 *
 * `picker` 를 주면(멤버 관리) 멤버를 시트 안에서 고르고, 등록하면 닫힌다 — 등록된 기간은 결장 탭이 보여 준다.
 */
export function MemberUnavailabilitySheet({
  open,
  teamId,
  userId,
  displayName,
  picker,
  showScheduleCounts = true,
  onClose,
}: {
  open: boolean;
  teamId: string;
  userId: string;
  displayName: string;
  picker?: {
    options: ReadonlyArray<{ userId: string; displayName: string }>;
    onPick: (userId: string) => void;
    onRegistered: (displayName: string) => void;
  };
  /** 팀 일정 전체를 볼 수 있는 팀원에게만 — 플랫폼 운영자에겐 공개 일정만 와서 숫자가 틀린다. */
  showScheduleCounts?: boolean;
  onClose: () => void;
}) {
  const list = useV1MemberUnavailability(teamId, userId, { enabled: open && picker === undefined });
  const create = useV1CreateMemberUnavailability(teamId, userId);
  const revoke = useV1RevokeMemberUnavailability(teamId, userId);
  const pending = create.isPending || revoke.isPending;
  const [reason, setReason] = useState<MemberUnavailabilityReason | null>(null);
  const [dates, setDates] = useState<DatePeriod>({ start: null, end: null });
  const [fieldKey, setFieldKey] = useState(0);
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; message: string } | null>(null);
  const titleId = useId();
  const memberId = useId();
  const reasonLabelId = useId();
  const { dialogRef, initialFocusRef, onBackdropClick, mounted, closing } = useModalA11y<HTMLButtonElement, HTMLElement>({
    open,
    onClose,
    pending,
    exitMs: 220, // .tm-filter-sheet.is-closing 과 같은 길이.
  });

  function resetForm() {
    setReason(null);
    setDates({ start: null, end: null });
    setFieldKey((key) => key + 1); // 펼친 달력도 접는다.
  }

  useEffect(() => {
    if (!open) return;
    resetForm();
    setNotice(null);
  }, [open]);

  const today = toKstDateString(new Date());
  const schedules = useV1TeamSchedules(teamId, upcomingScheduleFilters(today), { enabled: open && showScheduleCounts });

  if (!mounted) return null;

  const period = toPeriod(dates.start ?? '', dates.end ?? '');
  const affected = period === null || !showScheduleCounts ? null : countSchedules(schedules.data, period);
  const active = (list.data?.items ?? []).filter((item) => isActive(item));

  // null = 게이트 오류 — 안내 창이 따로 뜨니 시트 안에는 같은 뜻을 겹쳐 그리지 않는다.
  function showFailure(message: string | null) {
    if (message !== null) setNotice({ tone: 'error', message });
  }

  async function submit() {
    if (period === null || userId === '') return;
    setNotice(null);
    try {
      await create.mutateAsync({
        startsAt: new Date(period.startsAtMs).toISOString(),
        endsAt: new Date(period.endsAtMs).toISOString(),
        ...(reason === null ? {} : { reason }),
      });
      // 같은 값으로 다시 누르면 같은 기간이 중복 등록되므로(서버는 겹침을 허용한다) 입력을 초기값으로 되돌린다.
      resetForm();
      if (picker) picker.onRegistered(displayName);
      else setNotice({ tone: 'info', message: '결장 기간을 등록했어요.' });
    } catch (caught) {
      showFailure(gameRosterErrorMessageUnlessGated(caught, '결장 기간을 등록하지 못했어요. 잠시 후 다시 시도해 주세요.'));
    }
  }

  async function cancel(item: V1MemberUnavailability) {
    setNotice(null);
    try {
      await revoke.mutateAsync(item.id);
      // 겹치는 다른 결장 기간이 남아 있으면 그 기간에 걸린 경기는 취소 뒤에도 계속 빠진다.
      const stillCovered = active.some((other) => other.id !== item.id && overlaps(other, item));
      setNotice({
        tone: 'info',
        message: stillCovered
          ? '결장 기간을 취소했어요. 다른 결장 기간에 걸린 일정은 계속 불참이에요.'
          : '결장 기간을 취소했어요. 자동 불참은 원래 응답으로 돌아가요.',
      });
    } catch (caught) {
      showFailure(gameRosterErrorMessageUnlessGated(caught, '결장 기간을 취소하지 못했어요. 잠시 후 다시 시도해 주세요.'));
    }
  }

  return (
    <>
      <div aria-hidden="true" className={`tm-filter-scrim${closing ? ' is-closing' : ''}`} onClick={onBackdropClick} />
      <div className="tm-filter-layer">
        <section
          ref={dialogRef}
          className={`tm-filter-sheet${closing ? ' is-closing' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
        >
          <div className="tm-filter-sheet-handle" />
          <div className="tm-filter-sheet-head">
            <h2 id={titleId} className="tm-text-body-lg" style={{ fontWeight: 700, margin: 0, overflowWrap: 'anywhere' }}>
              {picker ? '결장 기간 등록' : `결장 기간 · ${displayName}`}
            </h2>
            <button
              ref={initialFocusRef}
              type="button"
              aria-label="닫기"
              onClick={onClose}
              disabled={pending}
              className="tm-btn tm-btn-icon tm-btn-ghost"
            >
              <span aria-hidden="true">✕</span>
            </button>
          </div>
          {active.length > 0 ? (
            <ul aria-label="등록된 결장 기간" style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>
              {active.map((item) => (
                <li key={item.id} style={activeRowStyle}>
                  <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                    <div className="tm-text-label">{formatExclusiveEndRangeShort(item.startsAt, item.endsAt) ?? '결장 기간'}</div>
                    <div className="tm-text-caption" style={{ marginTop: 2 }}>
                      {[gameRosterReasonLabel(item.reason), `${gameRosterActorRoleLabel(item.actor.role) ?? ''} ${item.actor.displayName} 등록`.trim()]
                        .filter((part) => part !== null)
                        .join(' · ')}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    onClick={() => void cancel(item)}
                    aria-label={`${formatExclusiveEndRangeShort(item.startsAt, item.endsAt) ?? ''} 결장 취소`.trim()}
                  >
                    취소
                  </Button>
                </li>
              ))}
            </ul>
          ) : list.isError ? (
            <p className="tm-text-caption" style={{ margin: '8px 0 0' }}>
              등록된 결장 기간을 불러오지 못했어요.
            </p>
          ) : null}

          {picker ? (
            <div style={{ marginTop: 8 }}>
              <label htmlFor={memberId} className="tm-text-label" style={{ display: 'block', marginBottom: 8 }}>
                멤버
              </label>
              <select id={memberId} className="tm-input" value={userId} onChange={(event) => picker.onPick(event.target.value)}>
                <option value="">멤버를 골라 주세요</option>
                {picker.options.map((option) => (
                  <option key={option.userId} value={option.userId}>
                    {option.displayName}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div id={reasonLabelId} className="tm-text-label" style={{ marginTop: 16, marginBottom: 6 }}>
            사유 <span className="tm-text-caption">(선택)</span>
          </div>
          <div role="group" aria-labelledby={reasonLabelId} style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {MEMBER_UNAVAILABILITY_REASON_OPTIONS.map((option) => {
              const selected = reason === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  className={`tm-chip${selected ? ' tm-chip-active' : ''}`}
                  aria-pressed={selected}
                  onClick={() => setReason(selected ? null : option.value)}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <div style={{ marginTop: 16 }}>
            <PeriodField
              key={fieldKey}
              label="결장 기간"
              endLabel="마지막 날"
              guide="시작일과 마지막 날을 차례로 눌러요"
              period={dates}
              today={today}
              isSelectable={(date) => date >= today}
              onPick={(date) => setDates((current) => (!current.start || current.end || date < current.start ? { start: date, end: null } : { start: current.start, end: date }))}
            />
          </div>

          {period !== null ? (
            <div style={{ marginTop: 12 }}>
              <AlertBanner
                tone="info"
                message={`${affected === null ? '이 기간에 잡힌 일정은 불참으로 표시돼요.' : affected === '' ? '이 기간에 잡힌 일정은 아직 없어요.' : `${affected}에 불참으로 표시돼요.`} 나중에 생기는 일정도 자동으로 불참이 돼요.`}
              />
            </div>
          ) : null}
          {notice !== null ? (
            <div style={{ marginTop: 12 }}>
              <AlertBanner tone={notice.tone} message={notice.message} />
            </div>
          ) : null}
          <div style={{ marginTop: 16 }}>
            <Button variant="primary" size="lg" block loading={create.isPending} disabled={period === null || userId === '' || pending} onClick={() => void submit()}>
              결장 등록
            </Button>
          </div>
        </section>
      </div>
    </>
  );
}

type Period = { startsAtMs: number; endsAtMs: number };

/** KST 날짜 두 개 → [시작일 0시, 마지막 날 다음 0시). 비었거나 거꾸로면 null. */
export function toPeriod(startDate: string, endDate: string): Period | null {
  if (startDate === '' || endDate === '') return null;
  const startsAtMs = kstMidnightMs(startDate);
  const endsAtMs = kstMidnightMs(endDate) + DAY_MS;
  if (Number.isNaN(startsAtMs) || Number.isNaN(endsAtMs) || endsAtMs <= startsAtMs) return null;
  return { startsAtMs, endsAtMs };
}

/** 오늘부터 앞으로의 일정. 결장 탭과 등록 시트가 같은 조회를 나눠 쓴다. */
export const upcomingScheduleFilters = (today: string) => ({ state: 'SCHEDULED', from: new Date(kstMidnightMs(today)).toISOString(), limit: 100 });

/**
 * 이 기간에 시작하는 일정을 '대회·리그 1개 · 매치 2개' 로. 없으면 빈 문자열.
 * 아직 못 받았거나 한 번에 다 못 받는 기간까지 걸치면 null — 틀린 숫자 대신 숫자 없는 문구를 쓴다.
 */
export function countSchedules(page: V1TeamSchedulesPage | undefined, period: Period, now: number = Date.now()): string | null {
  if (page === undefined) return null;
  const last = page.items.at(-1);
  if (page.nextCursor !== null && last && Date.parse(last.startAt) < period.endsAtMs) return null;
  const counts = { '대회·리그': 0, 매치: 0, '팀 활동': 0 };
  for (const item of page.items) {
    const at = Date.parse(item.startAt);
    if (at < Math.max(period.startsAtMs, now) || at >= period.endsAtMs) continue;
    counts[item.type !== 'MATCH' ? '팀 활동' : item.linkedMatch?.tournamentId || item.linkedMatch?.leagueId ? '대회·리그' : '매치'] += 1;
  }
  return Object.entries(counts).filter(([, count]) => count > 0).map(([label, count]) => `${label} ${count}개`).join(' · ');
}

/** 두 기간이 반열림 구간 [startsAt, endsAt) 으로 겹치는가. */
function overlaps(a: V1MemberUnavailability, b: V1MemberUnavailability): boolean {
  return Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt);
}

/** 취소되지 않았고 아직 끝나지 않은 기간. */
export function isActive(item: V1MemberUnavailability, now: number = Date.now()): boolean {
  return item.revokedAt === null && Date.parse(item.endsAt) > now;
}

const activeRowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '8px 0',
  borderBottom: '1px solid var(--border)',
};
