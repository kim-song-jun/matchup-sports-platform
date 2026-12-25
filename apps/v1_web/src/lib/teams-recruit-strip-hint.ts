/**
 * /teams 「팀원 모집 중」 줄이 지난 방문에 비어 있었는지 기억해, 다음 방문의 불러오는 중 화면이 줄 자리를 잡을지 정한다.
 * 줄이 없는데 자리를 잡아 두면 답이 올 때 목록이 한 번 올라온다.
 *
 * 서버 HTML 은 기억을 모르므로 자리(스켈레톤)를 항상 담고, 숨길지는 `<html>` 의 속성과 CSS 가 정한다
 * (`.tm-recruit-strip-reserve`, 홈의 `lib/home-layout-hint.ts` 와 같은 방식). 첫 방문처럼 기억이 없으면 자리를 잡는다.
 * 기억은 「모집 중인 팀이 있나」뿐이라 사람마다 다르지 않다 — 로그아웃 때 지우지 않는다.
 */
export const TEAMS_RECRUIT_STRIP_MEMORY_KEY = 'teameet.teams.recruit-strip';
export const TEAMS_RECRUIT_STRIP_ATTRIBUTE = 'data-teams-recruit-strip';

export function writeRecruitStripMemory(hasStrip: boolean) {
  document.documentElement.setAttribute(TEAMS_RECRUIT_STRIP_ATTRIBUTE, hasStrip ? '1' : '0');
  try {
    window.localStorage.setItem(TEAMS_RECRUIT_STRIP_MEMORY_KEY, JSON.stringify(hasStrip));
  } catch (error) {
    console.warn('팀 목록 모집 줄 기억을 저장하지 못했어요. 다음 방문은 자리를 잡아 그려요.', error);
  }
}

/**
 * 첫 페인트 전에 `<html>` 속성을 붙인다. 상수 문자열만 담는다(외부 입력 없음).
 * 저장소를 못 읽거나 기억이 깨졌으면 자리를 잡는 쪽(`1`)이다.
 */
export const TEAMS_RECRUIT_STRIP_INIT_SCRIPT = `(function(){var v='1';try{if(window.localStorage.getItem('${TEAMS_RECRUIT_STRIP_MEMORY_KEY}')==='false')v='0';}catch(x){}document.documentElement.setAttribute('${TEAMS_RECRUIT_STRIP_ATTRIBUTE}',v);})();`;
