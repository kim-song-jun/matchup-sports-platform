import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatAdminDateTime } from '@/lib/date-utils';
import type { TournamentVideoFixture } from '@/hooks/use-v1-fixture-videos';
import LeagueVideosClient from './league-videos-client';

const api = vi.hoisted(() => ({ items: [] as TournamentVideoFixture[], canWrite: true, create: vi.fn(), upload: vi.fn(), remove: vi.fn(), navigate: vi.fn() }));
vi.mock('@/hooks/use-admin-can-write', () => ({ useAdminCanWrite: () => api.canWrite }));
vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-leagues', () => ({ useV1AdminLeagueMatch: () => ({ data: { title: '합성 리그', isPublic: true } }) }));
vi.mock('@/hooks/use-v1-fixture-videos', () => ({
  useLeagueFixtureVideos: () => ({ data: { items: api.items }, isPending: false, isError: false }),
  useCreateLeagueFixtureVideoLink: () => ({ mutateAsync: api.create, isPending: false }),
  useUploadLeagueFixtureVideo: () => ({ mutateAsync: api.upload, isPending: false }),
  useDeleteLeagueFixtureVideo: () => ({ mutate: api.remove, isPending: false }),
  VIDEO_UPLOAD_EXTENSION_LABEL: 'mp4, webm, mov', VIDEO_UPLOAD_MAX_LABEL: '200MB',
}));
vi.mock('next/link', () => ({ default: ({ href, onClick, ...props }: ComponentProps<'a'> & { href: string }) => (
  <a {...props} href={href} onClick={(event) => { onClick?.(event); if (!event.defaultPrevented) { event.preventDefault(); api.navigate(href); } }} />
) }));

function fixture(scheduledAt: string | null, index = 0): TournamentVideoFixture {
  return { fixtureId: `synthetic-${index}`, round: `${index + 1}주차`, fixtureNumber: index + 1, legNumber: 1,
    scheduledAt, status: 'scheduled', homeTeamName: index === 0 ? '합성 A팀' : '합성 B팀',
    awayTeamName: index === 0 ? '합성 B팀' : '합성 A팀', videos: [] };
}
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe.each([
  { zone: 'UTC', offset: 0, legacy: '2026.9.17 09:00' },
  { zone: 'America/Los_Angeles', offset: 420, legacy: '2026.9.17 02:00' },
  { zone: 'Asia/Seoul', offset: -540, legacy: '2026.9.17 18:00' },
])('#1574 실제 LeagueVideosClient — $zone', ({ zone, offset, legacy }) => {
  beforeEach(() => { vi.clearAllMocks(); api.items = []; api.canWrite = true; vi.stubEnv('TZ', zone); });

  it('실제 런타임 시간대를 확인하고 기존 local admin formatter를 유지한다', () => {
    expect(new Date('2026-09-17T09:00:00.000Z').getTimezoneOffset()).toBe(offset);
    expect(formatAdminDateTime('2026-09-17T09:00:00.000Z')).toBe(legacy);
  });

  it.each([
    ['2026-09-17T09:00:00.000Z', '2026.9.17 18:00'],
    ['2026-09-24T09:30:00.000Z', '2026.9.24 18:30'],
    ['2026-09-17T15:00:00.000Z', '2026.9.18 00:00'],
    ['2026-12-31T16:30:00.000Z', '2027.1.1 01:30'],
    ['2026-01-01T00:30:00.000Z', '2026.1.1 09:30'],
    ['2026-09-17T18:00:00+09:00', '2026.9.17 18:00'],
  ])('%s를 KST %s로 렌더한다', (value, expected) => {
    api.items = [fixture(value)]; render(<LeagueVideosClient leagueId="synthetic-league" />);
    expect(screen.getByText(`${expected} · 영상 0개`)).toBeInTheDocument();
  });

  it('두 경기·주차·팀·영상0 빈 상태와 실제 상세 링크 계약을 유지한다', async () => {
    api.items = [fixture('2026-09-17T09:00:00.000Z'), fixture('2026-09-24T09:30:00.000Z', 1)];
    render(<LeagueVideosClient leagueId="synthetic-league" />);
    expect(screen.getByText('2026.9.17 18:00 · 영상 0개')).toBeInTheDocument();
    expect(screen.getByText('2026.9.24 18:30 · 영상 0개')).toBeInTheDocument();
    expect(screen.getByText('1주차 · 합성 A팀 vs 합성 B팀')).toBeInTheDocument();
    expect(screen.getByText('2주차 · 합성 B팀 vs 합성 A팀')).toBeInTheDocument();
    expect(screen.getAllByText('아직 등록된 영상이 없어요.')).toHaveLength(2);
    expect(api.create).not.toHaveBeenCalled(); expect(api.upload).not.toHaveBeenCalled(); expect(api.remove).not.toHaveBeenCalled();
  });

  it('null 일정은 미정, invalid는 기존 원문을 유지한다', () => {
    api.items = [fixture(null), fixture('not-a-date', 1)]; render(<LeagueVideosClient leagueId="synthetic-league" />);
    expect(screen.getByText('일정 미정 · 영상 0개')).toBeInTheDocument();
    expect(screen.getByText('not-a-date · 영상 0개')).toBeInTheDocument();
  });
});

