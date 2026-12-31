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
const design = readFileSync(path.resolve(SRC, '../../../DESIGN.md'), 'utf8');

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

/** Non-test sources that can render inside the admin scope or share its components. */
function componentSources(): Array<{ file: string; text: string }> {
  return walk(SRC)
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file))
    .map((file) => ({ file: path.relative(SRC, file), text: readFileSync(file, 'utf8') }));
}

// Smallest to largest. `--font-size-input` is not on the ladder (it only guards iOS focus zoom).
const LADDER = ['micro', 'caption', 'label', 'body-sm', 'body', 'body-lg', 'subhead', 'heading', 'title-lg', 'kpi'];
// The only steps allowed to share a value in the admin scale; DESIGN.md "Admin density" documents it.
const ADMIN_TIES = [['label', 'body-sm']];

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

  it('사용자 화면이 이 스타일을 가져오지 않는다 — 가져오는 곳은 어드민 셸과 운영 래퍼뿐이다', () => {
    const sources = walk(SRC).filter((file) => /\.(tsx?|css)$/.test(file) && !/\.test\./.test(file));
    const importers: string[] = [];
    const scopeUsers: string[] = [];
    for (const file of sources) {
      const content = readFileSync(file, 'utf8');
      const rel = path.relative(SRC, file).replace(/\\/g, '/');
      if (content.includes('admin-density.css')) importers.push(rel);
      if (/\.tsx?$/.test(file) && content.includes('AdminScopeWrapper')) scopeUsers.push(rel);
    }
    expect(importers.sort()).toEqual([
      'components/admin/admin-scope-wrapper.tsx',
      'components/admin/admin-shell.tsx',
    ]);
    expect(scopeUsers.sort()).toEqual([
      'app/admin/live/[id]/layout.tsx',
      'app/tournament-management/layout.tsx',
      'app/tournament-ops/layout.tsx',
      'components/admin/admin-scope-wrapper.tsx',
    ]);
  });

  it('어드민 글자 단계는 큰 쪽이 작아지지 않고, 같은 값은 DESIGN.md 에 적은 한 쌍(label = body-sm)뿐이다', () => {
    const global = sizes(globals);
    const admin = sizes(density);
    const scale = LADDER.map((step) => {
      const value = admin.get(`--font-size-${step}`) ?? global.get(`--font-size-${step}`);
      expect(value, `--font-size-${step} 값을 찾을 수 없다`).toBeDefined();
      return { step, value: value! };
    });
    for (let i = 1; i < scale.length; i += 1) {
      expect(scale[i].value, `${scale[i].step} 가 ${scale[i - 1].step} 보다 작아졌다`).toBeGreaterThanOrEqual(scale[i - 1].value);
    }
    const ties: string[][] = [];
    for (let i = 0; i < scale.length; i += 1) {
      for (let j = i + 1; j < scale.length; j += 1) {
        if (scale[i].value === scale[j].value) ties.push([scale[i].step, scale[j].step]);
      }
    }
    expect(ties).toEqual(ADMIN_TIES);

    const bullet = design.split('\n').find((line) => line.startsWith('- Admin density')) ?? '';
    for (const [a, b] of ADMIN_TIES) {
      expect(bullet, `DESIGN.md Admin density 에 ${a} = ${b} 예외가 적혀 있어야 한다`).toContain(`\`${a}\``);
      expect(bullet).toContain(`\`${b}\``);
    }
  });

  it('누름 자리 확장식은 짧은 컨트롤만 44px 로 늘리고 긴 컨트롤은 줄이지 않는다', () => {
    const rule = density.replace(/\/\*[\s\S]*?\*\//g, '').match(/\.tm-admin-hit::before\s*\{([^}]*)\}/);
    expect(rule, '.tm-admin-hit::before 규칙이 있어야 한다').not.toBeNull();
    const body = rule![1].replace(/\s+/g, ' ');
    expect(body).toContain("content: ''");
    expect(body).toContain('position: absolute');
    // min(0px, (h - 44px) / 2): h < 44 gives a negative inset (grows both axes), h >= 44 clamps to 0.
    expect(body).toContain('inset: min(0px, calc((100% - 44px) / 2))');
  });

  it('.tm-admin-hit 를 쓰는 소스는 같은 줄에 위치 지정 클래스를 둔다 — ::before 의 기준이 되는 호스트가 필요하다', () => {
    const POSITIONED = /\b(relative|absolute|fixed|sticky)\b/;
    const users = componentSources().filter(({ text }) => text.includes('tm-admin-hit'));
    expect(users.length).toBeGreaterThan(1);
    for (const { file, text } of users) {
      // AdminButton adds `relative` itself unless the caller positions it (see admin-button.test.tsx).
      if (file.replace(/\\/g, '/') === 'components/admin/admin-button.tsx') continue;
      for (const line of text.split('\n').filter((l) => l.includes('tm-admin-hit'))) {
        expect(line, `${file}: tm-admin-hit 옆에 relative·absolute 등이 없다`).toMatch(POSITIONED);
      }
    }
  });

  it('어드민 범위에서만 정의되는 변수는 var() 에 폴백을 달아 쓴다 — 셸 밖에서도 쓰는 컴포넌트가 깨지지 않게', () => {
    const rules = density.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]+\{/g, '');
    const scoped = new Set<string>();
    for (const [, selector, decls] of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!selector.includes('.tm-admin-scope')) continue;
      for (const [, name] of decls.matchAll(/(--admin-[a-z-]+)\s*:/g)) scoped.add(name);
    }
    expect(scoped.size).toBeGreaterThan(0);

    const bare: string[] = [];
    for (const { file, text } of componentSources()) {
      for (const [, name, close] of text.matchAll(/var\((--admin-[a-z-]+)\s*([,)])/g)) {
        if (scoped.has(name) && close === ')') bare.push(`${file}: ${name}`);
      }
    }
    expect(bare, '폴백 없는 var() 는 어드민 셸 밖에서 값이 비어 높이·간격이 사라진다').toEqual([]);
  });
});
