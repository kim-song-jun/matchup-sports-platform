import { maskSensitive, maskSensitiveText, truncateForLog, SENSITIVE_KEYS } from './mask-sensitive';

describe('maskSensitive', () => {
  it('masks a top-level sensitive key', () => {
    const input = { password: 'hunter2', nickname: 'jun' };
    const result = maskSensitive(input);
    expect(result).toEqual({ password: '[REDACTED]', nickname: 'jun' });
  });

  // 키 이름이 안전해 보여도 값 안에 시크릿이 박혀 오는 자리가 있다. referer 헤더가
  // 대표적이다 — 카카오 콜백 URL이 통째로 담겨 인가코드가 값 안쪽에 들어온다.
  it('scrubs secrets embedded inside string values whose key is not sensitive', () => {
    const masked = maskSensitive({
      referer: 'https://alpha.teameet.co.kr/callback/kakao?code=REAL_AUTH_CODE&state=xyz',
      note: 'no secret here',
    });

    expect(masked.referer).not.toContain('REAL_AUTH_CODE');
    // OAuth state 는 CSRF 토큰이라 콜백 URL 에서는 함께 가린다.
    expect(masked.referer).not.toContain('xyz');
    expect(masked.referer).toContain('code=[REDACTED]');
    expect(masked.referer).toContain('state=[REDACTED]');
    // 시크릿이 없는 문자열은 건드리지 않는다.
    expect(masked.note).toBe('no secret here');
  });

  // state 는 대회·분쟁 상태 등 이 코드베이스에서 흔한 필드명이다. URL 에서만 가리고
  // 객체 필드는 그대로 둬야 조사에 필요한 값이 남는다.
  it('keeps a plain object field named state — only the OAuth callback URL form is scrubbed', () => {
    const masked = maskSensitive({ state: 'in_progress', dispute: { state: 'filed' } });

    expect(masked.state).toBe('in_progress');
    expect(masked.dispute.state).toBe('filed');
  });

  // HTTP 헤더는 `set-cookie`·`x-api-key`처럼 하이픈으로 오고 JS 객체는 camelCase 로 온다.
  // 표기가 다르다고 마스킹을 빠져나가면 안 된다.
  it('matches keys regardless of hyphen/underscore/camelCase spelling', () => {
    const masked = maskSensitive({
      'set-cookie': 'teameet_v1_session=abc; Path=/',
      set_cookie: 'another=def',
      setCookie: 'third=ghi',
      Authorization: 'Bearer xyz',
    });

    expect(masked['set-cookie']).toBe('[REDACTED]');
    expect(masked.set_cookie).toBe('[REDACTED]');
    expect(masked.setCookie).toBe('[REDACTED]');
    expect(masked.Authorization).toBe('[REDACTED]');
  });

  it('masks sensitive keys nested inside objects', () => {
    const input = {
      user: {
        profile: { phoneNumber: '010-1234-5678', nickname: 'jun' },
      },
    };
    const result = maskSensitive(input);
    expect(result).toEqual({
      user: { profile: { phoneNumber: '[REDACTED]', nickname: 'jun' } },
    });
  });

  it('masks sensitive keys inside objects contained in arrays', () => {
    const input = {
      items: [
        { token: 'abc.def.ghi', label: 'a' },
        { label: 'b', accessToken: 'xyz' },
      ],
    };
    const result = maskSensitive(input);
    expect(result).toEqual({
      items: [
        { token: '[REDACTED]', label: 'a' },
        { label: 'b', accessToken: '[REDACTED]' },
      ],
    });
  });

  it('matches sensitive keys case-insensitively (Authorization / AUTHORIZATION)', () => {
    const input = { Authorization: 'Bearer abc', AUTHORIZATION: 'Bearer def', authorization: 'Bearer ghi' };
    const result = maskSensitive(input);
    expect(result).toEqual({
      Authorization: '[REDACTED]',
      AUTHORIZATION: '[REDACTED]',
      authorization: '[REDACTED]',
    });
  });

  it('masks the kakao auth code and session cookie keys specifically', () => {
    const input = { code: 'kakao-auth-code', cookie: 'session=abc123', setCookie: 'session=xyz' };
    const result = maskSensitive(input);
    expect(result).toEqual({
      code: '[REDACTED]',
      cookie: '[REDACTED]',
      setCookie: '[REDACTED]',
    });
  });

  // 로그인 추가 인증 verify 가 4xx/429 면 본문이 V1ErrorLog 에 무기한 저장된다 — 토큰과 코드가 평문으로 남으면 안 된다.
  it('masks the login step-up challenge token and code', () => {
    expect(maskSensitive({ challengeToken: 'opaque-token-value', code: '123456', note: 'kept' })).toEqual({
      challengeToken: '[REDACTED]',
      code: '[REDACTED]',
      note: 'kept',
    });
  });

  it('masks the social link token wherever it appears, and not its neighbouring fields', () => {
    expect(maskSensitive({ details: { linkToken: 'signed.value', link_token: 'signed.value', linkTokenExpiresInSeconds: 1800, next: 'sign_in_then_link' } })).toEqual({
      details: { linkToken: '[REDACTED]', link_token: '[REDACTED]', linkTokenExpiresInSeconds: 1800, next: 'sign_in_then_link' },
    });
    expect(maskSensitiveText('{"details":{"linkToken":"signed.value","provider":"kakao"}}')).toBe(
      '{"details":{"linkToken":"[REDACTED]","provider":"kakao"}}',
    );
  });

  // 이메일 로그인 추가의 verify 응답·complete 요청 본문이 에러 로그에 저장될 수 있다 — 토큰과 비밀번호가 함께 남으면 안 된다.
  it('masks the email link token, its password pair and the verification code', () => {
    expect(
      maskSensitive({ emailLinkToken: 'signed.value', email_link_token: 'signed.value', password: 'secret-1', passwordConfirm: 'secret-1', code: '123456', expiresInSeconds: 600 }),
    ).toEqual({
      emailLinkToken: '[REDACTED]',
      email_link_token: '[REDACTED]',
      password: '[REDACTED]',
      passwordConfirm: '[REDACTED]',
      code: '[REDACTED]',
      expiresInSeconds: 600,
    });
  });

  // 이메일 변경의 verify 응답과 프로필 저장 요청 본문이 에러 로그에 저장될 수 있다 — 증명 토큰이 남으면 안 된다.
  it('masks the email change token wherever it appears', () => {
    expect(
      maskSensitive({ emailChangeToken: 'signed.value', email_change_token: 'signed.value', nickname: '러너', expiresInSeconds: 600 }),
    ).toEqual({
      emailChangeToken: '[REDACTED]',
      email_change_token: '[REDACTED]',
      nickname: '러너',
      expiresInSeconds: 600,
    });
  });

  // 계정 복구 요청 본문이 에러 로그에 저장될 수 있다 — 10분짜리 소유 증명이 로그에 남으면 열람자가 그 계정의 정보를 조회한다.
  it('masks the recovery proofs of the phone and the mailbox', () => {
    expect(
      maskSensitive({ phone: '01012345678', proofToken: 'signed.phone', email: 'a@example.com', emailProofToken: 'signed.email' }),
    ).toEqual({ phone: '[REDACTED]', proofToken: '[REDACTED]', email: '[REDACTED]', emailProofToken: '[REDACTED]' });
  });

  // /auth/social-profile·/auth/register 가 4xx 면 본문이 V1ErrorLog 에 무기한 저장된다 — 이름·성별·이메일이 평문으로 남으면 안 된다.
  it('masks the personal fields of the signup bodies wherever they appear, and not their neighbours', () => {
    expect(
      maskSensitive({
        realName: '홍길동',
        displayName: '길동',
        gender: 'male',
        email: 'a@example.com',
        real_name: '홍길동',
        'display-name': '길동',
        Gender: 'female',
        nested: { profile: { realName: '김철수', gender: 'male' }, list: [{ email: 'b@example.com', title: '킥오프' }] },
        title: '주말 풋살',
        genderRule: 'female_only',
        nickname: '러너',
      }),
    ).toEqual({
      realName: '[REDACTED]',
      displayName: '[REDACTED]',
      gender: '[REDACTED]',
      email: '[REDACTED]',
      real_name: '[REDACTED]',
      'display-name': '[REDACTED]',
      Gender: '[REDACTED]',
      nested: { profile: { realName: '[REDACTED]', gender: '[REDACTED]' }, list: [{ email: '[REDACTED]', title: '킥오프' }] },
      title: '주말 풋살',
      genderRule: 'female_only',
      nickname: '러너',
    });
  });

  // 탈퇴 신청 계정의 로그인 거절(403) 응답 details 가 에러 로그에 저장된다 — 토큰이 남으면 로그 열람자가 그 계정의 세션을 얻는다.
  it('masks the withdrawal cancel token inside an error response body', () => {
    const body = { code: 'ACCOUNT_WITHDRAWAL_PENDING', details: { withdrawalCancelToken: 'signed.value', expiresInSeconds: 600 } };
    expect(maskSensitive(body).details).toEqual({ withdrawalCancelToken: '[REDACTED]', expiresInSeconds: 600 });
  });

  // entry-fee 요청이 4xx/5xx 면 본문이 V1ErrorLog 에 무기한 저장된다 — 계좌번호·예금주가 평문으로 남으면 안 된다.
  it('masks league entry-fee bank account and holder (any key spelling), keeps bank name and amount', () => {
    const result = maskSensitive({
      entryFee: 70000,
      bankName: '국민은행',
      bankAccount: '123-456-789012',
      bank_holder: '팀밋',
      nested: { BankAccount: '999-888' },
    });
    expect(result).toEqual({
      entryFee: 70000,
      bankName: '국민은행',
      bankAccount: '[REDACTED]',
      bank_holder: '[REDACTED]',
      nested: { BankAccount: '[REDACTED]' },
    });
  });

  it('does not mutate the original input', () => {
    const input = { password: 'hunter2', nested: { token: 'abc' } };
    const snapshot = JSON.parse(JSON.stringify(input));
    maskSensitive(input);
    expect(input).toEqual(snapshot);
  });

  it('handles circular references without infinite looping', () => {
    type Circular = { name: string; password: string; self?: Circular };
    const input: Circular = { name: 'root', password: 'hunter2' };
    input.self = input;

    const result = maskSensitive(input) as Circular;

    expect(result.password).toBe('[REDACTED]');
    expect(result.self).toBe(result);
  });

  it('handles circular references inside arrays without infinite looping', () => {
    type Node = { label: string; children: Node[] };
    const node: Node = { label: 'a', children: [] };
    node.children.push(node);

    const result = maskSensitive(node) as Node;

    expect(result.children[0]).toBe(result);
  });

  it('passes through primitives, null, and undefined unchanged', () => {
    expect(maskSensitive('hello')).toBe('hello');
    expect(maskSensitive(42)).toBe(42);
    expect(maskSensitive(true)).toBe(true);
    expect(maskSensitive(null)).toBe(null);
    expect(maskSensitive(undefined)).toBe(undefined);
  });

  it('clones Date instances instead of masking or mutating them', () => {
    const date = new Date('2026-07-26T00:00:00.000Z');
    const result = maskSensitive({ createdAt: date }) as { createdAt: Date };
    expect(result.createdAt).toEqual(date);
    expect(result.createdAt).not.toBe(date);
  });

  it('covers the documented minimum sensitive key list', () => {
    const minimum = [
      'password',
      'passwordConfirm',
      'newPassword',
      'token',
      'accessToken',
      'refreshToken',
      'idToken',
      'code',
      'authorization',
      'cookie',
      'setCookie',
      'secret',
      'apiKey',
      'phone',
      'phoneNumber',
      'ssn',
      'birthDate',
      'cardNumber',
      'cvc',
    ];
    const lowered = SENSITIVE_KEYS.map((key) => key.toLowerCase());
    for (const key of minimum) {
      expect(lowered).toContain(key.toLowerCase());
    }
  });
});

