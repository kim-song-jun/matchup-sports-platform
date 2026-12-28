import type { ListBrowse } from '@/components/browse/browse-params';
import type { ListRegionSlot } from '@/lib/list-region-preference';
import type { PlaceValue } from '@/lib/place';
import type { V1MatchApiStatus, V1PlaceView, V1RecentVenue } from '@/types/api';
import type { ListRegionHoldView } from '@/hooks/use-list-region-hold';

export type MatchCardModel = {
  id: string;
  title: string;
  sport: string;
  venue: string;
  region: string;
  date: string;
  time: string;
  endTime?: string;
  current: number;
  capacity: number;
  actionLabel: string;
  lifecycleLabel?: '보류' | '진행 확정' | '진행 중';
  level: string;
  gender: string;
  host: string;
  /** 업로드된 대표 사진. 없으면 null — 목업 사진으로 메우지 않는다(2026-09-04 감사). */
  image: string | null;
  /** 참가비 자유 입력. 호스트가 안 적었으면 null — 화면에서 행 자체를 감춘다. */
  costNote: string | null;
  deadline: string;
  deadlineDetail?: string;
  /** 서버가 현재 시각과 종료 시각을 조합해 계산한 공개 목록 생명주기 상태. */
  lifecycleStatus?: V1MatchApiStatus;
  status: 'open' | 'pending' | 'approved' | 'full' | 'mine';
};

export type MatchListViewModel = {
  browse?: ListBrowse;
  query: string;
  search?: {
    value: string;
    placeholder: string;
    recentItems: Array<{ id: string; query: string }>;
    isOpen: boolean;
    isLoading?: boolean;
    onFocus: () => void;
    onBlur: () => void;
    onChange: (value: string) => void;
    onSubmit: () => void;
    onClear: () => void;
    onSelectRecent: (query: string) => void;
  };
  filterCount: number;
  filterHref?: string;
  filterSheet?: {
    open: boolean;
    closeHref: string;
    resetHref: string;
    applyHref: string;
    sort: '' | 'recommended' | 'deadline' | 'latest';
    view: 'card' | 'compact';
    genderRule: '' | '성별 무관' | '남' | '여';
    levels: Array<'beginner' | 'novice' | 'intermediate' | 'advanced'>;
    regionId: string;
    sortOptions: Array<{ label: string; value: 'recommended' | 'deadline' | 'latest'; href: string; active?: boolean }>;
    genderOptions: Array<{ label: string; value: '성별 무관' | '남' | '여'; href: string; active?: boolean }>;
    levelOptions: Array<{ label: string; value: 'beginner' | 'novice' | 'intermediate' | 'advanced'; href: string; active?: boolean }>;
    regionOptions: Array<{ label: string; value: string; href: string; active?: boolean }>;
  };
  /** 활동 지역 우선(각 상태 묶음 안에서 내 지역 매치가 먼저)이라는 한 줄 안내. 링크는 활동 지역이 없는 사용자에게만 있다. */
  regionPriorityNotice?: ListRegionSlot;
  /** 지역 순서가 정해지기 전의 카드 가림(`useListRegionHold`). */
  regionHold?: ListRegionHoldView;
  /** `key` is the sport master code sent as the `sport_chip` option; it never comes from the label. */
  sports: Array<{ key?: string; label: string; count: number; active?: boolean; href?: string }>;
  summary: {
    label: string;
    count: number;
    today: number;
    urgent: number;
    /** '모집 중 N'을 누르면 지금 신청할 수 있는 매치만 본다. 없으면 숫자만 그린다. */
    recruitingFilter?: { active: boolean; href: string };
  };
  matches: MatchCardModel[];
  /** 결과가 1~2건뿐인 "희소" 상태에서 목록 아래를 채우는 인접 매치 (디자인 검수 W-3, B안).
   * 0건은 EmptyState 가 받지만 1건은 그 경로를 타지 않아 카드 한 장 아래로 화면 끝까지
   * 비어 있었다(390 실측: 약 500px). 조건 밖이지만 지금 모집 중인 매치를 채워
   * DESIGN.md §15("한 화면에 3-5개 카드")에 근접시킨다.
   * 비었으면 아무것도 그리지 않는다 — 빈 레일을 남기지 않는다. */
  nearbyMatches?: MatchCardModel[];
  /** team-matches.types.ts의 #5와 같은 목적 — true일 때 EmptyState 대신 PageSkeleton 렌더.
   * 로딩 중(items === undefined)에 matches: []를 EmptyState로 그대로 그리면 "조건에 맞는
   * 매치가 없어요"가 실제로는 아직 응답을 못 받은 상태에서도 뜬다. */
  isLoading?: boolean;
  /** 서버 커서 페이지네이션(20건/페이지)에 다음 페이지가 더 있는지. true면 "더 보기" 노출. */
  hasNext?: boolean;
  onLoadMore?: () => void;
  loadMorePending?: boolean;
  loadMoreLocked?: boolean;
  /** 다음 페이지 요청이 실패했다 — 목록은 유지하고 버튼 옆에서 다시 시도하게 한다. */
  loadMoreError?: boolean;
};

export type MatchStateViewModel = MatchListViewModel & {
  state: 'empty' | 'error' | 'joined';
  /** error 상태의 재시도(쿼리 refetch). 없으면 재시도 버튼을 그리지 않는다. */
  retry?: () => void;
  title: string;
  description: string;
  /** 뒤로가기 목적지(들어온 화면). 없으면 '/matches'로 고정(MatchDetailViewModel.backHref와 동일 패턴). */
  backHref?: string;
};

