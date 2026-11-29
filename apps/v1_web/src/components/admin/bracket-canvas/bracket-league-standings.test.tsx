import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { LeagueStandingsGroup } from '@/lib/bracket-league-standings-model';
import { BracketLeagueStandings } from './bracket-league-standings';

const row = (registrationId: string, teamName: string, rank: number, extra: Partial<LeagueStandingsGroup['rows'][number]> = {}) => ({
  registrationId, teamName, rank, played: 0, wins: 0, draws: 0, losses: 0, goalDifference: 0, points: 0, ...extra,
});
const groups: LeagueStandingsGroup[] = [
  { groupId: 'gA', name: 'A조', rows: [row('r1', '송파 유나이티드', 1, { played: 2, wins: 2, goalDifference: 3, points: 6 }), row('r2', '마포 레인저스', 2, { played: 2, losses: 2, goalDifference: -3 })] },
  { groupId: 'gB', name: 'B조', rows: [row('r4', '알파 6인 8팀', 1, { played: 1, wins: 1, goalDifference: 1, points: 3 })] },
];

describe('BracketLeagueStandings', () => {
  it('조마다 표를 따로 그리고 열 머리글 8개를 scope=col 로 둔다', () => {
    render(<BracketLeagueStandings groups={groups} />);
    const table = screen.getByRole('table', { name: 'A조 순위표' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['순위', '팀', '경기', '승', '무', '패', '득실', '승점']);
    expect(screen.getByRole('table', { name: 'B조 순위표' })).toBeInTheDocument();
  });

  it('행은 순위·팀·경기·승·무·패·득실·승점 순이고 득실에는 부호가 붙는다', () => {
    render(<BracketLeagueStandings groups={groups} />);
    const rows = within(screen.getByRole('table', { name: 'A조 순위표' })).getAllByRole('row').slice(1);
    expect(within(rows[0]).getAllByRole('cell').map((c) => c.textContent)).toEqual(['송파 유나이티드', '2', '2', '0', '0', '+3', '6']);
    expect(within(rows[1]).getAllByRole('cell').map((c) => c.textContent)).toEqual(['마포 레인저스', '2', '0', '0', '2', '-3', '0']);
  });

  it('각 행의 순위 칸이 행 머리글이다', () => {
    render(<BracketLeagueStandings groups={groups} />);
    const rows = within(screen.getByRole('table', { name: 'A조 순위표' })).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual(['1', '2']);
  });

  it('다른 조 팀이 섞이지 않는다', () => {
    render(<BracketLeagueStandings groups={groups} />);
    expect(within(screen.getByRole('table', { name: 'B조 순위표' })).queryByText('송파 유나이티드')).not.toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'B조 순위표' })).getByText('알파 6인 8팀')).toBeInTheDocument();
  });

  it('동률 팀 행에만 동률 배지를 붙이고 이름은 그대로 읽힌다', () => {
    const tiedGroups: LeagueStandingsGroup[] = [{ groupId: 'gA', name: 'A조', rows: [
      row('r1', '송파 유나이티드', 1), row('r2', '마포 레인저스', 2, { tied: true }), row('r3', '강동 FC', 3, { tied: true }), row('r4', '노원 시티', 4),
    ] }];
    render(<BracketLeagueStandings groups={tiedGroups} />);
    const rows = within(screen.getByRole('table', { name: 'A조 순위표' })).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).queryByText('동률') !== null)).toEqual([false, true, true, false]);
    expect(within(rows[1]).getByText('마포 레인저스')).toBeInTheDocument();
  });

  it('동률 배지는 팀 이름 줄 아래 따로 놓여 좁은 폭에서도 이름이 배지에 밀려 잘리지 않는다', () => {
    render(<BracketLeagueStandings groups={[{ groupId: 'gA', name: 'A조', rows: [row('r1', '마포 레인저스', 1, { tied: true })] }]} />);
    const cell = within(screen.getByRole('table', { name: 'A조 순위표' })).getByText('마포 레인저스').parentElement!;
    expect(cell).toHaveClass('flex-col');
    expect(cell).toContainElement(screen.getByText('동률'));
  });

  it('사유로 정하기 전의 완전 동률 팀은 순위 칸에 순번 대신 「동률」이 보인다', () => {
    render(<BracketLeagueStandings groups={[{ groupId: 'gE', name: 'E조', rows: [
      row('e1', 'QC1106 리허설 17팀', 1), row('e2', 'QC1106 리허설 20팀', 2, { rankUndecided: true }), row('e3', 'QC1106 리허설 19팀', 3, { rankUndecided: true }), row('e4', 'QC1106 리허설 18팀', 4),
    ] }]} />);
    const rows = within(screen.getByRole('table', { name: 'E조 순위표' })).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual(['1', '동률', '동률', '4']);
    expect(within(rows[1]).getByRole('cell', { name: 'QC1106 리허설 20팀' })).toBeInTheDocument();
  });
});
