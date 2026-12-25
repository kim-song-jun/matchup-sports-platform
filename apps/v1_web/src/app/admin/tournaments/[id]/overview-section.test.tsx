/**
 * overview-section.test.tsx
 *
 * 개요는 「지금 무엇이 비었는지」를 보여 주고 **고칠 화면으로 바로 보내는** 것이 존재 이유다.
 * 목록만 뜨고 링크가 엉뚱한 데로 가면 화면이 없는 것과 같다.
 */
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1Tournament } from '@/types/api';
import type { StagePlan } from '@/types/stage-plan';
import { TournamentOverviewSection } from './overview-section';

const h = vi.hoisted(() => ({
  tournamentQuery: { current: {} as Record<string, unknown> },
  search: 'x=1',
  replace: vi.fn(),
  basePath: undefined as string | undefined,
  stageView: { current: { data: undefined } as { data?: unknown } },
  stageViewCalls: [] as Array<{ id: string; options?: { enabled?: boolean } }>,
}));

vi.mock('@/hooks/use-stage-plan', () => ({
  useStagePlanView: (id: string, options?: { enabled?: boolean }) => {
    h.stageViewCalls.push({ id, options });
    return options?.enabled === false ? { data: undefined } : h.stageView.current;
  },
}));

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AdminTournament: () => h.tournamentQuery.current,
}));

