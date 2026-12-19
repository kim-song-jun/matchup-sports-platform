/**
 * 어드민 크기 줄이기의 계약. 값이 한 곳(admin-density.css)에 모이고 그 범위가 어드민 안에 머무는지를
 * 고정한다 — 사용자 화면이 쓰는 전역 토큰이 같이 줄어드는 것이 이 변경의 가장 큰 위험이다.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '../..');
const density = readFileSync(path.join(__dirname, 'admin-density.css'), 'utf8');
const globals = readFileSync(path.join(SRC, 'app/globals.css'), 'utf8');

function sizes(css: string): Map<string, number> {
  const found = new Map<string, number>();
  for (const [, name, px] of css.matchAll(/(--font-size-[a-z-]+):\s*(\d+)px/g)) found.set(name, Number(px));
  return found;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

describe('어드민 크기 변수(admin-density.css)', () => {
  it('덮어쓰는 글자 크기는 전역 값보다 작고, 읽기 하한(micro·caption·label·input)은 건드리지 않는다', () => {
    const global = sizes(globals);
    const admin = sizes(density);
    expect(admin.size).toBeGreaterThan(0);
    for (const [name, px] of admin) {
      expect(global.has(name), `${name} 는 전역 토큰이어야 한다`).toBe(true);
      expect(px, `${name} ${px}px 는 전역 ${global.get(name)}px 보다 작아야 한다`).toBeLessThan(global.get(name)!);
    }
    for (const floor of ['--font-size-micro', '--font-size-caption', '--font-size-label', '--font-size-input']) {
      expect(admin.has(floor), `${floor} 는 어드민도 전역 값을 쓴다`).toBe(false);
    }
  });

  it('모든 규칙이 어드민 셸 또는 어드민 오버레이 범위 안에서만 선언된다', () => {
    const rules = density.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]+\{/g, '');
    const selectors = [...rules.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim());
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) {
      expect(selector, '범위 밖 선택자는 사용자 화면의 전역 토큰을 건드린다').toMatch(/^(:is\()?\.tm-admin-(shell|scope)\b/);
      expect(selector).not.toMatch(/(^|[\s,])(:root|html|body)\b/);
    }
  });

  it('사용자 화면이 이 스타일을 가져오지 않는다 — 가져오는 곳은 어드민 셸 하나뿐이다', () => {
    const importers = walk(SRC)
      .filter((file) => /\.(tsx?|css)$/.test(file) && !/\.test\./.test(file))
      .filter((file) => readFileSync(file, 'utf8').includes('admin-density.css'))
      .map((file) => path.relative(SRC, file));
    expect(importers).toEqual(['components/admin/admin-shell.tsx']);
  });
});
