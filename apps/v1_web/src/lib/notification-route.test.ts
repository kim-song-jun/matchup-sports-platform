import { describe, expect, it } from 'vitest';
import { normalizeNotificationHref } from './notification-route';

describe('normalizeNotificationHref', () => {
  it.each([
    'https://attacker.example/phish',
    '//attacker.example/phish',
    'javascript:alert(1)',
    '/\\attacker.example/phish',
    '/..//attacker.example/phish',
  ])('rejects unsafe notification route %s', (route) => {
    expect(normalizeNotificationHref(route)).toBe('/notifications');
  });

  it('normalizes supported internal routes without adding a from tail', () => {
    expect(normalizeNotificationHref('/chat/rooms/room-1', 'chat')).toBe('/chat/room-1');
    expect(normalizeNotificationHref('/reviews?status=pending', 'review_received')).toBe('/my/reviews?status=pending');
    expect(normalizeNotificationHref('/teams/team-1')).toBe('/teams/team-1');
    expect(normalizeNotificationHref('/my/phone-verify', 'system')).toBe('/my/phone-verify');
  });

  // 기록 동의 딥링크는 서버가 `from=tournament` 를 싣는다 — 그 화면의 다른 기능이 읽는 값이라 그대로 둔다.
  it('keeps a from value the server put on the deep link', () => {
    const href = normalizeNotificationHref('/my/settings/record-consent?from=tournament&tournamentId=t1', 'tournament_record_consent_invite');
    expect(href).toBe('/my/settings/record-consent?from=tournament&tournamentId=t1');
  });
});

it.each(['/league-matches/league-1', '/leagues/league-1'])('normalizes historical league detail %s', (path) => {
  const href = normalizeNotificationHref(path + '?tab=teams#roster');
  expect(href).toBe('/tournaments/league-1?tab=teams&kind=league#roster');
});
it('keeps league fixture notification routes', () => {
  expect(normalizeNotificationHref('/league-matches/lg/fixtures/fx')).toBe('/league-matches/lg/fixtures/fx');
});
