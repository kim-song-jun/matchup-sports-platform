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

  /**
   * 2026-12-16 헤더 띠가 position: relative 이고 아래쪽을 ::after 로 카드 면에 번지게 덮는다. 본문 칸(로고·이름)에
   * 위치 지정이 없으면 띠 밑에 깔려 걸친 로고·이름이 번짐에 가려 흐려진다. z-index 는 위와 같은 이유로 주지 않는다.
   */
  it('헤더 띠에 걸친 로고·이름이 번짐에 가려지지 않게 본문 칸은 위치만 지정하고 z-index 는 주지 않는다', () => {
    expect(ruleBody('.tm-team-profile-cover')).toMatch(/position:\s*relative/);
    const main = ruleBody('.tm-team-profile-main');
    expect(main).not.toBeNull();
    expect(main).toMatch(/position:\s*relative/);
    expect(main).not.toMatch(/z-index/);
  });

  it('로고와 이름 묶음은 세로 가운데로 놓이고 로고가 헤더 띠에 걸치도록 위로 올린다', () => {
    const identity = ruleBody('.tm-team-profile-identity');
    expect(identity).toMatch(/align-items:\s*center/);
    expect(identity).toMatch(/margin-top:\s*-40px/);
    // 로고 칸이 따로 올라가면 가운데 정렬이 어긋난다 — 올리는 것은 묶음 한 곳뿐이다.
    expect(ruleBody('.tm-team-profile-logo')).not.toMatch(/margin-top/);
  });

  /**
   * 2026-12-17 팀 이름이 띠 아래쪽에 걸쳐 놓이는데 번짐이 맨 아래 25% 뿐이면 단체 사진·밤 사진 위에서 이름이 묻혔다.
   * 사진 위쪽 40% 는 그대로 두고 40% 지점부터 번지게 했다(글자 효과 없이 번짐 구간만 늘림).
   */
  it('사진 번짐은 40% 지점부터 시작하고 글자 효과는 쓰지 않는다', () => {
    const veil = ruleBody('.tm-team-profile-cover-photo::after');
    expect(veil).toMatch(/linear-gradient\(to bottom,\s*transparent 40%,\s*var\(--card-surface\) 100%\)/);
    for (const selector of ['.tm-team-profile-name', '.tm-team-profile-meta', '.tm-team-profile-chip']) {
      expect(ruleBody(selector)).not.toMatch(/text-shadow/);
    }
  });

  it('동그라미 버튼 모양은 바로 아래 버튼에만 준다(시트 안 버튼 제외)', () => {
    expect(ruleBody('.tm-team-profile-corner > .tm-btn')).toMatch(/border-radius:\s*var\(--radius-pill\)/);
    expect(css).not.toMatch(/\.tm-team-profile-corner \.tm-btn\s*\{/);
  });

  /** 2026-12-18 사용자 지시: 공유 버튼은 아이콘만 두고 흰 원(배경·그림자)을 없앤다. ⋯ 버튼은 그대로 동그라미다. */
  it('공유 버튼만 흰 원 배경·그림자가 없다', () => {
    const share = ruleBody('.tm-team-profile-corner > .tm-team-profile-share');
    expect(share).toMatch(/background:\s*transparent/);
    expect(share).toMatch(/box-shadow:\s*none/);
    expect(ruleBody('.tm-team-profile-corner > .tm-btn')).toMatch(/background:\s*var\(--card-surface\)/);
  });
});
