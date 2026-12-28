/**
 * 서버 렌더 HTML 은 누가 여는지 모르므로, 로그인한 사람에게만 필요한 모양(목록의 지역 자리 잡기)은 `<html>` 의 속성과 CSS 가 정한다.
 * 속성은 첫 페인트 전 인라인 스크립트(`HOME_LAYOUT_INIT_SCRIPT`)가 붙이고, `session-storage.ts` 가 저장할 때 같이 고친다.
 */
export const SESSION_ATTRIBUTE = 'data-v1-session';
