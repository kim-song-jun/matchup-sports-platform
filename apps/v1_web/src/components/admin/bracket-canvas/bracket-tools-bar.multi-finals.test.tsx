import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MultiFinalView } from '@/hooks/use-multi-finals';
import { makeBracket, makeGroup } from '@/test/bracket-canvas-fixtures';
import { installViewport } from '@/test/viewport';
import type { V1Tournament } from '@/types/api';
import { BracketToolsBar } from './bracket-tools-bar';
import { useBracketTools } from './use-bracket-tools';
import { useBracketViewControls } from './use-bracket-view-controls';

// 대진 조회까지 진짜다 — 첫 저장이 빈 대진을 채우는 순간에도 마법사가 이어지는지 본다.
vi.mock('next/navigation', () => ({ usePathname: () => '/admin/tournaments/t-1/bracket', useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }) }));

const tournament = { id: 't-1', format: 'league_knockouts', kind: 'regular_tournament', status: 'open', teamCount: 4, registrationDeadlineAt: null, bracketPublishedAt: null, bracketPublishScheduledAt: null, stagePlan: null } as unknown as V1Tournament;
const registrationsState = { status: 'success', truncated: false, refetchFailed: false, error: null, onRetry: vi.fn() } as const;
const groups = [{ id: 'g-1', name: 'A조', capacity: 4, legs: 1 as const }];
const unsaved: MultiFinalView = { revision: 0, groups: [], finals: [], registrations: [], generated: false };
const saved: MultiFinalView = { revision: 1, groups, generated: false, fixtureCount: 6, registrations: [], finals: [{ id: 'f-1', colorIndex: 0, name: '상위 토너먼트', capacity: 2, thirdPlace: false, rules: [], registrationIds: null, manual: false, standingsChanged: false, suggestedRegistrationIds: [], tiePicks: [], unresolved: [] }] };

let view: MultiFinalView = unsaved;
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: '2026-11-27T00:00:00Z' });
const base = '*/api/v1/admin/tournaments/t-1/bracket';
const server = setupServer(
  http.post('*/api/v1/logs/client-error', () => ok(null)),
  http.get(base, () => ok(view.groups.length ? makeBracket({ groups: [makeGroup({ id: 'g-1', name: 'A조', phase: 'group' })] }) : makeBracket())),
  http.get(`${base}/multi-finals`, () => ok(view)),
  http.post(`${base}/multi-finals/setup`, () => { view = saved; return ok(view); }),
  http.post(`${base}/multi-finals/preview`, () => ok({ revision: 1, previewHash: 'h', finals: view.finals, counts: { tournaments: 1, fixtures: 1, byes: 0 } })),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

let restore: (() => void) | null = null;
beforeEach(() => { view = unsaved; restore = installViewport(1440); });
afterEach(() => { cleanup(); server.resetHandlers(); restore?.(); });

function Tools() {
  const controls = useBracketViewControls();
  const tools = useBracketTools({ tournamentId: 't-1', tournament, registrations: [], registrationsState, canWrite: true, role: 'PLATFORM_OPS', showToast: vi.fn(), controls, view: 'canvas', onAssignmentModeChange: vi.fn() });
  return (
    <BracketToolsBar tools={tools} tournament={tournament} tournamentId="t-1" canWrite view="canvas" onViewChange={vi.fn()} controls={controls} showToast={vi.fn()}>
      {tools.isEmpty ? <button type="button" onClick={tools.openCreate}>빈 대진에서 만들기</button> : null}
    </BracketToolsBar>
  );
}
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><Tools /></QueryClientProvider>);
}
async function goToPreview() {
  fireEvent.click(await screen.findByRole('button', { name: '다음' }));
  fireEvent.click(await screen.findByRole('button', { name: '대진 미리보기' }));
}

describe('예선·토너먼트 대진 생성 마법사', () => {
  it('첫 저장으로 대진이 생겨도 처음 단계로 돌아가지 않고 결선 미리보기에 머문다', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: '빈 대진에서 만들기' }));
    await screen.findByRole('spinbutton', { name: '1번째 조 팀 수' });
    await goToPreview();

    expect(await screen.findByText('결선 대진 미리보기')).toBeInTheDocument();
    expect(await screen.findByRole('toolbar', { hidden: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '확인하고 결선 생성' })).toBeInTheDocument();
    expect(screen.queryByText(/기존 대진이 있어 예선 편성을 수정할 수 없어요/)).toBeNull();
  });

  it('예선만 저장된 대회에 다시 들어오면 「경기」 메뉴에서 열어 미리보기까지 이어 간다', async () => {
    view = saved;
    show();
    fireEvent.click(await screen.findByRole('button', { name: '경기' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /예선·토너먼트 대진 생성/ }));
    await screen.findByText(/기존 대진이 있어 예선 편성을 수정할 수 없어요/);
    await goToPreview();

    expect(await screen.findByText('결선 대진 미리보기')).toBeInTheDocument();
  });
});