export type MatchDetailViewModel = {
  completed?: boolean;
  /** 완료된 매치에서 호스트가 이 뷰어를 불참으로 확인했다. */
  noShow?: boolean;
  canComplete?: boolean;
  /** 신고 진입(⋯)을 보일지 — 내가 연 매치이거나 뷰어 상태를 아직 모르면 false. */
  reportable?: boolean;
  withdrawApplicationId?: string | null;
  /**
   * 뒤로가기 목적지. `/matches/:id`는 topBar:false라 셸 뒤로가기가 없고 페이지가 직접
   * 모바일·데스크톱 링크를 그린다 — 계산 위치: `MatchDetailPageClient`(matches-client.tsx).
   * 없으면 '/matches'로 고정.
   */
  backHref?: string;
  match: MatchCardModel & {
    description: string;
    /** 상세 API가 명시한 온라인 장소 여부. 목록/이전 캐시에서는 false로 정규화해요. */
    isOnline: boolean;
    /** 서버가 내려준 장소 스냅샷(좌표 없으면 이름·주소만). */
    place: V1PlaceView | null;
    rules: string[];
    editHref?: string;
    applicationsHref?: string;
    participants: Array<{
      name: string;
      meta: string;
      status: string;
      href?: string;
      onApprove?: () => void;
      onReject?: () => void;
      actionPending?: boolean;
    }>;
  };
  mode: 'default' | 'pending' | 'approved' | 'closed' | 'mine';
  /** 호스트가 내 신청·참가를 끝냈을 때 본문에 보이는 안내. 없으면 카드를 그리지 않는다. */
  endedNotice?: { title: string; body: string } | null;
  /** 호스트가 내 신청을 거절했을 때 신청 버튼 바로 위에 보이는 안내. `body` 가 없으면 제목만 그린다. */
  rejectedNotice?: { title: string; body?: string } | null;
  /** True when the apply button opens the apply dialog (not cancel/manage/closed). */
  startsApply?: boolean;
  applyLabel?: string;
  applyPending?: boolean;
  onApply?: () => void;
  statusLabel?: string;
  chatLabel?: string;
  chatPending?: boolean;
  chatError?: string | null;
  /** 경기 종료 후 후기 작성 화면(/my/reviews/match/:id) 링크. 참가자·호스트일 때만 설정된다.
   * 이 링크가 없던 동안 매치 상세에는 후기로 가는 길이 아예 없었다(완료 알림도 이 화면으로
   * 보냈지만 여기서 더 갈 곳이 없어 막다른 길이었다). */
  reviewAction?: { label: string; href: string } | null;
  onChat?: () => void;
  onShare?: () => void | string | null | Promise<void | string | null>;
};

export type MatchCreateStep = 'sport' | 'info' | 'place-time' | 'confirm' | 'edit';

export type MatchCreateViewModel = {
  step: MatchCreateStep;
  mode?: 'create' | 'edit';
  /** 생성 완료 또는 수정 중인 매치의 실제 ID. backHref·상세보기 링크에 사용. */
  matchId?: string;
  selectedSport: string;
  sports: string[];
  levels: string[];
  draft: {
    title: string;
    description: string;
    image: string;
    capacity: number;
    hostParticipates: boolean;
    actionLabel: string;
    minLevel: string;
    maxLevel: string;
    gender: string;
    rules: string;
    costNote: string;
    place: PlaceValue | null;
    date: string;
    startTime: string;
    endTime: string;
    /** 비우면 시작 날짜와 같아요. 기존 저장 초안에는 이 필드가 없을 수 있어요. */
    endDate?: string;
    deadlineDate: string;
    deadlineTime: string;
  };
  form?: {
    selectedSportId: string;
    regionId: string;
    regions: Array<{ id: string; name: string }>;
    onSelectSport: (sportName: string) => void;
    onFieldChange: (field: keyof MatchCreateViewModel['draft'], value: string | number | boolean | PlaceValue | null) => void;
    onRegionChange: (regionId: string) => void;
    onBack: () => void;
    onNext: () => void;
    onSubmit: () => void;
    onCancel?: () => void;
    /**
     * 모집 마감 / 다시 열기 토글 (호스트 전용, 수정 화면 하단).
     * 취소(onCancel)와 달리 **되돌릴 수 있는** 동작이라 danger 가 아니라 neutral 로 두고
     * 취소 버튼 위에 놓는다 — 마감하려다 취소를 누르는 사고를 막는다.
     */
    recruitingToggle?: {
      label: string;
      hint: string;
      pending?: boolean;
      onClick: () => void;
    };
    uploadImage?: (file: File) => Promise<string>;
    submitLabel?: string;
    submitting?: boolean;
    error?: string | null;
    lockedReason?: string | null;
    /** 현재 스텝(또는 edit 화면 전체)에서 "다음"/"저장"을 시도한 뒤에만 채워지는 필드별 에러 문구. */
    fieldErrors?: Partial<Record<string, string>>;
    /** 최종 제출(confirm/edit)에서 실제로 비어 있는 필드 목록 — 각 항목은 해당 스텝으로 이동할 수 있다. */
    missingFields?: Array<{ field: string; label: string; step: MatchCreateStep }>;
    /** CreateProgress 배지: 지나온 스텝 중 필수 필드를 전부 채운 스텝(체크 표시용). */
    completeSteps?: MatchCreateStep[];
    /** #3 1단계: 이 사용자가 과거에 실제로 입력했던 장소 — 장소 입력창 포커스 시 칩으로 노출. */
    recentVenues?: V1RecentVenue[];
  };
};
