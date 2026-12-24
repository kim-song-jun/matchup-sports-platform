import type { PlaceValue } from '@/lib/place';
import type { V1PlaceView } from '@/types/api';
import type { ListRegionSlot } from '@/lib/list-region-preference';
import type { ReactNode } from 'react';
import type { TeamCompetitionEntriesModel } from './team-competition-entries-section';

export type TeamStatus = 'open' | 'reviewing' | 'closed' | 'mine';

/** 팀 상세의 상단 이미지 편집 — 올리기·되돌리기는 저장까지 마치고 성공하면 true 를 돌려준다. */
export type TeamCoverEditorModel = {
  coverImageUrl: string | null;
  pending: boolean;
  error: string | null;
  onUpload: (file: File) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
};

import type { RecruitingListModel, RecruitingStripModel, TeamRecruitStripModel } from './team-recruiting';
import type { ListRegionHoldView } from '@/hooks/use-list-region-hold';

export type TeamModel = {
  id: string;
  name: string;
  logoUrl?: string | null;
  coverImageUrl?: string | null;
  sport: string;
  sports: string[];
  region: string;
  members: number;
  capacity: number;
  status: TeamStatus;
  statusLabel: string;
  tags: string[];
  /** 수준 라벨(예: 입문-고수). 서버가 정하지 않았으면 빈 문자열이고, 카드는 그 칸을 뺀다. */
  level?: string;
  /** 최근 3개월 공개·공식 경기 수. 값이 없으면(undefined) 카드가 그 칸을 뺀다 — 0 은 '0경기'로 보여 준다. */
  recentMatchCount?: number;
  /** 팀원 모집 중이면 카드 이름 옆에 '모집 중' 배지를 단다. */
  recruiting?: boolean;
  genderRule: string;
  intro: string;
  next: string;
};

export type TeamListViewModel = {
  query: string;
  placeholder: string;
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
    sort: '' | 'latest' | 'member_count';
    genderRule: '' | '성별 무관' | '남' | '여';
    levels: Array<'beginner' | 'novice' | 'intermediate' | 'advanced'>;
    regionId: string;
    /** 기본(활동 많은순)은 sort 가 비어 있는 상태라 value 가 빈 문자열이다. */
    /** 팀원 모집 — 전체 / 모집 중('전체 보기'와 같은 상태). */
    recruitingOptions: Array<{ label: string; value: string; href: string; active?: boolean }>;
    /** 모집 중 보기에서는 모집 정렬(추천 먼저·마감 임박·최근 시작)이 온다. */
    sortOptions: Array<{ label: string; value: string; href: string; active?: boolean }>;
    /** 모집 중 보기에서만 채운다. */
    positionOptions: Array<{ label: string; value: string; href: string; active?: boolean }>;
    positionHint?: string;
    deadlineOptions: Array<{ label: string; value: string; href: string; active?: boolean }>;
    genderOptions: Array<{ label: string; value: '성별 무관' | '남' | '여'; href: string; active?: boolean }>;
    levelOptions: Array<{ label: string; value: 'beginner' | 'novice' | 'intermediate' | 'advanced'; href: string; active?: boolean }>;
    regionOptions: Array<{ label: string; value: string; href: string; active?: boolean }>;
    /** 저장한 활동 지역 안내(내 지역 칩이 있을 때)와 「바꾸기」 링크. 미설정 안내는 목록 머리가 맡아 여기엔 없다. */
    regionNotice?: { text: string; link: { label: string; href: string } };
  };
  /** 기본 정렬(활동 많은순)에서 내 지역 팀을 먼저 보여 준다는 한 줄 안내. 링크는 활동 지역 설정을 권할 때만 있다. 적용하지 않는 목록·아직 모르는 상태에는 없다. */
  regionPriorityNotice?: ListRegionSlot;
  /** 지역 순서가 정해지기 전의 카드 가림(`useListRegionHold`). */
  regionHold?: ListRegionHoldView;
  /** 로그인한 내가 속한 팀. 검색·필터 중이거나 없으면 비워 둔다(목록 맨 위 "내 팀" 줄). */
  myTeams?: Array<{ id: string; name: string; logoUrl: string | null; sport: string; roleLabel: string }>;
  /** '팀원 모집 중' 가로 줄. 검색·필터·이어 보기 중이거나 모집 중인 팀이 없으면 비워 둔다. */
  recruitingStrip?: RecruitingStripModel;
  /** '모집 중' 보기. 있으면 팀 목록 대신 이 목록을 그린다. */
  recruitingList?: RecruitingListModel;
  /** 「내 팀」 줄을 싣는 목록인데 로그인 확인이나 답이 아직 없다 — 지난 방문에 줄이 있었다고 기억할 때만 그 자리를 스켈레톤으로 잡는다(CSS). */
  myTeamsPlaceholder?: boolean;
  /** 모집 줄을 싣는 목록인데 답이 아직 없다 — 줄 자리를 비워 두지 않고 스켈레톤으로 잡는다. */
  recruitingStripPlaceholder?: boolean;
  /** `sportKey` is the sport code (`all` for the total chip) used to label the click. */
  chips: Array<{ label: string; count?: number; active?: boolean; href?: string; sportKey?: string }>;
  summary: { scope: string; total?: number; totalState?: 'loading' | 'error'; totalRefreshError?: boolean; loaded?: number; recruiting: number; nearby?: number };
  listLoading?: boolean;
  hasNextPage?: boolean;
  loadMoreHref?: string;
  isFetchingNextPage?: boolean;
  loadMoreError?: boolean;
  loadMoreLocked?: boolean;
  loadMoreBusy?: boolean;
  onLoadMore?: () => void;
  teams: TeamModel[];
};

