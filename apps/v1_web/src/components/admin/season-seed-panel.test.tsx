import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SeasonSeedPanel } from './season-seed-panel';

const teamsMock = vi.hoisted(() => ({
  calls: [] as Array<{ query?: string; sportId?: string; limit?: number }>,
  allTeams: [
    { id: 't-1', name: '알파FC', sportName: '풋살', regionName: '서울' },
    { id: 't-2', name: '브라보FC', sportName: '풋살', regionName: '서울' },
    { id: 't-3', name: '찰리FC', sportName: '풋살', regionName: '경기' },
    { id: 't-4', name: '델타FC', sportName: '풋살', regionName: '부산' },
  ],
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1Teams: (params: { query?: string; sportId?: string; limit?: number }) => {
    teamsMock.calls.push(params);
    const q = (params.query ?? '').trim().toLowerCase();
    const items = q
      ? teamsMock.allTeams.filter((t) => t.name.toLowerCase().includes(q))
      : teamsMock.allTeams;
    return { data: { items }, isFetching: false };
  },
}));

describe('SeasonSeedPanel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    teamsMock.calls = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('1부에서 검색한 뒤 2부 피커를 열어도 2부 후보가 그대로 보인다 (티어별 검색 상태 분리)', async () => {
    render(
      <SeasonSeedPanel
        seriesTitle="서울 리그"
        tierCount={2}
        sportId="sport-1"
        submitting={false}
        onSeed={vi.fn()}
      />,
    );

    const tier1Input = screen.getByLabelText('1부 참가 팀 추가');
    fireEvent.focus(tier1Input);
    fireEvent.change(tier1Input, { target: { value: '알파' } });
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    const tier1Menu = document.getElementById('seed-picker-1-menu')!;
    expect(within(tier1Menu).getByRole('option', { name: /알파FC/ })).toBeInTheDocument();
    expect(within(tier1Menu).queryByRole('option', { name: /브라보FC/ })).not.toBeInTheDocument();

    // 2부 피커는 1부의 '알파' 검색어에 오염되지 않고 전체 후보를 즉시 보여줘야 한다.
    const tier2Input = screen.getByLabelText('2부 참가 팀 추가');
    fireEvent.focus(tier2Input);
    const tier2Menu = document.getElementById('seed-picker-2-menu')!;
    expect(within(tier2Menu).getByRole('option', { name: /브라보FC/ })).toBeInTheDocument();
    expect(within(tier2Menu).getByRole('option', { name: /찰리FC/ })).toBeInTheDocument();
  });

  it('팀을 추가하고 칩 제거 버튼으로 빼며 티어별 최소 2팀이 채워져야 제출할 수 있다', () => {
    const onSeed = vi.fn();
    render(
      <SeasonSeedPanel
        seriesTitle="서울 리그"
        tierCount={2}
        sportId="sport-1"
        submitting={false}
        onSeed={onSeed}
      />,
    );

    const submit = screen.getByRole('button', { name: '1시즌 만들기' });
    expect(submit).toBeDisabled();

    const pick = (tier: number, teamName: string) => {
      const input = screen.getByLabelText(`${tier}부 참가 팀 추가`);
      fireEvent.focus(input);
      const menu = document.getElementById(`seed-picker-${tier}-menu`)!;
      fireEvent.click(within(menu).getByRole('option', { name: new RegExp(teamName) }));
    };

    pick(1, '알파FC');
    pick(1, '브라보FC');
    pick(2, '찰리FC');
    pick(2, '델타FC');
    expect(submit).toBeEnabled();

    // 1부에서 브라보FC 를 제거하면 다시 비활성화된다.
    fireEvent.click(screen.getByRole('button', { name: '1부에서 브라보FC 제거' }));
    expect(submit).toBeDisabled();

    pick(1, '브라보FC');
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(onSeed).toHaveBeenCalledWith({
      tiers: [
        { tier: 1, title: '서울 리그 1시즌 1부', teamIds: ['t-1', 't-2'] },
        { tier: 2, title: '서울 리그 1시즌 2부', teamIds: ['t-3', 't-4'] },
      ],
    });
  });

  it('시즌 시작일과 종료일을 브라우저 시간대와 무관하게 KST(+09:00) 경계 ISO로 직렬화한다', () => {
    const onSeed = vi.fn();
    render(
      <SeasonSeedPanel
        seriesTitle="서울 리그"
        tierCount={1}
        sportId="sport-1"
        submitting={false}
        onSeed={onSeed}
      />,
    );

    const pick = (teamName: string) => {
      const input = screen.getByLabelText('1부 참가 팀 추가');
      fireEvent.focus(input);
      const menu = document.getElementById('seed-picker-1-menu')!;
      fireEvent.click(within(menu).getByRole('option', { name: new RegExp(teamName) }));
    };
    pick('알파FC');
    pick('브라보FC');

    fireEvent.change(screen.getByLabelText('시즌 시작일'), { target: { value: '2027-01-10' } });
    fireEvent.change(screen.getByLabelText('시즌 종료일'), { target: { value: '2027-02-28' } });
    fireEvent.click(screen.getByRole('button', { name: '1시즌 만들기' }));

    expect(onSeed).toHaveBeenCalledWith({
      tiers: [{ tier: 1, title: '서울 리그 1시즌 1부', teamIds: ['t-1', 't-2'] }],
      startsOn: '2027-01-09T15:00:00.000Z',
      endsOn: '2027-02-28T14:59:59.999Z',
    });
  });
});
