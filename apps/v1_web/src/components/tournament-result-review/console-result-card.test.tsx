import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installViewport } from '@/test/viewport';
import type { GameResultRevision, TournamentGameDetail } from '@/hooks/use-tournament-result-review';
import { ConsoleResultCard } from './console-result-card';

const GAME = {
  id: 'game-1',
  sourceType: 'TOURNAMENT_FIXTURE',
  state: 'ENDED',
  version: 7,
  lastSequence: 12,
  competitionConfigVersionId: 'config-1',
  currentOfficialRevisionId: null,
  sides: [
    { id: 'side-home', sideKey: 'HOME', displayNameSnapshot: '잠실 레전드' },
    { id: 'side-away', sideKey: 'AWAY', displayNameSnapshot: '마포 FS' },
  ],
  periods: [{ number: 1 }, { number: 2 }],
  actorRole: 'tournament_director',
  isKnockoutFixture: false,
} as unknown as TournamentGameDetail;

function revision(state: GameResultRevision['state']): GameResultRevision {
  return { id: 'revision-1', gameId: 'game-1', revision: 1, state, score: { home: 2, away: 1 } } as unknown as GameResultRevision;
}

function renderCard(overrides: Partial<ComponentProps<typeof ConsoleResultCard>> = {}) {
  const onOfficialize = vi.fn();
  const onResubmit = vi.fn();
  render(
    <ConsoleResultCard
      game={GAME}
      latest={revision('SUBMITTED')}
      readOnly={false}
      missingAssists={0}
      officializeVisible
      officializeGateClosed={false}
      officializing={false}
      errorMessage={null}
      onOfficialize={onOfficialize}
      onResubmit={onResubmit}
      onRetryGate={vi.fn()}
      {...overrides}
    />,
  );
  return { onOfficialize, onResubmit };
}

