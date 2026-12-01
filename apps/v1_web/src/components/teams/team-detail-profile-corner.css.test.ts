import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// 줄바꿈(CRLF/LF)과 무관하게 읽도록 규칙 본문만 뽑는다.
const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\r\n/g, '\n');
const ruleBody = (selector: string) => {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) return null;
  const open = css.indexOf('{', start);
  return css.slice(open + 1, css.indexOf('}', open)).replace(/\/\*[\s\S]*?\*\//g, '');
};

/**
 * 팀 상세 배너 오른쪽 위 버튼(공유·⋯). ⋯ 메뉴 바텀시트는 포털 없이 이 버튼 옆에 그려진다.
 * 2026-12-01 alpha: 감싼 칸에 z-index 를 주자 시트가 그 쌓임 맥락에 갇혀 탭 막대·팀 채팅 버튼이 시트 위로 올라왔고,
 * 자손 선택자 버튼 규칙이 시트 닫기(X) 버튼에까지 동그라미·그림자를 붙였다.
 */
describe('팀 상세 배너 오른쪽 위 버튼 칸', () => {
  it('z-index 를 주지 않아 안에 그려지는 바텀시트를 가두지 않는다', () => {
    const body = ruleBody('.tm-team-profile-corner');
    expect(body).not.toBeNull();
    expect(body).toMatch(/position:\s*absolute/);
    expect(body).not.toMatch(/z-index/);
  });

  it('동그라미 버튼 모양은 바로 아래 버튼에만 준다(시트 안 버튼 제외)', () => {
    expect(ruleBody('.tm-team-profile-corner > .tm-btn')).toMatch(/border-radius:\s*var\(--radius-pill\)/);
    expect(css).not.toMatch(/\.tm-team-profile-corner \.tm-btn\s*\{/);
  });
});
