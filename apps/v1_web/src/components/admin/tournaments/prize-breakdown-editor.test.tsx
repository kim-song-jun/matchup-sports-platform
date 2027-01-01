import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { parsePrizeRows } from '@/lib/prize-breakdown';
import { PrizeBreakdownEditor, serializeTournamentPrizeRows, type TournamentPrizeRow } from './prize-breakdown-editor';

const initialRows: TournamentPrizeRow[] = [
  { id: 'first', label: '1위', value: '' },
  { id: 'second', label: '2위', value: '' },
  { id: 'third', label: '3위', value: '' },
];

function ControlledEditor({ rows = initialRows, pool = '', disabled = false }: {
  rows?: TournamentPrizeRow[];
  pool?: string;
  disabled?: boolean;
}) {
  const [currentRows, setRows] = useState(rows);
  const [currentPool, setPool] = useState(pool);
  return <PrizeBreakdownEditor rows={currentRows} onChange={setRows} prizePool={currentPool} onPrizePoolChange={setPool} disabled={disabled} />;
}

describe('PrizeBreakdownEditor — 도움말', () => {
  it('저장할 때 알아서 되는 일은 말하지 않고, 물품도 적을 수 있다는 것만 말한다', () => {
    const { container } = render(<ControlledEditor />);

    expect(screen.getByText('트로피·상품권 같은 물품도 적어도 돼요.')).toBeInTheDocument();
    expect(container.textContent).not.toContain('원 단위로 정리');
  });
});

