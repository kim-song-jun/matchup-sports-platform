import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useV1AdminBracket,
  useV1AdminTournamentPlayerRecords,
  useV1AdminTournamentPlayers,
} from '@/hooks/admin/use-v1-admin-tournaments';
import {
  TournamentStatisticsTab,
  buildTournamentStatisticsCsv,
  buildTournamentStatisticsSummary,
  buildTournamentStatistics,
} from './tournament-statistics-tab';

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AdminBracket: vi.fn(),
  useV1AdminTournamentPlayers: vi.fn(),
  useV1AdminTournamentPlayerRecords: vi.fn(),
}));
const retry = vi.fn();
const bracket = {
  groups: [{ id: 'final', phase: 'final' }, { id: 'third', phase: 'third_place' }],
  fixtures: [
    { id: 'f1', groupId: 'final', round: '결승', homeRegistrationId: 'a', awayRegistrationId: 'b', homeTeamName: '한강 FC', awayTeamName: '성수 FC', result: { homeScore: 1, awayScore: 0, outcomeReason: 'NORMAL', goals: [{ team: 'home', playerName: '결승 선수', playerUserId: 'u1' }] } },
    { id: 'f2', groupId: 'third', round: '3위', homeRegistrationId: 'c', awayRegistrationId: 'd', homeTeamName: '마포 FC', awayTeamName: '강남 FC', result: { homeScore: 2, awayScore: 0, outcomeReason: 'NORMAL', goals: [{ team: 'home', playerName: '3위전 선수', playerUserId: 'u2' }] } },
  ],
};
const section = (title: string) => within(screen.getByRole('heading', { name: title }).closest('section')!);
function roster(state: object) {
  vi.mocked(useV1AdminTournamentPlayers).mockReturnValue(state as ReturnType<typeof useV1AdminTournamentPlayers>);
}
function records(state: object) {
  vi.mocked(useV1AdminTournamentPlayerRecords).mockReturnValue(state as ReturnType<typeof useV1AdminTournamentPlayerRecords>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useV1AdminBracket).mockReturnValue({ data: bracket, isPending: false, isError: false } as unknown as ReturnType<typeof useV1AdminBracket>);
  roster({ data: { players: [
    { goalkeeper: true, removedAt: null, realName: '김수문', nickname: '수문장' },
    { goalkeeper: true, removedAt: null, realName: '이수문', nickname: '철벽' },
    { goalkeeper: true, removedAt: '2026-10-01', realName: '제외 선수', nickname: '제외' },
    { goalkeeper: false, removedAt: null, realName: '필드 선수', nickname: '필드' },
  ] }, isPending: false, isError: false, refetch: retry });
  records({
    data: {
      tournamentId: 't1',
      goals: [],
      assists: [
        { userId: 'u10', name: '박도움', teamName: '마포 FC', goals: 0, assists: 3 },
        { userId: 'u11', name: '최패스', teamName: '한강 FC', goals: 0, assists: 3 },
      ],
    },
    isPending: false,
    isError: false,
    refetch: retry,
  });
});

