import { describe, expect, it, vi } from 'vitest';

// A mock factory runs only when its module is first imported, so a non-empty list means /my reaches that module.
const { loaded, track } = vi.hoisted(() => {
  const names: string[] = [];
  return {
    loaded: names,
    track: (name: string) => () => {
      names.push(name);
      return {};
    },
  };
});

vi.mock('./my-api-clients', track('my-api-clients'));
vi.mock('./my-page', track('my-page'));
vi.mock('./profile-photo-cropper', track('profile-photo-cropper'));
vi.mock('./preferred-position-picker', track('preferred-position-picker'));
vi.mock('@/components/teams/team-schedule-calendar', track('team-schedule-calendar'));
vi.mock('@/components/teams/team-detail-profile', track('team-detail-profile'));
vi.mock('@/components/users/player-card', track('player-card'));
vi.mock('@/components/public-game-records/user-records-content', track('user-records-content'));
vi.mock('@/components/auth/phone-verification/phone-verification-card', track('phone-verification-card'));
vi.mock('@/hooks/use-v1-push-registration', track('use-v1-push-registration'));

describe('/my 첫 진입 번들 경계', () => {
  // Importing the whole page graph is slow on a cold transform.
  it('마이 홈은 설정·프로필 편집·선수 카드·팀 달력 모듈을 불러오지 않는다', { timeout: 30_000 }, async () => {
    await import('@/app/my/page');
    expect(loaded).toEqual([]);
  });
});
