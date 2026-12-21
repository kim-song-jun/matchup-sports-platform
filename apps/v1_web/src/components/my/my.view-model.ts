import { TOURNAMENT_STAFF_ENTRY_LABEL } from '@/lib/tournament-staff-entry-label';
import type {
  MyHomeViewModel,
  MyMenuSection,
  SettingsViewModel,
} from './my.types';

/** 프로필을 불러오기 전의 마이 홈 — 남의 정보나 가짜 값을 보이지 않는다. */
export const myHomeModel: MyHomeViewModel = {
  userId: null,
  name: '—',
  profileImageUrl: null,
  meta: '',
  chatBadge: 0,
  invitationBadge: 0,
};

/** 「내 활동」 화면의 메뉴 — 받은 소식, (스태프만) 대회 운영, 경기, 기록. */
export function myActivitySections({ userId, invitationCount, staffTournamentCount }: {
  userId: string | null;
  invitationCount: number;
  staffTournamentCount: number;
}): MyMenuSection[] {
  return [
    {
      title: '받은 소식',
      items: [
        // icon 값: Lucide 컴포넌트 이름 — my-menu-section.tsx MenuSection이 매핑해 렌더함
        { label: '받은 초대', href: '/my/invitations', icon: 'Mail', badge: invitationCount || undefined },
        { label: '보낸 가입 신청', href: '/my/join-applications', icon: 'Send' },
      ],
    },
    // 스태프가 아닌 대부분의 사용자에게는 이 섹션 자체가 없어야 한다.
    ...(staffTournamentCount > 0
      ? [{
          title: '대회 운영',
          items: [{
            label: TOURNAMENT_STAFF_ENTRY_LABEL,
            sub: `담당 중인 대회 ${staffTournamentCount}개`,
            href: '/my/tournament-staff',
            icon: 'ShieldCheck',
          }],
        }]
      : []),
    {
      title: '경기',
      items: [
        { label: '참여한 매치', href: '/my/matches/joined', icon: 'ClipboardList' },
        { label: '내가 만든 매치', href: '/my/matches/created', icon: 'Plus' },
        // R4: 리그 참가는 운영자가 지정하므로(D-2) 팀이 참가 사실을 알 계기가 이 노출이다.
        { label: '내 리그', href: '/my/leagues', icon: 'ListOrdered' },
      ],
    },
    {
      title: '기록',
      items: [
        ...(userId ? [{ label: '내 활동 기록', href: `/users/${userId}/records`, icon: 'Award' }] : []),
        { label: '리뷰', href: '/my/reviews', icon: 'Star' },
      ],
    },
  ];
}

export const settingsModel: SettingsViewModel = {
  title: '설정',
  groups: [
    {
      title: '내 정보',
      items: [
        { label: '프로필 수정', href: '/my/profile/edit', icon: 'Pencil' },
        { label: '운동 정보', href: '/my/settings/sports', icon: 'Dumbbell' },
        // 선수 카드 숨김(Task 155). 컬럼은 카드와 함께 넣었는데 켜는 경로가 없어
        // 사용자가 잠글 수 없었다 -- 게임화 거부감에 대한 탈출구가 목적이므로 여기서 연다.
        { label: '선수 카드 설정', href: '/my/settings/player-card', icon: 'Award' },
        // F2: 팀 라인업에 연결된 내 경기 기록을 공개 프로필(/users/:id/records)에 노출할지
        // 사용자 단위로 한 번에 켜고 끈다. 새 API 계약: GET/PUT /me/record-consent.
        { label: '경기 기록 공개', href: '/my/settings/record-consent', icon: 'ShieldCheck' },
        // 2026-08-18: 대회 경기 기록(라인업/득점자/MVP)의 이름 표시를 닉네임 기본에서
        // 실명으로 바꾸는 스위치. 위 record-consent와는 별개 축 -- 그건 "기록이 보이는가",
        // 이건 "보이면 어떤 이름인가". API 계약: GET/PATCH /me/tournament-real-name-visibility.
        { label: '대회 기록 실명 표시', href: '/my/settings/tournament-real-name', icon: 'UserCheck' },
      ],
    },
    {
      title: '앱',
      items: [
        { label: '알림 설정', href: '/my/settings/notifications', icon: 'Bell' },
        { label: '채팅 차단 관리', href: '/my/settings/chat-blocks', icon: 'Ban' },
        { label: '화면 테마', href: '/my/settings/theme', icon: 'Moon' },
        { label: '위치 및 활동 지역', href: '/my/settings/location', icon: 'MapPin' },
      ],
    },
    {
      title: '계정',
      items: [
        { label: '로그인 방법', href: '/my/settings/login-methods', icon: 'KeyRound' },
        { label: '로그인 기기', href: '/my/settings/devices', icon: 'Smartphone' },
      ],
    },
    {
      title: '도움',
      items: [
        { label: '문의하기', href: '/my/inquiries', icon: 'Mail' },
        { label: '약관 및 정책', sub: '이용약관과 개인정보 처리방침', href: '/my/settings/legal', icon: 'FileText' },
        { label: '회원 탈퇴', sub: '탈퇴 전 꼭 확인해 주세요', href: '/my/settings/withdrawal', icon: 'LogOut' },
      ],
    },
  ],
};