vi.mock('./tournament-admin-context', () => ({
  useTournamentAdmin: () => ({ tournamentId: 'tournament-1', basePath: h.basePath, canWrite: true, showToast: vi.fn() }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/tournaments/tournament-1/overview',
  useSearchParams: () => new URLSearchParams(h.search),
  useRouter: () => ({ replace: h.replace }),
}));

const BASE = '/admin/tournaments/tournament-1';

beforeEach(() => {
  h.search = 'x=1';
  h.basePath = undefined;
  h.replace.mockClear();
  h.stageView.current = { data: undefined };
  h.stageViewCalls.length = 0;
});

/** 비어 있는 설정이 하나도 없는 접수 중 대회 — 각 시험이 필요한 값만 바꾼다. */
function renderWith(tournament: Partial<V1Tournament>) {
  h.tournamentQuery.current = {
    data: {
      id: 'tournament-1',
      status: 'open',
      venue: '서울 풋살장',
      registrationDeadlineAt: '2099-08-25T09:00:00+09:00',
      rosterDeadlineAt: '2099-08-28T09:00:00+09:00',
      scheduledAt: '2099-08-30T09:00:00+09:00',
      scheduledEndAt: null,
      bracketPublishedAt: '2020-01-01T09:00:00+09:00',
      bracketPublishScheduledAt: null,
      coverImageUrl: '/uploads/2026/08/cover.webp',
      entryFee: 0,
      bankAccount: null,
      prizePool: 1000000,
      prizeSummary: null,
      prizeBreakdown: null,
      minPlayers: 6,
      maxPlayers: 10,
      teamCount: 8,
      registrationCount: 5,
      operationCounts: { registrations: 5, fixtures: 12, announcements: 2 },
      ...tournament,
    },
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  };
  return render(<TournamentOverviewSection />);
}

const checklist = () => screen.getByRole('region', { name: '채워야 할 설정' });

/** 설정 행 하나 — 이름이 같은 글자는 행 안의 label 로만 찾는다. */
function row(label: string) {
  const found = within(checklist())
    .getAllByRole('listitem')
    .find((item) => within(item).queryByText(label, { selector: 'p' }));
  if (!found) throw new Error(`「${label}」 행이 없어요.`);
  return found;
}

describe('TournamentOverviewSection — 채워야 할 설정', () => {
  it('필요 항목은 해당 섹션 시트 딥링크로, 대진·공지는 그 탭으로 보낸다', () => {
    renderWith({
      venue: null,
      entryFee: 30000,
      bankAccount: null,
      operationCounts: { registrations: 5, fixtures: 0, announcements: 0 },
    });

    expect(within(row('장소')).getByRole('link', { name: '장소 정하기' })).toHaveAttribute('href', `${BASE}/info?edit=schedule&field=venue`);
    expect(within(row('정산 계좌')).getByRole('link')).toHaveAttribute('href', `${BASE}/info?edit=entry&field=bankAccount`);
    expect(within(row('대진')).getByRole('link')).toHaveAttribute('href', `${BASE}/bracket`);
    expect(within(row('공지')).getByRole('link')).toHaveAttribute('href', `${BASE}/announcements`);
    expect(within(row('공지')).queryByText(/공지로 남겨요/)).toBeNull();
  });

  it('스태프 면처럼 기본 경로가 다르면 그 경로 아래로 보낸다', () => {
    h.basePath = '/tournament-management/tournaments/tournament-1';
    renderWith({ venue: null, operationCounts: { registrations: 5, fixtures: 12, announcements: 0 } });

    expect(within(row('장소')).getByRole('link')).toHaveAttribute(
      'href',
      '/tournament-management/tournaments/tournament-1/info?edit=schedule&field=venue',
    );
    expect(within(row('공지')).getByRole('link')).toHaveAttribute(
      'href',
      '/tournament-management/tournaments/tournament-1/announcements',
    );
  });

  it('주 버튼은 필요 첫 항목 하나뿐이다', () => {
    renderWith({ venue: null, entryFee: 30000, bankAccount: null });

    const primary = within(checklist())
      .getAllByRole('link')
      .filter((link) => link.className.includes('bg-[var(--blue500)]'));
    expect(primary).toHaveLength(1);
    expect(primary[0]).toHaveTextContent('장소 정하기');
    // 두 번째 필요 항목은 고스트 링크다.
    expect(within(row('정산 계좌')).getByRole('link').className).not.toContain('bg-[var(--blue500)]');
    expect(within(row('정산 계좌')).getByRole('link')).toHaveTextContent('계좌 입력하기');
  });

  it('필요 항목이 없으면 주 버튼이 없다', () => {
    renderWith({ operationCounts: { registrations: 5, fixtures: 12, announcements: 0 } });
    expect(within(checklist()).queryByRole('link', { name: /정하기|입력하기/ })).not.toBeInTheDocument();
    expect(within(checklist()).getAllByRole('link').every((link) => !link.className.includes('bg-[var(--blue500)]'))).toBe(true);
  });

  it('초안은 기본값 확인 항목과 안내 한 줄을 보이고 접수 중에는 기본값 확인이 없다', () => {
    const draft = renderWith({ status: 'draft', venue: null, coverImageUrl: null });

    const badges = within(checklist()).getAllByText(/^(필요|기본값 확인|선택)$/).map((badge) => badge.textContent);
    expect(badges).toEqual(['필요', '기본값 확인', '기본값 확인', '선택']);
    expect(within(checklist()).getByText('접수를 시작하기 전에 확인해 주세요.')).toBeInTheDocument();
    expect(within(row('참가 조건')).getByRole('link')).toHaveAttribute('href', `${BASE}/info?edit=entry`);
    expect(within(row('경기 규칙')).getByRole('link')).toHaveAttribute('href', `${BASE}/info?edit=rules`);
    draft.unmount();

    renderWith({ status: 'open', venue: null, coverImageUrl: null });
    expect(within(checklist()).queryByText('기본값 확인')).not.toBeInTheDocument();
    expect(within(checklist()).queryByText('접수를 시작하기 전에 확인해 주세요.')).not.toBeInTheDocument();
  });

  it('필요 단계 배지는 주황, 나머지는 회색 배지다', () => {
    renderWith({ status: 'draft', venue: null });
    const classOf = (text: string) => within(checklist()).getAllByText(text)[0].className;
    expect(classOf('필요')).toContain('tm-badge-orange');
    expect(classOf('기본값 확인')).toContain('tm-badge-grey');
  });

  it('머리 건수는 모든 단계의 항목 수다', () => {
    renderWith({ status: 'draft', venue: null, coverImageUrl: null, operationCounts: { registrations: 0, fixtures: 0, announcements: 0 } });
    // 필요 1 + 기본값 확인 2 + 선택(공개 화면·대진·공지) 3
    expect(within(checklist()).getByRole('heading', { name: '채워야 할 설정 6건' })).toBeInTheDocument();
    expect(within(checklist()).getAllByRole('listitem')).toHaveLength(6);
  });

  it('다 채워졌으면 확인 메시지를 보인다', () => {
    renderWith({});

    expect(screen.queryByRole('region', { name: '채워야 할 설정' })).not.toBeInTheDocument();
    expect(screen.getByText('비어 있는 설정이 없어요.')).toBeInTheDocument();
  });

  it('종료된 대회는 비어 있는 설정 메시지 대신 대회 마무리 체크리스트 카드를 보여준다', () => {
    renderWith({ status: 'completed' });

    expect(screen.queryByText('비어 있는 설정이 없어요.')).not.toBeInTheDocument();
    const wrapUp = screen.getByRole('region', { name: '대회 마무리 체크리스트' });
    const hrefs = within(wrapUp).getAllByRole('link').map((el) => el.getAttribute('href'));
    expect(hrefs).toEqual([
      `${BASE}/statistics`,
      `${BASE}/awards`,
      `${BASE}/reviews`,
      '/admin/live/tournament-1/videos',
    ]);
  });

  it('여러 단계 초안의 단계 구성 항목은 대진 탭 링크다', () => {
    renderWith({ status: 'draft', format: 'league_knockouts', stagePlan: { version: 1, stages: [] } as StagePlan });

    const link = within(row('단계 구성')).getByRole('link');
    expect(link).toHaveAttribute('href', `${BASE}/bracket`);
    expect(link).toHaveTextContent('대진');
  });
});

describe('TournamentOverviewSection — 요약·KPI', () => {
  it('초안 + 모든 건수 0 이면 KPI 줄이 없고, 공지가 1건이라도 있으면 보인다', () => {
    const empty = renderWith({
      status: 'draft',
      registrationCount: 0,
      operationCounts: { registrations: 0, fixtures: 0, announcements: 0 },
    });
    expect(screen.queryByRole('link', { name: /신청 팀/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^경기 / })).not.toBeInTheDocument();
    empty.unmount();

    renderWith({
      status: 'draft',
      registrationCount: 0,
      operationCounts: { registrations: 0, fixtures: 0, announcements: 1 },
    });
    expect(screen.getByRole('link', { name: /공지 1건/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /신청 팀 0팀/ })).toBeInTheDocument();
  });

  it('operationCounts 가 없는 응답도 NaN·undefined 없이 그린다', () => {
    const { container } = renderWith({ operationCounts: undefined, registrationCount: 5 });

    expect(screen.getByRole('link', { name: /신청 팀 5팀/ })).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/undefined|NaN/);
  });

  it('규모 숫자는 해당 탭 링크이고 보조 줄이 사실을 말한다', () => {
    renderWith({ bracketPublishedAt: null, bracketPublishScheduledAt: '2099-09-01T00:00:00+09:00' });

    const registrations = screen.getByRole('link', { name: /신청 팀 5팀/ });
    expect(registrations).toHaveAttribute('href', `${BASE}/registrations`);
    expect(registrations).toHaveTextContent('정원 8팀');
    const fixtures = screen.getByRole('link', { name: /경기 12개/ });
    expect(fixtures).toHaveAttribute('href', `${BASE}/bracket`);
    expect(fixtures).toHaveTextContent('대진표 아직 비공개');
    expect(screen.getByRole('link', { name: /공지 2건/ })).toHaveAttribute('href', `${BASE}/announcements`);
  });

  it.each([
    [{ operationCounts: { registrations: 5, fixtures: 12, announcements: 0 } }, /공지 0건/, '아직 없어요'],
    [{ operationCounts: { registrations: 5, fixtures: 0, announcements: 2 } }, /경기 0개/, '아직 없어요'],
    [{}, /경기 12개/, '대진표 공개'],
  ] as [Partial<V1Tournament>, RegExp, string][])('보조 줄 — %#', (overrides, name, sub) => {
    renderWith(overrides);
    expect(screen.getByRole('link', { name })).toHaveTextContent(sub);
  });

  it('상태 알약은 밴드에 중복해서 그리지 않는다', () => {
    renderWith({});

    const band = screen.getByRole('region', { name: '대회 진행 상태' });
    expect(within(band).queryByText('접수 중')).not.toBeInTheDocument();
    expect(within(band).getByText(/신청 마감까지/)).toBeInTheDocument();
  });

  it('명단 제출 마감이 없으면 아직 없어요로 보인다', () => {
    renderWith({ rosterDeadlineAt: null });

    const band = screen.getByRole('region', { name: '대회 진행 상태' });
    expect(within(band).getByText('명단 제출 마감')).toBeInTheDocument();
    expect(within(band).getByText('아직 없어요')).toBeInTheDocument();
    expect(within(band).getByText('경기 일정')).toBeInTheDocument();
    expect(within(band).getByText('신청 마감')).toBeInTheDocument();
  });

  it('마감이 지났는데 접수 중이면 확인 필요로 표시한다', () => {
    renderWith({ registrationDeadlineAt: '2020-01-01T09:00:00+09:00' });

    const band = screen.getByRole('region', { name: '대회 진행 상태' });
    expect(within(band).getByText('확인 필요')).toBeInTheDocument();
    expect(within(band).getByText('신청 마감 시각이 지났는데 아직 접수 중이에요.')).toBeInTheDocument();
  });
});

