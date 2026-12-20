import type { V1ChatShareCard, V1ChatShareCardLive, V1ChatShareKind, V1ChatShareLiveState } from '@/types/api';

/** States the server draws as one line (`COLLAPSED_SHARE_STATES`). */
const COLLAPSED: ReadonlySet<V1ChatShareLiveState> = new Set(['closed', 'expired', 'cancelled', 'revoked', 'unavailable']);

const BASE: Record<V1ChatShareKind, Omit<V1ChatShareCard, 'live' | 'viewer'>> = {
  team_schedule: {
    kind: 'team_schedule',
    targetId: 'schedule-1',
    title: '토요 정기 훈련',
    startAt: '2026-12-26T08:00:00.000Z',
    place: '상암 보조구장',
    sub: '강남 FC',
    route: '/teams/team-1/schedules/schedule-1',
    source: 'pick',
    sport: { code: 'futsal' },
    image: null,
    rsvp: null,
  },
  match: {
    kind: 'match',
    targetId: 'match-1',
    title: '일요 아침 풋살 한 판',
    startAt: '2026-12-27T01:00:00.000Z',
    place: '성수 풋살파크',
    sub: null,
    route: '/matches/match-1',
    source: 'pick',
    sport: { code: 'futsal' },
    image: { url: '/uploads/match-1.jpg', shape: 'wide' },
    rsvp: null,
  },
  team_match: {
    kind: 'team_match',
    targetId: 'team-match-1',
    title: '강남 FC vs 상대 팀 구함',
    startAt: '2026-12-28T10:00:00.000Z',
    place: '잠실 보조구장',
    sub: '강남 FC',
    route: '/team-matches/team-match-1',
    source: 'pick',
    sport: { code: 'soccer' },
    image: null,
    rsvp: null,
  },
  team: {
    kind: 'team',
    targetId: 'team-1',
    title: '강남 FC',
    startAt: null,
    place: null,
    sub: '서울 강남구',
    route: '/teams/team-1',
    source: 'pick',
    sport: { code: 'futsal' },
    image: { url: '/uploads/team-1-logo.png', shape: 'avatar' },
    rsvp: null,
  },
};

const RECRUITING_LIVE: Partial<Record<V1ChatShareKind, Partial<V1ChatShareCardLive>>> = {
  match: { capacity: { filled: 6, total: 10 }, deadlineAt: '2026-12-26T14:59:59.000Z' },
  team_match: { deadlineAt: '2026-12-27T14:59:59.000Z' },
  team: {
    capacity: { filled: 14, total: 20 },
    deadlineAt: '2027-01-10T14:59:59.000Z',
    recruitment: { positions: ['골키퍼', '수비수'], ageGroups: ['20대', '30대'], message: '주말 저녁에 같이 뛰실 분 환영해요', endsAt: '2027-01-10T14:59:59.000Z' },
  },
  team_schedule: { deadlineAt: '2026-12-25T14:59:59.000Z' },
};

/** One share card as `GET /chat/rooms/:id/messages` returns it: the stored snapshot with the read-time overlay on top. */
export function chatShareCardFixture(
  kind: V1ChatShareKind,
  state: V1ChatShareLiveState = 'open',
  overrides: Omit<Partial<V1ChatShareCard>, 'live'> & { live?: Partial<V1ChatShareCardLive> | null } = {},
): V1ChatShareCard {
  const { live: liveOverrides, ...card } = overrides;
  const live: V1ChatShareCardLive | null = liveOverrides === null
    ? null
    : {
        state,
        collapsed: COLLAPSED.has(state),
        capacity: null,
        deadlineAt: null,
        score: null,
        recruitment: null,
        guest: null,
        extra: null,
        ...(state === 'open' || state === 'closing_soon' ? RECRUITING_LIVE[kind] : {}),
        ...liveOverrides,
      };
  return { ...BASE[kind], viewer: null, ...card, live };
}

/**
 * The card a viewer without access gets: no title, time, place, picture or state. A schedule hidden only by the room keeps
 * its route and team name (members can still open it); the other kinds point at their list page.
 */
export function unavailableChatShareCardFixture(kind: V1ChatShareKind): V1ChatShareCard {
  const hidden: Record<V1ChatShareKind, Pick<V1ChatShareCard, 'title' | 'route'> & { sub?: string }> = {
    team_schedule: { title: '팀 일정', route: BASE.team_schedule.route, sub: BASE.team_schedule.sub ?? undefined },
    match: { title: '볼 수 없는 매치', route: '/matches' },
    team_match: { title: '볼 수 없는 팀 매치', route: '/team-matches' },
    team: { title: '볼 수 없는 팀', route: '/teams' },
  };
  const { sub, ...shown } = hidden[kind];
  return chatShareCardFixture(kind, 'unavailable', { ...shown, startAt: null, place: null, sub: sub ?? null, sport: null, image: null });
}

/** What POST and the `chat:message` socket event carry: the same card without the per-viewer parts (`live`, `viewer`). */
export function chatShareRoomSnapshot(card: V1ChatShareCard): V1ChatShareCard {
  return { ...card, live: null, viewer: null };
}

/** What the old server stored before the overlay: only the seven fields a v1 web bundle reads. */
export function legacyChatShareCardFixture(kind: 'team_schedule' | 'match'): Record<string, unknown> {
  const { kind: k, targetId, title, startAt, place, sub, route } = BASE[kind];
  return { kind: k, targetId, title, startAt, place, sub, route };
}
