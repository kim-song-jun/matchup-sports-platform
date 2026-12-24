import type { V1GuestRecruitmentVisibility, V1ScheduleState, V1ScheduleType, V1ScheduleVisibility } from '@/types/api';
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
  onTypeFilterChange: (value: ScheduleTypeFilter) => void;
  stateFilter: ScheduleStateFilter;
  onStateFilterChange: (value: ScheduleStateFilter) => void;
  typeOptions: Array<{ value: ScheduleTypeFilter; label: string }>;
  stateOptions: Array<{ value: ScheduleStateFilter; label: string }>;
  calendar: ScheduleCalendarModel;
  selectedDateKey: string | null;
  onSelectDate: (dateKey: string | null) => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  items: ScheduleListItemModel[];
  visibleItems: ScheduleListItemModel[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  emptyTitle: string;
  emptySub: string;
};

export type ScheduleGuestApplicationFormModel = {
  displayName: string;
  note: string;
  onDisplayNameChange: (value: string) => void;
  onNoteChange: (value: string) => void;
  onSubmit: () => void;
  submitting: boolean;
  error: string | null;
  successMessage: string | null;
  /** OPEN 상태 + 마감 전 + (아직 신청하지 않았을 때)만 노출 */
  visible: boolean;
};

export type ScheduleGuestRecruitmentModel = {
  visible: boolean;
  slots: number;
  applicantCount: number;
  approvedCount: number;
  closesAtLabel: string;
  note: string | null;
  stateLabel: string;
  /** "전체 공개"(PUBLIC) 또는 "팀원 전용"(MEMBERS) — 비멤버가 이 모집을 볼 수 있는지가
   * 화면에서 바로 드러나야, 팀원 전용으로 열어둔 모집에 신청이 안 들어오는 걸 방치하지 않는다. */
  visibilityLabel: string;
  isOpen: boolean;
  /** owner/manager 전용 */
  manage?: {
    onCreate: () => void;
    onToggleOpen: () => void;
    onEdit: () => void;
    pending: boolean;
    exists: boolean;
    /** 예정된 일정만 모집을 열고 고칠 수 있다 — 취소·종료된 일정은 서버가 SCHEDULE_TERMINAL 로 거절한다. */
    scheduleActive: boolean;
    editPanel?: {
      open: boolean;
      slots: string;
      closesAt: string;
      note: string;
      /** 공개 범위 — PUBLIC이어야 비멤버(용병 신청의 유일한 대상)에게 노출된다. */
      visibility: V1GuestRecruitmentVisibility;
      onSlotsChange: (value: string) => void;
      onClosesAtChange: (value: string) => void;
      onNoteChange: (value: string) => void;
      onVisibilityChange: (value: V1GuestRecruitmentVisibility) => void;
      onSave: () => void;
      onDismiss: () => void;
      pending: boolean;
      error: string | null;
    };
    /** manager+ 전용 신청자 목록·승인/거절. 신청이 하나도 없어도 섹션은 노출한다(0건임을 보여줘야 함). */
    applications: {
      items: ScheduleGuestApplicantItem[];
      loading: boolean;
      error: string | null;
      onApprove: (applicationId: string) => void;
      onReject: (applicationId: string) => void;
      pendingApplicationId: string | null;
    };
  };
  applicationForm?: ScheduleGuestApplicationFormModel;
};

export type ScheduleGuestApplicantItem = {
  applicationId: string;
  displayName: string;
  note: string | null;
  state: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
  stateLabel: string;
};

