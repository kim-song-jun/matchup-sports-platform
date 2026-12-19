import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScoreboardFullscreenGate, type ScoreboardFullscreenGateProps } from './scoreboard-fullscreen-gate';

afterEach(cleanup);

function renderGate(props: Partial<ScoreboardFullscreenGateProps> = {}) {
  const onEnter = vi.fn();
  const view = render(<ScoreboardFullscreenGate supported active={false} onEnter={onEnter} {...props} />);
  return { onEnter, ...view };
}

const enterButton = () => screen.queryByRole('button', { name: '전체 화면으로 보기' });
const gateRegion = () => screen.queryByRole('region', { name: 'TV 에 꽉 차게 띄울까요?' });

describe('ScoreboardFullscreenGate — 전체 화면을 지원하는 브라우저', () => {
  it('처음 열면 큰 버튼이 키보드 포커스를 받아 있어 Enter 한 번으로 누를 수 있다', () => {
    renderGate();

    expect(gateRegion()).toBeInTheDocument();
    expect(enterButton()).toHaveFocus();
    expect(screen.getByText('ESC 를 누르면 원래대로 돌아와요')).toBeInTheDocument();
  });

  it('큰 버튼을 누르면 전체 화면을 한 번 요청하고 안내가 걷힌다', () => {
    const { onEnter } = renderGate();

    fireEvent.click(enterButton()!);

    expect(onEnter).toHaveBeenCalledTimes(1);
    expect(gateRegion()).toBeNull();
  });

  it('브라우저가 전체 화면 요청을 거절해 켜지 않아도 안내는 다시 뜨지 않는다 — 눌러도 안 되는 화면을 가리지 않는다', () => {
    const { onEnter, rerender } = renderGate();
    fireEvent.click(enterButton()!);

    rerender(<ScoreboardFullscreenGate supported active={false} onEnter={onEnter} />);

    expect(gateRegion()).toBeNull();
  });

  it('「이대로 볼게요」 와 Escape 는 전체 화면을 요청하지 않고 안내만 걷는다', () => {
    const first = renderGate();
    fireEvent.click(screen.getByRole('button', { name: '이대로 볼게요' }));
    expect(first.onEnter).not.toHaveBeenCalled();
    expect(gateRegion()).toBeNull();
    first.unmount();

    const second = renderGate();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(second.onEnter).not.toHaveBeenCalled();
    expect(gateRegion()).toBeNull();
  });

  it('이미 전체 화면이면 뜨지 않고, ESC 로 전체 화면을 나와도 뜨지 않는다', () => {
    const onEnter = vi.fn();
    const { rerender } = render(<ScoreboardFullscreenGate supported active onEnter={onEnter} />);
    expect(gateRegion()).toBeNull();

    rerender(<ScoreboardFullscreenGate supported active={false} onEnter={onEnter} />);
    expect(gateRegion()).toBeNull();
  });

  it('머리 줄 버튼 같은 다른 길로 전체 화면에 들어갔다 나와도 다시 뜨지 않는다', () => {
    const onEnter = vi.fn();
    const { rerender } = render(<ScoreboardFullscreenGate supported active={false} onEnter={onEnter} />);
    expect(gateRegion()).toBeInTheDocument();

    rerender(<ScoreboardFullscreenGate supported active onEnter={onEnter} />);
    rerender(<ScoreboardFullscreenGate supported active={false} onEnter={onEnter} />);

    expect(gateRegion()).toBeNull();
  });
});

describe('ScoreboardFullscreenGate — 전체 화면 API 가 없는 브라우저(iOS Safari 등)', () => {
  it('눌러도 안 되는 버튼 대신 TV·PC 와 태블릿·폰에서 주소창을 없애는 법을 보인다', () => {
    renderGate({ supported: false });

    expect(enterButton()).toBeNull();
    expect(screen.getByRole('region', { name: '주소창 없이 크게 보려면' })).toBeInTheDocument();
    expect(screen.getByText(/F11/)).toBeInTheDocument();
    expect(screen.getByText(/홈 화면에 추가/)).toBeInTheDocument();
  });

  it('확인하면 걷히고, 전체 화면을 요청하지는 않는다', () => {
    const { onEnter } = renderGate({ supported: false });

    fireEvent.click(screen.getByRole('button', { name: '확인했어요' }));

    expect(screen.queryByRole('region')).toBeNull();
    expect(onEnter).not.toHaveBeenCalled();
  });

  it('확인 버튼이 키보드 포커스를 받아 있고 Escape 로도 닫힌다', () => {
    renderGate({ supported: false });
    expect(screen.getByRole('button', { name: '확인했어요' })).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('region')).toBeNull();
  });
});
