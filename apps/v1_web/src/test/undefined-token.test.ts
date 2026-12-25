import { describe, expect, it } from 'vitest';
import { collectSourceTokens, findUndefinedTokenRefs } from '../../scripts/undefined-token.mjs';

const defined = new Set(['--red700', '--static-red']);
const tokens = (source: string) => findUndefinedTokenRefs(source, defined).map((hit) => hit.token);

describe('findUndefinedTokenRefs', () => {
  it('flags undefined tokens in classes and inline styles', () => {
    expect(tokens("const a = 'bg-[var(--red600)] hover:bg-[var(--red700)]';")).toEqual(['--red600']);
    expect(tokens("const s = { color: 'var(--danger)' };")).toEqual(['--danger']);
  });

  it('passes defined tokens, fallbacks and interpolated names', () => {
    expect(tokens("const a = 'bg-[var(--static-red)] text-[var( --red700 )]';")).toEqual([]);
    expect(tokens("const a = 'h-[var(--control-h,40px)]';")).toEqual([]);
    expect(tokens('const a = `var(--tone-${tone})`;')).toEqual([]);
  });

  it('reports the line of the reference', () => {
    expect(findUndefinedTokenRefs("const a = 1;\nconst b = 'var(--danger)';", defined)).toEqual([{ token: '--danger', line: 2 }]);
  });
});

describe('collectSourceTokens', () => {
  it('collects tokens the source defines itself', () => {
    const source = "<div style={{ '--gap': '4px' }} className=\"[--rail:240px] xl:[--gutter:1rem]\" />";
    expect(collectSourceTokens(source)).toEqual(['--gap', '--rail', '--gutter']);
    expect(collectSourceTokens("root.style.setProperty('--offset', '4px'); localFont({ variable: '--font-x' });")).toEqual(['--offset', '--font-x']);
  });

  it('does not treat a bare token name as a definition', () => {
    expect(collectSourceTokens("const label = '--danger'; const s = { color: 'var(--danger)' };")).toEqual([]);
  });
});
