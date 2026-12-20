import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useV1AdminBracket } from '@/hooks/admin/use-v1-admin-tournaments';
import { makeBracket, makeFixture, makeGame, makeGroup } from '@/test/bracket-canvas-fixtures';
import type { V1AdminBracketFixture } from '@/types/api';
import { GroupFixtureTeamControls } from './group-fixture-team-controls';
import { GroupFixtureTeamSwap } from './group-fixture-team-swap';

vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn(), replace: vi.fn() }) }));
let fixtures: V1AdminBracketFixture[];
let requests: unknown[];
let reject = false;
const toast = vi.fn(), closed = vi.fn();
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data });
const server = setupServer(
  http.post('*/api/v1/logs/client-error', () => ok({})),
  http.get('*/api/v1/admin/tournaments/t-1/bracket', () => ok(makeBracket({ fixtures }))),
  http.post('*/api/v1/admin/tournaments/t-1/group-fixture-team-swap', async ({ request }) => {
    requests.push(await request.json());
    if (reject) return HttpResponse.json({ status: 'error', code: 'ASSIGNMENT_STALE', message: '팀 배정이 변경됐어요.' }, { status: 409 });
    const [a, b] = fixtures;
    fixtures = [{ ...a, homeRegistrationId: b.homeRegistrationId, awayRegistrationId: b.awayRegistrationId,
      homeTeamName: b.homeTeamName, awayTeamName: b.awayTeamName },
    { ...b, homeRegistrationId: a.homeRegistrationId, awayRegistrationId: a.awayRegistrationId,
      homeTeamName: a.homeTeamName, awayTeamName: a.awayTeamName }, ...fixtures.slice(2)];
    return ok({ fixtureIds: [a.id, b.id] });
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
afterEach(() => { cleanup(); server.resetHandlers(); });
beforeEach(() => {
  vi.clearAllMocks(); requests = []; reject = false;
  fixtures = [makeFixture({ id: 'f1', groupId: 'g1', fixtureNumber: 1, homeRegistrationId: 'r1', awayRegistrationId: 'r2',
    homeTeamName: '서울', awayTeamName: '부산', game: makeGame(), scheduledAt: '2026-12-01T10:00:00Z', venue: 'A구장' }),
  makeFixture({ id: 'f2', groupId: 'g1', fixtureNumber: 2, homeRegistrationId: 'r3', awayRegistrationId: 'r4',
    homeTeamName: '대구', awayTeamName: '인천', game: makeGame({ id: 'game-2' }) }),
  makeFixture({ id: 'other', groupId: 'g2', fixtureNumber: 3, game: makeGame({ id: 'game-3' }) })];
});
function Host({ track = 'overall', canWrite = true, top = false }: { track?: string; canWrite?: boolean; top?: boolean }) {
  const query = useV1AdminBracket('t-1');
  if (!query.data) return null;
  const groups = [makeGroup({ id: 'g1', name: 'A조', phase: 'group', bracketTrack: track }), makeGroup({ id: 'g2', name: 'B조', phase: 'group' })];
  const rows = query.data.fixtures;
  return <>
    <output aria-label="현재 홈 팀">{rows[0]?.homeTeamName}</output>
    {top ? <GroupFixtureTeamSwap tournamentId="t-1" groups={groups} fixtures={rows} teamNames={f => `${f.homeTeamName} vs ${f.awayTeamName}`} showToast={toast} />
      : rows[0] ? <GroupFixtureTeamControls tournamentId="t-1" fixture={rows[0]} fixtures={rows} groups={groups} slots={[]} canWrite={canWrite} showToast={toast} onSwapped={closed} /> : null}
  </>;
}
function show(props: Parameters<typeof Host>[0] = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><Host {...props} /></QueryClientProvider>);
  return userEvent.setup();
}
async function openPreview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '팀 조합 교환' }));
  expect(screen.queryByRole('button', { name: /3번 경기/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /2번 경기/ }));
  return screen.findByRole('dialog', { name: '두 경기의 팀 조합을 교환할까요?' });
}
describe('모든 조별 경기의 팀 교환', () => {
  it.each(['overall', 'stage:preliminary', 'stage:main-league'])('%s 조는 현재 경기에서 같은 조만 골라 확인·저장하고 최신 배정을 다시 읽는다', async track => {
    const user = show({ track });
    const dialog = await openPreview(user);
    expect(requests).toHaveLength(0);
    expect(within(dialog).getByText(/경기 번호, 시간, 구장은 유지/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '팀 조합 교환하기' }));
    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
    expect(requests).toEqual([{ firstFixtureId: 'f1', secondFixtureId: 'f2', firstAssignment: 'r1|r2||', secondAssignment: 'r3|r4||' }]);
    expect(screen.getByLabelText('현재 홈 팀')).toHaveTextContent('대구');
    expect(fixtures[0]).toMatchObject({ scheduledAt: '2026-12-01T10:00:00Z', venue: 'A구장', fixtureNumber: 1 });
  });
  it('확인 취소는 요청 없이 선택 화면에 남는다', async () => {
    const user = show(); const dialog = await openPreview(user);
    await user.click(within(dialog).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(requests).toHaveLength(0); expect(closed).not.toHaveBeenCalled();
  });
  it('서버가 이전 배정을 거절하면 실제 오류를 알리고 상세를 성공처럼 닫지 않는다', async () => {
    reject = true; const user = show(); const dialog = await openPreview(user);
    await user.click(within(dialog).getByRole('button', { name: '팀 조합 교환하기' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('팀 배정이 변경됐어요.', 'error'));
    expect(closed).not.toHaveBeenCalled(); expect(screen.getByLabelText('현재 홈 팀')).toHaveTextContent('서울');
  });
  it.each(['LIVE', 'ENDED', 'CANCELLED'] as const)('%s 경기에는 교환 불가 사유를 표시한다', async state => {
    fixtures[0] = { ...fixtures[0], game: makeGame({ state }) }; show();
    expect(await screen.findByRole('button', { name: '팀 조합 교환' })).toBeDisabled();
    expect(screen.getByText(/시작됐거나 결과·기록이 있는/)).toBeInTheDocument();
  });
  it('상대 경기가 없을 때 상단 액션과 이유가 남는다', async () => {
    fixtures = fixtures.slice(0, 1); show({ top: true });
    expect(await screen.findByRole('button', { name: '팀 조합 교환' })).toBeDisabled();
    expect(screen.getByText(/두 개 이상 있어야/)).toBeInTheDocument();
  });
  it('단계형 조에는 개별 참가팀 관리 경로도 제공한다', async () => {
    show({ track: 'stage:preliminary' });
    expect(await screen.findByText(/팀 채우기 → 단계·진출팀 관리/)).toBeInTheDocument();
  });
  it('읽기 전용 사용자는 쓰기 진입점을 받지 않는다', async () => {
    show({ canWrite: false }); await screen.findByLabelText('현재 홈 팀');
    expect(screen.queryByRole('button', { name: '팀 조합 교환' })).not.toBeInTheDocument(); expect(requests).toHaveLength(0);
  });
});
