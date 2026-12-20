import { parseFirstTeameetLink, shareLinkOrigins } from './share-link.parser';

const ORIGINS = shareLinkOrigins('https://teameet.co.kr');
const ID = '9a190000-0000-4000-8000-0000000000d1';
const ID2 = '9a190000-0000-4000-8000-0000000000d2';
const TOKEN = 'aB3_dE6-gH9jK2mN5pQ8sT1vW4yZ7cF0';
const parse = (text: string, origins = ORIGINS) => parseFirstTeameetLink(text, origins);

describe('shareLinkOrigins', () => {
  it('uses the configured origin and its www counterpart, taken from config rather than a fixed list', () => {
    expect(shareLinkOrigins('https://teameet.co.kr')).toEqual(['https://teameet.co.kr', 'https://www.teameet.co.kr']);
    expect(shareLinkOrigins('https://www.teameet.co.kr/')).toEqual(['https://www.teameet.co.kr', 'https://teameet.co.kr']);
    expect(shareLinkOrigins('https://alpha.teameet.co.kr')).toEqual(['https://alpha.teameet.co.kr', 'https://www.alpha.teameet.co.kr']);
  });

  it('keeps a local development origin as it is, port included, with no www sibling', () => {
    expect(shareLinkOrigins('http://localhost:3013')).toEqual(['http://localhost:3013']);
    expect(shareLinkOrigins('http://127.0.0.1:3013')).toEqual(['http://127.0.0.1:3013']);
  });

  it.each([undefined, '', 'not a url', 'javascript:alert(1)', 'ftp://teameet.co.kr', 'https://user:pw@teameet.co.kr'])('accepts no absolute address when the configuration is %p', (value) => {
    expect(shareLinkOrigins(value)).toEqual([]);
  });
});