describe('maskSensitiveText', () => {
  it('masks a sensitive query-string value (NestJS built-in 404 "Cannot GET /path?token=...")', () => {
    const input = 'Cannot GET /api/v1/aaaaa?password=hunter2&token=eyJhbGciOiJIUzI1NiJ9';
    expect(maskSensitiveText(input)).toBe('Cannot GET /api/v1/aaaaa?password=[REDACTED]&token=[REDACTED]');
  });

  it('is case-insensitive when matching query-string keys', () => {
    expect(maskSensitiveText('/x?Token=abc')).toBe('/x?Token=[REDACTED]');
  });

  it('masks a "key":"value" pattern embedded in free text', () => {
    const input = 'upstream responded with {"authorization":"Bearer abc","nickname":"jun"}';
    expect(maskSensitiveText(input)).toBe(
      'upstream responded with {"authorization":"[REDACTED]","nickname":"jun"}',
    );
  });

  it('leaves non-sensitive query params and text untouched', () => {
    expect(maskSensitiveText('/matches?page=2&sort=asc')).toBe('/matches?page=2&sort=asc');
  });

  it('masks the credential carried in the path of an invite link or a calendar feed address', () => {
    expect(maskSensitiveText('Cannot GET /api/v1/team-invite-links/FAKEINVITETOKEN-abc_123/x')).toBe(
      'Cannot GET /api/v1/team-invite-links/[redacted]/x',
    );
    expect(maskSensitiveText('feed /api/v1/calendar/feed/FAKEFEEDTOKEN.0123456789abcdef.ics gone')).toBe(
      'feed /api/v1/calendar/feed/[redacted].ics gone',
    );
  });

  it('masks an invite token that arrives inside a non-sensitive string field (a Referer value)', () => {
    expect(
      maskSensitive({
        referer: 'https://teameet.example.com/invite/FAKEINVITETOKEN-abc_123',
        loginReferer: 'https://teameet.example.com/login?redirect=%2Finvite%2FFAKEINVITETOKEN-abc_123',
        teamPage: 'https://teameet.example.com/teams/11111111-2222-3333-4444-555555555555',
      }),
    ).toEqual({
      referer: 'https://teameet.example.com/invite/[redacted]',
      loginReferer: 'https://teameet.example.com/login?redirect=%2Finvite%2F[redacted]',
      teamPage: 'https://teameet.example.com/teams/11111111-2222-3333-4444-555555555555',
    });
  });

  it('masks the signup personal fields in a query string and in embedded JSON text, keeping their neighbours', () => {
    expect(maskSensitiveText('Cannot GET /api/v1/x?email=a@example.com&gender=male&realName=%ED%99%8D&title=cup&genderRule=any')).toBe(
      'Cannot GET /api/v1/x?email=[REDACTED]&gender=[REDACTED]&realName=[REDACTED]&title=cup&genderRule=any',
    );
    expect(maskSensitiveText('upstream said {"realName":"홍길동","displayName":"길동","gender":"male","email":"a@example.com","title":"cup","genderRule":"any"}')).toBe(
      'upstream said {"realName":"[REDACTED]","displayName":"[REDACTED]","gender":"[REDACTED]","email":"[REDACTED]","title":"cup","genderRule":"any"}',
    );
  });

  it('leaves plain text with no key=value pattern untouched', () => {
    expect(maskSensitiveText('boom, something broke')).toBe('boom, something broke');
  });
});

