import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// 줄바꿈(CRLF/LF)과 무관하게 읽는다.
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n');
const ruleBody = (css: string, selector: string) => {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) return null;
  const open = css.indexOf('{', start);
  return css.slice(open + 1, css.indexOf('}', open)).replace(/\/\*[\s\S]*?\*\//g, '');
};

/**
 * 팀 상세 회원 탭 막대(정보·일정·기록·회비)는 스크롤해도 위에 붙는다. 데스크톱(≥1024)은 창이 스크롤하고
 * 64px 머리줄이 fixed 로 맨 위를 덮어서, top 0 이면 내렸을 때 탭 막대가 머리줄 밑에 통째로 가렸다(2026-12-05 alpha).
 */
describe('팀 상세 회원 탭 막대 — 데스크톱 붙는 위치', () => {
  it('데스크톱 머리줄 높이(64px) 바로 아래에 붙는다', () => {
    const NAV_TOKEN = 'var(--v1-desktop-nav-height)';
    expect(read('src/app/globals.css')).toMatch(/--v1-desktop-nav-height:\s*64px;/);

    const shell = read('src/app/desktop/_shell.css');
    // 데스크톱에서 켜지는 머리줄 규칙(display: flex 쪽)의 높이.
    const navRule = shell.match(/\.tm-desktop-nav \{\s*display: flex;[^}]*position: fixed;[^}]*\}/)?.[0];
    expect(navRule).toContain(`height: ${NAV_TOKEN};`);

    // 머리줄과 같은 토큰을 써야 둘 중 하나만 바뀌어도 탭 막대가 머리줄 밑으로 가리지 않는다.
    const teams = read('src/app/desktop/teams.css');
    expect(ruleBody(teams, '.tm-team-detail-desktop-main .tm-team-detail-tabs')).toContain(`top: ${NAV_TOKEN};`);
  });

  it('모바일·태블릿은 앱 상단바 아래 스크롤 영역 맨 위에 붙는다(앱 배너가 있으면 그 여백만큼 당긴다)', () => {
    expect(ruleBody(read('src/app/globals.css'), '\n.tm-team-detail-tabs')).toContain('top: var(--v1-sticky-top, 0px);');
  });
});
