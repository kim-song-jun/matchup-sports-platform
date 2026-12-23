import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHAT_LINK_PAGE_SEGMENTS, splitChatTextLinks, type ChatTextPart } from './chat-text-links';

const PROD = 'https://teameet.co.kr';
const ID = '9a190000-0000-4000-8000-0000000000d1';
const TOKEN = 'aB3_dE6-gH9jK2mN5pQ8sT1vW4yZ7cF0';
const split = (text: string, origin: string | null = PROD) => splitChatTextLinks(text, origin);
const text = (value: string): ChatTextPart => ({ kind: 'text', text: value });
const link = (value: string, href: string, internal: boolean): ChatTextPart => ({ kind: 'link', text: value, href, internal });
const links = (parts: ChatTextPart[]) => parts.filter((part) => part.kind === 'link');
const joined = (parts: ChatTextPart[]) => parts.map((part) => part.text).join('');

describe('splitChatTextLinks — 글 속 주소를 찾는다', () => {
  it('주소가 없는 글은 한 덩어리 글이고, 빈 글은 아무것도 내지 않는다', () => {
    expect(split('내일 7시에 모여요')).toEqual([text('내일 7시에 모여요')]);
    expect(split('')).toEqual([]);
  });

  it('우리 주소는 앱 안 경로로, 다른 주소는 절대 주소로 만든다', () => {
    expect(split(`https://teameet.co.kr/matches/${ID}`)).toEqual([link(`https://teameet.co.kr/matches/${ID}`, `/matches/${ID}`, true)]);
    expect(split('https://example.com/a?b=1')).toEqual([link('https://example.com/a?b=1', 'https://example.com/a?b=1', false)]);
  });

  it('www 짝꿍은 우리 주소이고, 다른 환경(alpha)과 다른 서브도메인은 밖으로 나가는 주소다', () => {
    expect(split(`https://www.teameet.co.kr/teams/${ID}`)[0]).toMatchObject({ internal: true, href: `/teams/${ID}` });
    expect(split(`https://alpha.teameet.co.kr/teams/${ID}`)[0]).toMatchObject({ internal: false, href: `https://alpha.teameet.co.kr/teams/${ID}` });
    expect(split('https://evil.teameet.co.kr/x')[0]).toMatchObject({ internal: false });
    expect(split('https://teameet.co.kr.evil.com/x')[0]).toMatchObject({ internal: false, href: 'https://teameet.co.kr.evil.com/x' });
  });

  it('alpha 에서는 alpha 주소가 앱 안 경로이고 운영 주소는 밖으로 나간다', () => {
    const alpha = 'https://alpha.teameet.co.kr';
    expect(split(`https://alpha.teameet.co.kr/matches/${ID}`, alpha)[0]).toMatchObject({ internal: true, href: `/matches/${ID}` });
    expect(split(`https://teameet.co.kr/matches/${ID}`, alpha)[0]).toMatchObject({ internal: false });
  });

  it('로컬 개발 주소는 포트까지 같아야 앱 안 경로이고, www 짝꿍은 없다', () => {
    const local = 'http://localhost:3013';
    expect(split(`http://localhost:3013/matches/${ID}`, local)[0]).toMatchObject({ internal: true });
    expect(split(`http://localhost:3014/matches/${ID}`, local)[0]).toMatchObject({ internal: false });
    expect(split(`http://www.localhost:3013/matches/${ID}`, local)[0]).toMatchObject({ internal: false });
  });

  it('내 주소를 모르면(서버 렌더 · 알 수 없음) 어떤 주소도 앱 안 경로로 만들지 않는다', () => {
    expect(split(`https://teameet.co.kr/matches/${ID}`, null)).toEqual([link(`https://teameet.co.kr/matches/${ID}`, `https://teameet.co.kr/matches/${ID}`, false)]);
  });

  it('http 로 쓴 우리 주소와 다른 포트는 우리 주소가 아니라 쓴 그대로 밖으로 나간다', () => {
    expect(split('http://teameet.co.kr/x')[0]).toMatchObject({ internal: false, href: 'http://teameet.co.kr/x' });
    expect(split('https://teameet.co.kr:8443/x')[0]).toMatchObject({ internal: false, href: 'https://teameet.co.kr:8443/x' });
  });

  it('호스트 대소문자와 경로 정규화는 가야 할 곳 기준이고, 보이는 글은 쓴 그대로다', () => {
    expect(split('HTTPS://TEAMEET.co.kr/a/../matches/1?x=1#h')).toEqual([link('HTTPS://TEAMEET.co.kr/a/../matches/1?x=1#h', '/matches/1?x=1#h', true)]);
  });

  it('초대 주소도 링크이고, 보이는 글은 보낸 사람이 쓴 그대로다', () => {
    expect(split(`들어와요 https://teameet.co.kr/invite/${TOKEN}`)).toEqual([text('들어와요 '), link(`https://teameet.co.kr/invite/${TOKEN}`, `/invite/${TOKEN}`, true)]);
  });

  it('주소가 여러 개면 순서대로 모두 링크로 만든다', () => {
    expect(split(`A https://example.com/1, B https://teameet.co.kr/matches/${ID}.\nC teameet.co.kr/teams/${ID}`)).toEqual([
      text('A '), link('https://example.com/1', 'https://example.com/1', false),
      text(', B '), link(`https://teameet.co.kr/matches/${ID}`, `/matches/${ID}`, true),
      text('.\nC '), link(`teameet.co.kr/teams/${ID}`, `/teams/${ID}`, true),
    ]);
  });
});

