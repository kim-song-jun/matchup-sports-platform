import type { V1ScheduleState, V1ScheduleType, V1ScheduleVisibility } from '@/types/api';
import type { PlaceValue } from '@/lib/place';

export type ScheduleTypeFilter = 'all' | V1ScheduleType | 'INTERNAL';
export type ScheduleStateFilter = 'all' | V1ScheduleState;

export type ScheduleListItemModel = {
  id: string;
  title: string;
  type: V1ScheduleType;
  typeLabel: string;
  state: V1ScheduleState;
  /**
   * MATCH 타입 SCHEDULED 카드는 matchConfirmed에 따라 "상대팀 모집 중"/"상대팀 확정"으로
   * 오버라이드된다 — 그 외(TRAINING/EVENT, 또는 CANCELLED/COMPLETED)는 제네릭 라벨 그대로.
   */
  stateLabel: string;
  /** 취소/완료는 muted, 예정은 default — 배지 색 결정에 사용(가확정 MATCH도 muted로 오버라이드) */
  stateTone: 'default' | 'muted';
  /** 캘린더 그루핑용 로컬 날짜 키 (YYYY-MM-DD) */
  dateKey: string;
  dateTimeLabel: string;
  attendanceSummary: string | null;
  visibilityLabel: string;
  href: string;
};

export type ScheduleCalendarDayModel = {
  dateKey: string;
  dayNumber: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  scheduleCount: number;
};

export type ScheduleCalendarModel = {
  monthLabel: string;
  weeks: ScheduleCalendarDayModel[][];
};

export type ScheduleListViewModel = {
  teamId: string;
  teamName: string;
  /** owner/manager만 true — 일정 생성 CTA 노출 여부 */
  canManage: boolean;
  createHref: string;
  view: 'list' | 'calendar';
  onViewChange: (view: 'list' | 'calendar') => void;
  typeFilter: ScheduleTypeFilter;
  stateFilter: ScheduleStateFilter;
  /** 필터 시트의 「적용하기」 — 두 값을 한 번에 바꾼다. */
  onFilterApply: (typeFilter: ScheduleTypeFilter, stateFilter: ScheduleStateFilter) => void;
  typeOptions: Array<{ value: ScheduleTypeFilter; label: string }>;
  stateOptions: Array<{ value: ScheduleStateFilter; label: string }>;
  calendar: ScheduleCalendarModel;
  selectedDateKey: string | null;
  onSelectDate: (dateKey: string | null) => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  /** 목록은 다가오는·오늘·지난 묶음, 캘린더는 제목 없는 한 묶음. 비어 있으면 빈 상태를 그린다. */
  sections: ScheduleListSection[];
  /** 목록에서 숨긴 취소 일정 — 접어 두고 「보기」로 편다. */
  hiddenItems: ScheduleListItemModel[];
  /** 「지난 일정 더 보기」 — 목록 보기에서만 true 가 된다. */
  hasNextPage: boolean;
  loadMorePending: boolean;
  loadMoreError: boolean;
  onLoadMore: () => void;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  emptyTitle: string;
  emptySub: string;
};

export type ScheduleListSection = {
  key: string;
  title: string | null;
  items: ScheduleListItemModel[];
};

export type ScheduleAttendanceModel = {
  visible: boolean;
  myStatus: 'GOING' | 'NOT_GOING' | 'WAITLISTED' | null;
  waitlistPosition: number | null;
  /** Only the aggregates the schedule read paths actually return. The backend's `toSummary()`
   * and `detail()` compute `goingCount`/`waitlistedCount` only -- the NOT_GOING total exists
   * solely on the ephemeral `PUT .../attendance/me` mutation response, so they are NOT part of a
   * schedule read. Carrying them here would force the caller to invent a value, which is how this
   * shape previously rendered a permanent, fabricated "불참 0명". */
  counts: { going: number; waitlisted: number };
  deadlineLabel: string | null;
  deadlinePassed: boolean;
  disabled: boolean;
  disabledReason: string | null;
  /** 결장 기간 안내 한 줄. */
  absenceNotice: string | null;
  /** 결장 중인 경기 일정 — 본인이 참석으로 바꿀 수 없다(서버 409). */
  goingBlocked: boolean;
  pending: boolean;
  error: string | null;
  onSetStatus: (status: 'GOING' | 'NOT_GOING') => void;
  /**
   * 친선 경기 일정이면 응답을 "올 수 있어요? (팀장 참고용)"으로 부른다 — 출전은 참석명단이 정하므로
   * 둘 다 "참석"이면 겹쳐 읽혔다(H5 결정 6). 훈련·모임·대회·리그 일정은 "참석/불참" 그대로다.
   */
  friendlyMatch: boolean;
};

