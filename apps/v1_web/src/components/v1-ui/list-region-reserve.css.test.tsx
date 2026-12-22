/**
 * 첫 화면의 안내 줄 자리 — 속성 값에 맞는 한 모양만 보이고, 실제 줄과 같은 클래스라 높이가 같다.
 */
import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ListRegionNotice } from './list-region-notice';

const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(([, selector, body]) => ({ selector: selector.trim(), body: body.split(';').map((line) => line.trim()).filter(Boolean) }))
  .filter(({ selector }) => /tm-list-region-reserve|data-list-region/.test(selector));

const classesWithoutReserve = (element: Element) => [...element.classList].filter((name) => !name.startsWith('tm-list-region-reserve'));
const shape = (element: Element) => [element.tagName, classesWithoutReserve(element), [...element.children].map((child) => [child.classList.value])];

describe('내 지역 안내 줄 자리', () => {
  it('속성이 없으면 안 보이고, ready 는 글 줄만, none 은 링크 줄만 보인다', () => {
    expect(rules).toEqual([
      { selector: '.tm-list-region-reserve', body: ['display: none', 'visibility: hidden'] },
      { selector: 'html[data-list-region="ready"] .tm-list-region-reserve-text', body: ['display: block'] },
      { selector: 'html[data-list-region="none"] .tm-list-region-reserve-link', body: ['display: flex'] },
    ]);
  });

  it.each([
    ['text', { text: '내 활동 지역(서울)의 팀을 먼저 보여 줘요' }],
    ['link', { text: '내 주변 팀을 보려면?', link: { label: '내 지역 설정하기', href: '/my/settings/location' } }],
  ])('%s 자리는 실제 줄과 같은 태그·클래스라 높이가 같다', (kind, notice) => {
    const real = render(<ListRegionNotice notice={notice} />).container.firstElementChild!;
    const reserve = render(<ListRegionNotice notice="reserve" />).container.querySelector(`.tm-list-region-reserve-${kind}`)!;

    const [tag, classes, children] = shape(real);
    expect(shape(reserve)).toEqual([tag, classes, children]);
    expect(reserve.getAttribute('aria-hidden')).toBe('true');
    expect(reserve.querySelector('a, button, [tabindex]')).toBeNull();
  });
});
