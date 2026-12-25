import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FitTextLines, fitTextToLines } from './fit-text-lines';

/**
 * jsdom 은 레이아웃을 계산하지 않는다 — 한글 한 글자 폭을 글자 크기와 같다고 보고 줄 수·높이를 흉내 낸다.
 * 칸 폭(clientWidth)과 다른 줄 높이는 테스트마다 정한다. 크기를 고르는 식이 맞는지만 검증한다.
 */
const BASE_FONT_PX = 24;
const LINE_RATIO = 1.25;

function mockLayout(el: HTMLElement, { widthPx, siblingsPx }: { widthPx: number; siblingsPx: number }) {
  const fontPx = () => parseFloat(el.style.fontSize) || BASE_FONT_PX;
  const lines = () => Math.max(1, Math.ceil(((el.textContent ?? '').length * fontPx()) / widthPx));
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => widthPx });
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => lines() * fontPx() * LINE_RATIO });
  const sibling = el.nextElementSibling as HTMLElement | null;
  if (sibling) Object.defineProperty(sibling, 'offsetHeight', { configurable: true, get: () => siblingsPx });
  const original = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((target: Element) => {
    if (target === el) return { fontSize: `${fontPx()}px`, lineHeight: `${fontPx() * LINE_RATIO}px` } as unknown as CSSStyleDeclaration;
    return original(target);
  });
}

function setup(name: string, layout: { widthPx: number; siblingsPx: number }, maxBlockHeightPx = 72) {
  render(
    <div>
      <FitTextLines maxLines={2} maxBlockHeightPx={maxBlockHeightPx}>{name}</FitTextLines>
      <div>종목 · 지역</div>
    </div>,
  );
  const el = screen.getByText(name);
  mockLayout(el, layout);
  fitTextToLines(el, { minFontSizePx: 11, maxLines: 2, maxBlockHeightPx });
  return el;
}

describe('fitTextToLines', () => {
  afterEach(() => vi.restoreAllMocks());

  it('한 줄에 들어가는 이름은 크기를 건드리지 않는다', () => {
    const el = setup('수용 팀', { widthPx: 236, siblingsPx: 21 });
    expect(el.style.fontSize).toBe('');
    expect(el.style.getPropertyValue('-webkit-line-clamp')).toBe('2');
  });

  it('두 줄로 나뉘어도 묶음 높이가 로고 높이를 넘으면 글자 크기를 줄인다', () => {
    // 이름 두 줄(24px → 60px) + 다른 줄 21px = 81px > 72px
    const el = setup('가나다라마바사아자차카타파', { widthPx: 236, siblingsPx: 21 });
    const size = parseFloat(el.style.fontSize);
    expect(size).toBeLessThan(24);
    expect(size).toBeGreaterThanOrEqual(11);
    // 이름 높이 + 다른 줄 높이 ≤ 로고 높이
    expect(el.scrollHeight + 21).toBeLessThanOrEqual(72 + 0.5);
  });

  it('다른 줄이 높을수록 글자가 더 작아진다', () => {
    const noChips = setup('가나다라마바사아자차카타파하가나다라', { widthPx: 236, siblingsPx: 21 });
    const withChipsSize = (() => {
      document.body.innerHTML = '';
      return parseFloat(setup('가나다라마바사아자차카타파하가나다라', { widthPx: 236, siblingsPx: 42 }).style.fontSize);
    })();
    expect(withChipsSize).toBeLessThan(parseFloat(noChips.style.fontSize));
  });

  it('최소 크기로도 안 들어가면 최소 크기에서 두 줄 말줄임으로 둔다', () => {
    const el = setup('가'.repeat(60), { widthPx: 236, siblingsPx: 42 });
    expect(el.style.fontSize).toBe('11px');
    expect(el.style.getPropertyValue('-webkit-line-clamp')).toBe('2');
  });

  it('한 줄에 들어가는 이름은 다른 줄이 높아도 줄이지 않는다', () => {
    const el = setup('수용 팀', { widthPx: 236, siblingsPx: 60 });
    expect(el.style.fontSize).toBe('');
  });

  it('최소 크기에서도 높이가 모자라면 한 줄만 보이고 …로 자른다', () => {
    // 다른 줄 60px → 이름에 쓸 수 있는 높이 12px: 11px 두 줄(27.5px)도 한 줄(13.75px)도 안 들어가지만 한 줄은 남긴다.
    const el = setup('가'.repeat(60), { widthPx: 236, siblingsPx: 60 });
    expect(el.style.fontSize).toBe('11px');
    expect(el.style.getPropertyValue('-webkit-line-clamp')).toBe('1');
  });

  it('태그와 aria-hidden 을 넘기고 줄 수 제한 클래스를 붙인다', () => {
    const { container } = render(<FitTextLines as="h2" className="tm-team-profile-name" aria-hidden>팀</FitTextLines>);
    const el = container.querySelector('h2');
    expect(el).not.toBeNull();
    expect(el).toHaveClass('tm-fit-lines', 'tm-team-profile-name');
    expect(el).toHaveAttribute('aria-hidden', 'true');
  });
});
