// apps/v1_web/src/lib/route-chrome/fragments/tournaments-core.ts
// U32 — tournaments-core: 목록/상세/브래킷/최종결과/시상 5패턴(일정은 설정의 영구 이동으로 접혔다).
// docs/design/app-shell-promotion.md 부록 A TOURNAMENTS_ROUTES(7패턴, list/detail/
// schedule/bracket/results/awards/campaigns)를 시드로, 실제 파일을 직접 열어 확인한
// 값으로 채웠다. campaigns는 마지막 엔트리다(아래 주석 참조).
import type { RouteChromeEntry } from '../types';

export const TOURNAMENTS_CORE_ROUTES: RouteChromeEntry[] = [
  { pattern: '/tournaments', chrome: { title: '대회', activeTab: 'tournaments', showNotifications: true, desktopHead: true, pageOwnsHeading: true } },
  {
    // 로딩/에러 분기의 안전한 기본값. success 분기(tournament-detail-client.tsx)가
    // useShellOverride({ title: data.title, desktopHead: false, floatingSlot: <ApplyCTA/> })로
    // 덮어쓴다(§1.9 표 "fetch된 제목" + "커스텀 데스크톱 헤더" 하위유형 결합).
    // 같은 pathname 패턴을 tournaments/[id]/not-found.tsx도 그대로 재사용한다 — not-found는
    // notFound()가 던져진 그 URL 그대로 렌더되므로 pathname이 실제 페이지와 동일하다
    // (§2.25~2.38 공통 절차 6번, 자체 AppChrome 제거). 계획 문서가 "4개"라 적은 not-found
    // 중 이 패턴을 공유하는 건 [id]/bracket/results 3개 — campaigns는 맨 아래 별도
    // 패턴이고, reviews는 U33
    // (tournaments-extra)가 자기 페이지와 함께 등록할 몫이라 이 유닛에서 건드리지 않는다.
    pattern: '/tournaments/:id',
    chrome: {
      title: '대회 상세',
      // 본문이 대회 이름으로 h1 을 그린다 — 셸 제목까지 h1 이면 검색엔진이 "대회 상세"를 대표 제목으로 읽는다.
      pageOwnsHeading: true,
      activeTab: 'tournaments',
      bottomNav: false,
      backHref: '/tournaments',
      desktopHead: true,
    },
  },
  {
    // bracket-page-client.tsx는 로딩/에러/성공 3분기 전부 동일 정적 props라 override가
    // 필요 없다. tournaments/[id]/bracket/not-found.tsx도 이 패턴을 재사용한다.
    pattern: '/tournaments/:id/bracket',
    chrome: {
      title: '순위·브래킷',
      pageOwnsHeading: true,
      activeTab: 'tournaments',
      backHref: (p) => `/tournaments/${p.id}`,
      desktopHead: true,
    },
  },
  {
    // results-page-client.tsx도 3분기 전부 동일 정적 props. tournaments/[id]/results/
    // not-found.tsx도 이 패턴을 재사용한다.
    pattern: '/tournaments/:id/results',
    chrome: {
      title: '최종결과',
      pageOwnsHeading: true,
      activeTab: 'tournaments',
      backHref: (p) => `/tournaments/${p.id}/bracket`,
      desktopHead: true,
    },
  },
  {
    // awards-page-client.tsx도 3분기 전부 동일 정적 props. U16(이미지 전환)이 이 파일에
    // 의존하므로 이 유닛이 먼저 완료돼야 한다(app-motion-wave-plan.md §0.4-5).
    pattern: '/tournaments/:id/awards',
    chrome: {
      title: '시상·리뷰',
      pageOwnsHeading: true,
      activeTab: 'tournaments',
      backHref: (p) => `/tournaments/${p.id}/results`,
      desktopHead: true,
    },
  },
  {
    // 들어온 화면이 없을 때(공유 링크·새 탭)의 뒤로가기 목적지는 '/tournaments'다. 앱 안에서 들어오면
    // AppBackLink 가 들어온 화면(origin)으로 돌아간다. 페이지는 대회명을 CampaignChromeBridge 의
    // useShellOverride 로 덮고, not-found.tsx 는 override 없이 이 정적 값을 그대로 쓴다.
    pattern: '/tournaments/campaigns/:slug',
    chrome: {
      title: '대회 캠페인',
      activeTab: 'tournaments',
      backHref: '/tournaments',
      showNotifications: false,
      desktopHead: true,
    },
  },
];
