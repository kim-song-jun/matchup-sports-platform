import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, within } from '@testing-library/react';
import postcss from 'postcss';
import { describe, expect, it, vi } from 'vitest';
import { ActionMenuPopover } from './action-menu-popover';
import { ActionSheet, type ActionSheetAction } from './action-sheet';

vi.mock('next/navigation', () => ({ usePathname: () => '/chat/room-1' }));

const sheet = postcss.parse(readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8'));

/** Declarations of the top-level rules that name `selector`, later rules winning, as a custom-property scope. */
function rootScope(selector: string) {
  const scope = new Map<string, string>();
  sheet.each((node) => {
    if (node.type !== 'rule' || !node.selectors.includes(selector)) return;
    node.walkDecls((declaration) => { scope.set(declaration.prop, declaration.value.trim()); });
  });
  return scope;
}
const light = rootScope(':root');
const dark = new Map([...light, ...rootScope(':root.dark')]);

function resolveValue(value: string, scope: Map<string, string>): string {
  const reference = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  if (!reference) return value;
  const next = scope.get(reference);
  if (next === undefined) throw new Error(`${reference} is not defined`);
  return resolveValue(next, scope);
}
const token = (name: string, scope: Map<string, string>) => resolveValue(`var(${name})`, scope);

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The hover rules of the shared menu row: what they paint and which text tokens they change. */
function hoverRules() {
  const found: { declarations: Map<string, string>; inHoverMedia: boolean }[] = [];
  sheet.walkRules((rule) => {
    if (!rule.selectors.includes('.tm-menu-row:hover')) return;
    const parent = rule.parent;
    found.push({
      declarations: new Map(rule.nodes.filter((node): node is postcss.Declaration => node.type === 'decl').map((node) => [node.prop, node.value.trim()])),
      inHoverMedia: parent?.type === 'atrule' && /hover:\s*hover/.test((parent as postcss.AtRule).params),
    });
  });
  return found;
}
const hoverDeclarations = () => hoverRules()[0]?.declarations ?? new Map<string, string>();

describe('메뉴 행 hover 규칙', () => {
  it('하나뿐이고, 터치 기기가 탭 뒤에 남기는 가짜 hover 에는 걸리지 않는다', () => {
    const rules = hoverRules();

    expect(rules).toHaveLength(1);
    expect(rules[0].inHoverMedia).toBe(true);
  });

  it('올리지 않으면 라이트 hover 지면에서 설명 글자가 기준 아래다 — 올리는 규칙이 필요한 이유', () => {
    const surface = resolveValue(hoverDeclarations().get('background') ?? '', light);

    expect(contrast(token('--text-muted', light), surface)).toBeLessThan(4.5);
    expect(contrast(token('--text-caption', light), surface)).toBeLessThan(4.5);
  });

  describe.each([
    ['라이트', light],
    ['다크', dark],
  ] as const)('%s', (_name, scope) => {
    const surface = () => resolveValue(hoverDeclarations().get('background') ?? '', scope);

    it('hover 지면 위 설명 글자(--text-muted·--text-caption)가 4.5:1 이상이다', () => {
      for (const name of ['--text-muted', '--text-caption']) {
        const text = resolveValue(hoverDeclarations().get(name) ?? `var(${name})`, scope);
        expect(contrast(text, surface()), name).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('hover 지면 위 라벨(--text-strong, 삭제 계열 --red700)도 4.5:1 이상이다', () => {
      for (const name of ['--text-strong', '--red700']) {
        expect(contrast(token(name, scope), surface()), name).toBeGreaterThanOrEqual(4.5);
      }
    });
  });
});

describe('메뉴 행을 그리는 소비처는 모두 hover 규칙을 입는다', () => {
  const actions: readonly ActionSheetAction[] = [
    { key: 'mute', label: '이 방 알림 끄기', description: '새 메시지가 와도 알림을 보내지 않아요.', checked: false, onSelect: () => {} },
    { key: 'blocked', label: '채팅 차단 관리', description: '차단한 사용자를 확인해요.', onSelect: () => {} },
    { key: 'link', label: '방 정보', description: '방 상세로 가요.', href: '/chat/room-1/info' },
    { key: 'external', label: '지도 앱', description: '앱으로 열어요.', externalHref: 'kakaomap://route' },
    { key: 'leave', label: '채팅방 나가기', description: '목록에서 사라져요.', destructive: true, onSelect: () => {} },
  ];
  const rowsOf = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];

  // Row text is coloured with --text-muted, the token the hover rule raises: a row that uses another token or lacks
  // the class would keep the 4.19:1 text on hover.
  function expectHoverRows(rows: HTMLElement[]) {
    expect(rows).toHaveLength(actions.length);
    rows.forEach((row, index) => {
      expect(row, actions[index].label).toHaveClass('tm-menu-row');
      expect(within(row).getByText(actions[index].description ?? '').className, actions[index].label).toContain('text-[var(--text-muted)]');
    });
  }

  it('ActionSheet 의 버튼·스위치·링크 행', () => {
    render(<ActionSheet open title="채팅방 메뉴" actions={actions} onClose={() => {}} />);

    expectHoverRows(rowsOf('ul > li > :is(button, a)'));
  });

  it('ActionMenuPopover 의 메뉴 항목', () => {
    const anchor = document.createElement('button');
    render(
      <ActionMenuPopover
        label="채팅방 메뉴"
        actions={actions}
        align="end"
        anchorRef={{ current: anchor }}
        focusTrigger={() => {}}
        onClose={() => {}}
      />,
    );

    expectHoverRows(rowsOf('[role^="menuitem"]'));
  });
});
