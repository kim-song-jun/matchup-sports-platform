import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { buildLeagueBoard } from '@/lib/league-board-model';
import { makeSlot } from '@/test/bracket-canvas-fixtures';
import type { V1LeagueFixture } from '@/types/league-match';
import { LeagueMobileScheduleBoard } from './league-mobile-schedule-board';

// 캔버스 본체는 자체 테스트가 지킨다 — 여기서는 고른 라운드의 머리(주차 날짜·요약·추가 버튼)만 본다.
vi.mock('@/components/admin/bracket-canvas/bracket-canvas-mobile', () => ({
  BracketCanvasMobile: ({ rounds, renderRoundHeader }: { rounds: Array<{ key: string }>; renderRoundHeader?: (key: string) => ReactNode }) => (
    <div>{renderRoundHeader?.(rounds[0].key)}</div>
  ),
}));

const fixture = (teamMatchId: string, homeTeamId: string, awayTeamId: string, startAt: string): V1LeagueFixture => ({
  teamMatchId, title: '가을 리그 1주차', homeTeamId, awayTeamId, startAt, placeName: '구장', status: 'matched',
});

const NAMES = new Map([['t1', '독수리FC'], ['t2', '호랑이FC'], ['t3', '사자FC']]);
const { columns } = buildLeagueBoard({
  fixtures: [fixture('m1', 't1', 't2', '2030-01-12T01:00:00.000Z')],
  slots: [],
  teamNameById: NAMES,
});

function renderBoard(onAddToWeek?: () => void) {
  render(
    <LeagueMobileScheduleBoard
      leagueId="league-1"
      replaceExisting
      templateBlockedReason={null}
      canEditFixture
      onOpenTemplate={vi.fn()}
      onEditFixture={vi.fn()}
      onCancelFixture={vi.fn()}
      onDeleteFixture={vi.fn()}
      weeks={columns}
      teamsKnown
      onAddToWeek={onAddToWeek}
      rounds={[{ key: columns[0].key, label: '1주차', sections: [] }]}
      slots={[]}
      candidates={[]}
      canWrite
      registrationsState={{ status: 'success', truncated: false, refetchFailed: false, error: null, onRetry: vi.fn() }}
      showToast={vi.fn()}
    />,
  );
}

describe('LeagueMobileScheduleBoard 주차 머리 (2026-11-03)', () => {
  it('고른 주차의 날짜 범위·요약을 보이고 추가 버튼은 그 주를 넘긴다', () => {
    const onAddToWeek = vi.fn();
    renderBoard(onAddToWeek);
    expect(screen.getByText('1주차 · 1/12 (토)')).toBeInTheDocument();
    expect(screen.getByText('1경기 · 쉬는 팀 사자FC')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '1주차에 경기 추가' }));
    expect(onAddToWeek).toHaveBeenCalledWith(columns[0]);
  });

  it('추가 콜백이 없으면 버튼을 그리지 않는다', () => {
    renderBoard();
    expect(screen.queryByRole('button', { name: '1주차에 경기 추가' })).toBeNull();
  });

  it('빈 자리가 있고 쓰기 권한이 있으면 미배정 요약과 무작위 채우기 버튼을 보인다', () => {
    const onRandomFill = vi.fn();
    render(
      <LeagueMobileScheduleBoard
        leagueId="league-1"
        replaceExisting
        templateBlockedReason={null}
        canEditFixture
        onOpenTemplate={vi.fn()}
        onEditFixture={vi.fn()}
        onCancelFixture={vi.fn()}
        onDeleteFixture={vi.fn()}
        onRandomFill={onRandomFill}
        weeks={columns}
        teamsKnown
        rounds={[{ key: columns[0].key, label: '1주차', sections: [] }]}
        slots={[
          makeSlot({ id: 's1', kind: 'ENTRY', label: '1번 자리', position: 1, registrationId: 'r1', teamName: '독수리FC' }),
          makeSlot({ id: 's2', kind: 'ENTRY', label: '2번 자리', position: 2, registrationId: null, teamName: null }),
        ]}
        candidates={[{ registrationId: 'r1', teamName: '독수리FC' }, { registrationId: 'r2', teamName: '호랑이FC' }]}
        canWrite
        registrationsState={{ status: 'success', truncated: false, refetchFailed: false, error: null, onRetry: vi.fn() }}
        showToast={vi.fn()}
      />,
    );
    expect(screen.getByText('빈 자리 1개 · 미배정 1팀')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '빈 자리 무작위 채우기' }));
    expect(onRandomFill).toHaveBeenCalledTimes(1);
  });

  it('일정이 비어 있으면 모바일에서도 3가지 시작 카드(빈 자리 템플릿·자동 풀리그 생성·직접 경기 추가)를 보인다', () => {
    const onOpenTemplate = vi.fn();
    const onShowList = vi.fn();
    const onAddManualFixture = vi.fn();
    render(
      <LeagueMobileScheduleBoard
        leagueId="league-1"
        replaceExisting={false}
        templateBlockedReason={null}
        canEditFixture
        onOpenTemplate={onOpenTemplate}
        onEditFixture={vi.fn()}
        onCancelFixture={vi.fn()}
        onDeleteFixture={vi.fn()}
        onShowList={onShowList}
        onAddManualFixture={onAddManualFixture}
        weeks={[]}
        teamsKnown
        rounds={[]}
        slots={[]}
        candidates={[]}
        canWrite
        registrationsState={{ status: 'success', truncated: false, refetchFailed: false, error: null, onRetry: vi.fn() }}
        showToast={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: '빈 자리 템플릿' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '자동 풀리그 생성' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '직접 경기 추가' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '템플릿으로 시작' }));
    expect(onOpenTemplate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '목록에서 자동 생성' }));
    expect(onShowList).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '수동 경기 추가하기' }));
    expect(onAddManualFixture).toHaveBeenCalledTimes(1);
  });
});
