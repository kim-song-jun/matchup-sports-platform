import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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

describe('v1-pattern-check', () => {
  const script = resolve(process.cwd(), 'scripts/v1-pattern-check.mjs');

  /** Runs the real gate in a throwaway project that holds only the given source files. */
  function runGate(files: Record<string, string>) {
    const root = mkdtempSync(join(tmpdir(), 'v1-pattern-'));
    try {
      mkdirSync(join(root, 'src/app'), { recursive: true });
      mkdirSync(join(root, 'scripts'));
      writeFileSync(join(root, 'src/app/globals.css'), '');
      for (const [name, source] of Object.entries(files)) writeFileSync(join(root, name), source);
      return spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  it('fails on a source file that imports next/headers, but not on a test file', () => {
    const source = "import { cookies } from 'next/headers';\n";
    const result = runGate({ 'src/page.ts': source, 'src/page.test.ts': source });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('[next/headers 금지] src/page.ts:1');
    expect(result.stderr).not.toContain('src/page.test.ts');
  });
});
