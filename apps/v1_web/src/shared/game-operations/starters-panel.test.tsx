import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { StartersPanel } from './starters-panel';
import type { GameLineup, GameSide } from '@/types/game-operations';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({ v1Api: api }));

const SIDE = { id: 'home', gameId: 'g', sideKey: 'HOME', teamId: null, displayNameSnapshot: '강남', createdAt: '', updatedAt: '' } as GameSide;
const LINEUPS = [{
  sideId: 'home', state: 'SUBMITTED', revision: 1, invalidatedAt: null,
  participants: ['가', '나', '다'].map((name, index) => ({ id: `p${index}`, sideId: 'home', displayNameSnapshot: name, jerseyNumber: index + 1, started: true })),
}] as unknown as GameLineup[];

describe('StartersPanel', () => {
  const renderPanel = (onError = vi.fn()) => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <StartersPanel gameId="g" sides={[SIDE]} lineups={LINEUPS} starterLimit={2} onError={onError} />
      </QueryClientProvider>,
    );
    return onError;
  };

  it('인원이 넘으면 저장할 수 없고, 후보로 옮기면 후보 id 만 저장한다', async () => {
    api.mockReset().mockResolvedValue({});
    renderPanel();
    await userEvent.click(screen.getByRole('button', { name: '선발 정하기' }));
    expect(screen.getByRole('button', { name: '선발 저장' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /다/ }));
    await userEvent.click(screen.getByRole('button', { name: '선발 저장' }));
    expect(api).toHaveBeenCalledWith('/games/g/sides/home/starters', { method: 'PUT', body: JSON.stringify({ benchParticipantIds: ['p2'] }) });
  });

  it('저장에 실패하면 알리고 고른 상태를 남긴다', async () => {
    api.mockReset().mockRejectedValue(new Error('x'));
    const onError = renderPanel();
    await userEvent.click(screen.getByRole('button', { name: '선발 정하기' }));
    await userEvent.click(screen.getByRole('button', { name: /다/ }));
    await userEvent.click(screen.getByRole('button', { name: '선발 저장' }));
    expect(onError).toHaveBeenCalled();
    expect(screen.getByRole('group', { name: '후보 1' })).toHaveTextContent('다');
  });
});
