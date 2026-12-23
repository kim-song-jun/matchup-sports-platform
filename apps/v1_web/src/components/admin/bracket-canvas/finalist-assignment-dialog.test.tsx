import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinalistPreview, FinalistAssignmentInput } from '@/types/finalist-assignment';
const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api-client', async (original) => ({ ...await original<typeof import('@/lib/api-client')>(), v1Get: get, v1Post: post }));
import { FinalistAssignmentDialog } from './finalist-assignment-dialog';
function preview(): FinalistPreview {
  return { version: 'a'.repeat(64), blockedReason: null,
    groups: [4, 4, 3, 3].map((size, i) => ({ id: `g${i}`, name: `${i}조`, advanceCount: 2, complete: true, ranks: [],
      teams: Array.from({ length: size }, (_, j) => ({ registrationId: `g${i}-${j}`, teamName: `팀${i}-${j}`, position: j + 1, points: 6 - j, goalsFor: 3, goalsAgainst: j })) })),
    targets: Array.from({ length: 8 }, (_, i) => ({ fixtureId: `f${Math.floor(i / 2)}`, side: i % 2 ? 'AWAY' : 'HOME', label: `8강 자리${i}`, groupId: 'q', slotId: null, currentRegistrationId: null })),
  };
}
function setup(data = preview(), supportsRound12 = false) {
  get.mockResolvedValue(data); post.mockResolvedValue({ assignments: [] });
  const onClose = vi.fn(); const showToast = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><FinalistAssignmentDialog tournamentId="t1" supportsRound12={supportsRound12} onClose={onClose} showToast={showToast} /></QueryClientProvider>);
  return { onClose, showToast, client };
}
const save = () => screen.getByRole('button', { name: /배정 저장 ·/ });
beforeEach(() => { get.mockReset(); post.mockReset(); });
describe('결선 진출팀 배정', () => {
  it('창 설명은 공식 성적표가 그대로라는 것과 배정이 자동으로 바뀌지 않는다는 것만 말한다', async () => {
    setup();
    await screen.findByRole('button', { name: '0조 팀0-2 올리기' });
    expect(screen.getByText('바꿔도 공식 성적표는 그대로예요. 저장 뒤 결과가 고쳐져도 배정은 자동으로 안 바뀌어요.')).toBeInTheDocument();
    expect(screen.queryByText(/결선 배정안을 조정해요/)).not.toBeInTheDocument();
  });
  it.each([false, true])('6팀 교차 초안을 만들고 수동 교환 여부(%s)를 그대로 저장한다', async (manual) => {
    const data = preview();
    data.groups = data.groups.slice(0, 2).map(group => ({ ...group, advanceCount: 3 }));
    data.targets = [
      { fixtureId: 'p1', side: 'HOME', sourceGroupId: 'g0', sourceRank: 2 },
      { fixtureId: 'p1', side: 'AWAY', sourceGroupId: 'g1', sourceRank: 3 },
      { fixtureId: 'p2', side: 'HOME', sourceGroupId: 'g1', sourceRank: 2 },
      { fixtureId: 'p2', side: 'AWAY', sourceGroupId: 'g0', sourceRank: 3 },
      { fixtureId: 's1', side: 'HOME', sourceGroupId: 'g0', sourceRank: 1, opponentWinnerFixtureId: 'p1' },
      { fixtureId: 's2', side: 'AWAY', sourceGroupId: 'g1', sourceRank: 1, opponentWinnerFixtureId: 'p2' },
    ].map(target => ({ label: target.fixtureId + target.side, groupId: null, slotId: null, currentRegistrationId: null, ...target })) as FinalistPreview['targets'];
    setup(data);
    fireEvent.click(await screen.findByRole('button', { name: '조별 교차 자동 배정' }));
    expect(screen.getByLabelText('s1HOME')).toHaveValue('g0-0');
    expect(screen.getByLabelText('s2AWAY')).toHaveValue('g1-0');
    expect(screen.getByLabelText('p1HOME')).toHaveValue('g1-1');
    expect(screen.getByLabelText('p1AWAY')).toHaveValue('g0-2');
    expect(post).not.toHaveBeenCalled();
    if (manual) {
      fireEvent.change(screen.getByLabelText('p1HOME'), { target: { value: 'g0-1' } });
      expect(screen.getByLabelText('p2HOME')).toHaveValue('g1-1');
      fireEvent.click(screen.getByLabelText('동률·운영자 조정 및 최종 진출팀 배치를 확인했어요.'));
    }
    fireEvent.click(save());
    const confirm = await screen.findByRole('dialog', { name: '결선 배정 저장' });
    fireEvent.click(within(confirm).getByRole('button', { name: '배정 저장' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][1].assignments.map((row: { registrationId: string }) => row.registrationId)).toEqual(manual
      ? ['g0-1', 'g0-2', 'g1-1', 'g1-2', 'g0-0', 'g1-0'] : ['g1-1', 'g0-2', 'g0-1', 'g1-2', 'g0-0', 'g1-0']);
  });
  it('템플릿 없는 14팀 대진을 공식 순위에서 자동 배정하고 실제 API payload로 저장한다', async () => {
    const { onClose, showToast } = setup();
    await screen.findByRole('button', { name: '조별 교차 자동 배정' });
    expect(get).toHaveBeenCalledWith('/admin/tournaments/t1/bracket/finalist-preview');
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '조별 교차 자동 배정' }));
    expect(save()).toBeEnabled(); fireEvent.click(save());
    const confirm = await screen.findByRole('dialog', { name: '결선 배정 저장' });
    fireEvent.click(within(confirm).getByRole('button', { name: '배정 저장' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const [url, input] = post.mock.calls[0] as [string, FinalistAssignmentInput];
    expect(url).toBe('/admin/tournaments/t1/bracket/finalist-assignments');
    expect(input.version).toBe('a'.repeat(64));
    expect(input.assignments).toHaveLength(8);
    expect(new Set(input.assignments.map((row) => row.registrationId)).size).toBe(8);
    expect(input.assignments.map((row) => row.fixtureId + row.side)).toEqual(preview().targets.map((target) => target.fixtureId + target.side));
    await waitFor(() => expect(onClose).toHaveBeenCalled()); expect(showToast).toHaveBeenCalledWith('결선 8자리의 팀을 배정했어요.', 'success');
  });
  it('자동 배정 후 수동 선택 시 자리를 교환하고 운영자 확인을 받는다', async () => {
    setup(); await screen.findByRole('button', { name: '시드순 자동 배정' });
    fireEvent.click(screen.getByRole('button', { name: '시드순 자동 배정' }));
    const first = screen.getByLabelText('8강 자리0') as HTMLSelectElement;
    const second = screen.getByLabelText('8강 자리1') as HTMLSelectElement;
    const beforeFirst = first.value; const beforeSecond = second.value;
    fireEvent.change(first, { target: { value: beforeSecond } });
    expect(second.value).toBe(beforeFirst); expect(save()).toBeDisabled();
    fireEvent.click(screen.getByLabelText('동률·운영자 조정 및 최종 진출팀 배치를 확인했어요.'));
    expect(save()).toBeEnabled();
  });
  it('조별 공식 순위 표시를 유지하며 배정 순서만 바꾼다', async () => {
    setup(); await screen.findByRole('button', { name: '0조 팀0-2 올리기' });
    fireEvent.click(screen.getByRole('button', { name: '0조 팀0-2 올리기' }));
    fireEvent.click(screen.getByRole('button', { name: '조별 교차 자동 배정' }));
    const values = screen.getAllByRole('combobox').filter((el) => el.getAttribute('aria-label')?.startsWith('8강')).map((el) => (el as HTMLSelectElement).value);
    expect(values).toContain('g0-2'); expect(values).not.toContain('g0-1');
    expect(screen.getAllByText(/공식 3위 · 승점/).length).toBeGreaterThan(0);
    expect(save()).toBeDisabled();
  });
  it('서버가 미완료 또는 시작된 결선을 알리면 배정/저장을 차단한다', async () => {
    setup({ ...preview(), blockedReason: '공식 결과를 모두 확정해 주세요.' });
    await screen.findByText('공식 결과를 모두 확정해 주세요.');
    expect(screen.getByRole('button', { name: '조별 교차 자동 배정' })).toBeDisabled();
    expect(screen.getByLabelText('8강 자리0')).toBeDisabled(); expect(save()).toBeDisabled();
    expect(post).not.toHaveBeenCalled();
  });
  it('저장 실패를 표시하고 성공 알림이나 닫기를 실행하지 않는다', async () => {
    const { onClose, showToast } = setup(); post.mockRejectedValue(new Error('결과나 대진이 바뀌었어요.'));
    await screen.findByRole('button', { name: '조별 교차 자동 배정' });
    fireEvent.click(screen.getByRole('button', { name: '조별 교차 자동 배정' })); fireEvent.click(save());
    const dialog = await screen.findByRole('dialog', { name: '결선 배정 저장' });
    fireEvent.click(within(dialog).getByRole('button', { name: '배정 저장' }));
    await screen.findByRole('alert'); expect(onClose).not.toHaveBeenCalled(); expect(showToast).not.toHaveBeenCalled();
  });
  it('저장 뒤 순위가 바뀌면 기존 배정을 유지하고 재확인 안내를 표시한다', async () => {
    setup({ ...preview(), standingsChanged: true });
    await screen.findByText(/마지막 배정 이후 조별 순위나 결과가 바뀌었어요/);
    expect(post).not.toHaveBeenCalled();
  });
  it('12강 구성은 기존 전용 배정 흐름과 일반 배정을 선택할 수 있다', () => {
    setup(preview(), true);
    expect(screen.getByRole('button', { name: '12강 진출팀 자동 배정' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '일반 결선 · 자동·수동 배정' })).toBeEnabled();
    expect(get).not.toHaveBeenCalled();
  });
});

it('4강 네 자리와 별도로 각 조 3위를 배정하고 5·6위전 팀을 교환한다', async () => {
  const data = preview();
  data.groups = data.groups.slice(0, 2);
  data.targets = [[0, 1], [1, 2], [1, 1], [0, 2], [0, 3], [1, 3]].map(([group, rank], i) => ({
    ...data.targets[i], label: '자리' + i, sourceGroupId: 'g' + group, sourceRank: rank,
  }));
  setup(data);
  fireEvent.click(await screen.findByRole('button', { name: '조별 교차 자동 배정' }));
  expect(screen.getByLabelText('자리4')).toHaveValue('g0-2');
  expect(screen.getByLabelText('자리5')).toHaveValue('g1-2');
  fireEvent.change(screen.getByLabelText('자리4'), { target: { value: 'g1-2' } });
  expect(screen.getByLabelText('자리5')).toHaveValue('g0-2');
  expect(screen.getByLabelText('자리0')).toHaveValue('g0-0');
  fireEvent.change(screen.getByLabelText('경기 조합 교환 첫 번째'), { target: { value: 'f0' } });
  fireEvent.change(screen.getByLabelText('경기 조합 교환 두 번째'), { target: { value: 'f1' } });
  fireEvent.click(screen.getByRole('button', { name: '경기 조합 교환 미리보기' }));
  expect(screen.getByLabelText('자리0')).toHaveValue('g1-0');
  expect(screen.getByLabelText('자리1')).toHaveValue('g0-1');
  expect(screen.getByLabelText('자리4')).toHaveValue('g1-2');
});
