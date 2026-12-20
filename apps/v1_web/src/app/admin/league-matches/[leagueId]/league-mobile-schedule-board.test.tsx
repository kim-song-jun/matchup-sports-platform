import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminActionsHost, AdminPageActions } from '@/components/admin';
import { buildLeagueBoard } from '@/lib/league-board-model';
import { makeSlot } from '@/test/bracket-canvas-fixtures';
import { installViewport } from '@/test/viewport';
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

type BoardProps = ComponentProps<typeof LeagueMobileScheduleBoard>;

const LOADED = { status: 'success', truncated: false, refetchFailed: false, error: null, onRetry: vi.fn() } as const;
const TWO_SLOTS_ONE_EMPTY = [
  makeSlot({ id: 's1', kind: 'ENTRY', label: '1번 자리', position: 1, registrationId: 'r1', teamName: '독수리FC' }),
  makeSlot({ id: 's2', kind: 'ENTRY', label: '2번 자리', position: 2, registrationId: null, teamName: null }),
];
const TWO_CANDIDATES = [{ registrationId: 'r1', teamName: '독수리FC' }, { registrationId: 'r2', teamName: '호랑이FC' }];

/** 「설정」 패널을 그리는 머리(`AdminPageActions`)와 함께 보드를 그린다 — 폰 일정 도구는 그 패널 항목이다. */
function renderBoard(overrides: Partial<BoardProps> = {}) {
  render(
    <AdminActionsHost>
      <AdminPageActions items={[]} />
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
        rounds={[{ key: columns[0].key, label: '1주차', sections: [] }]}
        slots={[]}
        candidates={[]}
        canWrite
        registrationsState={LOADED}
        showToast={vi.fn()}
        {...overrides}
      />
    </AdminActionsHost>,
  );
}

const openPanel = () => {
  fireEvent.click(screen.getByRole('button', { name: '설정' }));
  return within(screen.getByRole('dialog', { name: '설정·더보기' }));
};

let restoreViewport: (() => void) | null = null;
beforeEach(() => {
  restoreViewport = installViewport(390);
});
afterEach(() => {
  restoreViewport?.();
  restoreViewport = null;
});

describe('LeagueMobileScheduleBoard 주차 머리 (2026-11-03)', () => {
  it('고른 주차의 날짜 범위·요약을 보이고 추가 버튼은 그 주를 넘긴다', () => {
    const onAddToWeek = vi.fn();
    renderBoard({ onAddToWeek });
    expect(screen.getByText('1주차 · 1/12 (토)')).toBeInTheDocument();
    expect(screen.getByText('1경기 · 쉬는 팀 사자FC')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '1주차에 경기 추가' }));
    expect(onAddToWeek).toHaveBeenCalledWith(columns[0]);
  });

  it('추가 콜백이 없으면 버튼을 그리지 않는다', () => {
    renderBoard();
    expect(screen.queryByRole('button', { name: '1주차에 경기 추가' })).toBeNull();
  });
});

