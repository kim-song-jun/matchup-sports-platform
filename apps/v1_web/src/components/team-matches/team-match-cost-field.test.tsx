import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WonAmountField } from './team-match-cost-field';

function Harness({ initial, onDraft }: { initial: number; onDraft?: (value: number) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <WonAmountField
        id="field-cost"
        label="총비용"
        value={value}
        onChange={(next) => {
          setValue(next);
          onDraft?.(next);
        }}
      />
      <button type="button" onClick={() => setValue(30000)}>외부에서 채움</button>
    </>
  );
}

describe('WonAmountField', () => {
  it('숫자 키패드를 띄우고 원 단위를 붙인다', () => {
    render(<Harness initial={0} />);
    const input = screen.getByLabelText('총비용');
    expect(input).toHaveAttribute('inputmode', 'numeric');
    expect(input).not.toHaveAttribute('type', 'number');
    expect(screen.getByText('원')).toBeInTheDocument();
  });

  it('금액을 지워 비울 수 있고, 비운 값은 0원으로 내보낸다', () => {
    const onDraft = vi.fn();
    render(<Harness initial={50000} onDraft={onDraft} />);
    const input = screen.getByLabelText('총비용');

    fireEvent.change(input, { target: { value: '' } });

    expect(input).toHaveValue('');
    expect(onDraft).toHaveBeenLastCalledWith(0);
  });

  it('0 에서 시작해 숫자를 쳐도 앞에 0 이 붙지 않는다', () => {
    const onDraft = vi.fn();
    render(<Harness initial={0} onDraft={onDraft} />);
    const input = screen.getByLabelText('총비용');

    fireEvent.change(input, { target: { value: '05' } });

    expect(input).toHaveValue('5');
    expect(onDraft).toHaveBeenLastCalledWith(5);
  });

  it('음수·소수·문자는 받지 않고 직전 값을 지킨다', () => {
    const onDraft = vi.fn();
    render(<Harness initial={5000} onDraft={onDraft} />);
    const input = screen.getByLabelText('총비용');

    for (const typed of ['-5000', '5000.5', '오천원']) fireEvent.change(input, { target: { value: typed } });

    expect(input).toHaveValue('5000');
    expect(onDraft).not.toHaveBeenCalled();
  });

  it('붙여 넣은 천 단위 쉼표는 정리해서 받는다', () => {
    const onDraft = vi.fn();
    render(<Harness initial={0} onDraft={onDraft} />);

    fireEvent.change(screen.getByLabelText('총비용'), { target: { value: '120,000' } });

    expect(screen.getByLabelText('총비용')).toHaveValue('120000');
    expect(onDraft).toHaveBeenLastCalledWith(120000);
  });

  it('입력칸 밖에서 값이 바뀌면(저장된 초안·수정 불러오기) 비워 둔 칸도 그 값을 보여 준다', () => {
    render(<Harness initial={50000} />);
    const input = screen.getByLabelText('총비용');
    fireEvent.change(input, { target: { value: '' } });
    expect(input).toHaveValue('');

    fireEvent.click(screen.getByRole('button', { name: '외부에서 채움' }));

    expect(input).toHaveValue('30000');
  });
});