export type TeamStateViewModel = TeamListViewModel & {
  state: 'empty' | 'error' | 'restricted';
  title: string;
  description: string;
};

/** 팀 공유 결과 — 공유창으로 보냄 / 링크를 복사함 / 공유창을 닫음. */
export type TeamShareResult = 'shared' | 'copied' | 'cancelled';

export type TeamDetailViewModel = {
  team: TeamModel & {
    description: string;
    activity: string;
    condition: string;
    schedule: string;
    city: string;
    county: string;
    level: string;
    genderRule: string;
    /** 월 회비(원). 0 = 없음, null = 정하지 않음. */
    membershipFee?: number | null;
    /** 종목 코드(`futsal`·`soccer` …) — 커버 사진이 없을 때 상단 배너를 이 종목 색으로 칠한다. */
    sportCode?: string;
    /** 만든 지 3개월 미만 — 상단 칩 맨 앞에 '신생팀'을 단다. */
    isNew?: boolean;
    /** 활동 정보 두 줄(언제 / 어디서)의 원재료 — 화면이 선택지 라벨로 바꾼다. */
    activityProfile?: {
      days: string[];
      timeSlots: string[];
      frequency: string | null;
      types: string[];
      /** 팀이 적은 활동 지역·메모(`activityAreaText`). */
      area: string | null;
      homePlace?: V1PlaceView | null;
    };
    membersList: Array<{ membershipId: string; userId: string; name: string; role: string; profileHref?: string }>;
    /** 팀 기록(팀 전적·선수 기록) 공개 여부와 지금 보는 사람이 볼 수 있는지. 꺼진 팀은 팀원만 본다. */
    recordsAccess: {
      enabled: boolean;
      canView: boolean;
    };
    memberAccess: {
      canView: boolean;
      enabled: boolean;
      message: string;
      /** 미리보기(최대 8명) 뒤에 남은 인원 수. 0이면 "+N명 더보기" CTA를 노출하지 않는다. */
      moreCount: number;
    };
  };
  mode: 'default' | 'pending' | 'mine' | 'closed';
  /**
   * 데스크톱 뒤로가기 헤더 링크(`tm-desktop-back`)의 기본 목적지 — 들어온 화면이 없을 때 간다.
   * 없으면 '/teams'로 고정.
   */
  backHref?: string;
  ctaLabel?: string;
  /** Set only while the CTA is the join entry (signed in, or sign in first); labels the click as a join start. */
  joinStart?: 'signed_in' | 'signed_out';
  ctaPending?: boolean;
  onCta?: () => void | Promise<unknown>;
  /** 결과를 말해 주면 안내가 거기에 맞게 바뀐다 — 공유창을 닫은 'cancelled' 에는 안내를 띄우지 않는다. 결과가 없으면 복사로 본다. */
  onShare?: () => void | Promise<TeamShareResult | void>;
  ctaSuccessMessage?: string;
  ctaFailureMessage?: string;
  /**
   * 팀 컨택 작성 화면(`/teams/:id/contact/new`) 링크. 로그인 상태 + 내 팀이 아님 + 운영
   * 권한(owner/manager) 팀을 1개 이상 보유 — 세 조건을 모두 만족할 때만 채워지는 보조 CTA.
   * 계산 위치: `TeamDetailPageClient`(teams-client.tsx).
   */
  contactHref?: string;
  /** 보낼 수 없는 팀이라 "컨택 보내기"를 비활성으로 두는 이유. contactHref 대신 채워진다. */
  contactUnavailableReason?: string;
  /**
   * 승인 대기 중일 때만 채워진다(mode === 'pending'). 토스트는 2초 뒤 사라지므로
   * "무엇을 기다리는 중인지"는 화면에 계속 남아 있어야 한다.
   */
  joinRequest?: { requestedAtLabel?: string };
  /** 팀장·매니저의 ⋯ 팀 관리 시트 — 운영 기능의 입구를 한곳에 모은다(2026-12-21 사용자 확정). 운영진이 아니면 없다. */
  manageMenu?: TeamManageMenuModel;
  /** 홈 맨 위 '팀원 모집 중 · 포지션 · N명 지원' 한 줄 띠. 모집 중이 아니면 비워 둔다. */
  recruitStrip?: TeamRecruitStripModel;
  /** 팀을 막 만든 팀장에게만 — 성공 안내와 다음 할 일(G12 F25). */
  justCreated?: boolean;
  /** 팀장·매니저가 팀 상세에서 바로 상단 이미지를 바꾼다 — 헤더 알약 버튼·시트·만든 직후 안내 카드. 없으면 버튼도 없다. */
  coverEditor?: TeamCoverEditorModel;
  /** 신고 진입(⋯)을 보일지 — 팀장·매니저이거나 뷰어 상태를 아직 모르면 false. 운영진에게는 팀 관리 시트가 그 자리다. */
  reportable?: boolean;
  /** 팀장·매니저 — 다가오는 경기의 명단·참석명단 버튼(Task 179 팀 A). */
  canManageGameRosters?: boolean;
  /** 팀 내 경기 만들기 버튼 노출 — 팀장·매니저. 경기 명단 권한과 따로 둔다(서버가 최종 판정). */
  canManageInternalMatches?: boolean;
  /** Recruiting matches this team currently hosts — "이 팀의 열린 매치" section. */
  openMatches?: Array<{ id: string; title: string; dateLabel: string; venue: string; /** 시작 전이면 생략, 진행 중·끝난 매치면 회색 줄로 그린다. */ phase?: 'live' | 'ended' }>;
  openMatchesLoading?: boolean;
  /**
   * 이 팀의 팀매치 목록(host/신청 모두)에서 distinct 로 추린 리그 — "내 리그" section.
   * R4: 전용 리그 API 없이 GET /team-matches?teamId= 응답의 league 필드만으로 구성한다.
   * 값이 비어 있으면(리그 소속 매치 없음) 섹션 자체를 렌더하지 않는다.
   */
  myLeagues?: Array<{
    leagueId: string;
    title: string;
    href: string;
    /** 기간 같은 보조 한 줄. */
    sub?: string;
    status?: { label: string; badgeClass: string };
    /** 끝난 리그면 회색 줄로 그린다. */
    past?: boolean;
  }>;
  myLeaguesLoading?: boolean;
  /**
   * 그룹 F 재감사: myLeaguesQuery 가 실패해도 items가 빈 배열이 되어 "참가 리그 0개"와
   * 화면이 100% 동일했다(재시도 버튼도 없음). isError 를 뷰모델까지 끌고 와 통신 오류를
   * 별도 3번째 상태로 구분한다 — loading / error / empty(진짜 0개) 는 서로 다른 화면.
   */
  myLeaguesError?: boolean;
  onRetryMyLeagues?: () => void;
  /**
   * 활성 팀원에게만 — "참가 중인 대회·리그"(Task 180 R-1 B). 있으면 "내 리그" 대신 그린다.
   * 신청 상태·신청 id 는 팀 내부 정보라 비회원은 공개 리그 목록("내 리그")을 그대로 본다.
   */
  competitionEntries?: TeamCompetitionEntriesModel;
  /**
   * 비회원에게 — 이 팀이 참가 확정된 공개 대회(`GET /tournaments?kind=tournament&teamId=`).
   * 팀원은 `competitionEntries` 의 대회 줄을 대신 본다.
   */
  publicTournaments?: {
    items: Array<{ id: string; title: string; href: string; sub: string; status: { label: string; badgeClass: string }; past?: boolean }>;
    loading: boolean;
    error: boolean;
    onRetry: () => void;
  };
};