describe('splitChatTextLinks — 주소를 어디서 끊는가(서버 파서와 같은 규칙)', () => {
  const ADDRESSES = [`https://teameet.co.kr/matches/${ID}`, `https://example.com/a/b?c=1`, `teameet.co.kr/matches/${ID}`];

  // The server's share-link parser spec lists the same tails.
  it.each([
    ['조사', '에서 봐요'], ['긴 조사', '이 열려요'], ['주제 조사', '는 어때요'], ['마침표 전각', '。'], ['쉼표 전각', '，다음에'],
    ['느낌표 전각', '！'], ['물음표 전각', '？'], ['닫는 괄호 전각', '）'], ['모점', '、'], ['말줄임표 문자', '…'],
    ['전각 공백', '　다음에'], ['닫는 낫표', '」'], ['닫는 굽은 따옴표', '”'], ['이모지', '🔥'],
  ])('ASCII 가 아닌 첫 글자에서 끊는다: %s', (_label, tail) => {
    for (const address of ADDRESSES) {
      const parts = split(`${address}${tail}`);
      expect(links(parts)).toHaveLength(1);
      expect(links(parts)[0].text).toBe(address);
      expect(parts[parts.length - 1]).toEqual(text(tail));
    }
  });

  it.each([
    ['마침표', '.'], ['쉼표', ','], ['세미콜론', ';'], ['콜론', ':'], ['느낌표', '!'], ['물음표', '?'], ['닫는 괄호', ')'], ['닫는 대괄호', ']'], ['여러 개', ').'], ['여러 개 뒤 한글', '?!에서'],
  ])('끝의 ASCII 문장부호는 주소가 아니다: %s', (_label, tail) => {
    for (const address of ADDRESSES) {
      const parts = split(`보세요 ${address}${tail}`);
      expect(links(parts).map((part) => part.text)).toEqual([address]);
      expect(parts[parts.length - 1]).toEqual(text(tail));
    }
  });

  it('줄바꿈과 공백이 주소를 끊고, 앞뒤 괄호·따옴표는 주소에 들어가지 않는다', () => {
    expect(links(split('이거 봐\nhttps://example.com/a\n내일 가자')).map((part) => part.text)).toEqual(['https://example.com/a']);
    expect(links(split('(https://example.com/a)')).map((part) => part.text)).toEqual(['https://example.com/a']);
    expect(links(split('"https://example.com/a" 그리고')).map((part) => part.text)).toEqual(['https://example.com/a']);
  });

  it('주소 글자는 서버 파서와 같은 정의를 쓴다', () => {
    const server = readFileSync(join(__dirname, '../../../v1_api/src/chat/share-cards/share-link.parser.ts'), 'utf8');
    const web = readFileSync(join(__dirname, 'web-address.ts'), 'utf8');
    for (const shared of ['https?:\\/\\/(?:(?![<>"\'`])[\\x21-\\x7e])+', " '.,;:!?)]'.includes("]) {
      expect(server).toContain(shared);
      expect(web).toContain(shared);
    }
  });
});

