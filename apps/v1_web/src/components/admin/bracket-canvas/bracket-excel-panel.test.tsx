import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminActionsHost, AdminPageActions } from '@/components/admin';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { makeBracket, makeFixture, makeGame, makeGroup, makeSlot } from '@/test/bracket-canvas-fixtures';
import { installMatchMedia } from '@/test/match-media';
import { BracketWorkbookControl } from './bracket-workbook-control';
import { GroupRankWorkbookControl } from './group-rank-workbook-control';
import { LeagueWorkbookControl } from './league-workbook-control';

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AdminTournamentRegistrations: () => ({ data: { items: [] } }),
}));

let media: ReturnType<typeof installMatchMedia>;
beforeEach(() => { media = installMatchMedia(390); });
afterEach(() => { cleanup(); media.restore(); __resetOverlayHistoryForTests(); });

const withPanel = (children: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>
    <AdminActionsHost>
      <AdminPageActions items={[]} />
      {children}
    </AdminActionsHost>
  </QueryClientProvider>
);
const panel = () => {
  fireEvent.click(screen.getByRole('button', { name: '설정' }));
  return screen.getByRole('dialog', { name: '설정·더보기' });
};

describe('대진표 엑셀 — 「설정」 패널 항목 → 시트', () => {
  const bracket = makeBracket({ groups: [makeGroup({ id: 'g', name: '8강', phase: 'quarter' })], fixtures: [makeFixture({ id: 'f1', groupId: 'g', fixtureNumber: 1, game: makeGame() })] });
  const control = (canWrite: boolean) => (
    <BracketWorkbookControl tournamentId="t-1" bracket={bracket} courts={[]} canWrite={canWrite} refresh={async () => bracket} save={vi.fn()} />
  );

  it('화면 본문에는 엑셀 상자가 없고, 패널의 「엑셀」 묶음에서 고르면 다운로드·불러오기가 든 시트가 열린다', () => {
    render(withPanel(control(true)));
    expect(screen.queryByRole('button', { name: '엑셀 다운로드' })).not.toBeInTheDocument();

    const sheet = panel();
    expect(within(sheet).getByText('엑셀')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: /대진표 엑셀/ }));

    const dialog = screen.getByRole('dialog', { name: '대진표 엑셀' });
    expect(within(dialog).getByRole('button', { name: '엑셀 다운로드' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '수정한 엑셀 불러오기' })).toBeInTheDocument();
  });

  it('조회 전용이면 시트에서 다운로드만 있고 불러오기는 없다', () => {
    render(withPanel(control(false)));
    fireEvent.click(within(panel()).getByRole('button', { name: /대진표 엑셀/ }));
    const dialog = screen.getByRole('dialog', { name: '대진표 엑셀' });
    expect(within(dialog).getByRole('button', { name: '엑셀 다운로드' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: '수정한 엑셀 불러오기' })).not.toBeInTheDocument();
  });
});

describe('조별 진출권 엑셀 — 「설정」 패널 항목 → 시트', () => {
  const groupA = makeGroup({ id: 'gA', name: 'A조', phase: 'group' });
  const final = makeGroup({ id: 'gF', name: '결승', phase: 'final' });
  const seated = makeBracket({
    groups: [groupA, final],
    slots: [makeSlot({ id: 'rank1', kind: 'GROUP_RANK', label: 'A조 1위', sourceGroupId: 'gA', position: 1 })],
    fixtures: [makeFixture({ id: 'f1', groupId: 'gF', fixtureNumber: 1, homeSlotId: 'rank1', game: makeGame() })],
  });

  it('미배정 진출 자리 두 개를 선택하면 변경 전후와 반영 버튼을 보여 준다', () => {
    const bracket = makeBracket({ groups: [groupA, final], slots: [...seated.slots,
      makeSlot({ id: 'rank2', kind: 'GROUP_RANK', sourceGroupId: 'gA', position: 2 })],
      fixtures: [{ ...seated.fixtures[0], awaySlotId: 'rank2' }] });
    render(withPanel(<GroupRankWorkbookControl id="t-1" bracket={bracket} canWrite />));
    fireEvent.click(within(panel()).getByRole('button', { name: /조별 진출권 엑셀/ }));
    fireEvent.change(screen.getByLabelText('진출 자리 교환 첫 번째'), { target: { value: 'rank1' } });
    fireEvent.change(screen.getByLabelText('진출 자리 교환 두 번째'), { target: { value: 'rank2' } });
    fireEvent.click(screen.getByRole('button', { name: '진출 자리 교환 미리보기' }));
    expect(screen.getByText(/A조 1위 → A조 2위/)).toBeVisible();
    expect(screen.getByText(/A조 2위 → A조 1위/)).toBeVisible();
    expect(screen.getByRole('button', { name: '진출권 반영' })).toBeEnabled();
  });

  it('진출권 자리가 있으면 패널에 항목이 있고 시트에 다운로드·불러오기가 있다', () => {
    render(withPanel(<GroupRankWorkbookControl id="t-1" bracket={seated} canWrite />));
    fireEvent.click(within(panel()).getByRole('button', { name: /조별 진출권 엑셀/ }));
    const dialog = screen.getByRole('dialog', { name: '조별 진출권 엑셀' });
    expect(within(dialog).getByRole('button', { name: '조별 진출권 다운로드' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '엑셀 불러오기' })).toBeInTheDocument();
  });

  it('바꿀 진출권 자리가 없으면 패널에 항목도 「설정」도 없다', () => {
    render(withPanel(<GroupRankWorkbookControl id="t-1" bracket={makeBracket({ groups: [groupA] })} canWrite />));
    expect(screen.queryByRole('button', { name: '설정' })).not.toBeInTheDocument();
  });
});

