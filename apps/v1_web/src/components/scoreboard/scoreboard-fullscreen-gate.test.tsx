import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTopmostEscape } from '@/components/v1-ui/use-topmost-escape';
import { PORTRAIT_NARROW_QUERY, SCOREBOARD_TIMING } from './scoreboard-constants';
import { ScoreboardFrame } from './scoreboard-frame';
import { ScoreboardFullscreenGate, useFullscreenGate } from './scoreboard-fullscreen-gate';

const DISMISSED_KEY = 'teameet.scoreboard.fullscreenGate';

const TOURNAMENT = '강화 청년 풋살 대회';

function Harness({ supported = true, active = false, idle = false, onEnter }: { supported?: boolean; active?: boolean; idle?: boolean; onEnter: () => Promise<boolean> }) {
  const gate = useFullscreenGate({ supported, active, idle });
  return (
    <>
      <output data-testid="phase">{gate.phase}</output>
      <ScoreboardFullscreenGate gate={gate} title={TOURNAMENT} supported={supported} onEnter={onEnter} />
    </>
  );
}

const phase = () => screen.getByTestId('phase').textContent;
const dialog = () => screen.queryByRole('dialog');
const enterButton = () => screen.queryByRole('button', { name: '전체 화면으로 보기' });
const skipButton = () => screen.getByRole('button', { name: '전광판 바로 보기' });

/** 폰 세로 질의만 참으로 답하는 matchMedia 스텁 — 불가피한 브라우저 API 대역 */
function stubPortraitNarrow(matches: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: matches && query === PORTRAIT_NARROW_QUERY,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

function renderGate(props: Partial<Parameters<typeof Harness>[0]> = {}) {
  const onEnter = vi.fn(async () => true);
  const view = render(<Harness onEnter={onEnter} {...props} />);
  return { onEnter, ...view };
}

/** 모달 훅이 첫 컨트롤에 포커스를 주는 지연(60ms)까지 흘린다 */
function settle(ms = 60) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function stubScreen(width: number, height: number) {
  Object.defineProperty(window.screen, 'width', { configurable: true, value: width });
  Object.defineProperty(window.screen, 'height', { configurable: true, value: height });
}

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
  vi.useFakeTimers();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.matchMedia = originalMatchMedia;
  for (const name of ['width', 'height']) Reflect.deleteProperty(window.screen, name);
});

