'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  useV1CancelTeamSchedule,
  useV1SetTeamScheduleHidden,
  useV1CompleteTeamSchedule,
  useV1CreateTeamSchedule,
  useV1MyScheduleInfinite,
  useV1SetMyScheduleAttendance,
  useV1SetScheduleAttendancesOnBehalf,
  useV1TeamDetail,
  useV1TeamMatch,
  useV1TeamMatchLineup,
  useV1TeamSchedule,
  useV1TeamScheduleList,
  useV1UpdateTeamSchedule,
} from '@/hooks/use-v1-api';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { getV1ApiBaseUrl } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import { extractErrorCode } from '@/lib/error-message';
import { isHiddenFromViewerError } from '@/lib/access-denied-error';
import { useUnsavedChangesGuard } from '@/components/v1-ui/use-unsaved-changes-guard';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { BLANK_PLACE_CONFIRM, PLACE_PENDING_MESSAGE } from './schedule-place-field';
import { placeFromView, toSchedulePlacePayload } from '@/lib/place';
import { formatTournamentDateRangeWithTime, formatTournamentDateTimeLong } from '@/lib/date-utils';
import { teamScheduleCancelReasonLabel } from '@/lib/v1-status-labels';
import { hydrateLineupEditorState } from '@/app/team-matches/[id]/lineup/lineup.view-model';
import { usePublicMatch } from '@/components/public-game-records/use-public-game-records';
import { teamGameDetailHref } from '@/lib/team-game-links';
import type {
  V1CreateScheduleDto,
  V1MyScheduleItem,
  V1TeamScheduleDetail,
  V1UpdateScheduleDto,
} from '@/types/api';
import {
  ScheduleDetailPageView,
  ScheduleFormPageView,
  ScheduleListPageView,
  MySchedulePageView,
} from './team-schedules-page';
import type {
  MyScheduleStatusFilter,
  MyScheduleViewModel,
  ScheduleDetailViewModel,
  ScheduleFormDraft,
  ScheduleFormFieldErrors,
  ScheduleFormMode,
  ScheduleFormViewModel,
  ScheduleListViewModel,
  ScheduleStateFilter,
  ScheduleTypeFilter,
} from './team-schedules.types';
import {
  attendanceLockedReason,
  attendanceStatusLabel,
  buildScheduleCalendarMonth,
  buildScheduleSections,
  scheduleCalendarRange,
  dateKeyOf,
  kstMonthStart,
  isDeadlinePassed,
  isScheduleManagerRole,
  isScheduleMemberRole,
  isScheduleStaleConflict,
  mapScheduleErrorMessage,
  mapScheduleErrorMessageUnlessGated,
  scheduleDraftTimesFromDateParam,
  scheduleFieldErrorFromServer,
  validateScheduleDraft,
  myScheduleStateDisplay,
  scheduleAutoReminderNotice,
  scheduleCancelNoticeLine,
  scheduleCreatableTypeOptions,
  scheduleLinkedMatchKind,
  scheduleOpponentTeamName,
  scheduleRsvpDeadlineLabel,
  scheduleStateFilterOptions,
  scheduleTypeFilterOptions,
  scheduleTournamentOpponentTeamName,
  scheduleTypeLabel,
  scheduleVisibilityLabel,
  scheduleVisibilityOptions,
  toScheduleListItemModel,
} from './team-schedules.view-model';
import { isoToKstDatetimeLocal, kstDatetimeLocalToIso, shortKstDate } from '@/lib/kst-calendar';

// ── 목록 ──────────────────────────────────────────────────────────────────────

type ScheduleListNavigationState = {
  readonly view: 'list' | 'calendar';
  readonly typeFilter: ScheduleTypeFilter;
  readonly stateFilter: ScheduleStateFilter;
  readonly monthDate: Date;
  readonly selectedDateKey: string | null;
};

function scheduleListStateFrom(params: URLSearchParams): ScheduleListNavigationState {
  const month = params.get('month');
  const monthDate = month && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) ? new Date(`${month}-01T00:00:00`) : kstMonthStart(new Date());
  const date = params.get('date');
  const parsedDate = date && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  return {
    view: params.get('view') === 'calendar' ? 'calendar' : 'list',
    typeFilter: scheduleTypeFilterOptions().find((option) => option.value === params.get('type'))?.value ?? 'all',
    stateFilter: scheduleStateFilterOptions().find((option) => option.value === params.get('state'))?.value ?? 'all',
    monthDate,
    // Date는 2월 30일도 다음 달로 넘긴다. 원문과 왕복 비교해 존재하는 날짜만 선택한다.
    selectedDateKey: parsedDate && !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === date ? date : null,
  };
}

