/**
 * 리그 상세 공통 셸 — 대회 상세(`tournament-admin-shell.test.tsx`)와 같은 틀을 지킨다.
 * 헤더·상태 변경·공개 설정·섹션 바는 여기서 한 번만 그리고, 섹션 화면은 하위 라우트가 채운다.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberListUrl } from '@/app/admin/use-admin-url-list-query';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { installMatchMedia } from '@/test/match-media';
import { LeagueAdminShell } from './league-admin-shell';

const nav = vi.hoisted(() => ({ pathname: '/admin/league-matches/league-1/schedule' }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
}));

const adminCanWrite = vi.hoisted(() => ({ value: true }));
vi.mock('@/hooks/use-admin-can-write', () => ({ useAdminCanWrite: () => adminCanWrite.value }));

const query = vi.hoisted(() => ({ value: {} as Record<string, unknown>, refetch: vi.fn() }));
const changeMutate = vi.hoisted(() => vi.fn());
const visibilityMutate = vi.hoisted(() => vi.fn());
const openMutate = vi.hoisted(() => vi.fn());
const closeMutate = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-v1-api', () => ({
  useV1TournamentStaffAssignments: () => ({ data: { items: [] }, isPending: false, isError: false, error: null }),
}));
vi.mock('@/hooks/admin/use-v1-admin-leagues', () => ({
  useV1AdminLeagueMatch: () => query.value,
  useV1ChangeLeagueState: () => ({ mutate: changeMutate, isPending: false }),
  useV1UpdateLeagueVisibility: () => ({ mutate: visibilityMutate, isPending: false, isError: false, isSuccess: false, error: null }),
  useV1OpenLeagueRegistration: () => ({ mutate: openMutate, isPending: false }),
  useV1UpdateLeagueEntryFee: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useV1CloseLeagueRegistration: () => ({ mutate: closeMutate, isPending: false }),
}));

vi.mock('@/components/scoreboard/scoreboard-entry', () => ({
  ScoreboardEntryButton: ({ label = '전체 화면 보기' }: { label?: string }) => <button type="button">{label}</button>,
  ScoreboardEntrySheet: ({ tournamentId, onClose }: { tournamentId: string; onClose: () => void }) => (
    <div role="dialog" aria-label="전광판 시트">
      <span>{tournamentId}</span>
      <button type="button" onClick={onClose}>시트 닫기</button>
    </div>
  ),
}));

const fixture = (id: string, status: string, resultStage: string) => ({
  teamMatchId: id, title: id, homeTeamId: 't1', awayTeamId: 't2', startAt: '2026-09-01T20:00:00.000Z',
  placeName: '장소 미정', status, resultStage, homeScore: null, awayScore: null,
});

function loaded(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      leagueId: 'league-1', seriesId: null, isPublic: true, title: '가을 풋살 리그', state: 'active',
      teamIds: ['t1', 't2'], startsOn: '2026-09-01T00:00:00.000Z',
      fixtures: [fixture('tm-1', 'completed', 'official'), fixture('tm-2', 'matched', 'not_entered')],
      entryFee: 0, entryFeeConfiguredAt: null, registrationDeadlineAt: null,
      activeRegistrationCount: 0, confirmedRegistrationCount: 0,
      ...overrides,
    },
    isPending: false, isError: false, error: null, refetch: query.refetch,
  };
}

function renderShell() {
  return render(<LeagueAdminShell leagueId="league-1"><p>섹션 본문</p></LeagueAdminShell>);
}

/** 폰은 「설정」 버튼이 시트를, 펼친 폭은 ⋯ 버튼이 팝오버를 연다. */
function openPanel() {
  fireEvent.click(screen.queryByRole('button', { name: '설정' }) ?? screen.getByRole('button', { name: '설정·더보기' }));
  return screen.queryByRole('dialog', { name: '설정·더보기' }) ?? screen.getByRole('menu', { name: '설정·더보기' });
}

/** 패널 항목 줄의 글자를 화면 순서대로 — 시트(button·switch·a)와 팝오버(menuitem) 모두. */
const panelRows = (surface: HTMLElement) =>
  Array.from(surface.querySelectorAll('button, a[href], [role="menuitem"], [role="menuitemcheckbox"]'))
    .filter((row) => row.getAttribute('aria-label') !== '닫기')
    .map((row) => row.textContent ?? '');

/** 폰은 시트(button·a), 데스크톱은 팝오버(menuitem) 라서 둘 다 찾는다. */
const menuAction = (surface: HTMLElement, name: RegExp) =>
  within(surface).queryByRole('menuitem', { name }) ?? within(surface).queryByRole('button', { name }) ?? within(surface).queryByRole('link', { name });

const visibilitySwitch = (surface: HTMLElement) =>
  within(surface).queryByRole('menuitemcheckbox', { name: /참가자에게 공개/ }) ?? within(surface).queryByRole('switch', { name: /참가자에게 공개/ });

