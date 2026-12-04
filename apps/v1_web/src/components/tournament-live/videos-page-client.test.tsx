import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VideosPageClient } from './videos-page-client';
import type { TournamentVideoFixture } from '@/hooks/use-v1-fixture-videos';

const mocks = vi.hoisted(() => ({
  useTournamentOpsRole: vi.fn(),
  createLinkMutate: vi.fn(),
  uploadMutate: vi.fn(),
  deleteMutate: vi.fn(),
  videosResult: vi.fn(),
}));

vi.mock('@/components/tournament-ops/role-context', () => ({
  useTournamentOpsRole: () => mocks.useTournamentOpsRole(),
}));

// 머리말 eyebrow 가 대회명을 쓴다 — 이 테스트의 관심사는 영상 목록·등록이지 대회 조회가
// 아니므로 QueryClient 를 세우는 대신 훅만 목한다.
vi.mock('@/hooks/use-v1-api', () => ({
  useV1Tournament: () => ({ data: { title: '테스트 대회' } }),
}));

vi.mock('@/hooks/use-v1-fixture-videos', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-fixture-videos')>();
  return {
    ...actual,
    useTournamentFixtureVideos: () => mocks.videosResult(),
    // 등록 폼(FixtureVideoAddForm 공용화)은 Promise 계약(mutateAsync)을 쓴다 — 삭제는
    // 화면(handleDelete)이 여전히 mutate 콜백 계약이라 그대로 둔다.
    useCreateFixtureVideoLink: () => ({ mutateAsync: mocks.createLinkMutate, isPending: false }),
    useUploadFixtureVideo: () => ({ mutateAsync: mocks.uploadMutate, isPending: false }),
    useDeleteFixtureVideo: () => ({ mutate: mocks.deleteMutate, isPending: false }),
  };
});

const FIXTURE: TournamentVideoFixture = {
  fixtureId: 'fixture-1',
  round: 'final',
  fixtureNumber: 1,
  legNumber: 1,
  scheduledAt: '2026-08-20T10:00:00.000Z',
  status: 'completed',
  homeTeamName: '서울FC',
  awayTeamName: '부산FC',
  videos: [
    {
      id: 'video-1',
      title: '결승골',
      url: 'https://youtu.be/abcdefghijk',
      sortOrder: 0,
      source: 'external',
      createdAt: '2026-08-20T12:00:00.000Z',
    },
    {
      id: 'video-2',
      title: null,
      url: '/uploads/2026/08/clip.mp4',
      sortOrder: 1,
      source: 'upload',
      createdAt: '2026-08-20T12:05:00.000Z',
    },
  ],
};

function setVideos(items: TournamentVideoFixture[]) {
  mocks.videosResult.mockReturnValue({
    isPending: false,
    isError: false,
    data: { items },
    error: null,
    refetch: vi.fn(),
  });
}