describe('parseFirstTeameetLink', () => {
  describe('pages that become a card', () => {
    it.each([
      [`/matches/${ID}`, { kind: 'match', targetId: ID }],
      [`/team-matches/${ID}`, { kind: 'team_match', targetId: ID }],
      [`/teams/${ID}`, { kind: 'team', targetId: ID }],
      [`/teams/${ID}/schedules/${ID2}`, { kind: 'team_schedule', teamId: ID, targetId: ID2 }],
      [`/tournaments/${ID}`, { kind: 'tournament', targetId: ID }],
      [`/league-matches/${ID}`, { kind: 'tournament', targetId: ID }],
      [`/leagues/${ID}`, { kind: 'tournament', targetId: ID }],
      [`/tournaments/${ID}/matches/${ID2}`, { kind: 'fixture', competitionId: ID, targetId: ID2 }],
      [`/league-matches/${ID}/fixtures/${ID2}`, { kind: 'fixture', competitionId: ID, targetId: ID2 }],
      [`/invite/${TOKEN}`, { kind: 'team_invite', token: TOKEN }],
      [`/users/${ID}/card`, { kind: 'player_card', targetId: ID }],
    ])('%s', (path, expected) => {
      expect(parse(`https://teameet.co.kr${path}`)).toEqual(expected);
      expect(parse(path)).toEqual(expected);
    });

    it('reads the production, www and configured development origins, ignoring case in the host', () => {
      expect(parse(`https://www.teameet.co.kr/matches/${ID}`)).toEqual({ kind: 'match', targetId: ID });
      expect(parse(`https://TEAMEET.co.kr/matches/${ID}`)).toEqual({ kind: 'match', targetId: ID });
      expect(parse(`https://alpha.teameet.co.kr/matches/${ID}`, shareLinkOrigins('https://alpha.teameet.co.kr'))).toEqual({ kind: 'match', targetId: ID });
      expect(parse(`http://localhost:3013/matches/${ID}`, shareLinkOrigins('http://localhost:3013'))).toEqual({ kind: 'match', targetId: ID });
    });

    it('lowercases a UUID but keeps an invite token as it is', () => {
      expect(parse(`/matches/${ID.toUpperCase()}`)).toEqual({ kind: 'match', targetId: ID });
      expect(parse(`/invite/${TOKEN}`)).toEqual({ kind: 'team_invite', token: TOKEN });
    });
  });

  describe('forms of the same address', () => {
    it.each([
      ['a query string', `https://teameet.co.kr/matches/${ID}?from=chat&utm_source=kakao`],
      ['a hash', `https://teameet.co.kr/matches/${ID}#apply`],
      ['a trailing slash', `https://teameet.co.kr/matches/${ID}/`],
      ['the old /v1 prefix', `https://teameet.co.kr/v1/matches/${ID}`],
      ['a full stop after it', `보세요 https://teameet.co.kr/matches/${ID}.`],
      ['a closing parenthesis after it', `(https://teameet.co.kr/matches/${ID})`],
      ['Korean quotation marks after it', `「https://teameet.co.kr/matches/${ID}」`],
      ['a question mark after it', `여기 https://teameet.co.kr/matches/${ID}?`],
      ['a line break on either side', `이거 봐\nhttps://teameet.co.kr/matches/${ID}\n내일 가자`],
      ['a relative path inside a sentence', `이 경기 /matches/${ID} 어때요`],
    ])('reads it through %s', (_label, text) => {
      expect(parse(text)).toEqual({ kind: 'match', targetId: ID });
    });

    it('does not read a relative path glued to a word or hidden in the middle of an address', () => {
      expect(parse(`word/matches/${ID}`)).toBeNull();
      expect(parse(`https://evil.com/redirect/matches/${ID}`)).toBeNull();
    });
  });

  describe('addresses that are not ours', () => {
    it.each([
      ['another host', `https://evil.com/matches/${ID}`],
      ['a host that only starts with ours', `https://teameet.co.kr.evil.com/matches/${ID}`],
      ['our name as credentials', `https://teameet.co.kr@evil.com/matches/${ID}`],
      ['credentials on our host', `https://user:pass@teameet.co.kr/matches/${ID}`],
      ['a protocol-relative address', `//teameet.co.kr/matches/${ID}`],
      ['a plain http address for an https site', `http://teameet.co.kr/matches/${ID}`],
      ['another port', `https://teameet.co.kr:8443/matches/${ID}`],
      ['another subdomain', `https://evil.teameet.co.kr/matches/${ID}`],
      ['the alpha host on a production configuration', `https://alpha.teameet.co.kr/matches/${ID}`],
      ['a trailing dot host', `https://teameet.co.kr./matches/${ID}`],
      ['a javascript scheme', `javascript://teameet.co.kr/matches/${ID}`],
      ['a data scheme', `data:text/html,/matches/${ID}`],
      ['a backslash that tries to leave the host', `/\\evil.com/matches/${ID}`],
    ])('ignores %s', (_label, text) => {
      expect(parse(text)).toBeNull();
    });

    it('reads no absolute address at all without a configured origin, but still reads a relative path', () => {
      expect(parse(`https://teameet.co.kr/matches/${ID}`, [])).toBeNull();
      expect(parse(`/matches/${ID}`, [])).toEqual({ kind: 'match', targetId: ID });
    });
  });

  describe('paths that are not exactly a shareable page', () => {
    it.each([
      ['a sub page', `/matches/${ID}/edit`],
      ['a longer sub page', `/teams/${ID}/schedules/${ID2}/attendance`],
      ['an id that is not a UUID', '/matches/abc'],
      ['a fixed team page', '/teams/recruiting'],
      ['a team creation page', '/teams/new'],
      ['a campaign page', '/tournaments/campaigns/summer'],
      ['a tournament page of another kind', `/tournaments/${ID}/bracket`],
      ['a profile instead of a card', `/users/${ID}`],
      ['the records page of a user', `/users/${ID}/records`],
      ['an admin page', `/admin/tournaments/${ID}`],
      ['an operations console', `/tournament-ops/${ID}`],
      ['a token with 31 characters', `/invite/${TOKEN.slice(1)}`],
      ['a token with 33 characters', `/invite/${TOKEN}A`],
      ['a token with a character outside the set', `/invite/${TOKEN.slice(0, 31)}!`],
      ['an invite without a token', '/invite'],
      ['a doubled slash', `/matches//${ID}`],
      ['a doubled trailing slash', `/matches/${ID}//`],
      ['a percent-encoded id', `/matches/%39a190000-0000-4000-8000-0000000000d1`],
      ['a percent-encoded slash', `/matches%2F${ID}`],
      ['upper-case route words', `/Matches/${ID}`],
      ['an id with a leading space', `/matches/%20${ID}`],
      ['the home page', '/'],
    ])('ignores %s', (_label, path) => {
      expect(parse(`https://teameet.co.kr${path}`)).toBeNull();
    });
  });

  describe('which address is used', () => {
    it('uses only the first address of ours, even when a later one is also shareable', () => {
      expect(parse(`/matches/${ID} 그리고 /teams/${ID2}`)).toEqual({ kind: 'match', targetId: ID });
      expect(parse(`https://teameet.co.kr/tournaments/${ID} https://teameet.co.kr/matches/${ID2}`)).toEqual({ kind: 'tournament', targetId: ID });
    });

    it('skips an address that is not shareable and uses the next one', () => {
      expect(parse(`https://evil.com/matches/${ID} https://teameet.co.kr/matches/${ID2}`)).toEqual({ kind: 'match', targetId: ID2 });
      expect(parse(`/teams/recruiting /matches/${ID2}`)).toEqual({ kind: 'match', targetId: ID2 });
    });

    it('finds nothing in text without an address', () => {
      expect(parse('')).toBeNull();
      expect(parse('내일 7시에 모여요')).toBeNull();
      expect(parse(`matches/${ID}`)).toBeNull();
    });
  });

  it('puts no part of the original text in its result except the invite token', () => {
    const query = 'utm_source=secret-campaign';
    const results = [
      parse(`https://teameet.co.kr/matches/${ID}?${query}#frag`),
      parse(`https://teameet.co.kr/teams/${ID}/schedules/${ID2}?${query}`),
      parse(`https://teameet.co.kr/tournaments/${ID}/matches/${ID2}?${query}`),
      parse(`https://teameet.co.kr/invite/${TOKEN}?${query}`),
    ];

    for (const result of results) {
      expect(JSON.stringify(result)).not.toMatch(/secret-campaign|https?:|teameet\.co\.kr|frag/);
    }
    expect(results[3]).toEqual({ kind: 'team_invite', token: TOKEN });
  });
});