export type ScheduleAttendeeItem = {
  userId: string;
  nickname: string;
  profileImageUrl: string | null;
  status: 'GOING' | 'NOT_GOING' | 'WAITLISTED' | 'NO_RESPONSE';
  /** 결장 기간이라 자동으로 불참이 된 사람. */
  absent?: boolean;
  /** 팀장·매니저가 대신 정한 응답이면 true. 팀장·매니저에게만 내려온다. */
  proxied?: boolean;
  /** 대신 응답을 바꿀 때 보낼 버전. 팀장·매니저에게만 내려온다. */
  version?: number;
};

export type ProxyAttendanceStatus = 'GOING' | 'NOT_GOING' | 'NO_RESPONSE';

/** 팀원 응답 현황(참석·미응답·불참). 비멤버/공개 열람자에게는 서버가 attendees=null을 내려주므로 visible=false다. */
export type ScheduleAttendeeListModel = {
  visible: boolean;
  items: ScheduleAttendeeItem[];
  /**
   * 팀장·매니저가 답하지 않은 팀원의 응답을 대신 정할 수 있는지. false 면 「미응답 설정」이 렌더되지 않는다 —
   * 서버도 403 으로 막지만, 누를 수 없는 버튼을 보여주고 눌러서 실패하게 두지 않는다.
   */
  canProxy: boolean;
  proxyPending: boolean;
  proxyError: string | null;
  /** 내 줄은 「미응답 설정」에서 뺀다(위쪽 「내 참석」이 같은 일을 한다). 로그인 정보를 못 받았으면 null 이고 그동안은 설정을 열지 않는다. */
  viewerUserId: string | null;
  /** 고른 사람만 저장한다. 모두 저장됐으면 true, 하나라도 실패하면 proxyError 를 채우고 false. */
  onSaveProxy: (changes: Array<{ userId: string; status: ProxyAttendanceStatus; expectedVersion: number }>) => Promise<boolean>;
};

export type ScheduleManageActionsModel = {
  visible: boolean;
  editHref: string;
  /** 팀 내 경기가 만든 일정은 일정에서 못 고치므로(서버 409) 수정·취소 대신 그 경기로 보낸다. */
  internalMatchHref?: string | null;
  onCancel: () => void;
  onComplete: () => void;
  canComplete: boolean;
  /** canComplete가 false일 때 버튼을 disabled로 계속 보여주면서 그 사유를 알려준다
   * (attendance.disabledReason과 동일한 관례). canComplete가 true면 null. */
  completeDisabledReason: string | null;
  cancelPending: boolean;
  completePending: boolean;
  /** 자동 알림이 언제 나가는지 알리는 안내 문장들 — `scheduleAutoReminderNotice`. 없으면 빈 배열. */
  autoReminderNotice: string[];
};

export type ScheduleHistoryEntry = {
  label: string;
  detail: string | null;
};

export type ScheduleDetailViewModel = {
  teamId: string;
  scheduleId: string;
  backHref: string;
  title: string;
  typeLabel: string;
  stateLabel: string;
  /** 취소/완료는 muted, 예정은 default — 배지 색 결정에 사용 (가확정 MATCH는 muted로 오버라이드) */
  stateTone: 'default' | 'muted';
  state: V1ScheduleState;
  dateTimeLabel: string;
  /** 이 일정 한 건을 폰 캘린더에 넣는 `.ics` 파일 주소 — 팀원에게만. */
  calendarFileHref: string | null;
  visibilityLabel: string;
  capacityLabel: string | null;
  /** 장소 줄. 매치 일정은 null(장소는 팀매치가 가진다). */
  placeLabel?: string | null;
  /** MATCH 타입이 확정됐고(matchConfirmed) 상대팀 이름을 불러왔을 때만 채워진다. */
  opponent: { teamName: string; placeName: string | null; teamMatchHref: string } | null;
  /** 친선 확정 경기의 참석명단(누가 뛰나) 요약 — 참석 응답(올 수 있나)과 이름을 나눈다. 그 밖엔 null. */
  roster: {
    /** 명단 조회가 팀장·매니저만 되므로 멤버에게는 null(인원·포함 여부 없이 설명만). */
    count: number | null;
    viewerIncluded: boolean | null;
    /** 참석명단 관리 화면 — 팀장·매니저만. */
    href: string | null;
  } | null;
  version: number;
  conflictBanner: string | null;
  onDismissConflict: () => void;
  history: ScheduleHistoryEntry[];
  attendance: ScheduleAttendanceModel;
  attendees: ScheduleAttendeeListModel;
  manage: ScheduleManageActionsModel;
  /** 취소된 일정을 목록에서 숨기기 — 숨겼는지는 모두에게, 바꾸기는 팀장·매니저에게. */
  hidden: {
    value: boolean;
    canChange: boolean;
    pending: boolean;
    error: string | null;
    onToggle: () => void;
  };
  cancelModal: {
    open: boolean;
    /** 누구에게 취소 알림이 가는지 — scheduleCancelNoticeLine. */
    noticeLine: string;
    reason: string;
    onReasonChange: (value: string) => void;
    /** 「일정 목록에서도 숨기기」 */
    hide: boolean;
    onHideChange: (hide: boolean) => void;
    onConfirm: () => void;
    onDismiss: () => void;
    pending: boolean;
    error: string | null;
  };
  loading: boolean;
  error: boolean;
  /** 조회 실패 중 권한이 없거나 멤버 전용이라 숨겨진 경우 — 다시 시도해도 같다. */
  inaccessible: boolean;
  onRetry: () => void;
};

