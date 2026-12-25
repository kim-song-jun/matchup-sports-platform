import { beforeEach, describe, expect, it, vi } from 'vitest';

// The factory runs when a module is first evaluated, so `loaded` is the set of tracked modules a page's static import graph reaches.
// Tracked modules still load for real; vi.resetModules() clears the registry so each route starts from an empty list.
const { loaded } = vi.hoisted(() => ({ loaded: [] as string[] }));

const TRACKED: Record<string, string> = {
  'my-activity-page-client': './my-activity-page-client',
  'my-player-card-page-client': './my-player-card-page-client',
  'my-teams-page-client': './my-teams-page-client',
  'my-invitations-page-client': './my-invitations-page-client',
  'my-join-applications-page-client': './my-join-applications-page-client',
  'profile-edit-page-client': './profile-edit-page-client',
  'sports-settings-page-client': './sports-settings-page-client',
  'settings-page-client': './settings-page-client',
  'location-settings-page-client': './location-settings-page-client',
  'notification-settings-page-client': './notification-settings-page-client',
  'record-consent-settings-page-client': './record-consent-settings-page-client',
  'tournament-real-name-settings-page-client': './tournament-real-name-settings-page-client',
  'player-card-hidden-settings-page-client': './player-card-hidden-settings-page-client',
  'theme-settings-page-client': './theme-settings-page-client',
  'withdrawal-page-client': './withdrawal-page-client',
  'my-activity-page-view': './my-activity-page-view',
  'my-player-card-page-view': './my-player-card-page-view',
  'my-matches-page-view': './my-matches-page-view',
  'my-teams-page-view': './my-teams-page-view',
  'my-invitations-page-view': './my-invitations-page-view',
  'my-join-applications-page-view': './my-join-applications-page-view',
  'settings-page-view': './settings-page-view',
  'legal-page-view': './legal-page-view',
  'my-menu-section': './my-menu-section',
  'profile-photo-cropper': './profile-photo-cropper',
  'preferred-position-picker': './preferred-position-picker',
  'team-schedule-calendar': '@/components/teams/team-schedule-calendar',
  'team-detail-profile': '@/components/teams/team-detail-profile',
  'player-card': '@/components/users/player-card',
  'user-records-content': '@/components/public-game-records/user-records-content',
  'phone-verification-card': '@/components/auth/phone-verification/phone-verification-card',
  'use-v1-push-registration': '@/hooks/use-v1-push-registration',
};

// Registering the mock again drops its cached result; resetModules alone leaves it, so a later route would not see the load.
function trackModules() {
  for (const [label, id] of Object.entries(TRACKED)) {
    vi.doUnmock(id);
    vi.doMock(id, async (importOriginal) => {
      loaded.push(label);
      return importOriginal();
    });
  }
}

// A route reaches its own client and view plus the shared leaves that screen really uses, and no other tracked module.
const ROUTES: Array<[route: string, page: string, reaches: string[]]> = [
  ['/my', '@/app/my/page', []],
  ['/my/activity', '@/app/my/activity/page', ['my-activity-page-client', 'my-activity-page-view', 'my-menu-section']],
  ['/my/player-card', '@/app/my/player-card/page', ['my-player-card-page-client', 'my-player-card-page-view', 'player-card']],
  ['/my/teams', '@/app/my/teams/page', ['my-teams-page-client', 'my-teams-page-view']],
  ['/my/invitations', '@/app/my/invitations/page', ['my-invitations-page-client', 'my-invitations-page-view']],
  ['/my/join-applications', '@/app/my/join-applications/page', ['my-join-applications-page-client', 'my-join-applications-page-view']],
  ['/my/profile/edit', '@/app/my/profile/edit/page', ['profile-edit-page-client', 'profile-photo-cropper', 'phone-verification-card']],
  // The settings home reaches the push hook through its sign-out button.
  ['/my/settings', '@/app/my/settings/page', ['settings-page-client', 'settings-page-view', 'my-menu-section', 'use-v1-push-registration']],
  ['/my/settings/location', '@/app/my/settings/location/page', ['location-settings-page-client']],
  ['/my/settings/notifications', '@/app/my/settings/notifications/page', ['notification-settings-page-client', 'use-v1-push-registration']],
  ['/my/settings/player-card', '@/app/my/settings/player-card/page', ['player-card-hidden-settings-page-client', 'profile-photo-cropper']],
  // The consent preview renders a record row from the public records module.
  ['/my/settings/record-consent', '@/app/my/settings/record-consent/page', ['record-consent-settings-page-client', 'user-records-content']],
  ['/my/settings/sports', '@/app/my/settings/sports/page', ['sports-settings-page-client', 'preferred-position-picker']],
  ['/my/settings/theme', '@/app/my/settings/theme/page', ['theme-settings-page-client']],
  ['/my/settings/tournament-real-name', '@/app/my/settings/tournament-real-name/page', ['tournament-real-name-settings-page-client']],
  ['/my/settings/withdrawal', '@/app/my/settings/withdrawal/page', ['withdrawal-page-client', 'use-v1-push-registration']],
  ['/my/settings/legal', '@/app/my/settings/legal/page', ['legal-page-view']],
  ['/my/matches/created', '@/app/my/matches/created/page', ['my-matches-page-view']],
  ['/my/matches/joined', '@/app/my/matches/joined/page', ['my-matches-page-view']],
];

describe('/my/* 첫 진입 번들 경계', () => {
  beforeEach(() => {
    loaded.length = 0;
    vi.resetModules();
    trackModules();
  });

  // Importing a page graph is slow on a cold transform.
  it.each(ROUTES)('%s 는 자기 화면 모듈만 불러온다', { timeout: 30_000 }, async (_route, page, reaches) => {
    await import(/* @vite-ignore */ page);
    expect([...new Set(loaded)].sort()).toEqual([...reaches].sort());
  });
});
