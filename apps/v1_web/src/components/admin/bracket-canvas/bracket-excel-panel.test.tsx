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

vi.mock('@/hooks/use-v1-api', () => ({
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
    fireEvent.click(within(sheet).getByRole('button', { name: /일정 엑셀/ }));

    const dialog = screen.getByRole('dialog', { name: '일정 엑셀' });
    expect(within(dialog).getByRole('button', { name: '리그 일정 다운로드' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '엑셀 불러오기' })).toBeInTheDocument();
  });

  it('조회 전용이면 시트에서 다운로드만 있고 불러오기는 없다', () => {
    render(withPanel(league(false)));
    fireEvent.click(within(panel()).getByRole('button', { name: /일정 엑셀/ }));
    const dialog = screen.getByRole('dialog', { name: '일정 엑셀' });
    expect(within(dialog).getByRole('button', { name: '리그 일정 다운로드' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: '엑셀 불러오기' })).not.toBeInTheDocument();
  });
});