describe('LeagueMobileScheduleBoard 일정 도구는 「설정」 패널 항목이다', () => {
  it('빈 자리 무작위 채우기는 화면에 버튼으로 없고, 패널에서 요약과 함께 골라 실행한다', () => {
    const onRandomFill = vi.fn();
    renderBoard({ onRandomFill, slots: TWO_SLOTS_ONE_EMPTY, candidates: TWO_CANDIDATES });

    expect(screen.queryByRole('button', { name: /빈 자리 무작위 채우기/ })).toBeNull();
    expect(screen.queryByText('빈 자리 1개 · 미배정 1팀')).toBeNull();

    const item = openPanel().getByRole('button', { name: /^빈 자리 무작위 채우기/ });
    expect(item).toHaveTextContent('빈 자리 1개 · 미배정 1팀');
    fireEvent.click(item);
    expect(onRandomFill).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: '설정·더보기' })).toBeNull();
  });

  it('빈 자리가 없거나 쓰기 권한이 없으면 무작위 채우기 항목이 없다', () => {
    const noEmpty = [TWO_SLOTS_ONE_EMPTY[0]];
    renderBoard({ onRandomFill: vi.fn(), slots: noEmpty, candidates: TWO_CANDIDATES });
    expect(openPanel().queryByRole('button', { name: /빈 자리 무작위 채우기/ })).toBeNull();
  });

  it('쓰기 권한이 없으면 도구가 하나도 없어 「설정」 버튼도 그리지 않는다', () => {
    renderBoard({ canWrite: false, onRandomFill: vi.fn(), slots: TWO_SLOTS_ONE_EMPTY, candidates: TWO_CANDIDATES });
    expect(screen.queryByRole('button', { name: '설정' })).toBeNull();
  });

  it('채우는 중이면 항목이 잠기고 이유를 말한다', () => {
    const onRandomFill = vi.fn();
    const base = { onRandomFill, slots: TWO_SLOTS_ONE_EMPTY, candidates: TWO_CANDIDATES };
    renderBoard({ ...base, randomFillPending: true });
    const pending = openPanel().getByRole('button', { name: /^빈 자리 무작위 채우기/ });
    expect(pending).toBeDisabled();
    expect(pending).toHaveTextContent('채우는 중이에요.');
    fireEvent.click(pending);
    expect(onRandomFill).not.toHaveBeenCalled();
  });

  it('참가팀을 불러오는 중이면 잠기고 이유를 말한다', () => {
    renderBoard({
      onRandomFill: vi.fn(), slots: TWO_SLOTS_ONE_EMPTY, candidates: [],
      registrationsState: { ...LOADED, status: 'pending' },
    });
    const item = openPanel().getByRole('button', { name: /^빈 자리 무작위 채우기/ });
    expect(item).toBeDisabled();
    expect(item).toHaveTextContent('참가팀을 불러오는 중이에요.');
  });

  it('경기가 이미 있는 일정의 템플릿 교체는 되돌리기 어려운 동작 묶음 맨 아래의 빨간 항목이다', () => {
    const onOpenTemplate = vi.fn();
    renderBoard({ onOpenTemplate, onRandomFill: vi.fn(), slots: TWO_SLOTS_ONE_EMPTY, candidates: TWO_CANDIDATES });

    expect(screen.queryByRole('button', { name: '템플릿으로 다시 만들기' })).toBeNull();
    const panel = openPanel();
    const rows = Array.from(screen.getByRole('dialog', { name: '설정·더보기' }).querySelectorAll('button')).map((row) => row.textContent ?? '');
    const redoAt = rows.findIndex((text) => text.startsWith('템플릿으로 다시 만들기'));
    expect(redoAt).toBeGreaterThan(rows.findIndex((text) => text.startsWith('빈 자리 무작위 채우기')));
    expect(panel.getByText('되돌리기 어려운 동작')).toBeInTheDocument();
    const redo = panel.getByRole('button', { name: /^템플릿으로 다시 만들기/ });
    expect(within(redo).getByText('템플릿으로 다시 만들기')).toHaveClass('text-[var(--red700)]');
    fireEvent.click(redo);
    expect(onOpenTemplate).toHaveBeenCalledTimes(1);
  });

  it('경기가 없고 자리만 있는 일정의 템플릿은 일정 도구 항목이고 확인 입력 경고가 없다', () => {
    renderBoard({ replaceExisting: false });
    const panel = openPanel();
    const item = panel.getByRole('button', { name: /^템플릿으로 시작/ });
    expect(item).toBeEnabled();
    expect(item).not.toHaveTextContent('확인 입력');
    expect(panel.queryByText('되돌리기 어려운 동작')).toBeNull();
  });

  it('시작한 경기나 끝난 리그라 템플릿을 못 쓰면 항목이 잠기고 이유를 말하며 폼을 열지 않는다', () => {
    const onOpenTemplate = vi.fn();
    renderBoard({ onOpenTemplate, templateBlockedReason: '시작한 경기가 있어 템플릿으로 다시 못 만들어요.' });
    const item = openPanel().getByRole('button', { name: /^템플릿으로 다시 만들기/ });
    expect(item).toBeDisabled();
    expect(item).toHaveTextContent('시작한 경기가 있어 템플릿으로 다시 못 만들어요.');
    fireEvent.click(item);
    expect(onOpenTemplate).not.toHaveBeenCalled();
    // 화면에 막힌 이유 글자를 따로 두지 않는다 — 패널 항목이 이유를 말한다.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('시작한 경기가 있어 템플릿으로 다시 못 만들어요.')).toBeNull();
  });
});

describe('LeagueMobileScheduleBoard 시작 카드', () => {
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
