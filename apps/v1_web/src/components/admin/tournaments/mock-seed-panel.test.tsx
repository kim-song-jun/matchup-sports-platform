import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MockSeedPanel, mockSeedBlockReason } from './mock-seed-panel';
const mocks = vi.hoisted(()=>({ mutate:vi.fn() }));
vi.mock('@/hooks/use-v1-api',()=>({
}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments',()=>({
  useV1MockSeedAvailability:()=>({data:{enabled:true,usableTeamCount:32,maxTeamCount:32,minPlayersPerTeam:3,rankedLeagueUsableTeamCount:20,rankedLeagueMaxTeamCount:20}}),
  useV1CreateMockTournament:()=>({mutate:mocks.mutate,isPending:false}),
}));

describe('mockSeedBlockReason — 서버가 막는 목업 조합을 미리 알려준다', () => {
  it('순위별 리그는 기존 팀 수·상태 선택을 유지하되4의 배수와결과상한을 검증한다', () => {
    expect(mockSeedBlockReason({ format: 'ranked_leagues', teamCount: 20, status: 'completed' })).toBeNull();
    expect(mockSeedBlockReason({ format: 'ranked_leagues', teamCount: 12, status: 'in_progress' })).toBeNull();
    expect(mockSeedBlockReason({ format: 'ranked_leagues', teamCount: 10 })).toContain('4의 배수');
    expect(mockSeedBlockReason({ format: 'ranked_leagues', teamCount: 24, withResults: true })).toContain('20팀');
    expect(mockSeedBlockReason({ format: 'ranked_leagues', teamCount: 20, status: 'open', withResults: true })).toContain('모집중');
    expect(mockSeedBlockReason({ format: 'ranked_leagues', teamCount: 20, status: 'in_progress', reviewReady: true })).toContain('종료');
  });
  it('정규리그+N개 토너먼트는 종료 상태로 만들 수 없다', () => {
    expect(mockSeedBlockReason({ format: 'league_knockouts', teamCount: 32, status: 'completed' })).toContain('모집중·진행중');
    expect(mockSeedBlockReason({ format: 'league_knockouts', teamCount: 32, status: 'in_progress', withResults: true })).toBeNull();
  });

  it('모집중 상태에는 경기 결과·후기 작성 가능을 함께 고를 수 없다', () => {
    expect(mockSeedBlockReason({ format: 'league', teamCount: 4, status: 'open', withResults: true })).toContain('모집중');
    expect(mockSeedBlockReason({ format: 'league', teamCount: 4, status: 'open', reviewReady: true })).toContain('모집중');
    expect(mockSeedBlockReason({ format: 'league', teamCount: 4, status: 'open' })).toBeNull();
    expect(mockSeedBlockReason({ format: 'league', teamCount: 4, status: 'in_progress', withResults: true })).toBeNull();
  });

  it('리그·조별리그+토너먼트는 결과까지 채우면 16팀까지', () => {
    expect(mockSeedBlockReason({ format: 'league', teamCount: 16, withResults: true })).toBeNull();
    expect(mockSeedBlockReason({ format: 'league', teamCount: 17, withResults: true })).toContain('16팀');
    expect(mockSeedBlockReason({ format: 'group_knockout', teamCount: 32, status: 'completed' })).toContain('16팀');
    expect(mockSeedBlockReason({ format: 'league', teamCount: 20, reviewReady: true })).toContain('16팀');
    expect(mockSeedBlockReason({ format: 'league', teamCount: 32, status: 'in_progress' })).toBeNull();
    expect(mockSeedBlockReason({ format: 'knockout', teamCount: 32, status: 'completed' })).toBeNull();
  });
});

describe('목업 패널 안내 문구',()=>{
  it('라인업 안내는 한 줄로 말하고, 팀 수 규칙은 ⓘ 를 눌러야 펼쳐진다',()=>{
    const { container } = render(<MockSeedPanel />);
    fireEvent.change(screen.getByLabelText('형식'),{target:{value:'knockout'}});

    expect(container.textContent).toContain('라인업은 「라인업까지 제출」을 켤 때만 채워요.');
    expect(container.textContent).not.toContain('운영 콘솔');
    expect(screen.getByText(/쓸 수 있는 테스트 팀/)).toHaveTextContent('쓸 수 있는 테스트 팀 32팀 · 한 대회 최대 32팀');
    expect(screen.queryByText(/실제 사용자가 섞인 팀은 쓰지 않아요/)).toBeNull();

    const info = screen.getByRole('button',{name:'자세히 보기'});
    expect(info).toHaveAttribute('aria-expanded','false');
    fireEvent.click(info);
    expect(info).toHaveAttribute('aria-expanded','true');
    expect(screen.getByText(/실제 사용자가 섞인 팀은 쓰지 않아요/)).toHaveTextContent('이 대회 설정은 선발 3명 이상이라, 멤버가 그보다 적은 팀은 라인업을 제출할 수 없어 제외돼요.');
  });
  it('단계형은 라인업 안내 대신 명단 반영 문장을 보인다',()=>{
    const { container } = render(<MockSeedPanel />);
    fireEvent.change(screen.getByLabelText('형식'),{target:{value:'staged'}});

    expect(container.textContent).toContain('단계형 대회는 참가팀을 배정하면서 경기 명단도 함께 반영해요.');
    expect(container.textContent).not.toContain('켤 때만 채워요');
  });
});

