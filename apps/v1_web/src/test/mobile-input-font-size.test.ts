import { describe, expect, it } from 'vitest';
import {
  blankCssComments,
  collectTokenValues,
  findSmallPhoneTextFields,
  mediaAppliesAtPhone,
  parseCssRules,
  resolveFontPx,
} from '../../scripts/mobile-input-font-size.mjs';

const TOKENS_CSS = ':root { --font-size-input: 16px; --font-size-body: 15px; --font-size-label: 13px; }';

function check(css: string, tsx: string) {
  const cssFiles = [{ file: 'app.css', text: blankCssComments(css) }];
  const tokens = collectTokenValues([TOKENS_CSS, ...cssFiles.map((f) => f.text)]);
  return findSmallPhoneTextFields({ cssFiles, tsxFiles: [{ file: 'screen.tsx', text: tsx }], tokens }).map(({ line, reason }) => `${line}: ${reason}`);
}

const field = (className: string, extra = '') => `export const A = () => <input className="${className}" ${extra} />;`;

describe('findSmallPhoneTextFields — stylesheet classes', () => {
  const BASE = '.tm-field { font-size: 15px; }\n';
  const RAISE = '@media (max-width: 767px) { .tm-field { font-size: var(--font-size-input); } }\n';

  it('flags a field class that stays below 16px at phone width', () => {
    expect(check(BASE, field('tm-field'))).toEqual(['1: .tm-field sets 15px (app.css:1)']);
  });

  it('accepts the field once a phone-width rule raises it', () => {
    expect(check(BASE + RAISE, field('tm-field'))).toEqual([]);
  });

  it('does not count a raise that only applies from tablet width up', () => {
    const desktopOnly = '@media (min-width: 768px) { .tm-field { font-size: 16px; } }\n';
    expect(check(BASE + desktopOnly, field('tm-field'))).toHaveLength(1);
  });

  it('flags a raise written before the rule it has to override', () => {
    expect(check(RAISE + BASE, field('tm-field'))).toHaveLength(1);
  });

  it('flags a more specific rule that shrinks the field again at phone width', () => {
    const shrink = '.panel .tm-field { font-size: 14px; }\n';
    expect(check(BASE + RAISE + shrink, field('tm-field'))).toEqual(['1: .panel .tm-field sets 14px (app.css:3)']);
  });

  it('flags a field class that sets no size at all, since the size would come from an unknown parent', () => {
    expect(check('.tm-bare { font: inherit; }\n', field('tm-bare'))).toEqual(['1: classes tm-bare set no font size at phone width']);
  });

  it('flags a typography class on a field until the field also carries the raise class', () => {
    const css = '.tm-text-body { font-size: var(--font-size-body); }\n@media (max-width: 767px) { .tm-field-text { font-size: var(--font-size-input); } }\n';
    expect(check(css, field('tm-text-body'))).toEqual(['1: .tm-text-body sets 15px (app.css:1)']);
    expect(check(css, field('tm-text-body tm-field-text'))).toEqual([]);
  });

  it('lets the stylesheet win over a Tailwind utility, as the cascade layers do', () => {
    const css = '.tm-text-body { font-size: var(--font-size-body); }\n';
    expect(check(css, field('tm-text-body text-[length:var(--font-size-input)]'))).toHaveLength(1);
  });

  it('only applies tag-qualified rules to that tag', () => {
    const css = '.tm-chat { font-size: 14px; }\n@media (max-width: 767px) { textarea.tm-chat { font-size: 16px; } }\n';
    expect(check(css, '<textarea className="tm-chat" />')).toEqual([]);
    expect(check(css, field('tm-chat'))).toHaveLength(1);
  });

  it('ignores pseudo-element rules, which do not size the field', () => {
    expect(check('.tm-field::placeholder { font-size: 12px; }\n' + RAISE, field('tm-field'))).toEqual([]);
  });

  it('reads sizes from a font shorthand too', () => {
    expect(check('.tm-field { font: 500 14px/1.4 sans-serif; }\n', field('tm-field'))).toEqual(['1: .tm-field sets 14px (app.css:1)']);
  });
});

