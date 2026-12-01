import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { adminActionLabel, adminTargetTypeLabel } from './admin-labels';

/**
 * The audit-log screen prints whatever `action` / `targetType` the server wrote, and an unnamed key falls back to
 * the raw English code. The server has no registry of those names — they are literals at each write site — so this
 * scans the server source for the write sites and requires a Korean label for every key it finds.
 *
 * It reads literals (and same-file constants) handed straight to the audit writers. A key that reaches a writer
 * through a forwarding helper (`recordTransition`, `auditAs`) is invisible to a scan; those are pinned by hand in
 * `admin-labels.test.ts`.
 */
const API_SRC = resolve(process.cwd(), '../v1_api/src');

const ACTION_LOG_SINK = /(^|\.)(logAdminAction|writeAdminActionLog|writeAdminStatusLogs|v1AdminActionLog\.create(Many)?)$/;
const STATUS_LOG_SINK = /(^|\.)(v1StatusChangeLog\.create(Many)?|writeUserAuditLog)$/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.ts$/.test(entry.name) && !/\.(spec|test|d)\.ts$/.test(entry.name) ? [path] : [];
  });
}

function propertyValue(literal: ts.ObjectLiteralExpression, name: string): ts.Expression | null {
  for (const property of literal.properties) {
    if (ts.isPropertyAssignment(property) && property.name.getText() === name) return property.initializer;
    if (ts.isShorthandPropertyAssignment(property) && property.name.text === name) return property.name;
  }
  return null;
}

/** The audit writer an object literal is handed to, or null when it is something else (a query, a DTO, …). */
function writerOf(literal: ts.ObjectLiteralExpression): string | null {
  for (let node: ts.Node | undefined = literal.parent; node; node = node.parent) {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText();
      if (ACTION_LOG_SINK.test(callee) || STATUS_LOG_SINK.test(callee)) return callee;
      if (!callee.endsWith('.map')) return null;
    } else if (ts.isPropertyAssignment(node) ? node.name.getText() !== 'data' : !(ts.isObjectLiteralExpression(node) || ts.isParenthesizedExpression(node) || ts.isArrowFunction(node))) {
      return null;
    }
  }
  return null;
}

function constantsOf(file: ts.SourceFile): Map<string, ts.Expression> {
  const constants = new Map<string, ts.Expression>();
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) constants.set(node.name.text, node.initializer);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return constants;
}

function valuesOf(expression: ts.Expression, constants: Map<string, ts.Expression>, depth = 0): string[] | null {
  if (depth > 4) return null;
  if (ts.isStringLiteralLike(expression)) return [expression.text];
  if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression)) return valuesOf(expression.expression, constants, depth + 1);
  if (ts.isConditionalExpression(expression)) {
    const whenTrue = valuesOf(expression.whenTrue, constants, depth + 1);
    const whenFalse = valuesOf(expression.whenFalse, constants, depth + 1);
    return whenTrue && whenFalse ? [...whenTrue, ...whenFalse] : null;
  }
  if (ts.isIdentifier(expression)) {
    const constant = constants.get(expression.text);
    return constant ? valuesOf(constant, constants, depth + 1) : null;
  }
  return null;
}

function collectWrittenKeys() {
  const actions = new Map<string, string>();
  const targetTypes = new Map<string, string>();
  for (const path of sourceFiles(API_SRC)) {
    const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    const constants = constantsOf(file);
    const visit = (node: ts.Node) => {
      if (ts.isObjectLiteralExpression(node) && propertyValue(node, 'targetType') && writerOf(node)) {
        const where = `${path.slice(API_SRC.length + 1)}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
        for (const [name, found] of [['action', actions], ['targetType', targetTypes]] as const) {
          const expression = propertyValue(node, name);
          for (const value of (expression && valuesOf(expression, constants)) ?? []) found.set(value, where);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return { actions, targetTypes };
}

describe('audit log labels cover every key the server writes', () => {
  const written = collectWrittenKeys();

  it('finds the audit write sites at all', () => {
    // A scan that quietly matches nothing would make the two checks below pass for the wrong reason.
    expect(written.actions.size).toBeGreaterThan(150);
    expect(written.targetTypes.size).toBeGreaterThan(40);
    expect(written.actions.has('tournament.bracket.fixture.update')).toBe(true);
    expect(written.targetTypes.has('tournament_slot')).toBe(true);
  });

  it.each([...written.actions])('names the action %s', (action, where) => {
    const label = adminActionLabel(action);
    expect(label, `${action} (${where}) has no Korean label in admin-labels.ts`).not.toBe(action);
    expect(label).toMatch(/[가-힣]/);
  });

  it.each([...written.targetTypes])('names the target type %s', (targetType, where) => {
    const label = adminTargetTypeLabel(targetType);
    expect(label, `${targetType} (${where}) has no Korean label in admin-labels.ts`).not.toBe(targetType);
    expect(label).toMatch(/[가-힣]/);
  });
});
