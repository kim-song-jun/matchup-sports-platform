import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StagePlanEditor } from './stage-plan-editor';
import { useState } from 'react';
import { initialStagePlan, rankedLeagueStagePlan, stagePlanError } from '@/lib/stage-plan';
vi.mock('@/components/v1-ui/confirm-modal', () => ({ useConfirm: () => ({ confirm: async () => true, ConfirmModal: null }) }));
afterEach(cleanup);
function Editor() { const [plan, setPlan] = useState(initialStagePlan); return <StagePlanEditor value={plan} onChange={setPlan} />; }
describe('단계형 대회 생성 계약', () => {
  it('생성 폼 안에서 템플릿을 적용해도 대회 저장이나 다음 단계 제출을 실행하지 않는다', async () => {
    const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(<form onSubmit={submit}><Editor /></form>);
    fireEvent.click(screen.getByRole('button', { name: '20팀 순위별 리그 템플릿' }));
    expect(await screen.findByText('모집 20팀 · 2단계 · 예상 70경기')).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '다음 단계 추가' }));
    expect(screen.getByText('모집 20팀 · 3단계 · 예상 71경기')).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });
  it('단일 본선에서 토너먼트로 바꾸고 예선 없이 유지할 수 있다', () => {
    render(<Editor />);
    expect(screen.getByRole('status')).toHaveTextContent('모집 4팀 · 1단계 · 예상 6경기');
    fireEvent.change(screen.getByRole('combobox', { name: '경기 방식' }), { target: { value: 'knockout' } });
    expect(screen.getByRole('status')).toHaveTextContent('예상 3경기');
    expect(screen.queryByText('진출 출처 · 시드 순서')).not.toBeInTheDocument();
  });
  it('20팀 템플릿은 5개 예선 리그와 4개 본선 리그·70경기를 실제 폼에 채운다', async () => {
    render(<Editor />); fireEvent.click(screen.getByRole('button', { name: '20팀 순위별 리그 템플릿' }));
    expect(await screen.findByText('모집 20팀 · 2단계 · 예상 70경기')).toBeInTheDocument();
    expect(screen.getAllByText(/팀 · 풀리그/)).toHaveLength(9);
    fireEvent.click(screen.getByText('1위 리그 · 5팀 · 풀리그'));
    const expanded = screen.getByText('1위 리그 · 5팀 · 풀리그').closest('details')!;
    expect(expanded.open).toBe(true);
    expect(document.querySelectorAll('details[open]')).toHaveLength(1);
    expect((within(within(expanded).getByRole('combobox', { name: '1번 자리' })).getByRole('option', { name: '예선 · A조 1위' }) as HTMLOptionElement).selected).toBe(true);
  });
  it('순위 출처 중복은 저장 가능한 구성으로 취급하지 않는다', () => {
    const plan = rankedLeagueStagePlan(); plan.stages[1].pools[0].sources[1] = plan.stages[1].pools[0].sources[0];
    expect(stagePlanError(plan)).toContain('중복');
  });

  it('원클릭 시나리오 프리셋 4종이 모두 유효한 stagePlan 으로 채워지고 경기·팀 수와 출처가 정확하다', async () => {
    render(<Editor />);

    fireEvent.click(screen.getByRole('button', { name: '조별리그 → 상위·하위 토너먼트' }));
    expect(await screen.findByText('모집 4팀 · 2단계 · 예상 4경기')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '6강 단판 → 승자 3팀 결선 리그 + 패자 3팀 순위 리그' }));
    expect(await screen.findByText('모집 6팀 · 2단계 · 예상 9경기')).toBeInTheDocument();
    expect(screen.getByText('6강 단판 · 6팀 · 토너먼트 (상위 3팀 진출)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '8강 토너먼트 → 탈락 4팀 5~8위 순위결정 리그' }));
    expect(await screen.findByText('모집 8팀 · 2단계 · 예상 14경기')).toBeInTheDocument();
    const consolationDetails = screen.getByText('5~8위 순위결정 리그 · 4팀 · 풀리그').closest('details')!;
    const firstSeatSelect = within(consolationDetails).getByRole('combobox', { name: '1번 자리' });
    expect(within(firstSeatSelect).getByRole('option', { name: '본선 토너먼트 · 8강 토너먼트 · 8강 탈락 조 (5위)' })).toBeInTheDocument();
    expect(firstSeatSelect).toHaveValue('qf-8:5');

    fireEvent.click(screen.getByRole('button', { name: '예선 토너먼트 + 시드 직행 합류 본선' }));
    expect(await screen.findByText('모집 6팀 · 2단계 · 예상 6경기')).toBeInTheDocument();
    expect(screen.getByText('시드 직행 2자리')).toBeInTheDocument();
  });

  it('autoConnectSources 는 knockout origin 의 승자·패자 및 탈락 조 순위를 겹치지 않게 연결하고 directEntry 자리를 유지한다', async () => {
    render(<Editor />);
    fireEvent.click(screen.getByRole('button', { name: '6강 단판 → 승자 3팀 결선 리그 + 패자 3팀 순위 리그' }));
    await screen.findByText('모집 6팀 · 2단계 · 예상 9경기');

    // 패자 3팀 순위 리그에 자동 연결을 다시 누르면 승자 3팀이 쓰는 1~3위를 피해서 4~6위(단판 패자)를 연결한다.
    const loserHeader = screen.getByText('패자 3팀 순위 리그 · 3팀 · 풀리그');
    fireEvent.click(loserHeader);
    const loserSection = loserHeader.closest('details')!;
    fireEvent.click(within(loserSection).getByRole('button', { name: '이전 단계 순위로 자동 연결' }));
    expect(within(loserSection).getByRole('combobox', { name: '1번 자리' })).toHaveValue('six-ko:4');
    expect(within(loserSection).getByRole('combobox', { name: '2번 자리' })).toHaveValue('six-ko:5');
    expect(within(loserSection).getByRole('combobox', { name: '3번 자리' })).toHaveValue('six-ko:6');

    // 시드 직행 합류 본선에서 자리 방식을 전환할 수 있다
    fireEvent.click(screen.getByRole('button', { name: '예선 토너먼트 + 시드 직행 합류 본선' }));
    await screen.findByText('모집 6팀 · 2단계 · 예상 6경기');
    const mainDetails = screen.getByText('본선 4강 토너먼트 · 4팀 · 토너먼트').closest('details')!;
    const seat3Group = within(mainDetails).getByRole('radiogroup', { name: '3번 자리 참가 방식' });
    expect(within(seat3Group).getByRole('radio', { name: /시드 직행/ })).toHaveAttribute('aria-checked', 'true');
    // 자동 연결 시 시드 직행 자리는 덮어쓰지 않고 1~2번 자리만 채운다
    fireEvent.click(within(mainDetails).getByRole('button', { name: '이전 단계 순위로 자동 연결' }));
    expect(within(seat3Group).getByRole('radio', { name: /시드 직행/ })).toHaveAttribute('aria-checked', 'true');
    expect(within(mainDetails).getByRole('combobox', { name: '1번 자리' })).toHaveValue('qual-ko:1');
    expect(within(mainDetails).getByRole('combobox', { name: '2번 자리' })).toHaveValue('qual-ko:2');
  });

  it('knockoutStopAt 중도 종료를 선택하면 경기 수와 3·4위전 비활성화가 즉시 반영된다', () => {
    render(<Editor />);
    fireEvent.change(screen.getByRole('combobox', { name: '경기 방식' }), { target: { value: 'knockout' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: '참가 자리 수' }), { target: { value: '6' } });
    const stopSelect = screen.getByRole('combobox', { name: /중도 종료/ });
    fireEvent.change(stopSelect, { target: { value: '3' } });
    expect(screen.getByRole('status')).toHaveTextContent('모집 6팀 · 1단계 · 예상 3경기');
    expect(screen.getByRole('checkbox', { name: '3·4위전 진행' })).toBeDisabled();
    expect(screen.getByText(/6팀 중 3경기만 치러 승자 3팀\(1~3위\)·패자 3팀\(4~6위\)/)).toBeInTheDocument();
  });
});
