import { renderToStaticMarkup } from 'react-dom/server';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { StagePublicView } from './stage-public-view';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { rankedLeagueStagePlan } from '@/lib/stage-plan';
import type { V1TournamentDetail } from '@/types/api';
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); });
describe('공개 단계별 순위 범위', () => {
  it('본선 순위 링크는 첫 HTML부터 본선 순위 탭을 선택한다', () => {
    const tournament = { stagePlan: rankedLeagueStagePlan(), groups: [], fixtures: [] } as unknown as V1TournamentDetail;
    const html = renderToStaticMarkup(<StagePublicView tournament={tournament} mode="bracket"
      initialSearch={new URLSearchParams('stage=main&tab=standings')} />);
    const root = document.createElement('div');
    root.innerHTML = html;
    expect(within(root).getByRole('button', { name: '본선' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(root).getByRole('tab', { name: '순위 · 대진표' })).toHaveAttribute('aria-selected', 'true');
  });
  it('혼합 단계에서는 토너먼트 편성을 선택할 때만 일정 라운드를 고를 수 있다', () => {
    const plan = rankedLeagueStagePlan();
    plan.stages[0].pools[0].format = 'knockout';
    const tournament = { stagePlan: plan, groups: [], fixtures: [] } as unknown as V1TournamentDetail;
    render(<StagePublicView tournament={tournament} mode="bracket" />);
    expect(screen.queryByLabelText('경기 라운드')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'A조' }));
    expect(screen.getByLabelText('경기 라운드')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'B조' }));
    expect(screen.queryByLabelText('경기 라운드')).not.toBeInTheDocument();
  });
  it('내 조를 먼저 보여주고 내 팀과 경기 상태 필터를 편성 안에서 조합한다', () => {
    const group = (id: string, n: number) => ({
      id, poolKey: `pre-${n}`, stageKey: 'preliminary', phase: 'group', standings: [],
      groupTeams: [{ teamId: id, registrationId: id, teamName: id }],
    });
    const fixture = (id: string, groupId: string, liveStatus: string, scheduledAt: string | null) => ({
      id, displayTitle: id, groupId, round: liveStatus === 'ended' ? 'league_r3' : 'league_r1', fixtureNumber: 1, liveStatus, scheduledAt,
      homeTeamId: groupId, homeRegistrationId: groupId, homeTeamName: groupId, awayTeamName: '상대팀',
    });
    const at = '2026-12-04T09:00:00Z';
    const tournament = { id: 't', stagePlan: rankedLeagueStagePlan(), groups: [group('other', 0), group('mine', 1)],
      fixtures: [fixture('live-game', 'mine', 'live', at), fixture('upcoming-game', 'mine', 'scheduled', at),
        fixture('undated-game', 'mine', 'scheduled', null),
        fixture('ended-game', 'other', 'ended', '2026-12-04T08:00:00Z'),
        { ...fixture('same-time-game', 'other', 'ended', at), fixtureNumber: 2 }] } as unknown as V1TournamentDetail;
    const entries = new Map(tournament.fixtures.map(f => [f.id, {
      fixtureId: f.id, displayTitle: f.displayTitle, round: f.round, fixtureNumber: f.fixtureNumber, legNumber: 1,
      groupId: f.groupId, groupName: null, scheduledAt: f.scheduledAt, venue: null, fieldId: null, fieldName: null,
      home: f.homeRegistrationId ? { registrationId: f.homeRegistrationId, teamId: f.homeTeamId, teamName: f.homeTeamName } : null,
      away: null, homeSlotLabel: null, awaySlotLabel: null, visibilityMode: 'live', status: f.liveStatus,
      resultState: 'pending', scoreStatus: 'live', score: { home: 2, away: 1, penalties: null },
      clock: { periodNumber: 1, elapsedMs: 138890, isPaused: false }, periodCount: 2, periodBreak: null,
      scorers: [], cards: [], outcome: null, hasVideo: true,
    } satisfies PublicScheduleEntry]));
    window.history.replaceState(null, '', '/?round=league_r1');
    const { rerender } = render(<StagePublicView tournament={tournament} loadingMore mode="bracket" scheduleEntries={entries} myTeamIds={new Set(['mine'])} />);
    expect(screen.queryByLabelText('경기 라운드')).not.toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: '편성 선택' })).getAllByRole('button')[1]).toHaveTextContent('B조');
    expect(screen.getByText('나머지 경기 일정을 불러오는 중이에요.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '시간 미정 경기' })).toHaveTextContent('B조');
    rerender(<StagePublicView tournament={tournament} mode="bracket" scheduleEntries={entries} myTeamIds={new Set(['mine'])} />);
    expect(screen.getByRole('status', { name: /진행 중.*2:18/ })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: '진행 중인 경기' })).getByText('2 : 1')).toBeInTheDocument();
    expect(screen.getAllByText('live-game')).toHaveLength(1);
    expect(screen.getByRole('region', { name: '진행 중인 경기' })).toHaveTextContent('live-game');
    expect(screen.getByRole('region', { name: '시간 미정 경기' })).toHaveTextContent('undated-game');
    expect(screen.queryByText('시간이 정해진 경기')).not.toBeInTheDocument();
    expect(screen.queryByText('시간 미정 경기')).not.toBeInTheDocument();
    expect(screen.getByText('다음 경기').closest('a')).toHaveTextContent('upcoming-game');
    expect(within(screen.getByRole('region', { name: '시간이 정해진 경기' })).getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      '/tournaments/t/matches/ended-game',
      '/tournaments/t/matches/upcoming-game',
      '/tournaments/t/matches/same-time-game',
    ]);
    fireEvent.click(screen.getByRole('button', { name: '예정만' }));
    expect(screen.queryByText('ended-game')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: '내 팀만' }));
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    fireEvent.change(screen.getByLabelText('참가팀'), { target: { value: 'other' } });
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByText('live-game')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '전체 보기' }));
    expect(screen.getByText('ended-game')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '순위 · 대진표' }));
    const table = screen.getByRole('table', { name: '예선 B조 순위표' });
    expect(table).toHaveTextContent('우리 팀');
    fireEvent.click(within(table).getByRole('button', { name: /mine/ }));
    expect(within(table).getAllByText('상대팀')).toHaveLength(3);
    cleanup();
    window.history.replaceState(null, '', '/');
    render(<StagePublicView tournament={tournament} mode="results" scheduleEntries={entries} />);
    expect(screen.getByText('ended-game').closest('a')).toHaveTextContent('2 : 1');
  });
  it('결과 화면은 편성마다 경기를 시작 시간순, 같은 시각은 경기 번호순, 시간 미정은 끝에 보여준다', () => {
    const fixture = (id: string, groupId: string, fixtureNumber: number, scheduledAt: string | null) => ({
      id, displayTitle: id, groupId, fixtureNumber, scheduledAt, round: 'league_r1', liveStatus: 'ended', homeTeamName: '홈', awayTeamName: '원정',
    });
    const at = (hour: string) => `2026-12-04T${hour}:00:00Z`;
    const tournament = { id: 't', status: 'in_progress', stagePlan: rankedLeagueStagePlan(),
      groups: [0, 1].map(n => ({ id: `g${n}`, poolKey: `pre-${n}`, stageKey: 'preliminary', phase: 'group', groupTeams: [], standings: [] })),
      fixtures: [fixture('a-late', 'g0', 1, at('12')), fixture('a-undated', 'g0', 2, null), fixture('b-late', 'g1', 3, at('11')),
        fixture('a-tie', 'g0', 9, at('09')), fixture('a-early', 'g0', 8, at('09')), fixture('b-early', 'g1', 4, at('08'))] } as unknown as V1TournamentDetail;
    const entries = new Map(tournament.fixtures.map(f => [f.id, {
      fixtureId: f.id, displayTitle: f.displayTitle, round: f.round, fixtureNumber: f.fixtureNumber, legNumber: 1,
      groupId: f.groupId, groupName: null, scheduledAt: f.scheduledAt, venue: null, fieldId: null, fieldName: null,
      home: null, away: null, homeSlotLabel: null, awaySlotLabel: null, visibilityMode: 'live', status: f.liveStatus,
      resultState: 'official', scoreStatus: 'official', score: { home: 2, away: 1, penalties: null },
      clock: null, periodCount: 2, periodBreak: null, scorers: [], cards: [], outcome: null, hasVideo: false,
    } satisfies PublicScheduleEntry]));

    render(<StagePublicView tournament={tournament} mode="results" scheduleEntries={entries} />);

    expect(screen.getAllByRole('link').map(link => link.getAttribute('href')).filter(href => href?.includes('/matches/')))
      .toEqual(['a-early', 'a-tie', 'a-late', 'a-undated', 'b-early', 'b-late'].map(id => `/tournaments/t/matches/${id}`));
  });
  it('경기 전 임시 순번에는 진출을 표시하지 않고 본선 확정 명단에 있는 팀만 표시한다', () => {
    const registration = { registrationId: 'a', teamName: '참가팀' };
    const groups = [
      { id: 'a', poolKey: 'pre-0', stageKey: 'preliminary', phase: 'group', groupTeams: [registration], standings: [] },
      { id: 'b', poolKey: 'main-0', stageKey: 'main', phase: 'group', groupTeams: [registration], standings: [] },
    ];
    const view = (complete: boolean, assigned: boolean, stale = false) => <StagePublicView tournament={{
      stagePlan: rankedLeagueStagePlan(), groups, fixtures: [],
      stageProgress: [{ poolKey: 'pre-0', complete }, { poolKey: 'main-0', assigned, stale }],
    } as unknown as V1TournamentDetail} />;
    const { rerender } = render(view(false, false));
    expect(screen.queryByText(/진출$/)).not.toBeInTheDocument();
    rerender(view(true, false));
    expect(screen.queryByText(/진출$/)).not.toBeInTheDocument();
    rerender(view(true, true));
    expect(screen.getByText('1위 리그 진출')).toHaveClass('tm-final-color-0');
    fireEvent.click(screen.getByRole('button', { name: '본선' }));
    expect(screen.getByRole('button', { name: '1위 리그' }).firstElementChild).toHaveClass('tm-final-color-0');
    expect(screen.getByRole('button', { name: '2위 리그' }).firstElementChild).toHaveClass('tm-final-color-1');
    fireEvent.click(screen.getByRole('button', { name: '예선' }));
    rerender(view(true, true, true));
    expect(screen.queryByText(/진출$/)).not.toBeInTheDocument();
  });
  it('완료 대회의 결과는 마지막 본선을 먼저 표시한다', () => {
    const plan = rankedLeagueStagePlan();
    const group = (id: string, poolKey: string, stageKey: string, points: number) => ({ id, poolKey, stageKey, name: id, phase: 'group', groupTeams: [], standings: [{ registrationId: id, teamId: null, teamName: id, position: 1, points, wins: points / 3, draws: 0, losses: 0, goalsFor: 1, goalsAgainst: 0 }] });
    window.history.replaceState(null, '', '/');
    render(<StagePublicView tournament={{ id: 't', status: 'completed', stagePlan: plan, groups: [group('pre', 'pre-0', 'preliminary', 9), group('main', 'main-0', 'main', 12)], fixtures: [] } as unknown as V1TournamentDetail} />);
    expect(screen.getByRole('table', { name: '본선 1위 리그 순위표' })).toHaveTextContent('12');
    expect(screen.queryByRole('table', { name: '예선 A조 순위표' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '예선' }));
    expect(screen.getByRole('table', { name: '예선 A조 순위표' })).toHaveTextContent('9');
    expect(new URLSearchParams(window.location.search).get('stage')).toBe('preliminary');
    window.history.replaceState(null, '', '/');
  });
  it('예선과 본선을 선택해 별도 순위를 보여주며 성적을 합치지 않는다', () => {
    const plan = rankedLeagueStagePlan();
    const group = (id: string, poolKey: string, stageKey: string, points: number) => ({ id, poolKey, stageKey, name: id, phase: 'group', groupTeams: [], standings: [{ registrationId: 'same-team', teamId: null, teamName: '동일팀', position: 1, points, wins: points / 3, draws: 0, losses: 0, goalsFor: 1, goalsAgainst: 0 }] });
    render(<StagePublicView tournament={{ id: 't', stagePlan: plan, groups: [group('pre', 'pre-0', 'preliminary', 9), group('main', 'main-0', 'main', 0)], fixtures: [], tieBreakOrder: [] } as unknown as V1TournamentDetail} />);
    expect(screen.getByRole('table', { name: '예선 A조 순위표' })).toHaveTextContent('9');
    expect(screen.queryByRole('table', { name: '본선 1위 리그 순위표' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '본선' }));
    expect(screen.getByRole('table', { name: '본선 1위 리그 순위표' })).toHaveTextContent('0');
    expect(screen.queryByRole('table', { name: '예선 A조 순위표' })).not.toBeInTheDocument();
  });
  it('대회·단계별 동점 순서가 있어도 각 단계 순위표에 규정 문구를 반복하지 않는다', () => {
    const plan = rankedLeagueStagePlan();
    const group = (id: string, poolKey: string, stageKey: string) => ({ id, poolKey, stageKey, name: id, phase: 'group', groupTeams: [], standings: [{ registrationId: 'a', teamId: null, teamName: '동일팀', position: 1, points: 3, wins: 1, draws: 0, losses: 0, goalsFor: 1, goalsAgainst: 0 }] });
    const tournamentOrder = ['points', 'head_to_head', 'goal_difference', 'goals_for', 'fair_play', 'fewest_goals_against', 'seeded_draw'];
    render(<StagePublicView tournament={{
      id: 't', stagePlan: plan, groups: [group('pre', 'pre-0', 'preliminary'), group('main', 'main-0', 'main')], fixtures: [],
      tieBreakOrder: tournamentOrder,
      stageTieBreakOrders: { main: ['points', 'goals_for', 'goal_difference', 'fewest_goals_against', 'head_to_head', 'fair_play', 'seeded_draw'] },
    } as unknown as V1TournamentDetail} />);
    expect(screen.getByRole('table', { name: '예선 A조 순위표' })).toHaveTextContent('동일팀');
    expect(screen.queryByText(/규정이에요|동점이면/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '본선' }));
    expect(screen.getByRole('table', { name: '본선 1위 리그 순위표' })).toHaveTextContent('동일팀');
    expect(screen.queryByText(/규정이에요|동점이면/)).not.toBeInTheDocument();
  });
});