describe('TournamentOverviewSection — 참가자 화면', () => {
  it('공개 중·비공개·취소 사유를 글자로 말하고 참가자 화면 링크를 가진다', () => {
    const open = renderWith({ isPublic: true });
    let card = screen.getByRole('region', { name: '참가자 화면' });
    expect(within(card).getByText('공개 중')).toBeInTheDocument();
    expect(within(card).getByText('공개 대회 목록과 검색, 홈 화면에 보여요.')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /참가자에게 보이는 화면 열기/ })).toHaveAttribute('href', '/tournaments/tournament-1');
    open.unmount();

    const hidden = renderWith({ isPublic: false });
    card = screen.getByRole('region', { name: '참가자 화면' });
    expect(within(card).getByText('비공개')).toBeInTheDocument();
    expect(within(card).getByText('일반 사용자에게 숨겨져요.')).toBeInTheDocument();
    hidden.unmount();

    renderWith({ status: 'cancelled', isPublic: true });
    card = screen.getByRole('region', { name: '참가자 화면' });
    expect(within(card).getByText('노출 안 됨')).toBeInTheDocument();
    expect(
      within(card).getByText('취소된 대회는 공개 설정과 관계없이 일반 사용자 화면에 보이지 않아요.'),
    ).toBeInTheDocument();
    expect(within(card).queryByText('공개 중')).not.toBeInTheDocument();
  });

  it('초안은 공개 중이라고 말하지 않고 접수를 시작해야 공개된다고 말한다', () => {
    renderWith({ status: 'draft', isPublic: true });

    const card = screen.getByRole('region', { name: '참가자 화면' });
    expect(within(card).getByText('노출 안 됨')).toBeInTheDocument();
    expect(within(card).getByText('접수를 시작하면 공개돼요.')).toBeInTheDocument();
    expect(within(card).queryByText('공개 중')).not.toBeInTheDocument();
    expect(within(card).queryByText('공개 대회 목록과 검색, 홈 화면에 보여요.')).not.toBeInTheDocument();
  });

  it('초안이면서 비공개로 정해 둔 대회는 접수를 시작해도 비공개라고 말한다', () => {
    renderWith({ status: 'draft', isPublic: false });

    const card = screen.getByRole('region', { name: '참가자 화면' });
    expect(within(card).getByText('비공개')).toBeInTheDocument();
    expect(within(card).getByText('접수를 시작해도 비공개로 유지돼요.')).toBeInTheDocument();
  });

  // 참가자 화면은 초안·비공개·취소 대회에 404 라서, 링크 대신 왜 못 여는지 한 줄을 둔다.
  it.each([
    ['초안', { status: 'draft', isPublic: true }, '그 전에는 참가자 화면이 열리지 않아요.'],
    ['비공개', { status: 'open', isPublic: false }, '공개로 바꾸면 참가자 화면을 열 수 있어요.'],
    ['취소', { status: 'cancelled', isPublic: true }, '취소된 대회는 참가자 화면을 열 수 없어요.'],
  ] as [string, Partial<V1Tournament>, string][])('%s 대회는 참가자 화면 링크 대신 이유를 보인다', (_name, overrides, reason) => {
    renderWith(overrides);

    const card = screen.getByRole('region', { name: '참가자 화면' });
    expect(within(card).queryByRole('link', { name: /참가자에게 보이는 화면 열기/ })).not.toBeInTheDocument();
    expect(within(card).getByText(reason)).toBeInTheDocument();
  });

  it.each(['open', 'closed', 'in_progress', 'completed'] as const)('공개된 %s 대회는 참가자 화면 링크를 가진다', (status) => {
    renderWith({ status, isPublic: true });

    const card = screen.getByRole('region', { name: '참가자 화면' });
    expect(within(card).getByRole('link', { name: /참가자에게 보이는 화면 열기/ })).toBeInTheDocument();
  });
});

