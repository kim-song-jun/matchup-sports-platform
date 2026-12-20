import { readFileSync } from 'node:fs';
import path from 'node:path';

const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '');

// jsdom 은 CSS 를 그리지 않으므로 레이아웃·움직임 명세는 스타일시트 원문으로 지킨다. 시험에서만 쓴다.
export const CSS = withoutComments(readFileSync(path.resolve(__dirname, 'scoreboard.module.css'), 'utf8'));
export const GLOBALS = withoutComments(readFileSync(path.resolve(__dirname, '../../app/globals.css'), 'utf8'));

export interface Block {
  header: string;
  body: string;
}

/** 중괄호 짝을 맞춰 최상위 블록을 나눈다. 안쪽 블록(@media 안의 규칙)은 `body` 에 그대로 남는다. */
export function blocksOf(source: string): Block[] {
  const blocks: Block[] = [];
  let depth = 0;
  let headerStart = 0;
  let bodyStart = 0;
  let header = '';
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') {
      if (depth === 0) {
        header = source.slice(headerStart, index).trim();
        bodyStart = index + 1;
      }
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        blocks.push({ header, body: source.slice(bodyStart, index) });
        headerStart = index + 1;
      }
    } else if (char === ';' && depth === 0) {
      // Top-level statement at-rules (@import, @custom-variant) must not leak into the next rule's header.
      headerStart = index + 1;
    }
  }
  return blocks;
}

export const declarations = (body: string): Array<[string, string]> =>
  body
    .split(';')
    .map((line) => line.trim())
    .filter((line) => line.includes(':'))
    .map((line) => {
      const at = line.indexOf(':');
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    });

export const TOP = blocksOf(CSS);

/** 선택자가 `selector` 와 같은 최상위 규칙들의 선언을 모아 속성 → 값으로 돌려준다(뒤 선언이 앞을 덮는다). */
export function styleOf(selector: string): Record<string, string> {
  return Object.fromEntries(
    TOP.filter((block) => block.header.replace(/\s+/g, ' ') === selector).flatMap((block) => declarations(block.body)),
  );
}
