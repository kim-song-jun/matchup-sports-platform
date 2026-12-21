import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\r\n/g, '\n');
const declaration = (selector: string, property: string) => {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) return null;
  const open = css.indexOf('{', start);
  const body = css.slice(open + 1, css.indexOf('}', open)).replace(/\/\*[\s\S]*?\*\//g, '');
  return new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`).exec(body)?.[1].trim() ?? null;
};

/** /teams 모집 줄 스켈레톤은 실제 줄과 같은 칸이어야 도착할 때 아래 목록을 밀지 않는다. */
describe('팀원 모집 줄 스켈레톤 칸', () => {
  it('타일 폭과 높이가 실제 타일과 같다 — 타일 높이는 최소 높이로 고정돼 설명 글 길이에 따라 달라지지 않는다', () => {
    expect(declaration('.tm-recruit-tile', 'flex')).toBe('0 0 136px');
    expect(declaration('.tm-recruit-tile-skeleton', 'flex')).toBe(declaration('.tm-recruit-tile', 'flex'));
    expect(declaration('.tm-recruit-tile', 'min-height')).toBe('168px');
    expect(declaration('.tm-recruit-tile-skeleton', 'height')).toBe(declaration('.tm-recruit-tile', 'min-height'));
  });

  it('지난 방문에 줄이 비어 있었다고 기억하면 스켈레톤 자리를 숨긴다', () => {
    expect(declaration('html[data-teams-recruit-strip="0"] .tm-recruit-strip-reserve', 'display')).toBe('none');
  });

  it('머리 높이는 「전체 보기」 링크가 정하는 44px 를 그대로 잡는다', () => {
    expect(declaration('.tm-recruit-strip-more', 'min-height')).toBe('44px');
    expect(declaration('.tm-recruit-strip-head', 'min-height')).toBe('44px');
  });
});
