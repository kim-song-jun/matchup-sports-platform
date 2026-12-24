'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { AlertBanner, Card, EmptyState, ErrorState, ListItem, SectionTitle, TextField } from '@/components/v1-ui/primitives';
import { Check, ChevronDown } from 'lucide-react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon } from '@/components/v1-ui/icons';
import { josa } from '@/lib/korean';
import { friendlyRsvpLabel } from '@/lib/v1-status-labels';
import { UserAvatar } from '@/components/v1-ui/user-avatar';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { ConfirmModal } from '@/components/v1-ui/confirm-modal';
import { onRadioFocusKeyDown, onTabListKeyDown, rovingTabIndexes } from '@/components/v1-ui/roving-focus';
import {
  GUEST_APPLICANT_NAME_MAX_LENGTH,
  GUEST_APPLICANT_NOTE_MAX_LENGTH,
  GUEST_RECRUITMENT_NOTE_MAX_LENGTH,
  SCHEDULE_TITLE_MAX_LENGTH,
  scheduleTextLimitMessage,
  scheduleTypeLabel,
  weekdayHeaders,
} from './team-schedules.view-model';
import type {
  MyScheduleViewModel,
  ScheduleDetailViewModel,
  ScheduleFormViewModel,
  ScheduleListViewModel,
} from './team-schedules.types';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { SchedulePlaceField } from './schedule-place-field';
import { CalendarConnectButton } from './calendar-connect-sheet';
import detailStyles from './team-schedules-detail.module.css';

// ── 목록 (calendar/list 토글 + type/state 필터) ───────────────────────────────