describe('findSmallPhoneTextFields — Tailwind and inline sizes', () => {
  it('flags a Tailwind size below 16px and accepts the input token', () => {
    expect(check('', field('h-11 text-[length:var(--font-size-label)]'))).toEqual(['1: Tailwind text size 13px']);
    expect(check('', field('h-11 text-[length:var(--font-size-input)]'))).toEqual([]);
  });

  it('flags text-sm but ignores sizes that only apply from md up', () => {
    expect(check('', field('text-sm'))).toHaveLength(1);
    expect(check('', field('text-base md:text-sm'))).toEqual([]);
    expect(check('', field('md:text-sm'))).toEqual([]);
  });

  it('treats a max-md variant as a phone size', () => {
    expect(check('', field('text-base max-md:text-sm'))).toEqual([]);
    expect(check('', field('max-md:text-sm'))).toHaveLength(1);
  });

  it('reads a class constant defined in the same file', () => {
    const tsx = `const INPUT = 'h-10 text-[length:var(--font-size-label)]';\nexport const A = () => <input className={INPUT} />;`;
    expect(check('', tsx)).toEqual(['2: Tailwind text size 13px']);
  });

  it('flags an inline fontSize below 16px and accepts a token or a large number', () => {
    expect(check('', '<textarea style={{ fontSize: 13 }} />')).toEqual(['1: inline fontSize 13px']);
    expect(check('', "<textarea style={{ fontSize: 'var(--font-size-label)' }} />")).toEqual(['1: inline fontSize 13px']);
    expect(check('', "<textarea style={{ fontSize: 'var(--font-size-input)' }} />")).toEqual([]);
    expect(check('', '<textarea style={{ fontSize: 16 }} />')).toEqual([]);
  });

  it('skips fields that cannot take typed text and fields whose classes come from elsewhere', () => {
    expect(check('', '<input type="checkbox" className="text-xs" />')).toEqual([]);
    expect(check('', '<input type="radio" className="tm-nothing" />')).toEqual([]);
    expect(check('', "import { remoteClass } from './x';\nexport const A = () => <input className={remoteClass + ' tm-bare'} />;")).toEqual([]);
  });

  it('reports the line of the field in a multi-line tag', () => {
    const tsx = ['export const A = () => (', '  <div>', '    <input', '      onChange={() => {}}', '      className="text-xs"', '    />', '  </div>', ');'].join('\n');
    expect(check('', tsx)).toEqual(['3: Tailwind text size 12px']);
  });
});

describe('CSS helpers', () => {
  it('knows which media queries match a 390px viewport', () => {
    expect(mediaAppliesAtPhone(['(max-width: 767px)'])).toBe(true);
    expect(mediaAppliesAtPhone(['(max-width: 360px)'])).toBe(false);
    expect(mediaAppliesAtPhone(['(min-width: 768px)'])).toBe(false);
    expect(mediaAppliesAtPhone(['(min-width: 320px) and (max-width: 767px)'])).toBe(true);
    expect(mediaAppliesAtPhone(['(min-width: 768px), (max-width: 500px)'])).toBe(true);
    expect(mediaAppliesAtPhone(['print'])).toBe(false);
    expect(mediaAppliesAtPhone(['(width >= 768px)'])).toBe(false);
    expect(mediaAppliesAtPhone(['(max-width: 767px)', '(prefers-reduced-motion: reduce)'])).toBe(true);
  });

  it('resolves px, rem and token references, and gives up on anything else', () => {
    const tokens = collectTokenValues([TOKENS_CSS, ':root { --alias: var(--font-size-input); }']);
    expect(resolveFontPx('14px', tokens)).toBe(14);
    expect(resolveFontPx('1rem', tokens)).toBe(16);
    expect(resolveFontPx('var(--alias)', tokens)).toBe(16);
    expect(resolveFontPx('var(--missing, 12px)', tokens)).toBe(12);
    expect(resolveFontPx('inherit', tokens)).toBeNull();
    expect(resolveFontPx('calc(1em + 2px)', tokens)).toBeNull();
  });

  it('flattens nested at-rules and skips keyframes', () => {
    const rules = parseCssRules('@media (max-width: 767px) { @supports (display: grid) { .a { font-size: 16px; } } }\n@keyframes k { from { font-size: 1px; } }\n.b { color: red; }');
    expect(rules.map((r) => [r.selector, r.media])).toEqual([
      ['.a', ['(max-width: 767px)']],
      ['.b', []],
    ]);
  });
});
