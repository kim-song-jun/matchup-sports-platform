/**
 * 첫 페인트의 카드 가림 — `<html>` 속성 조합마다 서버 HTML 의 카드가 보이는지를 실제 선택자로 판정한다.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(([, selector, body]) => ({ selector: selector.trim(), body }))
  .filter(({ selector }) => selector.includes('tm-list-hold'));
const applies = (element: Element, declaration: RegExp) =>
  rules.some(({ selector, body }) => declaration.test(body) && element.matches(selector));

const MEMBER = { 'data-v1-session': 'member', 'data-list-hold-start': '1' };

function page(state: string, attributes: Record<string, string>) {
  for (const [name, value] of Object.entries(attributes)) document.documentElement.setAttribute(name, value);
  document.body.innerHTML = `<div class="tm-list-hold" data-list-hold="${state}"><div class="tm-list-hold-content"></div><div class="tm-list-hold-layer"></div></div><a class="tm-load-more"></a>`;
  const content = document.querySelector('.tm-list-hold-content')!;
  const layer = document.querySelector('.tm-list-hold-layer')!;
  return {
    cardsHidden: applies(content, /visibility:\s*hidden/),
    skeletonShown: applies(layer, /display:\s*block/),
    loadMoreHidden: applies(document.querySelector('.tm-load-more')!, /visibility:\s*hidden/),
  };
}

afterEach(() => {
  for (const name of ['data-v1-session', 'data-list-hold-start', 'data-list-hold-released', 'data-list-region']) {
    document.documentElement.removeAttribute(name);
  }
  document.body.innerHTML = '';
});

describe('목록 카드 가림 CSS', () => {
  it.each([
    ['지역을 기억한 로그인 기기', 'auto', { ...MEMBER, 'data-list-region': 'ready' }, true],
    ['기억이 없는 로그인 기기', 'auto', MEMBER, true],
    ['지역 없음을 기억한 기기', 'auto', { ...MEMBER, 'data-list-region': 'none' }, false],
    ['비로그인', 'auto', { 'data-v1-session': 'guest', 'data-list-hold-start': '1', 'data-list-region': 'ready' }, false],
    ['3초가 지난 뒤', 'auto', { ...MEMBER, 'data-list-hold-released': '1' }, false],
    ['해제 시계가 안 걸린 문서', 'auto', { 'data-v1-session': 'member' }, false],
    ['스크립트가 없는 문서', 'auto', {} as Record<string, string>, false],
    ['React 가 가리는 중(화면 안 이동)', 'on', { ...MEMBER, 'data-list-hold-released': '1' }, true],
    ['React 가 푼 뒤', 'off', { ...MEMBER, 'data-list-region': 'ready' }, false],
  ])('%s', (_label, state, attributes, hidden) => {
    // 'on' 은 React 가 링크 대신 잠긴 버튼을 그린다.
    expect(page(state, attributes)).toEqual({ cardsHidden: hidden, skeletonShown: hidden, loadMoreHidden: hidden && state === 'auto' });
  });
});
