import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldConsoleDemo } from './field-console-demo';
import { TournamentOpsDemoEntry } from './demo-entry';
import { DemoReturnLink, rememberDemoReturnPath } from './demo-return-link';
import { __resetNavigationHistoryForTests, installNavigationHistory } from '@/lib/navigation-history';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { installMatchMedia } from '@/test/match-media';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => '/field-console-demo', useSearchParams: () => new URLSearchParams(), useRouter: () => router }));
const EXPIRED_NOTICE = /설정된 시간이 끝났어요/;

beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); router.push.mockClear(); router.replace.mockClear(); router.back.mockClear(); });

describe('필드 운영콘솔 안내와 체험', () => {
  it('경기 콘솔 연습과 기존 주요 기능 안내를 각각 연결한다', () => {
    render(<TournamentOpsDemoEntry />);
    expect(screen.getByText('로그인 없이 5분 연습해요. 실제 대회와는 상관없어요.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /경기 콘솔 연습하기/ })).toHaveAttribute('href', '/field-console-demo');
    expect(screen.getByRole('link', { name: /주요 기능 보기/ })).toHaveAttribute('href', '/tournament-ops-demo#demo-guide');
    for (const name of [/경기 콘솔 연습하기/, /주요 기능 보기/]) {
      const link = screen.getByRole('link', { name });
      expect(link).not.toHaveAttribute('target');
      link.addEventListener('click', event => event.preventDefault(), { once: true });
      fireEvent.click(link);
      expect(sessionStorage.getItem('teameet.demo.return-path')).toBe('/tournament-management');
    }
  });
  it.each(['/tournament-management', '/my/tournament-staff', '/admin/ops/tournaments'])('체험에서 원래 운영 화면 %s로 돌아간다', async (path) => {
    rememberDemoReturnPath(path);
    render(<DemoReturnLink />);
    expect(await screen.findByRole('link', { name: '대회 운영으로 돌아가기' })).toHaveAttribute('href', path);
  });
  it.each([
    'https://example.com', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '%2f%2fevil.example',
    '/admin/ops/tournaments/../../evil', '/admin/ops/tournaments?next=//evil.example',
    '/admin/ops/tournaments#x', '/my/tournament-staffx',
  ])('허용 경로와 정확히 일치하지 않는 %s는 저장과 복귀 모두 거부한다', (path) => {
    rememberDemoReturnPath(path);
    expect(sessionStorage.getItem('teameet.demo.return-path')).toBe('/tournament-management');
    sessionStorage.setItem('teameet.demo.return-path', path);
    render(<DemoReturnLink />);
    expect(screen.getByRole('link', { name: '대회 운영으로 돌아가기' })).toHaveAttribute('href', '/tournament-management');
  });
  it('실제 콘솔 위에서 5단계 안내를 보고 시작 전 체험으로 들어간다', async () => {
    const user = userEvent.setup();
    const network = vi.spyOn(globalThis, 'fetch');
    render(<FieldConsoleDemo />);
    expect(screen.getByRole('dialog')).toHaveAccessibleName('먼저 팀·점수·경기 시간을 확인해요');
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription('안내는 미리보기라 체험 기록은 안 바뀌어요.');
    expect(screen.getByText('콘솔 사용 안내 · 1/5')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '다음' }));
    expect(screen.getByRole('dialog')).toHaveAccessibleName('준비가 끝나면 ‘경기 시작’을 눌러요');
    await user.click(screen.getByRole('button', { name: '이전' }));
    expect(screen.getByText('콘솔 사용 안내 · 1/5')).toBeInTheDocument();
    // 단계마다 제목이 할 일을 말하므로 본문은 제목이 말하지 않는 사실만 남긴다 — 되돌리기 5초 안내는 그대로다.
    const bodies = [
      '확인 창에서 한 번 더 누르면 시간이 흘러요. 폰에서는 기록 버튼이 아래에 있어요.',
      '골·카드·파울은 선수를 고르면 바로 저장돼요. 잘못 눌렀으면 5초 안에 ‘되돌리기’를 눌러요.',
      '잘못된 기록은 여기서 취소해요.',
      '잠시 멈출 땐 시계 옆 일시 중지를 눌러요.',
    ];
    for (const body of bodies) {
      await user.click(screen.getByRole('button', { name: '다음' }));
      expect(screen.getByRole('dialog')).toHaveAccessibleDescription(body);
    }
    expect(screen.getByText('콘솔 사용 안내 · 5/5')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '직접 체험하기' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: '경기 콘솔 체험' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '경기 시작' })).toBeEnabled();
    expect(screen.getByLabelText(/스코어 블루 FC 0점, 오렌지 FS 0점/)).toBeInTheDocument();
    expect(network).not.toHaveBeenCalled();
  });
  it('시작·득점·중지·재개·전후반·종료를 실제 콘솔에서 처리하고 안내 재진입도 기록을 보존한다', async () => {
    const user = userEvent.setup();
    const network = vi.spyOn(globalThis, 'fetch');
    render(<FieldConsoleDemo />);
    await user.click(screen.getByRole('button', { name: '건너뛰기' }));
    async function command(label: string) {
      await user.click(screen.getByRole('button', { name: label }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: label }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    }
    await command('경기 시작');
    await user.click(screen.getByRole('button', { name: '골' }));
    const picker = await screen.findByRole('dialog');
    await user.click(within(picker).getByRole('button', { name: /김하늘/ }));
    // 기록은 확인 창 없이 바로 저장된다.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(/스코어 블루 FC 1점, 오렌지 FS 0점/)).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: '옐로카드' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /김하늘/ }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '교체' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /김하늘/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /윤겨울/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /교체 저장/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const history = screen.getByRole('heading', { name: /^최근 기록/ }).closest('section')!;
    expect(within(history).getByText(/옐로카드/)).toBeInTheDocument();
    expect(within(history).getByText(/윤겨울/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '체험 메뉴' }));
    await user.click(within(await screen.findByRole('dialog', { name: '체험 메뉴' })).getByRole('button', { name: '안내 다시 보기' }));
    expect(await screen.findByRole('dialog', { name: '먼저 팀·점수·경기 시간을 확인해요' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getByLabelText(/스코어 블루 FC 1점, 오렌지 FS 0점/)).toBeInTheDocument();
    // pause/resume run on single tap without a confirmation modal
    await user.click(screen.getByRole('button', { name: '일시 중지' }));
    await screen.findByRole('button', { name: '재개' });
    await user.click(screen.getByRole('button', { name: '재개' }));
    await screen.findByRole('button', { name: '일시 중지' });
    await command('전반 종료'); await command('후반 시작'); await command('후반 종료'); await command('경기 종료');
    expect(await screen.findByText(/샘플 경기를 종료했어요/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '골' })).not.toBeInTheDocument();
    expect(network).not.toHaveBeenCalled();
  }, 20000);
  it('샘플 경기는 실제 서버 연결을 표시하지 않는다', async () => {
    const user = userEvent.setup();
    render(<FieldConsoleDemo />);
    await user.click(screen.getByRole('button', { name: '건너뛰기' }));
    expect(screen.getByText('체험 중 · 서버 연결 없음')).toBeInTheDocument();
    expect(screen.queryByText('실시간 연결됨')).not.toBeInTheDocument();
  });
  // The core re-reads the game every 5 seconds once a period runs out. Here that read must stay on the sample source.
  it('기간이 끝나 상세를 다시 읽어도 실제 서버로 요청하지 않는다', async () => {
    vi.useFakeTimers();
    try {
      const network = vi.spyOn(globalThis, 'fetch');
      render(<FieldConsoleDemo />);
      fireEvent.click(screen.getByRole('button', { name: '건너뛰기' }));
      fireEvent.click(screen.getByRole('button', { name: '경기 시작' }));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '경기 시작' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.queryByText(EXPIRED_NOTICE)).not.toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(20 * 60_000 + 16_000); });
      expect(screen.getByText(EXPIRED_NOTICE)).toBeInTheDocument();
      expect(network).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('경기 콘솔 체험 머리 — 한 줄 머리와 접힌 안내', () => {
  let media: ReturnType<typeof installMatchMedia>;
  beforeEach(() => { media = installMatchMedia(390); });
  afterEach(() => {
    media.restore();
    __resetOverlayHistoryForTests();
    __resetNavigationHistoryForTests();
  });

  async function openConsole() {
    const user = userEvent.setup();
    render(<FieldConsoleDemo />);
    await user.click(screen.getByRole('button', { name: '건너뛰기' }));
    return user;
  }

  it('머리에는 홈 링크와 체험 배지와 ⋯ 메뉴 하나만 남고 나머지는 메뉴 안에 있다', async () => {
    const user = await openConsole();
    // 콘솔 본문에도 머리가 있어 체험 머리는 홈 링크에서 찾는다.
    const banner = screen.getByRole('link', { name: 'teameet' }).closest('header')!;
    expect(within(banner).getAllByRole('link').map((link) => link.textContent)).toEqual(['teameet']);
    expect(within(banner).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['체험 메뉴']);
    expect(within(banner).getByText('구장 담당자 콘솔 · 샘플 체험')).toBeInTheDocument();
    for (const name of ['대회 운영으로 돌아가기', '안내 다시 보기', '체험 초기화']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name })).not.toBeInTheDocument();
    }
    await user.click(within(banner).getByRole('button', { name: '체험 메뉴' }));
    const menu = await screen.findByRole('dialog', { name: '체험 메뉴' });
    expect(within(menu).getAllByRole('button').map((button) => button.textContent)).toEqual(
      expect.arrayContaining(['대회 운영으로 돌아가기', '안내 다시 보기', '체험 초기화']),
    );
  });

  it('데스크톱 폭에서는 같은 세 항목이 팝오버 메뉴로 열린다', async () => {
    media.setWidth(1440);
    const user = await openConsole();
    await user.click(screen.getByRole('button', { name: '체험 메뉴' }));
    const menu = await screen.findByRole('menu', { name: '체험 메뉴' });
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(
      ['대회 운영으로 돌아가기', '안내 다시 보기', '체험 초기화'],
    );
  });

  it('체험 안내문은 접혀 있다가 「체험 안내」를 누르면 펼쳐진다', async () => {
    const user = await openConsole();
    const notice = screen.getByText(/샘플 경기라 서버로 보내지 않아요/);
    const toggle = screen.getByRole('button', { name: '체험 안내' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(notice).not.toBeVisible();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(notice).toBeVisible();
    expect(notice).toHaveTextContent('새로고침하면 처음부터 다시 해요');
    await user.click(toggle);
    expect(notice).not.toBeVisible();
  });

  it('메뉴의 「체험 초기화」는 확인을 거쳐 샘플 기록을 지운다', async () => {
    const user = await openConsole();
    await user.click(screen.getByRole('button', { name: '경기 시작' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '경기 시작' }));
    await user.click(await screen.findByRole('button', { name: '골' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /김하늘/ }));
    await waitFor(() => expect(screen.getByLabelText(/스코어 블루 FC 1점, 오렌지 FS 0점/)).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: '체험 메뉴' }));
    await user.click(within(await screen.findByRole('dialog', { name: '체험 메뉴' })).getByRole('button', { name: '체험 초기화' }));
    const confirm = await screen.findByRole('dialog', { name: '샘플 경기를 초기화할까요?' });
    expect(screen.queryByRole('dialog', { name: '체험 메뉴' })).not.toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: '초기화' }));
    await waitFor(() => expect(screen.getByLabelText(/스코어 블루 FC 0점, 오렌지 FS 0점/)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '경기 시작' })).toBeEnabled();
  });

  // The return item must keep the back rule: a plain push would let a swipe-back land on the demo again.
  // The menu's own history entry has to be consumed first, or the first back only closes the menu.
  it('메뉴의 「대회 운영으로 돌아가기」는 직전 항목이 목적지면 뒤로가기로 간다', async () => {
    installNavigationHistory();
    window.history.pushState({}, '', '/tournament-management');
    window.history.pushState({}, '', '/field-console-demo');
    rememberDemoReturnPath('/tournament-management');
    const user = await openConsole();
    const order: string[] = [];
    const realBack = window.history.back.bind(window.history);
    vi.spyOn(window.history, 'back').mockImplementation(() => { order.push('menu-pop'); realBack(); });
    router.back.mockImplementationOnce(() => { order.push('go-back'); });
    await user.click(screen.getByRole('button', { name: '체험 메뉴' }));
    await user.click(within(await screen.findByRole('dialog', { name: '체험 메뉴' })).getByRole('button', { name: '대회 운영으로 돌아가기' }));
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    expect(order).toEqual(['menu-pop', 'go-back']);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('직전 항목이 목적지가 아니면 저장해 둔 운영 화면으로 replace 한다', async () => {
    installNavigationHistory();
    window.history.pushState({}, '', '/home');
    window.history.pushState({}, '', '/field-console-demo');
    rememberDemoReturnPath('/my/tournament-staff');
    const user = await openConsole();
    await user.click(screen.getByRole('button', { name: '체험 메뉴' }));
    await user.click(within(await screen.findByRole('dialog', { name: '체험 메뉴' })).getByRole('button', { name: '대회 운영으로 돌아가기' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/my/tournament-staff'));
    expect(router.back).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('데스크톱 팝오버에서도 같은 뒤로가기 규칙으로 돌아간다', async () => {
    media.setWidth(1440);
    installNavigationHistory();
    window.history.pushState({}, '', '/admin/ops/tournaments');
    window.history.pushState({}, '', '/field-console-demo');
    rememberDemoReturnPath('/admin/ops/tournaments');
    const user = await openConsole();
    await user.click(screen.getByRole('button', { name: '체험 메뉴' }));
    await user.click(within(await screen.findByRole('menu', { name: '체험 메뉴' })).getByRole('menuitem', { name: '대회 운영으로 돌아가기' }));
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe('DemoReturnLink — 스와이프 뒤로가 체험 화면으로 튀지 않는다', () => {
  it('복귀 링크는 push 하지 않고 뒤로가기 규칙(back 또는 replace)으로 이동한다', async () => {
    const { installNavigationHistory, __resetNavigationHistoryForTests } = await import('@/lib/navigation-history');
    __resetNavigationHistoryForTests();
    installNavigationHistory();
    window.history.pushState({}, '', '/tournament-management');
    window.history.pushState({}, '', '/field-console-demo');
    render(<DemoReturnLink />);

    const link = await screen.findByRole('link', { name: '대회 운영으로 돌아가기' });
    expect(link).toHaveAttribute('data-nav-back', 'true');
    expect(fireEvent.click(link)).toBe(false); // 기본 push(Link 이동)를 가로챘다
    __resetNavigationHistoryForTests();
  });
});
