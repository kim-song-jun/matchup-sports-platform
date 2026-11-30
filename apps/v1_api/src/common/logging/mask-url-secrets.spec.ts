import { loggableRequestPath, maskUrlSecrets } from './mask-url-secrets';

const FEED = 'FAKEFEEDTOKEN.0123456789abcdef';
const INVITE = 'FAKEINVITETOKEN-abc_123';
const INVITE_PERCENT = 'FAKEPCTTOKEN%5Fabc%41def';

describe('maskUrlSecrets', () => {
  // Mirrors the cases of scripts/qa/test-nginx-token-mask.sh: both layers must mask the same addresses.
  it.each([
    ['calendar feed', `/api/v1/calendar/feed/${FEED}.ics`, '/api/v1/calendar/feed/[redacted].ics'],
    ['calendar feed with a query', `/api/v1/calendar/feed/${FEED}.ics?m=1`, '/api/v1/calendar/feed/[redacted].ics?m=1'],
    ['calendar feed with a trailing slash', `/api/v1/calendar/feed/${FEED}/`, '/api/v1/calendar/feed/[redacted]/'],
    ['calendar feed without .ics', `/api/v1/calendar/feed/${FEED}`, '/api/v1/calendar/feed/[redacted]'],
    ['calendar feed with a doubled slash', `/api/v1/calendar/feed//${FEED}.ics`, '/api/v1/calendar/feed//[redacted].ics'],
    ['invite link preview', `/api/v1/team-invite-links/${INVITE}`, '/api/v1/team-invite-links/[redacted]'],
    [
      'invite link join',
      `/api/v1/team-invite-links/${INVITE}/join-applications`,
      '/api/v1/team-invite-links/[redacted]/join-applications',
    ],
    ['invite link with a doubled slash', `/api/v1/team-invite-links//${INVITE}`, '/api/v1/team-invite-links//[redacted]'],
    ['invite page path', `/invite/${INVITE}`, '/invite/[redacted]'],
    ['invite page URL', `https://teameet.example.com/invite/${INVITE}`, 'https://teameet.example.com/invite/[redacted]'],
    ['percent-encoded characters inside the invite token', `/invite/${INVITE_PERCENT}`, '/invite/[redacted]'],
    ['login redirect value (encoded once)', `/login?redirect=%2Finvite%2F${INVITE}`, '/login?redirect=%2Finvite%2F[redacted]'],
    [
      'signup redirect value (encoded twice) keeps the rest of the query',
      `/signup?redirect=%252Finvite%252F${INVITE}&x=1`,
      '/signup?redirect=%252Finvite%252F[redacted]&x=1',
    ],
  ])('masks %s', (_label, input, expected) => {
    expect(maskUrlSecrets(input)).toBe(expected);
  });

  it.each([
    ['team invite page', '/teams/abc/invite'],
    ['team invite-link management route', '/api/v1/teams/11111111-2222-3333-4444-555555555555/invite-link/reissue'],
    ['invite-link collection without a token', '/api/v1/team-invite-links'],
    ['a look-alike calendar path', '/api/v1/calendar/feeds/abc'],
    ['own feed status', '/api/v1/me/calendar-feed'],
    ['single schedule download', '/api/v1/teams/t1/schedules/s1/calendar.ics'],
    ['a public id path', '/api/v1/tournaments/11111111-2222-3333-4444-555555555555/matches'],
    ['a look-alike query', '/api/v1/teams?invite=1&redirect=%2Fhome'],
  ])('leaves %s unchanged', (_label, input) => {
    expect(maskUrlSecrets(input)).toBe(input);
  });

  it('masks every occurrence and stops at quotes and spaces when the address sits inside free text', () => {
    const text = `GET /api/v1/team-invite-links/${INVITE} failed, referer "https://teameet.example.com/invite/${INVITE}" (feed /api/v1/calendar/feed/${FEED}.ics)`;
    const masked = maskUrlSecrets(text);

    expect(masked).toBe(
      'GET /api/v1/team-invite-links/[redacted] failed, referer "https://teameet.example.com/invite/[redacted]" (feed /api/v1/calendar/feed/[redacted].ics)',
    );
    expect(masked).not.toContain('FAKE');
  });
});

describe('loggableRequestPath', () => {
  it('drops the query string and masks the secret in the path', () => {
    expect(loggableRequestPath(`/api/v1/team-invite-links/${INVITE}?utm=1`)).toBe('/api/v1/team-invite-links/[redacted]');
  });

  it('drops a query that carries PII without touching the rest of the path', () => {
    expect(loggableRequestPath('/api/v1/auth/check-email?email=secret@example.com')).toBe('/api/v1/auth/check-email');
  });
});
