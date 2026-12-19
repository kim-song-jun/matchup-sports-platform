import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect } from 'vitest';

/**
 * 팀 만들기 4단계를 실제 화면에서 끝까지 밟는 시험 도우미.
 * 만들기 화면은 한 단계씩 나뉘어 있어서, 마지막 단계의 입력(레벨·정원 등)을 보려면 앞 단계의 필수 항목을 채워야 한다.
 */

/**
 * 모바일 하단 줄과 데스크톱 옆 줄에 같은 버튼이 둘 있다 — 앞의 것을 누른다.
 * 종목 목록이 오기 전이나 필수 항목이 비면 눌러지지 않으므로, 눌러질 때까지 기다린다.
 */
export async function clickNext() {
  const button = await waitFor(() => {
    const candidate = screen.getAllByRole('button', { name: '다음' })[0];
    expect(candidate).toBeEnabled();
    return candidate;
  });
  fireEvent.click(button);
}

export function clickBack() {
  fireEvent.click(screen.getAllByRole('button', { name: '이전' })[0]);
}

export async function fillNameStep(name: string) {
  fireEvent.change(await screen.findByLabelText('팀 이름'), { target: { value: name } });
}

export async function pickSport(sportName: string) {
  const buttons = await screen.findAllByRole('button', { name: sportName });
  fireEvent.click(buttons[0]);
}

/** 활동 지역 행을 눌러 시트를 열고, 시군구를 골라 "선택 완료"까지 누른다. 시도는 처음 열린 그대로 둔다. */
export async function pickRegion(districtName = '전체') {
  fireEvent.click(await screen.findByRole('button', { name: /활동 지역/ }));
  const sheet = await screen.findByRole('dialog', { name: '활동 지역' });
  fireEvent.click(await within(sheet).findByRole('button', { name: districtName }));
  fireEvent.click(within(sheet).getByRole('button', { name: '선택 완료' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

/** 1→4단계를 필수 항목만 채워 지나, 멤버 정보(4단계)가 보이는 곳까지 간다. */
export async function walkToLastStep({ name = '새 풋살 팀', sport = '풋살', district = '전체' } = {}) {
  await fillNameStep(name);
  await clickNext();
  await pickSport(sport);
  await clickNext();
  await pickRegion(district);
  await clickNext();
  await screen.findByRole('heading', { name: '멤버 정보' });
}
