import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_USER_RECORD_FILTER,
  UserRecordsFilterBar,
  userRecordFilterLabel,
  userRecordTeamName,
  type UserRecordFilterValue,
} from './user-records-filter';
import type { PublicUserRecordsResponse, PublicUserTeamRecord, TeamRecordSeasonCount } from './types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
}));

function totals(appearances: number) {
  return { appearances, goals: 0, assists: 0, yellowCards: 0, redCards: 0, mvpCount: 0 };
}

function team(teamId: string, teamName: string, currentMember: boolean, league: number, tournament: number, friendly: number): PublicUserTeamRecord {
  return {
    ...totals(league + tournament + friendly),
    teamId,
    teamName,
    currentMember,
    appearancesByType: { league, tournament, friendly },
    lastPlayedAt: '2026-10-01T00:00:00.000Z',
  };
}

function season(year: string, league: number, tournament: number, friendly: number): TeamRecordSeasonCount {
  return { season: year, played: league + tournament + friendly, byType: { league, tournament, friendly } };
}

function response(overrides: Partial<PublicUserRecordsResponse> & { byTeam?: readonly PublicUserTeamRecord[] } = {}): PublicUserRecordsResponse {
  const { byTeam, ...rest } = overrides;
  return {
    userId: 'user-1',
    nickname: '예시선수',
    viewerIsOwner: true,
    consentGranted: true,
    summary: {
      ...totals(0),
      matchMvpCount: 0,
      tournamentAwardCount: 0,
      byType: { league: totals(0), tournament: totals(0), friendly: totals(0) },
      byTeam: byTeam ?? [team('team-han', 'FC 한강', true, 6, 4, 2), team('team-wed', '수요 풋살회', true, 0, 2, 5), team('team-old', '강남 유나이티드', false, 0, 0, 3)],
    },
    availableSeasons: ['2026', '2025'],
    seasonCounts: [season('2026', 5, 3, 4), season('2025', 1, 3, 6)],
    tournamentAwards: [],
    items: [],
    nextCursor: null,
    ...rest,
  };
}

function setup(value: UserRecordFilterValue = DEFAULT_USER_RECORD_FILTER, extra: { isOwner?: boolean; current?: PublicUserRecordsResponse; overview?: PublicUserRecordsResponse | undefined; queried?: { teamId: string | undefined; season: string | undefined } } = {}) {
  const onChange = vi.fn();
  const base = response();
  render(
    <UserRecordsFilterBar
      value={value}
      onChange={onChange}
      isOwner={extra.isOwner ?? true}
      current={extra.current ?? base}
      queried={extra.queried ?? { teamId: undefined, season: undefined }}
      overview={'overview' in extra ? extra.overview : base}
    />,
  );
  return { onChange };
}

function openSheet() {
  fireEvent.click(screen.getByRole('button', { name: /^기록 필터:/ }));
}

describe('활동 기록 필터 한 줄', () => {
  it('기본값은 「전체 팀 · 전체 시즌」이고 초기화 버튼이 없다', () => {
    setup();
    expect(screen.getByRole('button', { name: '기록 필터: 전체 팀 · 전체 시즌. 바꾸기' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '초기화' })).not.toBeInTheDocument();
  });

  it('고른 팀·구분·시즌을 버튼 한 줄에 적고, 바뀐 상태면 초기화를 보인다', () => {
    const { onChange } = setup({ type: 'league', teamId: 'team-han', season: '2026' });
    expect(screen.getByRole('button', { name: '기록 필터: FC 한강 · 리그 · 2026 시즌. 바꾸기' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '초기화' }));
    expect(onChange).toHaveBeenCalledWith(DEFAULT_USER_RECORD_FILTER);
  });

  it('개인을 고른 상태는 팀 대신 「개인 매치」로 적는다', () => {
    expect(userRecordFilterLabel({ type: 'personal', teamId: undefined, season: '2025' }, null)).toBe('개인 매치 · 2025 시즌');
  });

  it('목록에 없는 팀은 이름을 지어내지 않고 「선택한 팀」으로 적는다', () => {
    expect(userRecordTeamName('team-unknown', response())).toBe('선택한 팀');
    expect(userRecordTeamName(undefined, response())).toBeNull();
    expect(userRecordTeamName('team-han', response())).toBe('FC 한강');
  });
});