export type TeamFormMode = 'create' | 'edit';

export type TeamFormViewModel = {
  mode: TeamFormMode;
  /** 수정 화면 맨 아래 "팀 관리" — 팀장에게만 채운다(Task 180 H3). */
  dissolveHref?: string;
  team: {
    name: string;
    logoUrl: string | null;
    coverImageUrl: string | null;
    sport: string;
    region: string;
    description: string;
    sports: string[];
    city: string;
    county: string;
    level: string;
    genderRule: string;
    activityDays: string[];
    activityFrequency: string;
    activityTimeSlots: string[];
    activityTypes: string[];
    activityMemo: string;
    homePlace?: PlaceValue | null;
    /** 홈구장 검색 칸에 쳐 두고 고르지 않은 글 — 남아 있으면 저장하지 않는다. */
    homePlacePendingText?: string;
    capacity: number;
    membershipFee?: number | null;
  };
  form?: {
    sportId: string;
    regionId: string;
    regions: Array<{ id: string; name: string; shortName?: string; parentName?: string }>;
    sports: Array<{ id: string; name: string }>;
    joinPolicy: 'approval_required' | 'closed';
    membersVisibilityEnabled?: boolean;
    /** 팀 기록 공개(기본 켬). 끄면 팀원만 팀 전적·팀 선수 순위를 본다. 선수 개인 공개 기록과 대회·리그 결과는 영향이 없다. */
    recordsVisibilityEnabled?: boolean;
    /** 수정 화면에서 정원이 내려갈 수 있는 하한 — 지금 팀원 수. */
    minCapacity?: number;
    /** 만들기 화면에서 활동 지역을 내 프로필 지역으로 채웠고 아직 바꾸지 않았다. */
    regionPrefilled?: boolean;
    /** 같은 종목·지역에 같은 이름의 팀이 있으면 이름 칸 아래 안내(H2). */
    nameError?: string;
    onFieldChange: (field: keyof TeamFormViewModel['team'], value: TeamFormViewModel['team'][keyof TeamFormViewModel['team']]) => void;
    onSportChange: (sportId: string) => void;
    onRegionChange: (regionId: string) => void;
    onJoinPolicyChange: (joinPolicy: 'approval_required' | 'closed') => void;
    onMembersVisibilityChange?: (enabled: boolean) => void;
    onRecordsVisibilityChange?: (enabled: boolean) => void;
    uploadImage?: (file: File) => Promise<string>;
    onSubmit: () => void;
    submitting?: boolean;
    error?: string | null;
  };
};

