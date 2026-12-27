import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TeamChatFab, TeamDetailTabBar, TeamDetailTabPanel, TeamRecordsTab, tabFromQuery, useTeamDetailTabIds } from './team-detail-member-tabs';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/teams/team-1',
  useSearchParams: () => new URLSearchParams(),
}));

const recordsQuery = vi.hoisted(() => ({ current: null as unknown, calls: [] as unknown[][] }));
const playerRecordsQuery = vi.hoisted(() => ({ current: null as unknown, calls: [] as unknown[][] }));
vi.mock('@/components/public-game-records/use-public-game-records', () => ({
  usePublicTeamRecords: (...args: unknown[]) => {
    recordsQuery.calls.push(args);
    return recordsQuery.current;
  },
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
  // 탭 제목은 글자 폭(15~29px)만큼만 놓이므로 요소 자체는 좁다 — 44px 는 tm-tap-44 의 ::after 가 만든다.
  it('팀 상세 탭 세 개는 모두 44px 터치 영역(tm-tap-44)을 쓰고, 그 규칙은 폭·높이 44px 이상을 보장한다', () => {
    function Bar() {
      const ids = useTeamDetailTabIds();
      return <TeamDetailTabBar active="home" onChange={vi.fn()} ids={ids} />;
    }
    render(<Bar />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    for (const tab of tabs) expect(tab).toHaveClass('tm-tap-44');

    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
    const rule = css.match(/\.tm-tap-44::after \{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/width:\s*max\(100%, 44px\)/);
    expect(rule).toMatch(/height:\s*max\(100%, 44px\)/);
  });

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

describe('경기 관리 탭은 팀장·매니저에게만 있다', () => {
  const ids = { tab: (k: string) => `tab-${k}`, panel: (k: string) => `panel-${k}` } as Parameters<typeof TeamDetailTabBar>[0]['ids'];

  it.each([[false, ['홈', '기록', '정보']], [true, ['홈', '기록', '정보', '경기 관리']]])('관리 권한 %s', (canManage, labels) => {
    render(<TeamDetailTabBar active="home" onChange={vi.fn()} ids={ids} canManage={canManage} />);
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(labels);
  });

  it('정보 탭에서 왼쪽으로 밀면 권한이 있을 때만 경기 관리로 간다', () => {
    const onChange = vi.fn();
    render(<TeamDetailTabPanel tab="info" ids={ids} onChange={onChange} canManage><p>본문</p></TeamDetailTabPanel>);
    const panel = screen.getByRole('tabpanel');
    fireEvent.touchStart(panel, { touches: [{ clientX: 200, clientY: 100 }] });
    fireEvent.touchEnd(panel, { changedTouches: [{ clientX: 100, clientY: 100 }] });
    expect(onChange).toHaveBeenLastCalledWith('manage');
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

const emptyTotals = { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0 };

function seasonCount(season: string, tournament: number, league: number, friendly: number) {
  return { season, played: tournament + league + friendly, byType: { tournament, league, friendly } };
}

function setTeamRecords(options: { items?: number; seasons?: string[]; counts?: ReturnType<typeof seasonCount>[] } = {}) {
  const seasons = options.seasons ?? ['2026', '2025'];
  recordsQuery.current = {
    data: {
      pages: [{
        teamId: 'team-1', teamName: '수용 테스트팀1', teamLogoUrl: null,
        availableSeasons: seasons,
        seasonCounts: options.counts ?? seasons.map((season) => seasonCount(season, 1, 2, 3)),
        summary: { ...emptyTotals, played: 7, won: 7, byType: { league: emptyTotals, tournament: emptyTotals, friendly: emptyTotals } },
        items: Array.from({ length: options.items ?? 1 }, (_, i) => recordItem(i + 1)),
        nextCursor: null,
      }],
    },
    isPending: false, isError: false, error: null, refetch: vi.fn(), hasNextPage: false,
  };
}

function player(userId: string, nickname: string, stats: Partial<Record<'appearances' | 'goals' | 'assists' | 'yellowCards' | 'redCards', number>>) {
  return { userId, nickname, profileHref: `/users/${userId}`, appearances: 1, goals: 0, assists: 0, yellowCards: 0, redCards: 0, ...stats };
}

function setPlayers(players: unknown[], hiddenPlayerCount = 0, rest: Record<string, unknown> = { member: null, attendance: [] }) {
  playerRecordsQuery.current = {
    data: { teamId: 'team-1', players, hiddenPlayerCount, ...rest },
    isPending: false, isError: false, error: null, refetch: vi.fn(),
  };
}

function hallOfFame() {
  return screen.getByRole('region', { name: '명예의 전당' });
}

function column(name: RegExp) {
  return within(hallOfFame()).getByRole('button', { name });
}

function card(name: string) {
  return within(hallOfFame()).getByRole('article', { name });
}

function attendees(rows: [string, string, number][]) {
  return rows.map(([userId, nickname, count]) => ({ userId, nickname, profileImageUrl: null, profileHref: `/users/${userId}`, count }));
}

/** 팀원이 받는 응답 조각 — 참석 기록과 '나'. */
function member(attendance: [string, string, number][], extra: { viewerRecordHidden?: boolean; viewerAttendanceHidden?: boolean } = {}) {
  return {
    attendance: attendees(attendance),
    member: { viewerUserId: 'me', viewerRecordHidden: false, viewerAttendanceHidden: false, ...extra },
  };
}

describe('기록 탭(2026-12-19) — 필터 한 줄', () => {
  it('[팀 기록 | 선수 기록] 전환이 없고, 경기는 5개까지만 보이며 전체 보기는 팀 전적 화면으로 간다', () => {
    setTeamRecords({ items: 7 });
    setPlayers([]);
    render(<TeamRecordsTab teamId="team-1" />);

    expect(screen.queryByRole('tablist', { name: '기록 보기' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '선수 기록' })).toBeNull();
    expect(screen.getByText('상대 5')).toBeInTheDocument();
    expect(screen.queryByText('상대 6')).toBeNull();
    expect(screen.getByRole('link', { name: '팀 경기 기록 전체 보기' })).toHaveAttribute('href', '/teams/team-1/records');
    // 처음엔 기본값이라 초기화가 없다.
    expect(screen.getByRole('button', { name: /^기록 필터: 전체, 전체 시즌/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '초기화' })).toBeNull();
  });

  it('시트에서 구분·시즌을 골라 적용하면 팀 전적·명예의 전당·전체 보기가 함께 바뀌고, 초기화로 되돌린다', async () => {
    setTeamRecords({ items: 7 });
    setPlayers([]);
    recordsQuery.calls = [];
    playerRecordsQuery.calls = [];
    const user = userEvent.setup();
    render(<TeamRecordsTab teamId="team-1" />);

    await user.click(screen.getByRole('button', { name: /^기록 필터/ }));
    const sheet = screen.getByRole('dialog', { name: '기록 필터' });
    await user.click(within(sheet).getByRole('radio', { name: '리그' }));
    // 시즌은 칸을 눌러 목록을 열고 고른다.
    await user.click(within(sheet).getByRole('button', { name: /^시즌:/ }));
    await user.click(within(sheet).getByRole('radio', { name: /^2025 시즌/ }));
    // 적용하기 전에는 바뀌지 않는다.
    expect(recordsQuery.calls.at(-1)).toEqual(['team-1', undefined, undefined]);
    await user.click(within(sheet).getByRole('button', { name: '적용하기' }));

    expect(screen.queryByRole('dialog', { name: '기록 필터' })).toBeNull();
    expect(recordsQuery.calls.at(-1)).toEqual(['team-1', '2025', 'league']);
    expect(playerRecordsQuery.calls.at(-1)).toEqual(['team-1', '2025', 'league']);
    expect(screen.getByRole('button', { name: /^기록 필터: 리그, 2025 시즌/ })).toHaveTextContent('리그 · 2025 시즌');
    expect(within(hallOfFame()).getByText('리그 · 2025 시즌')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '팀 경기 기록 전체 보기' })).toHaveAttribute('href', '/teams/team-1/records?type=league&season=2025');

    await user.click(screen.getByRole('button', { name: '초기화' }));
    expect(recordsQuery.calls.at(-1)).toEqual(['team-1', undefined, undefined]);
    expect(within(hallOfFame()).getByText('통산')).toBeInTheDocument();
  });

  it('시즌 목록은 전체 시즌 + 최근 3개를 먼저 보이고 나머지는 접는다 — 줄마다 고르는 구분의 경기 수를 적는다', async () => {
    setTeamRecords({
      seasons: ['2026', '2025', '2024', '2023', '2022'],
      counts: [seasonCount('2026', 2, 8, 4), seasonCount('2025', 1, 5, 2), seasonCount('2024', 0, 3, 1), seasonCount('2023', 0, 0, 6), seasonCount('2022', 0, 0, 2)],
    });
    setPlayers([]);
    const user = userEvent.setup();
    render(<TeamRecordsTab teamId="team-1" />);
    await user.click(screen.getByRole('button', { name: /^기록 필터/ }));
    await user.click(within(screen.getByRole('dialog', { name: '기록 필터' })).getByRole('button', { name: /^시즌:/ }));
    const seasons = within(screen.getByRole('dialog', { name: '기록 필터' })).getByRole('radiogroup', { name: '시즌' });

    const names = () => within(seasons).getAllByRole('radio').map((row) => row.textContent);
    expect(names()).toEqual(['전체 시즌통산34경기✓', expect.stringMatching(/^2026 시즌.*14경기$/), '2025 시즌8경기', '2024 시즌4경기']);
    const more = within(seasons).getByRole('button', { name: '이전 시즌 2개 더 보기' });
    expect(more).toHaveAttribute('aria-expanded', 'false');

    // 구분을 바꾸면 수만 그 구분 기준으로 바뀐다(다시 조회하지 않는다).
    await user.click(within(screen.getByRole('dialog')).getByRole('radio', { name: '리그' }));
    expect(names()[0]).toBe('전체 시즌통산16경기✓');
    expect(names()[2]).toBe('2025 시즌5경기');

    await user.click(more);
    expect(names()).toHaveLength(6);
    expect(within(seasons).getByRole('button', { name: '이전 시즌 접기' })).toHaveAttribute('aria-expanded', 'true');
    // 접힌 쪽 시즌을 고르면 접기 버튼이 사라진다 — 접으면 고른 줄이 숨기 때문이다.
    await user.click(within(seasons).getByRole('radio', { name: /^2022 시즌/ }));
    // 고르면 목록이 닫히고 칸에 고른 시즌이 적힌다.
    expect(screen.queryByRole('radiogroup', { name: '시즌' })).toBeNull();
    expect(within(screen.getByRole('dialog', { name: '기록 필터' })).getByRole('button', { name: /^시즌: 2022 시즌/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '적용하기' }));

    // 다시 열면 고른 시즌이 보이도록 펼친 채로 시작한다.
    await user.click(screen.getByRole('button', { name: /^기록 필터/ }));
    await user.click(within(screen.getByRole('dialog', { name: '기록 필터' })).getByRole('button', { name: /^시즌:/ }));
    const reopened = within(screen.getByRole('dialog', { name: '기록 필터' })).getByRole('radiogroup', { name: '시즌' });
    expect(within(reopened).getByRole('radio', { name: /^2022 시즌/ })).toHaveAttribute('aria-checked', 'true');
    expect(within(reopened).getAllByRole('radio')).toHaveLength(6);
    // 접힌 쪽 시즌을 고른 동안에는 접기 버튼이 없다 — 접으면 고른 줄이 숨기 때문이다.
    expect(within(reopened).queryByRole('button', { name: /이전 시즌/ })).toBeNull();
  });

  it('팀 전적을 다시 불러오거나 실패해도 필터는 남고, 시즌 목록도 마지막으로 받은 그대로다', async () => {
    setTeamRecords();
    setPlayers([]);
    const user = userEvent.setup();
    const { rerender } = render(<TeamRecordsTab teamId="team-1" />);

    recordsQuery.current = { data: undefined, isPending: true, isError: false, error: null, refetch: vi.fn(), hasNextPage: false };
    rerender(<TeamRecordsTab teamId="team-1" />);
    expect(screen.getByLabelText('팀 기록 불러오는 중')).toHaveAttribute('aria-busy', 'true');
    await user.click(screen.getByRole('button', { name: /^기록 필터/ }));
    await user.click(within(screen.getByRole('dialog', { name: '기록 필터' })).getByRole('button', { name: /^시즌:/ }));
    const seasons = within(screen.getByRole('dialog', { name: '기록 필터' })).getByRole('radiogroup', { name: '시즌' });
    expect(within(seasons).getAllByRole('radio')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: '닫기' }));

    recordsQuery.current = { data: undefined, isPending: false, isError: true, error: new Error('x'), refetch: vi.fn(), hasNextPage: false };
    rerender(<TeamRecordsTab teamId="team-1" />);
    expect(screen.getByRole('button', { name: /다시/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^기록 필터/ })).toBeInTheDocument();
  });

  it('옛 응답처럼 시즌 경기 수가 없으면 수를 지어내지 않고 비운다', async () => {
    setTeamRecords();
    (recordsQuery.current as { data: { pages: { seasonCounts?: unknown }[] } }).data.pages[0].seasonCounts = undefined;
    setPlayers([]);
    const user = userEvent.setup();
    render(<TeamRecordsTab teamId="team-1" />);
    await user.click(screen.getByRole('button', { name: /^기록 필터/ }));
    const dialog = within(screen.getByRole('dialog', { name: '기록 필터' }));
    // 칸(닫힌 상태)에도 수를 적지 않는다.
    expect(dialog.getByRole('button', { name: /^시즌:/ })).not.toHaveTextContent(/경기/);
    await user.click(dialog.getByRole('button', { name: /^시즌:/ }));
    const seasons = within(dialog.getByRole('radiogroup', { name: '시즌' }));
    expect(seasons.queryByText(/경기$/)).toBeNull();
  });
});

describe('기록 탭 — 명예의 전당 시상대', () => {
  const rows = (name: string) => within(card(name)).getAllByRole('listitem').map((row) => row.textContent);

  it('1~3위는 단상에, 4위부터는 줄에 두고 5위 밖인 내 줄을 따로 붙인다 — 동점은 출전이 적은 선수가 위', () => {
    setTeamRecords();
    setPlayers(
      [
        player('u-1', '가람', { appearances: 6, goals: 5 }),
        player('u-2', '나래', { appearances: 5, goals: 5 }),
        player('u-3', '다온', { goals: 4 }),
        player('u-4', '라온', { goals: 3 }),
        player('u-5', '마루', { goals: 2 }),
        player('me', '나야', { goals: 1 }),
      ],
      2,
      member([]),
    );
    render(<TeamRecordsTab teamId="team-1" />);

    expect(rows('득점왕')).toEqual([
      '1위나래5골1',
      '2위가람5골2',
      '3위다온4골3',
      '4라온3골',
      '5마루2골',
      '6나야나1골',
    ]);
    expect(within(hallOfFame()).queryAllByRole('link')).toHaveLength(0);
    expect(screen.getByText('기록을 공개하지 않은 선수 2명은 순위에서 뺐어요.')).toBeInTheDocument();
    // 카드를 넘기는 손짓은 팀 상세 탭 전환에서 뺀다.
    expect(within(hallOfFame()).getByRole('region', { name: /옆으로 넘기기/ })).toHaveAttribute('data-no-tab-swipe');
  });

  it('공동 순위는 나 → 참석 많은 순으로 서고(첫 사람이 가운데), 다음 순위는 사람 수만큼 건너뛴다', () => {
    const tied = [player('u-1', '가람', { goals: 5 }), player('u-2', '나래', { goals: 5 }), player('me', '하늘', { goals: 5 }), player('u-4', '라온', { goals: 3 })];
    setTeamRecords();
    setPlayers(tied, 0, member([['u-2', '나래', 9], ['u-1', '가람', 2], ['me', '하늘', 1]]));
    const { unmount } = render(<TeamRecordsTab teamId="team-1" />);
    expect(rows('득점왕')).toEqual(['1위하늘나5골1', '1위나래5골1', '1위가람5골1', '4라온3골']);
    unmount();

    // 팀 밖에서는 '나'가 없어 참석 많은 순이다.
    setPlayers(tied, 0, { member: null, attendance: attendees([['u-2', '나래', 9], ['u-1', '가람', 2], ['me', '하늘', 1]]) });
    render(<TeamRecordsTab teamId="team-1" />);
    expect(rows('득점왕')).toEqual(['1위나래5골1', '1위가람5골1', '1위하늘5골1', '4라온3골']);
  });

  it('참석 기록은 횟수가 같으면 같은 순위다 — 구분을 고르지 않으면 안내도 없다', () => {
    setTeamRecords();
    setPlayers([], 0, member([['u-1', '가람', 7], ['u-2', '나래', 7], ['me', '나야', 3]]));
    render(<TeamRecordsTab teamId="team-1" />);

    expect(rows('참석왕')).toEqual(['1위가람7회1', '1위나래7회1', '3위나야나3회3']);
    expect(within(hallOfFame()).queryByText(/구분과 상관없이/)).toBeNull();
  });

  it('팀원이 아니어도 참석 기록이 보이고 내 줄은 없다 — 뺀 사람 수는 참석왕 전체 순위에서 알려 준다', async () => {
    setTeamRecords();
    setPlayers([player('u-1', '가람', { goals: 1 })], 0, { member: null, attendance: attendees([['u-2', '나래', 4]]), hiddenAttendeeCount: 2 });
    render(<TeamRecordsTab teamId="team-1" />);

    expect(within(card('참석왕')).getByText('나래')).toBeInTheDocument();
    expect(within(card('참석왕')).queryByText('나')).toBeNull();
    expect(within(card('득점왕')).queryByText('나')).toBeNull();
    expect(within(card('도움왕')).getByText('아직 기록이 없어요. 1도움이면 올라가요.')).toBeInTheDocument();

    await userEvent.setup().click(column(/^참석왕 전체 순위/));
    expect(within(screen.getByRole('dialog', { name: '참석왕 전체 순위' })).getByText('기록을 공개하지 않은 선수 2명은 순위에서 뺐어요.')).toBeInTheDocument();
  });

  it.each([
    [7, '참석한 팀원 7명 모두 기록을 공개하지 않았어요.'],
    [1, '참석한 팀원 1명이 기록을 공개하지 않았어요.'],
  ])('참석한 팀원 %d명이 모두 비공개면 참석왕은 기록이 없다고 말하지 않는다', (hiddenAttendeeCount, text) => {
    setTeamRecords();
    setPlayers([], 0, { member: null, attendance: [], hiddenAttendeeCount });
    render(<TeamRecordsTab teamId="team-1" />);

    expect(within(card('참석왕')).getByText(text)).toBeInTheDocument();
    expect(within(card('참석왕')).queryByText(/아직 기록이 없어요/)).toBeNull();
    expect(within(card('도움왕')).getByText('아직 기록이 없어요. 1도움이면 올라가요.')).toBeInTheDocument();
  });

  it('사진이 있으면 시상대와 전체 순위에 넣고, 없거나 불러오지 못하면 기본 프사다', async () => {
    setTeamRecords();
    setPlayers([
      { ...player('u-1', '가람', { goals: 2 }), profileImageUrl: 'https://img.example/a.jpg' },
      player('u-2', '나래', { goals: 1 }),
    ]);
    render(<TeamRecordsTab teamId="team-1" />);

    const photo = card('득점왕').querySelector('img') as HTMLImageElement;
    expect(card('득점왕').querySelectorAll('img')).toHaveLength(1);
    expect(photo).toHaveAttribute('src', 'https://img.example/a.jpg');
    fireEvent.error(photo);
    expect(card('득점왕').querySelector('img')).toBeNull();
    expect(card('득점왕').querySelectorAll('svg.lucide-user-round')).toHaveLength(2);

    await userEvent.setup().click(column(/^득점왕 전체 순위/));
    expect(screen.getByRole('dialog').querySelector('img')).toHaveAttribute('src', 'https://img.example/a.jpg');
  });

  it('기록을 공개하지 않은 내 줄은 득점·도움에서 공개를 권한다', () => {
    setTeamRecords();
    setPlayers([player('u-1', '가람', { goals: 1 })], 1, member([], { viewerRecordHidden: true, viewerAttendanceHidden: true }));
    render(<TeamRecordsTab teamId="team-1" />);

    expect(within(card('득점왕')).getByText('기록 공개하고 순위에 도전해 보세요')).toBeInTheDocument();
    // 순위에 아무도 없는 도움왕도 "아직 기록이 없어요" 대신 같은 안내를 보이고, 빈 전체 순위는 열지 않는다.
    expect(within(card('도움왕')).getByText('기록 공개하고 순위에 도전해 보세요')).toBeInTheDocument();
    expect(within(card('도움왕')).queryByText(/아직 기록이 없어요/)).toBeNull();
    expect(within(card('도움왕')).queryByRole('button')).toBeNull();
    // 참석왕도 같은 규칙이다.
    expect(within(card('참석왕')).getByText('기록 공개하고 순위에 도전해 보세요')).toBeInTheDocument();
  });

  it('카드의 전체 순위 보기는 그 상의 순위 시트를 연다 — 경고·퇴장은 보이지 않는다', async () => {
    setTeamRecords();
    setPlayers([
      player('u-1', '가람', { appearances: 9, goals: 7, assists: 3, yellowCards: 2, redCards: 1 }),
      player('u-2', '나래', { appearances: 14, goals: 0, assists: 6 }),
    ], 1);
    const user = userEvent.setup();
    render(<TeamRecordsTab teamId="team-1" />);

    await user.click(column(/^득점왕 전체 순위/));
    const sheet = screen.getByRole('dialog', { name: '득점왕 전체 순위' });
    expect(within(sheet).getByText('통산 · 2명')).toBeInTheDocument();
    const list = within(sheet).getByRole('list', { name: '득점왕 순위' });
    expect(within(list).getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      '1가람9경기 출전 · 도움 37골',
      '–나래14경기 출전 · 도움 60골',
    ]);
    expect(within(list).getByRole('link', { name: '가람' })).toHaveAttribute('href', '/users/u-1');
    expect(within(sheet).queryByText(/경고|퇴장|🟨|🟥/)).toBeNull();

    await user.click(within(sheet).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('멤버를 공개하지 않는 팀을 팀 밖에서 보면 명예의 전당 자리에 안내만 두고 선수 기록을 조회하지 않는다', () => {
    setTeamRecords();
    setPlayers([player('u-1', '가람', { goals: 3 })]);
    playerRecordsQuery.calls = [];
    render(<TeamRecordsTab teamId="team-1" hallOfFameLocked />);

    expect(within(hallOfFame()).getByText('명예의 전당은 팀원에게만 공개돼요')).toBeInTheDocument();
    expect(within(hallOfFame()).queryByRole('article')).toBeNull();
    expect(screen.queryByText('가람')).toBeNull();
    // 팀 전적은 그대로다.
    expect(screen.getByText('상대 1')).toBeInTheDocument();
    expect(playerRecordsQuery.calls).toHaveLength(0);
  });

  it('화면은 볼 수 있다고 봤는데 서버가 TEAM_MEMBERS_HIDDEN 으로 막으면 같은 안내를 보인다', () => {
    setTeamRecords();
    playerRecordsQuery.current = { data: undefined, isPending: false, isError: true, error: { code: 'TEAM_MEMBERS_HIDDEN' }, refetch: vi.fn() };
    render(<TeamRecordsTab teamId="team-1" />);

    expect(within(hallOfFame()).getByText('명예의 전당은 팀원에게만 공개돼요')).toBeInTheDocument();
    expect(within(hallOfFame()).queryByRole('button', { name: /다시/ })).toBeNull();
  });

  it('선수 기록을 불러오지 못하면 명예의 전당 자리에서 다시 시도할 수 있다', async () => {
    setTeamRecords();
    const refetch = vi.fn();
    playerRecordsQuery.current = { data: undefined, isPending: false, isError: true, error: new Error('x'), refetch };
    render(<TeamRecordsTab teamId="team-1" />);
    await userEvent.setup().click(within(hallOfFame()).getByRole('button', { name: /다시/ }));
    expect(refetch).toHaveBeenCalled();
  });
});