describe('리그 일정 엑셀 — 「설정」 패널 항목 → 시트', () => {
  const league = (canWrite: boolean) => (
    <LeagueWorkbookControl id="l-1" fixtures={[]} teams={[]} canWrite={canWrite} refresh={async () => []} update={vi.fn()} create={vi.fn()} />
  );

  it('본문에 엑셀 상자가 없고, 패널의 「엑셀」 묶음에서 고르면 다운로드·불러오기가 든 시트가 열린다', () => {
    render(withPanel(league(true)));
    expect(screen.queryByRole('button', { name: '리그 일정 다운로드' })).not.toBeInTheDocument();

    const sheet = panel();
    expect(within(sheet).getByText('엑셀')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: /정규 리그 일정 엑셀/ }));

    const dialog = screen.getByRole('dialog', { name: '정규 리그 일정 엑셀' });
    expect(within(dialog).getByRole('button', { name: '리그 일정 다운로드' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '엑셀 불러오기' })).toBeInTheDocument();
  });

  it('조회 전용이면 시트에서 다운로드만 있고 불러오기는 없다', () => {
    render(withPanel(league(false)));
    fireEvent.click(within(panel()).getByRole('button', { name: /정규 리그 일정 엑셀/ }));
    const dialog = screen.getByRole('dialog', { name: '정규 리그 일정 엑셀' });
    expect(within(dialog).getByRole('button', { name: '리그 일정 다운로드' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: '엑셀 불러오기' })).not.toBeInTheDocument();
  });
});

