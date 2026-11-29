/**
 * 헤더 뒤로가기의 목적지(origin) — 추적기가 같은 탭에서 화면 이동을 지켜보며 항목마다 남긴다.
 * 이 테스트가 잡는 버그: 목록 → 상세 → 뒤로가 목록(필터)으로 못 돌아가는 것, 새 탭·공유 링크가 남의 화면으로 튀는 것,
 * 상세 ↔ 하위 화면을 오가며 뒤로가기가 핑퐁하는 것.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  __resetNavigationHistoryForTests,
  currentOriginUrl,
  decideBackAction,
  installNavigationHistory,
  subscribeLocation,
} from './navigation-history';

const LIST = '/tournaments?kind=tournament&sport=futsal';
const DETAIL = '/tournaments/t1';

function freshTab(url: string) {
  __resetNavigationHistoryForTests();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', url);
}
const push = (url: string) => window.history.pushState({}, '', url);
const replace = (url: string) => window.history.replaceState({}, '', url);
function popTo(step: () => void): Promise<void> {
  return new Promise((resolve) => {
    window.addEventListener('popstate', () => resolve(), { once: true, capture: true });
    step();
  });
}

beforeEach(() => {
  freshTab(LIST);
  installNavigationHistory();
});
afterEach(() => __resetNavigationHistoryForTests());

describe('들어온 화면(origin) 기록', () => {
  it('목록(필터 포함)에서 상세로 들어가면 origin 은 그 목록 주소고, 바로 앞 항목이라 뒤로가기는 back 이다', () => {
    push(DETAIL);

    expect(currentOriginUrl()).toBe(LIST);
    expect(decideBackAction(LIST)).toBe('back');
  });

  it('주소에는 아무것도 싣지 않는다 — 상세 주소는 하나다', () => {
    push(DETAIL);

    expect(`${window.location.pathname}${window.location.search}`).toBe(DETAIL);
  });

  it('이 탭의 첫 화면(새 탭·공유 링크·검색 결과)에는 origin 이 없다', () => {
    freshTab(DETAIL);
    installNavigationHistory();

    expect(currentOriginUrl()).toBeNull();
  });

  it('같은 화면의 쿼리·앵커 이동은 origin 을 그대로 둔다 — 탭을 바꿔도 뒤로가기는 들어온 곳이다', () => {
    push(DETAIL);
    push(`${DETAIL}?tab=bracket`);
    push(`${DETAIL}?tab=bracket#group-a`);
    replace(`${DETAIL}?tab=results`);

    expect(currentOriginUrl()).toBe(LIST);
  });

  it('상세 → 하위 화면 → 상세로 돌아오는 링크는 처음 상세의 origin 을 받는다 — 뒤로가기가 핑퐁하지 않는다', () => {
    push(DETAIL);
    push(`${DETAIL}/apply`);
    expect(currentOriginUrl()).toBe(DETAIL);

    push(DETAIL); // 하위 화면의 "대회 상세" 링크

    expect(currentOriginUrl()).toBe(LIST);
  });

  it('여러 단계 위의 화면으로 돌아오는 링크도 그 화면이 원래 받은 origin 을 받는다', () => {
    push(DETAIL);
    push('/teams/a');
    push('/users/u1');

    push(DETAIL);

    expect(currentOriginUrl()).toBe(LIST);
  });

  it('지나온 적 없는 화면이면 직전 화면이 origin 이다(체인이 길어져도 한 단계만 들고 있는다)', () => {
    push(DETAIL);
    push('/teams/a');

    expect(currentOriginUrl()).toBe(DETAIL);

    push('/users/u1');
    expect(currentOriginUrl()).toBe('/teams/a');
  });

  it('로그인 화면이 origin 이면 쓰지 않는다 — 돌아가 봐야 다시 로그인 고리다', () => {
    freshTab('/login?redirect=%2Ftournaments%2Ft1');
    installNavigationHistory();
    push(DETAIL);

    expect(currentOriginUrl()).toBeNull();
  });
});

describe('replace', () => {
  it('다른 화면으로 replace 하면 그 화면의 이전 방문이 받았던 origin 을 받는다(뒤로가기 replace 로 목록에 돌아온 경우)', () => {
    freshTab('/home');
    installNavigationHistory();
    push(LIST);
    push(DETAIL);
    push('/teams/a');

    replace(LIST); // AppBackLink 가 바로 앞이 아닌 목적지로 replace 한 뒤

    expect(currentOriginUrl()).toBe('/home');
  });

  it('처음 보는 화면으로 replace 하면(리다이렉트·폼 제출 뒤 화면) 바꿔 낸 화면의 origin 을 이어받는다', () => {
    freshTab('/home');
    installNavigationHistory();
    push('/team-matches/m1/record');
    expect(currentOriginUrl()).toBe('/home');

    replace('/league-matches/l1/fixtures/m1'); // 같은 화면의 다른 주소로 보내는 redirect

    expect(currentOriginUrl()).toBe('/home');
  });

  it('이 탭의 첫 화면으로 replace 해 돌아오면 그 화면이 원래 없던 origin 을 새로 만들지 않는다(자기 자신으로 돌아가는 고리 방지)', () => {
    freshTab(DETAIL);
    installNavigationHistory();
    push('/teams/a');
    expect(currentOriginUrl()).toBe(DETAIL);

    replace(DETAIL);

    expect(currentOriginUrl()).toBeNull();
  });
});

describe('만들기 흐름(/new)', () => {
  it('단계를 넘어가도 origin 은 흐름을 시작한 화면이고, 만든 항목으로 가도 마찬가지다 — 뒤로가기가 빈 마법사로 가지 않는다', () => {
    freshTab('/matches');
    installNavigationHistory();
    push('/matches/new/sport');
    expect(currentOriginUrl()).toBe('/matches');
    push('/matches/new/info');
    expect(currentOriginUrl()).toBe('/matches');
    push('/matches/new/place-time');

    push('/matches/m1'); // 만들기를 마치고 상세로

    expect(currentOriginUrl()).toBe('/matches');
  });

  it('흐름을 새 탭·공유 링크로 열었으면 만든 항목에도 origin 이 없다', () => {
    freshTab('/matches/new/info');
    installNavigationHistory();

    push('/matches/m1');

    expect(currentOriginUrl()).toBeNull();
  });
});

describe('이동·새로고침·새 탭', () => {
  it('뒤로 갔다 앞으로 와도 항목마다 자기 origin 을 기억한다', async () => {
    push(DETAIL);
    push('/teams/a');

    await popTo(() => window.history.back());
    expect(window.location.pathname).toBe(DETAIL);
    expect(currentOriginUrl()).toBe(LIST);

    await popTo(() => window.history.forward());
    expect(window.location.pathname).toBe('/teams/a');
    expect(currentOriginUrl()).toBe(DETAIL);
  });

  it('새로고침(문서만 새로 뜸)해도 origin 은 남는다', () => {
    push(DETAIL);

    __resetNavigationHistoryForTests();
    installNavigationHistory();

    expect(currentOriginUrl()).toBe(LIST);
  });

  it('새 탭이 sessionStorage 를 복제해 와도 origin 은 없다 — 기본 목적지로 간다(PC 에서 목록 카드를 새 탭으로 연 경우)', () => {
    push(DETAIL);
    const cloned = window.sessionStorage.getItem('teameet.v1.navHistory');
    expect(cloned).not.toBeNull();

    __resetNavigationHistoryForTests();
    window.history.replaceState(null, '', DETAIL); // 새 탭의 첫 항목 — history.state 없음, 복제된 거울만 있음
    installNavigationHistory();

    expect(currentOriginUrl()).toBeNull();
  });

  it('문서가 현재 항목을 대체하면(location.replace) 그 항목의 origin 을 이어받는다', () => {
    push(DETAIL);
    const stored = JSON.parse(window.sessionStorage.getItem('teameet.v1.navHistory') as string);
    stored.replacing = true;
    window.sessionStorage.setItem('teameet.v1.navHistory', JSON.stringify(stored));

    __resetNavigationHistoryForTests();
    window.history.replaceState(null, '', DETAIL); // 새 문서는 state 없이 뜬다
    installNavigationHistory();

    expect(currentOriginUrl()).toBe(LIST);
  });
});

describe('subscribeLocation', () => {
  it('이동할 때 구독자를 부르고(마이크로태스크), 같은 틱의 여러 이동은 한 번으로 모은다', async () => {
    let calls = 0;
    const unsubscribe = subscribeLocation(() => {
      calls += 1;
    });
    await Promise.resolve(); // 설치 직후 알림을 비운다
    calls = 0;

    push(DETAIL);
    push(`${DETAIL}?tab=bracket`);
    expect(calls).toBe(0); // Next 는 insertion effect 에서 push 한다 — 그 안에서 구독자를 부르면 안 된다
    await Promise.resolve();

    expect(calls).toBe(1);
    unsubscribe();
    push('/teams/a');
    await Promise.resolve();
    expect(calls).toBe(1);
  });
});