describe('ScoreboardFullscreenGate — 전체 화면을 지원하는 브라우저', () => {
  it('처음 열면 모달 대화상자로 뜨고, 큰 버튼이 키보드 포커스를 받아 Enter 한 번으로 누를 수 있다', () => {
    renderGate();
    settle();

    const modal = screen.getByRole('dialog', { name: 'TV 에 꽉 차게 띄울까요?' });
    expect(modal).toHaveAttribute('aria-modal', 'true');
    expect(enterButton()).toHaveFocus();
    expect(screen.getByText('Esc 를 누르면 원래대로 돌아와요')).toBeInTheDocument();
    expect(screen.getByText(`${TOURNAMENT} · 전광판 준비`)).toBeInTheDocument();
  });

  it('큰 버튼을 누르면 전체 화면을 한 번 요청하고, 켜지면 안내가 걷히며 같은 탭에서는 다시 안 뜬다는 표시가 남는다', async () => {
    const { onEnter } = renderGate();
    settle();

    await act(async () => {
      fireEvent.click(enterButton()!);
    });

    expect(onEnter).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(phase()).toBe('closed');
    expect(window.sessionStorage.getItem(DISMISSED_KEY)).toBe('1');
  });

  it('브라우저가 전체 화면을 거절하면 안내를 닫지 않고 방법을 알려 주며, 다시 눌러 볼 수 있다', async () => {
    const onEnter = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    renderGate({ onEnter });
    settle();

    await act(async () => {
      fireEvent.click(enterButton()!);
    });

    expect(dialog()).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('전체 화면을 열지 못했어요. F11 키나 브라우저 메뉴로 열어 주세요');
    expect(screen.getByText('아래 버튼을 한 번 눌러요')).toBeInTheDocument();
    expect(window.sessionStorage.getItem(DISMISSED_KEY)).toBeNull();

    await act(async () => {
      fireEvent.click(enterButton()!);
    });

    expect(onEnter).toHaveBeenCalledTimes(2);
    expect(dialog()).toBeNull();
  });

  it('「전광판 바로 보기」와 Esc 는 전체 화면을 요청하지 않고 안내만 걷으며, 다시 안 뜬다는 표시를 남긴다', () => {
    const first = renderGate();
    settle();
    fireEvent.click(skipButton());
    expect(first.onEnter).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(window.sessionStorage.getItem(DISMISSED_KEY)).toBe('1');
    first.unmount();

    window.sessionStorage.clear();
    const second = renderGate();
    settle();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(second.onEnter).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it('Tab 이 대화상자 밖으로 새지 않는다 — 마지막 컨트롤에서 Tab 하면 첫 컨트롤로 돌아간다', () => {
    renderGate();
    settle();
    expect(enterButton()).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab' });

    expect(skipButton()).toHaveFocus();
  });

  it('Esc 는 가장 위 겹침 하나만 닫는다 — 안내 위에 뜬 다른 겹침이 먼저 닫히고 안내는 남는다', () => {
    const closeMenu = vi.fn();
    function Menu() {
      useTopmostEscape({ open: true, onEscape: closeMenu });
      return null;
    }
    const onEnter = vi.fn(async () => true);
    const { rerender } = render(<Harness onEnter={onEnter} />);
    settle();
    rerender(
      <>
        <Harness onEnter={onEnter} />
        <Menu />
      </>,
    );

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(closeMenu).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeInTheDocument();
  });

  it('닫으면 안내가 뜨기 전에 포커스가 있던 곳으로 돌아간다', () => {
    function Opener() {
      const [shown, setShown] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setShown(true)}>
            열기
          </button>
          {shown ? <Harness onEnter={async () => true} /> : null}
        </>
      );
    }
    render(<Opener />);
    const opener = screen.getByRole('button', { name: '열기' });
    opener.focus();
    fireEvent.click(opener);
    settle();
    expect(enterButton()).toHaveFocus();

    fireEvent.click(skipButton());

    expect(dialog()).toBeNull();
    expect(opener).toHaveFocus();
  });
});

