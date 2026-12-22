import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as ts from 'typescript';

/**
 * Keeps English out of the 4xx messages that the screens of the modules in USER_FACING_MODULES show verbatim.
 *
 * The web shows a 4xx `message` on these screens only when it contains Hangul; an English one is swapped for the
 * shared per-code copy or the screen's fallback, so the specific reason never reaches the user. The scan is static:
 * it resolves string literals, templates, concatenations (an unresolved operand counts as empty text), same-file
 * consts including an object const passed whole to an exception, same-file record lookups, same-file function
 * returns, and the arguments of same-file helpers that forward a parameter into an exception
 * (`validationError(message, field)`). Anything else it cannot resolve (a message built from another file's function,
 * a runtime value on its own) is skipped, so a clean scan is a floor, not a proof — write new messages in Korean
 * 해요체 and keep codes/details unchanged.
 *
 * DTO validator messages are not scanned: the global pipe sends them in `details` under a Korean `message`.
 *
 * Admin-only services are not in the scanned set below: their messages are read by operators, not by users.
 */
const USER_FACING_MODULES = [
  'team-matches',
  'matches',
  'teams',
  'profile',
  'team-schedules',
  'onboarding',
  'auth',
  'reviews',
  'chat',
  'ads',
  'calendar-feed',
  'common',
  'content',
  'error-logs',
  'game-operations',
  'games',
  'health',
  'home',
  'inquiries',
  'integrations',
  'jobs',
  'league-matches',
  'logs',
  'marketing-consent',
  'master',
  'metrics',
  'notices',
  'notifications',
  'places',
  'popups',
  'prisma',
  'realtime',
  'rental',
  'search',
  'site-info',
  'sports',
  'team-contacts',
  'team-internal-matches',
  'team-lineups',
  'terms',
  'tournament-operations',
  'tournaments',
  'uploads',
  'users',
  'verification',
  'widget',
];
const ADMIN_ONLY_FILE = /(^|\/)admin-[^/]*\.ts$/;

const HANGUL = /[가-힣]/;
const ENGLISH_WORD = /[A-Za-z]{2,}/;
const MAX_RESOLVE_DEPTH = 6;

export interface EnglishErrorCopy {
  file: string;
  line: number;
  text: string;
}

function isHttpExceptionCtor(node: ts.NewExpression): boolean {
  return ts.isIdentifier(node.expression) && /Exception$/.test(node.expression.text);
}

function calleeName(call: ts.CallExpression): string | null {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return null;
}

/** The fixed text of a message expression, one entry per possible branch. Unresolvable parts yield no entry. */
function resolveTexts(
  expr: ts.Expression,
  index: SourceIndex,
  depth = 0,
): string[] {
  if (depth > MAX_RESOLVE_DEPTH) return [];
  if (ts.isStringLiteralLike(expr)) return [expr.text];
  if (ts.isTemplateExpression(expr)) {
    return [expr.head.text + expr.templateSpans.map((span) => ` ${span.literal.text}`).join('')];
  }
  if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) {
    return resolveTexts(expr.expression, index, depth + 1);
  }
  if (ts.isConditionalExpression(expr)) {
    return [
      ...resolveTexts(expr.whenTrue, index, depth + 1),
      ...resolveTexts(expr.whenFalse, index, depth + 1),
    ];
  }
  if (ts.isBinaryExpression(expr)) {
    const kind = expr.operatorToken.kind;
    if (kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken) {
      return [
        ...resolveTexts(expr.left, index, depth + 1),
        ...resolveTexts(expr.right, index, depth + 1),
      ];
    }
    if (kind === ts.SyntaxKind.PlusToken) {
      // An operand that cannot be resolved (`'Cannot join: ' + reason`) contributes no text but must not hide the other side.
      const operand = (side: ts.Expression) => {
        const texts = resolveTexts(side, index, depth + 1);
        return texts.length > 0 ? texts : [''];
      };
      const rights = operand(expr.right);
      return operand(expr.left).flatMap((left) => rights.map((right) => `${left}${right}`));
    }
    return [];
  }
  if (ts.isIdentifier(expr)) {
    return (index.consts.get(expr.text) ?? []).flatMap((init) => resolveTexts(init, index, depth + 1));
  }
  if (ts.isElementAccessExpression(expr) && ts.isIdentifier(expr.expression)) {
    return (index.consts.get(expr.expression.text) ?? []).flatMap((init) => {
      const target = ts.isAsExpression(init) || ts.isSatisfiesExpression(init) ? init.expression : init;
      if (!ts.isObjectLiteralExpression(target)) return [];
      return target.properties.flatMap((prop) =>
        ts.isPropertyAssignment(prop) ? resolveTexts(prop.initializer, index, depth + 1) : [],
      );
    });
  }
  if (ts.isCallExpression(expr)) {
    const name = calleeName(expr);
    return (name ? (index.functionReturns.get(name) ?? []) : []).flatMap((ret) =>
      resolveTexts(ret, index, depth + 1),
    );
  }
  return [];
}