/** 멤버 행의 ⋯ 시트 항목(H2 A-2). risky 는 시트 맨 아래로 내려간다(소제목 없음). */
export type TeamMemberAction = {
  key: string;
  label: string;
  description?: string;
  risky?: boolean;
  destructive?: boolean;
  /** 있으면 항목을 비활성으로 두고 설명 자리에 이 이유를 보여 준다. */
  disabledReason?: string;
  onSelect: () => void;
};

export type TeamMemberRowModel = {
  /** membershipId — 행 키이자 방금 바뀐 행을 강조할 때 쓴다. */
  id: string;
  name: string;
  /** '팀장' | '매니저' | '멤버' — teamRoleLabel 에서 온다. */
  role: string;
  /** 배지는 팀장·매니저만. 멤버는 기본 상태라 배지 없이 둔다. */
  roleTone?: 'owner' | 'manager';
  /** 지금 결장 기간인 멤버 — 이름 옆에 「결장 중」 배지. */
  absentNow?: boolean;
  meta: string;
  jerseyNumber?: number | null;
  profileHref?: string;
  actions: TeamMemberAction[];
  actionPending?: boolean;
  /** 확인 창 뒤 방금 바뀐 행 — 토스트와 함께 잠깐 강조한다(H2 A-3). */
  highlighted?: boolean;
};

