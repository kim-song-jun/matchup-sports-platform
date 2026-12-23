import { useState } from 'react';
import { AdminButton } from '@/components/admin';

export function BracketSwapPicker({ title, options, disabled, onSwap }: {
  title: string;
  options: { id: string; label: string }[];
  disabled: boolean;
  onSwap: (left: string, right: string) => void;
}) {
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  if (options.length < 2) return null;
  const valid = first !== second && [first, second].every(id => options.some(option => option.id === id));
  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-2">
      <legend className="tm-text-label font-semibold">{title}</legend>
      {[first, second].map((value, index) => (
        <select key={index} aria-label={title + (index ? ' 두 번째' : ' 첫 번째')} className="tm-input min-h-11 w-full"
          value={value} onChange={event => (index ? setSecond : setFirst)(event.target.value)}>
          <option value="">{index ? '두 번째 선택' : '첫 번째 선택'}</option>
          {options.map(option => <option key={option.id} value={option.id} disabled={option.id === (index ? first : second)}>{option.label}</option>)}
        </select>
      ))}
      <AdminButton variant="secondary" disabled={disabled || !valid} onClick={() => {
        onSwap(first, second);
        setFirst('');
        setSecond('');
      }}>{title} 미리보기</AdminButton>
    </fieldset>
  );
}