describe('truncateForLog', () => {
  it('returns short strings unchanged', () => {
    expect(truncateForLog('hello')).toBe('hello');
  });

  it('serializes objects to JSON', () => {
    expect(truncateForLog({ a: 1 })).toBe(JSON.stringify({ a: 1 }));
  });

  it('truncates serialized values over the 4000-char cap by default', () => {
    const longString = 'x'.repeat(5000);
    const result = truncateForLog(longString);
    expect(result).not.toBeNull();
    expect(result!.length).toBeLessThan(5000);
    expect(result!.endsWith('…[TRUNCATED]')).toBe(true);
  });

  it('honors a custom max length', () => {
    const result = truncateForLog('abcdefghij', 4);
    expect(result).toBe('abcd…[TRUNCATED]');
  });

  it('returns null for null and undefined input', () => {
    expect(truncateForLog(null)).toBeNull();
    expect(truncateForLog(undefined)).toBeNull();
  });

  it('does not throw on BigInt values', () => {
    expect(() => truncateForLog({ big: BigInt(10) })).not.toThrow();
    expect(truncateForLog({ big: BigInt(10) })).toBe('{"big":"10"}');
  });

  it('does not throw on circular references and returns a fallback marker', () => {
    type Circular = { name: string; self?: Circular };
    const input: Circular = { name: 'root' };
    input.self = input;

    expect(() => truncateForLog(input)).not.toThrow();
    expect(truncateForLog(input)).toBe('[UNSERIALIZABLE]');
  });
});
