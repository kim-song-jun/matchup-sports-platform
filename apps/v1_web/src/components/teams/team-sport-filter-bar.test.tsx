import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TeamSportFilterBar } from './team-sport-filter-bar';

/** jsdom 은 배치를 계산하지 않아, 검색창 높이 60px 아래에 붙는 화면의 좌표를 직접 준다. */
function renderAt({ barTop, originTop }: { barTop: number; originTop: number }) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const top = this.classList.contains('tm-team-filter-bar') ? barTop : this.getAttribute('aria-hidden') === 'true' ? originTop : 0;
    return { top } as DOMRect;
  });
  const view = render(
    <main className="tm-scroll-area">
      <style>{'.tm-team-filter-bar { position: sticky; top: 60px; }'}</style>
      <TeamSportFilterBar><a href="#futsal" onClick={(event) => event.preventDefault()}>풋살</a></TeamSportFilterBar>
    </main>,
  );
  const area = view.container.querySelector('main')!;
  area.scrollTop = 900;
  fireEvent.scroll(area);
  return { area, bar: view.container.querySelector('.tm-team-filter-bar')! };
}

afterEach(() => vi.restoreAllMocks());

describe('TeamSportFilterBar', () => {
  it('검색창 아래에 붙은 채로 종목을 누르면 필터가 붙기 시작한 위치로 올린다', () => {
    const { area, bar } = renderAt({ barTop: 60, originTop: -500 });
    expect(bar).toHaveAttribute('data-stuck', 'true');

    fireEvent.click(screen.getByRole('link', { name: '풋살' }));
    expect(area.scrollTop).toBe(342);
  });

  it('아직 붙지 않았으면 스크롤 위치를 그대로 둔다', () => {
    const { area, bar } = renderAt({ barTop: 300, originTop: 300 });
    expect(bar).toHaveAttribute('data-stuck', 'false');

    fireEvent.click(screen.getByRole('link', { name: '풋살' }));
    expect(area.scrollTop).toBe(900);
  });
});
