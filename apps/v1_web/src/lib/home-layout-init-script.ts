import {
  DEFAULT_HOME_TOP_CARDS,
  HOME_LAYOUT_MEMORY_KEY,
  HOME_NEXT_ATTRIBUTE,
  HOME_REVIEWS_ATTRIBUTE,
  SESSION_ATTRIBUTE,
} from './home-layout-hint';
import { V1_SESSION_HINT_KEY, V1_USER_EMAIL_KEY, V1_USER_ID_KEY } from './session-storage';

// Same rule as hasStoredV1Session(): production trusts only the hint, development also the dev-header identity.
const DEV_IDENTITY_CHECK = process.env.NODE_ENV === 'production'
  ? ''
  : `||!!s.getItem('${V1_USER_ID_KEY}')||!!s.getItem('${V1_USER_EMAIL_KEY}')`;

/**
 * 첫 페인트 전에 `<html>` 에 로그인 힌트와 홈 맨 위 카드 기억을 속성으로 붙인다(`lib/home-layout-hint.ts`).
 * 상수 문자열만 담는다(외부 입력 없음). 저장소를 못 읽으면 손님으로 둔다 — 지금까지의 손님 화면과 같다.
 */
export const HOME_LAYOUT_INIT_SCRIPT = `(function(){var e=document.documentElement;try{var s=window.localStorage;var m=s.getItem('${V1_SESSION_HINT_KEY}')==='active'${DEV_IDENTITY_CHECK};var n=${DEFAULT_HOME_TOP_CARDS.nextGame},r='${DEFAULT_HOME_TOP_CARDS.pendingReviews}';var raw=s.getItem('${HOME_LAYOUT_MEMORY_KEY}');if(raw){var j=JSON.parse(raw);if(j&&typeof j.nextGame==='boolean'&&(j.pendingReviews===null||j.pendingReviews==='single'||j.pendingReviews==='double')){n=j.nextGame;r=j.pendingReviews;}}e.setAttribute('${SESSION_ATTRIBUTE}',m?'member':'guest');e.setAttribute('${HOME_NEXT_ATTRIBUTE}',n?'1':'0');e.setAttribute('${HOME_REVIEWS_ATTRIBUTE}',r||'none');}catch(x){e.setAttribute('${SESSION_ATTRIBUTE}','guest');}})();`;
