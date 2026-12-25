import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import postcss from 'postcss';
import { afterEach, describe, expect, it } from 'vitest';

const globalsCss = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
const desktopShellCss = readFileSync(resolve(process.cwd(), 'src/app/desktop/_shell.css'), 'utf8');
const tournamentsCss = readFileSync(resolve(process.cwd(), 'src/app/desktop/tournaments.css'), 'utf8');

function appSourcesEnablingViewportFitCover(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return appSourcesEnablingViewportFitCover(path);
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.(test|spec)\./.test(entry.name)) return [];
    const source = readFileSync(path, 'utf8');
    return /viewportFit\s*:\s*['"]cover['"]|viewport-fit\s*=\s*cover/.test(source) ? [path] : [];
  });
}

describe('mobile floating action button layout', () => {
  it('keeps the FAB above both the bottom navigation and the native safe inset', () => {
    const rule = globalsCss.match(/\.tm-floating-fab\s*\{([^}]*)\}/)?.[1];

    expect(rule).toBeDefined();
    expect(rule).toMatch(
      /bottom:\s*calc\(var\(--v1-shell-bottom-nav-height\)\s*\+\s*var\(--v1-shell-safe-bottom\)\s*\+\s*var\(--v1-shell-fab-gap\)\)/,
    );
  });
});

// jsdom 은 cascade 를 계산하지 못한다. 요소에 매칭되는 globals.css 규칙의 선언값을 파일 순서대로
// 모으고, 마지막 값을 적용값으로 읽는다 — 스크롤 영역 규칙은 일반 → 예외(:has) 순서로, 뒤에 올수록
// 선택자가 더 구체적이도록 놓여 있다. 이 순서가 뒤집히면 아래 테스트가 깨진다.
const globalsRootRules: postcss.Rule[] = [];
postcss.parse(globalsCss).each((node) => {
  if (node.type === 'rule') globalsRootRules.push(node);
});

function declaredValues(element: Element, property: string, selectorNeedle: string): string[] {
  return globalsRootRules
    .filter((rule) => rule.selectors.some((selector) => selector.includes(selectorNeedle) && element.matches(selector)))
    .flatMap((rule) => rule.nodes.filter((node): node is postcss.Declaration => node.type === 'decl' && node.prop === property))
    .map((declaration) => declaration.value.trim());
}

