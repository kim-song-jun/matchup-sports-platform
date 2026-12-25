import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

/**
 * 폼 요소(button·input·textarea·select·option)의 글자 리셋은 캐스케이드 레이어 안에 있어야 한다.
 *
 * 레이어 밖 규칙은 `@layer utilities` 의 Tailwind 유틸리티를 명시도와 무관하게 늘 이긴다. 그래서
 * `button { font: inherit }` 이 레이어 밖에 있으면 버튼·입력칸에 단 `text-*`·`font-*`·`leading-*` 가
 * 죽고 부모 글자를 물려받는다(결과 상세 「기록 고치기」: 클래스 12px/600 → 실제 16px/400).
 * 클래스로 감싼 컴포넌트 규칙(`.tm-x button`)은 대상이 아니다.
 */
const SRC = resolve(process.cwd(), 'src');

function globalCssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return globalCssFiles(path);
    return entry.name.endsWith('.css') && !entry.name.endsWith('.module.css') ? [path] : [];
  });
}

const FORM_ELEMENT = /^(button|input|textarea|select|option)(\[[^\]]*\]|::?[\w-]+(\([^)]*\))?)*$/;
const FONT_PROP = /^(font|font-size|font-weight|font-family|font-style|font-stretch|font-variant(-[\w-]+)?|line-height)$/;

/** 레이어 밖에서 폼 요소 타입 셀렉터에 글자 속성을 거는 규칙의 셀렉터 목록. */
function unlayeredFormFontRules(css: string): string[] {
  const offenders: string[] = [];
  postcss.parse(css).walkRules((rule) => {
    for (let node = rule.parent as postcss.Node | undefined; node; node = node.parent as postcss.Node | undefined) {
      if (node.type === 'atrule' && (node as postcss.AtRule).name === 'layer') return;
    }
    const targetsFormElement = rule.selectors.some((selector) => FORM_ELEMENT.test(selector.trim()));
    const setsFont = rule.nodes.some((node) => node.type === 'decl' && FONT_PROP.test(node.prop));
    if (targetsFormElement && setsFont) offenders.push(rule.selector.replace(/\s+/g, ' '));
  });
  return offenders;
}

describe('폼 요소 글자 리셋은 레이어 안에 있다', () => {
  it('전역 CSS 어디에도 레이어 밖 폼 요소 글자 규칙이 없다', () => {
    const offenders = globalCssFiles(SRC).flatMap((file) =>
      unlayeredFormFontRules(readFileSync(file, 'utf8')).map((selector) => `${file.slice(SRC.length + 1)}: ${selector}`),
    );

    expect(
      offenders,
      '레이어 밖 폼 요소 글자 규칙은 버튼·입력칸에 단 text-·font-·leading- 유틸리티를 늘 이깁니다. @layer base 안으로 옮기세요.',
    ).toEqual([]);
  });

  it('검사기가 실제로 잡는다 — 레이어 밖과 @media 안의 규칙', () => {
    const violating = [
      'button,\ninput { font: inherit; }',
      '@media (max-width: 600px) { select { font-size: 14px; } }',
      'textarea:focus-visible { line-height: 1.2; }',
      '@layer base { option { font: inherit; } }',
    ].join('\n');

    expect(unlayeredFormFontRules(violating)).toEqual(['button, input', 'select', 'textarea:focus-visible']);
  });

  it('검사기가 클래스로 감싼 규칙과 글자 외 속성은 건드리지 않는다', () => {
    const harmless = '.tm-seg > button { font-size: 13px; }\nbutton { cursor: pointer; }\ninput::placeholder { color: gray; }';

    expect(unlayeredFormFontRules(harmless)).toEqual([]);
  });
});
