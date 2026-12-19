import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TeamChatFab, TeamDetailTabPanel, TeamRecordsTab, tabFromQuery } from './team-detail-member-tabs';

const recordsQuery = vi.hoisted(() => ({ current: null as unknown }));
const playerRecordsQuery = vi.hoisted(() => ({ current: null as unknown, calls: [] as unknown[][] }));
vi.mock('@/components/public-game-records/use-public-game-records', () => ({
  usePublicTeamRecords: () => recordsQuery.current,
  useTeamPlayerRecords: (...args: unknown[]) => {
    playerRecordsQuery.calls.push(args);
    return playerRecordsQuery.current;
  },
}));

function recordItem(i: number) {
  return {
    gameId: `g-${i}`,
    teamMatchId: null,
    tournamentId: null,
    tournamentTitle: null,
    leagueId: null,
    leagueTitle: null,
    type: 'friendly',
    opponentTeamId: `opp-${i}`,
    opponentTeamName: `상대 ${i}`,
    opponentTeamLogoUrl: null,
    result: 'WON',
    goalsFor: 2,
    goalsAgainst: 1,
    penalties: null,
    isForfeit: false,
    events: [],
    playedAt: '2026-11-01T02:00:00.000Z',
  };
}

describe('소속 회원 팀 상세 탭 부품', () => {
  it('팀 채팅 동그란 버튼은 이름으로 읽히고 누르면 채팅을 연다', async () => {
    const onClick = vi.fn();
    render(<TeamChatFab onClick={onClick} />);
    await userEvent.setup().click(screen.getByRole('button', { name: '팀 채팅' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('채팅방을 여는 중에는 다시 누를 수 없고 그 상태를 읽어 준다', () => {
    render(<TeamChatFab onClick={vi.fn()} pending />);
    const button = screen.getByRole('button', { name: '팀 채팅 여는 중' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
  });

});

describe('탭 이름 읽기 — 예전 주소 호환', () => {
  it.each([
    [null, 'home'],
    ['home', 'home'],
    ['records', 'records'],
    ['info', 'info'],
    ['schedule', 'home'],
    ['fee', 'info'],
    ['엉뚱한값', 'home'],
  ])('?tab=%s 는 %s 탭으로 읽는다', (value, expected) => {
    expect(tabFromQuery(value)).toBe(expected);
  });
});

describe('탭 본문 좌우 밀기', () => {
  const ids = { tab: (k: string) => `tab-${k}`, panel: (k: string) => `panel-${k}` } as Parameters<typeof TeamDetailTabPanel>[0]['ids'];
  function swipe(el: HTMLElement, from: [number, number], to: [number, number]) {
    fireEvent.touchStart(el, { touches: [{ clientX: from[0], clientY: from[1] }] });
    fireEvent.touchEnd(el, { changedTouches: [{ clientX: to[0], clientY: to[1] }] });
  }

  it('왼쪽으로 50px 넘게 밀면 다음 탭, 오른쪽으로 밀면 이전 탭으로 간다', () => {
    const onChange = vi.fn();
    render(<TeamDetailTabPanel tab="records" ids={ids} onChange={onChange}><p>본문</p></TeamDetailTabPanel>);
    const panel = screen.getByRole('tabpanel');
    swipe(panel, [200, 100], [100, 110]);
    expect(onChange).toHaveBeenLastCalledWith('info');
    swipe(panel, [100, 100], [200, 105]);
    expect(onChange).toHaveBeenLastCalledWith('home');
  });

  it('짧게 밀거나 세로로 더 많이 움직이면 탭을 옮기지 않고, 맨 끝 탭에서는 더 가지 않는다', () => {
    const onChange = vi.fn();
    const { rerender } = render(<TeamDetailTabPanel tab="home" ids={ids} onChange={onChange}><p>본문</p></TeamDetailTabPanel>);
    const panel = screen.getByRole('tabpanel');
    swipe(panel, [200, 100], [170, 100]);
    swipe(panel, [200, 100], [120, 200]);
    swipe(panel, [100, 100], [200, 100]);
    expect(onChange).not.toHaveBeenCalled();
    rerender(<TeamDetailTabPanel tab="info" ids={ids} onChange={onChange}><p>본문</p></TeamDetailTabPanel>);
    swipe(screen.getByRole('tabpanel'), [200, 100], [100, 100]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('가로로 스크롤되는 칸(data-no-tab-swipe) 위에서 시작한 밀기는 탭을 옮기지 않는다', () => {
    const onChange = vi.fn();
    render(<TeamDetailTabPanel tab="home" ids={ids} onChange={onChange}><div data-no-tab-swipe="" data-testid="chips">칩</div></TeamDetailTabPanel>);
    fireEvent.touchStart(screen.getByTestId('chips'), { touches: [{ clientX: 200, clientY: 100 }] });
    fireEvent.touchEnd(screen.getByTestId('chips'), { changedTouches: [{ clientX: 100, clientY: 100 }] });
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('기록 탭', () => {
  it('경기는 5개까지만 보이고, 전체 보기는 고른 종류를 넘겨 팀 전적 화면으로 간다', async () => {
    const empty = { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0 };
    recordsQuery.current = {
      data: {
        pages: [{
          teamId: 'team-1', teamName: '수용 테스트팀1', teamLogoUrl: null, availableSeasons: ['2026'],
          summary: { ...empty, played: 7, won: 7, byType: { league: empty, tournament: empty, friendly: empty } },
          items: Array.from({ length: 7 }, (_, i) => recordItem(i + 1)),
          nextCursor: null,
        }],
      },
      isPending: false, isError: false, error: null, refetch: vi.fn(), hasNextPage: false,
    };
    render(<TeamRecordsTab teamId="team-1" />);

    expect(screen.getByText('상대 5')).toBeInTheDocument();
    expect(screen.queryByText('상대 6')).toBeNull();
    const viewAll = screen.getByRole('link', { name: '팀 경기 기록 전체 보기' });
    expect(viewAll).toHaveAttribute('href', '/teams/team-1/records');
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();

    await userEvent.setup().click(screen.getByRole('tab', { name: '리그' }));
    expect(screen.getByRole('link', { name: '팀 경기 기록 전체 보기' })).toHaveAttribute('href', '/teams/team-1/records?type=league');
  });
});

describe('기록 탭 — 선수 기록(A안, 2026-12-05)', () => {
  const empty = { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0 };
  function setTeamRecords() {
    recordsQuery.current = {
      data: {
        pages: [{
          teamId: 'team-1', teamName: '수용 테스트팀1', teamLogoUrl: null, availableSeasons: ['2026', '2025'],
          summary: { ...empty, played: 1, won: 1, byType: { league: empty, tournament: empty, friendly: empty } },
          items: [recordItem(1)],
          nextCursor: null,
        }],
      },
      isPending: false, isError: false, error: null, refetch: vi.fn(), hasNextPage: false,
    };
  }
  function player(userId: string, nickname: string, stats: Partial<Record<'appearances' | 'goals' | 'assists' | 'yellowCards' | 'redCards', number>>) {
    return { userId, nickname, profileHref: `/users/${userId}`, appearances: 1, goals: 0, assists: 0, yellowCards: 0, redCards: 0, ...stats };
  }
  function setPlayers(players: unknown[], hiddenPlayerCount = 0) {
    playerRecordsQuery.current = {
      data: { teamId: 'team-1', players, hiddenPlayerCount },
      isPending: false, isError: false, error: null, refetch: vi.fn(),
    };
  }

  it('처음엔 팀 기록을 보이고, 선수 기록으로 바꾸면 골 순위가 나온다 — 구분·시즌은 두 화면이 함께 쓴다', async () => {
    setTeamRecords();
    playerRecordsQuery.calls = [];
    setPlayers([
      player('u-1', '수용1팀원3', { appearances: 9, goals: 7, assists: 3 }),
      player('u-2', '수용1팀장', { appearances: 14, goals: 5, assists: 6 }),
      player('u-3', '수용1팀원6', { appearances: 6 }),
    ]);
    const user = userEvent.setup();
    render(<TeamRecordsTab teamId="team-1" />);

    const viewTabs = screen.getByRole('tablist', { name: '기록 보기' });
    expect(within(viewTabs).getByRole('tab', { name: '팀 기록' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('상대 1')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: '리그' }));
    await user.selectOptions(screen.getByLabelText('시즌'), '2025');
    await user.click(within(viewTabs).getByRole('tab', { name: '선수 기록' }));

    expect(screen.queryByText('상대 1')).toBeNull();
    // 팀 기록에서 고른 구분·시즌이 선수 기록에도 그대로다.
    expect(screen.getByRole('tab', { name: '리그' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('시즌')).toHaveValue('2025');
    expect(playerRecordsQuery.calls.at(-1)).toEqual(['team-1', '2025', 'league']);

    const rows = screen.getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('1수용1팀원3');
    expect(rows[0]).toHaveTextContent('9경기 출전');
    expect(rows[1]).toHaveTextContent('2수용1팀장');
    expect(within(rows[0]).getByRole('link', { name: '수용1팀원3' })).toHaveAttribute('href', '/users/u-1');
    // 골이 0 인 선수는 순위 대신 '–'.
    expect(rows[2]).toHaveTextContent('–수용1팀원6');
  });

  it('정렬을 득점순·도움순·출전순으로 바꾸고 — 동점은 기준으로 가르고, 카드는 이름 옆에 표시한다', async () => {
    setTeamRecords();
    setPlayers([
      player('u-1', '가람', { appearances: 9, goals: 7, assists: 3, yellowCards: 1 }),
      player('u-2', '나래', { appearances: 14, goals: 5, assists: 6 }),
      player('u-3', '다온', { appearances: 12, goals: 4, assists: 6, yellowCards: 2, redCards: 1 }),
    ]);
    const user = userEvent.setup();
    render(<TeamRecordsTab teamId="team-1" />);
    await user.click(screen.getByRole('tab', { name: '선수 기록' }));

    // 칩 대신 정렬 고르기 하나 — 카드는 순위 기준이 아니다.
    expect(screen.queryByRole('group', { name: '순위 기준' })).toBeNull();
    const sort = screen.getByRole('combobox', { name: '정렬' });
    expect(sort).toHaveValue('goals');
    expect(within(sort).getAllByRole('option').map((option) => option.textContent)).toEqual(['득점순', '도움순', '출전순']);
    expect(screen.getByText('선수 3명')).toBeInTheDocument();

    let rows = screen.getAllByRole('listitem');
    expect(within(rows[0]).getByText('경고 1장')).toBeInTheDocument();
    expect(within(rows[1]).queryByText(/경고|퇴장/)).toBeNull();
    expect(within(rows[2]).getByText('경고 2장, 퇴장 1장')).toBeInTheDocument();

    await user.selectOptions(sort, 'assists');
    rows = screen.getAllByRole('listitem');
    // 도움 6 동률 — 출전이 적은 다온이 위(동점 기준, 2026-12-06). 기준이 갈리면 순위도 갈린다.
    expect(rows.map((row) => row.textContent?.slice(0, 3))).toEqual(['1다온', '2나래', '3가람']);

    await user.selectOptions(sort, 'appearances');
    rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.textContent?.slice(0, 3))).toEqual(['1나래', '2다온', '3가람']);
  });

  it('기록을 공개하지 않은 선수 수를 알려 주고, 기록이 없으면 빈 상태를 보인다', async () => {
    setTeamRecords();
    setPlayers([player('u-1', '가람', { goals: 1 })], 2);
    const user = userEvent.setup();
    const { unmount } = render(<TeamRecordsTab teamId="team-1" />);
    await user.click(screen.getByRole('tab', { name: '선수 기록' }));
    expect(screen.getByText('기록을 공개하지 않은 선수 2명은 순위에서 뺐어요.')).toBeInTheDocument();
    unmount();

    setPlayers([]);
    render(<TeamRecordsTab teamId="team-1" />);
    await user.click(screen.getByRole('tab', { name: '선수 기록' }));
    expect(screen.getByText('아직 선수 기록이 없어요')).toBeInTheDocument();
  });

  it('팀 기록이 불러오는 중이거나 실패해도 전환 막대가 남고 선수 기록은 볼 수 있다', async () => {
    recordsQuery.current = { data: undefined, isPending: true, isError: false, error: null, refetch: vi.fn(), hasNextPage: false };
    setPlayers([player('u-1', '가람', { goals: 1 })]);
    const user = userEvent.setup();
    const { unmount } = render(<TeamRecordsTab teamId="team-1" />);
    expect(screen.getByRole('tablist', { name: '기록 보기' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: '선수 기록' }));
    expect(within(screen.getByRole('list', { name: '선수 순위' })).getByRole('link', { name: '가람' })).toBeInTheDocument();
    expect(screen.queryByText('팀 기록 불러오는 중')).toBeNull();
    unmount();

    recordsQuery.current = { data: undefined, isPending: false, isError: true, error: new Error('x'), refetch: vi.fn(), hasNextPage: false };
    render(<TeamRecordsTab teamId="team-1" />);
    // 팀 기록 쪽에만 오류와 다시 시도가 보이고, 전환 막대는 남는다.
    expect(screen.getByRole('button', { name: /다시/ })).toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: '기록 보기' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: '선수 기록' }));
    expect(within(screen.getByRole('list', { name: '선수 순위' })).getByRole('link', { name: '가람' })).toBeInTheDocument();
  });

  it('선수 기록에서 필터를 바꿔 팀 기록이 다시 불러오는 동안에도 정렬과 시즌 선택지가 그대로다', async () => {
    setTeamRecords();
    setPlayers([
      player('u-1', '가람', { goals: 3, assists: 1 }),
      player('u-2', '나래', { goals: 1, assists: 5 }),
    ]);
    const user = userEvent.setup();
    render(<TeamRecordsTab teamId="team-1" />);
    await user.click(screen.getByRole('tab', { name: '선수 기록' }));
    await user.selectOptions(screen.getByRole('combobox', { name: '정렬' }), 'assists');

    // 구분을 바꾸면 팀 기록 조회가 새 키로 다시 불러온다.
    recordsQuery.current = { data: undefined, isPending: true, isError: false, error: null, refetch: vi.fn(), hasNextPage: false };
    await user.click(screen.getByRole('tab', { name: '리그' }));

    expect(screen.queryByText('팀 기록 불러오는 중')).toBeNull();
    expect(screen.getByRole('combobox', { name: '정렬' })).toHaveValue('assists');
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('1나래');
    expect(within(screen.getByLabelText('시즌')).getAllByRole('option').map((option) => option.textContent)).toEqual([
      '전체 시즌',
      '2026시즌',
      '2025시즌',
    ]);
  });

  it('고른 정렬의 1·2·3위를 단상에 세운다 — 같은 골이면 출전이 적은 선수가 위, 빈 단엔 오르는 조건을 적는다', async () => {
    setTeamRecords();
    setPlayers([
      player('u-1', '수용1팀원3', { appearances: 6, goals: 2 }),
      player('u-2', '수용1팀원1', { appearances: 5, goals: 2 }),
      player('u-3', '수용1팀장', { appearances: 5, goals: 1 }),
      player('u-4', '수용1팀원2', { appearances: 6, assists: 1 }),
    ]);
    const user = userEvent.setup();
    render(<TeamRecordsTab teamId="team-1" />);
    await user.click(screen.getByRole('tab', { name: '선수 기록' }));

    // 2골 동점 — 5경기의 팀원1이 1위, 6경기의 팀원3이 2위, 1골 팀장이 3위.
    let podium = screen.getByLabelText('득점왕 단상');
    expect(screen.getByText('수용1팀원1', { selector: '.tm-awards-podium-caption strong' })).toBeInTheDocument();
    expect(screen.getByText(', 득점왕이에요! 🎉')).toBeInTheDocument();
    const slot = (pos: 1 | 2 | 3) => podium.querySelector(`.tm-awards-podium-${pos}`) as HTMLElement;
    expect(within(slot(1)).getByRole('link', { name: '수용1팀원1' })).toHaveAttribute('href', '/users/u-2');
    expect(slot(1)).toHaveTextContent('1위수용1팀원12골');
    expect(slot(2)).toHaveTextContent('2위수용1팀원32골');
    expect(slot(3)).toHaveTextContent('3위수용1팀장1골');
    const rows = screen.getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(/^1수용1팀원1/);
    expect(rows[1]).toHaveTextContent(/^2수용1팀원3/);
    expect(rows[2]).toHaveTextContent(/^3수용1팀장/);
    expect(rows[3]).toHaveTextContent(/^–수용1팀원2/);

    // 도움이 있는 선수는 한 명 — 2·3위 단은 비우고 오르는 조건을 적는다.
    await user.selectOptions(screen.getByRole('combobox', { name: '정렬' }), 'assists');
    podium = screen.getByLabelText('도움왕 단상');
    expect(slot(1)).toHaveTextContent('수용1팀원21도움');
    expect(slot(2)).toHaveClass('tm-awards-podium-empty');
    expect(slot(2)).toHaveTextContent('1도움이면 올라가요');
    expect(slot(3)).toHaveTextContent('1도움이면 올라가요');
  });

  it('기준을 다 써도 같은 선수는 한 단에 첫 사람 + [외 N명] 으로 보이고, 건너뛴 순위의 단은 그리지 않는다', async () => {
    setTeamRecords();
    setPlayers([
      player('u-1', '가람', { appearances: 6 }),
      player('u-2', '나래', { appearances: 6 }),
      player('u-3', '다온', { appearances: 3 }),
    ]);
    const user = userEvent.setup();
    render(<TeamRecordsTab teamId="team-1" />);
    await user.click(screen.getByRole('tab', { name: '선수 기록' }));
    await user.selectOptions(screen.getByRole('combobox', { name: '정렬' }), 'appearances');

    const podium = screen.getByLabelText('출전왕 단상');
    expect(screen.getByText('가람 외 1명', { selector: '.tm-awards-podium-caption strong' })).toBeInTheDocument();
    expect(screen.getByText(', 공동 출전왕이에요.')).toBeInTheDocument();
    const first = podium.querySelector('.tm-awards-podium-1') as HTMLElement;
    const more = within(first).getByRole('button', { name: '외 1명' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(within(first).queryByRole('link', { name: '나래' })).toBeNull();
    await user.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(within(first).getByRole('link', { name: '나래' })).toBeInTheDocument();
    // 1·1·3 — 2위 단은 없고, 다온은 3위 단에 선다(빈 단 문구 없음).
    expect(podium.querySelector('.tm-awards-podium-2')).toBeNull();
    expect(podium.querySelector('.tm-awards-podium-3')).toHaveTextContent('다온3경기');
    expect(within(podium).queryByText('1경기면 올라가요')).toBeNull();
    expect(screen.getAllByRole('listitem').map((row) => row.textContent?.slice(0, 3))).toEqual(['1가람', '1나래', '3다온']);
  });

  it('선수 기록을 불러오지 못하면 다시 시도할 수 있다', async () => {
    setTeamRecords();
    const refetch = vi.fn();
    playerRecordsQuery.current = { data: undefined, isPending: false, isError: true, error: new Error('x'), refetch };
    const user = userEvent.setup();
    render(<TeamRecordsTab teamId="team-1" />);
    await user.click(screen.getByRole('tab', { name: '선수 기록' }));
    await user.click(screen.getByRole('button', { name: /다시/ }));
    expect(refetch).toHaveBeenCalled();
  });
});
