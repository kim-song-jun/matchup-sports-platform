import { describe, expect, it } from 'vitest';
import { findNextHeadersImports } from '../../scripts/next-headers-import.mjs';

describe('findNextHeadersImports', () => {
  it.each([
    ["import { cookies } from 'next/headers';"],
    ['import { headers } from "next/headers";'],
    ["const { cookies } = await import('next/headers');"],
    ["const h = require('next/headers');"],
    ["import {\n  cookies,\n} from 'next/headers';"],
    ["import 'next/headers';"],
  ])('flags %s', (source) => {
    expect(findNextHeadersImports(source)).toHaveLength(1);
  });

  it('reports the line of the import', () => {
    expect(findNextHeadersImports("const a = 1;\nimport { cookies } from 'next/headers';")).toEqual([2]);
  });

  it('passes other modules and prose that only names the module', () => {
    const source = "// next/headers is banned\nimport Link from 'next/link';\nconst doc = 'see next/headers';";
    expect(findNextHeadersImports(source)).toEqual([]);
  });
});
