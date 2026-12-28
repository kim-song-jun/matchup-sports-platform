import { SESSION_ATTRIBUTE } from './home-layout-hint';
import { V1_SESSION_HINT_KEY, V1_USER_EMAIL_KEY, V1_USER_ID_KEY } from './session-storage';

// Same rule as hasStoredV1Session(): production reads only the hint, development only the dev-header identity.
const SESSION_CHECK = process.env.NODE_ENV === 'production'
  ? `s.getItem('${V1_SESSION_HINT_KEY}')==='active'`
  : `!!s.getItem('${V1_USER_ID_KEY}')||!!s.getItem('${V1_USER_EMAIL_KEY}')`;

/**
 * 첫 페인트 전에 `<html>` 에 로그인 힌트를 속성으로 붙인다(`lib/home-layout-hint.ts`).
 * 상수 문자열만 담는다(외부 입력 없음). 저장소를 못 읽으면 손님이다.
 */
export const HOME_LAYOUT_INIT_SCRIPT = `(function(){var m=false;try{var s=window.localStorage;m=${SESSION_CHECK};}catch(x){}document.documentElement.setAttribute('${SESSION_ATTRIBUTE}',m?'member':'guest');})();`;
