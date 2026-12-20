import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TournamentSponsorsTab } from './tournament-sponsors-tab';
import type { V1AdminTournamentSponsor } from '@/types/api';

const createMutate = vi.fn();
const updateMutate = vi.fn();
const deactivateMutate = vi.fn();
const listHolder = vi.hoisted(() => ({ empty: false }));

const sponsor: V1AdminTournamentSponsor = {
  id: 'sponsor-1',
  tournamentId: 'tournament-1',
  name: '서울 스포츠랩',
  description: '풋살 장비 파트너',
  logoUrl: null,
  websiteUrl: null,
  instagramUrl: null,
  benefitText: '전 참가팀 10% 할인',
  boothText: null,
  eventTitle: null,
  eventDescription: null,
  eventResultText: null,
  sortOrder: 1,
  isActive: true,
  createdAt: '2026-07-18T00:00:00.000Z',
  updatedAt: '2026-07-18T00:00:00.000Z',
};

vi.mock('@/hooks/use-v1-api', () => ({
  useV1UploadImages: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AdminTournamentSponsors: () => ({
    data: { items: listHolder.empty ? [] : [sponsor] },
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useV1CreateTournamentSponsor: () => ({ mutate: createMutate, isPending: false }),
  useV1UpdateTournamentSponsor: () => ({ mutate: updateMutate, isPending: false }),
  useV1DeactivateTournamentSponsor: () => ({ mutate: deactivateMutate, isPending: false }),
}));

describe('TournamentSponsorsTab permissions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listHolder.empty = false;
  });

  it('협찬이 없으면 제목과 추가 버튼이 하는 말을 되풀이하지 않는다', () => {
    listHolder.empty = true;
    render(<TournamentSponsorsTab tournamentId="tournament-1" canWrite showToast={vi.fn()} />);

    expect(screen.getByText('협찬 정보가 없어요')).toBeInTheDocument();
    expect(screen.queryByText(/이벤트 정보를 추가해 주세요/)).not.toBeInTheDocument();
  });

  it('shows sponsor data without mutation affordances when the admin has read-only access', () => {
    render(
      <TournamentSponsorsTab
        tournamentId="tournament-1"
        canWrite={false}
        showToast={vi.fn()}
      />,
    );

    // 협찬사명은 목록 행과 미리보기 양쪽에 렌더되므로 getAllByText로 확인한다
    expect(screen.getAllByText(sponsor.name).length).toBeGreaterThan(0);
    expect(screen.getByRole('status')).toHaveTextContent('조회 전용 권한');
    expect(screen.queryByRole('button', { name: '협찬 추가' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '수정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /더보기$/ })).not.toBeInTheDocument();
  });

  it('keeps create, edit, and deactivate affordances for mutation-capable admins', async () => {
    const user = userEvent.setup();
    render(
      <TournamentSponsorsTab
        tournamentId="tournament-1"
        canWrite
        showToast={vi.fn()}
      />,
    );

    await user.type(screen.getByPlaceholderText('예: 서울 스포츠랩'), '새 협찬사');

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '협찬 추가' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '수정' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '서울 스포츠랩 더보기' })).toBeEnabled();
  });

  it('requires confirmation before deactivating a sponsor', async () => {
    const user = userEvent.setup();
    render(<TournamentSponsorsTab tournamentId="tournament-1" canWrite showToast={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: '서울 스포츠랩 더보기' }));
    await user.click(screen.getByRole('button', { name: '비공개' }));
    expect(deactivateMutate).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: '비공개로 전환' }));
    expect(deactivateMutate).toHaveBeenCalledWith('sponsor-1', expect.any(Object));
  });

  it('작성 중인 변경사항이 있을 때 다른 협찬 수정으로 전환하려면 확인을 거친다', async () => {
    const user = userEvent.setup();
    render(<TournamentSponsorsTab tournamentId="tournament-1" canWrite showToast={vi.fn()} />);

    await user.type(screen.getByPlaceholderText('예: 서울 스포츠랩'), '임시 협찬사');
    await user.click(screen.getByRole('button', { name: '수정' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('작성 중인 내용을 버릴까요?');
    await user.click(within(dialog).getByRole('button', { name: '취소' }));
    expect(screen.getByPlaceholderText('예: 서울 스포츠랩')).toHaveValue('임시 협찬사');

    await user.click(screen.getByRole('button', { name: '수정' }));
    const dialog2 = await screen.findByRole('dialog');
    await user.click(within(dialog2).getByRole('button', { name: '전환하기' }));
    await vi.waitFor(() => {
      expect(screen.getByPlaceholderText('예: 서울 스포츠랩')).toHaveValue('서울 스포츠랩');
    });
  });
});
