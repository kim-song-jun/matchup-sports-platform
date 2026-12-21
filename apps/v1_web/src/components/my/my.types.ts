import type { ReactNode } from 'react';

export type MyUser = {
  /**
   * 공개 프로필(`/users/:id`) 진입에 쓴다. 로딩·에러 중에는 아직 모르므로 `null` 이고,
   * 그때는 진입점을 렌더하지 않는다 — 링크를 먼저 그려 두고 눌렀을 때 깨지는 것보다
   * 안 보이는 편이 낫다.
   */
  userId: string | null;
  name: string;
  handle: string;
  region: string;
  genderLabel: string;
  sports: string[];
  intro: string;
  initials: string;
  profileImageUrl?: string | null;
  loginMethod?: string;
  loginMethodProvider?: 'kakao' | 'email' | 'naver' | string | null;
  stats: Array<{ label: string; value: number | string; unit?: string }>;
  monthly: Array<{ label: string; value: number | string; unit?: string }>;
};

/** icon 값은 Lucide コンポーネント명 문자열 — MenuSection에서 매핑 후 렌더됨 */
export type MyMenuItem = {
  label: string;
  /** 라벨 아래 한 줄 설명. 없으면 한 줄짜리 행으로 그린다. */
  sub?: string;
  href: string;
  icon: string;
  /** 라벨 옆 숫자 배지(예: 답장을 기다리는 컨택 수). 0 이거나 없으면 그리지 않는다. */
  badge?: number;
  /** 배지의 스크린리더 문구. badge 를 넣는 쪽이 의미를 함께 넣는다. */
  badgeLabel?: string;
};

export type MyMenuSection = {
  title: string;
  items: MyMenuItem[];
};

export type MyHomeViewModel = {
  /**
   * 공개 프로필(`/users/:id`) 진입에 쓴다. 로딩·에러 중에는 아직 모르므로 `null` 이고,
   * 그때는 프로필 줄·할 일·일정을 렌더하지 않는다.
   */
  userId: string | null;
  name: string;
  profileImageUrl: string | null;
  /** 이름 아래 한 줄 — "팀 이름 · 활동 지역". */
  meta: string;
  /** 「채팅」 바로가기 배지 — 답장을 기다리는 컨택 수. */
  chatBadge: number;
  /** 「내 활동」 바로가기 배지 — 받은 초대 수. */
  invitationBadge: number;
  hasNewNotification?: boolean;
  /**
   * 휴대폰 본인인증 완료 여부. 아직 모를 때(로딩)는 undefined 로 두어 경고를 깜빡이지 않게 한다.
   * false 일 때만 「지금 처리할 것」에 인증 줄을 띄운다.
   */
  phoneVerified?: boolean;
  /** 이메일 인증 권유 배너 대상 계정의 id. 대상이 아니거나 아직 모를 때는 undefined. */
  emailVerifyNudgeUserId?: string;
};

export type MyActivityViewModel = {
  stats: Array<{ label: string; value: number | string; unit?: string }>;
  /** 첫 섹션(받은 소식)은 숫자 요약 위에 선다. */
  sections: MyMenuSection[];
};

export type MyMatchStatus = 'pending' | 'approved' | 'recruiting' | 'ended' | 'on_hold' | 'scheduled' | 'in_progress';

export type MyMatch = {
  id: string;
  kind: 'personal' | 'team';
  kindLabel: string;
  contextLabel?: string;
  /** 개인·팀 소스를 한 목록에서 안정적으로 정렬하기 위한 원본 ISO 시각. */
  startsAt: string;
  title: string;
  meta: string;
  status: MyMatchStatus;
  statusLabel: string;
  note: string;
  href: string;
  manageHref?: string;
  manageLabel?: string;
  reviewHref?: string;
};

