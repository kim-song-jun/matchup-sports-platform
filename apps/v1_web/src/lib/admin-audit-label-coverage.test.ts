import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { adminActionLabel, adminTargetTypeLabel, OPERATION_AUDIT_FILTER_TARGET_TYPES } from './admin-labels';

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

/**
 * Operation audits (`v1_operation_audits`, the 운영 감사 tab) have their own writers. Unlike the scan above, this
 * one also reports every action expression it cannot read, so a new forwarding helper cannot slip past silently.
 */
const AUDIT_CREATE = /(^|\.)(auditWriter|operationAuditWriter|audit|v1OperationAudit)\.create$|OperationAuditWriterService\(\)\.create$/;
const RAW_INSERT_FILES = [
  'config/game-operation-flags.ts',
  'game-operations/game-result-projection-watermark.service.ts',
  'jobs/v1-game-operations-worker.service.ts',
];

/** Declaration visible from `node`: an enclosing block's `const`, else an exported constant anywhere in the API. */
function declarationOf(node: ts.Identifier, exported: Map<string, ts.Expression>): ts.Expression | null {
  for (let scope: ts.Node | undefined = node.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((parameter) => parameter.name.getText() === node.text)) return null;
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
    for (const statement of scope.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      const declaration = statement.declarationList.declarations.find((d) => d.name.getText() === node.text);
      if (declaration?.initializer) return declaration.initializer;
    }
  }
  return exported.get(node.text) ?? null;
}

function literalsOf(expression: ts.Expression, exported: Map<string, ts.Expression>): string[] | null {
  if (ts.isStringLiteralLike(expression)) return [expression.text];
  if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression)) return literalsOf(expression.expression, exported);
  if (ts.isConditionalExpression(expression)) {
    const whenTrue = literalsOf(expression.whenTrue, exported);
    const whenFalse = literalsOf(expression.whenFalse, exported);
    return whenTrue && whenFalse ? [...whenTrue, ...whenFalse] : null;
  }
  if (ts.isIdentifier(expression)) {
    const value = declarationOf(expression, exported);
    return value ? literalsOf(value, exported) : null;
  }
  return null;
}

