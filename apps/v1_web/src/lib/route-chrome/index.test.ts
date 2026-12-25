// apps/v1_web/src/lib/route-chrome/index.test.ts
// U02 시점 테스트: 매처 자체의 순수 로직(세그먼트 수 불일치 시 무매치, literal 특이성으로
// 우선순위 정렬)을 로컬 목 테이블로 검증한다(아래 첫 세 describe).
//
// U39(Wave-1 통합 확인) 시점 추가: 배치 3(U25~U38)이 14개 fragment를 전부 채운 뒤,
// 진짜 ROUTE_CHROME_TABLE(index.ts)을 대상으로 한 골든 샘플을 마지막 describe에 더했다
// (app-motion-wave-plan.md §2.39 지시 2, app-shell-promotion.md §3.5 원안 참조) — 14개
// 병렬 유닛이 서로 다른 세그먼트를 동시에 채우면서 우연히 서로의 pathname 패턴을
// 오매칭하는 회귀(예: 한 유닛이 :id 대신 다른 파라미터 이름을 써서 특이성 정렬이 예상과
// 다르게 동작하는 경우, 또는 두 유닛이 같은 literal 세그먼트를 서로 다른 title로 등록하는
// 경우)를 잡는다.

import { describe, expect, it } from 'vitest';
import { matchPattern, literalSegmentCount } from './matcher';
import { resolveRouteChrome, ROUTE_CHROME_TABLE } from './index';
import type { RouteChromeEntry } from './types';

describe('matchPattern — 순수 로직', () => {
  it('literal 세그먼트가 일치하면 빈 params를 반환한다', () => {
    expect(matchPattern('/home', '/home')).toEqual({});
  });

  it('literal 세그먼트가 다르면 null', () => {
    expect(matchPattern('/home', '/away')).toBeNull();
  });

  it('세그먼트 수가 다르면 동적 세그먼트 유무와 무관하게 null — 오매칭 방지', () => {
    // /tournaments(1세그먼트)가 /tournaments/campaigns/summer-cup(3세그먼트)을 삼키지 않는다.
    expect(matchPattern('/tournaments', '/tournaments/campaigns/summer-cup')).toBeNull();
  });

  it('동적 세그먼트(:id)는 params로 추출되고 URI 디코딩된다', () => {
    expect(matchPattern('/tournaments/:id', '/tournaments/t-1')).toEqual({ id: 't-1' });
    expect(matchPattern('/matches/:id/applications', '/matches/m%201/applications')).toEqual({
      id: 'm 1',
    });
  });
});

describe('literalSegmentCount', () => {
  it('동적 세그먼트는 세지 않는다', () => {
    expect(literalSegmentCount('/tournaments/:id/awards')).toBe(2);
    expect(literalSegmentCount('/home')).toBe(1);
  });
});

describe('resolveRouteChrome — 특이성 정렬(로컬 목 테이블)', () => {
  // 실제 resolveRouteChrome은 ROUTE_CHROME_TABLE(현재 전부 빈 배열)을 참조하므로,
  // 정렬 규칙만 여기서 matchPattern/literalSegmentCount를 그대로 재현해 검증한다 —
  // resolveRouteChrome 자체의 통합 동작(진짜 테이블 기반)은 U39 골든 샘플이 담당한다.
  function resolveAgainst(
    table: RouteChromeEntry[],
    pathname: string,
  ): RouteChromeEntry | null {
    const candidates = table
      .map((entry) => ({ entry, params: matchPattern(entry.pattern, pathname) }))
      .filter((c): c is { entry: RouteChromeEntry; params: NonNullable<typeof c.params> } =>
        c.params !== null,
      )
      .sort(
        (x, y) => literalSegmentCount(y.entry.pattern) - literalSegmentCount(x.entry.pattern),
      );
    return candidates[0]?.entry ?? null;
  }

  it('더 구체적인(literal이 많은) 엔트리가 우연히 겹쳐도 이긴다', () => {
    const table: RouteChromeEntry[] = [
      { pattern: '/tournaments/:id', chrome: { title: '대회 상세' } },
      { pattern: '/tournaments/:id/awards', chrome: { title: '시상·리뷰' } },
    ];
    // /tournaments/:id/awards 는 세그먼트 수가 3이라 /tournaments/:id(2세그먼트)와는
    // 애초에 세그먼트 수 자체가 달라 매치 경쟁이 없다 — 정상적으로 awards만 매치된다.
    expect(resolveAgainst(table, '/tournaments/t-1/awards')?.chrome.title).toBe('시상·리뷰');
    expect(resolveAgainst(table, '/tournaments/t-1')?.chrome.title).toBe('대회 상세');
  });

  it('테이블에 없는 라우트는 null', () => {
    const table: RouteChromeEntry[] = [{ pattern: '/home', chrome: { title: 'teameet' } }];
    expect(resolveAgainst(table, '/admin/users')).toBeNull();
  });
});

