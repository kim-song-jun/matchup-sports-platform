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
  const seasons = within(screen.getByRole('dialog', { name: '기록 필터' })).getByRole('radiogroup', { name: '시즌' });
  const radio = (name: RegExp) => within(seasons).getByRole('radio', { name });
  return { onChange, seasons, radio };
}

describe('기록 필터 시트의 시즌 라디오 — 키보드', () => {
  it('고른 시즌만 Tab 정차점이고, [이전 시즌 더 보기] 는 라디오가 아니라 제 Tab 순서를 그대로 지킨다', () => {
    const { seasons } = openSheet();

    expect(within(seasons).getAllByRole('radio').map((radio) => radio.getAttribute('tabindex'))).toEqual(['-1', '-1', '0', '-1']);
    expect(within(seasons).getByRole('button', { name: '이전 시즌 2개 더 보기' })).not.toHaveAttribute('tabindex');
  });

  it('↓ 는 다음 시즌으로 옮겨 고르지만, [적용하기] 전에는 필터가 바뀌지 않는다', async () => {
    const user = userEvent.setup();
    const { onChange, radio } = openSheet();
    radio(/^2025 시즌/).focus();

    await user.keyboard('{ArrowDown}');

    expect(radio(/^2024 시즌/)).toHaveFocus();
    expect(radio(/^2024 시즌/)).toHaveAttribute('aria-checked', 'true');
    expect(radio(/^2025 시즌/)).toHaveAttribute('aria-checked', 'false');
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
