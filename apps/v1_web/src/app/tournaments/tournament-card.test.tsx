import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveNextImageSrc } from '@/test/next-image';
import type { V1TournamentListItem } from '@/types/api';
import { TournamentCard } from './tournament-card';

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

describe('TournamentCard — 리그와 대회의 진행 상태', () => {
  it.each([
    ['regular_league', 'group_knockout', '시즌 진행 중'],
    ['regular_tournament', 'league', '대회 진행 중'],
    ['regular_tournament', 'knockout', '대회 진행 중'],
  ] as const)('%s/%s 카드에는 %s을 표시해요', (kind, format, label) => {
    const item = buildItem({ kind, format, status: 'in_progress' });
    render(<TournamentCard item={item} />);
    expect(screen.getByText(label, { exact: true })).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAccessibleName(expect.stringContaining(`${item.title} — 풋살 — ${label}`));
  });
});

describe('TournamentCard — 메타 줄의 구분점', () => {
  it('구분점은 뒤따르는 낱말과 한 덩어리라 줄 끝에 홀로 남지 않아요', () => {
    render(<TournamentCard item={buildItem({ venue: '합성 구장' })} />);

    for (const word of [screen.getByText('대회', { exact: true }), screen.getByText('합성 구장')]) {
      expect(word.parentElement).toHaveTextContent(`·${word.textContent}`, { normalizeWhitespace: false });
      expect(word.previousElementSibling).toHaveTextContent('·');
    }
  });
});

describe('TournamentCard — 신청 마감 계약', () => {
  const deadline = '2026-10-08T00:00:00.000Z';

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { condition: '마감 직전', now: '2026-10-07T23:59:59.999Z', overrides: {}, expected: '신청 접수 중' },
    { condition: '마감과 같은 시각', now: deadline, overrides: {}, expected: '신청 접수 중' },
    { condition: '마감 직후', now: '2026-10-08T00:00:00.001Z', overrides: {}, expected: '접수 마감' },
    { condition: '마감 후 정원이 거의 찬 대회', now: '2026-10-08T00:00:00.001Z', overrides: { confirmedCount: 5 }, expected: '접수 마감' },
    { condition: '마감 전 정원이 거의 찬 대회', now: '2026-10-07T23:59:59.999Z', overrides: { confirmedCount: 5 }, expected: '신청 접수 중' },
    { condition: '마감 전 정원이 찬 대회', now: '2026-10-07T23:59:59.999Z', overrides: { confirmedCount: 6 }, expected: '접수 마감' },
    { condition: '마감 전 대기 팀으로 정원이 찬 대회', now: '2026-10-07T23:59:59.999Z', overrides: { pendingPaymentCount: 6 }, expected: '접수 마감' },
    { condition: '정원이 0인 대회', now: deadline, overrides: { teamCount: 0 }, expected: '접수 마감' },
    { condition: '마감을 정하지 않은 대회', now: '2026-10-08T00:00:00.001Z', overrides: { registrationDeadlineAt: null }, expected: '신청 접수 중' },
    { condition: '마감 후 준비 중인 대회', now: '2026-10-08T00:00:00.001Z', overrides: { status: 'draft' }, expected: '준비 중' },
    { condition: '마감 후 닫힌 대회', now: '2026-10-08T00:00:00.001Z', overrides: { status: 'closed' }, expected: '접수 마감' },
    { condition: '마감 후 진행 중인 대회', now: '2026-10-08T00:00:00.001Z', overrides: { status: 'in_progress' }, expected: '대회 진행 중' },
    { condition: '마감 후 종료된 대회', now: '2026-10-08T00:00:00.001Z', overrides: { status: 'completed' }, expected: '종료' },
    { condition: '마감 후 취소된 대회', now: '2026-10-08T00:00:00.001Z', overrides: { status: 'cancelled' }, expected: '취소' },
  ] as const)('$condition일 때 배지와 링크 이름은 $expected예요', ({ now, overrides, expected }) => {
    // Given: #48 API의 모집 상태·마감·정원이며 시간만 경계별로 고정한다.
    vi.setSystemTime(new Date(now));
    const item = buildItem({
      id: '363a481c-9b33-446f-b848-c78bd1d0ad7d',
      title: '(테스트) 제2회 BUFF 백석대',
      teamCount: 6,
      registrationDeadlineAt: deadline,
      ...overrides,
    });

    // When: 실제 목록이 소비하는 카드와 공유 UI를 렌더한다.
    render(<TournamentCard item={item} />);

    // Then: 보이는 배지와 스크린리더의 링크 이름이 같은 신청 상태를 말한다.
    expect(screen.getByText(expected, { exact: true })).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAccessibleName(expect.stringContaining(expected));
  });
});