export type ScheduleFormMode = 'create' | 'edit';

export type ScheduleFormDraft = {
  title: string;
  type: V1ScheduleType;
  startAt: string;
  endAt: string;
  capacity: string;
  rsvpDeadlineAt: string;
  visibility: V1ScheduleVisibility;
  place: PlaceValue | null;
};

/** 입력칸 옆에 보일 오류 — 칸 이름은 ScheduleFormDraft 와 같다. */
export type ScheduleFormFieldErrors = Partial<Record<'title' | 'startAt' | 'endAt' | 'capacity' | 'place', string>>;

export type ScheduleFormViewModel = {
  mode: ScheduleFormMode;
  backHref: string;
  draft: ScheduleFormDraft;
  fieldErrors: ScheduleFormFieldErrors;
  /** 값이 1씩 늘 때마다 폼이 첫 오류 칸으로 포커스를 옮긴다(제출 시도마다). */
  errorFocusTick: number;
  /** 장소 검색 칸에 쳐 두고 고르지 않은 글. */
  onPlacePendingText: (text: string) => void;
  onFieldChange: <K extends keyof ScheduleFormDraft>(field: K, value: ScheduleFormDraft[K]) => void;
  typeOptions: Array<{ value: V1ScheduleType; label: string }>;
  /** 팀매치가 만든 일정(MATCH)을 고칠 때만 false — 서버가 그 종류는 바꾸지 않는다 */
  typeEditable: boolean;
  /** 수정 화면에서 불러온 종류와 다른 값을 골랐다 — 안내 한 줄을 보인다. */
  typeChanged: boolean;
  visibilityOptions: Array<{ value: V1ScheduleVisibility; label: string; description: string; example: string }>;
  onSubmit: () => void;
  submitting: boolean;
  error: string | null;
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  /** create/edit 권한이 없을 때(non-manager) 전용 안내 상태 */
  forbidden: boolean;
};

export type MyScheduleItemModel = {
  id: string;
  teamId: string;
  teamName: string;
  title: string;
  typeLabel: string;
  stateLabel: string;
  /** 취소/완료는 muted, 예정은 default — 배지 색 결정에 사용 (ScheduleListItemModel과 동일 관례) */
  stateTone: 'default' | 'muted';
  dateTimeLabel: string;
  myAttendanceLabel: string | null;
  href: string;
};

/** 「지난」 = 끝났는데 아직 예정으로 남은 일정 — 경기는 결과 확정을, 팀 직접 일정은 자동 완료를 기다린다(서버 `status=past`). */
export type MyScheduleStatusFilter = 'all' | 'scheduled' | 'past' | 'cancelled' | 'completed';

export type MyScheduleViewModel = {
  statusFilter: MyScheduleStatusFilter;
  onStatusFilterChange: (value: MyScheduleStatusFilter) => void;
  statusOptions: Array<{ value: MyScheduleStatusFilter; label: string }>;
  items: MyScheduleItemModel[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  hasNextPage: boolean;
  loadMorePending: boolean;
  /** 다음 쪽을 못 받았을 때 — 이미 받은 목록은 그대로 두고 버튼 위에서만 알린다. */
  loadMoreError: boolean;
  onLoadMore: () => void;
  emptyTitle: string;
  emptySub: string;
};