describe('TournamentOverviewSection — 방금 만든 초안 안내', () => {
  it('created=1 이면 초안 안내를 보이고 쿼리에서 created 만 뺀 주소로 replace 한다', () => {
    h.search = 'created=1&x=2';
    renderWith({ status: 'draft' });

    expect(screen.getByRole('status')).toHaveTextContent(
      '초안을 만들었어요. 접수를 시작하기 전까지 참가자에게 보이지 않아요.',
    );
    expect(h.replace).toHaveBeenCalledTimes(1);
    expect(h.replace).toHaveBeenCalledWith('/admin/tournaments/tournament-1/overview?x=2', { scroll: false });
  });

  it('created=1 이어도 초안이 아니면 안내는 없고 주소 정리(replace)는 계속한다', () => {
    h.search = 'created=1&x=2';
    renderWith({ status: 'open' });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(h.replace).toHaveBeenCalledTimes(1);
    expect(h.replace).toHaveBeenCalledWith('/admin/tournaments/tournament-1/overview?x=2', { scroll: false });
  });

  it('같은 화면에서 접수를 시작해 초안이 아니게 되면 안내가 사라진다', () => {
    h.search = 'created=1';
    const view = renderWith({ status: 'draft' });
    expect(screen.getByRole('status')).toBeInTheDocument();

    h.tournamentQuery.current = {
      ...h.tournamentQuery.current,
      data: { ...(h.tournamentQuery.current.data as object), status: 'open' },
    };
    view.rerender(<TournamentOverviewSection />);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('created 외 쿼리가 없으면 쿼리 없는 경로로 replace 한다', () => {
    h.search = 'created=1';
    renderWith({ status: 'draft' });
    expect(h.replace).toHaveBeenCalledWith('/admin/tournaments/tournament-1/overview', { scroll: false });
  });

  it('created 가 없으면 초안이어도 안내가 없고 replace 도 부르지 않는다', () => {
    h.search = 'x=1';
    renderWith({ status: 'draft' });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it('주소에서 created 가 사라진 뒤에도 같은 화면에 있는 동안 안내는 남는다', () => {
    h.search = 'created=1';
    const view = renderWith({ status: 'draft' });
    expect(screen.getByRole('status')).toBeInTheDocument();

    h.search = '';
    view.rerender(<TournamentOverviewSection />);

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(h.replace).toHaveBeenCalledTimes(1);
  });
});

describe('TournamentOverviewSection — 자동 진출 완전 동률', () => {
  const autoPlan: StagePlan = { version: 1, autoAdvance: true, stages: [{ key: 'pre', name: '예선', pools: [] }, { key: 'main', name: '본선', pools: [] }] };
  /** 2위 리그의 두 번째 자리(E조 2위)에 후보가 둘 — 자동 진출이 멈춘 상태. */
  function stageView(candidates: string[][], assigned = false) {
    return {
      revision: 4,
      config: autoPlan,
      registrations: [],
      pools: [{ key: 'main-2', name: '2위 리그', stageKey: 'main', stageName: '본선', stageIndex: 1, format: 'league', capacity: 2, legs: 1,
        sources: [{ poolKey: 'pre-a', rank: 2 }, { poolKey: 'pre-e', rank: 2 }], generated: true, assigned, complete: false, stale: false, started: false,
        sourceVersion: 'v', candidates, registrationIds: [null, null], fixtureIds: [], slots: [], standings: [] }],
    };
  }

  it('동률로 멈춘 편성마다 한 줄과 「정하기」를 두고, 대진 탭의 단계 관리로 그 편성을 연다', () => {
    h.stageView.current = { data: stageView([['a2'], ['e2', 'e3']]) };
    renderWith({ stagePlan: autoPlan });

    const notice = screen.getByRole('list', { name: '동률 결정' });
    expect(within(notice).getByText('동률 결정이 필요해요 · 2위 리그')).toBeInTheDocument();
    expect(within(notice).getByRole('link', { name: '2위 리그 동률 정하기' })).toHaveAttribute('href', `${BASE}/bracket?tie=main-2`);
  });

  it('대회 운영자 화면에서는 그 화면의 대진 탭으로 보낸다', () => {
    h.basePath = '/tournament-management/tournaments/tournament-1';
    h.stageView.current = { data: stageView([['a2'], ['e2', 'e3']]) };
    renderWith({ stagePlan: autoPlan });

    expect(screen.getByRole('link', { name: '2위 리그 동률 정하기' })).toHaveAttribute('href', '/tournament-management/tournaments/tournament-1/bracket?tie=main-2');
  });

  it('대조군: 사유로 확정했거나 후보가 한 팀씩이면 아무것도 보이지 않는다', () => {
    h.stageView.current = { data: stageView([['a2'], ['e2', 'e3']], true) };
    const { unmount } = renderWith({ stagePlan: autoPlan });
    expect(screen.queryByRole('list', { name: '동률 결정' })).not.toBeInTheDocument();
    unmount();

    h.stageView.current = { data: stageView([['a2'], ['e2']]) };
    renderWith({ stagePlan: autoPlan });
    expect(screen.queryByRole('list', { name: '동률 결정' })).not.toBeInTheDocument();
  });

  it('자동 진출이 꺼졌거나 단계형이 아닌 대회는 단계 구성을 묻지 않는다(단계형 전용 API)', () => {
    renderWith({ stagePlan: { ...autoPlan, autoAdvance: false } });
    renderWith({ stagePlan: null });

    expect(h.stageViewCalls.length).toBeGreaterThan(0);
    expect(h.stageViewCalls.every(call => call.options?.enabled === false)).toBe(true);
  });
});