function collectOperationAuditKeys() {
  const actions = new Map<string, string>();
  const targetTypes = new Map<string, string>();
  const unread = new Set<string>();
  const rawInsertFiles: string[] = [];
  const files = sourceFiles(API_SRC).map((path) => ({
    name: path.slice(API_SRC.length + 1),
    file: ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true),
  }));
  const exported = new Map<string, ts.Expression>();
  for (const { file } of files) {
    for (const statement of file.statements) {
      if (!ts.isVariableStatement(statement) || !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      for (const d of statement.declarationList.declarations) if (d.initializer) exported.set(d.name.getText(), d.initializer);
    }
  }

  for (const { name, file } of files) {
    if (name.endsWith('.fixture.ts') || name.endsWith('.fixtures.ts')) continue;
    if (file.text.includes('INSERT INTO v1_operation_audits')) rawInsertFiles.push(name);
    const where = (node: ts.Node) => `${name}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
    const add = (expression: ts.Expression, found: Map<string, string>, map = (value: string) => value) => {
      const values = literalsOf(expression, exported);
      if (!values) unread.add(`${name} ${expression.getText()}`);
      for (const value of values ?? []) found.set(map(value), where(expression));
    };
    const addProperties = (literal: ts.ObjectLiteralExpression) => {
      const action = propertyValue(literal, 'action');
      const targetType = propertyValue(literal, 'targetType') ?? propertyValue(literal, 'resourceType');
      if (action) add(action, actions);
      if (targetType) add(targetType, targetTypes);
    };

    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText();
        // The writers take a client first, so the audit fields are whichever argument is an object literal.
        const literal = node.arguments.find(
          (argument): argument is ts.ObjectLiteralExpression =>
            ts.isObjectLiteralExpression(argument) && !!(propertyValue(argument, 'action') ?? propertyValue(argument, 'data')),
        );
        const [first] = node.arguments;
        if (AUDIT_CREATE.test(callee) && literal) {
          const data = propertyValue(literal, 'data');
          addProperties(data && ts.isObjectLiteralExpression(data) ? data : literal);
        } else if (callee === 'this.writeAudit') {
          // games.service passes the action positionally (its target is the writer's own literal); the others pass a mutation object.
          if (literal) addProperties(literal);
          else add(node.arguments[2], actions);
        } else if (callee === 'this.writeControlEffect') {
          add(node.arguments[2], actions);
          add(node.arguments[4], targetTypes);
        } else if (/^this\.(withCommand|withResultCommand)$/.test(callee) && first && ts.isObjectLiteralExpression(first)) {
          // These audit the command name in upper case; the result-command lane also records refusals.
          const action = propertyValue(first, 'action');
          if (action) {
            add(action, actions, (value) => value.toUpperCase());
            if (callee.endsWith('withResultCommand')) add(action, actions, (value) => `${value.toUpperCase()}_DENIED`);
          }
        }
      }
      // Lifecycle commands are named from the `command` union of this function.
      if (ts.isFunctionDeclaration(node) && node.name?.text === 'gameCommandAuditAction') {
        const union = node.parameters[0].type as ts.UnionTypeNode;
        for (const member of union.types) {
          const command = ((member as ts.LiteralTypeNode).literal as ts.StringLiteral).text;
          actions.set(`GAME_${command.replace(/-/g, '_').toUpperCase()}`, where(member));
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return { actions, targetTypes, unread: [...unread].sort(), rawInsertFiles: rawInsertFiles.sort() };
}

/** Forwarders: their values are collected at the call sites above, or listed by hand below. */
const UNREAD_EXPRESSIONS = [
  'common/admin-context.service.ts input.action',
  'common/admin-context.service.ts input.targetType',
  'common/audit/operation-audit-writer.service.ts envelope.action',
  'common/audit/operation-audit-writer.service.ts envelope.targetType',
  'games/games.service.ts `result_revision_${dto.decision}`',
  'games/games.service.ts action',
  'games/games.service.ts gameCommandAuditAction(command)',
  'games/games.service.ts input.action.toUpperCase()',
  'games/roster/game-roster-sync.ts kind.action',
  'tournament-operations/fields/tournament-operations-fields.service.ts mutation.action',
  'tournament-operations/fields/tournament-operations-fields.service.ts mutation.targetType',
  'tournament-operations/results/tournament-result-review.service.ts input.action.toUpperCase()',
  'tournaments/staff/tournament-staff.service.ts mutation.action',
];

/** Written by SQL text or by expressions the scan reports as unread — keep in step with those write sites. */
const HAND_LISTED_ACTIONS = [
  'GAME_PROJECTION_REPAIRED',
  'OUTBOX_EFFECT_COMMITTED',
  'RESULT_REVISION_APPROVE',
  'RESULT_REVISION_CHANGE_REQUEST',
  'TOURNAMENT_ROSTER_SYNCED',
  'LEAGUE_ROSTER_SYNCED',
];
const HAND_LISTED_TARGET_TYPES = ['game', 'game_result_revision'];

describe('operation audit labels cover every key the server writes', () => {
  const written = collectOperationAuditKeys();

  it('knows every place that writes an action the scan cannot read', () => {
    expect(written.rawInsertFiles).toEqual(RAW_INSERT_FILES);
    expect(written.unread).toEqual(UNREAD_EXPRESSIONS);
  });

  it('finds the operation audit write sites at all', () => {
    for (const action of ['GAME_CREATED', 'GAME_START', 'RESULT_REVISION_OFFICIALIZE', 'OPERATION_FLAG_CHANGED', 'tournament.staff.grant']) {
      expect([...written.actions.keys()]).toContain(action);
    }
  });

  it.each([...written.actions.keys(), ...HAND_LISTED_ACTIONS])('names the action %s', (action) => {
    const label = adminActionLabel(action);
    expect(label, `${action} (${written.actions.get(action)}) has no Korean label in admin-labels.ts`).not.toBe(action);
    expect(label).toMatch(/[가-힣]/);
  });

  // The operation audit API lower-cases the resource type before the screen sees it.
  const targetTypes = new Set([...written.targetTypes.keys(), ...HAND_LISTED_TARGET_TYPES].map((type) => type.toLowerCase()));

  it.each([...OPERATION_AUDIT_FILTER_TARGET_TYPES])('filters by a target the server records: %s', (targetType) => {
    expect([...targetTypes]).toContain(targetType);
  });

  it.each([...targetTypes])('names the target type %s', (targetType) => {
    const label = adminTargetTypeLabel(targetType);
    expect(label, `${targetType} has no Korean label in admin-labels.ts`).not.toBe(targetType);
    expect(label).toMatch(/[가-힣]/);
  });
});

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
