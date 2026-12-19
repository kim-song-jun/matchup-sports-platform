import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { V1TournamentOperationsBoardItem } from '@/types/api';
import { buildBoardCards } from './ops-board-model';
import { OpsCalendarSlotSheet } from './ops-calendar-slot-sheet';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), back: vi.fn(), push: vi.fn() }),
}));

function item(id: string, fieldId: string | null, scheduledAt: string | null, over: Partial<V1TournamentOperationsBoardItem> = {}): V1TournamentOperationsBoardItem {
  return {
    fixtureId: id,
    tournamentId: 't-1',
    round: '조별리그',
    fixtureNumber: Number(id.replace(/\D/g, '')) || 1,
    legNumber: null,
    groupName: 'A조',
    gameId: `g-${id}`,
    gameState: 'SCHEDULED',
    fieldId,
    fieldName: fieldId === null ? null : '구장 1',
    homeRegistrationId: `rh-${id}`,
    awayRegistrationId: `ra-${id}`,
    scheduledAt,
    currentScore: null,
    currentRevisionState: null,
    warnings: [],
    version: 1,
    revisionId: null,
    stableRevision: `s-${id}`,
    ...over,
  };
}

describe('OpsCalendarSlotSheet', () => {
  const cards = buildBoardCards({
    items: [
      // 같은 날(12/20) 10:00 구장 1 — 이미 이 칸에 배정됨 (제외 대상)
      item('1', 'fld1', '2026-12-20T01:00:00.000Z'),
      // 다른 날(12/21) 같은 시각(10:00) 구장 1 — 다른 날 경기이므로 이동 목록에 남아야 함
      item('2', 'fld1', '2026-12-21T01:00:00.000Z'),
      // 시간 미정 경기
      item('3', null, null),
    ],
    liveWarnings: new Map(),
    labelFor: (entry) => ({ title: `경기 ${entry.fixtureId}`, subtitle: entry.round ?? '' }),
    staff: [],
    role: 'PLATFORM_OPS',
    now: new Date('2026-12-20T00:00:00.000Z'),
  });

  it('다른 날짜의 같은 시각·구장 경기는 제외하지 않고 이동 후보로 보여 준다', () => {
    render(
      <OpsCalendarSlotSheet
        slot={{ fieldKey: 'fld1', fieldName: '구장 1', timeLabel: '10:00' }}
        activeDay="2026-12-20"
        dayLabel="12. 20.(일)"
        cards={cards}
        onAssignFixture={() => {}}
        onClose={() => {}}
      />,
    );

    const othersSection = screen.getByRole('region', { name: '일정 변경 가능한 경기' });
    expect(within(othersSection).queryByText('경기 1')).not.toBeInTheDocument();
    expect(within(othersSection).getByText('경기 2')).toBeInTheDocument();
  });

  it('시트 안에서 정확한 HH:MM 시각을 바꾼 뒤 배정하면 바뀐 시각을 함께 전달하고 검색 칸은 44px 이상이다', async () => {
    const user = userEvent.setup();
    const onAssignFixture = vi.fn();
    render(
      <OpsCalendarSlotSheet
        slot={{ fieldKey: 'fld1', fieldName: '구장 1', timeLabel: '10:00' }}
        activeDay="2026-12-20"
        dayLabel="12. 20.(일)"
        cards={cards}
        onAssignFixture={onAssignFixture}
        onClose={() => {}}
      />,
    );

    const searchInput = screen.getByPlaceholderText('팀명 · 조 · 라운드 검색');
    expect(searchInput.closest('label')).toHaveClass('min-h-[44px]');

    const timeInput = screen.getByLabelText('배정 시각');
    expect(timeInput).toHaveValue('10:00');
    fireEvent.change(timeInput, { target: { value: '10:20' } });

    expect(screen.getByRole('dialog', { name: '12. 20.(일) · 10:20 · 구장 1' })).toBeInTheDocument();
    const unscheduledSection = screen.getByRole('region', { name: '시간 미정 경기' });
    await user.click(within(unscheduledSection).getByRole('button', { name: '이 시간에 배정' }));
    expect(onAssignFixture).toHaveBeenCalledWith('3', '10:20');
  });
});