export type TeamMembersViewModel = {
  teamName: string;
  /** Live viewer role from the team detail response; absent only in the loading fallback. */
  viewerRole?: string | null;
  activeTab: 'members' | 'absent' | 'requests';
  tabs: Array<{ key: 'members' | 'absent' | 'requests'; label: string; count: number; onSelect: () => void }>;
  summary: { total: number; managers: number; pending: number };
  /** 팀원 본인에게만 보이는 안내(내 결장 기간 등). 멤버 탭 위에 놓인다. */
  selfNotice?: ReactNode;
  /** 역할 변경·내보내기가 서버에서 거절됐을 때의 이유. 목록 위에 뜨고 화면으로 끌어온다. */
  actionError?: string | null;
  /** 「결장」 탭 본문 — 팀장·매니저에게만 있다. */
  absence?: ReactNode;
  /** 팀장 혼자 남은 팀에서만(Task 180 H3 A-1) — 멤버 초대·팀 해체 입구. */
  soloOwner?: { inviteHref: string; dissolveHref: string };
  members: TeamMemberRowModel[];
  membersLoading?: boolean;
  requests: Array<{
    id: string;
    name: string;
    meta: string;
    profileHref?: string;
    /** 이 화면에서 방금 승인했다 — 목록 조회에서 빠져도 "승인 완료"로 제자리에 남는다. */
    approved?: boolean;
    pending?: boolean;
    /** 개별 승인은 확인 창 없이 바로 반영된다(G12 F37). */
    onApprove: () => void;
    /** 거절은 확인 창을 거친다. */
    onReject: () => void;
  }>;
  requestsLoading?: boolean;
  /** 대기 중인 신청이 둘 이상일 때만 — 확인 창 한 번으로 전부 승인한다. */
  approveAll?: { count: number; pending: boolean; onSelect: () => void };
  /** owner/manager 전용 — 초대 링크·여러 명 초대·보낸 초대 목록이 있는 멤버 모으기 화면 주소. 멤버 관리 위쪽 「멤버 초대」 버튼이 간다. */
  inviteHref?: string;
};

/**
 * ⋯ 팀 관리 시트의 모양. 숫자는 ⋯ 버튼 배지(가입 신청 + 받은 컨택)와 줄 배지에 쓴다.
 * 입구만 모은다 — 공개 범위·팀 해체는 팀 정보 수정 화면에, 팀장 넘기기는 멤버 관리에 그대로 있다.
 */
export type TeamManageMenuModel = {
  teamId: string;
  memberCount: number;
  memberGoalCount: number | null;
  membersHref: string;
  editHref: string;
  /** 팀을 막 만든 뒤 안내 카드의 멤버 초대 링크. 시트 줄은 아니다(초대는 멤버 관리 안에 있다). */
  inviteHref: string;
  /** 대회·리그 관리 — 신청한 대회·리그 목록에서 대회별 참가 명단·경기별 출전으로 들어간다. */
  competitionEntriesHref: string;
  /** 매치 관리 — 대회·리그를 뺀 친선 매치의 신청·명단·결과. */
  matchManagementHref: string;
  contactInboxHref: string;
  contactSettingsHref: string;
  /** 기다리는 가입 신청 수. 아직 모르면 0. */
  pendingApplications: number;
  /** 답장을 기다리는 받은 컨택 수. 아직 모르면 0. */
  pendingContacts: number;
};