describe('PrizeBreakdownEditor — 모바일 내용 전체폭 (#1439 A)', () => {
  it('실제 행은 모바일 3줄이고 sm부터 구분·이름·내용·삭제 4열 한 줄이며 DOM 순서를 유지한다', () => {
    render(<ControlledEditor />);
    const category = screen.getByRole('combobox', { name: '상금 항목 1 구분' });
    const name = screen.getByRole('combobox', { name: '상금 항목 1 이름' });
    const value = screen.getByRole('textbox', { name: '상금 항목 1 내용' });
    const remove = screen.getByRole('button', { name: '상금 항목 1 삭제' });
    const row = name.parentElement;

    expect(row).toHaveClass(
      'grid-cols-[minmax(0,1fr)_var(--admin-field-h,36px)]',
      'sm:grid-cols-[108px_minmax(0,0.8fr)_minmax(0,1.2fr)_var(--admin-field-h,36px)]',
    );
    expect(category).toHaveClass('col-span-2', 'sm:col-span-1');
    expect(value).toHaveClass('col-span-2', 'col-start-1', 'row-start-3', 'sm:col-span-1', 'sm:col-start-3', 'sm:row-start-1');
    expect(remove).toHaveClass(
      'col-start-2',
      'row-start-2',
      'sm:col-start-4',
      'sm:row-start-1',
      'h-[var(--admin-field-h,36px)]',
      'w-[var(--admin-field-h,36px)]',
    );
    expect(Array.from(row!.children)).toEqual([category, name, value, remove]);
    expect(value).toHaveAttribute('placeholder', '예: 600,000원 또는 우승 트로피');
    expect(value).toHaveClass('h-[var(--admin-field-h,36px)]', 'w-full');
  });

  it('이름→내용→삭제→다음 줄의 구분→이름 순서로 Tab 이 간다 (jsdom focus)', async () => {
    const user = userEvent.setup();
    render(<ControlledEditor />);
    screen.getByRole('combobox', { name: '상금 항목 1 이름' }).focus();
    await user.tab();
    expect(screen.getByRole('textbox', { name: '상금 항목 1 내용' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: '상금 항목 1 삭제' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('combobox', { name: '상금 항목 2 구분' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('combobox', { name: '상금 항목 2 이름' })).toHaveFocus();
  });

  it('연속 제어형 입력은 같은 input을 유지하고 현금·물품 미리보기를 갱신한다', () => {
    render(<ControlledEditor />);
    const name = screen.getByRole('combobox', { name: '상금 항목 1 이름' });
    const value = screen.getByRole('textbox', { name: '상금 항목 1 내용' });
    fireEvent.change(value, { target: { value: '600000' } });
    expect(screen.getByText('600,000원')).toBeInTheDocument();
    fireEvent.change(name, { target: { value: '우승/공동' } });
    expect(name).toHaveValue('우승·공동');
    fireEvent.change(value, { target: { value: '트로피/상품권' } });
    expect(value).toHaveValue('트로피·상품권');
    expect(screen.getByText('트로피·상품권')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '상금 항목 1 내용' })).toBe(value);
    expect(screen.getByRole('combobox', { name: '상금 항목 1 이름' })).toBe(name);
    expect(name).toHaveAttribute('maxLength', '20');
    expect(value).toHaveAttribute('maxLength', '80');
  });

  it('앞 항목을 삭제해도 남은 row.id의 input과 내용을 유지한다', async () => {
    const user = userEvent.setup();
    render(<ControlledEditor rows={[{ id: 'a', label: '1위', value: '600000' }, { id: 'b', label: 'MVP', value: '우승 트로피' }]} />);
    const second = screen.getByRole('textbox', { name: '상금 항목 2 내용' });
    await user.click(screen.getByRole('button', { name: '상금 항목 1 삭제' }));
    expect(screen.getByRole('textbox', { name: '상금 항목 1 내용' })).toBe(second);
    expect(second).toHaveValue('우승 트로피');
    expect(screen.queryByDisplayValue('600000')).not.toBeInTheDocument();
  });

  it('추가·삭제와12개 제한은 기존 입력을 유지한다', async () => {
    const user = userEvent.setup();
    render(<ControlledEditor />);
    const first = screen.getByRole('textbox', { name: '상금 항목 1 내용' });
    fireEvent.change(first, { target: { value: '상품권 10만원 상당' } });
    for (let count = 3; count < 12; count += 1) await user.click(screen.getByRole('button', { name: '시상 추가' }));
    expect(screen.getAllByRole('button', { name: /상금 항목 \d+ 삭제/ })).toHaveLength(12);
    expect(screen.getByRole('button', { name: '시상 추가' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: '상금 항목 1 내용' })).toBe(first);
    expect(first).toHaveValue('상품권 10만원 상당');
    await user.click(screen.getByRole('button', { name: '상금 항목 12 삭제' }));
    expect(screen.getByRole('button', { name: '시상 추가' })).toBeEnabled();
  });

  it('disabled는 입력·추가·삭제를 잠그고 합성 값을 보존한다', async () => {
    const user = userEvent.setup();
    render(<ControlledEditor disabled rows={[{ id: 'a', label: '1위', value: '우승 트로피' }]} />);
    for (const input of [...screen.getAllByRole('textbox'), ...screen.getAllByRole('combobox')]) expect(input).toBeDisabled();
    const add = screen.getByRole('button', { name: '시상 추가' });
    const remove = screen.getByRole('button', { name: '상금 항목 1 삭제' });
    expect(add).toBeDisabled();
    expect(remove).toBeDisabled();
    await user.click(add);
    await user.click(remove);
    expect(screen.getAllByRole('button', { name: /상금 항목 \d+ 삭제/ })).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: '상금 항목 1 내용' })).toHaveValue('우승 트로피');
  });

  it('배분 합계 불일치와 총상금 맞추기를 유지한다', async () => {
    const user = userEvent.setup();
    render(<ControlledEditor pool="1000000" rows={[{ id: 'a', label: '1위', value: '600000' }, { id: 'b', label: '2위', value: '300000' }]} />);
    expect(screen.getByText('배분 합계 900,000원 · 총상금과 달라요')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '합계를 총상금으로' }));
    expect(screen.getByLabelText('총상금')).toHaveValue('900,000');
    expect(screen.queryByText(/총상금과 달라요/)).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '상금 항목 1 내용' })).toHaveValue('600000');
  });
});