describe('TournamentCard — 화면 체류 중 신청 마감', () => {
  const deadline = '2026-10-08T00:00:30.000Z';

  beforeEach(() => {
    // Next Link의 별도 timeout은 제외하고 카드의 시계·반복 갱신만 측정해요.
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date('2026-10-08T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { confirmedCount: 0, initialLabel: '신청 접수 중' },
    { confirmedCount: 5, initialLabel: '신청 접수 중' },
  ])('$initialLabel 카드를 열어 둔 채 마감이 지나면 배지와 링크 이름을 갱신해요', ({ confirmedCount, initialLabel }) => {
    // Given: 30초 뒤 마감될 실제 카드가 목록에 남아 있어요.
    const item = buildItem({ teamCount: 6, confirmedCount, registrationDeadlineAt: deadline });
    render(<TournamentCard item={item} />);
    expect(screen.getByText(initialLabel, { exact: true })).toBeInTheDocument();

    // When: 부모 rerender나 새 API 응답 없이 홈과 같은 갱신 주기가 지나가요.
    act(() => { vi.advanceTimersByTime(60_000); });

    // Then: 동일한 상세 링크를 유지하면서 보이는 상태와 접근성 이름만 마감으로 바꿔요.
    expect(screen.getByText('접수 마감', { exact: true })).toBeInTheDocument();
    expect(screen.queryByText(initialLabel, { exact: true })).not.toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAccessibleName(`${item.title} — 풋살 — 접수 마감`);
    expect(screen.getByRole('link')).toHaveAttribute('href', `/tournaments/${item.id}`);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    { condition: '닫힌 대회', overrides: { status: 'closed' } },
    { condition: '준비 중 대회', overrides: { status: 'draft' } },
    { condition: '진행 중 대회', overrides: { status: 'in_progress' } },
    { condition: '종료된 대회', overrides: { status: 'completed' } },
    { condition: '취소된 대회', overrides: { status: 'cancelled' } },
    { condition: '지난 마감', overrides: { registrationDeadlineAt: '2026-10-07T23:59:59.999Z' } },
    { condition: '유효하지 않은 마감', overrides: { registrationDeadlineAt: 'invalid-date' } },
    { condition: '없는 마감', overrides: { registrationDeadlineAt: null } },
    { condition: '정원이 찬 대회', overrides: { confirmedCount: 6 } },
  ] as const)('$condition에는 갱신 타이머를 남기지 않아요', ({ overrides }) => {
    // Given: 현재 시각을 따라 다시 판정할 미래 신청 게이트가 없어요.
    const item = buildItem({ teamCount: 6, registrationDeadlineAt: deadline, ...overrides });
    // When: 실제 카드를 렌더해요.
    render(<TournamentCard item={item} />);
    // Then: 상태를 바꿀 수 없는 카드에 반복 작업을 등록하지 않아요.
    expect(vi.getTimerCount()).toBe(0);
  });

  it('미래 마감 카드가 목록에서 제거되면 갱신 타이머도 정리해요', () => {
    // Given: 미래 신청 마감을 기다리는 카드가 있어요.
    const { unmount } = render(<TournamentCard item={buildItem({ registrationDeadlineAt: deadline })} />);
    expect(vi.getTimerCount()).toBe(1);
    // When: 목록 전환으로 카드가 사라져요.
    unmount();
    // Then: 사라진 카드의 갱신 작업이 계속 남아 있지 않아요.
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('TournamentCard — 클릭 라벨', () => {
  it('목록 카드는 섹션과 순번을 싣고, 미리보기 카드(interactive=false)는 싣지 않는다', () => {
    const { container, rerender } = render(<TournamentCard item={buildItem()} position={3} />);
    const card = container.querySelector('[role="listitem"]');
    expect(card).toHaveAttribute('data-ga', 'list_card');
    expect(card).toHaveAttribute('data-ga-section', 'list');
    expect(card).toHaveAttribute('data-ga-position', '3');

    rerender(<TournamentCard item={buildItem()} position={3} interactive={false} />);
    expect(container.querySelector('[data-ga]')).toBeNull();
  });
});

describe('TournamentCard — 커버 이미지 fallback', () => {
  it('renders a sport-glyph SVG fallback (no <img>) when coverImageUrl is missing', () => {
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

  it('renders the sport-glyph fallback when neither coverImageUrl nor promoHomeImageUrl exist', () => {
    const { container } = render(
      <TournamentCard item={buildItem({ coverImageUrl: null, promoHomeImageUrl: null })} />,
    );

    expect(container.querySelector('img')).not.toBeInTheDocument();
    expect(container.querySelector('svg')).toBeInTheDocument();
  });

  it('shows the tournament gender category without guessing for legacy rows', () => {
    const { rerender } = render(
      <TournamentCard item={buildItem({ genderCategory: 'female' })} />,
    );

    expect(screen.getByLabelText('성별 카테고리: 여성부')).toBeInTheDocument();
    rerender(<TournamentCard item={buildItem({ genderCategory: null })} />);
    expect(screen.getByLabelText('성별 카테고리: 성별 부문 미지정')).toBeInTheDocument();
  });
});

/** 무제한 리그는 거울 teamCount를 정원으로 쓰지 않고 진행바도 그리지 않는다. */
describe('TournamentCard — 무제한 리그는 정원 진행바를 그리지 않는다', () => {
  // 2026-11-03: 오른쪽 위 배지는 상태 하나 — 초안은 '준비 중', 접수 중은 '신청 접수 중', 마감은 '접수 마감'이다.
  it.each([
    ['draft', '준비 중'],
    ['open', '신청 접수 중'],
    ['closed', '접수 마감'],
  ] as const)('%s 리그는 %s로 표시한다', (status, badge) => {
    const item = buildItem({ kind: 'regular_league', status, registrationDeadlineAt: '2099-01-01T00:00:00.000Z' });
    render(<TournamentCard item={item} />);
    expect(screen.getByRole('link')).toHaveAccessibleName(`${item.title} — 풋살 — ${badge}`);
    expect(screen.getAllByText(badge, { exact: true })).toHaveLength(1);
    expect(screen.queryByText('시작 전', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText('접수 안 함', { exact: true })).not.toBeInTheDocument();
  });

  /** 리그의 참가팀 정원은 nullable maxTeams로 말한다. */
  const leagueItem = () => {
    const item = buildItem({ kind: 'regular_league', maxTeams: null, confirmedCount: 2 });
    delete item.teamCount;
    return item;
  };

  it('리그 카드는 쿼리 없는 이전 상세로 간다', () => {
    const item = leagueItem();
    render(<TournamentCard item={item} />);
    expect(screen.getByRole('link')).toHaveAttribute('href', `/tournaments/${item.id}`);
  });

  it('리그 카드에 정원 진행바가 없다', () => {
    render(<TournamentCard item={leagueItem()} />);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('대회 카드에는 정원 진행바가 있다 — 대조군', () => {
    // 이 대조군이 없으면 진행바를 통째로 지워도 위 테스트가 통과한다.
    render(<TournamentCard item={buildItem({ teamCount: 16, confirmedCount: 4 })} />);
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('리그 카드는 참가 팀 수를 confirmedCount 로 적는다 — "/정원" 이 없다', () => {
    const { container } = render(<TournamentCard item={leagueItem()} />);
    const text = (container.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).toContain('2');
    expect(text).toContain('팀 참가');
    // 스키마 기본값 8 이 새어 나오면 여기서 잡힌다.
    expect(text).not.toContain('8');
    expect(text).not.toContain('팀 확정');
  });

  it('대회 카드는 확정/정원을 적는다 — 대조군', () => {
    const { container } = render(<TournamentCard item={buildItem({ teamCount: 16, confirmedCount: 4 })} />);
    const text = (container.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).toContain('16');
    expect(text).toContain('팀 확정');
    expect(text).not.toContain('팀 참가');
  });
});

/**
 * #7 (실사용자 발견 버그, 2026-09-19): 정원이 이미 다 찬 대회는 관리자가 아직 상태를
 * '마감'으로 바꾸지 않았어도 상단 배지가 하단 정원 표시와 어긋나면 안 된다.
 */
describe('TournamentCard — 정원이 다 찼으면 상태가 open이어도 마감 배지를 보여준다', () => {
  it('정원이 가득 찼는데 status는 아직 open이면 "모집 중"을 보여주지 않는다', () => {
    const { container } = render(
      <TournamentCard item={buildItem({ status: 'open', teamCount: 4, confirmedCount: 4 })} />,
    );
    const text = (container.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).not.toContain('신청 접수 중');
  });

  it('입금대기 팀까지 합쳐 정원이 찼어도 마감으로 본다', () => {
    const { container } = render(
      <TournamentCard
        item={buildItem({ status: 'open', teamCount: 4, confirmedCount: 2, pendingPaymentCount: 2 })}
      />,
    );
    const text = (container.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).not.toContain('신청 접수 중');
  });

  it('정원이 남아 있으면 그대로 "모집 중"을 보여준다 — 대조군', () => {
    const { container } = render(
      <TournamentCard item={buildItem({ status: 'open', teamCount: 4, confirmedCount: 2 })} />,
    );
    const text = (container.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).toContain('신청 접수 중');
  });

  it('접수 중인 무제한 리그는 정원과 상관없이 접수 중이다', () => {
    const item = buildItem({ kind: 'regular_league', status: 'open', maxTeams: null,
      registrationDeadlineAt: '2099-08-10T14:59:00.000Z', confirmedCount: 2 });
    delete item.teamCount;
    const { container } = render(<TournamentCard item={item} />);
    const text = (container.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).not.toContain('시작 전');
    expect(text).toContain('신청 접수 중');
  });
});

/**
 * 한 목록에 대회와 리그가 섞이면 **어느 쪽인지 카드에서 보여야 한다.**
 * 상태 배지(모집중·진행중·종료)는 두 종류가 글자까지 같아서 구분에 못 쓴다.
 */
describe('TournamentCard — 통합 목록에서 리그를 알아볼 수 있다', () => {
  const leagueItem = () => {
    const item = buildItem({ kind: 'regular_league', confirmedCount: 2 });
    delete item.teamCount;
    return item;
  };

  it('리그 카드에 "리그" 배지가 있다', () => {
    render(<TournamentCard item={leagueItem()} />);
    expect(screen.getByLabelText('정규 리그')).toBeInTheDocument();
  });

  it('대회 카드에는 "리그" 배지가 없다 — 대조군', () => {
    render(<TournamentCard item={buildItem({ teamCount: 16, confirmedCount: 4 })} />);
    expect(screen.queryByLabelText('정규 리그')).toBeNull();
  });

  /**
   * 이름 아래 배지는 종목 / 리그·대회 / 성별 조건 세 가지다(2026-11-03). 성별을 받기 전에 만든 리그는
   * `genderCategory` 가 null 이라 같은 "성별 부문 미지정" 배지가 카드마다 붙으면 소음이므로 그리지 않고,
   * 성별을 고른 리그에는 대회처럼 그린다.
   */
  it('리그 카드는 성별 조건이 있으면 성별 배지를 그리고 비어 있으면 그리지 않는다', () => {
    const { rerender } = render(<TournamentCard item={{ ...leagueItem(), genderCategory: 'female' }} />);
    expect(screen.getByLabelText('성별 카테고리: 여성부')).toBeInTheDocument();
    rerender(<TournamentCard item={{ ...leagueItem(), genderCategory: null }} />);
    expect(screen.queryByLabelText(/^성별 카테고리:/)).toBeNull();
  });

  it('대회 카드에는 "대회" 배지가 있고 리그 카드에는 "리그" 배지가 있다', () => {
    const { rerender } = render(<TournamentCard item={buildItem({ teamCount: 16, confirmedCount: 4 })} />);
    expect(screen.getByLabelText('정규 대회')).toHaveTextContent('대회');
    rerender(<TournamentCard item={leagueItem()} />);
    expect(screen.getByLabelText('정규 리그')).toHaveTextContent('리그');
    expect(screen.queryByLabelText('정규 대회')).toBeNull();
  });

  it('대회 카드에는 성별 배지가 있다 — 대조군', () => {
    render(<TournamentCard item={buildItem({ teamCount: 16, confirmedCount: 4 })} />);
    expect(screen.getByLabelText(/^성별 카테고리:/)).toBeInTheDocument();
  });

  /**
   * **`isLeagueCompetition` 을 여기 쓰면 이 테스트가 red 가 된다.**
   * ```
   * 리그 방식 대회   format='league'  kind='regular_tournament'   ← 진짜 대회 (alpha 실측 7건)
   * 정규 리그 시즌   kind='regular_league'                        ← 거울 행
   * isLeagueCompetition   둘 다 true
   * ```
   * 그 헬퍼는 *"리그처럼 그릴까"* 에 답한다 — 리그 방식 대회도 순위표를 쓰므로 맞다.
   * 하지만 *"정원·성별 데이터가 있나"* 는 **무엇인가**의 질문이고, 리그 방식 대회는
   * 진짜 대회라 둘 다 있다. 배지를 헬퍼로 고르면 **대회를 리그라고 말하게 된다.**
   */
  it('리그 방식으로 치르는 대회는 리그가 아니다 — 배지도 정원도 대회 그대로', () => {
    render(
      <TournamentCard
        item={buildItem({ format: 'league', kind: 'regular_tournament', teamCount: 16, confirmedCount: 4 })}
      />,
    );
    expect(screen.queryByLabelText('정규 리그')).toBeNull();
    expect(screen.getByLabelText(/^성별 카테고리:/)).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });
});

describe('TournamentCard — 모집 상태와 하단 정보', () => {
  it.each([
    { status: 'open', confirmedCount: 14, pendingPaymentCount: 1, expected: '신청 접수 중' },
    { status: 'open', confirmedCount: 11, pendingPaymentCount: 5, expected: '신청 접수 중' },
    { status: 'open', confirmedCount: 16, pendingPaymentCount: 0, expected: '신청 접수 중' },
    { status: 'open', confirmedCount: 19, pendingPaymentCount: 0, expected: '신청 접수 중' },
    { status: 'open', confirmedCount: 15, pendingPaymentCount: 5, expected: '접수 마감' },
    { status: 'closed', confirmedCount: 4, pendingPaymentCount: 0, expected: '접수 마감' },
    { status: 'in_progress', confirmedCount: 18, pendingPaymentCount: 0, expected: '대회 진행 중' },
    { status: 'completed', confirmedCount: 20, pendingPaymentCount: 0, expected: '종료' },
    { status: 'cancelled', confirmedCount: 18, pendingPaymentCount: 0, expected: '취소' },
  ] as const)('$status · 확정 $confirmedCount + 대기 $pendingPaymentCount → $expected', ({ expected, ...values }) => {
    render(<TournamentCard item={buildItem({ ...values, teamCount: 20 })} />);
    expect(screen.getByRole('link')).toHaveAccessibleName(expect.stringContaining(expected));
    expect(screen.getAllByText(expected, { exact: true })).toHaveLength(1);
    if (expected !== '신청 접수 중') expect(screen.queryByText('신청 접수 중')).not.toBeInTheDocument();
  });

  it('확정과 입금 대기 수를 나눈 예약 현황과 금액을 표시하고 막대는 하나만 유지한다', () => {
    render(<TournamentCard item={buildItem({ entryFee: 300000, confirmedCount: 11, pendingPaymentCount: 5, teamCount: 20 })} />);
    expect(screen.getByText('참가비', { exact: true })).toBeInTheDocument();
    expect(screen.getByText('300,000원', { exact: true })).toBeInTheDocument();
    expect(screen.getByText('11 + 5 / 20 팀 예약', { exact: true })).toBeInTheDocument();
    expect(screen.queryByText('16/20팀 예약', { exact: true })).not.toBeInTheDocument();
    expect(screen.getByText('입금대기 5팀', { exact: true })).toBeInTheDocument();
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
  });

  it('대기 팀이 없으면 대기 안내 없이 확정 수만 보여준다', () => {
    render(<TournamentCard item={buildItem({ confirmedCount: 8, pendingPaymentCount: 0, teamCount: 20 })} />);
    expect(screen.getByText('8/20팀 확정', { exact: true })).toBeInTheDocument();
    expect(screen.queryByText(/(?:입금|확인)대기/)).not.toBeInTheDocument();
  });

  it('무료 대회에는 입금대기 대신 확인대기를 표시한다', () => {
    render(<TournamentCard item={buildItem({ entryFee: 0, confirmedCount: 11, pendingPaymentCount: 5, teamCount: 20 })} />);
    expect(screen.getByText('무료', { exact: true })).toBeInTheDocument();
    expect(screen.getByText('확인대기 5팀', { exact: true })).toBeInTheDocument();
    expect(screen.queryByText(/입금대기/)).not.toBeInTheDocument();
  });
});

describe('TournamentCard — 참가비 표시', () => {
  it('참가비 미설정·정원 무제한 리그는 금액과 거울 정원 대신 실제 참가팀 수를 표시한다', () => {
    render(
      <TournamentCard
        item={buildItem({ kind: 'regular_league', maxTeams: null, entryFee: 0, entryFeeConfigured: false, teamCount: 8, confirmedCount: 3 })}
      />,
    );

    const footer = screen.getByTestId('tournament-card-footer');
    expect(footer).not.toHaveTextContent('참가비');
    expect(footer).not.toHaveTextContent('무료');
    expect(footer).toHaveTextContent('3팀 참가');
    expect(footer).not.toHaveTextContent('/8');
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('설정된 리그는 금액을, 0원 확정이면 "무료" 를 그린다', () => {
    const { rerender } = render(
      <TournamentCard item={buildItem({ kind: 'regular_league', entryFee: 80000, entryFeeConfigured: true })} />,
    );
    expect(screen.getByTestId('tournament-card-footer')).toHaveTextContent('참가비80,000원');

    rerender(<TournamentCard item={buildItem({ kind: 'regular_league', entryFee: 0, entryFeeConfigured: true })} />);
    expect(screen.getByTestId('tournament-card-footer')).toHaveTextContent('참가비무료');
  });

  it('대조군: 대회는 무료든 유료든 참가비를 그대로 그린다', () => {
    const { rerender } = render(<TournamentCard item={buildItem({ kind: 'regular_tournament', entryFee: 0 })} />);
    expect(screen.getByTestId('tournament-card-footer')).toHaveTextContent('참가비무료');

    rerender(<TournamentCard item={buildItem({ kind: 'regular_tournament', entryFee: 30000 })} />);
    expect(screen.getByTestId('tournament-card-footer')).toHaveTextContent('참가비30,000원');
  });
});

describe('TournamentCard — 상태 하나로 표시', () => {
  it('상태가 open이어도 마감이 지났으면 접수 마감으로 표시한다', () => {
    render(<TournamentCard item={buildItem({ registrationDeadlineAt: '2000-01-01T00:00:00Z' })} />);
    expect(screen.getByText('접수 마감', { exact: true })).toBeInTheDocument();
    expect(screen.queryByText('시작 전', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText('신청 접수 중', { exact: true })).not.toBeInTheDocument();
  });
  it('진행 중인 리그는 마감이 남아도 시즌 진행 중 하나만 표시한다', () => {
    render(<TournamentCard item={buildItem({ kind: 'regular_league', status: 'in_progress', teamCount: undefined, registrationDeadlineAt: '2099-12-01T00:00:00Z' })} />);
    expect(screen.getByText('시즌 진행 중', { exact: true })).toBeInTheDocument();
    expect(screen.queryByText('접수 안 함', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText('신청 접수 중', { exact: true })).not.toBeInTheDocument();
  });
  it('리그의 마감 미설정 초안은 준비 중으로 표시한다', () => {
    render(<TournamentCard item={buildItem({ kind: 'regular_league', status: 'draft', teamCount: undefined, registrationDeadlineAt: null })} />);
    expect(screen.getByText('준비 중', { exact: true })).toBeInTheDocument();
    expect(screen.queryByText('접수 안 함', { exact: true })).not.toBeInTheDocument();
  });
  it('접수 중이고 정원이 80% 이상 찼을 때만 잔여 자리 적음을 덧붙인다', () => {
    const { rerender } = render(<TournamentCard item={buildItem({ teamCount: 10, confirmedCount: 8 })} />);
    expect(screen.getByText('잔여 자리 적음')).toBeInTheDocument();
    rerender(<TournamentCard item={buildItem({ teamCount: 10, confirmedCount: 10 })} />);
    expect(screen.queryByText('잔여 자리 적음')).not.toBeInTheDocument();
    rerender(<TournamentCard item={buildItem({ teamCount: 10, confirmedCount: 2 })} />);
    expect(screen.queryByText('잔여 자리 적음')).not.toBeInTheDocument();
  });
});