interface SourceIndex {
  /** Every `const name = init` in the file, any scope — same-named consts are all checked. */
  consts: Map<string, ts.Expression[]>;
  /** `return <expr>` of every named function, ignoring nested functions. */
  functionReturns: Map<string, ts.Expression[]>;
  /** Helper name → parameter index whose value becomes an exception message. */
  messageParams: Map<string, number>;
}

type NamedFunction = ts.FunctionDeclaration | ts.MethodDeclaration | ts.ArrowFunction | ts.FunctionExpression;

function namedFunction(node: ts.Node): { fn: NamedFunction; name: string } | null {
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) {
    return node.name && ts.isIdentifier(node.name) ? { fn: node, name: node.name.text } : null;
  }
  if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && ts.isVariableDeclaration(node.parent)) {
    return ts.isIdentifier(node.parent.name) ? { fn: node, name: node.parent.name.text } : null;
  }
  return null;
}

function collectReturns(body: ts.Node, out: ts.Expression[]): void {
  ts.forEachChild(body, (child) => {
    if (ts.isFunctionLike(child)) return;
    if (ts.isReturnStatement(child) && child.expression) out.push(child.expression);
    collectReturns(child, out);
  });
}

function messagePropertiesOf(body: ts.ObjectLiteralExpression): ts.Expression[] {
  return body.properties.flatMap((prop): ts.Expression[] => {
    if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'message') {
      return [prop.initializer];
    }
    if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === 'message') return [prop.name];
    return [];
  });
}

/** `toGameHttpException` sends this domain error's message (second argument) to the client as is. */
const isGameContractError = (node: ts.NewExpression) =>
  ts.isIdentifier(node.expression) && node.expression.text === 'GameContractError';

/** The message expressions of an exception; with an index, `const body = {...}; new XException(body)` is followed too. */
function messageExpressionsOf(node: ts.NewExpression, index?: SourceIndex): ts.Expression[] {
  const arg = node.arguments?.[0];
  if (!arg) return [];
  if (ts.isObjectLiteralExpression(arg)) return messagePropertiesOf(arg);
  if (index && ts.isIdentifier(arg)) {
    const bodies = (index.consts.get(arg.text) ?? [])
      .map((init) => (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) ? init.expression : init))
      .filter(ts.isObjectLiteralExpression);
    return [...bodies.flatMap(messagePropertiesOf), arg];
  }
  return [arg];
}

function buildIndex(source: ts.SourceFile): SourceIndex {
  const index: SourceIndex = { consts: new Map(), functionReturns: new Map(), messageParams: new Map() };
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const list = index.consts.get(node.name.text) ?? [];
      list.push(node.initializer);
      index.consts.set(node.name.text, list);
    }
    const named = namedFunction(node);
    if (named?.fn.body) {
      const { fn, name } = named;
      const body = fn.body as ts.ConciseBody;
      const returns: ts.Expression[] = [];
      if (ts.isBlock(body)) collectReturns(body, returns);
      else returns.push(body);
      index.functionReturns.set(name, [...(index.functionReturns.get(name) ?? []), ...returns]);

      const params = fn.parameters.map((param) => (ts.isIdentifier(param.name) ? param.name.text : null));
      const scan = (inner: ts.Node) => {
        if (ts.isNewExpression(inner) && isHttpExceptionCtor(inner)) {
          for (const expr of messageExpressionsOf(inner)) {
            if (!ts.isIdentifier(expr)) continue;
            const paramIndex = params.indexOf(expr.text);
            if (paramIndex >= 0) index.messageParams.set(name, paramIndex);
          }
        }
        ts.forEachChild(inner, scan);
      };
      scan(body);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return index;
}

