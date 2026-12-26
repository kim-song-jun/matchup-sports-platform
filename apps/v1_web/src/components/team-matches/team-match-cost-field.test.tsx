import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WonAmountField } from './team-match-cost-field';

function Harness({ initial, onDraft }: { initial: number | null; onDraft?: (value: number | null) => void }) {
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

  it('금액을 지워 비울 수 있고, 비운 값은 0원이 아니라 안 적음(null)이다', () => {
    const onDraft = vi.fn();
    render(<Harness initial={50000} onDraft={onDraft} />);
    const input = screen.getByLabelText('총비용');

    fireEvent.change(input, { target: { value: '' } });

    expect(input).toHaveValue('');
    expect(onDraft).toHaveBeenLastCalledWith(null);
  });

  it('안 적은 칸은 비어 있고, 직접 넣은 0 은 0 으로 내보낸다', () => {
    const onDraft = vi.fn();
    render(<Harness initial={null} onDraft={onDraft} />);
    const input = screen.getByLabelText('총비용');
    expect(input).toHaveValue('');

    fireEvent.change(input, { target: { value: '0' } });

    expect(input).toHaveValue('0');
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

  it.each([
    ['120,000', 120000],
    ['120,000원', 120000],
    ['₩ 120,000', 120000],
  ])('붙여 넣은 %s 는 쉼표·원 표시·공백을 정리해서 받는다', (pasted, amount) => {
    const onDraft = vi.fn();
    render(<Harness initial={0} onDraft={onDraft} />);

    fireEvent.change(screen.getByLabelText('총비용'), { target: { value: pasted } });

    expect(screen.getByLabelText('총비용')).toHaveValue(String(amount));
    expect(onDraft).toHaveBeenLastCalledWith(amount);
  });

  it('유효한 금액 위에 음수를 붙여 넣어 덮어쓰는 것은 줄어드는 편집이어도 받지 않는다', () => {
    const onDraft = vi.fn();
    render(<Harness initial={12345} onDraft={onDraft} />);

    fireEvent.change(screen.getByLabelText('총비용'), { target: { value: '-5' } });

    expect(screen.getByLabelText('총비용')).toHaveValue('12345');
    expect(onDraft).not.toHaveBeenCalled();
  });

  describe('예전에 저장된 잘못된 금액이 초안에 있을 때', () => {
    it('음수는 한 글자씩 지워 고칠 수 있고, 지우는 동안 초안도 따라가 단계 검증이 계속 막는다', () => {
      const onDraft = vi.fn();
      render(<Harness initial={-5000} onDraft={onDraft} />);
      const input = screen.getByLabelText('총비용');
      expect(input).toHaveValue('-5000');

      fireEvent.change(input, { target: { value: '-500' } });
      expect(input).toHaveValue('-500');
      expect(onDraft).toHaveBeenLastCalledWith(-500);

      fireEvent.change(input, { target: { value: '-' } });
      expect(input).toHaveValue('-');
      expect(onDraft).toHaveBeenLastCalledWith(Number.NaN);

      fireEvent.change(input, { target: { value: '' } });
      expect(input).toHaveValue('');
      expect(onDraft).toHaveBeenLastCalledWith(null);

      fireEvent.change(input, { target: { value: '7' } });
      expect(input).toHaveValue('7');
      expect(onDraft).toHaveBeenLastCalledWith(7);
    });

    it('소수는 점까지 지우면 정수로 돌아오고, 잘못된 값에 글자를 더하는 편집은 받지 않는다', () => {
      const onDraft = vi.fn();
      render(<Harness initial={1.5} onDraft={onDraft} />);
      const input = screen.getByLabelText('총비용');

      fireEvent.change(input, { target: { value: '1.55' } });
      expect(input).toHaveValue('1.5');
      expect(onDraft).not.toHaveBeenCalled();

      fireEvent.change(input, { target: { value: '1.' } });
      expect(input).toHaveValue('1');
      expect(onDraft).toHaveBeenLastCalledWith(1);
    });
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