describe('splitChatTextLinks — 스킴 없이 쓴 teameet 주소', () => {
  it.each(['teameet.co.kr', 'www.teameet.co.kr', 'alpha.teameet.co.kr', 'TEAMEET.co.kr', 'teameet.co.kr/', 'teameet.co.kr/matches/1?x=1#h'])('%s 는 https 주소로 읽는다', (address) => {
    const [part, ...rest] = split(`여기 ${address}`, null).slice(1);
    expect(rest).toEqual([]);
    expect(part).toMatchObject({ kind: 'link', text: address, internal: false });
    expect((part as { href: string }).href).toBe(new URL(`https://${address}`).href);
  });

  it('내 환경이면 앱 안 경로이고, 문장 끝 마침표·한글 조사는 주소가 아니다', () => {
    expect(split(`teameet.co.kr/matches/${ID}에서 만나요.`)).toEqual([link(`teameet.co.kr/matches/${ID}`, `/matches/${ID}`, true), text('에서 만나요.')]);
    expect(split('teameet.co.kr.')).toEqual([link('teameet.co.kr', '/', true), text('.')]);
    expect(split('주소teameet.co.kr/teams 로')[0]).toEqual(text('주소'));
    expect(split('주소teameet.co.kr/teams 로')[1]).toMatchObject({ kind: 'link', text: 'teameet.co.kr/teams' });
  });

  it('포트가 붙으면 그 포트까지가 주소이고, 우리 포트가 아니면 밖으로 나간다', () => {
    expect(split('teameet.co.kr:8443/x')).toEqual([link('teameet.co.kr:8443/x', 'https://teameet.co.kr:8443/x', false)]);
  });

  it.each([
    ['다른 서브도메인', 'foo.teameet.co.kr/x'],
    ['이름 앞에 글자가 붙은 호스트', 'evilteameet.co.kr/x'],
    ['하이픈 앞', 'my-teameet.co.kr/x'],
    ['점 앞', 'x.teameet.co.kr'],
    ['호스트가 더 이어짐', 'teameet.co.kr.evil.com/x'],
    ['호스트에 글자가 붙음', 'teameet.co.krx/y'],
    ['이메일 주소', 'me@teameet.co.kr'],
    ['프로토콜 상대 주소', '//teameet.co.kr/x'],
    ['다른 주소 안에 든 경로', 'evil.com/teameet.co.kr/x'],
    ['다른 이름', 'teameet.com/x'],
  ])('링크로 만들지 않는다: %s', (_label, value) => {
    expect(split(value)).toEqual([text(value)]);
  });
});