describe('활동 기록 필터 시트', () => {
  it('구분 → 팀 → 시즌 순서로 보이고 본인에게는 개인 구분이 있다', () => {
    setup();
    openSheet();
    const labels = screen.getAllByText(/^(구분|팀|시즌)$/).map((node) => node.textContent);
    expect(labels).toEqual(['구분', '팀', '시즌']);
    expect(screen.getByRole('radio', { name: '개인' })).toBeInTheDocument();
  });

  it('다른 사람이 보는 화면에는 개인 구분이 없다', () => {
    setup(DEFAULT_USER_RECORD_FILTER, { isOwner: false });
    openSheet();
    expect(screen.queryByRole('radio', { name: '개인' })).not.toBeInTheDocument();
  });

  it('팀 칸을 누르면 아래로 목록이 열리고, 고르면 닫히며, 한 번에 한 칸만 열린다', () => {
    setup();
    openSheet();
    fireEvent.click(screen.getByRole('button', { name: /^팀:/ }));
    const teamList = screen.getByRole('radiogroup', { name: '팀' });
    expect(within(teamList).getAllByRole('radio').map((row) => row.textContent)).toEqual([
      '전체 팀22경기✓',
      'FC 한강12경기',
      '수요 풋살회7경기',
      '강남 유나이티드이전 팀3경기',
    ]);

    // 다른 칸을 열면 앞 칸은 닫힌다.
    fireEvent.click(screen.getByRole('button', { name: /^시즌:/ }));
    expect(screen.queryByRole('radiogroup', { name: '팀' })).not.toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: '시즌' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /2026 시즌/ }));
    expect(screen.queryByRole('radiogroup', { name: '시즌' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '시즌: 2026 시즌' })).toBeInTheDocument();
  });

  it('고른 값은 [적용하기]를 눌러야 바뀐다', () => {
    const { onChange } = setup();
    openSheet();
    fireEvent.click(screen.getByRole('radio', { name: '리그' }));
    fireEvent.click(screen.getByRole('button', { name: /^팀:/ }));
    fireEvent.click(screen.getByRole('radio', { name: /^FC 한강/ }));
    fireEvent.click(screen.getByRole('button', { name: /^시즌:/ }));
    fireEvent.click(screen.getByRole('radio', { name: /^2025 시즌/ }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '적용하기' }));
    expect(onChange).toHaveBeenCalledWith({ type: 'league', teamId: 'team-han', season: '2025' });
  });

  it('구분을 바꾸면 팀·시즌 줄의 경기 수도 그 구분 기준으로 바뀐다', () => {
    setup();
    openSheet();
    fireEvent.click(screen.getByRole('radio', { name: '리그' }));
    fireEvent.click(screen.getByRole('button', { name: /^팀:/ }));
    const teamList = screen.getByRole('radiogroup', { name: '팀' });
    expect(within(teamList).getByRole('radio', { name: /^FC 한강/ })).toHaveTextContent('6경기');
    expect(within(teamList).getByRole('radio', { name: /^수요 풋살회/ })).toHaveTextContent('0경기');
  });

  it('개인을 고르면 팀은 전체 팀으로 잠기고 안내를 보인다 — 이미 고른 팀도 비운다', () => {
    const { onChange } = setup({ type: 'all', teamId: 'team-han', season: undefined });
    openSheet();
    fireEvent.click(screen.getByRole('radio', { name: '개인' }));
    expect(screen.getByRole('button', { name: '팀: 전체 팀' })).toBeDisabled();
    expect(screen.getByText('개인 매치는 팀 없이 뛰는 경기라 팀을 고를 수 없어요.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '적용하기' }));
    expect(onChange).toHaveBeenCalledWith({ type: 'personal', teamId: undefined, season: undefined });
  });

  it('0경기 시즌도 시즌 목록에 남는다 — 팀을 고르면 그 팀 기준 0경기로 보인다', () => {
    const current = response({ seasonCounts: [season('2026', 0, 2, 5), season('2025', 0, 0, 0)] });
    setup({ type: 'all', teamId: 'team-wed', season: undefined }, { current, queried: { teamId: 'team-wed', season: undefined } });
    openSheet();
    fireEvent.click(screen.getByRole('button', { name: /^시즌:/ }));
    const seasonList = screen.getByRole('radiogroup', { name: '시즌' });
    expect(within(seasonList).getByRole('radio', { name: /^2025 시즌/ })).toHaveTextContent('0경기');
    expect(within(seasonList).getByRole('radio', { name: /^2026 시즌/ })).toHaveTextContent('7경기');
  });

  it('다른 조건을 바꿔 둔 동안에는 맞는 숫자가 없는 줄의 경기 수를 비운다', () => {
    // 팀을 고르지 않은 응답(overview)과 팀 필터가 걸린 응답(current)이 다르다 — 팀을 바꾸면 시즌 숫자를 지어내지 않는다.
    const current = response({ seasonCounts: [season('2026', 0, 2, 5), season('2025', 0, 0, 0)] });
    setup({ type: 'all', teamId: 'team-wed', season: undefined }, { current, queried: { teamId: 'team-wed', season: undefined } });
    openSheet();
    fireEvent.click(screen.getByRole('button', { name: /^팀:/ }));
    fireEvent.click(screen.getByRole('radio', { name: /^FC 한강/ }));
    fireEvent.click(screen.getByRole('button', { name: /^시즌:/ }));
    const seasonList = screen.getByRole('radiogroup', { name: '시즌' });
    // 팀 없음(overview)이 아니라 FC 한강이라는, 어느 응답에도 없는 조합이다.
    expect(within(seasonList).getByRole('radio', { name: /^2026 시즌/ })).not.toHaveTextContent('경기');
  });

  it('옛 서버 응답(팀별 합계·시즌 목록 없음)에서는 구분만 고르게 하고 크래시하지 않는다', () => {
    const legacy = response({ seasonCounts: undefined, availableSeasons: undefined });
    const { summary } = legacy;
    const { byTeam: _dropped, ...summaryWithoutTeams } = summary;
    const old = { ...legacy, summary: summaryWithoutTeams } as PublicUserRecordsResponse;
    setup(DEFAULT_USER_RECORD_FILTER, { current: old, overview: old });
    openSheet();
    expect(screen.getByRole('radio', { name: '리그' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^팀:/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^시즌:/ })).not.toBeInTheDocument();
  });

  it('초기화는 시트 안의 선택만 되돌리고, 적용하기를 눌러야 반영한다', () => {
    const { onChange } = setup({ type: 'league', teamId: 'team-han', season: '2026' });
    openSheet();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '초기화' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '적용하기' }));
    expect(onChange).toHaveBeenCalledWith(DEFAULT_USER_RECORD_FILTER);
  });
});
