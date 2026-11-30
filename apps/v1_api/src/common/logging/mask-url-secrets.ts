/**
 * 주소의 경로에 실린 비밀을 로그에 남기기 전에 가린다. 대상은 캘린더 구독 주소(`/calendar/feed/<토큰>.ics`,
 * 폐기 전까지 만료가 없는 읽기용 비밀)와 팀 초대 링크(`/team-invite-links/<토큰>`, 웹 `/invite/<토큰>`,
 * 로그인·가입 redirect 값 안의 같은 경로 — 퍼센트 인코딩 1·2번 포함)다.
 *
 * 같은 규칙이 deploy/nginx*.conf 의 `teameet_log_request`·`teameet_log_referer` map 에도 있다 — 한쪽을 고치면 다른 쪽도 고친다
 * (같은 주소를 scripts/qa/test-nginx-token-mask.sh 와 mask-url-secrets.spec.ts 가 각각 검증한다).
 * OAuth 콜백(`/callback/*`)은 nginx 처럼 쿼리 전체를 가리지 않는다: 요청 경로는 쿼리를 버리고(loggableRequestPath),
 * 텍스트 안의 `code`·`state` 값은 mask-sensitive.ts 가 키 이름으로 가린다.
 */

const REDACTED = '[redacted]';

// 비밀이 끝나는 자리: 경로 구분자, 쿼리·해시 시작, 쿼리 구분자, 공백, 따옴표·괄호 같은 글을 감싸는 문자, 스택의 `:줄:열`.
// 퍼센트 인코딩(`%5F` 등)은 비밀의 일부로 보고 끝까지 가린다. 두 토큰의 문자는 `[A-Za-z0-9._-]` 라 `:` 가 들어 있지 않다.
const END = String.raw`/?#&:\s"'<>()\[\]{},;\\`;
const SECRET = `[^${END}]+`;

const CALENDAR_FEED = new RegExp(String.raw`(/calendar/feed/+)${SECRET}?(\.ics)?(?=[${END}]|$)`, 'gi');
const INVITE_LINK_API = new RegExp(String.raw`(/team-invite-links/+)${SECRET}`, 'gi');
const INVITE_PAGE = new RegExp(String.raw`((?:/|%2F|%252F)invite(?:/|%2F|%252F)+)${SECRET}`, 'gi');

export function maskUrlSecrets(text: string): string {
  return text
    .replace(CALENDAR_FEED, `$1${REDACTED}$2`)
    .replace(INVITE_LINK_API, `$1${REDACTED}`)
    .replace(INVITE_PAGE, `$1${REDACTED}`);
}

/** 요청 로그에 남길 경로: 쿼리스트링(PII)을 버리고 경로의 비밀을 가린다. */
export function loggableRequestPath(url: string): string {
  return maskUrlSecrets(url.split('?')[0]);
}