describe('목업 카테고리 선택',()=>{
  beforeEach(()=>mocks.mutate.mockReset());
  it('단계별 형식은 기본 구성 안내와 이후 편집 경로를 표시하고 선택한 팀 수로 생성한다', () => {
    render(<MockSeedPanel />);
    fireEvent.change(screen.getByLabelText('형식'), { target: { value: 'staged' } });
    expect(screen.getByRole('option', { name: '단계별 대회' })).toBeInTheDocument();
    expect(screen.getByText(/각 조 상위 2팀/)).toHaveTextContent('구성 수정');
    expect(screen.getByLabelText('라인업까지 제출')).toBeChecked();
    expect(screen.getByLabelText('라인업까지 제출')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('팀 수'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: '목업 대회 만들기' }));
    expect(mocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ format: 'staged', teamCount: 5, withResults: false, withLineups: true }), expect.any(Object));
  });
  it('단계별은 결과를 켜거나 종료를 선택하면 이유를 표시하고 생성을 막는다', () => {
    render(<MockSeedPanel />);
    fireEvent.change(screen.getByLabelText('형식'), { target: { value: 'staged' } });
    fireEvent.click(screen.getByLabelText('경기 결과까지'));
    expect(screen.getByRole('button', { name: '목업 대회 만들기' })).toBeDisabled();
    expect(screen.getByText(/결과 없이 모집중·진행중/)).toBeInTheDocument();
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(mockSeedBlockReason({ format: 'staged', status: 'completed' })).toContain('결과 없이');
    expect(mockSeedBlockReason({ format: 'staged', reviewReady: true })).toContain('결과 없이');
  });
  it('팀 수·상태를 유지하며 새 카테고리와 실제 생성 payload를 연결한다',()=>{
    render(<MockSeedPanel/>);
    fireEvent.change(screen.getByLabelText('팀 수'),{target:{value:'20'}});
    fireEvent.change(screen.getByLabelText('상태'),{target:{value:'completed'}});
    fireEvent.change(screen.getByLabelText('형식'),{target:{value:'ranked_leagues'}});
    expect(screen.getByLabelText('팀 수')).toHaveValue(20);expect(screen.getByLabelText('상태')).toHaveValue('completed');
    expect(screen.getByLabelText('라인업까지 제출')).toBeChecked();expect(screen.getByLabelText('라인업까지 제출')).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:'목업 대회 만들기'}));
    expect(mocks.mutate).toHaveBeenCalledWith(expect.objectContaining({format:'ranked_leagues',teamCount:20,status:'completed',withLineups:true}),expect.any(Object));
    fireEvent.change(screen.getByLabelText('형식'),{target:{value:'knockout'}});expect(screen.getByLabelText('팀 수')).toHaveValue(20);expect(screen.getByLabelText('라인업까지 제출')).not.toBeDisabled();
  });
  it('지원하지 않는 팀 수는 이유를 보여주고 생성 요청을 보내지 않는다',()=>{
    render(<MockSeedPanel/>);fireEvent.change(screen.getByLabelText('형식'),{target:{value:'ranked_leagues'}});fireEvent.change(screen.getByLabelText('팀 수'),{target:{value:'10'}});
    expect(screen.getByRole('button',{name:'목업 대회 만들기'})).toBeDisabled();expect(screen.getByText(/4의 배수/)).toBeInTheDocument();expect(mocks.mutate).not.toHaveBeenCalled();
  });
});

describe('목업 종목 선택', () => {
  beforeEach(() => mocks.mutate.mockReset());
  const submitted = () => {
    fireEvent.click(screen.getByRole('button', { name: '목업 대회 만들기' }));
    return mocks.mutate.mock.calls[0][0];
  };

  it('기본값은 풋살 6인이다', () => {
    render(<MockSeedPanel />);
    expect(submitted()).toMatchObject({ sport: 'futsal', lineupMaxPlayers: 6 });
  });

  it('축구를 고르면 11인이 기본이고 8인을 고를 수 있으며 순위별 결선 리그는 빠진다', () => {
    render(<MockSeedPanel />);
    fireEvent.change(screen.getByLabelText('형식'), { target: { value: 'ranked_leagues' } });
    fireEvent.change(screen.getByLabelText('종목'), { target: { value: 'soccer' } });

    expect(screen.getByLabelText('출전 인원')).toHaveValue('11');
    expect(screen.getByLabelText('형식')).toHaveValue('group_knockout');
    expect(screen.queryByRole('option', { name: '예선+순위별 결선 리그' })).toBeNull();
    fireEvent.change(screen.getByLabelText('출전 인원'), { target: { value: '8' } });
    expect(submitted()).toMatchObject({ sport: 'soccer', lineupMaxPlayers: 8 });
  });
});
