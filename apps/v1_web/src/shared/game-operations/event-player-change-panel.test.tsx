import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { GameLineupParticipant } from '@/types/game-operations';
import { EventPlayerChangePanel, type EventPlayerChangePanelProps } from './event-player-change-panel';

const player = (id: string, name: string, jerseyNumber: number) =>
  ({ id, displayNameSnapshot: name, jerseyNumber }) as GameLineupParticipant;

function renderPanel(overrides: Partial<EventPlayerChangePanelProps> = {}) {
  const props: EventPlayerChangePanelProps = {
    noun: '골',
    assistParticipantId: 'p-2',
    candidates: [
      { participant: player('p-1', '정우진', 10), note: '지금 선수', disabled: true },
      { participant: player('p-2', '이민호', 7), note: '어시스트한 선수' },
      { participant: player('p-3', '박서준', 3) },
    ],
    onSubmit: vi.fn().mockResolvedValue(undefined),
    failureMessage: () => '선수를 바꾸지 못했어요.',
    onPendingChange: vi.fn(),
    onDone: vi.fn(),
    ...overrides,
  };
  render(<EventPlayerChangePanel {...props} />);
  return props;
}

describe('EventPlayerChangePanel', () => {
  it('선수를 고르기 전에는 저장할 수 없고, 고르면 그 선수로 저장하고 닫는다', async () => {
    const user = userEvent.setup();
    const props = renderPanel();
    expect(screen.getByRole('button', { name: '바꿀 선수를 골라 주세요' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /정우진/ })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /박서준/ }));
    expect(screen.getByRole('button', { name: /3.*박서준/ })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: '박서준 선수로 바꾸기' }));

    await waitFor(() => expect(props.onDone).toHaveBeenCalledTimes(1));
    expect(props.onSubmit).toHaveBeenCalledWith('p-3');
  });

  it('어시스트한 선수도 고를 수 있고, 어시스트가 비워진다고 알린다', async () => {
    const user = userEvent.setup();
    const props = renderPanel();
    await user.click(screen.getByRole('button', { name: /이민호/ }));
    expect(screen.getByRole('status')).toHaveTextContent('이 골의 어시스트는 비워져요');
    await user.click(screen.getByRole('button', { name: '이민호 선수로 바꾸기' }));
    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledWith('p-2'));
  });

  it('실패하면 안내를 보여 주고 열어 둔다', async () => {
    const user = userEvent.setup();
    const props = renderPanel({ onSubmit: vi.fn().mockRejectedValue(new Error('x')) });
    await user.click(screen.getByRole('button', { name: /박서준/ }));
    await user.click(screen.getByRole('button', { name: '박서준 선수로 바꾸기' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('선수를 바꾸지 못했어요.');
    expect(props.onDone).not.toHaveBeenCalled();
    expect(props.onPendingChange).toHaveBeenLastCalledWith(false);
  });

  it('그때 이미 퇴장한 선수는 한 번 더 묻는다', async () => {
    const user = userEvent.setup();
    const props = renderPanel({ candidates: [{ participant: player('p-3', '박서준', 3), sentOffWhen: '전반 1:00' }] });
    await user.click(screen.getByRole('button', { name: /박서준/ }));
    await user.click(screen.getByRole('button', { name: '박서준 선수로 바꾸기' }));
    expect(props.onSubmit).not.toHaveBeenCalled();
    await user.click(screen.getAllByRole('button')[1]);
    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledWith('p-3'));
  });

  it('인원이 많으면 이름과 등번호로 찾는다', async () => {
    const user = userEvent.setup();
    renderPanel({ candidates: Array.from({ length: 15 }, (_, i) => ({ participant: player(`p-${i}`, `선수${i}`, i + 1) })) });
    await user.type(screen.getByRole('searchbox'), '15');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('바꿀 수 없는 기록이면 이유만 보여 준다', () => {
    renderPanel({ blockedReason: '다른 카드가 있어요.' });
    expect(screen.getByText('다른 카드가 있어요.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