describe('ROUTE_CHROME_TABLE — 골든 샘플(전 세그먼트 통합, U39)', () => {
  // 14개 fragment 각각 대표 라우트 1~2개씩 — 이 fragment가 사라지거나(barrel import 누락)
  // 다른 fragment의 항목으로 조용히 치환되는 회귀를 잡는다.
  it.each<[string, string, string]>([
    ['home', '/home', 'teameet'],
    ['misc', '/events', '이벤트'],
    ['misc', '/notices', '공지사항'],
    ['matches', '/matches', '매치'],
    ['team-matches', '/team-matches', '매치'],
    ['teams', '/teams', '팀'],
    ['team-schedules', '/teams/t-1/schedules', '팀 일정'],
    ['team-schedules', '/my/schedule', '내 일정'],
    ['league-matches', '/league-matches', '정규 리그'],
    ['tournaments-core', '/tournaments', '대회'],
    ['tournaments-core', '/tournaments/t-1/awards', '시상·리뷰'],
    ['tournaments-extra', '/tournaments/t-1/apply', '참가 신청'],
    ['tournaments-extra', '/tournaments/t-1/reviews', '참가팀 후기'],
    ['community', '/chat', '채팅'],
    ['community', '/notifications', '알림'],
    ['reviews', '/my/reviews', '리뷰'],
    ['my-home', '/my', '마이'],
    ['my-settings', '/my/settings/theme', '화면 테마'],
    ['my-settings', '/my/settings/login-methods', '로그인 방법'],
    ['my-settings', '/my/settings/devices', '로그인 기기'],
    ['my-settings', '/my/settings/chat-blocks', '채팅 차단 관리'],
    ['my-secondary', '/my/inquiries', '문의'],
    ['my-secondary', '/my/phone-verify', '휴대폰 본인인증'],
    ['my-secondary', '/my/email-verify', '이메일 인증'],
  ])('[%s] %s → title=%s', (_fragment, pathname, expectedTitle) => {
    expect(resolveRouteChrome(pathname)?.chrome.title).toBe(expectedTitle);
  });

  it('패턴 충돌 쌍: /teams/:id vs /teams/new — 정적이 동적을 이긴다', () => {
    // 둘 다 /teams/new에 매치되지만(teams 유닛이 :id를 dynamic으로 등록했으므로
    // matchPattern('/teams/:id', '/teams/new')도 params={id:'new'}로 성공한다) literal
    // 세그먼트가 더 많은 '/teams/new'가 특이성 정렬에서 이겨야 한다.
    expect(resolveRouteChrome('/teams/new')?.chrome.title).toBe('팀 만들기');
    expect(resolveRouteChrome('/teams/t-1')?.chrome.title).toBe('팀 상세');
  });

  it('패턴 충돌 쌍: /my vs /my/inquiries — 세그먼트 수가 달라 겹치지 않는다', () => {
    // my-home(U36)이 등록한 '/my'(1세그먼트)가 my-secondary(U38)가 등록한
    // '/my/inquiries'(2세그먼트)를 삼키면 안 된다.
    expect(resolveRouteChrome('/my')?.chrome.title).toBe('마이');
    expect(resolveRouteChrome('/my/inquiries')?.chrome.title).toBe('문의');
  });

  it('패턴 충돌 쌍: /tournaments vs /tournaments/campaigns/:slug — 세그먼트 수가 달라 겹치지 않는다', () => {
    // ShellOverride.backHref(shell-override.ts) 추가로 '/tournaments/campaigns/:slug'도
    // 테이블에 등록됐다(fragments/tournaments-core.ts 하단). '/tournaments'(1세그먼트)가
    // 이 3세그먼트 경로를 잘못 삼키면 안 된다 — 삼키면 캠페인 페이지가 '대회' 제목의
    // 잘못된(그리고 :slug params가 빠진) chrome을 받는다.
    expect(resolveRouteChrome('/tournaments')?.chrome.title).toBe('대회');
    const campaign = resolveRouteChrome('/tournaments/campaigns/summer-cup');
    expect(campaign?.chrome.title).toBe('대회 캠페인');
    expect(campaign?.params).toEqual({ slug: 'summer-cup' });
  });

  it('명단 관리(경기·참가 명단 두 진입) — 모바일 상단 바 뒤로가기에 더해 데스크톱 머리글에도 뒤로가기가 있다', () => {
    // 데스크톱 폭(≥1024px)은 상단 바가 숨겨져, desktopHead 가 없으면 뒤로가기가 화면 어디에도 없었다.
    const game = resolveRouteChrome('/teams/t-1/games/g-1/roster');
    expect(game?.chrome).toMatchObject({ title: '명단 관리', desktopHead: true });
    expect(typeof game?.chrome.backHref === 'function' ? game.chrome.backHref(game.params) : game?.chrome.backHref).toBe('/teams/t-1');
    const registration = resolveRouteChrome('/tournaments/c-1/registrations/r-1/roster');
    expect(registration?.chrome).toMatchObject({ title: '명단 관리', desktopHead: true });
    expect(typeof registration?.chrome.backHref === 'function' ? registration.chrome.backHref(registration.params) : registration?.chrome.backHref).toBe('/tournaments/c-1/my');
  });

  it('/events(팀밋이 여는 대회) — 뒤로가기가 있고 들어온 화면이 없을 때의 고정 목적지는 대회 탭이다', () => {
    // 이 화면은 대회 탭의 배너로 들어오는 하위 화면인데 backHref 가 없어 모바일 헤더에 뒤로가기가 아예 없었다.
    expect(resolveRouteChrome('/events')?.chrome.backHref).toBe('/tournaments');
  });

  it('/team-matches/:id/record — 엔트리 누락 시 세그먼트 수가 달라 어떤 행에도 안 걸려 null이 된다', () => {
    // 2026-09-26 alpha 감사: 이 pattern이 테이블에 없으면 3세그먼트 경로가 2세그먼트
    // '/team-matches/:id'와도 세그먼트 수가 달라 매치되지 않아 resolveRouteChrome이 null을
    // 반환했다 — 앱 셸(뒤로가기·홈·알림·하단 내비) 전체가 빠지는 원인이었다.
    const record = resolveRouteChrome('/team-matches/tm-1/record');
    expect(record).not.toBeNull();
    expect(record?.chrome.title).toBe('경기 기록');
    expect(record?.params).toEqual({ id: 'tm-1' });
  });

  it('/team-matches/:id/lineup/opponent — 상대 참석명단도 셸(제목·뒤로가기)을 받는다', () => {
    const opponent = resolveRouteChrome('/team-matches/tm-1/lineup/opponent');
    expect(opponent?.chrome.title).toBe('상대 참석명단');
    expect(opponent?.params).toEqual({ id: 'tm-1' });
  });

  it('패턴 충돌 쌍: /my/schedule(U30) vs /my/settings류(U37) — 서로 다른 title로 겹치지 않는다', () => {
    expect(resolveRouteChrome('/my/schedule')?.chrome.title).toBe('내 일정');
    expect(resolveRouteChrome('/my/settings')?.chrome.title).toBe('설정');
    expect(resolveRouteChrome('/my/settings/theme')?.chrome.title).toBe('화면 테마');
  });

  it('테이블에 완전한 중복 pattern이 없다 — 두 유닛이 같은 라우트를 실수로 동시에 등록하는 것 방지', () => {
    const patterns = ROUTE_CHROME_TABLE.map((e) => e.pattern);
    expect(new Set(patterns).size).toBe(patterns.length);
  });
});

