/**
 * /teams 「팀원 모집 중」 줄이 지난 방문에 비어 있었는지 종목별로 기억해, 다음 방문의 불러오는 중 화면이 줄 자리를 잡을지 정한다.
 * 줄이 없는데 자리를 잡아 두면 답이 올 때 목록이 한 번 올라온다.
 *
 * 서버 HTML 은 기억을 모르므로 자리(스켈레톤)를 항상 담고, 숨길지는 `<html>` 의 속성과 CSS 가 정한다
 * (`.tm-recruit-strip-reserve`, 홈의 `lib/home-layout-hint.ts` 와 같은 방식). 첫 방문처럼 기억이 없으면 자리를 잡는다.
 * 기억은 「그 종목에 모집 중인 팀이 있나」뿐이라 사람마다 다르지 않다 — 로그아웃 때 지우지 않는다.
 */
export const TEAMS_RECRUIT_STRIP_MEMORY_KEY = 'teameet.teams.recruit-strip';
export const TEAMS_RECRUIT_STRIP_ATTRIBUTE = 'data-teams-recruit-strip';

/** 기억이 이만큼을 넘으면 주소로 들어온 임의 종목 값이 쌓인 것이라 비우고 다시 시작한다. */
const MAX_REMEMBERED_SPORTS = 20;

export const recruitStripSportKey = (sportId: string | undefined) => sportId || 'all';

function readMemory(): Record<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(TEAMS_RECRUIT_STRIP_MEMORY_KEY) ?? 'null');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'));
  } catch {
    return {};
  }
}

function setAttribute(reserve: boolean) {
  document.documentElement.setAttribute(TEAMS_RECRUIT_STRIP_ATTRIBUTE, reserve ? '1' : '0');
}

/** 이 종목 기억을 `<html>` 속성에 맞춘다 — 비어 있었다고 기억할 때만 `0`, 나머지는 자리를 잡는다. */
export function applyRecruitStripAttribute(sportKey: string) {
  setAttribute(readMemory()[sportKey] !== false);
}

export function writeRecruitStripMemory(sportKey: string, hasStrip: boolean) {
  const current = readMemory();
  const memory = Object.keys(current).length >= MAX_REMEMBERED_SPORTS && !Object.hasOwn(current, sportKey) ? {} : current;
  setAttribute(hasStrip);
  try {
    window.localStorage.setItem(TEAMS_RECRUIT_STRIP_MEMORY_KEY, JSON.stringify({ ...memory, [sportKey]: hasStrip }));
  } catch (error) {
    console.warn('팀 목록 모집 줄 기억을 저장하지 못했어요. 다음 방문은 자리를 잡아 그려요.', error);
  }
}

/**
 * 첫 페인트 전에 주소의 종목으로 `<html>` 속성을 붙인다. 상수 문자열만 담는다(외부 입력 없음).
 * 저장소를 못 읽거나 기억이 깨졌으면 자리를 잡는 쪽(`1`)이다.
 */
export const TEAMS_RECRUIT_STRIP_INIT_SCRIPT = `(function(){var v='1';try{var k=new URLSearchParams(window.location.search).get('sportId')||'all';var j=JSON.parse(window.localStorage.getItem('${TEAMS_RECRUIT_STRIP_MEMORY_KEY}')||'null');if(j&&typeof j==='object'&&j[k]===false)v='0';}catch(x){}document.documentElement.setAttribute('${TEAMS_RECRUIT_STRIP_ATTRIBUTE}',v);})();`;
