import {
  DEFAULT_HOME_TOP_CARDS,
  HOME_CHAT_ATTRIBUTE,
  HOME_CHAT_ROW_LIMIT,
  HOME_FEATURED_ATTRIBUTE,
  HOME_FEATURED_HOLD_MAX_MS,
  HOME_FEATURED_UNKNOWN,
  HOME_HEIGHT_BLOCKS,
  HOME_HEIGHT_VARIABLE,
  HOME_HOLD_RELEASED_ATTRIBUTE,
  HOME_LAYOUT_MEMORY_KEY,
  HOME_MATCH_ATTRIBUTE,
  HOME_NEXT_ATTRIBUTE,
  HOME_REVIEWS_ATTRIBUTE,
  SESSION_ATTRIBUTE,
} from './home-layout-hint';
import { V1_SESSION_HINT_KEY, V1_USER_EMAIL_KEY, V1_USER_ID_KEY } from './session-storage';

// Same rule as hasStoredV1Session(): production reads only the hint, development only the dev-header identity.
const SESSION_CHECK = process.env.NODE_ENV === 'production'
  ? `s.getItem('${V1_SESSION_HINT_KEY}')==='active'`
  : `!!s.getItem('${V1_USER_ID_KEY}')||!!s.getItem('${V1_USER_EMAIL_KEY}')`;

/**
 * 첫 페인트 전에 `<html>` 에 로그인 힌트와 홈 자리 기억(카드 유무와 블록 높이)을 속성으로 붙인다(`lib/home-layout-hint.ts`).
 * 상수 문자열만 담는다(외부 입력 없음). 저장소를 못 읽으면 손님, 모양 기억이 깨졌으면 기본 모양 — 로그인 판정은 기억과 따로 한다.
 */
export const HOME_LAYOUT_INIT_SCRIPT = `(function(){var e=document.documentElement;var s,m=false;try{s=window.localStorage;m=${SESSION_CHECK};}catch(x){}e.setAttribute('${SESSION_ATTRIBUTE}',m?'member':'guest');var n=${DEFAULT_HOME_TOP_CARDS.nextGame},r='${DEFAULT_HOME_TOP_CARDS.pendingReviews}',f=${DEFAULT_HOME_TOP_CARDS.featured},c=${DEFAULT_HOME_TOP_CARDS.chatRooms},g=${DEFAULT_HOME_TOP_CARDS.featuredMatch};try{var j=JSON.parse(s.getItem('${HOME_LAYOUT_MEMORY_KEY}')||'null');if(j&&typeof j.nextGame==='boolean'&&(j.pendingReviews===null||j.pendingReviews==='single'||j.pendingReviews==='double')){n=j.nextGame;r=j.pendingReviews;if(typeof j.featured==='boolean')f=j.featured;if(Number.isInteger(j.chatRooms)&&j.chatRooms>=0&&j.chatRooms<=${HOME_CHAT_ROW_LIMIT})c=j.chatRooms;if(typeof j.featuredMatch==='boolean')g=j.featuredMatch;var h=j.heights;if(m&&h&&h.width===window.innerWidth)${JSON.stringify(HOME_HEIGHT_BLOCKS)}.forEach(function(b){if(typeof h[b]==='number')e.style.setProperty('${HOME_HEIGHT_VARIABLE}'+b,h[b]+'px');});}}catch(x){}e.setAttribute('${HOME_NEXT_ATTRIBUTE}',n?'1':'0');e.setAttribute('${HOME_REVIEWS_ATTRIBUTE}',r||'none');e.setAttribute('${HOME_FEATURED_ATTRIBUTE}',f===null?'${HOME_FEATURED_UNKNOWN}':f?'1':'0');e.setAttribute('${HOME_MATCH_ATTRIBUTE}',g?'1':'0');e.setAttribute('${HOME_CHAT_ATTRIBUTE}',String(c));if(m&&f===null&&location.pathname==='/home')setTimeout(function(){e.setAttribute('${HOME_HOLD_RELEASED_ATTRIBUTE}','1');},${HOME_FEATURED_HOLD_MAX_MS});})();`;