export function ScheduleListPageView({ model }: { model: ScheduleListViewModel }) {
  // floatingSlot(일정 만들기 FAB)은 model.canManage(팀 상세 fetch 의존) 런타임 값이라
  // 정적 테이블(fragments/team-schedules.ts)에 못 넣는다 — 렌더 최상단에서 override로
  // 직접 밀어넣는다(app-shell-promotion.md §1.6, Hooks 규칙 — 조건부 return보다 위).
  useShellOverride({
    floatingSlot: model.canManage ? (
      <Link className="tm-floating-fab tm-hide-desktop" href={model.createHref} aria-label="일정 만들기">
        <PlusIcon size={26} strokeWidth={2.3} />
      </Link>
    ) : undefined,
  });
  const viewTabStops = rovingTabIndexes([{ selected: model.view === 'list' }, { selected: model.view === 'calendar' }]);
  return (
    <>
      <div className="tm-desktop-page-head tm-show-desktop">
        <AppBackLink className="tm-desktop-back" fallbackHref={`/teams/${model.teamId}`}>
          <ChevronLeftIcon size={22} strokeWidth={2.2} />
        </AppBackLink>
        <h1 className="tm-text-heading">{model.teamName} · 일정</h1>
        {model.canManage ? (
          <Link className="tm-btn tm-btn-sm tm-btn-primary" href={model.createHref} style={{ marginLeft: 'auto' }}>
            일정 만들기
          </Link>
        ) : null}
      </div>

      {/* .tm-team-list 는 padding만 정의된 block 컨테이너라 gap이 무시됐다 —
          flex column으로 만들어 토글/필터/목록 사이 12px 간격이 실제로 적용되게 한다. */}
      <div className="tm-team-list" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div role="tablist" aria-label="보기 방식" onKeyDown={onTabListKeyDown} style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            role="tab"
            aria-selected={model.view === 'list'}
            tabIndex={viewTabStops[0]}
            className={`tm-btn tm-btn-sm ${model.view === 'list' ? 'tm-btn-primary' : 'tm-btn-neutral'}`}
            onClick={() => model.onViewChange('list')}
          >
            목록
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={model.view === 'calendar'}
            tabIndex={viewTabStops[1]}
            className={`tm-btn tm-btn-sm ${model.view === 'calendar' ? 'tm-btn-primary' : 'tm-btn-neutral'}`}
            onClick={() => model.onViewChange('calendar')}
          >
            캘린더
          </button>
        </div>

        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          <FilterChipGroup
            label="종류"
            options={model.typeOptions}
            value={model.typeFilter}
            onChange={model.onTypeFilterChange}
          />
          <FilterChipGroup
            label="상태"
            options={model.stateOptions}
            value={model.stateFilter}
            onChange={model.onStateFilterChange}
          />
        </div>

        {model.view === 'calendar' ? (
          <ScheduleCalendarGrid model={model} />
        ) : null}

        {model.error ? (
          <ErrorState message="일정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={model.onRetry} />
        ) : model.loading ? (
          <PageSkeleton variant="list" />
        ) : model.visibleItems.length === 0 ? (
          <EmptyState
            illustration={{ name: 'landing-hero' }}
            title={model.emptyTitle}
            sub={model.emptySub}
            cta={model.canManage ? '일정 만들기' : undefined}
            ctaHref={model.canManage ? model.createHref : undefined}
          />
        ) : (
          <div className="tm-team-open-match-list">
            {model.visibleItems.map((item) => (
              <ListItem
                key={item.id}
                href={item.href}
                title={item.title}
                sub={[item.typeLabel, item.dateTimeLabel, item.attendanceSummary].filter((part) => part !== null).join(' · ')}
                // 컬러만으로 상태를 구분하지 않도록 텍스트(stateLabel)를 유지한 채 배지로 감싼다 —
                // 상세 페이지(line 257 부근)와 동일하게 stateTone(색 계산은 이미 view-model에 있었음)을 소비.
                trailing={
                  <span className={`tm-badge ${item.stateTone === 'default' ? 'tm-badge-blue' : 'tm-badge-grey'}`}>
                    {item.stateLabel}
                  </span>
                }
                chev
              />
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function FilterChipGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div>
      <div className="tm-text-caption" style={{ marginBottom: 8 }}>{label}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            className={`tm-chip ${value === option.value ? 'tm-chip-active' : ''}`}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ScheduleCalendarGrid({ model }: { model: ScheduleListViewModel }) {
  const { calendar } = model;
  return (
    <Card pad={12}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" aria-label="이전 달" onClick={model.onPrevMonth}>
          이전
        </button>
        <div className="tm-text-label">{calendar.monthLabel}</div>
        <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" aria-label="다음 달" onClick={model.onNextMonth}>
          다음
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4 }}>
        {weekdayHeaders().map((day) => (
          <div key={day} className="tm-text-micro" style={{ textAlign: 'center', color: 'var(--text-caption)' }}>
            {day}
          </div>
        ))}
        {calendar.weeks.flat().map((day) => (
          <button
            key={day.dateKey}
            type="button"
            aria-pressed={model.selectedDateKey === day.dateKey}
            aria-label={`${day.dayNumber}일${day.scheduleCount > 0 ? `, 일정 ${day.scheduleCount}건` : ''}`}
            onClick={() => model.onSelectDate(model.selectedDateKey === day.dateKey ? null : day.dateKey)}
            style={{
              minHeight: 44,
              minWidth: 44,
              borderRadius: 10,
              border: model.selectedDateKey === day.dateKey ? '2px solid var(--blue500)' : '1px solid transparent',
              background: day.isToday ? 'var(--blue50)' : 'transparent',
              opacity: day.inCurrentMonth ? 1 : 0.35,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color: 'var(--text-strong)',
            }}
          >
            <span className="tm-text-caption">{day.dayNumber}</span>
            {day.scheduleCount > 0 ? (
              <span aria-hidden="true" style={{ width: 5, height: 5, borderRadius: 'var(--radius-pill)', background: 'var(--blue500)', marginTop: 2 }} />
            ) : null}
          </button>
        ))}
      </div>
      {model.selectedDateKey ? (
        <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" style={{ marginTop: 8 }} onClick={() => model.onSelectDate(null)}>
          날짜 필터 해제
        </button>
      ) : null}
    </Card>
  );
}

// ── 상세 ──────────────────────────────────────────────────────────────────────

export function ScheduleDetailPageView({ model }: { model: ScheduleDetailViewModel }) {
  const detailId = useId();
  const managementRef = useRef<HTMLElement>(null);
  // loading/error 상태에선 테이블 기본값(desktopHead:true)을 쓰고, success 분기만 자기
  // `.tm-desktop-page-head`를 직접 그려 제너릭 데스크톱 헤더를 꺼야 한다(§1.9 표 R3).
  // Hooks 규칙 때문에 이 호출 자체는 조건부 return보다 위, 매 렌더 항상 실행한다 — 값만
  // success 여부로 갈린다(undefined면 테이블 기본값이 그대로 살아남는다).
  useShellOverride({ desktopHead: !model.error && !model.loading ? false : undefined });

  if (model.error) {
    return model.inaccessible ? (
      <ErrorState
        title="볼 수 없는 일정이에요"
        message="이 팀의 멤버에게만 공개된 일정이거나 없어진 일정이에요. 팀에서 빠졌다면 다시 가입해야 볼 수 있어요."
        back={{ href: `/teams/${model.teamId}`, label: '팀 상세로 돌아가기' }}
      />
    ) : (
      <ErrorState message="일정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={model.onRetry} />
    );
  }

  if (model.loading) {
    return <PageSkeleton variant="detail" />;
  }

  const { attendance, guestRecruitment, manage } = model;
  const hasAttendanceDetails = Boolean(model.roster) || model.attendees.visible || model.history.length > 0;
  const hasManagementDetails = showsGuestRecruitment(guestRecruitment) || manage.visible;

  return (
    <>
      <div className="tm-desktop-page-head tm-show-desktop">
        <AppBackLink className="tm-desktop-back" fallbackHref={model.backHref}>
          <ChevronLeftIcon size={22} strokeWidth={2.2} />
        </AppBackLink>
        <h1 className="tm-text-heading">{model.title}</h1>
      </div>

      <div className={`tm-team-detail-section ${detailStyles.page}`}>
        {model.conflictBanner ? (
          <div style={{ marginBottom: 12, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <div style={{ flex: 1 }}>
              <AlertBanner tone="warning" message={model.conflictBanner} />
            </div>
            <button
              type="button"
              className="tm-btn tm-btn-sm tm-btn-ghost"
              aria-label="알림 닫기"
              onClick={model.onDismissConflict}
            >
              닫기
            </button>
          </div>
        ) : null}

        <Card pad={16}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <span className="tm-badge tm-badge-blue">{model.typeLabel}</span>
            <span className={`tm-badge ${model.stateTone === 'default' ? 'tm-badge-blue' : 'tm-badge-grey'}`}>{model.stateLabel}</span>
            <span className="tm-badge tm-badge-grey">{model.visibilityLabel}</span>
          </div>
          <div className="tm-text-body-lg" style={{ marginBottom: 4 }}>{model.title}</div>
          <div className="tm-text-body" style={{ color: 'var(--text-muted)' }}>{model.dateTimeLabel}</div>
          {model.calendarFileHref ? (
            <a
              className="tm-text-caption"
              href={model.calendarFileHref}
              download
              style={{ color: 'var(--blue700)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', minHeight: 44 }}
            >
              캘린더에 추가
            </a>
          ) : null}
          {model.placeLabel ? <div className="tm-text-caption" style={{ marginTop: 4 }}>{model.placeLabel}</div> : null}
          {model.capacityLabel ? <div className="tm-text-caption" style={{ marginTop: 8 }}>{model.capacityLabel}</div> : null}
          {/* M-M 감사: 배지가 "상대팀 확정"이라 말하면서 상대팀·장소가 화면 어디에도
              없었다 — 이어진 경기 상세(친선·리그는 팀 매치, 대회는 공개 경기)의 값을 요약해 보여준다. */}
          {model.opponent ? (
            <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--grey100)', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div className="tm-text-body" style={{ fontWeight: 700 }}>{model.opponent.teamName}</div>
              {model.opponent.placeName ? (
                <div className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>{model.opponent.placeName}</div>
              ) : null}
              <Link
                href={model.opponent.teamMatchHref}
                className="tm-text-caption"
                style={{ color: 'var(--blue700)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', alignSelf: 'flex-start', minHeight: 44 }}
              >
                경기 상세 보기 ›
              </Link>
            </div>
          ) : null}
        </Card>

        {attendance.visible ? (
          <section aria-labelledby={`${detailId}-response`}>
            <Card style={{ padding: 'var(--spacing-4)' }}>
              <div className={detailStyles.responseTop}>
                <SectionTitle
                  id={`${detailId}-response`}
                  title={attendance.friendlyMatch ? '올 수 있어요?' : '내 참석'}
                  sub={attendance.friendlyMatch ? '(팀장 참고용)' : undefined}
                  compact
                />
                <div className={detailStyles.responseActions}>
                  {(['GOING', 'MAYBE', 'NOT_GOING'] as const).map((status) => (
                    <button
                      key={status}
                      type="button"
                      aria-pressed={attendance.myStatus === status}
                      disabled={attendance.disabled || attendance.pending}
                      className={`tm-btn tm-btn-sm ${attendance.myStatus === status ? 'tm-btn-primary' : 'tm-btn-neutral'}`}
                      style={{ minHeight: 'var(--size-control-sm)', fontWeight: attendance.myStatus === status ? 700 : undefined }}
                      onClick={() => attendance.onSetStatus(status)}
                    >
                      {/* 잠긴(취소·마감) 일정은 비활성 배경이 색을 덮어 내 응답이 안 보였다(W2-V3) — 체크로도 표시한다. */}
                      {attendance.myStatus === status ? <Check size={16} strokeWidth={2.4} aria-hidden="true" /> : null}
                      {attendance.friendlyMatch ? friendlyRsvpLabel(status) : ATTENDEE_STATUS_LABEL[status]}
                    </button>
                  ))}
                </div>
              </div>
              {/* 참석명단 요약이 "나가는 사람은 명단으로 정해진다"를 이미 말하면 되풀이하지 않는다 —
                  요약은 상대가 확정된 뒤에만 있어, 그 전엔 이 한 줄이 같은 구분을 맡는다. */}
              {attendance.friendlyMatch && !model.roster ? (
                <div className="tm-text-caption" style={{ color: 'var(--text-muted)', lineHeight: 1.6 }}>
                  이 응답은 출전을 정하지 않아요. 출전 선수는 팀장·매니저가 참석명단으로 정해요.
                </div>
              ) : null}
              {attendance.myStatus === 'WAITLISTED' ? (
                <div className="tm-text-caption" role="status">대기 {attendance.waitlistPosition}번째예요.</div>
              ) : null}
              <div className="tm-text-caption" style={{ marginTop: 'var(--spacing-1)' }}>
                {attendance.friendlyMatch ? '올 수 있어요' : '참석'} {attendance.counts.going}명
                {attendance.counts.waitlisted > 0 ? ` · 대기 ${attendance.counts.waitlisted}명` : ''}
              </div>
              {attendance.deadlineLabel ? (
                <div className="tm-text-caption" style={{ marginTop: 'var(--spacing-1)', color: attendance.deadlinePassed ? 'var(--red700)' : undefined }}>
                  {attendance.deadlineLabel}
                </div>
              ) : null}
              {attendance.disabledReason ? (
                <div className="tm-text-caption" style={{ marginTop: 'var(--spacing-1)' }} role="status">{attendance.disabledReason}</div>
              ) : null}
              {attendance.error ? <div style={{ marginTop: 'var(--spacing-2)' }}><AlertBanner tone="error" message={attendance.error} /></div> : null}
            </Card>
          </section>
        ) : null}

        {hasAttendanceDetails || hasManagementDetails ? (
          <div className={`${detailStyles.details} ${hasAttendanceDetails && hasManagementDetails ? detailStyles.detailsWithAside : ''}`}>
            {hasAttendanceDetails ? (
              <div className={detailStyles.main}>
                {model.history.length > 0 ? (
                  <section aria-labelledby={`${detailId}-history`}>
                    <Card style={{ padding: 'var(--spacing-4)' }}>
                      <div className={detailStyles.sectionHeading}><SectionTitle id={`${detailId}-history`} title="변경 이력" compact /></div>
                      {model.history.map((entry, index) => (
                        <div key={`${entry.label}-${index}`} className="tm-text-caption" style={{ marginBottom: 'var(--spacing-1)' }}>
                          {entry.label}{entry.detail ? ` · ${entry.detail}` : ''}
                        </div>
                      ))}
                    </Card>
                  </section>
                ) : null}
                {model.roster ? <Card style={{ padding: 'var(--spacing-4)' }}><ScheduleRosterSummary model={model.roster} /></Card> : null}
                {model.attendees.visible ? (
                  <Card style={{ padding: 'var(--spacing-4)' }}>
                    <ScheduleAttendeeSection
                      model={model.attendees}
                      friendlyMatch={attendance.friendlyMatch}
                      onJumpToManagement={hasManagementDetails ? () => {
                        const target = managementRef.current;
                        // 긴 보조 영역도 제목부터 보이도록 포커스 자동 스크롤과 시작점 이동을 나눠요.
                        target?.focus({ preventScroll: true });
                        target?.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
                      } : undefined}
                    />
                  </Card>
                ) : null}
              </div>
            ) : null}
            {hasManagementDetails ? (
              <aside ref={managementRef} tabIndex={-1} aria-label="모집 및 운영" className={detailStyles.aside}>
                {showsGuestRecruitment(guestRecruitment) ? (
                  <Card style={{ padding: 'var(--spacing-4)' }}><GuestRecruitmentSection model={guestRecruitment} /></Card>
                ) : null}
                {manage.visible ? (
                  <section aria-labelledby={`${detailId}-manage`}>
                    <Card style={{ padding: 'var(--spacing-4)' }}>
                      <div className={detailStyles.sectionHeading}><SectionTitle id={`${detailId}-manage`} title="운영 관리" compact /></div>
                      <div className={detailStyles.managementActions}>
                        {manage.internalMatchHref ? (
                          <Link className="tm-btn tm-btn-sm tm-btn-primary" href={manage.internalMatchHref}>팀 내 경기 보기</Link>
                        ) : (
                          <Link className="tm-btn tm-btn-sm tm-btn-neutral" href={manage.editHref}>일정 수정</Link>
                        )}
                        {/* 완료 처리는 항상 렌더한다 — canComplete가 false여도 버튼을 감추지 않고
                            disabled + 사유로 보여준다("버튼이 왜 안 되는지 항상 설명"). */}
                        <button
                          type="button"
                          className="tm-btn tm-btn-sm tm-btn-neutral"
                          disabled={!manage.canComplete || manage.completePending}
                          aria-describedby={!manage.canComplete && manage.completeDisabledReason ? `${detailId}-complete-reason` : undefined}
                          onClick={manage.onComplete}
                        >
                          {manage.completePending ? '처리 중…' : '완료 처리'}
                        </button>
                        {/* 취소는 이 카드에서 유일한 파괴적 액션인데 ghost(배경 없음)라 평문처럼 보여
                              형제 버튼들보다 오히려 덜 눌러 보였다. 테두리를 줘 버튼임이 드러나게 하되,
                              꽉 찬 danger 로 만들면 수정·완료 처리보다 시선을 끌어 잘못 유도하므로
                              outline 에 위험 색만 얹는다. */}
                        {manage.internalMatchHref ? null : (
                          <button
                            type="button"
                            className="tm-btn tm-btn-sm tm-btn-outline"
                            style={{ color: 'var(--red700)' }}
                            disabled={manage.cancelPending}
                            onClick={manage.onCancel}
                          >
                            일정 취소
                          </button>
                        )}
                      </div>
                      {!manage.canComplete && manage.completeDisabledReason ? (
                        <div id={`${detailId}-complete-reason`} className="tm-text-caption" style={{ marginTop: 'var(--spacing-2)' }} role="status">
                          {manage.completeDisabledReason}
                        </div>
                      ) : null}
                      {manage.autoReminderNotice.map((line) => (
                        <div key={line} className="tm-text-caption" style={{ marginTop: 'var(--spacing-2)' }}>
                          {line}
                        </div>
                      ))}
                    </Card>
                  </section>
                ) : null}
              </aside>
            ) : null}
          </div>
        ) : null}

        <ScheduleCancelConfirm model={model.cancelModal} recruitmentOpen={guestRecruitment.isOpen} />
      </div>
    </>
  );
}

/** 친선 경기의 참석명단(누가 뛰나) 요약 — 아래 참석 응답(올 수 있나)과 이름으로 나눈다(H9 D-1). */
function ScheduleRosterSummary({ model }: { model: NonNullable<ScheduleDetailViewModel['roster']> }) {
  const headingId = useId();
  const summary =
    model.count === null
      ? '팀장·매니저가 정해요'
      : model.count === 0
        ? '아직 정하지 않았어요 · 팀장·매니저가 정해요'
        : `${model.count}명 · 팀장·매니저가 정해요`;
  const row = (
    <>
      {model.viewerIncluded === true ? (
        <span className="tm-badge tm-badge-green" style={{ gap: 4 }}>
          <Check size={14} strokeWidth={2.4} aria-hidden="true" />
          명단에 있어요
        </span>
      ) : model.viewerIncluded === false ? (
        <span className="tm-badge tm-badge-grey">명단에 없어요</span>
      ) : null}
      <span className="tm-text-body" style={{ flex: 1, minWidth: 0 }}>{summary}</span>
      {model.href ? (
        <ChevronRightIcon size={18} strokeWidth={2} aria-hidden="true" style={{ color: 'var(--text-caption)', flexShrink: 0 }} />
      ) : null}
    </>
  );
  const rowStyle = { display: 'flex', alignItems: 'center', gap: 12, minHeight: 44 } as const;

  return (
    <section aria-labelledby={headingId}>
      <div className={detailStyles.sectionHeading}><SectionTitle id={headingId} title="참석명단" compact /></div>
      {model.href ? (
        <Link href={model.href} style={{ ...rowStyle, color: 'inherit' }}>
          {row}
        </Link>
      ) : (
        <div style={rowStyle}>{row}</div>
      )}
      <div className="tm-text-caption">경기에 나가는 사람은 이 명단으로 정해져요.</div>
    </section>
  );
}

/** 서버 CancelScheduleDto 의 cancelReason @MaxLength(500) 과 같다. */
const CANCEL_REASON_MAX_LENGTH = 500;

function ScheduleCancelConfirm({
  model,
  recruitmentOpen,
}: {
  model: ScheduleDetailViewModel['cancelModal'];
  recruitmentOpen: boolean;
}) {
  return (
    <ConfirmModal
      open={model.open}
      title="일정을 취소할까요?"
      message={[
        '취소하면 이 일정은 "취소됨"으로 바뀌고 되돌릴 수 없어요.',
        recruitmentOpen ? '열려 있는 용병 모집도 함께 닫혀요.' : '',
        model.noticeLine,
      ]
        .filter(Boolean)
        .join(' ')}
      confirmLabel={model.pending ? '취소하는 중…' : '일정 취소'}
      cancelLabel="닫기"
      tone="danger"
      reasonField={{
        label: '취소 사유',
        value: model.reason,
        onChange: model.onReasonChange,
        required: true,
        maxLength: CANCEL_REASON_MAX_LENGTH,
        hint: '변경 이력에 남아 이 일정을 보는 모두에게 보여요.',
      }}
      busy={model.pending}
      error={model.error}
      onConfirm={model.onConfirm}
      onCancel={model.onDismiss}
    />
  );
}

const ATTENDEE_STATUS_LABEL: Record<string, string> = {
  GOING: '참석',
  MAYBE: '미정',
  NOT_GOING: '불참',
  WAITLISTED: '대기',
  NO_RESPONSE: '미응답',
};

const ATTENDEE_STATUS_BADGE_CLASS: Record<string, string> = {
  GOING: 'tm-badge-green',
  MAYBE: 'tm-badge-grey',
  NOT_GOING: 'tm-badge-grey',
  WAITLISTED: 'tm-badge-blue',
  NO_RESPONSE: 'tm-badge-orange',
};

/** 내 응답을 바꾸는 액션과 분리한 팀원 응답 조회예요. */
function ScheduleAttendeeSection({ model, friendlyMatch, onJumpToManagement }: {
  readonly model: ScheduleDetailViewModel['attendees'];
  readonly friendlyMatch: boolean;
  readonly onJumpToManagement?: () => void;
}) {
  const [tab, setTab] = useState<'all' | 'going' | 'no_response'>('all');
  const headingId = useId();
  if (!model.visible) return null;
  const statusLabel = (status: string) => (friendlyMatch ? friendlyRsvpLabel(status) : ATTENDEE_STATUS_LABEL[status] ?? status);

  const filtered =
    tab === 'going'
      ? model.items.filter((item) => item.status === 'GOING')
      : tab === 'no_response'
        ? model.items.filter((item) => item.status === 'NO_RESPONSE')
        : model.items;
  /*
    미응답 팀원만 대리 표시 대상이다 — 이미 응답한 사람의 의사를 팀장이
    덮어쓰지 않는다. 정원이 찼으면 서버가 본인 응답과 똑같이 대기자로
    내리므로(사용자 확정) 여기서 따로 막지 않는다.
  */
  const canProxyItem = (item: (typeof model.items)[number]) =>
    model.canProxy && item.status === 'NO_RESPONSE' && model.viewerUserId !== null && item.userId !== model.viewerUserId;
  const goingLabel = statusLabel('GOING');

  return (
    <section aria-labelledby={headingId}>
      <div className={detailStyles.attendanceHeading}>
        <SectionTitle id={headingId} title={friendlyMatch ? '응답 현황' : '참석 현황'} compact />
        {onJumpToManagement ? (
          <div className="tm-show-desktop">
            <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" onClick={onJumpToManagement}>
              모집·운영으로 바로가기
            </button>
          </div>
        ) : null}
      </div>
      <div className={detailStyles.filters} role="group" aria-label={friendlyMatch ? '응답 현황 필터' : '참석 현황 필터'}>
        <button type="button" className={`tm-chip ${detailStyles.filterButton}`} aria-pressed={tab === 'all'} onClick={() => setTab('all')}>
          전체 {model.counts.all}
        </button>
        <button type="button" className={`tm-chip ${detailStyles.filterButton}`} aria-pressed={tab === 'going'} onClick={() => setTab('going')}>
          {statusLabel('GOING')} {model.counts.going}
        </button>
        <button type="button" className={`tm-chip ${detailStyles.filterButton}`} aria-pressed={tab === 'no_response'} onClick={() => setTab('no_response')}>
          미응답 {model.counts.noResponse}
        </button>
      </div>
      {model.proxyError ? (
        <div className="tm-text-caption" role="alert" style={{ color: 'var(--red700)', marginBottom: 8 }}>
          {model.proxyError}
        </div>
      ) : null}
      {/* 행 버튼은 "대신 표시"만 말한다(390 에서 한 줄) — 무엇으로 남는지는 여기서 한 번(W4-V2). */}
      {filtered.some(canProxyItem) ? (
        <p className="tm-text-caption" style={{ color: 'var(--text-muted)', margin: '0 0 8px', lineHeight: 1.5 }}>
          {`미응답 팀원은 [대신 표시]를 누르면 '${goingLabel}'${josa(goingLabel, ['으로', '로']).slice(goingLabel.length)} 남겨요.`}
        </p>
      ) : null}
      {filtered.length === 0 ? (
        <div className="tm-text-caption">해당하는 팀원이 없어요.</div>
      ) : (
        <ul className={detailStyles.attendeeList}>
          {filtered.map((item) => (
            <li key={item.userId} className={detailStyles.attendeeRow}>
              <UserAvatar imageUrl={item.profileImageUrl} size={32} />
              <div className={`tm-text-body ${detailStyles.attendeeName}`}>{item.nickname}</div>
              {canProxyItem(item) ? (
                <button
                  type="button"
                  className={`tm-btn tm-btn-sm tm-btn-neutral ${detailStyles.proxyButton}`}
                  disabled={model.proxyPendingUserId !== null}
                  aria-label={`${item.nickname} ${josa(goingLabel, ['으로', '로'])} 대신 표시`}
                  onClick={() => model.onProxyGoing(item.userId)}
                >
                  {model.proxyPendingUserId === item.userId ? '처리 중…' : '대신 표시'}
                </button>
              ) : null}
              <span className={`tm-badge ${ATTENDEE_STATUS_BADGE_CLASS[item.status] ?? 'tm-badge-grey'} ${detailStyles.attendeeStatus}`}>
                {statusLabel(item.status)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * 취소·종료된 일정은 모집을 열 수도 고칠 수도 없다 — 열린 적 없는 모집을 "아직"이라 말하지 않고 칸을 없앤다(W2-V4).
 * 부모가 구분선 칸을 만들기 전에 판정해야 빈 칸이 남지 않는다.
 */
function showsGuestRecruitment(model: ScheduleDetailViewModel['guestRecruitment']): boolean {
  return model.visible || Boolean(model.manage?.scheduleActive);
}

function GuestRecruitmentSection({ model }: { model: ScheduleDetailViewModel['guestRecruitment'] }) {
  const headingId = useId();
  const scheduleActive = model.manage?.scheduleActive ?? false;
  const noteLimitError = scheduleTextLimitMessage('안내 메모는', model.manage?.editPanel?.note ?? '', GUEST_RECRUITMENT_NOTE_MAX_LENGTH);
  const applicantNameLimitError = scheduleTextLimitMessage('표시 이름은', model.applicationForm?.displayName ?? '', GUEST_APPLICANT_NAME_MAX_LENGTH);
  const applicantNoteLimitError = scheduleTextLimitMessage('메모는', model.applicationForm?.note ?? '', GUEST_APPLICANT_NOTE_MAX_LENGTH);

  return (
    <section aria-labelledby={headingId}>
      <div className={detailStyles.sectionHeading}><SectionTitle id={headingId} title="용병 모집" compact /></div>
      {model.visible ? (
        <>
          <div className="tm-text-body">
            {model.applicantCount}/{model.slots}명 신청 · 승인 {model.approvedCount}명 · {model.stateLabel}
            {model.visibilityLabel ? (
              <span className={`tm-badge ${model.visibilityLabel === '전체 공개' ? 'tm-badge-blue' : 'tm-badge-grey'}`} style={{ marginLeft: 6 }}>
                {model.visibilityLabel}
              </span>
            ) : null}
          </div>
          <div className="tm-text-caption" style={{ marginTop: 4 }}>{model.closesAtLabel}</div>
          {model.note ? <div className="tm-text-caption" style={{ marginTop: 4 }}>{model.note}</div> : null}
        </>
      ) : (
        <div className="tm-text-caption">아직 용병 모집이 열려 있지 않아요.</div>
      )}

      {model.manage && scheduleActive ? (
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          {!model.manage.exists ? (
            <button type="button" className="tm-btn tm-btn-sm tm-btn-primary" disabled={model.manage.pending} onClick={model.manage.onCreate}>
              용병 모집 열기
            </button>
          ) : (
            <>
              <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" disabled={model.manage.pending} onClick={model.manage.onEdit}>
                모집 정보 수정
              </button>
              {model.isOpen ? (
                <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" disabled={model.manage.pending} onClick={model.manage.onToggleOpen}>
                  모집 마감
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {model.manage?.editPanel?.open ? (
        <div style={{ marginTop: 12, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
          <TextField
            label="모집 인원"
            type="number"
            min={1}
            value={model.manage.editPanel.slots}
            onChange={(e) => model.manage?.editPanel?.onSlotsChange(e.target.value)}
            disabled={model.manage.editPanel.pending}
          />
          <TextField
            label="마감 시각"
            type="datetime-local"
            value={model.manage.editPanel.closesAt}
            onChange={(e) => model.manage?.editPanel?.onClosesAtChange(e.target.value)}
            disabled={model.manage.editPanel.pending}
          />
          <TextField
            label="안내 메모"
            optional
            multiline
            rows={2}
            value={model.manage.editPanel.note}
            error={noteLimitError}
            onChange={(e) => model.manage?.editPanel?.onNoteChange(e.target.value)}
            disabled={model.manage.editPanel.pending}
          />
          <div style={{ marginTop: 8 }}>
            <div className="tm-text-label" style={{ marginBottom: 8, color: 'var(--text-muted)' }}>공개 범위</div>
            <div style={{ display: 'flex', gap: 8 }}>
              {(
                [
                  { value: 'PUBLIC' as const, label: '전체 공개' },
                  { value: 'MEMBERS' as const, label: '팀원 전용' },
                ]
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={model.manage?.editPanel?.visibility === option.value}
                  className={`tm-chip ${model.manage?.editPanel?.visibility === option.value ? 'tm-chip-active' : ''}`}
                  disabled={model.manage?.editPanel?.pending}
                  onClick={() => model.manage?.editPanel?.onVisibilityChange(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {model.manage.editPanel.visibility === 'MEMBERS' ? (
              <div className="tm-text-caption" style={{ marginTop: 6 }}>
                팀원 전용으로 두면 팀 밖의 사람은 이 모집을 보거나 신청할 수 없어요.
              </div>
            ) : null}
          </div>
          {model.manage.editPanel.error ? <div style={{ marginTop: 8 }}><AlertBanner tone="error" message={model.manage.editPanel.error} /></div> : null}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" onClick={model.manage.editPanel.onDismiss} disabled={model.manage.editPanel.pending}>
              닫기
            </button>
            <button type="button" className="tm-btn tm-btn-sm tm-btn-primary" onClick={model.manage.editPanel.onSave} disabled={model.manage.editPanel.pending || Boolean(noteLimitError)}>
              {model.manage.editPanel.pending ? '저장하는 중…' : '저장'}
            </button>
          </div>
        </div>
      ) : null}

      {model.manage?.exists ? <GuestApplicantList model={model.manage.applications} /> : null}

      {model.applicationForm ? (
        <div style={{ marginTop: 12, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
          {/* successMessage는 visible(=아직 미신청) 게이트 밖에 둔다 — 신청 성공 직후
              visible이 false로 바뀌어도 "신청했어요" 확인 메시지는 계속 보여야 한다. */}
          {model.applicationForm.successMessage ? (
            <div style={{ marginBottom: 8 }}>
              <AlertBanner tone="info" message={model.applicationForm.successMessage} />
            </div>
          ) : null}
          {model.applicationForm.visible ? (
            <>
              <div className="tm-text-caption" style={{ marginBottom: 8 }}>용병으로 신청하기</div>
              <TextField
                label="표시 이름"
                value={model.applicationForm.displayName}
                error={applicantNameLimitError}
                onChange={(e) => model.applicationForm?.onDisplayNameChange(e.target.value)}
                disabled={model.applicationForm.submitting}
              />
              <TextField
                label="메모"
                optional
                multiline
                rows={2}
                value={model.applicationForm.note}
                error={applicantNoteLimitError}
                onChange={(e) => model.applicationForm?.onNoteChange(e.target.value)}
                disabled={model.applicationForm.submitting}
              />
              {model.applicationForm.error ? (
                <div style={{ marginTop: 8 }}><AlertBanner tone="error" message={model.applicationForm.error} /></div>
              ) : null}
              <button
                type="button"
                className="tm-btn tm-btn-sm tm-btn-primary"
                style={{ marginTop: 8 }}
                disabled={model.applicationForm.submitting || model.applicationForm.displayName.trim().length === 0 || Boolean(applicantNameLimitError || applicantNoteLimitError)}
                onClick={model.applicationForm.onSubmit}
              >
                {model.applicationForm.submitting ? '신청하는 중…' : '신청하기'}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

const GUEST_APPLICATION_STATE_BADGE_CLASS: Record<string, string> = {
  PENDING: 'tm-badge-orange',
  APPROVED: 'tm-badge-green',
  REJECTED: 'tm-badge-grey',
  WITHDRAWN: 'tm-badge-grey',
};

/** manager+ 전용 신청자 목록 — 승인/거절 버튼이 여기 없어서 신청이 영구 PENDING으로 남던
 * 결함(승인 API 자체가 없었음)의 화면쪽 절반. PENDING 행에만 승인/거절 버튼을 보여준다. */
function GuestApplicantList({ model }: { model: NonNullable<ScheduleDetailViewModel['guestRecruitment']['manage']>['applications'] }) {
  return (
    <div style={{ marginTop: 12, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
      <div className="tm-text-label" style={{ marginBottom: 8 }}>신청자 목록</div>
      {model.error ? <div style={{ marginBottom: 8 }}><AlertBanner tone="error" message={model.error} /></div> : null}
      {model.loading ? (
        <div className="tm-text-caption">불러오는 중…</div>
      ) : model.items.length === 0 ? (
        <div className="tm-text-caption">아직 신청자가 없어요.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {model.items.map((item) => {
            const pending = model.pendingApplicationId === item.applicationId;
            return (
              <div
                key={item.applicationId}
                style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0', flexWrap: 'wrap' }}
              >
                <div style={{ flex: 1, minWidth: 120 }}>
                  <div className="tm-text-body">{item.displayName}</div>
                  {item.note ? <div className="tm-text-caption" style={{ marginTop: 2 }}>{item.note}</div> : null}
                </div>
                <span className={`tm-badge ${GUEST_APPLICATION_STATE_BADGE_CLASS[item.state] ?? 'tm-badge-grey'}`}>
                  {item.stateLabel}
                </span>
                {item.state === 'PENDING' ? (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="tm-btn tm-btn-sm tm-btn-neutral"
                      disabled={pending}
                      onClick={() => model.onReject(item.applicationId)}
                      aria-label={`${item.displayName}님 신청 거절`}
                    >
                      거절
                    </button>
                    <button
                      type="button"
                      className="tm-btn tm-btn-sm tm-btn-primary"
                      disabled={pending}
                      onClick={() => model.onApprove(item.applicationId)}
                      aria-label={`${item.displayName}님 신청 승인`}
                    >
                      {pending ? '처리 중…' : '승인'}
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── 생성/수정 폼 ───────────────────────────────────────────────────────────────

// 공개 범위 — 입력칸처럼 현재 값을 보여 주고, 누르면 바텀시트에서 설명·예시를 보며 고른다.
// 칸 아래에는 고른 항목의 설명 한 줄을 붙여 시트를 열지 않아도 누가 보는지 알 수 있게 한다.
function ScheduleVisibilityField({
  value,
  options,
  onChange,
}: {
  value: ScheduleFormViewModel['draft']['visibility'];
  options: ScheduleFormViewModel['visibilityOptions'];
  onChange: (value: ScheduleFormViewModel['draft']['visibility']) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const current = options.find((option) => option.value === value) ?? options[0];
  if (!current) return null;
  const optionTabStops = rovingTabIndexes(options.map((option) => ({ selected: option.value === value })));

  return (
    <div className="tm-create-field">
      <div id={`${id}-label`} className="tm-text-label">공개 범위</div>
      <button
        type="button"
        className="tm-input tm-schedule-visibility-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby={`${id}-label ${id}-value`}
        onClick={() => setOpen(true)}
      >
        <span id={`${id}-value`}>{current.label}</span>
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      <div className="tm-text-caption tm-schedule-visibility-help">{current.description}</div>

      <BottomSheet open={open} title="공개 범위" onClose={() => setOpen(false)}>
        <div role="radiogroup" aria-label="공개 범위" onKeyDown={onRadioFocusKeyDown}>
          {options.map((option, index) => {
            const selected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={optionTabStops[index]}
                className="tm-schedule-visibility-choice"
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
              >
                <span className="tm-schedule-visibility-text">
                  <span className="tm-text-body-lg">{option.label}</span>
                  <span className="tm-text-body">{option.description}</span>
                  <span className="tm-text-caption">{option.example}</span>
                </span>
                {selected ? <Check className="tm-schedule-visibility-choice-check" size={20} strokeWidth={2.5} aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      </BottomSheet>
    </div>
  );
}

export function ScheduleFormPageView({ model }: { model: ScheduleFormViewModel }) {
  const formRef = useRef<HTMLFormElement>(null);
  const submitReasonId = useId();
  const { errorFocusTick } = model;
  // 제출이 거절될 때마다 첫 오류 칸으로 옮긴다. 오류를 고치는 중에는 포커스를 건드리지 않도록 제출 시도 횟수에만 묶는다.
  useEffect(() => {
    if (errorFocusTick === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errorFocusTick]);

  // title은 더 이상 여기서 쓰지 않는다 — mode('create'|'edit')는 fetch가 아니라 라우트
  // (/schedules/new vs /schedules/:scheduleId/edit)로만 정해지므로, 정적 테이블
  // (fragments/team-schedules.ts)이 라우트별로 이미 "일정 만들기"/"일정 수정"을 갖고
  // 있다 — override가 필요 없다(app-motion-wave-plan.md §2.25~2.38 공통 절차 2).
  if (model.forbidden) {
    return <EmptyState title="일정을 관리할 권한이 없어요" sub="팀장·매니저만 일정을 만들거나 수정할 수 있어요." />;
  }

  if (model.loadError) {
    return <ErrorState message="일정 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={model.onRetry} />;
  }

  if (model.loading) {
    return <PageSkeleton variant="detail" />;
  }

  const { draft, fieldErrors } = model;
  const titleMissing = draft.title.trim().length === 0;

  return (
    <>
      {/* 필드를 나열만 하던 화면에서 "기본 정보 / 일정 / 공개 설정" 세 개의 별도 카드로
          나눴었지만, 그러면 흰 배경 위에 흰 카드가 세 번 반복돼 카드 자체가 하나의
          빈 여백 상자처럼 보인다(DESIGN.md: 카드마다 개별 보더 금지). 일정 상세 화면과
          같은 관례로 카드 하나 + 내부 구분선으로 합친다. */}
      {/* noValidate — 칸별 오류를 직접 보여 주므로 브라우저 기본 말풍선을 쓰지 않는다. */}
      <form
        ref={formRef}
        noValidate
        style={{ padding: '16px 20px 40px' }}
        onSubmit={(event) => {
          event.preventDefault();
          model.onSubmit();
        }}
      >
      <Card className="tm-schedule-form">
        <div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <TextField
              label="제목"
              value={draft.title}
              error={fieldErrors.title ?? scheduleTextLimitMessage('제목은', draft.title, SCHEDULE_TITLE_MAX_LENGTH)}
              onChange={(e) => model.onFieldChange('title', e.target.value)}
              placeholder="예: 주말 정기 훈련"
            />

            <div>
              <div className="tm-text-label" style={{ marginBottom: 8 }}>종류</div>
              {model.typeEditable ? (
                <div style={{ display: 'flex', gap: 8 }}>
                  {model.typeOptions.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={draft.type === option.value}
                      className={`tm-chip ${draft.type === option.value ? 'tm-chip-active' : ''}`}
                      onClick={() => model.onFieldChange('type', option.value)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="tm-text-body">
                  {scheduleTypeLabel(draft.type)}
                  <span className="tm-text-caption" style={{ marginLeft: 8 }}>(종류는 만든 뒤 바꿀 수 없어요)</span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <div className="tm-text-label" style={{ marginBottom: 12, color: 'var(--text-muted)' }}>일정</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <TextField
              label="시작 시각"
              type="datetime-local"
              value={draft.startAt}
              error={fieldErrors.startAt}
              onChange={(e) => model.onFieldChange('startAt', e.target.value)}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--spacing-1)' }}>
              <TextField
                label="종료 시각"
                type="datetime-local"
                value={draft.endAt}
                error={fieldErrors.endAt}
                onChange={(e) => model.onFieldChange('endAt', e.target.value)}
              />
              {model.mode === 'edit' ? (
                <div className="tm-text-caption">시작·종료 시각이나 장소를 바꾸고 저장하면 불참이라고 답하지 않은 팀원에게 알림이 가요.</div>
              ) : null}
            </div>
            {draft.type !== 'MATCH' ? (
              <SchedulePlaceField
                value={draft.place}
                onChange={(place) => model.onFieldChange('place', place)}
                onPendingTextChange={model.onPlacePendingText}
                error={fieldErrors.place}
              />
            ) : null}
            <TextField
              label="정원"
              optional
              type="number"
              min={1}
              inputMode="numeric"
              placeholder="예: 12"
              value={draft.capacity}
              error={fieldErrors.capacity}
              onChange={(e) => model.onFieldChange('capacity', e.target.value)}
              action={draft.capacity ? <span className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>명</span> : undefined}
            />
            <TextField
              label="투표 마감일"
              optional
              type="datetime-local"
              value={draft.rsvpDeadlineAt}
              onChange={(e) => model.onFieldChange('rsvpDeadlineAt', e.target.value)}
            />
          </div>
        </div>

        <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <ScheduleVisibilityField
            value={draft.visibility}
            options={model.visibilityOptions}
            onChange={(value) => model.onFieldChange('visibility', value)}
          />
        </div>
      </Card>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 16 }}>
        {model.error ? <AlertBanner tone="error" message={model.error} /> : null}

        <div>
          <button
            type="submit"
            className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block"
            disabled={model.submitting || titleMissing}
            aria-describedby={titleMissing ? submitReasonId : undefined}
          >
            {model.submitting ? '저장하는 중…' : model.mode === 'edit' ? '저장' : '일정 만들기'}
          </button>
          {titleMissing ? (
            <div id={submitReasonId} className="tm-text-caption" style={{ marginTop: 'var(--spacing-2)' }} role="status">
              {model.mode === 'edit' ? '제목을 입력하면 저장할 수 있어요.' : '제목을 입력하면 일정을 만들 수 있어요.'}
            </div>
          ) : null}
        </div>
      </div>
      </form>
    </>
  );
}

// ── 내 일정 (GET /me/schedule) ────────────────────────────────────────────────

export function MySchedulePageView({ model }: { model: MyScheduleViewModel }) {
  return (
    <div className="tm-my-shell">
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={"/my"}>
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">내 일정</h1>
        </div>

        <CalendarConnectButton />

        <FilterChipGroup label="상태" options={model.statusOptions} value={model.statusFilter} onChange={model.onStatusFilterChange} />

        {model.error ? (
          <ErrorState message="일정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={model.onRetry} />
        ) : model.loading ? (
          <PageSkeleton variant="list" />
        ) : model.items.length === 0 ? (
          <EmptyState fill illustration={{ name: 'landing-hero' }} title={model.emptyTitle} sub={model.emptySub} />
        ) : (
          <div className="tm-my-list-stack">
            {model.items.map((item) => (
              <ListItem
                key={`${item.teamId}-${item.id}`}
                href={item.href}
                title={item.title}
                sub={`${item.teamName} · ${item.typeLabel} · ${item.dateTimeLabel}${item.myAttendanceLabel ? ` · ${item.myAttendanceLabel}` : ''}`}
                trailing={
                  <span className={`tm-badge ${item.stateTone === 'default' ? 'tm-badge-blue' : 'tm-badge-grey'}`}>
                    {item.stateLabel}
                  </span>
                }
                chev
              />
            ))}
          </div>
        )}
        {!model.error && !model.loading && model.hasNextPage ? (
          <>
            {model.loadMoreError ? (
              <p role="alert" className="tm-text-caption tm-load-more-error">다음 목록을 불러오지 못했어요. 다시 시도해 주세요.</p>
            ) : null}
            <button
              type="button"
              className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block tm-load-more"
              disabled={model.loadMorePending}
              onClick={model.onLoadMore}
            >
              {model.loadMorePending ? '불러오는 중…' : model.loadMoreError ? '다시 불러오기' : '더 보기'}
            </button>
          </>
        ) : null}
      </div>
  );
}