export type MyMatchesViewModel = {
  hasNext?: boolean;
  loadMorePending?: boolean;
  loadMoreError?: boolean;
  onLoadMore?: () => void;
  mode: 'joined' | 'created';
  typeFilter: 'all' | 'personal' | 'team';
  filters: Array<{
    key: 'all' | 'personal' | 'team';
    label: string;
    href: string;
  }>;
  summary: Array<{ label: string; value: number; unit: string }>;
  matches: MyMatch[];
  emptyState: {
    title: string;
    sub: string;
    cta: string;
    ctaHref: string;
    ctaTracking: Record<string, string>;
  };
  partialError?: {
    message: string;
    onRetry: () => void;
  };
  /** 조회 중. 스켈레톤을 그리고 빈 상태는 띄우지 않는다. */
  loading: boolean;
  /** 조회 실패. ErrorState + 재시도를 그린다(예전엔 알림 카드뿐이라 다시 부를 길이 없었다). */
  error: boolean;
  onRetry: () => void;
};

export type MyTeamRole = 'owner' | 'manager' | 'admin' | 'member';

export type MyTeam = {
  id: string;
  name: string;
  logoUrl?: string | null;
  coverImageUrl?: string | null;
  sport: string;
  region: string;
  role: MyTeamRole;
  roleLabel: string;
  members: number;
  manner: string;
  description: string;
};

/** 내 팀 카드 아래 「내 기록」 한 줄 — 그 팀에서 뛴 공식 경기의 합계(활동 기록과 같은 기준). */
export type MyTeamRecordLine = { appearances: number; goals: number; assists: number };

export type MyTeamsViewModel = {
  teams: MyTeam[];
  /** 팀별 내 기록. `null`·미전달이면(조회 실패 등) 카드에 줄을 그리지 않는다. 팀 id 가 없는 팀은 아직 뛴 경기가 없다. */
  records?: { loading: boolean; userId: string; byTeamId: ReadonlyMap<string, MyTeamRecordLine> } | null;
  summary: Array<{ label: string; value: number | string; unit?: string }>;
  /** 소속 팀 아래 "해체한 팀"(Task 180 H3) — 스스로 조회하는 섹션이라 노드로 받는다. */
  dissolvedSection?: ReactNode;
};



export type ProfileEditViewModel = {
  user: MyUser;
  fields: Array<{ label: string; value: string; multiline?: boolean }>;
};

export type SettingsViewModel = {
  title: string;
  account?: {
    loginMethod: string;
    email: string;
    phone: string;
    /** 인증 여부를 아직 모를 때(로딩)는 undefined — 미인증으로 단정해 경고를 깜빡이지 않는다. */
    phoneVerified?: boolean;
    password: string;
    canRequestPasswordChange: boolean;
  };
  groups: MyMenuSection[];
};

export type MyInvitationItem = {
  invitationId: string;
  teamId: string;
  teamName: string;
  logoUrl: string | null;
  invitedByName: string;
  message: string | null;
  dateLabel: string;
  /** 이 초대건의 수락/거절 처리 중 여부 — 아이템별 상태(팀초대 목록의 cancelPending 패턴과 동일) */
  actionPending: boolean;
  /** 이 초대건의 마지막 수락/거절 실패 안내. 카드 아래에 보인다. */
  actionError: string | null;
};

export type MyInvitationsViewModel = {
  invitations: MyInvitationItem[];
  error: boolean;
  /** 이미 처리돼 카드가 사라진 초대의 안내. 목록 위에 보인다. */
  notice?: string | null;
  onAccept: (invitationId: string) => void;
  onDecline: (invitationId: string) => void;
  onRetry: () => void;
};

export type MyJoinApplicationItem = {
  applicationId: string;
  teamId: string;
  teamName: string;
  logoUrl: string | null;
  /** 백엔드 원본 status — 'requested'일 때만 취소 가능 */
  status: string;
  statusLabel: string;
  statusTone: 'pending' | 'approved' | 'rejected' | 'neutral';
  /** 상태별 다음 행동 안내 ("관리자가 확인하고 있어요" 등) */
  statusHint: string;
  message: string | null;
  dateLabel: string;
  /** 이 신청건의 취소 처리 중 여부 — 아이템별 상태(전역이면 무관한 카드까지 비활성화됨) */
  actionPending: boolean;
};

export type MyJoinApplicationsViewModel = {
  applications: MyJoinApplicationItem[];
  loading: boolean;
  error: boolean;
  onWithdraw: (applicationId: string) => void;
  onRetry: () => void;
};

export type NotificationSetting = {
  label: string;
  sub: string;
  enabled: boolean;
};

export type NotificationSettingsViewModel = {
  settings: NotificationSetting[];
};