describe('VideosPageClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useTournamentOpsRole.mockReturnValue('TOURNAMENT_DIRECTOR');
    // mutateAsync 계약 — resolve 하지 않으면 폼의 .then() 성공 경로가 영영 안 탄다.
    mocks.createLinkMutate.mockResolvedValue({});
    mocks.uploadMutate.mockResolvedValue({});
    setVideos([FIXTURE]);
  });

  it('등록된 영상을 출처와 함께 보여준다 — 아이콘만으로 구분하지 않는다', () => {
    render(<VideosPageClient tournamentId="t-1" />);

    expect(screen.getByText(/결승 · 1번 경기 · 서울FC vs 부산FC/)).toBeInTheDocument();
    expect(screen.getByText('결승골')).toBeInTheDocument();
    // 출처는 아이콘 옆 문구로도 드러나야 한다(색·아이콘만으로 구분 금지).
    const externalLink = screen.getByRole('link', { name: 'https://youtu.be/abcdefghijk' });
    expect(externalLink).toHaveAttribute('target', '_blank');
    expect(externalLink).toHaveAttribute('rel', 'noopener noreferrer');
    expect(externalLink.closest('span')).toHaveTextContent(/^외부 링크 · https:\/\/youtu\.be\/abcdefghijk$/);
    expect(screen.getByText(/^업로드한 파일 · \/uploads\/2026\/08\/clip\.mp4$/)).toBeInTheDocument();
    // 제목이 없는 영상은 순번으로 대체된다.
    expect(screen.getByText('경기 영상 2')).toBeInTheDocument();
  });

  // 같은 경기는 어디서나 같은 이름이다(2026-10-02 확정) — 조 경기는 조 이름과 라운드, 결선은 저장한 조 이름.
  it('조 경기는 조와 라운드, 결선은 저장한 조 이름을 쓴다', () => {
    setVideos([
      { ...FIXTURE, fixtureId: 'fixture-g', round: 'league_r2', fixtureNumber: 3, groupName: 'A조', videos: [] },
      { ...FIXTURE, fixtureId: 'fixture-k', round: 'semi', fixtureNumber: 9, groupName: '본선', videos: [] },
    ]);

    render(<VideosPageClient tournamentId="t-1" />);

    expect(screen.getByText('A조 2라운드 · 3번 경기 · 서울FC vs 부산FC')).toBeInTheDocument();
    expect(screen.getByText('본선 · 9번 경기 · 서울FC vs 부산FC')).toBeInTheDocument();
  });

  // 단계 생성기가 저장하는 조 이름은 "1-1 · 예선 · A조" 꼴이다 — 줄마다 되풀이되는 번호·단계 이름·「조별리그」는 뗀다.
  it('단계 번호·이름이 붙은 조 이름도 조와 라운드만 남긴다', () => {
    setVideos([
      { ...FIXTURE, fixtureId: 'fixture-s', round: 'league_r1', fixtureNumber: 1, groupName: '1-1 · 예선 · A조', videos: [] },
    ]);

    render(<VideosPageClient tournamentId="t-1" />);

    expect(screen.getByText('A조 1라운드 · 1번 경기 · 서울FC vs 부산FC')).toBeInTheDocument();
    expect(screen.queryByText(/1-1 · 예선|조별리그/)).not.toBeInTheDocument();
  });

  // 어드민에서 고친 경기 제목은 영상 관리 목록에도 같은 이름으로 보여야 한다.
  it('운영자가 정한 경기 제목이 있으면 라운드 이름 대신 그것을 쓴다', () => {
    setVideos([
      { ...FIXTURE, fixtureId: 'fixture-t', round: 'league_r5', fixtureNumber: 1, groupName: 'A조', displayTitle: '풀리그 1라운드', videos: [] },
    ]);

    render(<VideosPageClient tournamentId="t-1" />);

    expect(screen.getByText('풀리그 1라운드 · 1번 경기 · 서울FC vs 부산FC')).toBeInTheDocument();
    expect(screen.queryByText(/조별리그 5라운드/)).not.toBeInTheDocument();
  });

  it('업로드 한도와 허용 형식을 미리 알려준다', () => {
    render(<VideosPageClient tournamentId="t-1" />);

    expect(screen.getByText('외부 링크나 mp4·webm·mov 파일을 200MB까지 올려요.')).toBeInTheDocument();
    expect(screen.queryByText(/공개 경기 기록 화면에서 바로 재생돼요/)).not.toBeInTheDocument();
  });

  it('링크를 등록하면 입력한 주소와 제목이 그대로 전달된다', async () => {
    const user = userEvent.setup();
    render(<VideosPageClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '영상 추가' }));
    await user.type(screen.getByLabelText('영상 주소'), 'https://youtu.be/zzzzzzzzzzz');
    await user.type(screen.getByLabelText('제목 (선택)'), '  후반 하이라이트  ');
    await user.click(screen.getByRole('button', { name: '영상 등록' }));

    expect(mocks.createLinkMutate).toHaveBeenCalledWith({
      fixtureId: 'fixture-1',
      url: 'https://youtu.be/zzzzzzzzzzz',
      title: '후반 하이라이트',
    });
  });

  it('한도를 넘는 파일은 업로드를 보내지 않고 이유를 알려준다', async () => {
    const user = userEvent.setup();
    render(<VideosPageClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '영상 추가' }));
    await user.click(screen.getByRole('button', { name: '파일 업로드' }));

    const oversized = new File(['x'], 'game.mp4', { type: 'video/mp4' });
    Object.defineProperty(oversized, 'size', { value: 201 * 1024 * 1024 });
    await user.upload(screen.getByLabelText('영상 파일'), oversized);
    await user.click(screen.getByRole('button', { name: '영상 등록' }));

    expect(mocks.uploadMutate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('200MB까지 올릴 수 있어요');
  });

  it('삭제는 확인 모달을 거치고, 업로드 파일이면 파일도 지워진다고 알려준다', async () => {
    const user = userEvent.setup();
    render(<VideosPageClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '경기 영상 2 삭제' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/영상 파일도 서버에서 함께 지워져요/)).toBeInTheDocument();
    expect(mocks.deleteMutate).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: '영상 삭제' }));
    expect(mocks.deleteMutate).toHaveBeenCalledWith(
      { fixtureId: 'fixture-1', videoId: 'video-2' },
      expect.anything(),
    );
  });

  it('지원 담당에게는 등록·삭제 버튼을 노출하지 않는다', () => {
    mocks.useTournamentOpsRole.mockReturnValue('SUPPORT_READONLY');
    render(<VideosPageClient tournamentId="t-1" />);

    expect(screen.queryByRole('button', { name: '영상 추가' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '결승골 삭제' })).not.toBeInTheDocument();
    expect(screen.getByText(/등록·삭제는 대회 운영자/)).toBeInTheDocument();
  });

  it('경기가 없으면 빈 상태를 보여준다', () => {
    setVideos([]);
    render(<VideosPageClient tournamentId="t-1" />);

    expect(screen.getByText('아직 경기가 없어요')).toBeInTheDocument();
  });

  it('검색과 영상 있는 경기만 필터로 목록을 좁힌다', async () => {
    const emptyFixture: TournamentVideoFixture = {
      ...FIXTURE,
      fixtureId: 'fixture-2',
      fixtureNumber: 2,
      homeTeamName: '인천 유나이티드',
      awayTeamName: '대구FC',
      videos: [],
    };
    setVideos([FIXTURE, emptyFixture]);
    const user = userEvent.setup();
    render(<VideosPageClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '영상 있는 경기만' }));
    expect(screen.getByText(/서울FC vs 부산FC/)).toBeInTheDocument();
    expect(screen.queryByText(/인천 유나이티드 vs 대구FC/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '영상 있는 경기만' }));
    await user.type(screen.getByRole('searchbox', { name: '경기 검색' }), '인천');
    expect(screen.getByText(/인천 유나이티드 vs 대구FC/)).toBeInTheDocument();
    expect(screen.queryByText(/서울FC vs 부산FC/)).not.toBeInTheDocument();
  });
});
