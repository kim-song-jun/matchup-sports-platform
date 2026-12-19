import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MetricsLineChart, type LineSeries } from './metrics-line-chart';

const TITLES = ['12월 14일 (월)', '12월 15일 (화)', '12월 16일 (수)', '12월 17일 (목)', '12월 18일 (금)'];
const LABELS = ['12/14', '12/15', '12/16', '12/17', '12/18'];

function chart(series: LineSeries[], extra: Partial<React.ComponentProps<typeof MetricsLineChart>> = {}) {
  return render(
    <MetricsLineChart
      title="테스트 차트"
      series={series}
      xLabels={LABELS}
      pointTitles={TITLES}
      formatValue={(value) => `${value}명`}
      {...extra}
    />,
  );
}

const one = (values: Array<number | null>): LineSeries[] => [{ key: 'a', label: '활성', tone: 'blue', values }];

describe('MetricsLineChart 기록 없음 처리', () => {
  it('값이 이어지면 선 하나로 그린다', () => {
    const { container } = chart(one([1, 2, 3, 4, 5]));
    expect(container.querySelectorAll('svg path')).toHaveLength(1);
  });

  it('기록 없음(null)에서 선을 끊는다 — 없는 날을 이어 그리거나 0 으로 내리지 않는다', () => {
    const { container } = chart(one([1, 2, null, 4, 5]));
    expect(container.querySelectorAll('svg path')).toHaveLength(2);
  });

  it('혼자 떨어진 값은 선 대신 점으로 남는다(사라지지 않는다)', () => {
    const { container } = chart(one([1, null, 3, null, 5]));
    expect(container.querySelectorAll('svg path')).toHaveLength(0);
    // 떨어진 점 3개 + 마지막 값의 끝 점 1개.
    expect(container.querySelectorAll('svg circle')).toHaveLength(4);
  });

  it('값이 하나도 없으면 차트 대신 기록 없음을 알린다', () => {
    const { container } = chart(one([null, null, null, null, null]));
    expect(screen.getByText('이 기간에는 기록이 없어요')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });
});

describe('MetricsLineChart 범례·라벨', () => {
  it('계열이 둘 이상이면 이름이 적힌 범례를 둔다', () => {
    chart([
      { key: 'a', label: '매치', tone: 'blue', values: [1, 2, 3, 4, 5] },
      { key: 'b', label: '팀매치', tone: 'orange', values: [2, 3, 4, 5, 6] },
    ]);
    const legend = screen.getByRole('list', { name: '범례' });
    expect(within(legend).getByText('매치')).toBeInTheDocument();
    expect(within(legend).getByText('팀매치')).toBeInTheDocument();
  });

  it('계열이 하나면 범례를 두지 않는다', () => {
    chart(one([1, 2, 3, 4, 5]));
    expect(screen.queryByRole('list', { name: '범례' })).toBeNull();
  });

  it('가까운 끝 라벨은 밀어내지 않고 하나만 남긴다(값은 툴팁이 갖고 있다)', () => {
    const { container } = chart([
      { key: 'a', label: '매치', tone: 'blue', values: [10, 10, 10, 10, 90] },
      { key: 'b', label: '팀매치', tone: 'orange', values: [10, 10, 10, 10, 91] },
    ]);
    const endTexts = Array.from(container.querySelectorAll('svg text')).map((node) => node.textContent);
    expect(endTexts.filter((text) => text === '90' || text === '91')).toHaveLength(1);
  });

  it('충분히 떨어진 끝 라벨은 모두 남긴다', () => {
    const { container } = chart([
      { key: 'a', label: '매치', tone: 'blue', values: [10, 10, 10, 10, 90] },
      { key: 'b', label: '팀매치', tone: 'orange', values: [10, 10, 10, 10, 20] },
    ]);
    const endTexts = Array.from(container.querySelectorAll('svg text')).map((node) => node.textContent);
    expect(endTexts).toContain('90');
    expect(endTexts).toContain('20');
  });

  it('스크린리더용 요약에 가장 높은 날과 가장 최근 값이 들어간다', () => {
    chart(one([10, 50, 20, 30, 40]));
    const svg = screen.getByRole('img');
    expect(svg).toHaveAttribute(
      'aria-label',
      '테스트 차트. 활성: 가장 높은 날 12월 15일 (화) 50명, 가장 최근 12월 18일 (금) 40명',
    );
  });
});

describe('MetricsLineChart 값 읽기', () => {
  it('키보드 화살표로 날짜를 옮기면 그날 값을 툴팁과 읽어 주는 영역에 보여 준다', () => {
    chart(one([10, 50, null, 30, 40]));
    const group = screen.getByRole('group', { name: /테스트 차트/ });
    fireEvent.focus(group);
    fireEvent.keyDown(group, { key: 'ArrowRight' }); // 첫 칸
    expect(screen.getAllByText('12월 14일 (월)').length).toBeGreaterThan(0);
    expect(screen.getByText('10명')).toBeInTheDocument();
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    fireEvent.keyDown(group, { key: 'ArrowRight' }); // 기록 없는 날
    expect(screen.getByText('기록 없음')).toBeInTheDocument();
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('12월 16일 (수). 활성 기록 없음');
  });

  it('Escape 는 툴팁을 닫고, 끝을 넘어 이동하지 않는다', () => {
    chart(one([10, 50, 20, 30, 40]));
    const group = screen.getByRole('group', { name: /테스트 차트/ });
    fireEvent.focus(group);
    fireEvent.keyDown(group, { key: 'End' });
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    expect(screen.getByText('40명')).toBeInTheDocument();
    fireEvent.keyDown(group, { key: 'Escape' });
    expect(screen.queryByText('40명')).toBeNull();
  });

  it('마우스를 올리면 가장 가까운 날의 값이 뜨고, 벗어나면 사라진다', () => {
    const { container } = chart(one([10, 50, 20, 30, 40]));
    const overlay = container.querySelector('svg rect') as SVGRectElement;
    // jsdom 의 PointerEvent 는 좌표를 싣지 못해 MouseEvent 에 pointerType 만 얹어 보낸다.
    const pointer = (type: string, init: MouseEventInit) =>
      fireEvent(overlay, Object.assign(new MouseEvent(type, { bubbles: true, ...init }), { pointerType: 'mouse' }));
    // 기본 폭 640: 그림 영역은 x 44~584 이고 칸은 5 개라, 584 는 마지막 칸이고 44 는 첫 칸이다.
    pointer('pointermove', { clientX: 584 });
    expect(screen.getByText('40명')).toBeInTheDocument();
    pointer('pointermove', { clientX: 44 });
    expect(screen.getByText('10명')).toBeInTheDocument();
    expect(screen.queryByText('40명')).toBeNull();
    pointer('pointerout', { relatedTarget: document.body });
    expect(screen.queryByText('10명')).toBeNull();
  });

  it('터치로 연 툴팁이 남은 채 기간이 짧아져 그 칸이 없어지면 툴팁을 닫는다', () => {
    const { container, rerender } = chart(one([10, 50, 20, 30, 40]));
    const overlay = container.querySelector('svg rect') as SVGRectElement;
    fireEvent(overlay, Object.assign(new MouseEvent('pointerdown', { bubbles: true, clientX: 584 }), { pointerType: 'touch' }));
    expect(screen.getByText('40명')).toBeInTheDocument();
    // 터치는 손을 떼도(pointerleave) 툴팁을 닫지 않는다.
    fireEvent(overlay, Object.assign(new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body }), { pointerType: 'touch' }));
    expect(screen.getByText('40명')).toBeInTheDocument();

    rerender(
      <MetricsLineChart
        title="테스트 차트"
        series={one([10, 50, 20])}
        xLabels={LABELS.slice(0, 3)}
        pointTitles={TITLES.slice(0, 3)}
        formatValue={(value) => `${value}명`}
      />,
    );
    expect(screen.queryByText(/undefined/)).toBeNull();
    expect(screen.queryByText('12월 18일 (금)')).toBeNull();
    expect(screen.queryByText('40명')).toBeNull();
  });
});