describe('ScoreboardFullscreenGate — 무인 TV 에서 점수를 가리지 않는다', () => {
  it('아무도 안 누르면 15초 뒤 안내가 접히고, 머리 줄 「전체 화면」 버튼이 보이도록 collapsed 로 남는다', () => {
    renderGate({ idle: true });
    settle();
    expect(dialog()).toBeInTheDocument();

    settle(SCOREBOARD_TIMING.fullscreenGateMs - 60 - 1);
    expect(dialog()).toBeInTheDocument();
    settle(1);

    expect(dialog()).toBeNull();
    expect(phase()).toBe('collapsed');
    expect(window.sessionStorage.getItem(DISMISSED_KEY)).toBe('1');
  });

  it('접힌 뒤 처음 사람 손길이 닿으면(idle 이 풀리면) 보통 상태로 돌아간다', () => {
    const { rerender, onEnter } = renderGate({ idle: true });
    settle(SCOREBOARD_TIMING.fullscreenGateMs);
    expect(phase()).toBe('collapsed');

    rerender(<Harness idle={false} onEnter={onEnter} />);

    expect(phase()).toBe('closed');
  });

  it('같은 탭에서 이미 닫은 적이 있으면(배포 감지 새로고침·재시작 뒤 재로드) 다시 뜨지 않는다', () => {
    window.sessionStorage.setItem(DISMISSED_KEY, '1');

    renderGate();
    settle();

    expect(dialog()).toBeNull();
    expect(phase()).toBe('closed');
  });

  it('저장소를 못 읽는 브라우저에서는 「해제 안 됨」으로 보고 안내를 띄우되 경고를 남긴다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });

    renderGate();
    settle();

    expect(dialog()).toBeInTheDocument();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('해제 표시를 읽지 못했어요'), expect.any(Error));
  });

  it('이미 전체 화면이면 뜨지 않고, ESC 로 나와도 다시 뜨지 않는다', () => {
    const onEnter = vi.fn(async () => true);
    const { rerender } = render(<Harness active onEnter={onEnter} />);
    settle();
    expect(dialog()).toBeNull();

    rerender(<Harness active={false} onEnter={onEnter} />);
    settle();

    expect(dialog()).toBeNull();
  });

  it('안내가 떠 있는 중에 머리 줄 버튼 같은 다른 길로 전체 화면에 들어가면 걷히고, 나와도 다시 뜨지 않는다', () => {
    const onEnter = vi.fn(async () => true);
    const { rerender } = render(<Harness onEnter={onEnter} />);
    settle();
    expect(dialog()).toBeInTheDocument();

    rerender(<Harness active onEnter={onEnter} />);
    rerender(<Harness active={false} onEnter={onEnter} />);

    expect(dialog()).toBeNull();
  });

  it('브라우저 전체 화면(display-mode: fullscreen)이면 뜨지 않는다', () => {
    window.matchMedia = ((query: string) => ({ matches: query === '(display-mode: fullscreen)', media: query })) as unknown as typeof window.matchMedia;

    renderGate();
    settle();

    expect(dialog()).toBeNull();
  });

  it('창이 화면과 같은 크기(F11·키오스크)면 뜨지 않고, 화면보다 작은 일반 창이면 뜬다', () => {
    stubScreen(window.innerWidth, window.innerHeight);
    const full = renderGate();
    settle();
    expect(dialog()).toBeNull();
    full.unmount();

    stubScreen(window.innerWidth + 400, window.innerHeight + 300);
    renderGate();
    settle();
    expect(dialog()).toBeInTheDocument();
  });
});

describe('ScoreboardFullscreenGate — TV 준비 화면', () => {
  const buttonNames = () => screen.getAllByRole('button').map((button) => button.textContent);

  it('TV·PC 에서는 단계 두 개를 번호와 함께 보이고, 버튼은 「전광판 바로 보기」 다음에 「전체 화면으로 보기」 순서다', () => {
    renderGate();
    settle();

    expect(dialog()).toHaveAttribute('data-narrow', 'false');
    expect(screen.getByRole('list').querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByRole('list')).toHaveTextContent('1아래 버튼을 한 번 눌러요');
    expect(screen.getByRole('list')).toHaveTextContent('2Esc 를 누르면 원래대로 돌아와요');
    expect(buttonNames()).toEqual(['전광판 바로 보기', '전체 화면으로 보기']);
  });

  it('폰 세로에서는 문구가 폰에 맞게 바뀌고(Esc 대신 뒤로 가기, 대회 이름 줄 생략) 큰 버튼이 먼저 온다', () => {
    stubPortraitNarrow(true);
    renderGate();
    settle();

    expect(screen.getByRole('dialog', { name: '화면에 꽉 차게 볼까요?' })).toHaveAttribute('data-narrow', 'true');
    expect(screen.getByText('뒤로 가기로 돌아와요')).toBeInTheDocument();
    expect(screen.queryByText(/Esc/)).toBeNull();
    expect(screen.getByText('전광판 준비')).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(TOURNAMENT))).toBeNull();
    expect(buttonNames()).toEqual(['전체 화면으로 보기', '전광판 바로 보기']);
    expect(enterButton()).toHaveFocus();
  });

  it('남은 시간은 글로 알려 주고(대화상자 설명), 막대는 스크린 리더에서 뺀다', () => {
    renderGate();
    settle();

    expect(dialog()).toHaveAccessibleDescription(`${SCOREBOARD_TIMING.fullscreenGateMs / 1000}초 뒤 전광판이 나와요`);
    const bar = dialog()!.querySelector('i')!;
    expect(bar.parentElement).toHaveAttribute('aria-hidden', 'true');
  });

  it('막대 길이는 안내를 접는 타이머와 같다 — 막대가 비는 그 순간에 안내가 걷힌다', () => {
    renderGate({ idle: true });
    settle();
    const bar = dialog()!.querySelector('i')!;
    const barMs = Number.parseInt(bar.style.getPropertyValue('--sb-gate-ms'), 10);
    expect(bar.style.getPropertyValue('--sb-gate-ms')).toBe(`${barMs}ms`);
    expect(Number(bar.style.getPropertyValue('--sb-gate-steps'))).toBe(barMs / 1000);

    settle(barMs - 60 - 1);
    expect(dialog()).toBeInTheDocument();
    settle(1);

    expect(dialog()).toBeNull();
  });

  it('전체 화면을 못 쓰는 브라우저의 안내도 같은 준비 화면에서 남은 시간과 함께 보인다', () => {
    renderGate({ supported: false });
    settle();

    expect(dialog()).toHaveAccessibleDescription(`${SCOREBOARD_TIMING.fullscreenGateMs / 1000}초 뒤 전광판이 나와요`);
    expect(screen.getByRole('list').querySelectorAll('li')).toHaveLength(2);
  });
});