describe('ConsoleResultCard — 콘솔의 결과 확정 카드', () => {
  let restoreViewport: () => void;
  beforeEach(() => {
    restoreViewport = installViewport(1280);
  });
  afterEach(() => restoreViewport());

  it('확정 대기 카드에는 「2 : 1 결과 확정」과 「결과 고치기」 두 버튼이 있고 「고치고 확인」은 없다', () => {
    renderCard();
    const card = screen.getByRole('region', { name: '결과 확정' });
    expect(within(card).getByText('확정 전')).toBeInTheDocument();
    expect(within(card).getAllByRole('button').map((button) => button.textContent)).toEqual(['2 : 1 결과 확정', '결과 고치기']);
    expect(screen.queryByRole('button', { name: '고치고 확인' })).toBeNull();
  });

  it('결과 고치기는 onResubmit, 확정은 onOfficialize 를 부른다', () => {
    const { onOfficialize, onResubmit } = renderCard();

    fireEvent.click(screen.getByRole('button', { name: '결과 고치기' }));
    expect(onResubmit).toHaveBeenCalledTimes(1);
    expect(onOfficialize).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '2 : 1 결과 확정' }));
    expect(onOfficialize).toHaveBeenCalledTimes(1);
    expect(onResubmit).toHaveBeenCalledTimes(1);
  });

  it('카드에 「정정」 글자가 없고 「확정하면 순위표와 전적에 반영돼요.」는 있다', () => {
    renderCard({ missingAssists: 2 });
    const card = screen.getByRole('region', { name: '결과 확정' });
    expect(card).not.toHaveTextContent('정정');
    expect(within(card).getByText('확정하면 순위표와 전적에 반영돼요.')).toBeInTheDocument();
    // 확정 뒤에는 고치는 길이 달라진다는 경고는 확정 확인 창 한 곳에만 둔다.
    expect(card).not.toHaveTextContent('그 뒤에는');
  });

  it('officializeVisible=false 면 확정 버튼은 없고 결과 고치기는 남는다', () => {
    renderCard({ officializeVisible: false });
    expect(screen.queryByRole('button', { name: /결과 확정$/ })).toBeNull();
    expect(screen.getByRole('button', { name: '결과 고치기' })).toBeEnabled();
  });

  it('확정하는 중에는 결과 고치기를 잠근다', () => {
    renderCard({ officializing: true });
    expect(screen.getByRole('button', { name: '결과 고치기' })).toBeDisabled();
  });

  it('readOnly 면 두 버튼 없이 제출 안내만', () => {
    renderCard({ readOnly: true });
    expect(screen.getByText('결과가 제출됐어요. 운영자가 확인해요.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('region', { name: '결과 확정' })).toBeNull();
  });

  it('OFFICIAL 이면 확정 완료 문구와 confirmedFooter', () => {
    renderCard({ latest: revision('OFFICIAL'), confirmedFooter: <a href="/next">다음 경기로</a> });
    expect(screen.getByText('2 : 1 공식 결과로 확정했어요.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '다음 경기로' })).toHaveAttribute('href', '/next');
    expect(screen.queryByRole('button', { name: '결과 고치기' })).toBeNull();
    expect(screen.queryByRole('button', { name: /결과 확정$/ })).toBeNull();
  });
});

describe('ConsoleResultCard — 폰(640 미만)은 결과 확정을 하단 고정 바에 둔다', () => {
  let restoreViewport: () => void;
  beforeEach(() => {
    restoreViewport = installViewport(390);
  });
  afterEach(() => restoreViewport());

  const bar = () => screen.getByRole('group', { name: '결과 확정 조작' });

  it('확정 버튼은 하단 바에 있고, 카드에는 「결과 고치기」만 남는다', () => {
    const { onOfficialize, onResubmit } = renderCard();

    expect(within(bar()).getAllByRole('button').map((button) => button.textContent)).toEqual(['2 : 1 결과 확정']);
    const card = screen.getByRole('region', { name: '결과 확정' });
    expect(within(card).getAllByRole('button').map((button) => button.textContent)).toEqual(['결과 고치기']);
    expect(within(card).getByText('2 : 1')).toBeInTheDocument();

    fireEvent.click(within(bar()).getByRole('button', { name: '2 : 1 결과 확정' }));
    expect(onOfficialize).toHaveBeenCalledTimes(1);
    fireEvent.click(within(card).getByRole('button', { name: '결과 고치기' }));
    expect(onResubmit).toHaveBeenCalledTimes(1);
  });

  it('확정하는 중에는 바의 버튼이 눌리지 않는다', () => {
    const { onOfficialize } = renderCard({ officializing: true });

    const button = within(bar()).getByRole('button', { name: '2 : 1 결과 확정' });
    fireEvent.click(button);
    expect(onOfficialize).not.toHaveBeenCalled();
  });

  it('확정이 실패하면 바 위쪽 한 곳에서 이유를 알려 준다 — 카드가 화면 밖이어도 보이게', () => {
    renderCard({ errorMessage: '다른 운영자가 먼저 확정했어요.' });

    expect(within(bar()).getByText('다른 운영자가 먼저 확정했어요. 다시 시도해 주세요.')).toBeInTheDocument();
    expect(screen.getAllByText(/다른 운영자가 먼저 확정했어요/)).toHaveLength(1);
  });

  it.each([
    ['확정 권한이 없으면', { readOnly: true }],
    ['이미 확정됐으면', { latest: revision('OFFICIAL') }],
    ['무효 처리됐으면', { latest: revision('VOID') }],
    ['확정 기능이 닫혀 있으면', { officializeVisible: false, officializeGateClosed: true }],
    ['아직 제출된 결과가 없으면', { latest: null }],
  ] as const)('%s 하단 바를 두지 않고 기존 카드·안내 그대로다', (_label, overrides) => {
    renderCard(overrides);

    expect(screen.queryByRole('group', { name: '결과 확정 조작' })).toBeNull();
    expect(screen.queryByRole('button', { name: /결과 확정$/ })).toBeNull();
  });

  it('이미 확정된 경기는 카드의 이동 링크를 그대로 둔다', () => {
    renderCard({ latest: revision('OFFICIAL'), confirmedFooter: <a href="/next">다음 경기로</a> });

    expect(screen.getByRole('link', { name: '다음 경기로' })).toHaveAttribute('href', '/next');
  });

  it('640 이상에서는 바 없이 카드 안에 두 버튼이 그대로 있다', () => {
    restoreViewport();
    restoreViewport = installViewport(768);
    renderCard();

    expect(screen.queryByRole('group', { name: '결과 확정 조작' })).toBeNull();
    const card = screen.getByRole('region', { name: '결과 확정' });
    expect(within(card).getAllByRole('button').map((button) => button.textContent)).toEqual(['2 : 1 결과 확정', '결과 고치기']);
  });
});

