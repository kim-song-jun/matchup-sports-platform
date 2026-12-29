import { describe, expect, it } from 'vitest';
import type { V1TournamentListItem } from '@/types/api';
import { isRecruitingNow, competitionEvents, competitionsOn } from './home-recruiting';

function promo(id: string, priority: number, enabled = true): V1TournamentListItem {
  return {
    id,
    sportId: 'sport-futsal',
    title: id,
    status: 'open',
    kind: 'regular_tournament',
    entryFeeConfigured: true,
    format: 'knockout',
    registrationDeadlineAt: null,
    // 홈 추천은 시작 전 대회만 싣는다 — 실제 시계로 도는 테스트도 깨지지 않게 먼 미래.
    scheduledAt: '2099-10-07T09:00:00.000Z',
    scheduledEndAt: null,
    sport: { code: 'futsal', name: '풋살' },
    venue: '서울',
    coverImageUrl: null,
    teamCount: 4,
    confirmedCount: 0,
    pendingPaymentCount: 0,
    genderCategory: 'mixed',
    entryFee: 0,
    prizePool: null,
    prizeSummary: null,
    prizeBreakdown: null,
    promoHomeEnabled: enabled,
    promoHomePriority: priority,
    promoHomeTitle: `홈 ${id}`,
    promoHomeSubtitle: null,
    promoHomeImageUrl: null,
    promoHomeBadgeText: null,
    promoHomeDateText: null,
    promoHomeTeamsText: null,
    promoHomeLocationText: null,
    promoHomePrizeText: null,
    promoListEnabled: false,
    promoListPriority: 0,
    promoListTitle: null,
    promoListSubtitle: null,
    promoListImageUrl: null,
    promoListBadgeText: null,
    promoListDateText: null,
    promoListTeamsText: null,
    promoListLocationText: null,
    promoListPrizeText: null,
    campaignSlug: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
  };
}

describe('isRecruitingNow — 홈 배너의 현재 신청 게이트', () => {
  const deadline = '2026-10-06T15:00:00.000+09:00';
  const expired = '2026-10-06T14:59:59.999+09:00';
  const future = '2026-10-06T15:01:00.000+09:00';
  const campaignSlug = 'futsal-cup';
  const now = Date.parse(deadline);

  it.each<[string, Partial<V1TournamentListItem>, boolean]>([
    ['마감된 0/4팀 캠페인', { campaignSlug, registrationDeadlineAt: expired }, false],
    ['마감된 일반 대회', { registrationDeadlineAt: expired }, false],
    ['미래 마감 캠페인', { campaignSlug, registrationDeadlineAt: future }, true],
    ['미래 마감 일반 대회', { registrationDeadlineAt: future }, true],
    ['마감일 없는 캠페인', { campaignSlug }, true],
    ['마감일 없는 일반 대회', {}, true],
    ['확정팀으로 정원이 찬 대회', { confirmedCount: 4 }, false],
    ['입금대기팀까지 정원이 찬 캠페인', { campaignSlug, confirmedCount: 2, pendingPaymentCount: 2 }, false],
    ['마감 순간의 캠페인', { campaignSlug, registrationDeadlineAt: deadline }, false],
    ['마감 순간의 일반 대회', { registrationDeadlineAt: deadline }, true],
    ['시작한 캠페인', { campaignSlug, scheduledAt: expired, registrationDeadlineAt: future }, false],
    ['시작 순간의 캠페인', { campaignSlug, scheduledAt: deadline, registrationDeadlineAt: future }, false],
    ['시작일 지난 일반 대회', { scheduledAt: expired, registrationDeadlineAt: future }, false],
    ['시작 순간의 일반 대회', { scheduledAt: deadline }, false],
    ['잘못된 마감일의 캠페인', { campaignSlug, registrationDeadlineAt: 'invalid-date' }, false],
    ['잘못된 마감일의 일반 대회', { registrationDeadlineAt: 'invalid-date' }, true],
  ])('%s', (_condition, overrides, shown) => {
    expect(isRecruitingNow({ ...promo('registration', 0), ...overrides }, now)).toBe(shown);
  });

  it.each<[string | null, boolean]>([
    [future, true],
    [expired, false],
    [null, false],
  ])('정원 필드 없는 정규 리그는 마감일 %s의 리그 게이트를 따라요', (registrationDeadlineAt, shown) => {
    const item = { ...promo('league', 0), kind: 'regular_league', registrationDeadlineAt } satisfies V1TournamentListItem;
    delete item.teamCount;
    expect(isRecruitingNow(item, now)).toBe(shown);
  });
});

describe('competitionsOn — 날짜 아래에 보이는 대회', () => {
  const item = (id: string, scheduledAt: string | null, registrationDeadlineAt: string | null) =>
    ({ id, kind: 'regular_tournament', scheduledAt, registrationDeadlineAt }) as never;
  const events = competitionEvents([
    item('undated', null, null),
    item('later', '2027-03-20T01:00:00.000Z', '2027-03-05T01:00:00.000Z'),
    item('sameDay', '2027-01-02T01:00:00.000Z', '2027-01-02T00:00:00.000Z'),
    item('deadline', '2027-01-20T01:00:00.000Z', '2027-01-02T01:00:00.000Z'),
  ]);
  const shownOn = (date: string) => competitionsOn(events, date).map((event) => [(event.item as { id: string }).id, event.kind]);

  it('그 날에 걸린 대회만, 시작과 마감이 같은 날이면 한 번만 보인다', () => {
    expect(shownOn('2027-01-02')).toEqual([['sameDay', 'cup'], ['deadline', 'deadline']]);
  });

  it('걸린 것이 없는 날은 다른 대회나 날짜 없는 대회로 채우지 않는다', () => {
    expect(shownOn('2027-02-01')).toEqual([]);
  });
});