describe('어드민 대회 통계 추가 기록', () => {
  it('기존 세 표를 유지하고 경기별 득점자와 최소 실점 1위 팀의 GK만 자동 조회하고 공동 1위는 눌러서 연다', () => {
    render(<TournamentStatisticsTab tournamentId="t1" />);
    expect(section('득점자 TOP 10').getByText('결승 선수')).toBeInTheDocument();
    expect(section('득점자 TOP 10').getByText('3위전 선수')).toBeInTheDocument();
    expect(section('최다 득점 팀').getByText('마포 FC')).toBeInTheDocument();
    expect(section('결승전 득점자').getByText('결승 선수')).toBeInTheDocument();
    expect(section('결승전 득점자').queryByText('3위전 선수')).not.toBeInTheDocument();
    expect(section('3·4위전 득점자').getByText('3위전 선수')).toBeInTheDocument();
    const rows = section('최소 실점 팀').getAllByRole('row');
    const firstRow = rows.find((row) => within(row).queryByText('마포 FC'))!;
    expect(within(firstRow).getByText('등록 GK: 김수문 (수문장), 이수문 (철벽)')).toBeInTheDocument();
    const tiedRow = rows.find((row) => within(row).queryByText('한강 FC'))!;
    expect(within(tiedRow).queryByText(/등록 GK:/)).not.toBeInTheDocument();
    expect(vi.mocked(useV1AdminTournamentPlayers).mock.calls.map(([id]) => id)).toEqual(['c']);

    fireEvent.click(within(tiedRow).getByRole('button', { name: '등록 GK 보기' }));
    expect(within(tiedRow).getByText('등록 GK: 김수문 (수문장), 이수문 (철벽)')).toBeInTheDocument();
    expect(new Set(vi.mocked(useV1AdminTournamentPlayers).mock.calls.map(([id]) => id))).toEqual(new Set(['c', 'a']));

    const loser = rows.find((row) => within(row).queryByText('성수 FC'))!;
    expect(within(loser).queryByText(/등록 GK:/)).not.toBeInTheDocument();
    expect(within(loser).queryByRole('button', { name: '등록 GK 보기' })).not.toBeInTheDocument();
    expect(screen.queryByText(/제외 선수|필드 선수/)).not.toBeInTheDocument();
  });

  it('표 제목이 말하는 것은 되풀이하지 않고, 순서 규칙과 빼는 기록만 한 줄로 말한다', () => {
    const { container } = render(<TournamentStatisticsTab tournamentId="t1" />);
    expect(section('최소 실점 팀').getByText('실점이 적은 순, 같으면 경기 수가 많은 팀이 앞서요. 팀 기록이라 GK 개인 기록은 아니에요.')).toBeInTheDocument();
    expect(section('결승전 득점자').getByText('자책골·승부차기는 빼요.')).toBeInTheDocument();
    expect(section('3·4위전 득점자').getByText('자책골·승부차기는 빼요.')).toBeInTheDocument();
    expect(container.textContent).not.toContain('누적 득점이 많은 순서예요');
    expect(container.textContent).not.toContain('득점자를 모두 표시해요');
  });

  it('GK 조회 실패는 오류와 재시도를 제공하고 득점자 표는 유지한다', () => {
    roster({ isPending: false, isError: true, error: new Error('명단 조회 실패'), refetch: retry });
    render(<TournamentStatisticsTab tournamentId="t1" />);
    expect(screen.getAllByText('명단 조회 실패')).toHaveLength(1);
    expect(screen.queryByText(/등록된 GK가 없어요/)).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'GK 다시 시도' })[0]);
    expect(retry).toHaveBeenCalledOnce();
    expect(section('결승전 득점자').getByText('결승 선수')).toBeInTheDocument();
  });

  it('등록 GK가 없는 팀은 명확하게 표시한다', () => {
    roster({ data: { players: [] }, isPending: false, isError: false });
    render(<TournamentStatisticsTab tournamentId="t1" />);
    expect(screen.getAllByText('등록 GK: 등록된 GK가 없어요.')).toHaveLength(1);
  });

  it('동점 순위는 공동 1위로 표시하고 어시스트 TOP 10과 진행률·시상 이동 버튼을 노출한다', () => {
    render(<TournamentStatisticsTab tournamentId="t1" />);

    expect(screen.getAllByText('2 / 2경기 확정').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: '시상 탭에서 어워드 등록' })).toHaveAttribute(
      'href',
      '/admin/tournaments/t1/awards',
    );

    const scorers = section('득점자 TOP 10');
    expect(scorers.getAllByText('공동 1위')).toHaveLength(2);

    const assists = section('어시스트 TOP 10');
    expect(assists.getByText('박도움')).toBeInTheDocument();
    expect(assists.getByText('최패스')).toBeInTheDocument();
    expect(assists.getAllByText('공동 1위')).toHaveLength(2);
    expect(assists.getAllByText('3도움')).toHaveLength(2);
  });

  it('확정 경기가 0건이면 빈 카드 여러 개 대신 대진·운영 보드 CTA 가 있는 단일 빈 상태를 보여준다', () => {
    vi.mocked(useV1AdminBracket).mockReturnValue({
      data: { groups: [], fixtures: [{ ...bracket.fixtures[0], result: null }] },
      isPending: false,
      isError: false,
    } as unknown as ReturnType<typeof useV1AdminBracket>);

    render(<TournamentStatisticsTab tournamentId="t1" />);

    expect(screen.getByText('아직 확정된 경기 결과가 없어요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '대진 보기' })).toHaveAttribute('href', '/admin/tournaments/t1/bracket');
    expect(screen.getByRole('link', { name: '운영 보드' })).toHaveAttribute('href', '/admin/live/t1/operations');
    expect(screen.queryByRole('heading', { name: '최다 득점 팀' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CSV 내보내기' })).toBeDisabled();
  });

  it('7팀 이상이면 공격·수비 비교 차트에 득점 상위 6팀과 전체 팀 보기 토글을 제공한다', () => {
    const manyFixtures = Array.from({ length: 4 }, (_, index) => ({
      id: `fx-${index}`,
      groupId: null,
      round: 'group',
      homeRegistrationId: `h-${index}`,
      awayRegistrationId: `a-${index}`,
      homeTeamName: `홈팀 ${index + 1}`,
      awayTeamName: `원정팀 ${index + 1}`,
      result: { homeScore: 5 - index, awayScore: 1, outcomeReason: 'NORMAL', goals: [] },
    }));
    vi.mocked(useV1AdminBracket).mockReturnValue({
      data: { groups: [], fixtures: manyFixtures },
      isPending: false,
      isError: false,
    } as unknown as ReturnType<typeof useV1AdminBracket>);

    render(<TournamentStatisticsTab tournamentId="t1" />);

    const comparison = section('팀별 공격 · 수비 비교');
    expect(comparison.getByText('득점 상위 6팀')).toBeInTheDocument();
    const toggle = comparison.getByRole('button', { name: '전체 팀 보기' });
    fireEvent.click(toggle);
    expect(comparison.getByText('전체 8팀')).toBeInTheDocument();
    expect(comparison.getByRole('button', { name: '상위 6팀 보기' })).toBeInTheDocument();
  });

  it('결과 요약 복사와 CSV 내보내기 생성기가 득점·어시스트·확정 진행률을 포함한다', () => {
    const stats = buildTournamentStatistics(bracket.fixtures as never);
    const assists = [{ userId: 'u10', name: '박도움', teamName: '마포 FC', goals: 0, assists: 3 }];
    const summary = buildTournamentStatisticsSummary(stats, assists, { confirmed: 2, total: 2 });
    expect(summary).toContain('2 / 2경기 확정');
    expect(summary).toContain('박도움 (마포 FC · 3도움)');

    const csv = buildTournamentStatisticsCsv(stats, assists, { confirmed: 2, total: 2 });
    expect(csv).toContain('"어시스트 TOP 10"');
    expect(csv).toContain('"박도움"');
    expect(csv).toContain('"공동 1위"');
  });

  it('결과 요약 복사 버튼을 누르면 클립보드에 요약 텍스트를 복사한다', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<TournamentStatisticsTab tournamentId="t1" />);

    fireEvent.click(screen.getByRole('button', { name: '결과 요약 복사' }));
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('2 / 2경기 확정')));
  });
});