// 2026-09-07 alpha 실측: 상단바 제목은 titleAsHeading 이 참일 때만 <h1> 로 그려지고
// (shell.tsx:142-146) 기본값은 false 라 <div> 가 된다. 그래서 아래 화면들은 모바일에서
// **접근성 트리에 헤딩이 하나도 없었다** — 스크린리더의 헤딩 이동(H 키)으로 잡히는 게 없다.
// 이 플래그가 빠지면 그 상태로 되돌아가므로 테이블에 박제한다.
describe('titleAsHeading — 상단바 제목이 페이지 헤딩이어야 하는 라우트', () => {
  const MUST_BE_HEADING = [
    '/chat',
    '/notifications',
    '/my/teams',
    '/tournaments/abc/my',
    '/matches/abc/applications',
  ];

  for (const pathname of MUST_BE_HEADING) {
    it(`${pathname} 의 상단바 제목은 heading 으로 렌더된다`, () => {
      const resolved = resolveRouteChrome(pathname);
      expect(resolved).not.toBeNull();
      expect(resolved?.chrome.title).toBeTruthy();
      expect(resolved?.chrome.titleAsHeading).toBe(true);
    });
  }
});

// 리그 대진은 참가팀이 결과를 제출·승인할 수 없다(정본 §4, games.service.ts 의
// regularLeagueResultAction). 리그 여부는 fetch 이후에만 아는 값이라, 표가 "입력"을
// 들고 있으면 로딩·에러 화면이 서버가 403 으로 막는 행동을 안내한다.
describe('결과 라우트 기본 제목 — 리그 대진에 없는 행동을 약속하지 않는다', () => {
  for (const pathname of ['/team-matches/tm-1/result', '/team-matches/tm-1/result/approval']) {
    it(`${pathname} 의 표 기본 제목은 중립이다`, () => {
      const title = resolveRouteChrome(pathname)?.chrome.title;
      expect(title).toBe('경기 결과');
    });
  }
});


describe('MD-QA #141 separate team-match rules route chrome', () => {
  it('creation rules retains the matches shell and returns to the actual previous condition step', () => {
    const resolved = resolveRouteChrome('/team-matches/new/rules');
    expect(resolved?.chrome).toMatchObject({ title: '경기 규칙 설정', activeTab: 'matches', bottomNav: false, desktopHead: true, backHref: '/team-matches/new/condition' });
    expect(resolved?.params).toEqual({});
  });
  it('edit rules retains its current entity in the shell back link', () => {
    const resolved = resolveRouteChrome('/team-matches/mdqa141-current/edit/rules');
    expect(resolved?.chrome).toMatchObject({ title: '경기 규칙 설정', activeTab: 'matches', bottomNav: false, desktopHead: true });
    const back = resolved?.chrome.backHref;
    expect(typeof back).toBe('function');
    expect(typeof back === 'function' ? back(resolved!.params) : back).toBe('/team-matches/mdqa141-current/edit');
    expect(resolveRouteChrome('/team-matches/new/condition')?.params).toEqual({});
    expect(resolveRouteChrome('/team-matches/mdqa141-current/edit')?.chrome.title).toBe('팀매치 수정');
  });
});
