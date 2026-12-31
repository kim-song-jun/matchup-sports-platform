import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveNextImageSrc } from '@/test/next-image';
import type { V1TournamentListItem } from '@/types/api';
import { competitionStageOf, TournamentCard } from './tournament-card';

function buildItem(overrides: Partial<V1TournamentListItem> = {}): V1TournamentListItem {
  return {
    id: 'tournament-1',
    sportId: 'sport-futsal',
    sport: { code: 'futsal', name: '풋살' },
    title: '2026 서울 풋살 오픈',
    status: 'open',
    format: 'knockout',
    kind: 'regular_tournament',
    registrationDeadlineAt: null,
    scheduledAt: null,
    scheduledEndAt: null,
    venue: null,
    coverImageUrl: null,
    teamCount: 16,
    genderCategory: 'mixed',
    entryFee: 0,
    entryFeeConfigured: true,
    prizePool: null,
    prizeSummary: null,
    prizeBreakdown: null,
    promoHomeEnabled: false,
    promoHomeTitle: null,
    promoHomeSubtitle: null,
    promoHomeImageUrl: null,
    promoHomeBadgeText: null,
    promoHomeDateText: null,
    promoHomeTeamsText: null,
    promoHomeLocationText: null,
    promoHomePrizeText: null,
    promoHomePriority: 0,
    promoListEnabled: false,
    promoListTitle: null,
    promoListSubtitle: null,
    promoListImageUrl: null,
    promoListBadgeText: null,
    promoListDateText: null,
    promoListTeamsText: null,
    promoListLocationText: null,
    promoListPrizeText: null,
    promoListPriority: 0,
    campaignSlug: null,
    confirmedCount: 0,
    pendingPaymentCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const NOW = '2026-12-29T03:00:00.000Z'; // KST 12:00
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => { vi.useRealTimers(); });

const row = () => screen.getByRole('link').textContent;

describe('competitionStageOf — 줄이 들어갈 상태 묶음', () => {
  const deadline = '2026-12-29T03:00:00.000Z';
  it.each([
    ['마감 전', {}, 'recruiting'],
    ['마감이 지남', { registrationDeadlineAt: '2026-12-29T02:59:59.999Z' }, 'recruit_closed'],
    ['마감을 정하지 않음', { registrationDeadlineAt: null }, 'recruiting'],
    ['정원이 참', { confirmedCount: 6 }, 'recruit_closed'],
    ['입금대기까지 합쳐 정원이 참', { confirmedCount: 4, pendingPaymentCount: 2 }, 'recruit_closed'],
    ['정원 없는 리그', { kind: 'regular_league', maxTeams: null, teamCount: undefined, confirmedCount: 20 }, 'recruiting'],
    ['준비 중', { status: 'draft' }, 'preparing'],
    ['닫힘', { status: 'closed' }, 'recruit_closed'],
    ['진행 중', { status: 'in_progress' }, 'ongoing'],
    ['종료', { status: 'completed' }, 'completed'],
    ['취소', { status: 'cancelled' }, null],
  ] as const)('%s', (_name, overrides, stage) => {
    expect(competitionStageOf(buildItem({ teamCount: 6, registrationDeadlineAt: deadline, ...overrides }))).toBe(stage);
  });

  it('서버가 정한 묶음이 있으면 그 값을 쓴다', () => {
    expect(competitionStageOf(buildItem({ confirmedCount: 16, stage: 'recruiting' }))).toBe('recruiting');
  });
});

describe('TournamentCard — 신청을 받는 줄', () => {
  it('기간은 요일만 따로 감싸 좁은 폰에서 숨기고, 하루짜리는 그대로 둔다', () => {
    const weekdays = (container: HTMLElement) => [...container.querySelectorAll('[class*="weekday"]')].map((el) => el.textContent);
    const start = '2027-01-03T10:00:00.000Z';
    const range = render(<TournamentCard item={buildItem({ scheduledAt: start, scheduledEndAt: '2027-02-14T10:00:00.000Z' })} />);
    expect(row()).toContain('1/3 (일)~2/14 (일)');
    expect(weekdays(range.container)).toEqual([' (일)', ' (일)']);
    range.unmount();
    const single = render(<TournamentCard item={buildItem({ scheduledAt: start, scheduledEndAt: start })} />);
    expect(row()).toContain('1/3 (일)');
    expect(weekdays(single.container)).toEqual([]);
  });

  it('참가비와 확정·입금대기 수, 두 칸짜리 막대를 보여 준다', () => {
    render(<TournamentCard item={buildItem({ entryFee: 300000, confirmedCount: 11, pendingPaymentCount: 4, teamCount: 20 })} />);
    expect(screen.getByText('팀당 300,000원')).toBeInTheDocument();
    expect(screen.getByText('11/20팀 · 입금대기 4')).toBeInTheDocument();
    expect([...screen.getByTestId('applicant-bar').children].map((part) => Math.round(parseFloat((part as HTMLElement).style.width)))).toEqual([55, 20]);
  });

  it('대기 팀이 없으면 확정 수만, 무료 대회의 대기는 확인대기로 적는다', () => {
    const { rerender } = render(<TournamentCard item={buildItem({ confirmedCount: 8, teamCount: 20 })} />);
    expect(screen.getByText('8/20팀 신청')).toBeInTheDocument();
    expect(screen.getByText('무료')).toBeInTheDocument();
    rerender(<TournamentCard item={buildItem({ confirmedCount: 8, pendingPaymentCount: 1, teamCount: 20 })} />);
    expect(screen.getByText('8/20팀 · 확인대기 1')).toBeInTheDocument();
  });

  it('80%부터 신청 수를 강조한다', () => {
    const { rerender } = render(<TournamentCard item={buildItem({ teamCount: 10, confirmedCount: 7 })} />);
    const calm = screen.getByText('7/10팀 신청').className;
    rerender(<TournamentCard item={buildItem({ teamCount: 10, confirmedCount: 7, pendingPaymentCount: 1 })} />);
    expect(screen.getByText('7/10팀 · 확인대기 1').className).not.toBe(calm);
  });

  it('정원이 없는 리그는 참가 팀 수만 적고 막대와 정하지 않은 참가비를 그리지 않는다', () => {
    render(<TournamentCard item={buildItem({ kind: 'regular_league', maxTeams: null, entryFeeConfigured: false, teamCount: 8, confirmedCount: 3 })} />);
    expect(screen.getByText('3팀 참가')).toBeInTheDocument();
    expect(screen.queryByTestId('applicant-bar')).not.toBeInTheDocument();
    expect(row()).not.toMatch(/무료|\/8/);
  });

  it.each([
    ['8일 남음', '2027-01-06T14:59:00.000Z', null],
    ['7일 남음', '2027-01-05T14:59:00.000Z', '마감 D-7'],
    ['오늘', '2026-12-29T14:59:00.000Z', '오늘 마감'],
    ['정하지 않음', null, null],
  ])('마감 배지는 7일 전부터 보인다: %s', (_name, registrationDeadlineAt, badge) => {
    render(<TournamentCard item={buildItem({ registrationDeadlineAt })} />);
    if (badge) expect(screen.getByText(badge)).toBeInTheDocument();
    else expect(row()).not.toContain('마감');
  });
});

describe('TournamentCard — 그 밖의 줄', () => {
  it('진행 중은 다음 경기나 지금 경기 중을 보여 준다', () => {
    const ongoing = (nextMatch: V1TournamentListItem['nextMatch']) => <TournamentCard item={buildItem({ status: 'in_progress', confirmedCount: 12, nextMatch })} />;
    const { rerender } = render(ongoing({ startAt: '2026-12-29T11:00:00.000Z', live: false, label: '2주차' }));
    expect(screen.getByText('2주차 · 다음 경기 오늘 20:00')).toBeInTheDocument();
    expect(row()).toContain('12팀');
    rerender(ongoing({ startAt: '2026-12-29T02:30:00.000Z', live: true, label: '8강' }));
    expect(screen.getByText('지금 경기 중')).toBeInTheDocument();
    rerender(ongoing(null));
    expect(screen.getByText('다음 일정을 정하고 있어요')).toBeInTheDocument();
  });

  it('접수 마감은 확정 팀 수, 종료는 우승팀이나 참가 팀 수를 적는다', () => {
    const { rerender } = render(<TournamentCard item={buildItem({ status: 'closed', confirmedCount: 3 })} />);
    expect(screen.getByText('3팀 참가 확정')).toBeInTheDocument();
    expect(screen.queryByTestId('applicant-bar')).not.toBeInTheDocument();
    rerender(<TournamentCard item={buildItem({ status: 'completed', confirmedCount: 0 })} />);
    expect(screen.getByText('0팀 참가')).toBeInTheDocument();
    rerender(<TournamentCard item={buildItem({ status: 'completed', confirmedCount: 16, championName: '한강 FC' })} />);
    expect(screen.getByText('우승 한강 FC')).toBeInTheDocument();
    expect(row()).toContain('16팀');
  });
});

describe('TournamentCard — 종류와 부문', () => {
  // 리그 방식으로 치르는 대회(format)는 리그가 아니다 — 종류는 kind 로만 정한다.
  it.each([
    [{ kind: 'regular_tournament' }, '대회'],
    [{ kind: 'regular_tournament', format: 'league' }, '대회'],
    [{ kind: 'regular_league' }, '리그'],
  ] as const)('%j → %s', (overrides, badge) => {
    render(<TournamentCard item={buildItem(overrides)} />);
    expect(screen.getByText(badge, { exact: true })).toBeInTheDocument();
    expect(screen.queryByText(badge === '대회' ? '리그' : '대회', { exact: true })).not.toBeInTheDocument();
    expect(screen.getByText('풋살', { exact: true })).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/tournaments/tournament-1');
  });

  it('성별 부문은 정한 대회만 적는다', () => {
    const { rerender } = render(<TournamentCard item={buildItem({ genderCategory: 'female', venue: '합성 구장' })} />);
    expect(screen.getByText('여성부 · 합성 구장')).toBeInTheDocument();
    rerender(<TournamentCard item={buildItem({ genderCategory: null, venue: '합성 구장' })} />);
    expect(screen.getByText('합성 구장')).toBeInTheDocument();
  });

  it('클릭 라벨에 섹션과 순번을 싣는다', () => {
    render(<TournamentCard item={buildItem()} position={3} />);
    const card = screen.getByRole('listitem');
    expect(card).toHaveAttribute('data-ga', 'list_card');
    expect(card).toHaveAttribute('data-ga-section', 'list');
    expect(card).toHaveAttribute('data-ga-position', '3');
  });
});

describe('TournamentCard — 커버 이미지 fallback', () => {
  it('renders a trophy fallback (no <img>) when coverImageUrl is missing', () => {
    const { container } = render(<TournamentCard item={buildItem({ coverImageUrl: null })} />);

    expect(container.querySelector('img')).not.toBeInTheDocument();
    expect(container.querySelector('svg')).toBeInTheDocument();
  });

  it('still renders the real <img> when coverImageUrl is present (regression guard)', () => {
    const { container } = render(
      <TournamentCard item={buildItem({ coverImageUrl: '/uploads/cover-real.jpg' })} />,
    );

    const img = container.querySelector('img');
    expect(resolveNextImageSrc(img)).toBe('/uploads/cover-real.jpg');
  });

  it('falls back to promoHomeImageUrl when coverImageUrl is missing but a promo photo exists', () => {
    const { container } = render(
      <TournamentCard
        item={buildItem({ coverImageUrl: null, promoHomeImageUrl: '/uploads/promo-home.jpg' })}
      />,
    );

    const img = container.querySelector('img');
    expect(resolveNextImageSrc(img)).toBe('/uploads/promo-home.jpg');
  });

  it('prefers coverImageUrl over promoHomeImageUrl when both are present', () => {
    const { container } = render(
      <TournamentCard
        item={buildItem({
          coverImageUrl: '/uploads/cover-real.jpg',
          promoHomeImageUrl: '/uploads/promo-home.jpg',
        })}
      />,
    );

    const img = container.querySelector('img');
    expect(resolveNextImageSrc(img)).toBe('/uploads/cover-real.jpg');
  });

  it('renders the trophy fallback when neither coverImageUrl nor promoHomeImageUrl exist', () => {
    const { container } = render(
      <TournamentCard item={buildItem({ coverImageUrl: null, promoHomeImageUrl: null })} />,
    );

    expect(container.querySelector('img')).not.toBeInTheDocument();
    expect(container.querySelector('svg')).toBeInTheDocument();
  });
});