describe('splitChatTextLinks — 눌러서는 안 되는 것', () => {
  it.each([
    'javascript:alert(1)', 'javascript://teameet.co.kr/%0Aalert(1)', 'data:text/html,<script>alert(1)</script>', 'ftp://example.com/a',
    'mailto:me@example.com', 'file:///etc/passwd', 'vbscript:msgbox(1)', 'tel:01012345678', 'intent://scan/#Intent;scheme=zxing;end',
  ])('http(s) 가 아닌 주소는 링크가 아니다: %s', (value) => {
    expect(links(split(value))).toEqual([]);
    expect(joined(split(value))).toBe(value);
  });

  it('javascript: 뒤에 붙은 http 주소만 링크이고, 그 href 는 https 로 시작한다', () => {
    const [prefix, found] = split('javascript:https://example.com/a');
    expect(prefix).toEqual(text('javascript:'));
    expect(found).toMatchObject({ kind: 'link', href: 'https://example.com/a', internal: false });
  });

  it.each([
    ['아이디·비밀번호가 든 주소', 'https://user:pass@example.com/a'],
    ['우리 이름을 아이디로 쓴 주소', 'https://teameet.co.kr@evil.com/a'],
    ['우리 호스트의 아이디', 'https://user@teameet.co.kr/a'],
    ['잘못된 포트', 'https://example.com:99999/a'],
  ])('링크로 만들지 않는다: %s', (_label, value) => {
    expect(split(value)).toEqual([text(value)]);
  });

  it.each([
    ['로그인 화면', 'https://teameet.co.kr/login?redirect=/home'],
    ['프로토콜 상대 주소로 바뀌는 경로', 'https://teameet.co.kr/..//evil.com'],
    ['API 경로', 'https://teameet.co.kr/api/v1/auth/logout'],
    ['API 경로 정규화 뒤', 'https://teameet.co.kr/x/../api/v1/me'],
    ['업로드 경로', 'https://teameet.co.kr/uploads/a.png'],
    ['번들러 경로', 'https://teameet.co.kr/_next/static/a.js'],
    ['대문자 API 경로(Next 리라이트는 대소문자를 가리지 않는다)', 'https://teameet.co.kr/API/v1/me'],
    ['대문자 업로드·번들러 경로', 'https://teameet.co.kr/Uploads/a.png https://teameet.co.kr/_NEXT/static/a.js'],
    ['글자를 %로 쓴 API 경로', 'https://teameet.co.kr/%61pi/v1/me'],
    ['슬래시를 %로 쓴 API 경로', 'https://teameet.co.kr/api%2Fv1/me'],
    ['두 번 인코딩한 API 경로', 'https://teameet.co.kr/%2561pi/v1/me'],
    ['세 번 인코딩한 번들러 경로', 'https://teameet.co.kr/%25255Fnext/static/a.js'],
    ['끝없이 겹친 인코딩', 'https://teameet.co.kr/matches/%252525252525'],
    ['디코딩이 안 되는 %', 'https://teameet.co.kr/matches/%E0%A4%A'],
  ])('우리 주소여도 앱 안 이동으로 만들지 않는다: %s', (_label, value) => {
    expect(split(value)).toEqual([text(value)]);
  });

  it('퍼센트로 쓴 한글 경로와 쿼리의 %25 는 막지 않는다', () => {
    expect(split('https://teameet.co.kr/teams/%ED%8C%80?q=100%25')[0]).toMatchObject({ kind: 'link', internal: true, href: '/teams/%ED%8C%80?q=100%25' });
  });

});