describe('리그 영상 탭 설명', () => {
  it('등록 방법과 파일 조건 한 줄만 두고, 탭 이름이 말하는 것과 재생 결과는 되풀이하지 않는다', () => {
    api.canWrite = true;
    api.items = [fixture('2026-09-17T09:00:00.000Z')];
    render(<LeagueVideosClient leagueId="synthetic-league" />);

    expect(screen.getByText('외부 링크나 mp4·webm·mov 파일을 200MB까지 올려요.')).toBeInTheDocument();
    expect(screen.queryByText(/하이라이트·중계 영상을 등록해요/)).not.toBeInTheDocument();
    expect(screen.queryByText(/바로 재생돼요/)).not.toBeInTheDocument();
  });

  it('읽기 전용 권한이면 추가·삭제 버튼을 감추고 외부 링크는 새 탭으로 열 수 있다', () => {
    api.canWrite = false;
    api.items = [
      {
        ...fixture('2026-09-17T09:00:00.000Z'),
        videos: [{ id: 'v1', source: 'external', sortOrder: 0, url: 'https://youtu.be/abc', title: '하이라이트', createdAt: '2026-09-17T09:00:00.000Z' }],
      },
    ];
    render(<LeagueVideosClient leagueId="synthetic-league" />);

    expect(screen.getByText(/조회 권한으로 접속했어요/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '영상 추가' })).toBeNull();
    expect(screen.queryByRole('button', { name: /삭제/ })).toBeNull();
    const link = screen.getByRole('link', { name: 'https://youtu.be/abc' });
    expect(link).toHaveAttribute('href', 'https://youtu.be/abc');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('주차·영상 여부 필터와 검색으로 경기를 좁힐 수 있다', async () => {
    api.canWrite = true;
    api.items = [
      {
        ...fixture('2026-09-17T09:00:00.000Z', 0),
        videos: [{ id: 'v1', source: 'external', sortOrder: 0, url: 'https://youtu.be/abc', title: '결승골', createdAt: '2026-09-17T09:00:00.000Z' }],
      },
      fixture('2026-09-24T09:30:00.000Z', 1),
    ];
    const user = userEvent.setup();
    render(<LeagueVideosClient leagueId="synthetic-league" />);

    await user.click(screen.getByRole('button', { name: '영상 있는 경기만' }));
    expect(screen.getByText('1주차 · 합성 A팀 vs 합성 B팀')).toBeInTheDocument();
    expect(screen.queryByText('2주차 · 합성 B팀 vs 합성 A팀')).toBeNull();

    await user.click(screen.getByRole('button', { name: '영상 있는 경기만' }));
    await user.selectOptions(screen.getByLabelText('주차 필터'), '2주차');
    expect(screen.queryByText('1주차 · 합성 A팀 vs 합성 B팀')).toBeNull();
    expect(screen.getByText('2주차 · 합성 B팀 vs 합성 A팀')).toBeInTheDocument();
  });
});
