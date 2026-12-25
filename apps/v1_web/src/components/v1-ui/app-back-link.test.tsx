import { act, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetNavigationHistoryForTests, installNavigationHistory } from '@/lib/navigation-history';
import { enterFrom, openColdTab } from '@/test/back-origin';
import { AppBackLink } from './app-back-link';

const navigation = vi.hoisted(() => ({
  router: { back: vi.fn(), replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
}));

beforeEach(() => {
  openColdTab('/home');
  Object.values(navigation.router).forEach((fn) => fn.mockReset());
});
afterEach(() => __resetNavigationHistoryForTests());

const backLink = () => screen.getByRole('link', { name: '뒤로가기' });

describe('AppBackLink 목적지', () => {
  it.each([
    ['들어온 화면', '/my/reviews'],
    ['알림 화면', '/notifications'],
    ['필터가 걸린 목록', '/tournaments?kind=tournament&sport=futsal'],
  ])('%s 으로 간다', (_label, origin) => {
    enterFrom(origin, '/teams/1');
    render(<AppBackLink fallbackHref="/teams">뒤로</AppBackLink>);

    expect(backLink()).toHaveAttribute('href', origin);
  });

  it('들어온 화면이 없으면(새 탭·공유 링크·검색 결과) 화면이 정한 기본 목적지로 간다', () => {
    openColdTab('/teams/1');
    render(<AppBackLink fallbackHref="/teams">뒤로</AppBackLink>);

    expect(backLink()).toHaveAttribute('href', '/teams');
  });

  it('로그인 화면에서 들어왔어도 로그인으로 돌려보내지 않는다', () => {
    enterFrom('/login?redirect=%2Fteams%2F1', '/teams/1');
    render(<AppBackLink fallbackHref="/teams">뒤로</AppBackLink>);

    expect(backLink()).toHaveAttribute('href', '/teams');
  });

  it('상세에서 팀으로 갔다가 뒤로 가면 상세로 돌아온다 — 바로 앞 항목이라 새 항목 없이 back 한다', () => {
    enterFrom('/tournaments?kind=tournament', '/tournaments/t1');
    window.history.pushState({}, '', '/teams/a');
    render(<AppBackLink fallbackHref="/teams">뒤로</AppBackLink>);

    expect(backLink()).toHaveAttribute('href', '/tournaments/t1');
    fireEvent.click(backLink());

    expect(navigation.router.back).toHaveBeenCalledTimes(1);
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });

  it('필터 목록의 카드를 새 탭으로 열면(탭 기록이 복제돼 와도) 들어온 곳이 없어 기본 목적지로 간다', () => {
    enterFrom('/tournaments?kind=tournament&sport=futsal', '/tournaments/t1');
    __resetNavigationHistoryForTests(); // 새 탭의 새 문서 — sessionStorage 는 복제돼 있고 history.state 는 없다
    window.history.replaceState(null, '', '/tournaments/t1');
    render(<AppBackLink fallbackHref="/tournaments">뒤로</AppBackLink>);

    expect(backLink()).toHaveAttribute('href', '/tournaments');
  });

  it('서버가 그리는 HTML 은 누구에게나 기본 목적지다 — 들어온 화면은 hydration 뒤에 정해진다', () => {
    enterFrom('/my/reviews', '/teams/1');

    expect(renderToString(<AppBackLink fallbackHref="/teams">뒤로</AppBackLink>)).toContain('href="/teams"');
  });

  it('화면을 옮기면 새 화면의 들어온 곳으로 바뀐다(셸의 뒤로가기는 화면이 바뀌어도 마운트된 채다)', async () => {
    enterFrom('/home', '/teams/1');
    render(<AppBackLink fallbackHref="/teams">뒤로</AppBackLink>);
    expect(backLink()).toHaveAttribute('href', '/home');

    await act(async () => {
      window.history.pushState({}, '', '/users/u1');
      await Promise.resolve();
    });

    expect(backLink()).toHaveAttribute('href', '/teams/1');
  });
});

// 헤더 뒤로가기가 push 로 쌓이면 [home, detail, home] 이 되어 하드웨어 뒤로가 detail 로 튄다(핑퐁).
describe('AppBackLink 클릭 — 핑퐁 없는 뒤로가기', () => {
  it('목적지가 바로 앞 앱 항목이면 router.back() — 새 항목을 만들지 않고 스크롤도 복원된다', () => {
    enterFrom('/home', '/teams/1');
    render(<AppBackLink fallbackHref="/teams">뒤로</AppBackLink>);

    const notPrevented = fireEvent.click(backLink());

    expect(notPrevented).toBe(false);
    expect(navigation.router.back).toHaveBeenCalledTimes(1);
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });

  it('연타해도 뒤로는 한 번만 — 앞 back 의 pop 이 오기 전의 클릭은 무시한다', () => {
    enterFrom('/teams', '/teams/1');
    render(<AppBackLink fallbackHref="/teams">뒤로</AppBackLink>);

    const link = backLink();
    fireEvent.click(link);
    fireEvent.click(link);

    expect(navigation.router.back).toHaveBeenCalledTimes(1);
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });

  it('같은 화면에서 탭만 옮겼어도 들어온 곳으로 가고, 바로 앞 항목이 아니라 replace 다 — 앞으로 중복 항목을 남기지 않는다', () => {
    enterFrom('/tournaments', '/tournaments/t1?tab=info');
    window.history.pushState({}, '', '/tournaments/t1?tab=bracket');
    render(<AppBackLink fallbackHref="/teams">뒤로</AppBackLink>);

    fireEvent.click(backLink());

    expect(navigation.router.replace).toHaveBeenCalledWith('/tournaments');
    expect(navigation.router.back).not.toHaveBeenCalled();
  });

  it('앱 안 이전 항목이 없는 첫 화면(콜드스타트)도 replace — 앱 밖으로 back 하지 않는다', () => {
    installNavigationHistory();
    render(<AppBackLink fallbackHref="/teams">뒤로</AppBackLink>);

    fireEvent.click(backLink());

    expect(navigation.router.replace).toHaveBeenCalledWith('/teams');
    expect(navigation.router.back).not.toHaveBeenCalled();
  });

  it.each([['metaKey'], ['ctrlKey'], ['shiftKey'], ['altKey']])('%s 클릭은 가로채지 않는다(새 탭·새 창 열기)', (key) => {
    enterFrom('/home', '/teams/1');
    render(<AppBackLink fallbackHref="/teams">뒤로</AppBackLink>);

    // React 핸들러(루트 컨테이너) 뒤에 도는 document 리스너에서 기본 동작이 살아 있는지 본다.
    // jsdom 은 앵커 이동을 구현하지 않으므로 확인한 뒤 막는다.
    let preventedByApp: boolean | null = null;
    const observe = (event: MouseEvent) => {
      preventedByApp = event.defaultPrevented;
      event.preventDefault();
    };
    document.addEventListener('click', observe);
    fireEvent.click(backLink(), { [key]: true });
    document.removeEventListener('click', observe);

    expect(preventedByApp).toBe(false);
    expect(navigation.router.back).not.toHaveBeenCalled();
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });
});

describe('AppBackLink label — 보이는 글자와 접근 가능한 이름을 맞춘다', () => {
  it('label 을 주면 aria-label 이 그 값이고, 직전 항목이면 push 없이 back 한다', () => {
    enterFrom('/my', '/tournament-management');
    render(<AppBackLink fallbackHref="/my" label="마이페이지로">마이페이지로</AppBackLink>);

    fireEvent.click(screen.getByRole('link', { name: '마이페이지로' }));

    expect(navigation.router.back).toHaveBeenCalledTimes(1);
    expect(navigation.router.push).not.toHaveBeenCalled();
  });
});