describe('splitChatTextLinks — 우리 주소는 앱 페이지 목록에 있어야 링크다', () => {
  it.each([...CHAT_LINK_PAGE_SEGMENTS])('/%s/… 는 앱 안 링크다', (segment) => {
    expect(split(`https://teameet.co.kr/${segment}/x?y=1#z`)).toEqual([link(`https://teameet.co.kr/${segment}/x?y=1#z`, `/${segment}/x?y=1#z`, true)]);
  });

  it('홈(/)과 호스트만 쓴 주소도 앱 안 링크다', () => {
    expect(split('https://teameet.co.kr/')[0]).toMatchObject({ internal: true, href: '/' });
    expect(split('teameet.co.kr')[0]).toMatchObject({ internal: true, href: '/' });
  });

  // next.config redirects `/v1/:path*` to `/:path*` and rewrites /api, /uploads and /socket.io to the API, so a denylist
  // of those names is bypassed through the redirect; only a listed first segment is a link, anything else is plain text.
  it.each([
    ['구 /v1 주소가 API 로 이어지는 경로', 'https://teameet.co.kr/v1/api/v1/me'],
    ['구 /v1 주소가 로그인으로 이어지는 경로', 'https://teameet.co.kr/v1/login'],
    ['구 /v1 주소가 업로드로 이어지는 경로', 'https://teameet.co.kr/v1/uploads/a.png'],
    ['구 /v1 주소가 번들러 경로로 이어지는 경로', 'https://teameet.co.kr/v1/_next/static/a.js'],
    ['/v1 을 겹쳐 쓴 경로', 'https://teameet.co.kr/v1/v1/api/v1/me'],
    ['/v1 뒤의 정상 페이지도 목록에 없으니 글자', `https://teameet.co.kr/v1/matches/${ID}`],
    ['소켓 경로', 'https://teameet.co.kr/socket.io/?EIO=4&transport=polling'],
    ['슬래시 없는 소켓 경로', 'https://teameet.co.kr/socket.io'],
    ['OAuth 콜백', 'https://teameet.co.kr/callback/kakao?code=abc'],
    ['인증 흐름 화면', 'https://teameet.co.kr/auth/withdrawal-cancel?token=abc'],
    ['로그인·가입·온보딩', 'https://teameet.co.kr/signup https://teameet.co.kr/onboarding/sport'],
    ['계정 삭제 화면', 'https://teameet.co.kr/account-deletion'],
    ['라우트 핸들러(IndexNow 키·llms·well-known)', 'https://teameet.co.kr/indexnow/abcdefgh12345678 https://teameet.co.kr/llms.txt https://teameet.co.kr/.well-known/assetlinks.json'],
    ['IndexNow 키 파일 모양', 'https://teameet.co.kr/abcdefgh12345678.txt'],
    ['사이트 파일', 'https://teameet.co.kr/favicon.ico https://teameet.co.kr/robots.txt https://teameet.co.kr/sitemap.xml'],
    ['목록에 없는 이름', 'https://teameet.co.kr/apiary https://teameet.co.kr/nope/1'],
    ['대문자로 쓴 페이지 이름은 라우트가 아니다', `https://teameet.co.kr/Matches/${ID} https://teameet.co.kr/ADMIN/x`],
    ['글자를 %로 쓴 API 경로의 겹 인코딩', 'https://teameet.co.kr/%2561pi/v1/me'],
    ['슬래시를 %로 써서 페이지 뒤에 API 를 붙인 경로', 'https://teameet.co.kr/matches%2F..%2Fapi%2Fv1%2Fme'],
    ['점 구간(%2e)으로 API 로 빠져나가는 경로', 'https://teameet.co.kr/matches/%2e%2e/api/v1/me'],
    ['역슬래시로 이어 붙인 경로', 'https://teameet.co.kr/matches%5Capi'],
  ])('글자로만 남는다(링크도 외부 링크도 아니다): %s', (_label, value) => {
    expect(split(value)).toEqual([text(value)]);
  });

  it('세 번 인코딩한 정상 한글 경로는 안정될 때까지 디코딩해 목록과 맞춘다', () => {
    expect(split('https://teameet.co.kr/teams/%25ED%258C%2580')[0]).toMatchObject({ kind: 'link', internal: true, href: '/teams/%25ED%258C%2580' });
  });

  it('글자를 %로 쓴 페이지 이름은 디코딩해서 목록과 맞추고, 보낸 경로는 그대로 쓴다', () => {
    expect(split(`https://teameet.co.kr/%6Datches/${ID}`)[0]).toMatchObject({ kind: 'link', internal: true, href: `/%6Datches/${ID}` });
  });
});

describe('splitChatTextLinks — 글이 길어도', () => {
  it('어떤 입력에서도 조각을 이으면 쓴 글 그대로다', () => {
    const corpus = [
      `A https://teameet.co.kr/matches/${ID}에서, B teameet.co.kr/x). C javascript:alert(1) D https://user:p@x.com/ E`,
      '링크https://example.com/a링크 teameet.co.kr링크',
      'https://\nhttps://)\nteameet.co.kr:\n',
      '   \n\t  ',
      'https://example.com/a?x=<b>"q"\'s`',
    ];
    for (const value of corpus) expect(joined(split(value))).toBe(value);
  });

  it('2000자 글에 주소 수십 개가 있어도 모두 찾는다', () => {
    const value = Array.from({ length: 60 }, (_v, index) => `https://example.com/p/${index}`).join(' ');
    expect(links(split(value))).toHaveLength(60);
  });

  it('아주 긴 글에서도 오래 걸리지 않는다(역추적 폭주 없음)', () => {
    const started = performance.now();
    split('a'.repeat(200_000));
    split(' '.repeat(200_000));
    split('http://'.repeat(30_000));
    split('teameet.co.kr'.repeat(15_000));
    split('teameet.co.kr.'.repeat(15_000));
    split(`https://example.com/${'a'.repeat(200_000)}`);
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it('주소 하나가 아주 길어도 하나의 링크로, 글자는 그대로 둔다', () => {
    const address = `https://example.com/${'a'.repeat(5000)}`;
    expect(split(`${address}에서`)).toEqual([link(address, address, false), text('에서')]);
  });
});