/** 머리의 누를 수 있는 것 — 섹션 탭 줄 밖의 버튼. */
const headerButtons = () =>
  screen.queryAllByRole('button').filter((control) => !screen.getByRole('navigation', { name: '리그 관리 섹션' }).contains(control)).map((control) => control.textContent);

/** 탭 줄에 없는 섹션은 더보기 안에 있다 — 폰·테스트 환경(matchMedia 없음)에서는 시트로 열린다. */
function openMore() {
  const bar = screen.getByRole('navigation', { name: '리그 관리 섹션' });
  fireEvent.click(within(bar).getByRole('button', { name: /더보기/ }));
  return screen.getByRole('dialog', { name: '더보기' });
}

let media: ReturnType<typeof installMatchMedia>;

describe('LeagueAdminShell', () => {
  afterEach(() => {
    __resetOverlayHistoryForTests();
    media.restore();
  });

  beforeEach(() => {
    media = installMatchMedia(390);
    visibilityMutate.mockClear();
    nav.pathname = '/admin/league-matches/league-1/schedule';
    window.sessionStorage.clear();
    adminCanWrite.value = true;
    query.value = loaded();
    query.refetch.mockClear();
    changeMutate.mockClear();
    openMutate.mockClear();
    closeMutate.mockClear();
  });

  it('제목과 참가팀·대진 수를 헤더에 그리고, 섹션 본문은 그 아래에 둔다', () => {
    renderShell();

    expect(screen.getByRole('heading', { level: 1, name: '가을 풋살 리그' })).toBeInTheDocument();
    expect(screen.getByText('2팀 참가 · 대진 2경기')).toBeInTheDocument();
    expect(screen.getByText('섹션 본문')).toBeInTheDocument();
  });

  describe('섹션 바', () => {
    it('운영 그룹에 징계 현황이 리그 경로로 걸려 있다', () => {
      renderShell();
      expect(screen.getByRole('link', { name: /징계 현황/ })).toHaveAttribute('href', '/admin/league-matches/league-1/discipline');
    });

    it.each([
      ['completed', null, true],
      ['completed', 'series-1', false],
      ['active', null, false],
      ['completed', undefined, false],
    ])('상태 %s·체계 %s에서 전환 메뉴를 올바르게 표시한다', (state, seriesId, visible) => {
      query.value = loaded({ state, seriesId });
      renderShell();
      const link = within(openMore()).queryByRole('link', { name: '리그 체계로 전환' });
      if (visible) expect(link).toHaveAttribute('href', '/admin/league-matches/league-1/series-conversion');
      else expect(link).not.toBeInTheDocument();
    });

    // 2026-11-03: 끝난 독립 리그는 다음 시즌 잇기와 리그 체계 전환 중 하나만 한다.
    it.each([
      ['active', null, undefined, false, true],
      ['completed', null, undefined, false, true],
      ['draft', null, undefined, false, false],
      ['completed', 'series-1', undefined, false, false],
      ['completed', null, undefined, true, false],
    ])('상태 %s·체계 %s에서 다음 시즌 관리 노출(이은 시즌 %s·전환 %s → %s)', (state, seriesId, nextSeason, convertedToSeries, visible) => {
      query.value = loaded({ state, seriesId, nextSeason, convertedToSeries });
      renderShell();
      const link = within(openMore()).queryByRole('link', { name: '다음 시즌 관리' });
      if (visible) expect(link).toHaveAttribute('href', '/admin/league-matches/league-1/next-season');
      else expect(link).not.toBeInTheDocument();
    });

    it('다음 시즌을 이은 리그도 같은 다음 시즌 관리 메뉴를 두고(연결 해제를 위해) 리그 체계 전환을 숨긴다', () => {
      query.value = loaded({ state: 'completed', nextSeason: { leagueId: 'league-2', title: '겨울 리그' } });
      renderShell();
      const more = openMore();
      expect(within(more).getByRole('link', { name: '다음 시즌 관리' })).toHaveAttribute('href', '/admin/league-matches/league-1/next-season');
      expect(within(more).queryByRole('link', { name: '다음 시즌 만들기' })).not.toBeInTheDocument();
      expect(within(more).queryByRole('link', { name: '다음 시즌 보기' })).not.toBeInTheDocument();
      expect(within(more).queryByRole('link', { name: '리그 체계로 전환' })).not.toBeInTheDocument();
    });

    it('조회 전용 관리자에게는 이은 시즌이 없으면 다음 시즌 관리가 없다', () => {
      adminCanWrite.value = false;
      query.value = loaded({ state: 'completed' });
      renderShell();
      expect(within(openMore()).queryByRole('link', { name: '다음 시즌 관리' })).not.toBeInTheDocument();
    });

    it('조회 전용 관리자도 이은 시즌이 있으면 다음 시즌 관리로 이어진 리그를 볼 수 있다', () => {
      adminCanWrite.value = false;
      query.value = loaded({ state: 'completed', nextSeason: { leagueId: 'league-2', title: '겨울 리그' } });
      renderShell();
      expect(within(openMore()).getByRole('link', { name: '다음 시즌 관리' })).toHaveAttribute('href', '/admin/league-matches/league-1/next-season');
    });

    it('앞 여섯 섹션은 탭이고 나머지는 더보기「사후」에 있으며, 각 섹션은 리그 아래 자기 주소를 가진다', () => {
      renderShell();

      const bar = screen.getByRole('navigation', { name: '리그 관리 섹션' });
      const tabHref = (name: string | RegExp) => within(bar).getByRole('link', { name }).getAttribute('href');
      expect(within(bar).getAllByRole('link').map((link) => link.textContent)).toEqual([
        '개요',
        '일정2',
        '신청 관리',
        '징계 현황',
        '리그 정보',
        '경기 규칙',
      ]);
      expect(tabHref('개요')).toBe('/admin/league-matches/league-1/overview');
      expect(tabHref(/^일정/)).toBe('/admin/league-matches/league-1/schedule');
      expect(tabHref(/^신청 관리/)).toBe('/admin/league-matches/league-1/registrations');
      // 리그 정보의 주소는 예전 "리그 수정" 그대로라 이미 걸려 있는 링크가 깨지지 않는다.
      expect(tabHref('리그 정보')).toBe('/admin/league-matches/league-1/edit');
      expect(tabHref('경기 규칙')).toBe('/admin/league-matches/league-1/rules');

      const more = openMore();
      expect(within(more).getByText('사후')).toBeInTheDocument();
      expect(within(more).getByRole('link', { name: '경기 영상' })).toHaveAttribute('href', '/admin/league-matches/league-1/videos');
      expect(within(more).getByRole('link', { name: '리뷰 관리' })).toHaveAttribute('href', '/admin/league-matches/league-1/reviews');
      // 탭에 있는 섹션은 더보기에 또 나오지 않는다.
      expect(within(more).queryByRole('link', { name: '리그 정보' })).not.toBeInTheDocument();
    });

    // 신청 관리에는 숫자를 붙이지 않는다 — 운영자가 직접 넣은 팀은 '신청' 수에 안 잡혀서 팀이 있는데도 0으로 보인다.
    it('지금 있는 섹션만 현재 위치로 표시하고, 일정에는 경기 수를 붙인다', () => {
      nav.pathname = '/admin/league-matches/league-1/registrations';
      renderShell();

      const bar = screen.getByRole('navigation', { name: '리그 관리 섹션' });
      expect(within(bar).getByRole('link', { name: '신청 관리' })).toHaveAttribute('aria-current', 'page');
      expect(within(bar).getByRole('link', { name: '일정 2' })).not.toHaveAttribute('aria-current');
      expect(within(bar).getByRole('link', { name: '리그 정보' })).not.toHaveAttribute('aria-current');
    });
  });

  describe('목록으로 돌아가기', () => {
    it('출처가 없으면 기본 목록으로, 섹션 링크에도 쿼리를 붙이지 않는다', () => {
      renderShell();

      expect(screen.getByRole('link', { name: '리그 목록으로' })).toHaveAttribute('href', '/admin/league-matches');
      expect(screen.getByRole('link', { name: '리그 정보' })).toHaveAttribute('href', '/admin/league-matches/league-1/edit');
    });

    it('허브가 마지막으로 본 목록 주소(검색·필터 포함)로 돌아가고, 섹션 링크는 꼬리가 없다', async () => {
      const remembered = '/admin/league-matches?seriesId=series-1&status=in_progress';
      rememberListUrl('/admin/league-matches', '?seriesId=series-1&status=in_progress');
      renderShell();

      await waitFor(() => expect(screen.getByRole('link', { name: '리그 목록으로' })).toHaveAttribute('href', remembered));
      expect(screen.getByRole('link', { name: '경기 규칙' })).toHaveAttribute('href', '/admin/league-matches/league-1/rules');
    });

    it('믿을 수 없는 기억은 버리고 기본 목록으로 돌아간다', () => {
      window.sessionStorage.setItem('teameet.admin.listReturn:/admin/league-matches', '//evil.example/admin');
      renderShell();

      expect(screen.getByRole('link', { name: '리그 목록으로' })).toHaveAttribute('href', '/admin/league-matches');
      expect(screen.getByRole('link', { name: '경기 규칙' })).toHaveAttribute('href', '/admin/league-matches/league-1/rules');
    });
  });

  describe('폰 머리 (768 미만)', () => {
    it('상태는 누를 수 없는 글자이고 버튼은 「운영 보드」 링크와 「설정」 하나뿐이다', () => {
      query.value = loaded({ state: 'draft', lifecycleStatus: 'closed', seriesId: 'series-9' });
      renderShell();

      expect(screen.getByText('마감')).toBeInTheDocument();
      expect(screen.getByText('공개')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /마감|공개/ })).not.toBeInTheDocument();
      expect(headerButtons()).toEqual(['설정']);
      expect(screen.getByRole('link', { name: /운영 보드/ })).toHaveAttribute('href', '/admin/live/league-1/operations');
      expect(screen.queryByRole('link', { name: '리그 체계 · 승강 관리' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '설정·더보기' })).not.toBeInTheDocument();
    });

    it('패널은 상태 바꾸기 · 공개·화면 · 운영 묶음 순서이고, 펼친 폭 머리 버튼이던 항목이 모두 든다', () => {
      query.value = loaded({ state: 'draft', lifecycleStatus: 'closed', seriesId: 'series-9' });
      renderShell();
      const panel = openPanel();

      expect(panelRows(panel)).toEqual([
        expect.stringContaining('접수 시작하기'),
        expect.stringContaining('리그 시작하기'),
        expect.stringContaining('상태 변경'),
        expect.stringContaining('참가자에게 공개'),
        expect.stringContaining('전체 화면 보기'),
        expect.stringContaining('스태프 배정 콘솔'),
        expect.stringContaining('리그 체계 · 승강 관리'),
      ]);
      const text = panel.textContent ?? '';
      const order = ['상태 바꾸기', '공개·화면', '운영'].map((label) => text.indexOf(label));
      expect(order.every((at) => at >= 0)).toBe(true);
      expect([...order].sort((x, y) => x - y)).toEqual(order);
    });

    it('리그 체계 링크는 패널에 있고 체계에 속하지 않으면 없다', () => {
      query.value = loaded({ seriesId: 'series-9' });
      renderShell();
      expect(menuAction(openPanel(), /리그 체계 · 승강 관리/)).toHaveAttribute('href', '/admin/league-series/series-9');
    });

    it('상태 칩은 글자이고 상태 변경·참가자 공개는 「설정」 패널에 있다', () => {
      query.value = loaded({ state: 'draft', lifecycleStatus: 'closed' });
      renderShell();

      expect(screen.queryByRole('button', { name: /마감 · / })).not.toBeInTheDocument();
      const rows = panelRows(openPanel());
      expect(rows).toEqual(expect.arrayContaining([expect.stringContaining('상태 변경'), expect.stringContaining('참가자에게 공개')]));
    });
  });

  describe('펼친 폭(768 이상) 머리 — 펼친 버튼 + ⋯', () => {
    beforeEach(() => media.setWidth(1440));

    it('펼친 버튼은 접수·전체 화면·운영 보드·리그 체계·리그 시작하기이고 ⋯ 하나가 따라온다 — 「설정」 글자 버튼은 없다', () => {
      query.value = loaded({ state: 'draft', lifecycleStatus: 'closed', seriesId: 'series-9' });
      renderShell();

      expect(screen.getByRole('button', { name: '접수 시작하기' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '전체 화면 보기' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '리그 시작하기' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /운영 보드/ })).toHaveAttribute('href', '/admin/live/league-1/operations');
      expect(screen.getByRole('link', { name: '리그 체계 · 승강 관리' })).toHaveAttribute('href', '/admin/league-series/series-9');
      expect(screen.getByRole('button', { name: '설정·더보기' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '설정' })).not.toBeInTheDocument();
    });

    it('⋯ 목록은 폰 패널과 같은 배열에서 펼친 머리 버튼과 상태 칩 메뉴가 이미 하는 일을 뺀 것이다', () => {
      query.value = loaded({ state: 'draft', lifecycleStatus: 'closed', seriesId: 'series-9' });
      renderShell();
      const panel = openPanel();

      expect(panel).toHaveAttribute('role', 'menu');
      expect(panelRows(panel)).toEqual([expect.stringContaining('스태프 배정 콘솔')]);
    });

    describe('상태 칩 메뉴 — 상태 변경·참가자 공개', () => {
      const chipButton = (name = '마감 · 공개') => screen.getByRole('button', { name });
      const openChip = (name?: string) => {
        fireEvent.click(chipButton(name));
        return screen.getByRole('menu', { name: '리그 상태 · 공개 설정' });
      };

      it('칩은 상태·공개 여부가 이름인 메뉴 버튼이고 누르면 상태 변경과 참가자 공개 항목이 열린다', () => {
        query.value = loaded({ state: 'draft', lifecycleStatus: 'closed' });
        renderShell();

        const chip = chipButton();
        expect(chip).toHaveAttribute('aria-haspopup', 'menu');
        expect(chip).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(chip);
        expect(chip).toHaveAttribute('aria-expanded', 'true');
        const menu = screen.getByRole('menu', { name: '리그 상태 · 공개 설정' });
        expect(panelRows(menu)).toEqual([expect.stringContaining('상태 변경'), expect.stringContaining('참가자에게 공개')]);
      });

      it('칩 메뉴 항목은 ⋯ 에 다시 나오지 않고 폰 패널에는 글자까지 같은 항목으로 모두 있다', () => {
        query.value = loaded({ state: 'draft', lifecycleStatus: 'closed' });
        const wide = renderShell();
        const chipRows = panelRows(openChip());
        const more = openPanel();
        expect(menuAction(more, /상태 변경/)).toBeNull();
        expect(visibilitySwitch(more)).toBeNull();
        wide.unmount();

        media.setWidth(390);
        renderShell();
        const phoneRows = panelRows(openPanel());
        for (const row of chipRows) expect(phoneRows).toContain(row);
      });

      it('참가자 공개 스위치를 누르면 저장을 요청한 뒤 메뉴가 닫히고 포커스가 칩으로 돌아온다', () => {
        query.value = loaded({ state: 'draft', lifecycleStatus: 'closed' });
        renderShell();

        const toggle = visibilitySwitch(openChip()) as HTMLElement;
        expect(toggle).toHaveAttribute('aria-checked', 'true');
        fireEvent.click(toggle);

        expect(visibilityMutate).toHaveBeenCalledWith({ isPublic: false }, expect.anything());
        expect(screen.queryByRole('menu', { name: '리그 상태 · 공개 설정' })).not.toBeInTheDocument();
        expect(chipButton()).toHaveFocus();
      });

      it('Esc 로 닫으면 포커스가 칩으로 돌아온다', () => {
        query.value = loaded({ state: 'draft', lifecycleStatus: 'closed' });
        renderShell();

        openChip();
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('menu', { name: '리그 상태 · 공개 설정' })).not.toBeInTheDocument();
        expect(chipButton()).toHaveFocus();
      });

      it('상태 변경을 고르면 상태 변경 창이 열린다', () => {
        query.value = loaded({ state: 'draft', lifecycleStatus: 'closed' });
        renderShell();

        fireEvent.click(menuAction(openChip(), /상태 변경/) as HTMLElement);
        expect(screen.getByRole('dialog', { name: '상태 변경' })).toBeInTheDocument();
      });

      it('조회 전용 관리자도 공개 스위치는 보이되 비활성이고 상태 변경은 없다', () => {
        adminCanWrite.value = false;
        query.value = loaded({ state: 'draft', lifecycleStatus: 'closed' });
        renderShell();

        const menu = openChip();
        expect(menuAction(menu, /상태 변경/)).toBeNull();
        const toggle = visibilitySwitch(menu) as HTMLElement;
        expect(toggle.hasAttribute('disabled') || toggle.getAttribute('aria-disabled') === 'true').toBe(true);
      });

      it('보류 중에는 공개 여부를 말하지 않고, 열 항목이 상태 변경뿐이어도 칩은 메뉴다', () => {
        query.value = loaded({ state: 'on_hold', lifecycleStatus: 'on_hold' });
        renderShell();

        expect(screen.queryByText('공개')).not.toBeInTheDocument();
        const menu = openChip('보류');
        expect(panelRows(menu)).toEqual([expect.stringContaining('상태 변경')]);
      });
    });

    it('접수 시작·마감은 머리 버튼으로만 열고 ⋯ 에 중복으로 나오지 않는다', () => {
      query.value = loaded({ state: 'draft', lifecycleStatus: 'open', registrationDeadlineAt: '2099-01-01T00:00:00.000Z' });
      renderShell();

      expect(screen.getAllByRole('button', { name: '접수 마감하기' })).toHaveLength(1);
      expect(menuAction(openPanel(), /접수 마감하기/)).toBeNull();
    });
  });

  describe('상태 변경', () => {
    it('모집 마감에서 리그 시작하기를 확인하면 실제 상태 변경을 요청하고 실패를 표시한다', async () => {
      query.value = loaded({ state: 'draft', lifecycleStatus: 'closed' });
      renderShell();
      expect(screen.getByText('마감')).toBeInTheDocument();
      fireEvent.click(menuAction(openPanel(), /^리그 시작하기/) as HTMLElement);
      const dialog = screen.getByRole('dialog', { name: '리그 시작하기' });
      expect(within(dialog).getByRole('radio', { name: /진행 중/ })).toBeChecked();
      fireEvent.click(within(dialog).getByRole('button', { name: '리그 시작하기' }));
      expect(changeMutate).toHaveBeenCalledWith({ state: 'active', reason: undefined }, expect.anything());
      const callbacks = changeMutate.mock.calls[0][1];
      const { act } = await import('@testing-library/react');
      act(() => callbacks.onError(new Error('시작 권한이 없어요.')));
      expect(within(dialog).getByRole('alert')).toHaveTextContent('시작 권한이 없어요.');
    });

    // 2026-10-27: 리그 상태 이름을 대회처럼 나눈다 — 접수 중인 리그는 '접수 중'이고 시작은 따로 누른다.
    it('접수 중인 리그는 접수 중으로 보이고 리그 시작하기를 따로 누른다', () => {
      query.value = loaded({ state: 'draft', lifecycleStatus: 'open', registrationOpen: true });
      renderShell();
      expect(screen.getByText('접수 중')).toBeInTheDocument();
      expect(menuAction(openPanel(), /^리그 시작하기/)).toBeInTheDocument();
    });

    it('폰·펼친 폭 모두 조회 전용 관리자는 모집 마감 리그를 시작할 수 없다', () => {
      adminCanWrite.value = false;
      query.value = loaded({ state: 'draft', lifecycleStatus: 'closed' });
      const phone = renderShell();
      expect(menuAction(openPanel(), /^리그 시작하기/)).toBeNull();
      phone.unmount();

      media.setWidth(1440);
      renderShell();
      expect(screen.queryByRole('button', { name: '리그 시작하기' })).not.toBeInTheDocument();
    });

    it('조회 전용 관리자에게는 상태 변경이 숨고 공개 전환이 비활성이다', () => {
      adminCanWrite.value = false;
      renderShell();

      const panel = openPanel();
      expect(menuAction(panel, /상태 변경/)).toBeNull();
      expect(visibilitySwitch(panel)).toBeDisabled();
      fireEvent.click(visibilitySwitch(panel) as HTMLElement);
      expect(visibilityMutate).not.toHaveBeenCalled();
    });

    // MD-QA #93 이후 흩어져 있던 보류 카드·되돌리기·종료 버튼을 '상태 변경' 하나로 모았다.
    it('결과가 남은 경기가 있으면 종료를 고를 수 없고, 없으면 사유를 받아 종료한다', async () => {
      const pending = renderShell();
      fireEvent.click(menuAction(openPanel(), /상태 변경/) as HTMLElement);
      expect(screen.getByRole('radio', { name: /종료/ })).toBeDisabled();
      expect(screen.getByText('결과가 확정되지 않은 경기가 1개 있어요. 확정하거나 취소·삭제한 뒤 종료해 주세요.')).toBeInTheDocument();
      pending.unmount();

      query.value = loaded({ fixtures: [fixture('tm-1', 'completed', 'official'), fixture('tm-2', 'cancelled', 'not_entered')] });
      renderShell();
      fireEvent.click(menuAction(openPanel(), /상태 변경/) as HTMLElement);
      fireEvent.click(screen.getByRole('radio', { name: /종료/ }));
      fireEvent.change(screen.getByLabelText(/^사유/), { target: { value: '추가 경기 없음' } });
      fireEvent.click(screen.getByRole('button', { name: '바꾸기' }));
      await waitFor(() => expect(changeMutate).toHaveBeenCalledWith({ state: 'completed', reason: '추가 경기 없음' }, expect.anything()));
    });
  });

  describe('공개 설정', () => {
    it('「설정」 패널 안에 참가자에게 공개 스위치를 두고, 켜진 상태에서 누르면 비공개를 요청한다', () => {
      renderShell();
      const panel = openPanel();

      const toggle = visibilitySwitch(panel) as HTMLElement;
      expect(toggle).toHaveAttribute('aria-checked', 'true');
      expect(panel).toHaveTextContent('목록·검색·홈에 보여요.');
      fireEvent.click(toggle);
      expect(visibilityMutate).toHaveBeenCalledWith({ isPublic: false }, expect.anything());
    });

    it('비공개 리그는 꺼진 스위치이고 누르면 공개를 요청한다', () => {
      query.value = loaded({ isPublic: false });
      renderShell();
      const panel = openPanel();

      const toggle = visibilitySwitch(panel) as HTMLElement;
      expect(toggle).toHaveAttribute('aria-checked', 'false');
      fireEvent.click(toggle);
      expect(visibilityMutate).toHaveBeenCalledWith({ isPublic: true }, expect.anything());
    });

    it('보류 중에는 공개 스위치를 그리지 않는다 — 보류 해제가 공개 여부까지 되돌린다', () => {
      query.value = loaded({ state: 'on_hold', heldFromState: 'active' });
      renderShell();

      expect(visibilitySwitch(openPanel())).toBeNull();
    });
  });

  describe('스태프 배정 콘솔', () => {
    it('폰: 운영 보드는 주 버튼으로 바로 가고, 스태프 배정 콘솔은 패널의 링크다', () => {
      renderShell();

      expect(screen.getByRole('link', { name: /운영 보드/ })).toHaveAttribute('href', '/admin/live/league-1/operations');
      expect(menuAction(openPanel(), /스태프 배정 콘솔/)).toHaveAttribute('href', '/admin/live/league-1/staff');
    });

    it('펼친 폭: 운영 보드는 머리 링크이고 스태프 배정 콘솔은 ⋯ 의 항목이다', () => {
      media.setWidth(1440);
      renderShell();

      expect(screen.getByRole('link', { name: /운영 보드/ })).toHaveAttribute('href', '/admin/live/league-1/operations');
      expect(menuAction(openPanel(), /스태프 배정 콘솔/)).toHaveAttribute('href', '/admin/live/league-1/staff');
    });
  });

  describe('불러오는 중·실패', () => {
    it('불러오는 동안에는 섹션 바도 본문도 그리지 않는다', () => {
      query.value = { data: undefined, isPending: true, isError: false, error: null, refetch: query.refetch };
      renderShell();

      expect(screen.queryByRole('navigation', { name: '리그 관리 섹션' })).not.toBeInTheDocument();
      expect(screen.queryByText('섹션 본문')).not.toBeInTheDocument();
    });

    it('실패하면 메시지와 다시 시도 버튼을 보여 주고, 누르면 다시 조회한다', () => {
      query.value = { data: undefined, isPending: false, isError: true, error: null, refetch: query.refetch };
      renderShell();

      expect(screen.getByText('리그 정보를 불러오지 못했어요.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '다시 시도하기' }));
      expect(query.refetch).toHaveBeenCalledTimes(1);
    });
  });

  // 접수를 여닫는 항목은 폰에서 「설정」 패널의 상태 묶음에, 펼친 폭에서는 머리 버튼으로 둔다. 모달은 같다.
  describe('접수 시작하기 · 접수 마감하기', () => {
    const configuredFee = { entryFee: 0, entryFeeConfiguredAt: '2026-10-01T00:00:00.000Z', registrationDeadlineAt: null, activeRegistrationCount: 0, confirmedRegistrationCount: 0 };
    const pressPanel = (name: RegExp) => fireEvent.click(menuAction(openPanel(), name) as HTMLElement);

    it('초안 리그는 접수 시작하기에서 마감 없이 받기를 골라 연다', () => {
      query.value = loaded({ state: 'draft', lifecycleStatus: 'draft', ...configuredFee });
      renderShell();
      expect(menuAction(openPanel(), /^접수 마감하기/)).toBeNull();
      fireEvent.keyDown(document, { key: 'Escape' });
      pressPanel(/^접수 시작하기/);
      const dialog = screen.getByRole('dialog', { name: '접수를 시작할까요?' });
      // 마감도 '마감 없이'도 고르지 않으면 열지 않는다.
      fireEvent.click(within(dialog).getByRole('button', { name: '접수 시작' }));
      expect(within(dialog).getByRole('alert')).toHaveTextContent("신청 마감을 정하거나 '마감 없이 받기'를 골라 주세요.");
      expect(openMutate).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByLabelText(/마감 없이 받기/));
      fireEvent.click(within(dialog).getByRole('button', { name: '접수 시작' }));
      expect(openMutate).toHaveBeenCalledWith({ registrationDeadlineAt: null }, expect.anything());
    });

    it('참가비를 정하지 않은 리그는 무료로 열린다고 먼저 알린다', () => {
      query.value = loaded({ state: 'draft', lifecycleStatus: 'closed', ...configuredFee, entryFeeConfiguredAt: null });
      renderShell();
      pressPanel(/^접수 시작하기/);
      const dialog = screen.getByRole('dialog', { name: '접수를 시작할까요?' });
      expect(within(dialog).getByText(/참가비를 정하지 않아 무료로 열려요/)).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: '무료로 접수 시작' })).toBeInTheDocument();
    });

    // MD-QA #211: 정해 둔 마감이 있으면 채워진 채 열리고, 그대로 연다는 안내가 붙는다.
    it('정해 둔 마감이 있으면 그 마감을 채워 두고 그대로 연다', () => {
      query.value = loaded({ state: 'draft', lifecycleStatus: 'draft', ...configuredFee, registrationDeadlineAt: '2099-01-01T14:00:00.000Z' });
      renderShell();
      pressPanel(/^접수 시작하기/);
      const dialog = screen.getByRole('dialog', { name: '접수를 시작할까요?' });
      expect(within(dialog).getByLabelText('신청 마감 (한국 시간)')).toHaveValue('2099-01-01T23:00');
      expect(within(dialog).getByText('정해 둔 마감이 채워져 있어요. 그대로 두면 이 마감까지 받아요.')).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: '접수 시작' }));
      expect(openMutate).toHaveBeenCalledWith({ registrationDeadlineAt: '2099-01-01T14:00:00.000Z' }, expect.anything());
    });

    it('정해 둔 마감을 바꾸면 그대로 연다는 안내를 거둔다', () => {
      query.value = loaded({ state: 'draft', lifecycleStatus: 'draft', ...configuredFee, registrationDeadlineAt: '2099-01-01T14:00:00.000Z' });
      renderShell();
      pressPanel(/^접수 시작하기/);
      const dialog = screen.getByRole('dialog', { name: '접수를 시작할까요?' });
      fireEvent.change(within(dialog).getByLabelText('신청 마감 (한국 시간)'), { target: { value: '2099-01-02T23:00' } });
      expect(within(dialog).queryByText('정해 둔 마감이 채워져 있어요. 그대로 두면 이 마감까지 받아요.')).not.toBeInTheDocument();
    });

    it('접수 중인 리그는 접수 마감하기로 닫는다', () => {
      query.value = loaded({ state: 'draft', lifecycleStatus: 'open', ...configuredFee, registrationDeadlineAt: '2099-01-01T00:00:00.000Z', activeRegistrationCount: 3, confirmedRegistrationCount: 1 });
      renderShell();
      expect(menuAction(openPanel(), /^접수 시작하기/)).toBeNull();
      fireEvent.keyDown(document, { key: 'Escape' });
      pressPanel(/^접수 마감하기/);
      const dialog = screen.getByRole('dialog', { name: '접수를 마감할까요?' });
      expect(within(dialog).getByText('3팀 (확정 1 · 대기 2)')).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: '접수 마감' }));
      expect(closeMutate).toHaveBeenCalledWith({}, expect.anything());
    });

    it('펼친 폭에서는 같은 모달을 머리 버튼으로 연다', () => {
      media.setWidth(1440);
      query.value = loaded({ state: 'draft', lifecycleStatus: 'open', ...configuredFee, registrationDeadlineAt: '2099-01-01T00:00:00.000Z', activeRegistrationCount: 3, confirmedRegistrationCount: 1 });
      renderShell();
      fireEvent.click(screen.getByRole('button', { name: '접수 마감하기' }));
      fireEvent.click(within(screen.getByRole('dialog', { name: '접수를 마감할까요?' })).getByRole('button', { name: '접수 마감' }));
      expect(closeMutate).toHaveBeenCalledWith({}, expect.anything());
    });

    it.each(['in_progress', 'on_hold', 'completed'])('%s 리그에는 접수 항목이 없다', (lifecycleStatus) => {
      query.value = loaded({ state: lifecycleStatus === 'in_progress' ? 'active' : lifecycleStatus, lifecycleStatus, ...configuredFee });
      renderShell();
      const panel = openPanel();
      expect(menuAction(panel, /^접수 시작하기/)).toBeNull();
      expect(menuAction(panel, /^접수 마감하기/)).toBeNull();
    });

    it('조회 전용 관리자에게는 폰 패널에도 펼친 머리에도 접수 항목이 없다', () => {
      adminCanWrite.value = false;
      query.value = loaded({ state: 'draft', lifecycleStatus: 'draft', ...configuredFee });
      const phone = renderShell();
      expect(menuAction(openPanel(), /^접수 시작하기/)).toBeNull();
      phone.unmount();

      media.setWidth(1440);
      renderShell();
      expect(screen.queryByRole('button', { name: '접수 시작하기' })).not.toBeInTheDocument();
    });
  });

  describe('전광판 전체 화면 보기', () => {
    it('폰: 공개 리그에 대진이 있으면 패널의 항목이고, 고르면 전광판 시트를 연다', () => {
      renderShell();
      expect(screen.queryByRole('button', { name: '전체 화면 보기' })).not.toBeInTheDocument();

      fireEvent.click(menuAction(openPanel(), /^전체 화면 보기/) as HTMLElement);

      const sheet = screen.getByRole('dialog', { name: '전광판 시트' });
      expect(sheet).toHaveTextContent('league-1');
      fireEvent.click(within(sheet).getByRole('button', { name: '시트 닫기' }));
      expect(screen.queryByRole('dialog', { name: '전광판 시트' })).not.toBeInTheDocument();
    });

    it('펼친 폭: 머리 버튼이 이 일을 하고 ⋯ 에는 다시 나오지 않는다', () => {
      media.setWidth(1440);
      renderShell();

      expect(screen.getByRole('button', { name: '전체 화면 보기' })).toBeInTheDocument();
      expect(menuAction(openPanel(), /전체 화면 보기/)).toBeNull();
    });

    it.each([
      ['비공개 리그', { isPublic: false }],
      ['대진이 없는 리그', { isPublic: true, fixtures: [] }],
    ])('%s 는 폰 패널에도 펼친 머리에도 전체 화면 보기가 없다', (_label, overrides) => {
      query.value = loaded(overrides);
      const phone = renderShell();
      expect(menuAction(openPanel(), /^전체 화면 보기/)).toBeNull();
      phone.unmount();

      media.setWidth(1440);
      renderShell();
      expect(screen.queryByRole('button', { name: '전체 화면 보기' })).not.toBeInTheDocument();
    });
  });

  it('펼친 폭에서 리그 체계에 속하면 헤더에 리그 체계 · 승강 관리 링크를 두고 종료 상태에서는 강조한다', () => {
    media.setWidth(1440);
    query.value = loaded({ seriesId: 'series-9', state: 'completed' });
    renderShell();
    const link = screen.getByRole('link', { name: '리그 체계 · 승강 관리' });
    expect(link).toHaveAttribute('href', '/admin/league-series/series-9');
    expect(link.className).toContain('bg-[var(--blue500)]');
    expect(menuAction(openPanel(), /리그 체계 · 승강 관리/)).toBeNull();
  });
});
