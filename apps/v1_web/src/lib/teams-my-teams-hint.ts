/**
 * /teams 맨 위 「내 팀」 줄이 있을지 기억해, 다음 방문의 불러오는 중 화면이 그 줄 자리를 잡을지 정한다. 팀 목록과 홈이 쓴다.
 * 줄은 로그인 확인과 `/me/teams` 답이 온 뒤에야 그려져서, 자리 없이 끼어들면 아래 목록 전체가 한 번 밀린다.
 *
 * 서버 HTML 은 누가 여는지 모르므로 자리(스켈레톤)를 항상 담고, 보일지는 `<html>` 의 속성과 CSS 가 정한다
 * (`.tm-my-team-reserve`, `lib/teams-recruit-strip-hint.ts` 와 같은 방식). 기억이 없으면(홈도 열지 않은 첫 방문·손님) 자리를 잡지 않는다 —
 * 줄이 없는 사람이 빈 칸을 보지 않게 하는 쪽이 기본이다. 사람마다 다른 값이라 로그아웃 때 지운다(`session-storage.ts`).
 */
export const TEAMS_MY_TEAMS_MEMORY_KEY = 'teameet.teams.my-teams';
export const TEAMS_MY_TEAMS_ATTRIBUTE = 'data-teams-my-teams';

/** 속한 팀이 있었다고 기억하면 `1`, 나머지는 `0`. 저장소를 못 써도 이 세션의 속성은 맞춘다. */
export function writeTeamsMyTeamsMemory(hasMyTeams: boolean) {
  document.documentElement.setAttribute(TEAMS_MY_TEAMS_ATTRIBUTE, hasMyTeams ? '1' : '0');
  try {
    if (hasMyTeams) window.localStorage.setItem(TEAMS_MY_TEAMS_MEMORY_KEY, '1');
    else window.localStorage.removeItem(TEAMS_MY_TEAMS_MEMORY_KEY);
  } catch (error) {
    console.warn('내 팀 줄 자리 기억을 저장하지 못했어요. 다음 방문은 자리를 잡지 않고 그려요.', error);
  }
}

/** 첫 페인트 전에 `<html>` 속성을 붙인다. 상수 문자열만 담는다(외부 입력 없음). 저장소를 못 읽으면 자리를 잡지 않는다(`0`). */
export const TEAMS_MY_TEAMS_INIT_SCRIPT = `(function(){var v='0';try{if(window.localStorage.getItem('${TEAMS_MY_TEAMS_MEMORY_KEY}')==='1')v='1';}catch(x){}document.documentElement.setAttribute('${TEAMS_MY_TEAMS_ATTRIBUTE}',v);})();`;
