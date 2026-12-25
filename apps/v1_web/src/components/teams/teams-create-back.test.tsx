/**
 * 팀 만들기 — 폰 뒤로가기(브라우저·하드웨어)는 이전 단계로 간다. 1단계에서만 나갈지 묻는다.
 * 실제 마법사 + 입력 보호 장치 + 실제 history 로 본다. 이 테스트가 잡는 버그: 2~4단계에서 뒤로가기가 곧바로
 * 「나갈까요?」를 띄우는 것, 반대로 1단계에서도 묻지 않고 입력을 잃는 것.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetNavigationHistoryForTests, installNavigationHistory } from '@/lib/navigation-history';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { currentPath, settleHistory } from '@/test/history-router';
import { TeamCreatePageClient } from './teams-form-client';

// 홈구장 칸은 장소 검색(React Query)을 쓴다 — 칸 자체는 team-home-place.test.tsx 가 검증한다.
vi.mock('./team-home-place-field', () => ({ TeamHomePlaceField: () => null }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/teams/new',
}));
vi.mock('@/hooks/use-v1-api', () => ({
  useV1CreateTeam: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useV1MasterRegions: () => ({
    data: [
      { id: 'region-seoul', name: '서울', parentId: null, level: 1 },
      { id: 'region-mapo', name: '마포구', parentId: 'region-seoul', level: 2 },
    ],
  }),
  useV1MasterSports: () => ({
    data: [
      { id: 'sport-soccer', code: 'soccer', name: '축구', levels: [] },
      { id: 'sport-futsal', code: 'futsal', name: '풋살', levels: [] },
    ],
    isPending: false,
  }),
  useV1Profile: () => ({ data: { regions: [] }, isPending: false }),
  useV1UploadImages: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useV1TeamNameAvailability: () => ({ data: undefined }),
}));

const FORM = '/teams/new';
const LEAVE_TITLE = '작성 중인 내용이 사라져요. 나갈까요?';
const nextRouterPop = vi.fn();

beforeEach(() => {
  __resetOverlayHistoryForTests();
  __resetNavigationHistoryForTests();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/teams');
  installNavigationHistory();
  window.history.pushState({}, '', FORM);
  window.addEventListener('popstate', nextRouterPop);
});
afterEach(() => {
  window.removeEventListener('popstate', nextRouterPop);
  __resetOverlayHistoryForTests();
  __resetNavigationHistoryForTests();
  vi.clearAllMocks();
});

const run = async (step: () => void, ticks = 8) => {
  await act(async () => {
    step();
    await settleHistory(ticks);
  });
};
const heading = () => screen.getByRole('heading', { level: 2 }).textContent;
const leaveDialog = () => screen.queryByRole('dialog', { name: LEAVE_TITLE });
const next = () => run(() => fireEvent.click(screen.getAllByRole('button', { name: '다음' })[0]));

async function walkToStep2() {
  await run(() => fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '새 풋살 팀' } }));
  await next();
  expect(heading()).toBe('종목과 팀 소개');
}

describe('팀 만들기 — 폰 뒤로가기', () => {
  it('2단계에서 뒤로가기는 묻지 않고 1단계로 간다 — 입력한 이름은 그대로다', async () => {
    render(<TeamCreatePageClient />);
    await walkToStep2();

    await run(() => window.history.back());

    expect(heading()).toBe('팀 기본 정보');
    expect((screen.getByLabelText('팀 이름') as HTMLInputElement).value).toBe('새 풋살 팀');
    expect(leaveDialog()).toBeNull();
    expect(currentPath()).toBe(FORM);
    expect(nextRouterPop).not.toHaveBeenCalled();
  });

  it('3단계에서 두 번 누르면 1단계이고, 1단계에서 한 번 더 눌러야 나갈지 묻는다', async () => {
    render(<TeamCreatePageClient />);
    await walkToStep2();
    await run(() => fireEvent.click(screen.getAllByRole('button', { name: '풋살' })[0]));
    await next();
    expect(heading()).toBe('활동 정보');

    await run(() => window.history.back());
    expect(heading()).toBe('종목과 팀 소개');
    await run(() => window.history.back());
    expect(heading()).toBe('팀 기본 정보');
    expect(leaveDialog()).toBeNull();

    await run(() => window.history.back());
    expect(leaveDialog()).toBeTruthy();
    expect(heading()).toBe('팀 기본 정보');
    expect(currentPath()).toBe(FORM);
  });

  it('1단계의 뒤로가기는 나가기를 고르면 그때 이전 화면으로 간다', async () => {
    render(<TeamCreatePageClient />);
    await run(() => fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '새 풋살 팀' } }));

    await run(() => window.history.back());
    expect(leaveDialog()).toBeTruthy();

    await run(() => fireEvent.click(screen.getByRole('button', { name: '나가기' })), 12);
    expect(currentPath()).toBe('/teams');
  });
});
