import { fireEvent, type within } from '@testing-library/react';

type Scope = Pick<ReturnType<typeof within>, 'getByRole'>;

/** 기간 달력을 펴서 시작하는 날·끝나는 날을 차례로 누르고 닫는다. 날짜는 앞으로 넘겨 찾는다(12달 안). */
export function pickPeriod(scope: Scope, label: string, dates: readonly string[]) {
  const field = scope.getByRole('button', { name: label });
  if (field.getAttribute('aria-expanded') !== 'true') fireEvent.click(field);
  for (const date of dates) {
    const [year, month, day] = date.split('-').map(Number);
    const isShown = () => {
      try {
        return Boolean(scope.getByRole('group', { name: `${year}년 ${month}월` }));
      } catch {
        return false;
      }
    };
    for (let turn = 0; turn < 12 && !isShown(); turn += 1) fireEvent.click(scope.getByRole('button', { name: '다음 달' }));
    fireEvent.click(scope.getByRole('button', { name: new RegExp(`^${month}월 ${day}일\\(`) }));
  }
}