describe('ScoreboardFullscreenGate — 전체 화면 API 가 없는 브라우저(iOS Safari 등)', () => {
  it('눌러도 안 되는 버튼 대신 주소창을 없애는 법을 보이고, 확인 버튼이 포커스를 받는다', () => {
    renderGate({ supported: false });
    settle();

    expect(enterButton()).toBeNull();
    expect(screen.getByRole('dialog', { name: '주소창 없이 크게 보려면' })).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText(/F11 키를 눌러/)).toBeInTheDocument();
    expect(screen.getByText(/홈 화면에 추가/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '확인했어요' })).toHaveFocus();
  });

  it('확인하면 걷히고 전체 화면을 요청하지 않으며, 아무도 안 눌러도 15초 뒤 걷힌다', () => {
    const first = renderGate({ supported: false });
    settle();
    fireEvent.click(screen.getByRole('button', { name: '확인했어요' }));
    expect(dialog()).toBeNull();
    expect(first.onEnter).not.toHaveBeenCalled();
    first.unmount();

    window.sessionStorage.clear();
    renderGate({ supported: false });
    settle(SCOREBOARD_TIMING.fullscreenGateMs);
    expect(dialog()).toBeNull();
    expect(phase()).toBe('closed');
  });
});

describe('ScoreboardFullscreenGate — 플랫폼별 단축키 안내', () => {
  it('맥에서는 F11 이 아니라 Ctrl+⌘+F 로 안내한다(거절 안내와 API 없는 브라우저 안내 모두)', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const refuse = renderGate({ onEnter: vi.fn(async () => false) });
    settle();
    await act(async () => {
      fireEvent.click(enterButton()!);
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Ctrl+⌘+F나 브라우저 메뉴로 열어 주세요');
    expect(screen.getByRole('alert')).not.toHaveTextContent('F11');
    refuse.unmount();

    window.sessionStorage.clear();
    renderGate({ supported: false });
    settle();
    expect(screen.getByText('TV·PC 브라우저: Ctrl+⌘+F를 눌러 전체 화면을 켜요')).toBeInTheDocument();
  });
});

describe('서버 HTML', () => {
  it('전광판 틀의 서버 HTML 에는 안내가 없다 — 마운트 뒤에만 뜬다', () => {
    const html = renderToString(
      <ScoreboardFrame title="강화 청년 풋살 대회" place={null} nowMs={0} footerNote={null} offline={false} lastSuccessAtMs={null} idle={false} zone={null} banner={null}>
        {null}
      </ScoreboardFrame>,
    );

    expect(html).toContain('강화 청년 풋살 대회');
    expect(html).not.toContain('TV 에 꽉 차게 띄울까요?');
    expect(html).not.toContain('주소창 없이 크게 보려면');
    expect(html).not.toContain('role="dialog"');
  });
});