export function TeamScheduleListPageClient({ teamId }: { teamId: string }) {
  const team = useV1TeamDetail(teamId);
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const basePath = `/teams/${teamId}/schedules`;
  const [navigation, setNavigation] = useState(() => scheduleListStateFrom(new URLSearchParams(queryString)));
  const draft = useRef(navigation);
  const { view, typeFilter, stateFilter, monthDate, selectedDateKey } = navigation;
  useEffect(() => {
    // native history가 이미 반영한 마지막 선택을 늦게 도착한 Next query로 덮지 않는다.
    if (window.location.pathname === basePath && new URLSearchParams(window.location.search).toString() !== queryString) return;
    const restored = scheduleListStateFrom(new URLSearchParams(queryString));
    draft.current = restored;
    setNavigation(restored);
  }, [basePath, queryString]);

  function listPathForState(state: ScheduleListNavigationState) {
    const currentLocation = typeof window !== 'undefined' && window.location.pathname === basePath ? window.location : null;
    const params = new URLSearchParams(currentLocation?.search ?? queryString);
    if (state.typeFilter === 'all') params.delete('type'); else params.set('type', state.typeFilter);
    if (state.stateFilter === 'all') params.delete('state'); else params.set('state', state.stateFilter);
    if (state.view === 'list') params.delete('view'); else params.set('view', state.view);
    params.set('month', `${state.monthDate.getFullYear()}-${String(state.monthDate.getMonth() + 1).padStart(2, '0')}`);
    if (state.selectedDateKey) params.set('date', state.selectedDateKey); else params.delete('date');
    return `${basePath}?${params}${currentLocation?.hash ?? ''}`;
  }

  function changeNavigation(change: Partial<ScheduleListNavigationState>) {
    // 같은 React flush 안의 연속 입력도 draft로 합성하고, 이력 갱신은 setState 밖에서 수행한다.
    const next = { ...draft.current, ...change };
    draft.current = next;
    setNavigation(next);
    window.history.replaceState(null, '', listPathForState(next));
  }

  // 목록은 서버 순서(안 끝난 예정 전부 + 지난 일정 20건씩), 캘린더는 달력에 보이는 기간만 읽는다.
  const filters = useMemo(() => {
    const next: Record<string, string | number> =
      view === 'calendar' ? { ...scheduleCalendarRange(monthDate), limit: 100 } : { sort: 'sections', limit: 20 };
    if (typeFilter !== 'all') next.type = typeFilter;
    if (stateFilter !== 'all') next.state = stateFilter;
    return next;
  }, [view, monthDate, typeFilter, stateFilter]);

  const query = useV1TeamScheduleList(teamId, filters);
  const loaded = query.data?.pages.flatMap((page) => page.items) ?? [];
  const items = loaded.filter((item) => !item.hidden);
  const canManage = isScheduleManagerRole(team.data?.viewer.role);
  const todayKey = dateKeyOf(new Date().toISOString());
  const calendar = buildScheduleCalendarMonth(items, monthDate, todayKey);
  const monthKey = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, '0')}`;
  const inCalendarScope = (item: { startAt: string }) => {
    const dateKey = dateKeyOf(item.startAt);
    return selectedDateKey ? dateKey === selectedDateKey : dateKey.startsWith(monthKey);
  };
  const calendarItems = items.filter(inCalendarScope).map((item) => toScheduleListItemModel(item, teamId));
  const hiddenItems = loaded
    .filter((item) => item.hidden && (view === 'list' || inCalendarScope(item)))
    .map((item) => toScheduleListItemModel(item, teamId));
  const sections = view === 'list'
    ? buildScheduleSections(items, teamId)
    : calendarItems.length > 0 ? [{ key: 'calendar', title: null, items: calendarItems }] : [];
  const hasSelectedDate = view === 'calendar' && selectedDateKey !== null;
  const hasQueryFilters = typeFilter !== 'all' || stateFilter !== 'all';
  const monthStep = (step: number) => () =>
    changeNavigation({ monthDate: new Date(draft.current.monthDate.getFullYear(), draft.current.monthDate.getMonth() + step, 1), selectedDateKey: null });

  const model: ScheduleListViewModel = {
    teamId,
    teamName: team.data?.name ?? '',
    canManage,
    createHref: `/teams/${teamId}/schedules/new`,
    view,
    onViewChange: (view) => changeNavigation({ view }),
    typeFilter,
    stateFilter,
    onFilterApply: (typeFilter, stateFilter) => changeNavigation({ typeFilter, stateFilter }),
    typeOptions: scheduleTypeFilterOptions(),
    stateOptions: scheduleStateFilterOptions(),
    calendar,
    selectedDateKey,
    onSelectDate: (selectedDateKey) => changeNavigation({ selectedDateKey }),
    onPrevMonth: monthStep(-1),
    onNextMonth: monthStep(1),
    sections,
    hiddenItems,
    hasNextPage: view === 'list' && query.hasNextPage,
    loadMorePending: query.isFetchingNextPage,
    loadMoreError: query.isFetchNextPageError,
    onLoadMore: () => void query.fetchNextPage(),
    loading: query.isLoading || query.isPlaceholderData,
    error: query.isError && !query.isFetchNextPageError,
    onRetry: () => void query.refetch(),
    emptyTitle: hasSelectedDate ? '선택한 날짜에 일정이 없어요'
      : hasQueryFilters ? '조건에 맞는 일정이 없어요'
      : view === 'calendar' ? '이 달에는 일정이 없어요' : '아직 등록된 일정이 없어요',
    emptySub: hasSelectedDate ? '다른 날짜를 선택하거나 날짜 필터를 해제해 보세요.'
      : hasQueryFilters ? '종류·상태 필터를 바꿔서 다시 확인해 보세요.'
      : view === 'calendar' ? '다른 달을 넘겨서 확인해 보세요.'
      : canManage ? '팀원과 함께할 첫 일정을 만들어 보세요.'
      : '팀장·매니저가 일정을 등록하면 여기서 확인할 수 있어요.',
  };

  return <ScheduleListPageView model={model} />;
}

// ── 상세 ──────────────────────────────────────────────────────────────────────

export function TeamScheduleDetailPageClient({ teamId, scheduleId }: { teamId: string; scheduleId: string }) {
  const queryClient = useQueryClient();
  const team = useV1TeamDetail(teamId);
  const detail = useV1TeamSchedule(teamId, scheduleId, { refetchOnWindowFocus: 'always' });
  // M-M 감사: 상태 배지가 "상대팀 확정"이라 말하면서도 화면 어디에도 그 상대팀 이름·
  // 장소가 없었다. 확정된 매치일 때만(그 전엔 상대가 비어 헛수고다) 경기 상세를 한 번 더
  // 불러 요약을 보여준다. 친선·리그는 팀 매치 상세, 대회 경기는 그 조회가 404 라 공개 경기
  // 상세를 쓴다(대진표 공개 전이면 그것도 404 — 요약을 숨긴다).
  const confirmedLinkedMatch = detail.data?.matchConfirmed === true ? (detail.data.linkedMatch ?? null) : null;
  const linkedTeamMatchId = confirmedLinkedMatch?.teamMatchId ?? '';
  const linkedMatchKind = confirmedLinkedMatch ? scheduleLinkedMatchKind(confirmedLinkedMatch) : null;
  const linkedTournamentId = linkedMatchKind === 'TOURNAMENT' ? (confirmedLinkedMatch?.tournamentId ?? '') : '';
  const opponentMatch = useV1TeamMatch(linkedTournamentId ? '' : linkedTeamMatchId);
  const opponentTournamentMatch = usePublicMatch(linkedTournamentId, linkedTournamentId ? linkedTeamMatchId : '');
  const setAttendance = useV1SetMyScheduleAttendance(teamId, scheduleId);
  const cancelSchedule = useV1CancelTeamSchedule(teamId, scheduleId);
  const completeSchedule = useV1CompleteTeamSchedule(teamId, scheduleId);
  const setHidden = useV1SetTeamScheduleHidden(teamId, scheduleId);
  const [hiddenError, setHiddenError] = useState<string | null>(null);
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const [attendanceError, setAttendanceError] = useState<string | null>(null);

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelHide, setCancelHide] = useState(false);

  const schedule = detail.data;
  // 데스크톱 뒤로가기(AppBackLink)의 fallback — 들어온 화면이 없을 때만 쓴다.
  const backHref = `/teams/${teamId}/schedules`;
  const viewerRole = team.data?.viewer.role;
  const canManage = isScheduleManagerRole(viewerRole);
  const canRsvp = isScheduleMemberRole(viewerRole);
  const friendlyTeamMatchId =
    linkedTeamMatchId && schedule?.linkedMatch?.tournamentId === null && schedule.linkedMatch.leagueId === null
      ? linkedTeamMatchId
      : '';
  // 명단 조회(GET /team-matches/:id/lineup)는 팀장·매니저만 된다 — 멤버는 부르지 않는다(403).
  const friendlyLineup = useV1TeamMatchLineup(friendlyTeamMatchId, { enabled: canManage });

  /** 게이트 오류면 null — 호출부는 오류 상태를 세우지 않는다. */
  function reportPossibleConflict(err: unknown, fallback: string): string | null {
    const message = mapScheduleErrorMessageUnlessGated(err, fallback);
    if (message !== null && isScheduleStaleConflict(err)) {
      setConflictBanner(message);
      void detail.refetch();
    }
    return message;
  }

  function reportBannerError(err: unknown, fallback: string) {
    const message = reportPossibleConflict(err, fallback);
    if (message !== null) setConflictBanner(message);
  }

  function onSetStatus(status: 'GOING' | 'NOT_GOING') {
    if (!schedule) return;
    setAttendanceError(null);
    setAttendance.mutate(
      { status, expectedVersion: schedule.myAttendance?.version ?? 0 },
      { onError: (err) => setAttendanceError(reportPossibleConflict(err, '참석 여부를 바꾸지 못했어요.')) },
    );
  }

  function onCancelConfirm() {
    if (!schedule) return;
    setCancelError(null);
    cancelSchedule.mutate(
      // 끈 채면 필드를 빼 둔다 — 배포 중간의 옛 서버는 모르는 필드를 400 으로 막는다.
      { expectedVersion: schedule.version, cancelReason: cancelReason.trim(), ...(cancelHide ? { hide: true } : {}) },
      {
        onSuccess: () => {
          setCancelOpen(false);
          setCancelReason('');
          setCancelHide(false);
        },
        onError: (err) => setCancelError(reportPossibleConflict(err, '일정을 취소하지 못했어요.')),
      },
    );
  }

  function onComplete() {
    if (!schedule) return;
    completeSchedule.mutate(
      { expectedVersion: schedule.version },
      { onError: (err) => reportBannerError(err, '일정을 완료 처리하지 못했어요.') },
    );
  }

  const rsvpDeadlinePassed = isDeadlinePassed(schedule?.rsvpDeadlineAt ?? null);
  // 본인 응답과 대리 표시가 **같은 제약**을 따르도록 판정을 한 곳에서 만든다 —
  // 마감이 지났거나 일정이 SCHEDULED 가 아니면 대리로도 바꿀 수 없다. 둘이 갈리면
  // "팀장은 마감 후에도 바꿀 수 있나?"가 화면마다 다르게 답해진다.
  const attendanceDisabled = !schedule || schedule.state !== 'SCHEDULED' || rsvpDeadlinePassed;
  const { data: me } = useV1AuthMe();
  const [proxyError, setProxyError] = useState<string | null>(null);
  const setAttendancesOnBehalf = useV1SetScheduleAttendancesOnBehalf(teamId, scheduleId);
  async function onSaveProxy(changes: Parameters<ScheduleDetailViewModel['attendees']['onSaveProxy']>[0]): Promise<boolean> {
    setProxyError(null);
    try {
      const { failures } = await setAttendancesOnBehalf.mutateAsync(changes);
      const [first] = failures;
      if (!first) return true;
      const nickname = schedule?.attendees?.find((attendee) => attendee.userId === first.userId)?.nickname ?? '팀원';
      const who = failures.length > 1 ? `${nickname}님 외 ${failures.length - 1}명` : `${nickname}님`;
      setProxyError(`${who}의 응답은 저장하지 못했어요. ${mapScheduleErrorMessage(first.error, '다시 시도해 주세요.')}`);
    } catch (err) {
      setProxyError(mapScheduleErrorMessageUnlessGated(err, '응답을 저장하지 못했어요.'));
    }
    return false;
  }

  const history: ScheduleDetailViewModel['history'] = [];
  if (schedule?.state === 'CANCELLED') {
    history.push({ label: '취소됨', detail: schedule.cancelledAt ? formatTournamentDateTimeLong(schedule.cancelledAt) : null });
    const cancelReasonLabel = teamScheduleCancelReasonLabel(schedule.cancelReason);
    if (cancelReasonLabel) history.push({ label: '취소 사유', detail: cancelReasonLabel });
  } else if (schedule?.state === 'COMPLETED') {
    history.push({ label: '완료 처리됨', detail: null });
  }

  const matchDisplay = schedule ? myScheduleStateDisplay(schedule, new Date()) : null;

  const opponentTeamName = linkedTournamentId
    ? scheduleTournamentOpponentTeamName(opponentTournamentMatch.data, teamId)
    : scheduleOpponentTeamName(opponentMatch.data, teamId);
  const opponentHref = confirmedLinkedMatch && linkedMatchKind
    ? teamGameDetailHref({
        competitionKind: linkedMatchKind,
        competitionId: confirmedLinkedMatch.leagueId ?? confirmedLinkedMatch.tournamentId,
        teamMatchId: confirmedLinkedMatch.teamMatchId,
      })
    : null;
  const opponent: ScheduleDetailViewModel['opponent'] =
    opponentHref && opponentTeamName
      ? {
          teamName: opponentTeamName,
          placeName: linkedTournamentId ? (opponentTournamentMatch.data?.venue ?? null) : (opponentMatch.data?.place?.name ?? null),
          teamMatchHref: opponentHref,
        }
      : null;

  const rosterEntries = friendlyLineup.data ? hydrateLineupEditorState(friendlyLineup.data).participants : null;
  const rosterViewerId = me?.user.id ?? null;
  const roster: ScheduleDetailViewModel['roster'] =
    friendlyTeamMatchId && schedule?.state !== 'CANCELLED'
      ? {
          count: rosterEntries ? rosterEntries.length : null,
          viewerIncluded:
            rosterEntries && rosterEntries.length > 0 && rosterViewerId
              ? rosterEntries.some((entry) => entry.userId === rosterViewerId)
              : null,
          href: canManage
            ? `/team-matches/${friendlyTeamMatchId}/lineup`
            : null,
        }
      : null;

  const model: ScheduleDetailViewModel = {
    teamId,
    scheduleId,
    backHref,
    title: schedule?.title ?? '불러오는 중…',
    typeLabel: schedule ? scheduleTypeLabel(schedule.type, schedule.isInternalMatch) : '',
    stateLabel: matchDisplay?.stateLabel ?? '',
    stateTone: matchDisplay?.stateTone ?? 'default',
    state: schedule?.state ?? 'SCHEDULED',
    dateTimeLabel: schedule ? formatTournamentDateRangeWithTime(schedule.startAt, schedule.endAt) ?? '일정 미정' : '',
    calendarFileHref: canRsvp && schedule ? `${getV1ApiBaseUrl()}/teams/${teamId}/schedules/${scheduleId}/calendar.ics` : null,
    visibilityLabel: schedule ? scheduleVisibilityLabel(schedule.visibility) : '',
    placeLabel: schedule && schedule.type !== 'MATCH' ? [schedule.place?.name ?? '장소 미정', schedule.place?.address].filter(Boolean).join(' · ') : null,
    capacityLabel: schedule?.capacity != null ? `정원 ${schedule.goingCount}/${schedule.capacity}명` : null,
    opponent,
    roster,
    version: schedule?.version ?? 0,
    conflictBanner,
    onDismissConflict: () => setConflictBanner(null),
    history,
    attendance: {
      visible: canRsvp,
      myStatus: schedule?.myAttendance?.status ?? null,
      waitlistPosition: schedule?.myAttendance?.waitlistPosition ?? null,
      counts: { going: schedule?.goingCount ?? 0, waitlisted: schedule?.waitlistedCount ?? 0 },
      deadlineLabel: scheduleRsvpDeadlineLabel(schedule?.rsvpDeadlineAt ?? null),
      deadlinePassed: rsvpDeadlinePassed,
      disabled: !schedule || schedule.state !== 'SCHEDULED' || rsvpDeadlinePassed || setAttendance.isPending,
      disabledReason: schedule ? attendanceLockedReason(schedule.state, rsvpDeadlinePassed) : null,
      absenceNotice: absenceNotice(schedule),
      goingBlocked: Boolean(schedule?.myAttendance?.absence) && schedule?.type === 'MATCH',
      pending: setAttendance.isPending,
      error: attendanceError,
      onSetStatus,
      friendlyMatch: Boolean(schedule?.linkedMatch) && schedule?.linkedMatch?.tournamentId === null && schedule.linkedMatch.leagueId === null,
    },
    attendees: {
      visible: Boolean(schedule?.attendees),
      items: (schedule?.attendees ?? []).map((attendee) => ({
        userId: attendee.userId,
        nickname: attendee.nickname,
        profileImageUrl: attendee.profileImageUrl,
        status: attendee.status,
        absent: attendee.absent,
        proxied: attendee.proxied,
        version: attendee.version,
      })),
      // 대리 표시는 팀장·매니저만 — 서버도 403 으로 막지만 누를 수 없는 버튼을
      // 보여주고 눌러서 실패하게 두지 않는다. 마감·상태 제약은 본인 응답과 같은
      // 판정을 쓴다(attendance.disabled) — 마감이 지났으면 대리로도 못 바꾼다.
      canProxy: canManage && !attendanceDisabled,
      // 자기 줄에는 대리 버튼을 내지 않는다 — 위쪽 "내 참석"이 같은 일을 한다.
      // 아직 /auth/me 가 안 왔으면 null 이고, 그동안은 어느 줄에도 버튼이 안 뜬다:
      // 잠깐 안 보이는 쪽이, 자기 줄에 잘못 떴다가 사라지는 쪽보다 낫다.
      viewerUserId: me?.user.id ?? null,
      proxyPending: setAttendancesOnBehalf.isPending,
      proxyError,
      onSaveProxy,
    },
    manage: {
      visible: canManage && schedule?.state === 'SCHEDULED',
      editHref: `/teams/${teamId}/schedules/${scheduleId}/edit`,
      internalMatchHref: schedule?.internalMatchId ? `/teams/${teamId}/internal-matches/${schedule.internalMatchId}` : null,
      onCancel: () => {
        setCancelError(null);
        setCancelOpen(true);
      },
      onComplete,
      canComplete: Boolean(schedule && schedule.state === 'SCHEDULED' && new Date(schedule.endAt).getTime() <= Date.now()),
      // 이 사유는 `manage.visible`(위 382행 — `state === 'SCHEDULED'`를 이미
      // 요구한다) 안에서만 렌더되므로, 취소·종료된 일정을 위한 분기는 화면에
      // 도달할 수 없다. 도달 못 하는 문구를 남겨두면 이후에 그게 노출된다고
      // 오해하게 되므로 시간 조건만 남긴다.
      completeDisabledReason:
        schedule && new Date(schedule.endAt).getTime() > Date.now()
          ? '경기가 끝난 뒤에 완료 처리할 수 있어요.'
          : null,
      cancelPending: cancelSchedule.isPending,
      completePending: completeSchedule.isPending,
      autoReminderNotice: scheduleAutoReminderNotice({
        rsvpDeadlineAt: schedule?.rsvpDeadlineAt ?? null,
      }),
    },
    hidden: {
      value: Boolean(schedule?.hidden),
      canChange: canManage && schedule?.state === 'CANCELLED',
      pending: setHidden.isPending,
      error: hiddenError,
      onToggle: () => {
        setHiddenError(null);
        setHidden.mutate(!schedule?.hidden, {
          onError: (err) => setHiddenError(mapScheduleErrorMessageUnlessGated(err, '바꾸지 못했어요. 다시 시도해 주세요.')),
        });
      },
    },
    cancelModal: {
      open: cancelOpen,
      noticeLine: schedule ? scheduleCancelNoticeLine(schedule.visibility) : '',
      reason: cancelReason,
      onReasonChange: setCancelReason,
      hide: cancelHide,
      onHideChange: setCancelHide,
      onConfirm: onCancelConfirm,
      onDismiss: () => {
        setCancelOpen(false);
        setCancelError(null);
      },
      pending: cancelSchedule.isPending,
      error: cancelError,
    },
    loading: detail.isLoading,
    error: detail.isError,
    inaccessible: detail.isError && isHiddenFromViewerError(detail.error),
    onRetry: () => void detail.refetch(),
  };

  return <ScheduleDetailPageView model={model} />;
}

// ── 생성/수정 폼 ───────────────────────────────────────────────────────────────

const EMPTY_DRAFT: ScheduleFormDraft = {
  title: '',
  type: 'TRAINING',
  startAt: '',
  endAt: '',
  capacity: '',
  rsvpDeadlineAt: '',
  visibility: 'TEAM',
  place: null,
};

export function TeamScheduleFormPageClient({ teamId, scheduleId }: { teamId: string; scheduleId?: string }) {
  const router = useRouter();
  const mode: ScheduleFormMode = scheduleId ? 'edit' : 'create';
  const team = useV1TeamDetail(teamId);
  const detail = useV1TeamSchedule(teamId, scheduleId ?? '', { enabled: mode === 'edit' });
  const create = useV1CreateTeamSchedule(teamId);
  const update = useV1UpdateTeamSchedule(teamId, scheduleId ?? '');

  const canManage = isScheduleManagerRole(team.data?.viewer.role);
  /** The viewer's role is unknown until the team query settles. Treat that window as "still
   * loading" rather than as "allowed" -- see the model comment below. */
  const teamPending = team.data === undefined && !team.isError;
  const searchParams = useSearchParams();
  // 팀 상세 달력의 [이 날 일정 만들기]가 `?date=` 로 고른 날을 넘긴다 — 만들기에서만, 처음 한 번만 채운다.
  const [initialDraft] = useState<ScheduleFormDraft>(() => {
    const times = mode === 'create' ? scheduleDraftTimesFromDateParam(searchParams.get('date')) : null;
    return times ? { ...EMPTY_DRAFT, ...times } : EMPTY_DRAFT;
  });
  const [draft, setDraft] = useState<ScheduleFormDraft>(initialDraft);
  // 나가기 확인의 기준 — 사용자가 손대기 전 값(만들기는 처음 채움, 수정은 불러온 일정).
  const [baseline, setBaseline] = useState<ScheduleFormDraft | null>(mode === 'create' ? initialDraft : null);
  const [hydrated, setHydrated] = useState(mode === 'create');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ScheduleFormFieldErrors>({});
  const [errorFocusTick, setErrorFocusTick] = useState(0);
  const [rechecking, setRechecking] = useState(false);
  const [placePendingText, setPlacePendingText] = useState('');
  const { confirm, ConfirmModal: BlankPlaceModal } = useConfirm();
  const dirty = baseline !== null && (Object.keys(baseline) as Array<keyof ScheduleFormDraft>).some((key) => draft[key] !== baseline[key]);
  const { UnsavedChangesModal } = useUnsavedChangesGuard(dirty);

  useEffect(() => {
    if (mode !== 'edit' || !detail.data || hydrated) return;
    const loaded: ScheduleFormDraft = {
      title: detail.data.title,
      type: detail.data.type,
      startAt: isoToKstDatetimeLocal(detail.data.startAt),
      endAt: isoToKstDatetimeLocal(detail.data.endAt),
      capacity: detail.data.capacity != null ? String(detail.data.capacity) : '',
      rsvpDeadlineAt: isoToKstDatetimeLocal(detail.data.rsvpDeadlineAt),
      // MEMBERS는 폼 선택지에서 뺐다(TEAM과 백엔드 동작이 동일 — scheduleVisibilityOptions()
      // 주석 참고). 레거시로 MEMBERS가 저장된 일정을 열면 TEAM으로 정규화해 토글에 항상
      // 선택된 버튼이 보이게 한다. 실제 접근 범위는 바뀌지 않는다.
      visibility: detail.data.visibility === 'MEMBERS' ? 'TEAM' : detail.data.visibility,
      place: placeFromView(detail.data.place),
    };
    setDraft(loaded);
    setBaseline(loaded);
    setHydrated(true);
  }, [mode, detail.data, hydrated]);

  function onFieldChange<K extends keyof ScheduleFormDraft>(field: K, value: ScheduleFormDraft[K]) {
    setDraft((prev) => ({ ...prev, [field]: value }));
    // 고친 칸의 오류는 거둔다. 종료 시각이 시작보다 이른 오류는 시작 시각을 고쳐서 풀릴 수도 있다.
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next[field as keyof ScheduleFormFieldErrors];
      if (field === 'startAt' && draft.endAt) delete next.endAt;
      return next;
    });
  }

  function showFieldErrors(errors: ScheduleFormFieldErrors) {
    setError(null);
    setFieldErrors(errors);
    setErrorFocusTick((tick) => tick + 1);
  }

  /** 서버가 입력칸 하나를 지목해 거절하면 그 칸 옆에, 아니면 폼 아래 배너에 보인다. */
  function reportSubmitError(err: unknown, fallback: string) {
    const fieldError = scheduleFieldErrorFromServer(err);
    if (fieldError) {
      showFieldErrors({ [fieldError.field]: fieldError.message });
      // 정원 거절은 화면의 참석 확정 인원이 낡았다는 뜻이다 — 최신 인원으로 다시 검사하게 한다.
      if (mode === 'edit' && fieldError.field === 'capacity') void detail.refetch();
      return;
    }
    setError(mapScheduleErrorMessageUnlessGated(err, fallback));
    if (mode === 'edit' && isScheduleStaleConflict(err)) void detail.refetch();
  }

  function validateDraft(source: V1TeamScheduleDetail | undefined) {
    return validateScheduleDraft(draft, { currentCapacity: source?.capacity ?? null, goingCount: source?.goingCount ?? 0 });
  }

  function onSubmit() {
    // 제목이 비면 저장 버튼이 막혀 있다 — 엔터로 넘어오는 제출도 같은 문을 지난다.
    if (!draft.title.trim()) return;
    const errors = validateDraft(detail.data);
    if (mode === 'edit' && errors.capacity) {
      // 화면의 참석 확정 인원은 낡았을 수 있다 — 막기 전에 최신 값으로 다시 확인한다.
      setRechecking(true);
      void detail.refetch().then((fresh) => {
        setRechecking(false);
        submitChecked(validateDraft(fresh.data ?? detail.data));
      });
      return;
    }
    submitChecked(errors);
  }

  function submitChecked(errors: ScheduleFormFieldErrors) {
    const startAtIso = kstDatetimeLocalToIso(draft.startAt);
    const endAtIso = kstDatetimeLocalToIso(draft.endAt);
    if (!draft.place && placePendingText && draft.type !== 'MATCH') errors = { ...errors, place: PLACE_PENDING_MESSAGE };
    if (Object.keys(errors).length > 0 || !startAtIso || !endAtIso) {
      showFieldErrors(errors);
      return;
    }
    setError(null);
    setFieldErrors({});
    const capacityNum = draft.capacity.trim() ? Number(draft.capacity) : undefined;
    const rsvpDeadlineIso = kstDatetimeLocalToIso(draft.rsvpDeadlineAt) ?? undefined;

    if (mode === 'create') {
      // MATCH 일정은 팀매치가 시스템으로만 만든다(서버가 SCHEDULE_MATCH_TYPE_SYSTEM_ONLY 로 거부).
      // draft.type 은 수정 모드에서 기존 일정 값을 그대로 받아오므로 MATCH 가 될 수 있는데,
      // 그 값이 생성 경로로 새면 서버에서 422 로 떨어진다. 조용히 다른 타입으로 바꾸면 사용자가
      // 의도하지 않은 일정이 만들어지므로, 만들지 않고 이유를 알린다.
      if (draft.type === 'MATCH') {
        setError('매치 일정은 매치를 만들면 자동으로 생겨요. 여기서는 훈련이나 이벤트만 만들 수 있어요.');
        return;
      }
      const payload: V1CreateScheduleDto = {
        title: draft.title.trim(),
        type: draft.type,
        startAt: startAtIso,
        endAt: endAtIso,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        capacity: capacityNum,
        rsvpDeadlineAt: rsvpDeadlineIso,
        visibility: draft.visibility,
        ...toSchedulePlacePayload(draft.place),
      };
      const send = () => create.mutate(payload, {
        onSuccess: (result) => router.push(`/teams/${teamId}/schedules/${result.id}`),
        onError: (err) => reportSubmitError(err, '일정을 만들지 못했어요.'),
      });
      if (draft.place) send();
      else void confirm(BLANK_PLACE_CONFIRM).then((ok) => { if (ok) send(); });
      return;
    }

    if (!detail.data) return;
    const payload: V1UpdateScheduleDto = {
      expectedVersion: detail.data.version,
      title: draft.title.trim(),
      startAt: startAtIso,
      endAt: endAtIso,
      capacity: capacityNum ?? null,
      // 필드가 비어있으면 명시적으로 null(서버가 SQL NULL로 지움), 값이 있으면 그 값,
      // 미로딩 상태에서 값이 있었는데 사용자가 손대지 않은 경우도 위 draft 값 그대로 보낸다.
      rsvpDeadlineAt: draft.rsvpDeadlineAt.trim() ? rsvpDeadlineIso : null,
      visibility: draft.visibility,
      // 바꾼 경우에만 보낸다. MATCH 는 고를 수 없어 늘 빠진다.
      ...(draft.type !== 'MATCH' && draft.type !== baseline?.type ? { type: draft.type } : {}),
      // 손대지 않은 장소는 보내지 않는다.
      ...(draft.place !== baseline?.place ? toSchedulePlacePayload(draft.place) : {}),
    };
    update.mutate(payload, {
      onSuccess: () => router.push(`/teams/${teamId}/schedules/${scheduleId}`),
      onError: (err) => reportSubmitError(err, '일정을 저장하지 못했어요.'),
    });
  }

  const backHref = mode === 'edit' ? `/teams/${teamId}/schedules/${scheduleId}` : `/teams/${teamId}/schedules`;

  const model: ScheduleFormViewModel = {
    mode,
    backHref,
    draft,
    fieldErrors,
    errorFocusTick,
    onFieldChange,
    onPlacePendingText: setPlacePendingText,
    typeOptions: scheduleCreatableTypeOptions(),
    typeEditable: mode === 'create' || (detail.data !== undefined && detail.data.type !== 'MATCH'),
    typeChanged: mode === 'edit' && baseline !== null && draft.type !== baseline.type,
    visibilityOptions: scheduleVisibilityOptions(),
    onSubmit,
    submitting: create.isPending || update.isPending || rechecking,
    error,
    // ScheduleFormPageView branches forbidden -> loadError -> loading, so both flags below are
    // computed against `teamPending` to keep the live form unreachable until the viewer's role is
    // actually known. The previous `Boolean(team.data) && !canManage` failed OPEN: on a direct load
    // of /new or /edit there is no cached team query yet, so team.data is undefined, canManage is
    // false, and forbidden was ALSO false -- which fell through to rendering the fully interactive,
    // submittable form to a non-manager for the duration of the team-detail fetch. Every other
    // route in this file derives visibility from canManage alone, which is false-by-default and
    // therefore already fail-closed; this form path was the sole exception.
    loading: teamPending || (mode === 'edit' && (detail.isLoading || !hydrated) && !detail.isError),
    loadError: team.isError || (mode === 'edit' && detail.isError),
    onRetry: () => {
      if (team.isError) void team.refetch();
      if (mode === 'edit' && detail.isError) void detail.refetch();
    },
    forbidden: !teamPending && !team.isError && !canManage,
  };

  return (
    <>
      <ScheduleFormPageView model={model} />
      {UnsavedChangesModal}
      {BlankPlaceModal}
    </>
  );
}

// ── 내 일정 (GET /me/schedule) ────────────────────────────────────────────────

const MY_SCHEDULE_STATUS_OPTIONS: MyScheduleViewModel['statusOptions'] = [
  { value: 'all', label: '전체' },
  { value: 'scheduled', label: '예정' },
  { value: 'past', label: '지난' },
  { value: 'cancelled', label: '취소됨' },
  { value: 'completed', label: '완료' },
];

const MY_SCHEDULE_EMPTY_COPY: Record<MyScheduleStatusFilter, { title: string; sub: string }> = {
  all: { title: '예정된 일정이 없어요', sub: '소속 팀에서 일정을 등록하면 여기서 한 번에 확인할 수 있어요.' },
  scheduled: { title: '예정된 일정이 없어요', sub: '소속 팀에서 일정을 등록하면 여기서 한 번에 확인할 수 있어요.' },
  past: { title: '끝났지만 아직 정리되지 않은 일정이 없어요', sub: '경기 결과가 정리되거나 완료 처리되면 여기서 빠져요.' },
  cancelled: { title: '취소된 일정이 없어요', sub: '취소된 일정이 생기면 여기에 모여요.' },
  completed: { title: '완료된 일정이 없어요', sub: '일정이 끝나고 결과가 정리되면 여기에 모여요.' },
};

export function MySchedulePageClient() {
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const urlStatus = MY_SCHEDULE_STATUS_OPTIONS.find((option) => option.value === searchParams.get('status'))?.value ?? 'all';
  const [statusFilter, setStatusFilter] = useState<MyScheduleStatusFilter>(urlStatus);
  useEffect(() => {
    // 이전 Next query가 늦게 도착해도 실제 URL의 마지막 선택을 덮지 않는다.
    if (window.location.pathname === '/my/schedule' && new URLSearchParams(window.location.search).toString() !== queryString) return;
    setStatusFilter(urlStatus);
  }, [urlStatus, queryString]);

  function schedulePathForStatus(status: MyScheduleStatusFilter) {
    const currentLocation = typeof window !== 'undefined' && window.location.pathname === '/my/schedule' ? window.location : null;
    const params = new URLSearchParams(currentLocation?.search ?? queryString);
    if (status === 'all') params.delete('status');
    else params.set('status', status);
    const query = params.toString();
    return `/my/schedule${query ? `?${query}` : ''}${currentLocation?.hash ?? ''}`;
  }

  const filters = useMemo(
    () => (statusFilter === 'all' ? { limit: 50 } : { limit: 50, status: statusFilter }),
    [statusFilter],
  );
  const query = useV1MyScheduleInfinite(filters);
  // 쪽 사이에 시각이 흘러 경계의 일정이 묶음을 옮기면 두 쪽에 다 실릴 수 있다 — 한 번만 보인다.
  const scheduleItems = useMemo(() => {
    const byId = new Map<string, V1MyScheduleItem>();
    for (const item of (query.data?.pages ?? []).flatMap((page) => page.items)) if (!byId.has(item.id)) byId.set(item.id, item);
    return [...byId.values()];
  }, [query.data]);

  const model: MyScheduleViewModel = {
    statusFilter,
    onStatusFilterChange: (value) => {
      setStatusFilter(value);
      // Next native-history 연동으로 query와 앱 history stamp를 함께 갱신한다.
      window.history.replaceState(null, '', schedulePathForStatus(value));
    },
    statusOptions: MY_SCHEDULE_STATUS_OPTIONS,
    items: scheduleItems.map((item) => {
      const display = myScheduleStateDisplay(item, new Date());
      return {
        id: item.id,
        teamId: item.teamId,
        teamName: item.teamName ?? '팀',
        title: item.title,
        typeLabel: scheduleTypeLabel(item.type, item.isInternalMatch),
        stateLabel: display.stateLabel,
        stateTone: display.stateTone,
        dateTimeLabel: formatTournamentDateRangeWithTime(item.startAt, item.endAt) ?? '일정 미정',
        myAttendanceLabel: item.myAttendanceStatus ? attendanceStatusLabel(item.myAttendanceStatus) : null,
        href: `/teams/${item.teamId}/schedules/${item.id}`,
      };
    }),
    loading: query.isLoading,
    error: query.isError && !query.isFetchNextPageError,
    onRetry: () => void query.refetch(),
    hasNextPage: query.hasNextPage,
    loadMorePending: query.isFetchingNextPage,
    loadMoreError: query.isFetchNextPageError,
    onLoadMore: () => void query.fetchNextPage(),
    emptyTitle: MY_SCHEDULE_EMPTY_COPY[statusFilter].title,
    emptySub: MY_SCHEDULE_EMPTY_COPY[statusFilter].sub,
  };

  return <MySchedulePageView model={model} />;
}

/** 결장 기간 때문에 내 응답이 정해졌을 때의 한 줄. 경기 일정은 본인이 바꿀 수 없어 팀장·매니저에게 알리라고 한다. */
function absenceNotice(schedule: V1TeamScheduleDetail | undefined): string | null {
  const mine = schedule?.myAttendance;
  if (!schedule || !mine?.absence) return null;
  if (mine.status !== 'NOT_GOING') return '결장 기간이지만 이 일정만 참석으로 바꿨어요.';
  const range = `${shortKstDate(Date.parse(mine.absence.startsAt))} ~ ${shortKstDate(Date.parse(mine.absence.endsAt) - 1)}`;
  return `결장 기간(${range})이라 자동으로 불참이 됐어요. ${schedule.type === 'MATCH' ? '나올 수 있으면 팀장·매니저에게 알려 주세요.' : '나올 수 있으면 참석을 눌러 주세요.'}`;
}
