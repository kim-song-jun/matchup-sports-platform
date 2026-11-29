import { fireEvent, render, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Card, ErrorState, WeatherStrip } from './primitives';

describe('Card — aria-busy 는 실제로 DOM 에 닿아야 한다', () => {
  it('aria-busy 를 넘기면 렌더된 요소에 그대로 붙는다', () => {
    // JSX 는 하이픈이 든 속성명을 초과 프로퍼티 검사에서 면제한다. 그래서 Card 가
    // 이 prop 을 받지 않던 시절에도 `<Card aria-busy="true">` 가 tsc 를 통과했고,
    // 값은 조용히 버려졌다 — 홈 채팅 로딩 카드·대회 히어로 스켈레톤 두 곳이 그렇게
    // 로딩을 전혀 알리지 못하고 있었다. 타입이 못 잡는 자리라 테스트로 못박는다.
    const { container } = render(<Card aria-busy="true">내용</Card>);

    expect(container.querySelector('.tm-card')?.getAttribute('aria-busy')).toBe('true');
  });

  it('넘기지 않으면 속성 자체가 붙지 않는다', () => {
    // 항상 aria-busy="false" 를 달면 보조기기가 "로딩 아님"을 매번 읽어 소음이 된다.
    const { container } = render(<Card>내용</Card>);

    expect(container.querySelector('.tm-card')?.hasAttribute('aria-busy')).toBe(false);
  });
});

describe('ErrorState optional compact and pending retry contracts', () => {
  it('preserves the existing full error layout and retry action by default', () => {
    const onRetry = vi.fn();
    const { container } = render(<ErrorState message="실제 요청이 실패했어요" onRetry={onRetry} />);
    const alert = within(container).getByRole('alert');
    expect(alert).toHaveClass('tm-empty-state');
    expect(alert.querySelector('.tm-empty-icon')).toBeInTheDocument();
    const retry = within(alert).getByRole('button', { name: '다시 시도하기' });
    expect(retry).toBeEnabled();
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('uses compact token spacing without the page-sized empty-state layout when opted in', () => {
    const { container } = render(<ErrorState message="실제 요청이 실패했어요" compact />);
    const alert = within(container).getByRole('alert');
    expect(alert).toHaveTextContent('실제 요청이 실패했어요');
    expect(alert).not.toHaveClass('tm-empty-state');
    expect(alert).toHaveStyle({ padding: 'var(--spacing-4)' });
  });

  it('keeps the focused retry mounted and blocks duplicate actions while pending', () => {
    const onRetry = vi.fn();
    const { container, rerender } = render(<ErrorState message="실제 요청이 실패했어요" onRetry={onRetry} />);
    const retry = within(container).getByRole('button', { name: '다시 시도하기' });
    retry.focus();
    rerender(<ErrorState message="실제 요청이 실패했어요" onRetry={onRetry} retryPending />);
    expect(retry).toBeInTheDocument();
    expect(retry).toHaveFocus();
    expect(retry).toHaveAttribute('aria-disabled', 'true');
    expect(retry).toHaveTextContent('조회 중...');
    fireEvent.click(retry);
    expect(onRetry).not.toHaveBeenCalled();
    rerender(<ErrorState message="실제 요청이 실패했어요" onRetry={onRetry} />);
    expect(retry).toHaveFocus();
    expect(retry).toBeEnabled();
    expect(retry).not.toHaveAttribute('aria-disabled');
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

describe('WeatherStrip — 값이 없는 칸은 "정보 없음"으로 채우지 않고 뺀다', () => {
  it('값이 다 있으면 두 줄이고 상태 값은 둘째 줄 끝에 붙는다', () => {
    const { container } = render(<WeatherStrip city="서울 마포구" temp={20} cond="맑음" wind={2.5} feelsLike={18} status="현재 위치 기준" />);
    expect(container).toHaveTextContent('서울 마포구 20° · 맑음');
    expect(container.querySelector('.tm-text-micro')).toHaveTextContent('체감 18° · 바람 2.5m/s · 현재 위치 기준');
  });

  it('기온·바람이 없으면 `-°` 도 "정보 없음"도 그리지 않고 상태 문장 한 줄만 남는다', () => {
    const { container } = render(<WeatherStrip city="내 위치" temp="-" cond="위치가 꺼져 있어요" wind="-" />);

    expect(container.querySelector('.tm-weather-strip')).toHaveTextContent(/^위치가 꺼져 있어요$/);
    expect(container.querySelector('.tm-text-micro')).toBeNull();
  });

  it('있는 값만 보이고 없는 값은 말하지 않는다', () => {
    const { container } = render(<WeatherStrip city="서울" temp={20} cond="맑음" wind="-" />);

    expect(container.querySelector('.tm-text-micro')).toHaveTextContent(/^체감 20°$/);
  });
});

describe('WeatherStrip — ⓘ 로 펼치는 고지', () => {
  const notice = '버튼을 누르면 권한을 요청하고 좌표를 1회 전송해요.';

  it('notice 가 없으면 ⓘ 버튼이 없다', () => {
    const { container } = render(<WeatherStrip city="서울" temp={20} cond="맑음" wind={2} />);

    expect(within(container).queryByRole('button')).toBeNull();
  });

  it('notice 가 있으면 닫힌 채 시작하고, 누를 때마다 고지 문장이 열리고 닫힌다', () => {
    const { container } = render(<WeatherStrip city="내 위치" temp="-" cond="↻ 누르면 날씨가 떠요 · 좌표 1회 전송" wind="-" notice={notice} />);
    const info = within(container).getByRole('button', { name: '자세히 보기' });

    expect(info).toHaveAttribute('aria-expanded', 'false');
    expect(within(container).queryByText(notice)).toBeNull();

    fireEvent.click(info);
    expect(info).toHaveAttribute('aria-expanded', 'true');
    expect(within(container).getByText(notice)).toBeInTheDocument();
    expect(info).toHaveAttribute('aria-controls', within(container).getByText(notice).id);

    fireEvent.click(info);
    expect(info).toHaveAttribute('aria-expanded', 'false');
    expect(within(container).queryByText(notice)).toBeNull();
  });
});
