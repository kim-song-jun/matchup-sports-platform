import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LeagueRulesSection from './league-rules-section';

const { leagueQuery, periodSettings, patchPeriods, leagueSettings, saveSettings } = vi.hoisted(() => ({
  leagueSettings: { value: {} as Record<string, unknown> },
  saveSettings: vi.fn(async () => ({})),
  leagueQuery: { value: {} as Record<string, unknown> },
  periodSettings: { value: {} as Record<string, unknown> },
  patchPeriods: vi.fn(async () => {}),
}));

vi.mock('@/hooks/use-admin-can-write', () => ({ useAdminCanWrite: () => true }));
vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-leagues', () => ({
  useV1AdminLeagueMatch: () => leagueQuery.value,
  useV1UpdateLeagueDiscipline: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/use-tournament-period-settings', () => ({
  useTournamentPeriodSettings: () => periodSettings.value,
  usePatchPeriods: () => patchPeriods,
}));

function periodSettingsOf(minutes: number[]) {
  return {
    data: {
      tournamentId: 'league-1',
      competitionConfigVersionId: 'cfg-1',
      expectedVersion: 'v-1',
      periods: minutes.map((durationMinutes, i) => ({ code: `P${i}`, label: `${i + 1}`, durationMinutes, extraTime: false })),
      legacyPeriodCount: null,
      requiresDurationInput: false,
      kind: 'regular_league',
      stageOverrides: [], groupOverrides: [],
    },
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  };
}

vi.mock('@/hooks/use-league-settings', () => ({
  useLeagueSettings: () => leagueSettings.value,
  useUpdateLeagueSettings: () => ({ mutateAsync: saveSettings, isPending: false }),
}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1LineupSizeOptions: () => ({
    data: {
      supported: true, options: [8, 11], defaultMaxPlayers: 11, substitutionModes: ['limited', 'rolling'],
      defaultSubstitutionMode: 'limited', defaultMaxSubstitutions: 5,
    },
  }),
}));

function leagueSettingsOf(status: string) {
  return {
    data: {
      updatedAt: 'u-1', status, title: '가을 리그', rulesText: '', regionId: 'r', startsOn: 's', endsOn: 'e',
      registrationDeadlineAt: null, plannedFixtureCount: 14, lineupMaxPlayers: 11, substitutionMode: 'limited', maxSubstitutions: 5,
    },
  };
}

describe('LeagueRulesSection', () => {
  beforeEach(() => {
    patchPeriods.mockClear();
    leagueQuery.value = {
      data: { leagueId: 'league-1', yellowAccumulationLimit: null, redCardSuspensionMatches: null, fixtures: [] },
    };
    periodSettings.value = periodSettingsOf([25, 25]);
    saveSettings.mockClear();
    leagueSettings.value = leagueSettingsOf('draft');
  });

  it('출전 인원을 8명으로 바꿔 저장한다', async () => {
    render(<LeagueRulesSection leagueId="league-1" />);
    const card = within(screen.getByRole('region', { name: '출전 인원·교체' }));
    expect(card.getByRole('button', { name: '저장' })).toBeDisabled();
    fireEvent.click(card.getByRole('button', { name: '8명' }));
    fireEvent.click(card.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({
      expectedUpdatedAt: 'u-1', plannedFixtureCount: 14, lineupMaxPlayers: 8, substitutionMode: 'limited', maxSubstitutions: 5,
    })));
  });

  it('시작한 리그는 값만 보여 준다', () => {
    leagueSettings.value = leagueSettingsOf('in_progress');
    render(<LeagueRulesSection leagueId="league-1" />);
    const card = within(screen.getByRole('region', { name: '출전 인원·교체' }));
    expect(card.getByText(/11명 · 교체 5회 · 리그가 시작되면 바꿀 수 없어요/)).toBeInTheDocument();
    expect(card.queryByRole('button')).not.toBeInTheDocument();
  });

  it('경기 시간과 출전정지 규정을 한 화면에 둔다', () => {
    render(<LeagueRulesSection leagueId="league-1" />);

    expect(within(screen.getByRole('region', { name: '경기 시간' })).getByText('전·후반 25분 / 25분')).toBeInTheDocument();
    expect(screen.getByText('출전정지 규정')).toBeInTheDocument();
  });

  it('경기 시간을 수정 시트에서 바꾸면 바뀐 시간으로 저장을 부른다', async () => {
    render(<LeagueRulesSection leagueId="league-1" />);

    fireEvent.click(within(screen.getByRole('region', { name: '경기 시간' })).getByRole('button', { name: '경기 시간 수정' }));
    const sheet = within(screen.getByRole('dialog', { name: '경기 시간' }));
    fireEvent.change(sheet.getByLabelText('전반'), { target: { value: '30' } });
    fireEvent.click(sheet.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(patchPeriods).toHaveBeenCalledWith({ periods: [{ durationMinutes: 30 }, { durationMinutes: 25 }] }));
  });

  it('리그 정보가 오기 전에는 아무것도 그리지 않는다 — 불러오는 중·실패는 셸이 보여 준다', () => {
    leagueQuery.value = { data: undefined };
    const { container } = render(<LeagueRulesSection leagueId="league-1" />);

    expect(container).toBeEmptyDOMElement();
  });

  it('축구 리그에는 팀 파울 설정을 두지 않고 풋살 리그에는 둔다', () => {
    const base = leagueQuery.value as { data: Record<string, unknown> };
    leagueQuery.value = { data: { ...base.data, sportCode: 'soccer' } };
    const { unmount } = render(<LeagueRulesSection leagueId="league-1" />);
    expect(screen.queryByRole('region', { name: '팀 파울 기준' })).not.toBeInTheDocument();
    unmount();

    leagueQuery.value = { data: { ...base.data, sportCode: 'futsal' } };
    render(<LeagueRulesSection leagueId="league-1" />);
    expect(screen.getByRole('region', { name: '팀 파울 기준' })).toBeInTheDocument();
  });
});
