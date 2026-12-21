import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TeamRecordsFilterBar, type TeamRecordFilterValue } from './team-records-filter';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/teams/team-1',
  useSearchParams: () => new URLSearchParams(),
}));

// 접힌 쪽(2023·2022)이 있어 시즌 목록 끝에 [이전 시즌 더 보기] 버튼이 붙는다.
const SEASONS = ['2026', '2025', '2024', '2023', '2022'] as const;

function openSheet(value: TeamRecordFilterValue = { type: 'all', season: '2025' }) {
  const onChange = vi.fn();
  render(<TeamRecordsFilterBar value={value} onChange={onChange} seasons={SEASONS} />);
  fireEvent.click(screen.getByRole('button', { name: /^기록 필터/ }));
  const dialog = within(screen.getByRole('dialog', { name: '기록 필터' }));
  // 시즌은 칸을 눌러야 목록이 열린다.
  fireEvent.click(dialog.getByRole('button', { name: /^시즌:/ }));
  const seasons = dialog.getByRole('radiogroup', { name: '시즌' });
  const radio = (name: RegExp) => within(seasons).getByRole('radio', { name });
  return { onChange, seasons, radio, dialog };
}

describe('기록 필터 시트의 시즌 드롭다운', () => {
  it('칸을 눌러야 목록이 열리고, 하나를 고르면 닫혀 칸에 고른 시즌이 적힌다', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<TeamRecordsFilterBar value={{ type: 'all', season: '2025' }} onChange={onChange} seasons={SEASONS} />);
    await user.click(screen.getByRole('button', { name: /^기록 필터/ }));
    const dialog = within(screen.getByRole('dialog', { name: '기록 필터' }));

    expect(dialog.queryByRole('radiogroup', { name: '시즌' })).not.toBeInTheDocument();
    const field = dialog.getByRole('button', { name: '시즌: 2025 시즌' });
    expect(field).toHaveAttribute('aria-expanded', 'false');

    await user.click(field);
    expect(field).toHaveAttribute('aria-expanded', 'true');
    await user.click(dialog.getByRole('radio', { name: /^2024 시즌/ }));

    expect(dialog.queryByRole('radiogroup', { name: '시즌' })).not.toBeInTheDocument();
    expect(dialog.getByRole('button', { name: '시즌: 2024 시즌' })).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: '적용하기' }));
    expect(onChange).toHaveBeenCalledWith({ type: 'all', season: '2024' });
  });

  it('접힌 쪽(이전) 시즌을 고르면 목록이 닫혀도 칸에 그 시즌이 적히고, 다시 열면 펼친 채로 보인다', async () => {
    const user = userEvent.setup();
    const { dialog, radio, seasons } = openSheet();
    await user.click(within(seasons).getByRole('button', { name: '이전 시즌 2개 더 보기' }));
    await user.click(radio(/^2022 시즌/));

    expect(dialog.getByRole('button', { name: '시즌: 2022 시즌' })).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: '시즌: 2022 시즌' }));
    // 목록은 다시 열릴 때 새로 그려지므로 열린 목록을 새로 찾는다.
    const reopened = within(dialog.getByRole('radiogroup', { name: '시즌' }));
    expect(reopened.getByRole('radio', { name: /^2022 시즌/ })).toHaveAttribute('aria-checked', 'true');
    // 접힌 쪽을 고른 동안에는 접기 버튼이 없다 — 접으면 고른 줄이 사라진다.
    expect(reopened.queryByRole('button', { name: /이전 시즌/ })).not.toBeInTheDocument();
  });
});

describe('기록 필터 시트의 시즌 라디오 — 키보드', () => {
  it('고른 시즌만 Tab 정차점이고, [이전 시즌 더 보기] 는 라디오가 아니라 제 Tab 순서를 그대로 지킨다', () => {
    const { seasons } = openSheet();

    expect(within(seasons).getAllByRole('radio').map((radio) => radio.getAttribute('tabindex'))).toEqual(['-1', '-1', '0', '-1']);
    expect(within(seasons).getByRole('button', { name: '이전 시즌 2개 더 보기' })).not.toHaveAttribute('tabindex');
  });

  it('↓ 는 포커스만 다음 시즌으로 옮기고, Enter 로 골라야 바뀌며, [적용하기] 전에는 필터가 바뀌지 않는다', async () => {
    const user = userEvent.setup();
    const { onChange, radio, dialog } = openSheet();
    radio(/^2025 시즌/).focus();

    await user.keyboard('{ArrowDown}');

    expect(radio(/^2024 시즌/)).toHaveFocus();
    expect(radio(/^2024 시즌/)).toHaveAttribute('aria-checked', 'false');
    expect(radio(/^2025 시즌/)).toHaveAttribute('aria-checked', 'true');

    await user.keyboard('{Enter}');
    expect(dialog.getByRole('button', { name: '시즌: 2024 시즌' })).toBeInTheDocument();
    // 고르면 목록과 함께 포커스 줄이 사라지므로 포커스는 시즌 칸 버튼으로 돌아온다(body 로 떨어지지 않는다).
    expect(dialog.getByRole('button', { name: '시즌: 2024 시즌' })).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '적용하기' }));
    expect(onChange).toHaveBeenCalledWith({ type: 'all', season: '2024' });
  });

  it('끝 시즌에서 ↓ 는 처음(전체 시즌)으로, 처음에서 ↑ 는 끝 시즌으로 돈다 — 더 보기 버튼으로는 가지 않는다', async () => {
    const user = userEvent.setup();
    const { radio } = openSheet();
    radio(/^2024 시즌/).focus();

    await user.keyboard('{ArrowDown}');
    expect(radio(/^전체 시즌/)).toHaveFocus();

    await user.keyboard('{ArrowUp}');
    expect(radio(/^2024 시즌/)).toHaveFocus();
  });

  it('[이전 시즌 더 보기] 에서 누른 화살표는 시즌을 바꾸지 않는다', async () => {
    const user = userEvent.setup();
    const { seasons, radio } = openSheet();
    const more = within(seasons).getByRole('button', { name: '이전 시즌 2개 더 보기' });
    more.focus();

    await user.keyboard('{ArrowUp}');

    expect(more).toHaveFocus();
    expect(radio(/^2025 시즌/)).toHaveAttribute('aria-checked', 'true');
  });
});