describe('scroll area bottom edge and system inset', () => {
  const FRAME = (className: string, inner: string) => `<div class="tm-app-frame ${className}"><main class="tm-scroll-area">${inner}</main></div>`;
  const SAFE = 'var(--v1-shell-safe-bottom)';

  afterEach(() => {
    document.body.innerHTML = '';
  });

  // 안전영역을 스크롤 영역 바깥 간격(bottom)으로 쓰면 그 띠에는 아무것도 안 그려져 카드가 직선으로
  // 잘린다. 스크롤 영역은 화면 끝까지 닿고, 안전영역은 끝 여백(padding-bottom)으로 쓴다.
  it('runs a no-tab-bar scroller to the screen edge and reserves the inset as end padding', () => {
    document.body.innerHTML = FRAME('tm-app-frame-no-bottom', '<div>content</div>');
    const scroller = document.querySelector('.tm-scroll-area')!;

    expect(declaredValues(scroller, 'bottom', '.tm-scroll-area').at(-1)).toBe('0');
    expect(declaredValues(scroller, 'padding-bottom', '.tm-scroll-area').at(-1)).toBe(SAFE);
  });

  it.each([
    ['a page with its own fixed action bar', '<div class="tm-fixed-cta"></div>'],
    ['a chat room that lays out its own input bar', '<div class="tm-chat-room"></div>'],
  ])('does not reserve the inset twice on %s', (_name, inner) => {
    document.body.innerHTML = FRAME('tm-app-frame-no-bottom', inner);
    const scroller = document.querySelector('.tm-scroll-area')!;

    expect(declaredValues(scroller, 'bottom', '.tm-scroll-area').at(-1)).toBe('0');
    expect(declaredValues(scroller, 'padding-bottom', '.tm-scroll-area').at(-1)).toBe('0');
  });

  it('still stops a tab-bar scroller above the tab bar and leaves its end padding to the shell', () => {
    document.body.innerHTML = FRAME('', '<div>content</div>');
    const scroller = document.querySelector('.tm-scroll-area')!;

    expect(declaredValues(scroller, 'bottom', '.tm-scroll-area').at(-1)).toBe(
      'calc(var(--v1-shell-bottom-nav-height) + var(--v1-shell-safe-bottom))',
    );
    expect(declaredValues(scroller, 'padding-bottom', '.tm-scroll-area')).toEqual([]);
  });

  describe('auth screens', () => {
    const AUTH = (scrollClass: string) => `<div class="tm-auth-frame"><div class="tm-auth-scroll ${scrollClass}"></div></div>`;

    it('runs the auth scroller to the screen edge and reserves the inset as end padding', () => {
      document.body.innerHTML = AUTH('');
      const scroller = document.querySelector('.tm-auth-scroll')!;

      // inset: <top> <left/right> <bottom>
      expect(declaredValues(scroller, 'inset', '.tm-auth-scroll').at(-1)?.split(/\s+/)[2]).toBe('0');
      expect(declaredValues(scroller, 'padding-bottom', '.tm-auth-scroll').at(-1)).toBe(SAFE);
    });

    it('leaves the inset to the fixed action bar below an auth scroller that has one', () => {
      document.body.innerHTML = AUTH('tm-auth-scroll-with-cta');
      const scroller = document.querySelector('.tm-auth-scroll')!;

      expect(declaredValues(scroller, 'bottom', '.tm-auth-scroll').at(-1)).toMatch(/^var\(--tm-auth-cta-height/);
      expect(declaredValues(scroller, 'padding-bottom', '.tm-auth-scroll').at(-1)).toBe('0');
    });
  });
});

describe('Android bottom inset layout', () => {
  it('lets sheets in the admin shell cover the whole viewport (no app-frame width, no tab-bar gap)', () => {
    const rule = globalsCss.match(/\.tm-admin-shell \.tm-filter-scrim,\s*\.tm-admin-shell \.tm-filter-layer(?:,[^{]*)?\{([^}]*)\}/)?.[1];

    expect(rule).toBeDefined();
    expect(rule).toMatch(/bottom:\s*0;/);
    expect(rule).toMatch(/width:\s*100%;/);
    expect(rule).toMatch(/transform:\s*none;/);
  });
});

// jsdom 은 레이아웃·cascade 를 계산하지 못한다. 대신 실제 globals.css 의 규칙 선택자가 각 DOM
// 구조에서 시트에 매칭되는지를 본다 — 선택자가 시트를 못 찾는 결함(프레임 자손 전용 예외가
// 프레임 밖에 마운트된 시트에 안 걸림)은 이 수준에서 잡힌다. 매칭된 규칙 간의 우선순위와 실제
// 픽셀은 alpha 에서 확인한다.
describe('bottom sheet placement', () => {
  const rootRules: postcss.Rule[] = [];
  postcss.parse(globalsCss).each((node) => {
    if (node.type === 'rule') rootRules.push(node);
  });

  // 시트 클래스를 이름에 담은 선택자만 비교한다 — 파일 전체를 matches 에 넣으면 jsdom 이 모르는
  // 의사 요소(::view-transition-* 등)에서 던진다.
  const matchedValues = (element: Element, property: string) => {
    const className = `.${[...element.classList].find((name) => name.startsWith('tm-filter-'))}`;
    return rootRules
      .filter((rule) => rule.selectors.some((selector) => selector.includes(className) && element.matches(selector)))
      .flatMap((rule) => rule.nodes.filter((node): node is postcss.Declaration => node.type === 'decl' && node.prop === property))
      .map((declaration) => declaration.value.trim());
  };

  const SHEET = `<div class="tm-filter-scrim"></div><div class="tm-filter-layer"><section class="tm-filter-sheet"></section></div>`;
  const NAV = '<nav class="tm-bottom-nav"></nav>';

  // 앱 설치 시트(OpenInAppSheet)는 .tm-app-frame 의 형제로 마운트된다.
  const layouts: Record<string, { html: string; hasBottomNav: boolean }> = {
    'sheet beside a frame without a tab bar': { html: `<div class="tm-app-frame tm-app-frame-no-bottom"></div>${SHEET}`, hasBottomNav: false },
    'sheet on a route with no app frame at all': { html: SHEET, hasBottomNav: false },
    'sheet opened inside a frame without a tab bar': { html: `<div class="tm-app-frame tm-app-frame-no-bottom">${SHEET}</div>`, hasBottomNav: false },
    'sheet beside a frame with a tab bar': { html: `<div class="tm-app-frame">${NAV}</div>${SHEET}`, hasBottomNav: true },
    'sheet opened inside a frame with a tab bar': { html: `<div class="tm-app-frame">${NAV}${SHEET}</div>`, hasBottomNav: true },
  };

  afterEach(() => {
    document.body.innerHTML = '';
  });

  describe.each(Object.entries(layouts))('%s', (_name, { html, hasBottomNav }) => {
    it.each(['.tm-filter-scrim', '.tm-filter-layer'])('%s ends at the screen edge only when there is no tab bar to clear', (selector) => {
      document.body.innerHTML = html;
      const bottoms = matchedValues(document.querySelector(selector)!, 'bottom');

      if (hasBottomNav) {
        expect(bottoms).not.toContain('0');
        expect(bottoms.some((value) => value.includes('--v1-shell-bottom-nav-height'))).toBe(true);
      } else {
        expect(bottoms).toContain('0');
      }
    });

    it('adds the safe area to the sheet padding only when the sheet sits on the screen edge', () => {
      document.body.innerHTML = html;
      const paddings = matchedValues(document.querySelector('.tm-filter-sheet')!, '--tm-filter-sheet-pad-bottom');

      expect(paddings.length).toBeGreaterThan(0);
      expect(paddings.some((value) => value.includes('--v1-shell-safe-bottom'))).toBe(!hasBottomNav);
    });
  });
});

describe('shell bottom safe-area source', () => {
  // Without viewport-fit=cover a correct UA reports env(safe-area-inset-bottom) as 0, but some
  // in-app WebViews report a non-zero value anyway. Reading it would add that much dead space to
  // the end of every no-bottom-nav scroller and to the tab bar.
  it('does not read env(safe-area-inset-bottom) while the viewport has no viewport-fit=cover', () => {
    expect(appSourcesEnablingViewportFitCover(resolve(process.cwd(), 'src/app'))).toEqual([]);

    const declarations = [...globalsCss.matchAll(/--(?:v1-shell|teameet-native)-safe-bottom\s*:\s*([^;]+);/g)];
    expect(declarations.length).toBeGreaterThan(0);
    for (const [declaration] of declarations) {
      expect(declaration).not.toMatch(/env\(/);
    }
  });

  it('resolves the shell variable from the native shell value', () => {
    expect(globalsCss).toMatch(/--v1-shell-safe-bottom:\s*var\(--teameet-native-safe-bottom\);/);
  });

  it('uses --v1-shell-safe-bottom instead of env(safe-area-inset-bottom) across globals.css rules', () => {
    const rulesOnly = globalsCss.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(rulesOnly).not.toMatch(/env\(\s*safe-area-inset-bottom\b/);
  });
});

describe('keyboard viewport behavior', () => {
  it('keeps app and auth frames on the visual viewport with a normal 100dvh fallback', () => {
    expect(globalsCss).toMatch(
      /\.tm-app-frame\s*\{[^}]*height:\s*var\(--teameet-visual-viewport-height,\s*100dvh\)/,
    );
    expect(globalsCss).toMatch(
      /\.tm-auth-frame\s*\{[^}]*height:\s*var\(--teameet-visual-viewport-height,\s*100dvh\)/,
    );
  });

  it('changes fixed chrome and scroll bounds only while a browser or native keyboard is open', () => {
    expect(globalsCss).toMatch(
      /html\.tm-keyboard-open \.tm-bottom-nav,\s*html\[data-teameet-native-keyboard="open"\] \.tm-bottom-nav\s*\{\s*display:\s*none;/,
    );
    expect(globalsCss).toMatch(
      /html\.tm-keyboard-open \.tm-scroll-area,[^{]+\{[^}]*bottom:\s*0;[^}]*scroll-padding-block:/,
    );
    expect(globalsCss).toMatch(
      /html\.tm-keyboard-open \.tm-modal-panel,[^{]+\{[^}]*max-height:[^}]*overflow-y:\s*auto;/,
    );
  });
});

describe('keyboard viewport form actions', () => {
  it('keeps form actions in document flow and removes fixed-footer reserve while the keyboard is open', () => {
    expect(globalsCss).toMatch(
      /html\.tm-keyboard-open \.tm-scroll-area:has\(\.tm-create-shell\) \.tm-fixed-cta,\s*html\[data-teameet-native-keyboard="open"\] \.tm-scroll-area:has\(\.tm-create-shell\) \.tm-fixed-cta\s*\{[^}]*position:\s*static;[^}]*left:\s*auto;[^}]*bottom:\s*auto;[^}]*transform:\s*none;/,
    );
    expect(globalsCss).toMatch(
      /html\.tm-keyboard-open \.tm-scroll-area:has\(\.tm-create-shell\) \.tm-create-shell,\s*html\[data-teameet-native-keyboard="open"\] \.tm-scroll-area:has\(\.tm-create-shell\) \.tm-create-shell\s*\{[^}]*padding-bottom:\s*16px;/,
    );
  });
});

describe('data-nav-kind 선택자 형태 — 형태가 틀리면 조용히 발화하지 않는다', () => {
  // **주석을 걷어내고 본다.** 이 규칙들의 주석은 금지된 형태를 그대로 인용해 설명하므로,
  // 원문 그대로 스캔하면 설명문이 위반으로 잡힌다(실제로 한 번 걸렸다).
  const rulesOnly = globalsCss.replace(/\/\*[\s\S]*?\*\//g, '');

  // 이 두 규칙은 문법이 멀쩡해서 tsc·lint·유닛테스트가 전부 통과하는데도 **매칭되지 않는다**.
  // 실제로 그 상태로 배포돼 탭 전환에서 tm-page-slide 가 그대로 재생됐다(alpha 실측).
  // 화면 없이는 잡을 수 없는 결함이라 텍스트 계약으로 고정한다.

  it("'native'(iOS 셸의 popstate)는 old/new 뿐 아니라 group 까지 끈다(이름 지정만으로는 부족)", () => {
    // 이름을 지정(page-content)하면 root 스냅샷 교차 페이드와 group 리사이즈가 남는다.
    // 최소 재현: 기준 10건 · 이름 지정만 6건 · old/new(*) 2건 · group(*) 까지 0건.
    // iOS 엣지 스와이프는 네이티브가 이미 슬라이드를 그렸다. 웹이 또 그리면 두 겹.
    // VT 경로(old/new/group 전부)와 CSS 폴백 경로 양쪽에 native 가 있어야 한다.
    for (const part of ['old(*)', 'new(*)', 'group(*)']) {
      expect(rulesOnly).toMatch(new RegExp(`:root\\[data-nav-kind=["']native["']\\]::view-transition-${part.replace('(*)', '\\(\\*\\)')}`));
    }
    expect(rulesOnly).toMatch(/:root\[data-nav-kind=["']native["']\]\s+\.tm-page-transition-enter/);
  });

  it('CSS 폴백은 VT 미지원 환경에서만 적용된다(이중 재생 방지)', () => {
    // 선택자 형태를 고치기 전에는 폴백이 아무 데서도 안 돌았다. 고치고 나니 VT 지원
    // 브라우저에서도 함께 돌아 VT 슬라이드와 이중으로 겹쳤다(alpha 실측: push 이동에서
    // tm-page-fallback-push 와 -ua-view-transition-* 동시 발화). @supports 밖으로
    // 빠져나오면 그 이중 재생이 되살아난다.
    // 닫는 브레이스 앞의 공백·개행(\r\n, 들여쓰기)을 허용한다 — 포매팅만 바뀌어도
    // 깨지면 계약이 아니라 잡음이 된다. 같은 정규식을 match/replace 에 재사용한다.
    const GATE = /@supports\s+not\s*\(view-transition-name:[^)]*\)\s*\{[\s\S]*?[\r\n]\s*\}/;
    const gate = rulesOnly.match(GATE);

    expect(gate).not.toBeNull();
    expect(gate?.[0]).toContain('tm-page-fallback-push');
    expect(gate?.[0]).toContain('tm-page-fallback-pop');
    // 게이트 **밖**에 폴백이 남아 있으면 안 된다 — push·pop 둘 다 본다.
    const outside = rulesOnly.replace(GATE, '');
    expect(outside).not.toContain('tm-page-fallback-push var(');
    expect(outside).not.toContain('tm-page-fallback-pop var(');
  });

  it('view-transition 의사요소는 :root 에 붙여 쓴다(공백 금지)', () => {
    // 최소 재현(Chromium): `:root[x] ::view-transition-old(y)` 는 UA 애니메이션을 못 끄고
    // (2건 재생), `:root[x]::view-transition-old(y)` 만 끈다(0건). 공백은 자손 결합자인데
    // view-transition 의사요소는 그 방식으로 매칭되지 않는다.
    // 따옴표 종류(" vs ')는 이 규칙과 무관하다 — 형태만 본다.
    const spaced = rulesOnly.match(/:root\[data-nav-kind=[^\]]+\]\s+::view-transition-/g) ?? [];

    expect(spaced).toEqual([]);
  });

  it('실제 요소(.tm-page-transition-enter)는 반대로 자손 결합자로 겨냥한다', () => {
    // data-nav-kind 는 page-transition-controller 가 <html> 에만 단다. 이 요소 자신에게서
    // 찾는 형태(.tm-page-transition-enter[data-nav-kind=...])는 영원히 매칭되지 않는다.
    const onSelf = rulesOnly.match(/\.tm-page-transition-enter\[data-nav-kind=/g) ?? [];

    expect(onSelf).toEqual([]);
    expect(rulesOnly).toMatch(/:root\[data-nav-kind=["']tab["']\]\s+\.tm-page-transition-enter/);
  });

  it('push/pop 의 UA root leak 억제는 이름 없는 root 만 겨냥한다(와일드카드 금지 — F1)', () => {
    // native 는 (*) 와일드카드로 콘텐츠(page-content)까지 함께 죽이는 것이
    // 의도지만, push/pop 은 콘텐츠 슬라이드+페이드를 우리가 직접
    // 그린다 — 여기 (*) 를 쓰면 attribute 셀렉터의 specificity 가 이름-특정 규칙을 이겨
    // push/pop 고유의 전환 자체가 사라진다(적대 검증에서 확인된 회귀). 'root' 이름만
    // 명시적으로 좁혀야 한다.
    for (const kind of ['push', 'pop']) {
      for (const part of ['old(root)', 'new(root)', 'group(root)']) {
        expect(rulesOnly).toContain(`:root[data-nav-kind="${kind}"]::view-transition-${part}`);
      }
      // 이 kind 에 대해서는 (*) 형태가 단 하나도 있으면 안 된다 — 있으면 회귀.
      const wildcard = rulesOnly.match(
        new RegExp(`:root\\[data-nav-kind="${kind}"\\]::view-transition-(old|new|group)\\(\\*\\)`, 'g'),
      ) ?? [];
      expect(wildcard).toEqual([]);
    }
  });
});

describe('데스크톱(≥1024px) push/pop 은 슬라이드 없이 페이드 전용(D0안 B)', () => {
  const rulesOnly = globalsCss.replace(/\/\*[\s\S]*?\*\//g, '');

  it('VT 경로: --tm-slide-offset 을 push/pop(old/new) 양쪽에서 0으로 덮어쓴다', () => {
    // globals.css 에는 nav-kind 와 무관한 `@media (min-width: 1024px)` 블록이 이미 여러 개
    // 있다(레이아웃 등) — 파일 전체를 뒤지는 느슨한 정규식은 그 무관한 블록의 `{`부터
    // 시작해 수백 줄 뒤의 `--tm-slide-offset: 0;`까지 lazy 하게 이어붙여 "매칭됐다"고
    // 오판할 수 있다(이 미디어 쿼리 자체를 지워도 통과하는 vacuous 테스트가 된다). 그래서
    // 이 선택자 4개가 **연속으로 붙어** `--tm-slide-offset: 0;` 앞에 오는지, 그리고 그
    // 묶음이 `@media (min-width: 1024px) {` 로 시작하는지를 하나의 좁은 블록으로 검증한다.
    const idx = rulesOnly.indexOf(
      ':root[data-nav-kind="push"],\n  :root[data-nav-kind="push"]::view-transition-new(page-content),\n  :root[data-nav-kind="pop"],\n  :root[data-nav-kind="pop"]::view-transition-new(page-content) {\n    --tm-slide-offset: 0;',
    );

    expect(idx).toBeGreaterThan(-1);
    const preceding = rulesOnly.slice(Math.max(0, idx - 80), idx);
    expect(preceding).toMatch(/@media \(min-width:\s*1024px\)\s*\{\s*$/);
  });

  it('모바일(<1024px) 규칙(기본 --tm-slide-offset 값)은 그대로 남아 있다 — 미디어 쿼리 밖', () => {
    // 데스크톱 override 를 추가하면서 모바일 기본값 자체를 지우면 안 된다.
    expect(rulesOnly).toMatch(/:root\[data-nav-kind="push"\]\s*\{\s*--tm-slide-offset:\s*-24%;/);
    expect(rulesOnly).toMatch(/:root\[data-nav-kind="pop"\]\s*\{\s*--tm-slide-offset:\s*100%;/);
  });

  it('CSS 폴백(VT 미지원) 경로도 같은 폭에서 translateX 0 이 되도록 --tm-fallback-slide-offset 을 덮어쓴다', () => {
    // 폴백 keyframe 자체가 커스텀 프로퍼티를 참조하지 않으면(하드코딩 24px) 데스크톱에서
    // 절대 0 이 될 수 없다 — 두 가지를 모두 본다.
    expect(rulesOnly).toMatch(/@keyframes tm-page-fallback-push[\s\S]*?translateX\(var\(--tm-fallback-slide-offset,\s*24px\)\)/);
    expect(rulesOnly).toMatch(/@keyframes tm-page-fallback-pop[\s\S]*?translateX\(var\(--tm-fallback-slide-offset,\s*-24px\)\)/);

    // 이 override 는 반드시 VT 미지원 게이트(@supports not) **안**에 있어야 한다 — 밖에
    // 있으면 무해하지만, 안에 있어야 이 값이 실제로 쓰이는 곳과 같은 조건부 블록임이
    // 코드로 드러난다.
    const fallbackGate = rulesOnly.match(/@supports\s+not\s*\(view-transition-name:[^)]*\)\s*\{[\s\S]*?\n\}/);
    expect(fallbackGate).not.toBeNull();
    expect(fallbackGate![0]).toMatch(/--tm-fallback-slide-offset:\s*0px;/);
  });
});

describe('push/pop 콘텐츠 이중 페이드 억제(D2안 B, 그룹2/F2) — VT 지원 브라우저 한정', () => {
  const rulesOnly = globalsCss.replace(/\/\*[\s\S]*?\*\//g, '');

  it('VT 를 지원하는 브라우저에서만 .tm-content-enter 를 push/pop 에서 끈다', () => {
    // "@supports (view-transition-name: none)" — "not" 없는 형태만 잡는다. "not" 이
    // 있는 폴백 게이트와 혼동하면 이 테스트가 반대 걸 검증하게 된다.
    const positiveGate = rulesOnly.match(/@supports\s*\(view-transition-name:[^)]*\)\s*\{[\s\S]*?\n\}/);

    expect(positiveGate).not.toBeNull();
    const body = positiveGate![0];
    expect(body).toContain(':root[data-nav-kind="push"] .tm-content-enter');
    expect(body).toContain(':root[data-nav-kind="pop"] .tm-content-enter');
    expect(body).toMatch(/animation:\s*none;/);
  });

  it('VT 미지원 폴백 경로(@supports not)에서는 .tm-content-enter 를 절대 건드리지 않는다', () => {
    // 폴백에서 .tm-content-enter 가 유일한 진입 페이드다 — 여기서 꺼지면 콘텐츠가
    // 아예 페이드 없이 나타난다(이 저장소가 이미 겪은 사고의 반대 방향 재현).
    const fallbackGate = rulesOnly.match(/@supports\s+not\s*\(view-transition-name:[^)]*\)\s*\{[\s\S]*?\n\}/);

    expect(fallbackGate).not.toBeNull();
    expect(fallbackGate![0]).not.toContain('.tm-content-enter');
  });
});

describe('페이지 전환 래퍼(.tm-page-transition-enter)는 상시 스태킹 컨텍스트를 만들지 않는다 (W5 오버레이 가림)', () => {
  // 래퍼가 스태킹 컨텍스트면 그 안의 fixed 시트·모달은 z-index 와 무관하게 상단바·탭바·FAB·데스크톱
  // 내비 아래에 깔린다. jsdom 은 스태킹을 못 재므로 원인이 되는 두 선언의 형태를 고정한다.
  const rulesOnly = globalsCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const wrapperRules = [...rulesOnly.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selector, body]) => ({ selector: selector.trim(), body }))
    .filter((rule) => rule.selector.includes('.tm-page-transition-enter'));

  it('view-transition-name 은 전환 중 표시(:root[data-page-transition="active"]) 아래에서만 붙는다', () => {
    const naming = wrapperRules.filter((rule) => /view-transition-name\s*:/.test(rule.body));

    expect(naming.length).toBeGreaterThan(0);
    for (const rule of naming) {
      // 모바일에서는 이름이 스크롤 상자로 옮겨 가므로 상자 안의 래퍼, 상자를 품은 래퍼는 이름을 뗀다(none).
      const dropsName = /\.tm-scroll-area\s+\.tm-page-transition-enter$|\.tm-page-transition-enter:has\(\.tm-scroll-area\)$/.test(rule.selector);
      expect(rule.selector).toMatch(/^:root\[data-page-transition=["']active["']\]\s+(\.tm-scroll-area\s+)?\.tm-page-transition-enter(:has\(\.tm-scroll-area\))?$/);
      expect(rule.body).toMatch(dropsName ? /view-transition-name:\s*none/ : /view-transition-name:\s*page-content/);
    }
  });

  it('스크롤 상자(.tm-scroll-area)의 page-content 이름도 전환 중 표시 아래에서만 붙는다', () => {
    const named = [...rulesOnly.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .map(([, selector, body]) => ({ selector: selector.trim(), body }))
      .filter((rule) => /\.tm-scroll-area$/.test(rule.selector) && /view-transition-name:\s*page-content/.test(rule.body));

    expect(named.length).toBeGreaterThan(0);
    for (const rule of named) expect(rule.selector).toMatch(/^:root\[data-page-transition=["']active["']\]\s+\.tm-scroll-area$/);
  });

  // 데스크톱은 문서가 스크롤한다. group 이동을 끄고 옛 스냅샷을 누른 순간 스크롤만큼 올리지 않으면
  // 옛 목록이 그 거리만큼 아래로 쓸린다. 내비가 셸 이름표를 받지 않으면 올라간 옛 스냅샷이 내비를 덮는다.
  it('데스크톱 push 는 group 이동을 끄고 옛 스냅샷을 --tm-vt-old-shift 만큼 옮긴다', () => {
    const rules = [...rulesOnly.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
    const find = (selector: string) => rules.find((rule) => rule.selector === selector);

    const group = find(':root[data-nav-kind="push"]::view-transition-group(page-content)');
    expect(group?.body).toMatch(/animation:\s*none/);

    const old = find(':root[data-nav-kind="push"]::view-transition-old(page-content)');
    expect(old?.body).toMatch(/inset-block-start:\s*var\(--tm-vt-old-shift,\s*0px\)/);

    // 데스크톱 폭에서만 — 모바일은 스크롤 상자 이름표가 맡는다.
    const desktopBlocks = [...rulesOnly.matchAll(/@media\s*\(min-width:\s*1024px\)\s*\{([\s\S]*?)\n\}/g)].map(([, body]) => body);
    expect(desktopBlocks.some((body) => body.includes(':root[data-nav-kind="push"]::view-transition-group(page-content)'))).toBe(true);
  });

  it('데스크톱 상단 내비는 셸 이름표를 받고 old 를 숨긴다', () => {
    expect(rulesOnly).toMatch(/\.tm-desktop-nav\s*\{\s*view-transition-name:\s*tm-shell-desktopnav;?\s*\}/);
    expect(rulesOnly).toMatch(/::view-transition-group\(tm-shell-desktopnav\)/);
    const oldRule = [...rulesOnly.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, sel]) => sel.includes('::view-transition-old(tm-shell-desktopnav)'));
    expect(oldRule?.[2]).toMatch(/display:\s*none/);
  });

  // 배너가 전환 동안 제자리에 있으려면 이름표 + group 이동 끄기 + old 숨기기 + new 애니메이션 끄기가 모두 필요하다.
  // 하나만 빠져도 옛 배너 사진이 겹치거나 배너가 슬라이드·페이드한다.
  it('앱 설치 안내 배너 이름표는 group 이동을 끄고 old 를 숨기고 new 애니메이션을 끈다', () => {
    const name = 'tm-shell-open-in-app';
    const rules = [...rulesOnly.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
      selectors: selector.split(',').map((s) => s.trim()),
      body,
    }));
    const bodyFor = (pseudo: 'group' | 'old' | 'new') =>
      rules.find((rule) => rule.selectors.includes(`::view-transition-${pseudo}(${name})`))?.body;

    expect(rulesOnly).toMatch(new RegExp(`\\.tm-open-in-app-banner\\s*\\{\\s*view-transition-name:\\s*${name};?\\s*\\}`));
    expect(bodyFor('group')).toMatch(/animation:\s*none/);
    expect(bodyFor('old')).toMatch(/display:\s*none/);
    expect(bodyFor('new')).toMatch(/animation:\s*none/);
  });

  it('CSS 폴백 진입 애니메이션은 끝난 뒤 값을 붙잡지 않는다(fill both·forwards 금지)', () => {
    const animated = wrapperRules.filter((rule) => /animation\s*:/.test(rule.body) && !/animation\s*:\s*none/.test(rule.body));

    expect(animated.length).toBeGreaterThan(0);
    for (const rule of animated) expect(rule.body).not.toMatch(/\b(both|forwards)\b/);
  });
});

// 같은 view-transition-name 이 문서에 둘이면 전환이 InvalidStateError 로 취소돼 슬라이드가 사라진다.
// jsdom 은 cascade 를 못 계산하므로 실제 globals.css 의 이름 규칙을 DOM 에 대조하고 선택자 우선순위로
// 이긴 규칙을 고른다(이 파일의 이름 규칙이 쓰는 선택자 형태만 다룬다).
describe('전환 중 view-transition-name 은 문서에서 하나씩만 붙는다', () => {
  type NameRule = { selectors: string[]; name: string; media: 'all' | 'mobile' | 'desktop' };
  const nameRules: NameRule[] = [];
  postcss.parse(globalsCss).walkRules((rule) => {
    if (rule.selector.includes('::')) return;
    const decl = rule.nodes.find((node): node is postcss.Declaration => node.type === 'decl' && node.prop === 'view-transition-name');
    if (!decl) return;
    const parent = rule.parent;
    const media = parent?.type === 'atrule' && (parent as postcss.AtRule).name === 'media'
      ? ((parent as postcss.AtRule).params.startsWith('not all') ? 'mobile' : 'desktop')
      : 'all';
    nameRules.push({ selectors: rule.selectors, name: decl.value.trim(), media });
  });

  const specificity = (selector: string) => {
    const flat = selector.replace(/:(?:has|not|is)\(/g, '(');
    const ids = (flat.match(/#[\w-]+/g) ?? []).length;
    const classes = (flat.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+/g) ?? []).length;
    return ids * 10000 + classes * 100;
  };

  const effectiveName = (element: Element, viewport: 'mobile' | 'desktop') => {
    let best: { weight: number; name: string } | undefined;
    for (const rule of nameRules) {
      if (rule.media !== 'all' && rule.media !== viewport) continue;
      const weight = Math.max(-1, ...rule.selectors.filter((selector) => element.matches(selector)).map(specificity));
      if (weight >= 0 && (!best || weight >= best.weight)) best = { weight, name: rule.name };
    }
    return best?.name ?? 'none';
  };

  const shell = (inner: string) =>
    `<div class="tm-app-frame"><nav class="tm-desktop-nav"></nav><header class="tm-topbar"></header>` +
    `<main class="tm-scroll-area"><section class="tm-open-in-app-banner"></section>${inner}</main><nav class="tm-bottom-nav"></nav></div>`;
  const WRAPPER = (inner: string) => `<div class="tm-page-transition-enter">${inner}</div>`;

  // 모바일에서 page-content 를 받아야 하는 요소와, 데스크톱(문서 스크롤)에서 받는 요소.
  const structures = [
    { label: '셸이 래퍼 밖(대부분의 화면)', html: shell(WRAPPER('<p>본문</p>')), mobileOwner: '.tm-scroll-area', desktopOwner: '.tm-page-transition-enter' },
    { label: '래퍼가 셸 밖(전역 404)', html: WRAPPER(shell('<p>본문</p>')), mobileOwner: '.tm-scroll-area', desktopOwner: '.tm-page-transition-enter' },
    { label: '셸 없음(인증 화면)', html: WRAPPER('<div class="tm-auth-frame"></div>'), mobileOwner: '.tm-page-transition-enter', desktopOwner: '.tm-page-transition-enter' },
  ];

  for (const { label, html, mobileOwner, desktopOwner } of structures) {
    for (const viewport of ['mobile', 'desktop'] as const) {
      it(`${label} · ${viewport}: page-content 는 정확히 한 요소이고 다른 이름과 겹치지 않는다`, () => {
        document.documentElement.setAttribute('data-page-transition', 'active');
        document.body.innerHTML = html;

        const named = [...document.body.querySelectorAll('*')]
          .map((element) => ({ element, name: effectiveName(element, viewport) }))
          .filter(({ name }) => name !== 'none');
        const names = named.map(({ name }) => name);

        expect(new Set(names).size).toBe(names.length);
        const owner = named.filter(({ name }) => name === 'page-content');
        expect(owner).toHaveLength(1);
        expect(owner[0].element.matches(viewport === 'mobile' ? mobileOwner : desktopOwner)).toBe(true);
      });
    }
  }

  it('앱 설치 안내 배너는 page-content 가 아닌 자기 이름을 받아 슬라이드 밖에 남는다', () => {
    document.documentElement.setAttribute('data-page-transition', 'active');
    document.body.innerHTML = shell(WRAPPER('<p>본문</p>'));

    for (const viewport of ['mobile', 'desktop'] as const) {
      expect(effectiveName(document.querySelector('.tm-open-in-app-banner')!, viewport)).toBe('tm-shell-open-in-app');
    }
  });

  afterEach(() => {
    document.documentElement.removeAttribute('data-page-transition');
    document.body.innerHTML = '';
  });
});

describe('선수 카드 무한 루프 가시성 게이트 (pcard-infinite-loop-no-visibility-gate)', () => {
  it('data-loop-paused="true" 규칙이 스윕·크레스트·프레임 발광·오로라 네 요소를 전부 잡는다', () => {
    // use-loop-pause.ts 가 세팅하는 속성을 globals.css 가 실제로 소비하는지 —
    // 훅만 있고 CSS 규칙이 없으면(또는 반대로) 아무 일도 일어나지 않는다.
    const rule = globalsCss.match(
      /\.tm-player-card\[data-loop-paused="true"\][^{]*\{([^}]*)\}/,
    )?.[0];

    expect(rule).toBeDefined();
    expect(rule).toContain('.tm-pcard-face::after');
    expect(rule).toContain('.tm-pcard-crest');
    expect(rule).toContain('.tm-pcard-frame');
    expect(rule).toContain('.tm-pcard-fx');
    expect(rule).toMatch(/animation-play-state:\s*paused/);
  });
});

describe('카드 광택 스윕(tmCardSweep)은 left 가 아니라 transform 을 보간한다 (pcard-sweep-animates-left-not-transform)', () => {
  // `[^}]*` 류 정규식은 첫 번째 안쪽 블록에서 멈춘다(실측: 0%,62% 블록만 잡히고 88%,100% 는
  // 빠짐) — 중괄호를 세어 @keyframes 블록 전체를 자른다. 안 그러면 뒤 블록의 left 보간이
  // 남아 있어도 통과하는 vacuous 테스트가 된다.
  const sweepKeyframes = (): string | undefined => {
    const start = globalsCss.indexOf('@keyframes tmCardSweep');
    if (start < 0) return undefined;
    let depth = 0;
    for (let i = globalsCss.indexOf('{', start); i < globalsCss.length; i++) {
      if (globalsCss[i] === '{') depth++;
      else if (globalsCss[i] === '}' && --depth === 0) return globalsCss.slice(start, i + 1);
    }
    return undefined;
  };

  it('키프레임이 left 를 애니메이션하지 않는다 — 레이아웃 리플로우를 강제하지 않는다', () => {
    const keyframe = sweepKeyframes();

    expect(keyframe).toBeDefined();
    // 이 정규식은 `keyframe { ... left: ... }` 형태만 걸러낸다 — 정적 `left`
    // 는 .tm-pcard-face::after 규칙(키프레임 밖)에 남아 있어도 되고, 이 검증 대상이 아니다.
    expect(keyframe).not.toMatch(/left\s*:/);
    expect(keyframe).toMatch(/translateX\(/);
  });

  it('정적 left + translateX 궤적이 예전 left 보간 궤적(-80% → 160%, 부모 폭 기준)과 일치한다', () => {
    const rule = globalsCss.match(/\.tm-pcard-face::after\s*\{([^}]*)\}/)?.[1];
    const keyframe = sweepKeyframes();

    expect(rule).toBeDefined();
    expect(keyframe).toBeDefined();
    // 기준점: 예전 키프레임 0% 의 left 값. 예전 정적값(-85%)을 그대로 두면 궤적 전체가 5%W 밀린다.
    const staticLeft = Number(rule!.match(/left:\s*(-?[\d.]+)%/)![1]);
    const width = Number(rule!.match(/width:\s*([\d.]+)%/)![1]) / 100;
    const xs = [...keyframe!.matchAll(/translateX\((-?[\d.]+)%\)/g)].map((m) => Number(m[1]));
    // translateX 는 자기 폭(62%) 기준이므로 부모 기준으로 환산해 유효 위치를 구한다.
    const effective = xs.map((x) => staticLeft + x * width);
    expect(effective[0]).toBeCloseTo(-80, 0);
    expect(effective[effective.length - 1]).toBeCloseTo(160, 0);
  });

  it('translateX 가 rotate 보다 먼저(바깥쪽) 와야 순수 수평 이동이 된다 — 순서를 뒤집으면 원점을 도는 호가 된다', () => {
    const rule = globalsCss.match(/\.tm-pcard-face::after\s*\{([^}]*)\}/)?.[1];

    expect(rule).toMatch(/transform:\s*translateX\([^)]*\)\s*rotate\(18deg\)/);
  });
});

describe('home featured media band', () => {
  // 사진 없는 변형이 aspect-ratio 를 풀면 밴드가 내용만큼 자라, 같은 그리드 행의 사진
  // 카드가 텍스트만 위에 뜬 채 아래가 비어 보인다(alpha 실측 2026-09-07: 308 vs 152px).
  // 마크업 계약(카피는 밴드 밖)은 home-featured-slot.test.tsx 가 지키고, 여기서는
  // 그 마크업이 전제하는 **밴드 높이 고정**만 지킨다.
  it('keeps the photo-less variant on the same fixed aspect ratio as the photo variant', () => {
    const rule = globalsCss.match(/\.tm-home-featured-stack\s*\{([^}]*)\}/)?.[1];

    expect(rule).toBeDefined();
    expect(rule).not.toMatch(/aspect-ratio/);
    expect(rule).not.toMatch(/height/);
  });
});

describe('home featured graphic size', () => {
  // 3클래스 선택자라 기본 `.tm-match-sport-illustration`(132px)을 특이도로 이긴다 — 선언 순서에 기대지 않는다.
  const homeRule = '.tm-home-featured-stack .tm-match-hero-graphic .tm-match-sport-illustration';

  it('sizes the graphic to fit inside the 2:1 media band on both breakpoints', () => {
    // 밴드 높이는 카드 폭의 절반이다(alpha 데스크톱 실측 304px 폭 → 152px). 그래픽이 그보다
    // 크면 밴드가 밀려 커진다 — 그래서 128px 이하로 묶는다.
    //
    // width 만 보면 안 된다. 밴드를 실제로 밀어 올리는 건 height 이고, 이 그래픽은 정사각형이라
    // 둘 중 하나만 커져도 회귀가 된다(#1090 Copilot).
    const homeAt = globalsCss.indexOf(homeRule);
    expect(homeAt).toBeGreaterThan(-1);
    const block = globalsCss.slice(homeAt, homeAt + 400);
    // `min-width: 1024px`(미디어 쿼리)가 잡히지 않도록 선언 줄만 본다.
    const decls = [...block.matchAll(/\n\s*(width|height):\s*(\d+)px/g)].map((m) => ({ prop: m[1], px: Number(m[2]) }));

    // 기본(112px) + ≥1024(128px) 두 블록 × width/height = 4개.
    expect(decls).toHaveLength(4);
    expect(decls.filter((d) => d.prop === 'width')).toHaveLength(2);
    expect(decls.filter((d) => d.prop === 'height')).toHaveLength(2);
    decls.forEach(({ px }) => expect(px).toBeLessThanOrEqual(128));
  });
});

describe('세그먼트 탭 조작부 높이 — 기준 44px 밑으로 내려가지 않는다', () => {
  // 이 저장소의 조작부 기준은 44×44 이고, 같은 이유로 .tm-btn-sm 은 이미 40→44 로
  // 올려 둔 상태다("WS11 a11y 터치 타깃"). 세그먼트 탭의 sm 변형만 40px 로 남아
  // 있었는데, 유닛 테스트도 tsc 도 이런 건 못 잡는다 — 화면은 멀쩡히 그려지고
  // 손가락만 빗나간다. 그래서 CSS 계약으로 못 박는다.
  it('기본 탭이 44px 이상이다', () => {
    const rule = globalsCss.match(/\.tm-segmented-tab\s*\{([^}]*)\}/)?.[1];

    expect(rule).toBeDefined();
    const min = Number(rule!.match(/min-height:\s*(\d+)px/)?.[1]);
    expect(min).toBeGreaterThanOrEqual(44);
  });

  it('sm 변형은 높이를 낮추지 않는다 — 글자 크기만 줄인다', () => {
    const rule = globalsCss.match(/\.tm-segmented-tabs-sm \.tm-segmented-tab\s*\{([^}]*)\}/)?.[1];

    expect(rule).toBeDefined();
    // 높이 계열 속성을 아예 쓰지 않아야 기본값 44px 를 그대로 물려받는다.
    // max-height 까지 막는 이유는 회귀가 아니라 dead code 다 — 브라우저 실측상
    // min-height 가 max-height 를 이기므로(min-height:44 + max-height:40 → 44px)
    // 여기 max-height 를 적어도 높이는 안 줄어든다. 즉 아무 효과 없는 선언이
    // 남게 되고, 다음 사람은 그게 먹히는 줄 안다.
    expect(rule).not.toMatch(/(?:min-|max-)?height:/);
    expect(rule).toMatch(/font-size:/);
  });
});

describe('틴트 지면 위 보조 텍스트 대비 — grey600 은 흰 배경에서만 AA 를 넘는다', () => {
  // alpha 배포본 실측에서 나왔다. --grey600 은 흰 카드(4.62:1)에서만 AA 를 넘고,
  // 지면에 색이 조금이라도 깔리면 4.11~4.42 로 떨어진다. .tm-card-closed 가 이미
  // 같은 이유로 grey700 을 쓰고 있어, 그 방법을 같은 조건의 지면으로 넓혔다.
  const hex = (s: string) => {
    const m = globalsCss.match(new RegExp('--' + s + ':\\s*(#[0-9a-fA-F]{6})'));
    return m ? m[1] : null;
  };
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = (c: number[]) =>
    c
      .map((v) => v / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a: string, b: string) => {
    const [l1, l2] = [lum(rgb(a)), lum(rgb(b))];
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  it('문제가 실재한다 — grey600 은 grey50·grey100·blue50 위에서 AA 미달이다', () => {
    const g600 = hex('grey600');
    expect(g600).toBeTruthy();
    for (const surface of ['grey50', 'grey100', 'blue50']) {
      const bg = hex(surface);
      expect(bg, surface + ' 토큰을 찾지 못했다').toBeTruthy();
      expect(ratio(g600!, bg!), surface + ' 위 grey600').toBeLessThan(4.5);
    }
    // 흰 배경에서는 넘는다 — 그래서 전역 교체가 아니라 지면별 처방이어야 한다.
    expect(ratio(g600!, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('grey700 은 세 지면 모두 AA 를 넘는다', () => {
    const g700 = hex('grey700');
    expect(g700).toBeTruthy();
    for (const surface of ['grey50', 'grey100', 'blue50']) {
      expect(ratio(g700!, hex(surface)!), surface + ' 위 grey700').toBeGreaterThanOrEqual(4.5);
    }
  });

  // 셀렉터가 **어느 규칙에** 어떤 순서로 적혀 있는지는 계약이 아니다 — 각 지면이
  // 두 토큰을 올린다는 것만 본다. 목록 순서·줄바꿈·포매터 변경으로 깨지지 않게
  // 규칙 단위로 파싱해서 확인한다(#1104 Copilot).
  const rulesDeclaring = (prop: string, value: string) => {
    const selectors = new Set<string>();
    // 주석을 먼저 걷어낸다 — 규칙 앞 주석이 첫 셀렉터에 붙어 와 매칭을 깨뜨린다.
    const stripped = globalsCss.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selText, body] of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!new RegExp(prop + ':\\s*' + value).test(body)) continue;
      // `@media (...) { .foo,\n .bar` 처럼 at-rule 접두가 붙어 올 수 있다. 접두는
      // 마지막 `{` 뒤를 취해 걷어내되, **여러 줄 셀렉터 목록은 보존**해야 한다
      // (마지막 줄만 취하면 앞의 셀렉터를 통째로 잃는다 — 실제로 한 번 그랬다).
      for (const part of selText.split(',')) {
        const one = part.slice(part.lastIndexOf('{') + 1).trim();
        if (one) selectors.add(one);
      }
    }
    return selectors;
  };

  // hover 로 지면이 한 단계 눌리는 자리도 같이 본다. 이 클래스는 .tm-list-row 없이
  // 흰 지면에도 쓰여서(league awards) 평상시엔 올리지 않고 hover 일 때만 올린다 —
  // 그래서 위 it.each 목록이 아니라 별도로 확인한다.
  it('.tm-list-row-interactive 는 hover 일 때만 보조 텍스트 토큰을 올린다', () => {
    const hover = globalsCss.match(/\.tm-list-row-interactive:hover\s*\{([^}]*)\}/)?.[1];

    expect(hover, '.tm-list-row-interactive:hover 규칙을 찾지 못했다').toBeDefined();
    expect(hover).toMatch(/--text-caption:\s*var\(--grey700\)/);
    expect(hover).toMatch(/--text-muted:\s*var\(--grey700\)/);
    // 평상시 규칙에는 올리지 않는다 — 흰 지면에서는 grey600 이 이미 기준을 넘는다.
    expect(rulesDeclaring('--text-caption', 'var\\(--grey700\\)')).not.toContain('.tm-list-row-interactive');
  });

  it.each([
    '.tm-badge-grey',
    '.tm-segmented-tabs',
    '.tm-quick-grid',
    '.tm-match-summary-row',
    '.tm-team-card-corner-badge',
    '.tm-weather-strip',
    '.tm-player-card-progress',
    '.tm-list-row',
    '.tm-auth-profile-preview',
    '.tm-auth-segmented',
    '.tm-my-profile-head',
    '.tm-create-selected',
    // --grey100 지면(4.19:1) — 같은 규칙에서 배경과 글자색을 함께 정하는 넷
    '.tm-bk2-pill',
    '.tm-standings-rank',
    '.tm-review-card-avatar',
    '.tm-chat-system-message span',
  ])('%s 는 보조 텍스트 토큰을 grey700 으로 올린다', (selector) => {
    expect(rulesDeclaring('--text-caption', 'var\\(--grey700\\)')).toContain(selector);
    expect(rulesDeclaring('--text-muted', 'var\\(--grey700\\)')).toContain(selector);
  });
});

describe('대진표 예정 단계 라벨 대비 (2026-09-07 사용자 확정 B안)', () => {
  // 예정 단계 이름이 grey400 이라 흰 배경에서 2.01:1 이었다(alpha 실측) — 기준의 절반이다.
  // grey500 으로 한 단계만 올려도 3.04 라 미달이어서 grey700 까지 올렸다.
  // 원 안 숫자(.tm-hub-stage-dot)는 라벨과 중복이라 grey400 으로 두기로 했다
  // (docs/design/a11y-decisions.md 5번) — 그 결정이 살아 있는지도 함께 못 박는다.
  const hex = (name: string) =>
    globalsCss.match(new RegExp('--' + name + ':\\s*(#[0-9a-fA-F]{6})'))?.[1] ?? null;
  const lum = (h: string) =>
    [1, 3, 5]
      .map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a: string, b: string) => {
    const [l1, l2] = [lum(a), lum(b)];
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const colorOf = (selector: string) =>
    globalsCss.match(new RegExp('\\' + selector + '\\s*\\{[^}]*?color:\\s*var\\((--[a-z0-9-]+)\\)', 's'))?.[1] ?? null;

  it.each(['.tm-hub-stage-label', '.tm-hub-stage-label-done', '.tm-hub-stage-label-active', '.tm-hub-stage-sublabel-active'])(
    '%s 는 흰 배경에서 AA 를 넘는다',
    (selector) => {
      const token = colorOf(selector);

      expect(token, selector + ' 의 color 토큰을 찾지 못했다').toBeTruthy();
      const value = hex(token!.slice(2));
      expect(value, token + ' 값을 찾지 못했다').toBeTruthy();
      expect(ratio(value!, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('원 안 숫자는 grey400 그대로다 — 라벨과 중복이라 예외로 등재했다', () => {
    expect(colorOf('.tm-hub-stage-dot')).toBe('--grey400');
  });
});

describe('데스크톱(≥1024) 틴트 지면 위 보조 텍스트', () => {
  // 데스크톱은 모바일과 다른 CSS 파일을 쓴다 — 390 만 재던 스윕에서 빠져 있었고,
  // 1440 으로 재니 모든 페이지에 깔리는 푸터에서 나왔다(alpha 실측).
  const shellCss = readFileSync(resolve(process.cwd(), 'src/app/desktop/_shell.css'), 'utf8');
  const chatCss = readFileSync(resolve(process.cwd(), 'src/app/desktop/chat.css'), 'utf8');

  it('푸터 링크는 grey50 지면 위에서 AA 를 넘는 색을 쓴다', () => {
    const rule = shellCss.match(/\.tm-desktop-footer-links a\s*\{([^}]*)\}/)?.[1];

    expect(rule, '.tm-desktop-footer-links a 규칙을 찾지 못했다').toBeDefined();
    // grey600 은 grey50(#f9fafb) 위에서 4.42:1 이라 미달이다. grey700 이 6.81:1.
    expect(rule).toMatch(/color:\s*var\(--grey700\)/);
  });

  it('데스크톱 채팅 스레드 창은 보조 텍스트 토큰을 올린다', () => {
    // 이 셀렉터는 파일에 두 번 나온다 — 세 창 공용 레이아웃 규칙의 마지막 줄과,
    // 이 창 전용 토큰 규칙. 줄 시작(^)으로 찾으면 앞의 것이 잡히므로 규칙 단위로
    // 쪼개서 **셀렉터가 이것 하나뿐인** 규칙을 고른다.
    const stripped = chatCss.replace(/\/\*[\s\S]*?\*\//g, '');
    const own = [...stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
      ([, sel]) => sel.trim() === '.tm-chat-desktop-thread-pane',
    );

    expect(own, '.tm-chat-desktop-thread-pane 단독 규칙을 찾지 못했다').toBeDefined();
    expect(own![2]).toMatch(/--text-caption:\s*var\(--grey700\)/);
    expect(own![2]).toMatch(/--text-muted:\s*var\(--grey700\)/);
  });

  // 이 검사는 실제 사고에서 나왔다(#1110 Copilot). 토큰 override 를 넣으면서
  // `.tm-chat-mobile-pane, .tm-chat-desktop-workspace, .tm-chat-desktop-thread-pane`
  // 라는 **세 셀렉터 목록의 마지막 줄 앞에** 새 규칙을 끼워 넣는 바람에, 앞의 두
  // 셀렉터가 `display: contents` 를 잃고 대신 토큰 override 를 받았다. 모바일 채팅
  // 레이아웃이 깨지는 회귀인데 tsc·기존 테스트 어느 것도 잡지 못했다.
  it('대회 프로모 단계는 배경을 까는 그 규칙 안에서 토큰을 올린다', () => {
    const tournamentsCss = readFileSync(resolve(process.cwd(), 'src/app/desktop/tournaments.css'), 'utf8');
    // 이 배경은 미디어 쿼리 안에서만 깔린다 — 밖에서는 지면이 흰색이라 올릴 필요가 없다.
    // 그래서 "배경을 주는 규칙"과 "토큰을 올리는 규칙"이 같아야 조건이 어긋나지 않는다.
    const rule = [...tournamentsCss.matchAll(/\.tm-tournament-promo-step\s*\{([^}]*)\}/g)]
      .map(([, body]) => body)
      .find((body) => /background:\s*var\(--grey50\)/.test(body));

    expect(rule, '--grey50 배경을 주는 .tm-tournament-promo-step 규칙을 찾지 못했다').toBeDefined();
    expect(rule).toMatch(/--text-caption:\s*var\(--grey700\)/);
    expect(rule).toMatch(/--text-muted:\s*var\(--grey700\)/);
  });

  it('세 창의 display: contents 목록이 쪼개지지 않았다', () => {
    const rule = chatCss.match(
      /\.tm-chat-mobile-pane,\s*\.tm-chat-desktop-workspace,\s*\.tm-chat-desktop-thread-pane\s*\{([^}]*)\}/,
    )?.[1];

    expect(rule, '세 셀렉터가 한 규칙에 함께 있지 않다 — 목록이 쪼개졌을 수 있다').toBeDefined();
    expect(rule).toMatch(/display:\s*contents/);
    // 그 규칙에 토큰을 얹으면 모바일 창까지 바뀐다 — 지면이 grey50 인 것은 스레드 창뿐이다.
    expect(rule).not.toMatch(/--text-caption|--text-muted/);
  });
});

describe('인라인으로 지면 색을 까는 곳의 보조 텍스트 (.tm-on-tint)', () => {
  // 위 목록은 CSS 셀렉터가 있는 지면만 담는다. 지면 색을 인라인 style 로 까는 곳은
  // 겨냥할 셀렉터가 없어 목록에 못 넣으므로 이 표시 클래스를 함께 붙인다.
  it('표시 클래스가 보조 텍스트 토큰을 올린다', () => {
    const rule = globalsCss.match(/\.tm-on-tint\s*\{([^}]*)\}/)?.[1];

    expect(rule, '.tm-on-tint 규칙을 찾지 못했다').toBeDefined();
    expect(rule).toMatch(/--text-caption:\s*var\(--grey700\)/);
    expect(rule).toMatch(/--text-muted:\s*var\(--grey700\)/);
  });

  // 클래스만 있고 아무 데도 안 붙으면 아무것도 고쳐지지 않는다 — alpha 에서 실제로
  // 미달이 확인된 곳에 붙어 있는지 본다.
  //
  // **파일 어딘가에 있는지가 아니라 그 요소에 붙었는지를 본다**(#1114 Copilot).
  // `className="tm-on-tint"` 문자열만 찾으면 두 방향으로 틀린다: 클래스를 하나만 더
  // 붙여도(`"tm-on-tint tm-x"`) 가짜 red 가 나고, 엉뚱한 요소에 붙어 있어도 통과한다.
  // 틴트를 까는 **여는 태그 범위**를 잡아 그 안에 클래스가 있는지 확인한다.
  const openingTagsWithTint = (source: string, tag: string, tint: RegExp) =>
    (source.match(new RegExp('<' + tag + '[^>]*>', 'g')) ?? []).filter((one) => tint.test(one));

  it.each([
    ['src/components/tournaments/pending-review-card.tsx', 'Card', /var\(--tint-blue\)/, 1],
    ['src/app/tournaments/tournaments-list-client.tsx', 'Link', /var\(--blue50\)/, 1],
    // 프로필 수정·종목 설정·활동 지역 설정에는 blue50/red50 을 조건부로 까는 Card 가 하나씩 있다.
    // 하나만 붙이면 나머지는 그대로 미달로 남는다 — red50 은 4.02:1 로 blue50(4.11)보다 더 낮다.
    ['src/components/my/profile-edit-page-client.tsx', 'Card', /var\(--blue50\)/, 1],
    ['src/components/my/sports-settings-page-client.tsx', 'Card', /var\(--blue50\)/, 1],
    ['src/components/my/location-settings-page-client.tsx', 'Card', /var\(--blue50\)/, 1],
    ['src/components/teams/teams-page.tsx', 'div', /center\/cover.*var\(--grey50\)/, 1],
    ['src/app/tournaments/[id]/awards/awards-page-client.tsx', 'Card', /background: 'var\(--grey50\)', textAlign/, 2],
    ['src/components/users/public-profile-client.tsx', 'div', /var\(--surface-soft\)/, 1],
    ['src/app/tournaments/[id]/reviews/reviews-page-client.tsx', 'Card', /background: 'var\(--grey50\)', textAlign/, 1],
    // StateCard 는 tone 에 따라 --tint-grey/green/orange 셋을 깐다 — 배경이 변수라
    // 태그에서 잡히는 것은 `background: tint` 다. 한 곳이 셋을 다 만든다.
    ['src/components/matches/matches-page.tsx', 'Card', /background: tint/, 1],
    // 이 파일엔 grey50 카드가 하나다(에러 상태). "매치 없음" 카드는 팀 상세 개편(2026-11-26)으로 빠졌고,
    // 그 자리의 "참가 중인 경기 없음" 카드는 team-detail-profile.tsx 가 CSS 로 grey50 을 깔고 tm-on-tint 를 단다.
    ['src/components/teams/teams-page.tsx', 'Card', /background: 'var\(--grey50\)' \}\}/, 1],
    ['src/components/tournaments/tournament-event-hub-sections.tsx', 'Card', /var\(--grey50\)/, 1],
    // 이 파일의 grey50 Card 넷 — 참가 전 유의사항(모바일·데스크톱 두 벌) · 환불 정책 원문 ·
    // 대진표 준비 중. 표시 클래스를 고르는 조건에 넣으면 순환이 되므로 지면만으로 고른다.
    // 속성 순서·줄바꿈에 기대지 않도록 토큰 하나만 본다(Prettier 재포맷에 깨지지 않게).
    ['src/app/tournaments/[id]/tournament-detail-client.tsx', 'Card', /var\(--grey50\)/, 4],
    // 팀 매치 만들기 — 확인 카드 둘(grey50) · 권한 카드(grey50↔orange50) · 상태 카드.
    // StateCard 는 tone 표(STATE_CARD_TONE)로 --tint-grey/green/orange 를 까서 태그에서 잡히는 것은
    // `background: color.background` 다. 이 파일의 틴트 Card 는 넷이고 전부 표시가 붙어야 한다.
    ['src/components/team-matches/team-matches-page.tsx', 'Card', /var\(--(?:grey50|orange50)\)|background: color\.background/, 4],
    // 팀매치 상세 "지금 할 일" 카드(H6) — tone 표(TONE)로 --tint-blue/orange/green/grey 를 깐다.
    ['src/components/team-matches/team-match-now-card.tsx', 'section', /background: color\.background/, 1],
  ])('%s 의 틴트 %s 태그 %d개 전부에 표시 클래스가 붙어 있다', (file, tag, tint, count) => {
    const source = readFileSync(resolve(process.cwd(), file), 'utf8');
    const tinted = openingTagsWithTint(source, tag as string, tint as RegExp);

    expect(tinted.length, file + ' 의 틴트 태그 수가 달라졌다').toBe(count);
    // 클래스 목록 안에 있으면 된다 — 다른 클래스와 함께 써도 통과해야 한다.
    for (const one of tinted) expect(one).toMatch(/className="[^"]*\btm-on-tint\b/);
  });
});

describe('데스크톱 검색 화면의 틴트 지면', () => {
  // 모바일에서는 지면이 흰색이라 문제가 없고, 데스크톱에서만 --grey50 이 깔린다.
  // 그래서 처방도 배경을 주는 그 미디어 쿼리 안 규칙에 둔다(alpha 1440 실측 4.42:1).
  const searchCss = readFileSync(resolve(process.cwd(), 'src/app/desktop/search.css'), 'utf8');

  it.each([
    ['.tm-search-panel-col', /\.tm-search-panel-col\s*\{([^}]*background:\s*var\(--grey50\)[^}]*)\}/],
    ['.tm-search-results-col .tm-empty-state', /\.tm-search-results-col \.tm-empty-state\s*\{([^}]*)\}/],
  ])('%s 는 배경을 까는 규칙 안에서 토큰을 올린다', (_name, pattern) => {
    const rule = searchCss.match(pattern)?.[1];

    expect(rule, '배경을 까는 규칙을 찾지 못했다').toBeDefined();
    expect(rule).toMatch(/background:\s*var\(--grey50\)/);
    expect(rule).toMatch(/--text-caption:\s*var\(--grey700\)/);
    expect(rule).toMatch(/--text-muted:\s*var\(--grey700\)/);
  });
});

describe('파랑 히어로 지면 — 다크에서 그라디언트 끝이 밝아지지 않는다', () => {
  // 다크 팔레트는 --blue600 을 글자용으로 밝혔다(#2272eb → #5a9cf8). 같은 토큰이
  // 히어로 그라디언트와 풋살 아이콘 배지의 **지면**으로도 쓰여 그 위 흰 글씨·아이콘이
  // 2.78:1 까지 떨어졌다(alpha 실측). 지면은 별도 토큰으로 떼어 어두운 쪽을 지킨다.
  const luminance = (hex: string) =>
    [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrastWithWhite = (hex: string) => 1.05 / (luminance(hex) + 0.05);

  // 첫 ':root.dark' 는 33행 주석 안에 있다 — 실제 규칙(줄 첫머리 + 여는 중괄호)을 앵커로 쓴다.
  // 끝도 닫는 중괄호로 막는다. 파일 끝까지 자르면 **다른 규칙**의 선언이 대신 잡혀,
  // :root.dark 에서 선언이 사라져도 테스트가 통과한다.
  const darkStart = globalsCss.search(/^:root\.dark\s*\{/m);
  const darkEndIdx = globalsCss.indexOf('\n}', darkStart);
  const darkBlock = globalsCss.slice(darkStart, darkEndIdx);
  const darkEnd = darkBlock.match(/--brand-hero-gradient-end:\s*(#[0-9a-fA-F]{6})/)?.[1];

  it('다크의 지면 끝 값이 흰색 대비 4.5:1 을 넘는다', () => {
    expect(darkEnd, ':root.dark 에 --brand-hero-gradient-end 가 없다').toBeDefined();
    expect(contrastWithWhite(darkEnd as string)).toBeGreaterThanOrEqual(4.5);
  });

  it('다크에서 지면 끝이 --blue600 을 그대로 쓰지 않는다', () => {
    // 그대로 쓰면 다크 재정의(#5a9cf8)를 물려받아 2.78:1 로 돌아간다.
    expect(darkBlock).not.toMatch(/--brand-hero-gradient-end:\s*var\(--blue600\)/);
  });

  it('그라디언트는 지면 끝 토큰으로 조립된다', () => {
    expect(globalsCss).toMatch(
      /--brand-hero-gradient:\s*linear-gradient\(135deg,\s*var\(--blue500\)\s*0%,\s*var\(--brand-hero-gradient-end\)\s*100%\)/,
    );
  });

  it.each([
    'src/components/tournaments/tournament-promo-carousel.tsx',
    'src/components/home/tournament-hero-card.tsx',
    'src/components/home/featured-slot-skeleton.tsx',
    'src/components/admin/promo-card-preview.tsx',
    'src/app/tournaments/[id]/tournament-detail-client.tsx',
  ])('%s 는 그라디언트를 직접 쓰지 않고 토큰을 쓴다', (file) => {
    const source = readFileSync(resolve(process.cwd(), file), 'utf8');

    expect(source).toContain('var(--brand-hero-gradient)');
    expect(source).not.toMatch(/var\(--blue500\)(?:\s*0%)?,\s*var\(--blue600\)/);
  });

  it('풋살 계열 종목 배지도 지면 끝 토큰을 쓴다', () => {
    const accent = readFileSync(resolve(process.cwd(), 'src/lib/v1-sport-accent.ts'), 'utf8');

    expect(accent).not.toMatch(/gradientTo:\s*'var\(--blue600\)'/);
    expect((accent.match(/gradientTo:\s*'var\(--brand-hero-gradient-end\)'/g) ?? []).length).toBe(2);
  });
});

/**
 * 데스크톱 셸의 대비·히트박스 (2026-09-08 alpha 실측).
 *
 * 이 파일은 **데스크톱에서만** 적용되는데 유닛 테스트는 jsdom 이라 미디어 쿼리도 레이아웃도
 * 계산하지 않는다 — 그래서 여기서 깨져도 3000개 넘는 테스트가 전부 green 이었다.
 * 실제로 alpha 데스크톱 5화면 **전부**에서 아래 4개가 기준 미달이었고, 모바일에는 0건이었다.
 *
 * 특히 이 파일 안에서 **형제 요소는 이미 고쳐져 있었다** — `footer-links a` 는 같은 지면
 * (--grey50)에서 grey700 으로 올리며 그 이유를 주석으로 남겼고, `nav-avatar` 는 36px 박스로
 * 히트박스를 확보했다. 옆줄만 빠진 것이라, 값을 문자열로 고정해 다음에 또 빠지지 않게 한다.
 */
describe('desktop shell — contrast and hit targets', () => {
  const rule = (selector: string) => {
    // 선택자의 공백은 \s+ 로 느슨하게 — 포매터가 줄바꿈이나 여러 칸으로 바꿔도 안 깨진다.
    const escaped = selector
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\s+/g, '\\s+');
    const body = desktopShellCss.match(new RegExp(escaped + '\\s*\\{([^}]*)\\}'))?.[1];
    // 주석을 걷어낸다 — 안 걷으면 주석에 적은 `color: var(--grey500)` 같은 문구가
    // `.not.toMatch(/color:.../)` 에 걸려 오탐이 난다(#1143 Copilot).
    return body?.replace(/\/\*[\s\S]*?\*\//g, '');
  };

  it('활성 GNB 탭은 --blue500 이 아니라 --blue700 을 쓴다 (3.71 → 5.41)', () => {
    const r = rule('.tm-desktop-nav-tab[aria-current="page"]');
    expect(r).toBeDefined();
    expect(r).toMatch(/color:\s*var\(--blue700\)/);
    expect(r).not.toMatch(/color:\s*var\(--blue500\)/);
  });

  it('푸터 보조 텍스트 둘 다 형제 링크와 같은 --grey700 을 쓴다', () => {
    for (const sel of ['.tm-desktop-footer-tagline', '.tm-desktop-footer-copy']) {
      const r = rule(sel);
      expect(r, sel).toBeDefined();
      expect(r, sel).toMatch(/color:\s*var\(--grey700\)/);
      // 실측에서 각각 2.91 · 1.92 였던 값들.
      expect(r, sel).not.toMatch(/color:\s*var\(--grey(400|500|600)\)/);
    }
  });

  it('브랜드 링크가 44px 히트박스를 갖는다 — 형제 avatar 와 같은 기준', () => {
    const r = rule('.tm-desktop-nav-brand');
    expect(r).toBeDefined();
    expect(r).toMatch(/min-height:\s*44px/);
    // min-height 만 있고 display 가 inline 이면 세로가 안 늘어난다.
    expect(r).toMatch(/display:\s*inline-flex/);
  });

  it('이미 고쳐져 있던 형제들은 그대로다 — 이 PR 이 되돌리지 않았는지', () => {
    expect(rule('.tm-desktop-footer-links a')).toMatch(/color:\s*var\(--grey700\)/);
    expect(rule('.tm-desktop-footer-links a')).toMatch(/min-height:\s*44px/);
  });
});

/**
 * 아이콘 버튼 히트박스 (2026-09-08 alpha 실측).
 *
 * 둘 다 "크기를 정해 뒀는데 실제로는 그 크기가 아니었던" 경우다 — 선언을 읽는 것만으로는
 * 안 걸리고 렌더된 박스를 재야 보인다.
 */
describe('icon button hit targets', () => {
  // 규칙 본문에서 주석을 걷어낸다. 안 걷으면 **주석에 적은 클래스 이름**이 단언에 걸린다
  // (이 저장소는 주석이 식별자를 그대로 인용하는 편이라 실제로 한 번 걸렸다).
  const body = (css: string, selector: string) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = css.match(new RegExp('^' + escaped + '\\s*\\{([^}]*)\\}', 'm'));
    return m ? m[1].replace(/\/\*[\s\S]*?\*\//g, '') : undefined;
  };

  it('.tm-btn-icon 은 flex 컨테이너에서 눌리지 않는다', () => {
    // width:44px 를 써 뒀어도 flex-shrink 기본값(1)이 그것을 이긴다 —
    // 홈 날씨 카드의 새로고침 버튼이 세 폭 모두에서 44 미만이었다.
    const rule = body(globalsCss, '.tm-btn-icon');

    expect(rule).toBeDefined();
    expect(rule).toMatch(/width:\s*44px/);
    expect(rule).toMatch(/flex-shrink:\s*0/);
  });

  it('대회 프로모 점 버튼은 WCAG 2.5.8 의 24px 를 채우고 서로 겹치지 않는다', () => {
    const btn = body(tournamentsCss, '.tm-tournament-promo-dot-button');
    const row = body(tournamentsCss, '.tm-tournament-promo-dots');

    expect(btn).toBeDefined();
    expect(row).toBeDefined();

    const size = Number(btn?.match(/width:\s*(\d+)px/)?.[1]);
    const gap = Number(row?.match(/gap:\s*(\d+)(?:px)?/)?.[1]);
    expect(size).toBeGreaterThanOrEqual(24);
    expect(btn).toMatch(/height:\s*24px/);

    // 중심 간격 = 버튼 폭 + gap. 24 이상이어야 2.5.8 간격 요건을 만족한다.
    expect(size + gap).toBeGreaterThanOrEqual(24);

    // 44px 히트박스를 쓰면 이 줄에서는 서로 겹친다 — 그래서 .tm-tap-44 를 쓰지 않았다.
    expect(btn).not.toMatch(/tm-tap-44/);
  });

  it('보이는 점 자체는 그대로다 — 히트박스만 넓혔다', () => {
    const dot = body(tournamentsCss, '.tm-tournament-promo-dot');

    expect(dot).toBeDefined();
    expect(dot).toMatch(/width:\s*5px/);
  });
});

describe('필터 시트의 [닫기][적용하기] 줄은 시트 바닥 고정 영역이다 (W5-V1)', () => {
  // 시트는 max-height 안에서 스스로 스크롤한다. 버튼 줄이 스크롤 내용의 끝에 그냥 놓이면 옵션이 많은
  // 시트(390×844 개인 매치 필터)에서 버튼 아래가 접힌다. 줄은 시트의 직계 자식으로 바닥에 붙는다.
  const rulesOnly = globalsCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const ruleOf = (selector: string) =>
    [...rulesOnly.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, sel]) => sel.trim() === selector)?.[2];

  it('버튼 줄은 시트 바닥에 sticky 로 붙고, 시트 padding-bottom 만큼 바닥까지 덮는다', () => {
    const sheet = ruleOf('.tm-filter-sheet');
    const actions = ruleOf('.tm-filter-sheet > .tm-filter-actions');

    expect(sheet).toMatch(/--tm-filter-sheet-pad-bottom:\s*20px/);
    expect(sheet).toMatch(/padding:\s*12px var\(--v1-shell-page-x\) var\(--tm-filter-sheet-pad-bottom\)/);
    expect(actions).toMatch(/position:\s*sticky/);
    // sticky 기준선은 스크롤 컨테이너의 padding 안쪽이다 — bottom:0 이면 줄 아래 padding 띠로 옵션이 비친다(alpha 실측).
    expect(actions).toMatch(/bottom:\s*calc\(-1 \* var\(--tm-filter-sheet-pad-bottom\)\)/);
    expect(actions).toMatch(/margin:\s*16px 0 calc\(-1 \* var\(--tm-filter-sheet-pad-bottom\)\)/);
    expect(actions).toMatch(/padding:\s*4px 0 var\(--tm-filter-sheet-pad-bottom\)/);
    // 스크롤 중에는 버튼 줄 위 16px 에서 내용이 페이드로 사라지고, 클릭은 그 아래 내용으로 통과한다.
    const fade = ruleOf('.tm-filter-sheet > .tm-filter-actions::before');
    expect(fade).toMatch(/bottom:\s*100%/);
    expect(fade).toMatch(/height:\s*16px/);
    expect(fade).toMatch(/pointer-events:\s*none/);
    expect(actions).toMatch(/background:\s*var\(--bg\)/);
  });
});

describe('player card brand mark mask', () => {
  // teameet-mark-mask.webp 는 scripts/build-brand-mask.mjs 가 teameet-mark.png 의 알파만 옮겨 만든 무손실 WebP 다.
  const markPng = readFileSync(resolve(process.cwd(), 'public/brand/teameet-mark.png'));
  const maskWebp = readFileSync(resolve(process.cwd(), 'public/brand/teameet-mark-mask.webp'));

  it('masks every player card mark with the WebP, not the 93KB PNG', () => {
    const brandMasks = [...globalsCss.matchAll(/mask(?:-image)?\s*:[^;]*?url\(\s*['"]?(\/brand\/[^'")\s]+)/g)].map((m) => m[1]);
    expect(brandMasks.length).toBeGreaterThan(0);
    expect(new Set(brandMasks)).toEqual(new Set(['/brand/teameet-mark-mask.webp']));
  });

  it('was generated from the current brand mark at full resolution', () => {
    const sha = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');
    const regenerate = 'node apps/v1_web/scripts/build-brand-mask.mjs 로 마스크를 다시 만들고 출력된 해시로 고친다';
    expect(sha(markPng), `teameet-mark.png 가 바뀌었다 — ${regenerate}`).toBe(
      '3a1a6f889d0b9cb830c2978bbb81d915908f52b3264e7be0159f6efade65ec6a',
    );
    expect(sha(maskWebp), `teameet-mark-mask.webp 가 스크립트 출력과 다르다 — ${regenerate}`).toBe(
      'de0ab0705a40d6216aa7050d6c20cfa8a9314057a2c093edd19858fc991ade0c',
    );
    expect(maskWebp.toString('ascii', 8, 16)).toBe('WEBPVP8L');
    const bits = maskWebp.readUInt32LE(21);
    expect([(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]).toEqual([markPng.readUInt32BE(16), markPng.readUInt32BE(20)]);
  });
});

describe('필터 시트의 손잡이·제목·닫기는 스크롤해도 맨 위에 남는다', () => {
  // 시트는 통째로 스크롤한다(.tm-filter-sheet overflow-y). 머리가 일반 흐름이면 내용과 함께 화면 밖으로 나간다.
  const rulesOnly = globalsCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const ruleOf = (selector: string) =>
    [...rulesOnly.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, sel]) => sel.trim() === selector)?.[2] ?? '';
  const px = (rule: string, pattern: RegExp) => Number(rule.match(pattern)?.[1]);
  const withHandle = '.tm-filter-sheet:has(.tm-filter-sheet-handle) .tm-filter-sheet-head';

  it('손잡이와 머리가 sticky 이고, 내용이 비치지 않게 머리는 불투명하며 손잡이가 그 위에 온다', () => {
    const handle = ruleOf('.tm-filter-sheet-handle');
    const head = ruleOf('.tm-filter-sheet-head');

    expect(handle).toMatch(/position:\s*sticky/);
    expect(handle).toMatch(/top:\s*0/);
    expect(head).toMatch(/position:\s*sticky/);
    expect(head).toMatch(/background:\s*var\(--bg\)/);
    expect(px(handle, /z-index:\s*(\d+)/)).toBeGreaterThan(px(head, /z-index:\s*(\d+)/));
    expect(px(head, /z-index:\s*(\d+)/)).toBeGreaterThan(px(ruleOf('.tm-filter-sheet > .tm-filter-actions'), /z-index:\s*(\d+)/));
  });

  it('제자리 값으로 붙어서 스크롤이 없는 시트의 머리 위치는 그대로다', () => {
    const handle = ruleOf('.tm-filter-sheet-handle');
    const handleHeight = px(handle, /height:\s*(\d+)px/);
    const handleBottomGap = px(handle, /margin:\s*0 auto (\d+)px/);

    // sticky 기준선은 padding 안쪽이다. top 이 손잡이 높이+간격과 다르면 스크롤 전부터 제목이 밀리거나 겹친다.
    expect(px(ruleOf(withHandle), /top:\s*(\d+)px/)).toBe(handleHeight + handleBottomGap);
    expect(px(ruleOf('.tm-filter-sheet-head'), /top:\s*(\d+)/)).toBe(0);
  });

  it('머리 위쪽을 시트 끝까지 덮어 padding 띠와 손잡이 양옆으로 내용이 비치지 않는다', () => {
    const sheetPadTop = px(ruleOf('.tm-filter-sheet'), /padding:\s*(\d+)px/);
    const handle = ruleOf('.tm-filter-sheet-handle');
    const cover = ruleOf('.tm-filter-sheet-head::before');

    expect(px(ruleOf('.tm-filter-sheet-head'), /--tm-filter-sheet-head-cover:\s*(\d+)px/)).toBe(sheetPadTop);
    expect(px(ruleOf(withHandle), /--tm-filter-sheet-head-cover:\s*(\d+)px/)).toBe(
      sheetPadTop + px(handle, /height:\s*(\d+)px/) + px(handle, /margin:\s*0 auto (\d+)px/),
    );
    expect(cover).toMatch(/position:\s*absolute/);
    expect(cover).toMatch(/inset:\s*calc\(-1 \* var\(--tm-filter-sheet-head-cover\)\) calc\(-1 \* var\(--v1-shell-page-x\)\) 0/);
    expect(cover).toMatch(/z-index:\s*-1/);
    expect(cover).toMatch(/background:\s*var\(--bg\)/);
  });

  it('끌어서 닫는 시트의 규칙이 손잡이의 sticky 를 덮지 않고, 손잡이는 여전히 스크롤 대신 드래그를 받는다', () => {
    const dragHandle = ruleOf('.tm-scrollable-drag-sheet .tm-filter-sheet-handle');

    expect(dragHandle).not.toMatch(/position:/);
    expect(dragHandle).toMatch(/touch-action:\s*none/);
    expect(dragHandle).toMatch(/(^|\s)user-select:\s*none/);
  });

  it('키보드로 이동한 입력칸이 머리 아래에 가려지지 않게 스크롤 여백을 둔다', () => {
    expect(px(ruleOf('.tm-filter-sheet'), /scroll-padding-top:\s*(\d+)px/)).toBeGreaterThanOrEqual(80);
  });

  it('머리를 쓰는 화면은 모두 손잡이를 머리보다 먼저 그린다', () => {
    const sources = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return sources(path);
        return /\.tsx$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
      });
    const consumers = sources(resolve(process.cwd(), 'src'))
      .map((path) => ({ path, source: readFileSync(path, 'utf8') }))
      .filter(({ source }) => source.includes('className="tm-filter-sheet-head"'));

    expect(consumers.length).toBeGreaterThanOrEqual(10);
    for (const { path, source } of consumers) {
      const handleAt = source.indexOf('tm-filter-sheet-handle');
      expect(handleAt, path).toBeGreaterThanOrEqual(0);
      expect(handleAt, path).toBeLessThan(source.indexOf('className="tm-filter-sheet-head"'));
    }
  });
});

describe('bottom sheet scrim in operations shells', () => {
  it('covers the whole viewport (top included) inside the admin shell, the tournament-ops shell and admin-scoped portals', () => {
    const rule = globalsCss.match(
      /\.tm-admin-shell \.tm-filter-scrim,\s*\.tm-admin-shell \.tm-filter-layer,\s*\.tm-fullbleed-sheet-host \.tm-filter-scrim,\s*\.tm-fullbleed-sheet-host \.tm-filter-layer,\s*\.tm-filter-scrim\.tm-admin-scope,\s*\.tm-filter-layer\.tm-admin-scope\s*\{([^}]*)\}/,
    )?.[1];

    expect(rule).toBeDefined();
    expect(rule).toMatch(/top:\s*0/);
    expect(rule).toMatch(/bottom:\s*0/);
    expect(rule).toMatch(/width:\s*100%/);
    expect(rule).toMatch(/transform:\s*none/);
  });
});

describe('bracket loser row', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  // Row opacity drags the name and score below 4.5:1 (it was 3.76:1); the losing team is de-emphasised by text colour instead.
  it('never fades the row and greys its name and score with the muted text token', () => {
    document.body.innerHTML = '<div class="tm-bk2-row" data-loser="true"><span class="tm-bk2-name">A</span><span class="tm-bk2-score">0</span></div>';
    const row = document.querySelector('.tm-bk2-row')!;

    expect(declaredValues(row, 'opacity', '.tm-bk2-row')).toEqual([]);
    expect(declaredValues(document.querySelector('.tm-bk2-name')!, 'color', '.tm-bk2-name').at(-1)).toBe('var(--text-muted)');
    expect(declaredValues(document.querySelector('.tm-bk2-score')!, 'color', '.tm-bk2-score').at(-1)).toBe('var(--text-muted)');
  });

  it('keeps the winning row on the strong accent colours', () => {
    document.body.innerHTML = '<div class="tm-bk2-row" data-winner="true" data-won="true"><span class="tm-bk2-name">A</span></div>';

    expect(declaredValues(document.querySelector('.tm-bk2-name')!, 'color', '.tm-bk2-name').at(-1)).toBe('var(--blue700)');
  });
});

describe('하단탭 활성 pill 슬롯', () => {
  const slot = globalsRootRules.find((rule) => rule.selector === '.tm-bottom-nav-pill-slot');
  const valueOf = (property: string) => slot?.nodes.find((node): node is postcss.Declaration => node.type === 'decl' && node.prop === property)?.value.trim();

  // absolute 그리드 아이템은 끝 줄이 auto 이면 nav 의 padding 가장자리까지 늘어난다. 슬롯이 탭보다
  // 아래 패딩만큼 커지고, 슬롯 50% 를 기준으로 놓는 pill 이 아이콘 아래로 밀려 라벨에 걸친다.
  it('탭이 놓인 행에서 끝나도록 끝 줄을 명시한다', () => {
    expect(slot).toBeDefined();
    expect(valueOf('grid-row')).toMatch(/^1\s*\/\s*2$/);
  });

  // 슬롯은 탭 한 칸 폭의 투명 상자라, 그림자를 걸면 활성 칸 양옆에 세로 선이 생긴다.
  it('투명 슬롯 자체에는 그림자를 걸지 않는다', () => {
    expect(valueOf('box-shadow')).toBeUndefined();
  });
});

describe('로그인 하단 링크 누름 영역 간격', () => {
  const marginTop = (selector: string) => {
    const rule = globalsRootRules.find((candidate) => candidate.selector === selector);
    const value = rule?.nodes.find((node): node is postcss.Declaration => node.type === 'decl' && node.prop === 'margin-top')?.value.trim();
    return value ? Number.parseFloat(value) : Number.NaN;
  };

  // 회원가입(본문 한 줄)·이용약관/개인정보 처리방침(캡션 한 줄)·사업자 정보는 위아래로 이어지는 44px 누름 영역이다.
  // 줄 사이 간격이 이보다 좁으면 영역이 겹쳐, 겹친 띠를 누르면 DOM 에서 뒤에 오는 링크가 눌림을 가져간다.
  it('약관 줄은 회원가입 줄과 44px 누름 영역이 겹치지 않을 만큼 떨어져 있다', () => {
    expect(marginTop('.tm-auth-policy')).toBeGreaterThanOrEqual(24);
  });

  it('사업자 정보 링크는 약관 링크의 누름 영역 아래에서 시작한다', () => {
    expect(marginTop('.tm-auth-business-link')).toBeGreaterThanOrEqual(16);
  });
});

// jsdom 은 미디어 쿼리·레이아웃을 계산하지 못한다. 대신 실제 _shell.css 의 데스크톱 규칙이 어떤 DOM 에 매칭되는지와
// 값을 본다. 콘텐츠 영역이 한 화면 높이를 보장해야, 첫 그림 뒤 데이터가 늘어날 때 화면 안에 있던 푸터가 밀려나지 않는다.
describe('desktop shell — content area keeps the footer below the first screen', () => {
  const MIN_HEIGHT = 'calc(100dvh - var(--member-access-height, 0px) - var(--v1-desktop-nav-height))';
  const NAV_TOKEN = 'var(--v1-desktop-nav-height)';
  const isDesktopMedia = (node: postcss.Container | postcss.Document | undefined) =>
    node?.type === 'atrule' && /min-width:\s*1024px/.test((node as postcss.AtRule).params);

  const desktopRules: postcss.Rule[] = [];
  postcss.parse(desktopShellCss).walkRules((rule) => {
    if (isDesktopMedia(rule.parent)) desktopRules.push(rule);
  });
  const declared = (rule: postcss.Rule, property: string) =>
    rule.nodes.filter((node): node is postcss.Declaration => node.type === 'decl' && node.prop === property).map((node) => node.value.trim());
  const ruleFor = (selector: string) => desktopRules.find((rule) => rule.selectors.includes(selector));

  const minHeightOf = (element: Element) =>
    desktopRules
      .filter((rule) => rule.selectors.some((selector) => selector.includes('.tm-scroll-area') && element.matches(selector)))
      .flatMap((rule) => declared(rule, 'min-height'));
  const frame = (frameClass: string, inner = '<p>content</p>') =>
    `<div class="tm-app-frame ${frameClass}"><main class="tm-scroll-area">${inner}</main></div>`;
  const scrollArea = () => document.querySelector('.tm-scroll-area')!;

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('fills one screen below the nav in every app frame variant, on desktop widths only', () => {
    expect(ruleFor('.tm-app-frame > .tm-scroll-area:not(:has(.tm-chat-room))')).toBeDefined();
    for (const frameClass of ['', 'tm-app-frame-no-topbar', 'tm-app-frame-no-bottom']) {
      document.body.innerHTML = frame(frameClass);
      expect(minHeightOf(scrollArea()).at(-1), frameClass).toBe(MIN_HEIGHT);
    }

    // The mobile scroller is absolutely positioned: outside the desktop media only the base reset applies.
    document.body.innerHTML = frame('');
    expect(declaredValues(scrollArea(), 'min-height', '.tm-scroll-area').at(-1)).toBe('0');
  });

  it('only sizes the content area that is a direct child of the app frame', () => {
    document.body.innerHTML = '<div class="tm-app-frame"><div class="wrapper"><main class="tm-scroll-area"></main></div></div>';

    expect(minHeightOf(scrollArea()).at(-1)).toBe('0');
  });

  it('subtracts the admin banner height from the content area exactly as the frame does', () => {
    const memberAccessCss = readFileSync(resolve(process.cwd(), 'src/components/admin/member-access.css'), 'utf8');
    const banner = 'var(--member-access-height, 0px)';
    const frameMinHeight = memberAccessCss.match(/html\[data-member-access\]\s+\.tm-app-frame\s*\{[^}]*min-height:\s*([^;]+);/)?.[1];

    expect(frameMinHeight).toBe(`calc(100dvh - ${banner})`);
    expect(MIN_HEIGHT).toContain(banner);
  });

  it('leaves the chat room to size itself', () => {
    document.body.innerHTML = frame('tm-app-frame-no-bottom', '<section class="tm-chat-room"></section>');

    expect(minHeightOf(scrollArea()).at(-1)).toBe('0');
  });

  it('does not reach scroll containers outside the app frame (admin shell, auth frame)', () => {
    for (const html of [
      '<div class="tm-admin-shell"><main class="tm-scroll-area"></main></div>',
      '<div class="tm-auth-frame"><div class="tm-scroll-area"></div></div>',
      '<main class="tm-scroll-area"></main>',
    ]) {
      document.body.innerHTML = html;
      expect(minHeightOf(scrollArea()).at(-1), html).toBe('0');
    }
  });

  it('subtracts the same nav height the frame reserves and the nav occupies', () => {
    const navHeight = globalsCss.match(/--v1-desktop-nav-height:\s*([^;]+);/)?.[1];
    expect(navHeight).toBe('64px');

    // If these drifted apart the footer would no longer start exactly at the fold.
    expect(declared(ruleFor('.tm-app-frame')!, 'padding-top')).toEqual([NAV_TOKEN]);
    expect(declared(ruleFor('.tm-desktop-nav')!, 'height')).toEqual([NAV_TOKEN]);
  });
});