it('구분을 개인 시상으로 고르고 임의 이름을 입력해도 구분과 미리보기를 유지한다', async () => {
  const user = userEvent.setup();
  render(<ControlledEditor rows={[]} />);
  await user.click(screen.getByRole('button', { name: '시상 추가' }));
  await user.selectOptions(screen.getByRole('combobox', { name: '상금 항목 1 구분' }), '개인 시상');
  const name = screen.getByRole('combobox', { name: '상금 항목 1 이름' });
  await user.type(name, '오늘의 허슬 플레이어');
  expect(screen.getByRole('combobox', { name: '상금 항목 1 구분' })).toHaveValue('개인 시상');
  expect(screen.getByRole('region', { name: '개인 시상' })).toHaveTextContent('오늘의 허슬 플레이어');
  expect(screen.queryByRole('region', { name: '기타 시상' })).not.toBeInTheDocument();
});


it('에디터 행을 저장·복원하고 공개 미리보기를 그려도 자유 개인상 분류를 잃지 않는다', () => {
  const saved = serializeTournamentPrizeRows([{ id: 'custom', category: '개인 시상', label: '오늘의 허슬 플레이어', value: '운동복' }]);
  const rows = parsePrizeRows(saved).map((row, index) => ({ id: String(index), category: row.category, label: row.label, value: row.amount }));
  render(<ControlledEditor rows={rows} />);
  const name = screen.getByRole('combobox', { name: '상금 항목 1 이름' });
  expect(name).toHaveValue('오늘의 허슬 플레이어');
  expect(screen.getByRole('combobox', { name: '상금 항목 1 구분' })).toHaveValue('개인 시상');
  expect(screen.getByRole('region', { name: '개인 시상' })).toHaveTextContent('운동복');
});

describe('PrizeBreakdownEditor — 시상 추가 버튼 하나와 줄마다 고르는 구분', () => {
  it('추가 버튼은 「시상 추가」 하나뿐이고, 새 줄은 팀 시상으로 시작한다', async () => {
    const user = userEvent.setup();
    render(<ControlledEditor rows={[]} />);

    expect(screen.getAllByRole('button', { name: /추가$/ })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '팀 시상 추가' })).toBeNull();
    expect(screen.queryByRole('button', { name: '개인 시상 추가' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '시상 추가' }));

    expect(screen.getByRole('combobox', { name: '상금 항목 1 구분' })).toHaveValue('팀 시상');
  });

  it('줄의 구분을 개인 시상으로 바꾸면 그 줄만 개인 시상으로 직렬화된다', async () => {
    const user = userEvent.setup();
    let latest: TournamentPrizeRow[] = [];
    function Capture() {
      const [rows, setRows] = useState<TournamentPrizeRow[]>([
        { id: 'a', label: '우승', value: '600000' },
        { id: 'b', label: '오늘의 선수', value: '운동복' },
      ]);
      latest = rows;
      return <PrizeBreakdownEditor rows={rows} onChange={setRows} prizePool="" onPrizePoolChange={() => {}} />;
    }
    render(<Capture />);

    await user.selectOptions(screen.getByRole('combobox', { name: '상금 항목 2 구분' }), '개인 시상');

    expect(parsePrizeRows(serializeTournamentPrizeRows(latest)).map((row) => [row.category, row.label])).toEqual([
      ['팀 시상', '우승'],
      ['개인 시상', '오늘의 선수'],
    ]);
  });

  it('이름으로 구분을 알 수 있는 옛 줄(MVP)은 그 구분을 고른 채로 열린다', () => {
    render(<ControlledEditor rows={[{ id: 'a', label: 'MVP', value: '트로피' }]} />);

    expect(screen.getByRole('combobox', { name: '상금 항목 1 구분' })).toHaveValue('개인 시상');
  });
});
