// apps/v1_web/src/lib/route-chrome/fragments/teams.ts
// U29 — teams: 목록/생성/상세/수정/멤버 관리/전적/전술/컨택설정/컨택보내기 9패턴.
// app-motion-wave-plan.md §2.25~2.38 "U29 teams" 지시대로 실제 파일을 직접 열어 확인한 값으로 채웠다.
import type { RouteChromeEntry } from '../types';

export const TEAMS_ROUTES: RouteChromeEntry[] = [
  {
    // TeamListPageView는 단일 return이라 loading/error 분기가 없다(내부 스켈레톤으로 처리).
    // floatingSlot("팀 만들기" FAB)만 ShellOverride에 없는 정적 JSX라 useShellOverride로
    // 옮긴다(teams-page.tsx) — RouteChromeConfig엔 floatingSlot 필드 자체가 없다(설계 문서 §1.3).
    pattern: '/teams',
    chrome: { title: '팀', activeTab: 'teams', topBar: false },
  },
  {
    // 팀원 모집 중 팀 전체(/teams 가로 줄의 '전체 보기'). 리터럴 경로라 '/teams/:id' 보다 먼저 맞는다.
    pattern: '/teams/recruiting',
    chrome: { title: '팀원 모집 중', activeTab: 'teams', backHref: '/teams', desktopHead: true },
  },
  {
    // TeamCreatePageClient는 항상 cancelHref 기본값('/teams')을 그대로 쓴다(teams-form-client.tsx).
    pattern: '/teams/new',
    chrome: { title: '팀 만들기', activeTab: 'teams', bottomNav: false, backHref: '/teams' },
  },
  {
    // 들어온 화면이 없을 때의 기본값. 있으면 AppBackLink 가 그 화면으로 돌아간다.
    pattern: '/teams/:id',
    chrome: { title: '팀 상세', activeTab: 'teams', bottomNav: false, backHref: '/teams' },
  },
  {
    // TeamEditPageClient의 cancelHref는 항상 '/teams'다(teams-form-client.tsx). 콘텐츠
    // 영역의 데스크톱 뒤로가기 링크(teams-page.tsx의 tm-desktop-back)는 이 값을 그대로 쓴다.
    pattern: '/teams/:id/edit',
    chrome: { title: '팀 수정', activeTab: 'teams', bottomNav: false, backHref: '/teams' },
  },
  {
    // TeamMembersPageClient가 항상 backHref={`/teams/${teamId}`}로 호출한다(teams-client.tsx:538).
    pattern: '/teams/:id/members',
    chrome: {
      title: '멤버 관리',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}`,
    },
  },
  {
    // 로딩/에러 분기의 기본값. success 분기(team-records-page-client.tsx)가
    // useShellOverride({ title: `${팀명} 전적` })로 덮어쓴다(§1.9 "결합 제목" 하위유형) —
    // 계획 문서는 이 3곳을 "정적"이라 적었지만 실제 코드는 fetch된 팀명을 접두어로 붙이는
    // 결합 제목이었다(추측 대신 파일을 직접 열어 확인, 전역 지침 5).
    pattern: '/teams/:id/records',
    chrome: {
      title: '팀 전적',
      activeTab: 'teams',
      backHref: (p) => `/teams/${p.id}`,
      desktopHead: true,
    },
  },
  {
    // tactics-board-client.tsx는 로딩/에러/성공 3분기 전부 동일 정적 props라 override가 필요 없다.
    pattern: '/teams/:id/tactics/:gameId',
    chrome: {
      title: '우리 팀 전술',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}`,
      // 데스크톱은 상단바가 숨어 제목·뒤로가기가 사라진다 — 팀 전적·컨택 설정과 같은 페이지 머리를 쓴다.
      desktopHead: true,
    },
  },
  {
    // Task 179 대회·리그 경기 명단. 제목은 로딩·에러·성공 모두 같고, 상대팀은 본문 첫 줄이 싣는다.
    pattern: '/teams/:id/games/:gameId/roster',
    chrome: {
      title: '명단 관리',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}`,
      // 데스크톱 폭은 상단 바가 숨겨져 뒤로가기가 없다 — 제목과 함께 머리글에 둔다.
      desktopHead: true,
    },
  },
  {
    // 팀 관리 시트 "대회·리그 관리" — 신청한 대회·리그 목록. 상세 화면은 따로 있어 탭바는 숨긴다.
    pattern: '/teams/:id/competition-entries',
    chrome: {
      title: '대회·리그 관리',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}`,
    },
  },
  {
    // 팀 관리 시트 "매치 관리" — 친선 매치 처리 목록. 하단 탭바는 숨긴다.
    pattern: '/teams/:id/match-management',
    chrome: {
      title: '매치 관리',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}`,
    },
  },
  {
    // 대회·리그 관리의 대회 화면(참가 명단·경기별 출전·신청 정보 탭). 제목은 본문 첫 줄이 대회 이름으로 싣는다.
    pattern: '/teams/:id/competition-entries/:registrationId',
    chrome: {
      title: '대회·리그 관리',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}/competition-entries`,
    },
  },
  {
    // Task 179 팀 B — 선수 × 다가오는 대회·리그 경기. 저장 버튼이 하단 고정이라 탭바를 숨긴다.
    pattern: '/teams/:id/game-rosters',
    chrome: {
      title: '출전·결장 기간',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}`,
    },
  },
  {
    pattern: '/teams/:id/contact/settings',
    chrome: {
      title: '컨택 설정',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}`,
      desktopHead: true,
    },
  },
  {
    pattern: '/teams/:id/contact/new',
    chrome: {
      title: '컨택 보내기',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}`,
    },
  },
  {
    // Task 180 H3 — 해체 버튼이 하단 고정이라 탭바를 숨긴다. 뒤로가기는 AppBackLink 가 들어온 화면(없으면 backHref)으로 보낸다.
    pattern: '/teams/:id/dissolve',
    chrome: {
      title: '팀 해체',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}`,
      desktopHead: true,
    },
  },
  {
    // Task 180 G12 — 멤버 모으기(초대 링크·여러 명 초대). "팀 홈으로" 가 하단 고정이라 탭바를 숨긴다.
    pattern: '/teams/:id/invite',
    chrome: {
      title: '멤버 모으기',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}`,
      desktopHead: true,
    },
  },
  {
    // Task 180 G12 — 초대 링크 착지. 비로그인도 팀 요약을 보고, 신청은 로그인 뒤 같은 주소로 돌아와 한다.
    pattern: '/invite/:token',
    chrome: { title: '팀 초대', activeTab: 'teams', bottomNav: false, backHref: '/teams' },
  },
  {
    // 팀 내 경기(자체전) 만들기 — 팀장·매니저. 하단 고정 버튼이 없어도 폼이라 탭바를 숨긴다.
    pattern: '/teams/:id/internal-matches/new',
    chrome: {
      title: '팀 내 경기 만들기',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}`,
      desktopHead: true,
    },
  },
  {
    // 팀 내 경기 마감하고 팀 짜기 — 팀장·매니저. 편성 확정 버튼이 본문에 있어 탭바를 숨긴다.
    pattern: '/teams/:id/internal-matches/:matchId/formation',
    chrome: {
      title: '마감하고 팀 짜기',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}/internal-matches/${p.matchId}`,
      desktopHead: true,
    },
  },
  {
    // 팀 내 경기 상세 — 팀원만. literal 세그먼트가 같은 `new` 패턴이 더 구체적이라 먼저 매치된다.
    pattern: '/teams/:id/internal-matches/:matchId',
    chrome: {
      title: '팀 내 경기',
      activeTab: 'teams',
      bottomNav: false,
      backHref: (p) => `/teams/${p.id}`,
      desktopHead: true,
    },
  },
];