/** English-only message texts in the exceptions (and exception-forwarding helper calls) of one source file. */
export function findEnglishOnlyErrorCopy(sourceText: string, fileName: string): EnglishErrorCopy[] {
  const source = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true);
  const index = buildIndex(source);
  const findings: EnglishErrorCopy[] = [];

  const report = (node: ts.Node, expr: ts.Expression) => {
    for (const text of resolveTexts(expr, index)) {
      if (HANGUL.test(text) || !ENGLISH_WORD.test(text)) continue;
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      findings.push({ file: fileName, line, text: text.trim() });
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isNewExpression(node) && isHttpExceptionCtor(node)) {
      messageExpressionsOf(node, index).forEach((expr) => report(node, expr));
    } else if (ts.isNewExpression(node) && isGameContractError(node)) {
      const message = node.arguments?.[1];
      if (message) report(node, message);
    } else if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      const paramIndex = name ? index.messageParams.get(name) : undefined;
      const arg = paramIndex === undefined ? undefined : node.arguments[paramIndex];
      if (arg) report(node, arg);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      collectSourceFiles(full, out);
    } else if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts') && !entry.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('findEnglishOnlyErrorCopy', () => {
  const scan = (code: string) => findEnglishOnlyErrorCopy(code, 'sample.service.ts').map((f) => f.text);

  it('flags an English message in an exception object and in a bare string argument', () => {
    expect(scan(`
      throw new ConflictException({ code: 'ALREADY_PROCESSED', message: 'Only requested applications can be withdrawn' });
      throw new NotFoundException('Team was not found');
    `)).toEqual(['Only requested applications can be withdrawn', 'Team was not found']);
  });

  it('accepts Korean messages, including a template that mixes in a value', () => {
    expect(scan(`
      throw new ConflictException({ code: 'X', message: '이미 처리된 신청이에요.' });
      throw new ForbiddenException({ code: 'X', message: \`\${name}님은 팀장만 바꿀 수 있어요.\` });
    `)).toEqual([]);
  });

  it('flags the English branch of a conditional and of a same-file record lookup', () => {
    expect(scan(`
      const LOCKS = { a: '잠겨 있어요.', b: 'Locked by another process' };
      throw new ConflictException(LOCKS[reason]);
      throw new ConflictException(flag ? '닫혔어요.' : 'Is closed');
    `)).toEqual(['Locked by another process', 'Is closed']);
  });

  it('follows a same-file helper that forwards its parameter into an exception', () => {
    expect(scan(`
      function validationError(message: string, field: string) {
        return new BadRequestException({ code: 'VALIDATION_FAILED', message, details: { field } });
      }
      const conflict = (code: string, message: string) => new ConflictException({ code, message });
      throw validationError('Name is required', 'name');
      throw validationError('이름을 입력해 주세요.', 'name');
      throw conflict('CODE', 'Already used');
      throw conflict('CODE', '이미 사용 중이에요.');
    `)).toEqual(['Name is required', 'Already used']);
  });

  it('follows the return value of a same-file message function', () => {
    expect(scan(`
      function lockedMessage(kind: string) {
        return kind === 'a' ? '수정할 수 없어요.' : 'Cannot be edited';
      }
      throw new ConflictException({ code: 'X', message: lockedMessage(kind) });
    `)).toEqual(['Cannot be edited']);
  });

  it('flags an English prefix or suffix around a runtime value, and accepts the Korean equivalent', () => {
    expect(scan(`
      throw new BadRequestException('Cannot join: ' + reason);
      throw new BadRequestException(reason + ' is not allowed');
      throw new BadRequestException('가입할 수 없어요: ' + reason);
      throw new BadRequestException(reason + '은(는) 쓸 수 없어요.');
    `)).toEqual(['Cannot join:', 'is not allowed']);
  });

  it('follows an exception body kept in a const, with or without a type assertion', () => {
    expect(scan(`
      const denied = { code: 'PERMISSION_DENIED', message: 'Only owners can do this' };
      const closed = { code: 'CLOSED', message: '이미 닫혔어요.' } as const;
      const locked = { code: 'LOCKED', message: 'Locked for editing' } satisfies Body;
      throw new ForbiddenException(denied);
      throw new ConflictException(closed);
      throw new ConflictException(locked);
    `)).toEqual(['Only owners can do this', 'Locked for editing']);
  });

  it('flags the message argument of GameContractError, not its code', () => {
    expect(scan(`
      throw new GameContractError('EVENT_INVALID', 'Goal requires a game side');
      throw new GameContractError('EVENT_INVALID', '어느 팀의 득점인지 골라 주세요.');
    `)).toEqual(['Goal requires a game side']);
  });

  it('skips what it cannot resolve instead of guessing', () => {
    expect(scan(`
      throw new ConflictException({ code: 'X', message: buildMessage(input) });
      throw new BadRequestException(error.message);
    `)).toEqual([]);
  });
});

describe('4xx messages of the USER_FACING_MODULES', () => {
  const apiRoot = join(__dirname, '..', '..');

  it('has no English-only message in a user-facing exception', () => {
    const findings = USER_FACING_MODULES.flatMap((module) =>
      collectSourceFiles(join(apiRoot, 'src', module))
        .filter((file) => !ADMIN_ONLY_FILE.test(file))
        .flatMap((file) => findEnglishOnlyErrorCopy(readFileSync(file, 'utf8'), relative(apiRoot, file))),
    );

    expect(findings.map((f) => `${f.file}:${f.line} ${f.text}`)).toEqual([]);
  });
});
