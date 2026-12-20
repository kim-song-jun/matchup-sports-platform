// @vitest-environment node
/**
 * Everything statically imported from the root providers ships on every page, the landing page included.
 * These checks walk the real import graph, so a new import that drags the large hook modules back in fails here.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '..');
const EXTENSIONS = ['.ts', '.tsx'];

function resolveModule(from: string, specifier: string): string | null {
  const base = specifier.startsWith('@/')
    ? path.join(SRC, specifier.slice(2))
    : specifier.startsWith('.') ? path.resolve(path.dirname(from), specifier) : null;
  if (!base) return null;
  const candidates = [base, ...EXTENSIONS.map((ext) => base + ext), ...EXTENSIONS.map((ext) => path.join(base, `index${ext}`))];
  return candidates.find((file) => EXTENSIONS.some((ext) => file.endsWith(ext)) && existsSync(file) && statSync(file).isFile()) ?? null;
}

/** Imports that survive compilation: type-only imports and re-exports are erased. */
function runtimeImports(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false);
  const specifiers: string[] = [];
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : undefined;
      const erased = clause?.isTypeOnly || (!clause?.name && named !== undefined && named.length > 0 && named.every((element) => element.isTypeOnly));
      if (!erased) specifiers.push((statement.moduleSpecifier as ts.StringLiteral).text);
    } else if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && !statement.isTypeOnly) {
      specifiers.push((statement.moduleSpecifier as ts.StringLiteral).text);
    }
  }
  return specifiers;
}

function staticClosure(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [path.join(SRC, entry)];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const specifier of runtimeImports(file)) {
      const resolved = resolveModule(file, specifier);
      if (resolved) queue.push(resolved);
    }
  }
  return new Set([...seen].map((file) => path.relative(SRC, file)));
}

describe('root providers import graph', () => {
  const closure = staticClosure('app/providers.tsx');

  it('walks the real graph (guards against a resolver that silently finds nothing)', () => {
    expect(closure.has('hooks/use-v1-app-shell.ts')).toBe(true);
    expect(closure.has('lib/api-client.ts')).toBe(true);
  });

  it('does not reach the large hook module or any admin hook module', () => {
    expect([...closure].filter((file) => file === 'hooks/use-v1-api.ts' || file.startsWith('hooks/admin/'))).toEqual([]);
  });

  it('keeps the member-access banner behind its dynamic import', () => {
    expect(closure.has('components/admin/member-access-banner-slot.tsx')).toBe(true);
    expect(closure.has('components/admin/member-access.tsx')).toBe(false);
  });
});

describe('hook module split', () => {
  it('use-v1-api does not import admin hook modules', () => {
    expect([...staticClosure('hooks/use-v1-api.ts')].filter((file) => file.startsWith('hooks/admin/'))).toEqual([]);
  });
});