export type ScheduleAttendanceModel = {
  visible: boolean;
  myStatus: 'GOING' | 'MAYBE' | 'NOT_GOING' | 'WAITLISTED' | null;
  waitlistPosition: number | null;
  /** Only the aggregates the schedule read paths actually return. The backend's `toSummary()`
   * and `detail()` compute `goingCount`/`waitlistedCount` only -- MAYBE/NOT_GOING totals exist
   * solely on the ephemeral `PUT .../attendance/me` mutation response, so they are NOT part of a
   * schedule read. Carrying them here would force the caller to invent a value, which is how this
   * shape previously rendered a permanent, fabricated "미정 0명 · 불참 0명". */
  counts: { going: number; waitlisted: number };
  deadlineLabel: string | null;
  deadlinePassed: boolean;
  disabled: boolean;
  disabledReason: string | null;
  pending: boolean;
  error: string | null;
  onSetStatus: (status: 'GOING' | 'MAYBE' | 'NOT_GOING') => void;
  /**
   * 친선 경기 일정이면 응답을 "올 수 있어요? (팀장 참고용)"으로 부른다 — 출전은 참석명단이 정하므로
   * 둘 다 "참석"이면 겹쳐 읽혔다(H5 결정 6). 훈련·모임·대회·리그 일정은 "참석/미정/불참" 그대로다.
   */
  friendlyMatch: boolean;
};

export type ScheduleAttendeeItem = {
  userId: string;
  nickname: string;
  profileImageUrl: string | null;
  status: 'GOING' | 'MAYBE' | 'NOT_GOING' | 'WAITLISTED' | 'NO_RESPONSE';
};

/** 원본 목업(preview.html "02 · 일정 상세와 참석 현황")의 전체/참석/미응답 탭 명단.
 * 비멤버/공개 열람자에게는 서버가 attendees=null을 내려주므로 visible=false다. */
export type ScheduleAttendeeListModel = {
  visible: boolean;
  items: ScheduleAttendeeItem[];
  counts: { all: number; going: number; noResponse: number };
  /**
   * 팀장·매니저가 팀원의 참석을 대신 표시할 수 있는지. 리그 대진은 운영자가 일방 배정하는
   * 의무 경기라 선수가 앱을 안 열면 팀장이 라인업을 못 짠다(라인업 저장의 출석 게이트).
   * false 면 대리 버튼 자체가 렌더되지 않는다 — 서버도 403 으로 막지만, 누를 수 없는
   * 버튼을 보여주고 눌러서 실패하게 두지 않는다.
   */
  canProxy: boolean;
  /**
   * 대리 표시 진행 중인 팀원 userId. 진행 중에는 **모든 줄의** 대리 버튼이 잠기고,
   * 그 줄만 "처리 중…" 으로 바뀐다 -- 대리 응답은 스케줄의 `expectedVersion` 을 실어
   * 보내므로 두 줄을 동시에 누르면 뒤엣것이 버전 충돌로 실패한다. 한 번에 하나씩
   * 보내 실패를 아예 만들지 않는 쪽을 택했다.
   */
  proxyPendingUserId: string | null;
  /** 대리 표시 실패 사유. 실패해도 목록은 그대로 두고 이 문구만 덧붙인다. */
  proxyError: string | null;
  /**
   * 보고 있는 사람의 userId. 참석자 목록은 active 멤버 **전원**이라 팀장 자신의 줄도
   * 거기 있는데, 자기 줄에까지 "대신 표시"가 뜨면 위쪽 "내 참석" 버튼과 같은 일을 하는
   * 버튼이 두 개가 된다(alpha 실화면에서 확인). 자기 줄을 가려내는 데만 쓴다.
   * 아직 로그인 정보를 못 받았으면 null -- 그동안은 대리 버튼을 내지 않는다.
   */
  viewerUserId: string | null;
  onProxyGoing: (userId: string) => void;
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
  guestRecruitment: ScheduleGuestRecruitmentModel;
  manage: ScheduleManageActionsModel;
  cancelModal: {
    open: boolean;
    /** 누구에게 취소 알림이 가는지 — scheduleCancelNoticeLine. */
    noticeLine: string;
    reason: string;
    onReasonChange: (value: string) => void;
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
  /** edit 모드에서는 false — 서버 `UpdateScheduleDto`가 type 변경을 지원하지 않는다 */
  typeEditable: boolean;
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