describe('768 이상 — 엑셀 접이식 상자가 화면에 있고 「설정·더보기」 에는 없다', () => {
  beforeEach(() => media.setWidth(1440));

  const OTHER = { key: 'other', label: '다른 항목', groupLabel: '운영', onSelect: () => {} };
  const withMenu = (children: React.ReactNode) => (
    <QueryClientProvider client={new QueryClient()}>
      <AdminActionsHost>
        <AdminPageActions items={[OTHER]} />
        {children}
      </AdminActionsHost>
    </QueryClientProvider>
  );
  /** ⋯ 목록의 항목 이름들 — 엑셀 항목이 섞여 있지 않은지 본다. */
  const moreItems = () => {
    fireEvent.click(screen.getByRole('button', { name: '설정·더보기' }));
    return within(screen.getByRole('menu', { name: '설정·더보기' })).getAllByRole('menuitem').map((item) => item.textContent ?? '');
  };
  const summaries = (container: HTMLElement) => Array.from(container.querySelectorAll('details > summary')).map((summary) => summary.textContent);

  it('대진표 엑셀 상자는 접이식으로 있고 다운로드·불러오기 버튼이 그 안에 든다', () => {
    const bracket = makeBracket({ groups: [makeGroup({ id: 'g', name: '8강', phase: 'quarter' })], fixtures: [makeFixture({ id: 'f1', groupId: 'g', fixtureNumber: 1, game: makeGame() })] });
    const { container } = render(withMenu(<BracketWorkbookControl tournamentId="t-1" bracket={bracket} courts={[]} canWrite refresh={async () => bracket} save={vi.fn()} />));

    expect(summaries(container)).toEqual(['대진표 엑셀']);
    const details = container.querySelector('details') as HTMLElement;
    expect(within(details).getByRole('button', { name: '엑셀 다운로드', hidden: true })).toBeInTheDocument();
    expect(within(details).getByRole('button', { name: '수정한 엑셀 불러오기', hidden: true })).toBeInTheDocument();
    expect(moreItems()).toEqual(['다른 항목']);
  });

  it('조별 진출권 엑셀 상자는 진출권 자리가 있을 때만 나온다', () => {
    const groupA = makeGroup({ id: 'gA', name: 'A조', phase: 'group' });
    const final = makeGroup({ id: 'gF', name: '결승', phase: 'final' });
    const seated = makeBracket({
      groups: [groupA, final],
      slots: [makeSlot({ id: 'rank1', kind: 'GROUP_RANK', label: 'A조 1위', sourceGroupId: 'gA', position: 1 })],
      fixtures: [makeFixture({ id: 'f1', groupId: 'gF', fixtureNumber: 1, homeSlotId: 'rank1', game: makeGame() })],
    });
    const present = render(withMenu(<GroupRankWorkbookControl id="t-1" bracket={seated} canWrite />));
    expect(summaries(present.container)).toEqual(['조별 진출권 엑셀']);
    expect(moreItems()).toEqual(['다른 항목']);
    present.unmount();

    const absent = render(withMenu(<GroupRankWorkbookControl id="t-1" bracket={makeBracket({ groups: [groupA] })} canWrite />));
    expect(summaries(absent.container)).toEqual([]);
  });

  it('리그 일정 엑셀 상자는 접이식으로 있고 조회 전용에는 불러오기가 없다', () => {
    const writable = render(withMenu(<LeagueWorkbookControl id="l-1" fixtures={[]} teams={[]} canWrite refresh={async () => []} update={vi.fn()} create={vi.fn()} />));
    expect(summaries(writable.container)).toEqual(['정규 리그 일정 엑셀']);
    expect(within(writable.container).getByRole('button', { name: '엑셀 불러오기', hidden: true })).toBeInTheDocument();
    expect(moreItems()).toEqual(['다른 항목']);
    writable.unmount();

    const readOnly = render(withMenu(<LeagueWorkbookControl id="l-1" fixtures={[]} teams={[]} canWrite={false} refresh={async () => []} update={vi.fn()} create={vi.fn()} />));
    expect(within(readOnly.container).getByRole('button', { name: '리그 일정 다운로드', hidden: true })).toBeInTheDocument();
    expect(within(readOnly.container).queryByRole('button', { name: '엑셀 불러오기', hidden: true })).not.toBeInTheDocument();
  });
});

describe('768 미만 — 엑셀 상자는 화면에 없고 「설정」 패널에만 있다', () => {
  it('세 엑셀이 모두 패널의 「엑셀」 묶음에 있고 화면에는 접이식 상자가 없다', () => {
    const groupA = makeGroup({ id: 'gA', name: 'A조', phase: 'group' });
    const final = makeGroup({ id: 'gF', name: '결승', phase: 'final' });
    const seated = makeBracket({
      groups: [groupA, final],
      slots: [makeSlot({ id: 'rank1', kind: 'GROUP_RANK', label: 'A조 1위', sourceGroupId: 'gA', position: 1 })],
      fixtures: [makeFixture({ id: 'f1', groupId: 'gF', fixtureNumber: 1, homeSlotId: 'rank1', game: makeGame() })],
    });
    const { container } = render(withPanel(
      <>
        <BracketWorkbookControl tournamentId="t-1" bracket={seated} courts={[]} canWrite refresh={async () => seated} save={vi.fn()} />
        <GroupRankWorkbookControl id="t-1" bracket={seated} canWrite />
        <LeagueWorkbookControl id="l-1" fixtures={[]} teams={[]} canWrite refresh={async () => []} update={vi.fn()} create={vi.fn()} />
      </>,
    ));

    expect(container.querySelector('details')).toBeNull();
    const rows = within(panel()).getAllByRole('button').map((button) => button.textContent ?? '');
    expect(rows).toEqual(expect.arrayContaining([
      expect.stringContaining('정규 리그 일정 엑셀'),
      expect.stringContaining('대진표 엑셀'),
      expect.stringContaining('조별 진출권 엑셀'),
    ]));
  });
});
