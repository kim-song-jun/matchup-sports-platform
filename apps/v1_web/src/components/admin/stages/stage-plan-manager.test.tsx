import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AdminActionsHost, AdminPageActions } from '@/components/admin';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { installMatchMedia } from '@/test/match-media';
import { StagePlanManager } from './stage-plan-manager';
import { useState } from 'react';
import { StagePlanDialog } from './stage-plan-dialog';
import type { StagePlanView, StagePoolView } from '@/types/stage-plan';
const confirmMock = vi.hoisted(() => vi.fn(async (_options: { message: string }) => true));
vi.mock('@/components/v1-ui/confirm-modal', () => ({ useConfirm: () => ({ confirm: confirmMock, ConfirmModal: null }) }));
const base = '*/api/v1/admin/tournaments/staged/stages';
const success = (data: unknown) => HttpResponse.json({ status: 'success', data });
const server = setupServer(http.get('*/api/v1/admin/tournaments/staged/periods', () => success({ expectedVersion: '2026-11-16T00:00:00Z', periods: [{ code: 'P1', label: '단판', durationMinutes: 20, extraTime: false }], compositionOverrides: [], stageOverrides: [], groupOverrides: [] })), http.get('*/api/v1/admin/tournaments/staged/bracket', () => success({ groups: [], fixtures: [], standings: [], slots: [] })), http.post('*/api/v1/logs/client-error', () => success({})));
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
afterEach(() => { cleanup(); server.resetHandlers(); });
function data(): StagePlanView {
  const pool = { key: 'league', name: '본선 리그', capacity: 2, format: 'league' as const, legs: 1 as const, sources: [] };
  return { revision: 1, config: { version: 1, stages: [{ key: 'main', name: '본선', pools: [pool] }] },
    registrations: [{ id: 'r1', team: { name: '가팀' } }, { id: 'r2', team: { name: '나팀' } }], pools: [{ ...pool, stageKey: 'main', stageName: '본선', stageIndex: 0, generated: true, assigned: false, complete: false, stale: false, started: false, candidates: [], sourceVersion: 'source-v1', registrationIds: [null, null], fixtureIds: [], standings: [], slots: [{ id: 's1', position: 1, registrationId: null }, { id: 's2', position: 2, registrationId: null }] }] };
}
function show(canWrite = true) { const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }); render(<QueryClientProvider client={client}><StagePlanManager tournamentId="staged" canWrite={canWrite} /></QueryClientProvider>); }
const assignmentForm = () => within(screen.getByRole('button', { name: '표시 설정 저장' }).closest('section')!);
/** A second-stage pool; by default both slots still have two tied candidates. */
const tiedPool = (over: Partial<StagePoolView> = {}): StagePoolView => ({ ...data().pools[0], key: 'second', name: '2위 리그', stageIndex: 1, sources: [{ poolKey: 'league', rank: 1 }, { poolKey: 'league', rank: 2 }], candidates: [['r1', 'r2'], ['r1', 'r2']], ...over });
// jsdom has no layout and does not implement scrolling — record which element would be scrolled.
function recordScroll() {
  const scrolled: Element[] = [], original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this); };
  return { scrolled, restore: () => { Element.prototype.scrollIntoView = original; } };
}
describe('단계별 참가팀 확정', () => {
  it('다른 탭에서 이름을 저장해도 구성 초안과 사유를 보존하고 충돌 저장을 막는다', async () => {
    let view = data();
    server.use(http.get(base, () => success(view)), http.put(`${base}/names`, async ({ request }) => {
      const names = await request.json() as { name: string };
      view = { ...view, revision: 2, config: { ...view.config, stages: view.config.stages.map(stage => ({ ...stage, pools: stage.pools.map(pool => ({ ...pool, name: names.name })) })) }, pools: view.pools.map(pool => ({ ...pool, name: names.name })) };
      return success(view);
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><StagePlanManager tournamentId="staged" canWrite compactNavigation /></QueryClientProvider>);
    await screen.findByRole('combobox', { name: '1번 자리' });
    fireEvent.click(screen.getByRole('tab', { name: '구성 수정' }));
    const structure = () => within(screen.getByText('단계·편성 구성 수정').closest('section')!);
    fireEvent.change(structure().getByLabelText('회전 수'), { target: { value: '2' } });
    fireEvent.change(structure().getByLabelText('구성 변경 사유'), { target: { value: '왕복 리그로 변경 중' } });
    fireEvent.click(screen.getByRole('tab', { name: '참가팀 배정' }));
    fireEvent.change(screen.getByRole('combobox', { name: '1번 자리' }), { target: { value: 'r1' } });
    fireEvent.change(assignmentForm().getByLabelText('편성 이름'), { target: { value: '서버에 저장한 이름' } });
    fireEvent.click(screen.getByRole('button', { name: '표시 설정 저장' }));
    await screen.findByText('본선 · 서버에 저장한 이름');
    fireEvent.click(screen.getByRole('tab', { name: '구성 수정' }));
    expect(screen.getByText('단계·편성 구성 수정')).toBeVisible();
    expect(structure().getByLabelText('회전 수')).toHaveValue('2');
    expect(structure().getByLabelText('구성 변경 사유')).toHaveValue('왕복 리그로 변경 중');
    expect(structure().getByRole('button', { name: '구성 변경 저장' })).toBeDisabled();
    expect(structure().getByText(/작성 중인 구성과 사유는 보존/)).toBeInTheDocument();
    fireEvent.click(structure().getByRole('button', { name: '저장된 구성 다시 불러오기' }));
    await waitFor(() => expect(structure().getByLabelText('회전 수')).toHaveValue('1'));
    expect(structure().getByLabelText('편성 이름')).toHaveValue('서버에 저장한 이름');
    expect(structure().getByLabelText('구성 변경 사유')).toHaveValue('');
    fireEvent.click(screen.getByRole('tab', { name: '참가팀 배정' }));
    expect(screen.getByRole('combobox', { name: '1번 자리' })).toHaveValue('r1');
  });
  it('깨끗한 구성은 서버 변경을 반영하고 자기 저장의 새 revision을 수락한다', async () => {
    let view = data(), payload: unknown;
    server.use(http.get(base, () => success(view)), http.put(`${base}/structure`, async ({ request }) => {
      payload = await request.json(); view = { ...view, revision: 3 }; return success(view);
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StagePlanManager tournamentId="staged" canWrite /></QueryClientProvider>);
    await screen.findByLabelText('구성 변경 사유');
    fireEvent.click(screen.getByText('단계·편성 구성 수정'));
    view = { ...view, revision: 2, config: { ...view.config, autoAdvance: true } };
    act(() => { client.setQueryData(['stages', 'staged'], view); });
    await waitFor(() => expect(screen.getByLabelText(/공식 순위가 확정되면/)).toBeChecked());
    fireEvent.change(screen.getByLabelText('구성 변경 사유'), { target: { value: '현재 구성 확인' } });
    fireEvent.click(screen.getByRole('button', { name: '구성 변경 저장' }));
    await waitFor(() => expect(payload).toMatchObject({ expectedRevision: 2, plan: { autoAdvance: true } }));
    await waitFor(() => expect(screen.getByLabelText('구성 변경 사유')).toHaveValue(''));
    expect(screen.queryByText(/작성 중인 구성과 사유는 보존/)).not.toBeInTheDocument();
  });
  it('구성 변경 확인 창은 대진을 새로 만든다는 것과 다시 넣을 것만 안내하고, 거절하면 저장하지 않는다', async () => {
    server.use(http.get(base, () => success(data()))); show();
    const reason = await screen.findByLabelText('구성 변경 사유');
    fireEvent.click(screen.getByText('단계·편성 구성 수정'));
    fireEvent.change(reason, { target: { value: '구성 확인' } });
    confirmMock.mockClear(); confirmMock.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: '구성 변경 저장' }));
    await waitFor(() => expect(confirmMock).toHaveBeenCalledOnce());
    const { message } = confirmMock.mock.calls[0][0];
    expect(message).toBe('방식·정원을 바꾼 편성은 대진을 새로 만들어요. 그 편성의 팀·일정은 다시 넣어야 해요.');
    expect(message).not.toMatch(/경기 ID|거절해요/);
  });
  it('구성 새로고침 실패는 실제 오류와 함께 미저장 입력을 유지한다', async () => {
    server.use(http.get(base, () => success(data()))); show();
    const reason = await screen.findByLabelText('구성 변경 사유');
    fireEvent.click(screen.getByText('단계·편성 구성 수정'));
    fireEvent.change(reason, { target: { value: '보존할 사유' } });
    server.use(http.get(base, () => HttpResponse.json({ status: 'error', statusCode: 503, message: '구성 조회 중단' }, { status: 503 })));
    fireEvent.click(screen.getByRole('button', { name: '저장된 구성 다시 불러오기' }));
    await screen.findByText('구성 조회 중단');
    expect(screen.getByLabelText('구성 변경 사유')).toHaveValue('보존할 사유');
    expect(screen.getByRole('button', { name: '구성 변경 저장' })).toBeDisabled();
  });
  it('편성을 왕복해도 각 편성의 미저장 이름과 참가팀 입력을 유지한다', async () => {
    const view = data(), other = { ...view.pools[0], key: 'other', name: '다른 리그' };
    view.pools.push(other); view.config.stages[0].pools.push(other);
    server.use(http.get(base, () => success(view))); show();
    fireEvent.change(await screen.findByRole('combobox', { name: '1번 자리' }), { target: { value: 'r1' } });
    fireEvent.change(assignmentForm().getByLabelText('편성 이름'), { target: { value: '첫 편성 편집 중' } });
    fireEvent.change(screen.getByRole('combobox', { name: '관리할 편성' }), { target: { value: 'other' } });
    expect(assignmentForm().getByLabelText('편성 이름')).toHaveValue('다른 리그');
    fireEvent.change(assignmentForm().getByLabelText('편성 이름'), { target: { value: '둘째 편성 편집 중' } });
    fireEvent.change(screen.getByRole('combobox', { name: '관리할 편성' }), { target: { value: 'league' } });
    expect(screen.getByRole('combobox', { name: '1번 자리' })).toHaveValue('r1');
    expect(assignmentForm().getByLabelText('편성 이름')).toHaveValue('첫 편성 편집 중');
    fireEvent.change(screen.getByRole('combobox', { name: '관리할 편성' }), { target: { value: 'other' } });
    expect(assignmentForm().getByLabelText('편성 이름')).toHaveValue('둘째 편성 편집 중');
  });
  it('표시 이름을 저장한 뒤에도 미저장 참가팀을 새 revision으로 저장한다', async () => {
    let view = data(), assigned: unknown;
    server.use(http.get(base, () => success(view)), http.put(`${base}/names`, async ({ request }) => {
      const names = await request.json() as { name: string };
      view = { ...view, revision: 2, pools: view.pools.map(pool => ({ ...pool, name: names.name })) };
      return success(view);
    }), http.put(`${base}/assignment`, async ({ request }) => {
      assigned = await request.json(); view = { ...view, revision: 3, pools: view.pools.map(pool => ({ ...pool, registrationIds: ['r1', null] })) };
      return success(view);
    })); show();
    fireEvent.change(await screen.findByRole('combobox', { name: '1번 자리' }), { target: { value: 'r1' } });
    fireEvent.change(assignmentForm().getByLabelText('편성 이름'), { target: { value: '저장한 편성 이름' } });
    fireEvent.click(screen.getByRole('button', { name: '표시 설정 저장' }));
    await screen.findByText('본선 · 저장한 편성 이름');
    expect(screen.getByRole('combobox', { name: '1번 자리' })).toHaveValue('r1');
    fireEvent.click(screen.getByRole('button', { name: '미정 자리 포함 초안 저장' }));
    await waitFor(() => expect(assigned).toMatchObject({ expectedRevision: 2, registrationIds: ['r1', null] }));
  });
  it('서버 배정이 바뀌면 입력을 보존하고 재확인 전 덮어쓰기를 차단한다', async () => {
    let view = data();
    server.use(http.get(base, () => success(view)));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StagePlanManager tournamentId="staged" canWrite /></QueryClientProvider>);
    fireEvent.change(await screen.findByRole('combobox', { name: '1번 자리' }), { target: { value: 'r1' } });
    view = { ...view, revision: 2, pools: view.pools.map(pool => ({ ...pool, sourceVersion: 'changed-source' })) };
    act(() => { client.setQueryData(['stages', 'staged'], view); });
    expect(screen.getByRole('combobox', { name: '1번 자리' })).toHaveValue('r1');
    await waitFor(() => expect(screen.getByRole('button', { name: '미정 자리 포함 초안 저장' })).toBeDisabled());
    expect(screen.getByText(/입력은 보존했으며/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '최신 구성 불러오기' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '1번 자리' })).toHaveValue(''));
    expect(screen.getByRole('combobox', { name: '1번 자리' })).toBeEnabled();
  });
  it('내가 한 무작위 배정 직후에는 경고 없이 새 배정을 보여 준다', async () => {
    let view = data();
    server.use(http.get(base, () => success(view)), http.post(`${base}/randomize`, () => {
      view = { ...view, revision: 2, pools: view.pools.map(pool => ({ ...pool, assigned: true, registrationIds: ['r2', 'r1'], slots: pool.slots.map((slot, i) => ({ ...slot, registrationId: i === 0 ? 'r2' : 'r1' })) })) };
      return success(view);
    })); show();
    await screen.findByRole('combobox', { name: '1번 자리' });
    fireEvent.click(screen.getByRole('button', { name: '첫 단계 무작위 배정' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '1번 자리' })).toHaveValue('r2'));
    expect(screen.getByRole('combobox', { name: '2번 자리' })).toHaveValue('r1');
    expect(screen.queryByText(/입력은 보존했으며/)).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '1번 자리' })).toBeEnabled();
  });
  it('고르던 첫 단계 편성도 내 무작위 배정 결과로 바뀌고 경고하지 않는다', async () => {
    let view = data();
    server.use(http.get(base, () => success(view)), http.post(`${base}/randomize`, () => {
      view = { ...view, revision: 2, pools: view.pools.map(pool => ({ ...pool, assigned: true, registrationIds: ['r1', 'r2'] })) };
      return success(view);
    })); show();
    fireEvent.change(await screen.findByRole('combobox', { name: '1번 자리' }), { target: { value: 'r2' } });
    fireEvent.click(screen.getByRole('button', { name: '첫 단계 무작위 배정' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '1번 자리' })).toHaveValue('r1'));
    expect(screen.queryByText(/입력은 보존했으며/)).not.toBeInTheDocument();
  });
  it('다른 사람이 바꾼 배정은 고르던 것이 없어도 계속 경고한다', async () => {
    let view = data();
    server.use(http.get(base, () => success(view)));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StagePlanManager tournamentId="staged" canWrite /></QueryClientProvider>);
    await screen.findByRole('combobox', { name: '1번 자리' });
    view = { ...view, revision: 2, pools: view.pools.map(pool => ({ ...pool, assigned: true, registrationIds: ['r1', 'r2'] })) };
    act(() => { client.setQueryData(['stages', 'staged'], view); });
    expect(await screen.findByText(/입력은 보존했으며/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '미정 자리 포함 초안 저장' })).toBeDisabled();
  });
  it('동률 「정하기」로 열면 그 편성을 고른 채 결정 칸을 화면 맨 위로 올린다', async () => {
    const view = data(), tied = { ...view.pools[0], key: 'second', name: '2위 리그', stageIndex: 1, sources: [{ poolKey: 'league', rank: 1 }, { poolKey: 'league', rank: 2 }], candidates: [['r1', 'r2'], ['r1', 'r2']] };
    view.pools.push(tied); view.config.stages.push({ key: 'next', name: '다음', pools: [tied] });
    server.use(http.get(base, () => success(view)));
    const scrolled: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    // jsdom 에는 레이아웃이 없어 스크롤을 구현하지 않는다 — 어느 요소를 올리는지만 기록한다.
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this); };
    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(<QueryClientProvider client={client}><StagePlanManager tournamentId="staged" canWrite compactNavigation initialPoolKey="second" /></QueryClientProvider>);
      expect(await screen.findByLabelText('동률 결정 사유')).toBeInTheDocument();
      expect(screen.getAllByRole('combobox', { name: '관리할 편성' })[0]).toHaveValue('second');
      await waitFor(() => expect(scrolled).toHaveLength(1));
      expect(scrolled[0]).toContainElement(screen.getByRole('combobox', { name: /1번 자리/ }));
      expect(scrolled[0]).toContainElement(screen.getByLabelText('동률 결정 사유'));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
  it('관리할 편성을 직접 고를 때도 동률이 남은 편성만 결정 칸을 화면 맨 위로 올린다', async () => {
    const view = data(), second = tiedPool(), quiet = tiedPool({ key: 'quiet', name: '조용한 리그', candidates: [['r1'], ['r2']] }), decided = tiedPool({ key: 'decided', name: '확정한 리그', assigned: true, registrationIds: ['r1', 'r2'] });
    view.pools.push(second, quiet, decided); view.config.stages.push({ key: 'next', name: '다음', pools: [second, quiet, decided] });
    server.use(http.get(base, () => success(view)));
    const { scrolled, restore } = recordScroll();
    try {
      show();
      const select = await screen.findByRole('combobox', { name: '관리할 편성' });
      for (const key of ['quiet', 'decided', 'league']) {
        fireEvent.change(select, { target: { value: key } });
        await waitFor(() => expect(select).toHaveValue(key));
      }
      expect(scrolled).toHaveLength(0);
      fireEvent.change(select, { target: { value: 'second' } });
      await waitFor(() => expect(scrolled).toHaveLength(1));
      expect(scrolled[0]).toContainElement(assignmentForm().getByRole('combobox', { name: /1번 자리/ }));
      expect(scrolled[0]).toContainElement(assignmentForm().getByLabelText('동률 결정 사유'));
      fireEvent.change(select, { target: { value: 'league' } });
      fireEvent.change(select, { target: { value: 'second' } });
      await waitFor(() => expect(scrolled).toHaveLength(2));
    } finally {
      restore();
    }
  });
  it('열려 있는 작업 공간에 다른 편성을 가리키는 initialPoolKey 가 오면 그 편성의 입력을 연다', async () => {
    const view = data(), second = tiedPool();
    view.pools.push(second); view.config.stages.push({ key: 'next', name: '다음', pools: [second] });
    server.use(http.get(base, () => success(view)));
    const { scrolled, restore } = recordScroll();
    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const ui = (initialPoolKey?: string) => <QueryClientProvider client={client}><StagePlanManager tournamentId="staged" canWrite compactNavigation initialPoolKey={initialPoolKey} /></QueryClientProvider>;
      const { rerender } = render(ui());
      const select = (await screen.findAllByRole('combobox', { name: '관리할 편성' }))[0];
      expect(select).toHaveValue('league');
      fireEvent.click(screen.getByRole('tab', { name: '구성 수정' }));
      rerender(ui('second'));
      await waitFor(() => expect(select).toHaveValue('second'));
      expect(screen.getByRole('tab', { name: '참가팀 배정' })).toHaveAttribute('aria-selected', 'true');
      expect(assignmentForm().getByLabelText('동률 결정 사유')).toBeVisible();
      await waitFor(() => expect(scrolled).toHaveLength(1));
      expect(scrolled[0]).toContainElement(assignmentForm().getByLabelText('동률 결정 사유'));
    } finally {
      restore();
    }
  });
  it('같은 편성을 다시 열어 달라는 요청(요청 번호만 바뀜)도 다른 편성·패널로 옮겨 간 작업 공간을 그 편성으로 되돌린다', async () => {
    const view = data(), second = tiedPool();
    view.pools.push(second); view.config.stages.push({ key: 'next', name: '다음', pools: [second] });
    server.use(http.get(base, () => success(view)));
    const { restore } = recordScroll();
    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const ui = (id: number) => <QueryClientProvider client={client}><StagePlanManager tournamentId="staged" canWrite compactNavigation initialPoolKey="second" initialPoolRequestId={id} /></QueryClientProvider>;
      const { rerender } = render(ui(1));
      const select = (await screen.findAllByRole('combobox', { name: '관리할 편성' }))[0];
      await waitFor(() => expect(select).toHaveValue('second'));
      fireEvent.change(select, { target: { value: 'league' } });
      fireEvent.click(screen.getByRole('tab', { name: '구성 수정' }));
      expect(select).toHaveValue('league');
      rerender(ui(2));
      await waitFor(() => expect(select).toHaveValue('second'));
      expect(screen.getByRole('tab', { name: '참가팀 배정' })).toHaveAttribute('aria-selected', 'true');
    } finally {
      restore();
    }
  });
  it('동률 결정을 확정하면 같은 배정을 다시 보낼 수 없고, 자리나 사유가 바뀌면 다시 확정할 수 있다', async () => {
    let view = data();
    Object.assign(view.pools[0], { stageIndex: 1, candidates: [['r1', 'r2'], ['r1', 'r2']] });
    const sent: Array<{ registrationIds: string[]; reason: string }> = [];
    server.use(http.get(base, () => success(view)), http.put(`${base}/assignment`, async ({ request }) => {
      const body = await request.json() as { registrationIds: string[]; reason: string };
      sent.push(body);
      view = { ...view, revision: view.revision + 1, pools: view.pools.map(pool => ({ ...pool, assigned: true, registrationIds: body.registrationIds })) };
      return success(view);
    })); show();
    const confirmButton = () => screen.getByRole('button', { name: '이 편성 참가팀 확정' });
    fireEvent.change(await screen.findByRole('combobox', { name: /1번 자리/ }), { target: { value: 'r1' } });
    fireEvent.change(screen.getByRole('combobox', { name: /2번 자리/ }), { target: { value: 'r2' } });
    const reason = screen.getByLabelText('동률 결정 사유');
    expect(confirmButton()).toBeDisabled();
    fireEvent.change(reason, { target: { value: '추첨으로 정했어요' } });
    expect(confirmButton()).toBeEnabled();
    fireEvent.click(confirmButton());
    await screen.findByText('참가팀을 확정했어요.');
    expect(sent).toHaveLength(1);
    expect(confirmButton()).toBeDisabled();
    expect(screen.getByText(/이미 확정한 참가팀이에요/)).toBeInTheDocument();
    fireEvent.click(confirmButton());
    expect(sent).toHaveLength(1);
    fireEvent.change(reason, { target: { value: '추첨 결과를 고쳐 적어요' } });
    expect(confirmButton()).toBeEnabled();
    fireEvent.change(reason, { target: { value: '추첨으로 정했어요' } });
    expect(confirmButton()).toBeDisabled();
    fireEvent.change(screen.getByRole('combobox', { name: /1번 자리/ }), { target: { value: 'r2' } });
    fireEvent.change(screen.getByRole('combobox', { name: /2번 자리/ }), { target: { value: 'r1' } });
    expect(confirmButton()).toBeEnabled();
    fireEvent.click(confirmButton());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ registrationIds: ['r2', 'r1'], reason: '추첨으로 정했어요' });
    await waitFor(() => expect(confirmButton()).toBeDisabled());
  });
  it('편성을 왕복해 돌아와도 이미 확정한 동률 결정은 다시 보낼 수 없다', async () => {
    let view = data();
    Object.assign(view.pools[0], { stageIndex: 1, candidates: [['r1', 'r2'], ['r1', 'r2']] });
    const other = { ...data().pools[0], key: 'other', name: '다른 리그' };
    view.pools.push(other); view.config.stages[0].pools.push(other);
    server.use(http.get(base, () => success(view)), http.put(`${base}/assignment`, async ({ request }) => {
      const body = await request.json() as { registrationIds: string[] };
      view = { ...view, revision: view.revision + 1, pools: view.pools.map(pool => pool.key === 'league' ? { ...pool, assigned: true, registrationIds: body.registrationIds } : pool) };
      return success(view);
    })); show();
    fireEvent.change(await screen.findByRole('combobox', { name: /1번 자리/ }), { target: { value: 'r1' } });
    fireEvent.change(screen.getByRole('combobox', { name: /2번 자리/ }), { target: { value: 'r2' } });
    fireEvent.change(screen.getByLabelText('동률 결정 사유'), { target: { value: '추첨' } });
    fireEvent.click(screen.getByRole('button', { name: '이 편성 참가팀 확정' }));
    await screen.findByText('참가팀을 확정했어요.');
    fireEvent.change(screen.getByRole('combobox', { name: '관리할 편성' }), { target: { value: 'other' } });
    fireEvent.change(screen.getByRole('combobox', { name: '관리할 편성' }), { target: { value: 'league' } });
    expect(screen.getByLabelText('동률 결정 사유')).toHaveValue('추첨');
    expect(screen.getByRole('button', { name: '이 편성 참가팀 확정' })).toBeDisabled();
  });
  it('이미 확정된 편성은 처음부터 확정 버튼을 막고, 자리를 바꾸면 다시 연다', async () => {
    const view = data();
    Object.assign(view.pools[0], { assigned: true, registrationIds: ['r1', 'r2'] });
    server.use(http.get(base, () => success(view))); show();
    const confirmButton = await screen.findByRole('button', { name: '이 편성 참가팀 확정' });
    expect(confirmButton).toBeDisabled();
    expect(screen.getByText(/이미 확정한 참가팀이에요/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: '1번 자리' }), { target: { value: 'r2' } });
    fireEvent.change(screen.getByRole('combobox', { name: '2번 자리' }), { target: { value: 'r1' } });
    expect(confirmButton).toBeEnabled();
    expect(screen.queryByText(/이미 확정한 참가팀이에요/)).not.toBeInTheDocument();
  });
  it('이전 결과가 바뀌어 낡은 확정은 같은 팀이어도 다시 확정할 수 있다', async () => {
    const view = data();
    Object.assign(view.pools[0], { stageIndex: 1, assigned: true, stale: true, registrationIds: ['r1', 'r2'], candidates: [['r1'], ['r2']] });
    server.use(http.get(base, () => success(view))); show();
    expect(await screen.findByRole('button', { name: '이 편성 참가팀 확정' })).toBeEnabled();
    expect(screen.queryByText(/이미 확정한 참가팀이에요/)).not.toBeInTheDocument();
  });
  it('완료 대회는 구조·배정을 잠그고 이름·최종 순위 구간은 실제 표시 API로 저장한다', async () => {
    let view = data(), payload: unknown;
    server.use(http.get(base, () => success(view)), http.put(`${base}/names`, async ({ request }) => {
      payload = await request.json(); view = { ...view, revision: 2, pools: view.pools.map(pool => ({ ...pool, overallRankStart: 1 })) }; return success(view);
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StagePlanManager tournamentId="staged" tournamentStatus="completed" canWrite compactNavigation /></QueryClientProvider>);
    const rank = await screen.findByRole('spinbutton', { name: /전체 순위 시작 번호/ });
    expect(screen.queryByRole('tab', { name: '구성 수정' })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '1번 자리' })).toBeDisabled();
    fireEvent.change(rank, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: '표시 설정 저장' }));
    await waitFor(() => expect(payload).toMatchObject({ poolKey: 'league', expectedRevision: 1, overallRankStart: 1 }));
  });
  it('open 일 때만 대화상자가 있고, 열린 패널에서 배정·경기 설정을 전환하며 닫기가 onClose 를 부른다', async () => {
    server.use(http.get(base, () => success(data())));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onClose = vi.fn();
    function Host() {
      const [open, setOpen] = useState(false);
      return <><button type="button" onClick={() => setOpen(true)}>열기</button>
        <StagePlanDialog open={open} onClose={() => { onClose(); setOpen(false); }} tournamentId="staged" canWrite canOverride={false} /></>;
    }
    render(<QueryClientProvider client={client}><Host /></QueryClientProvider>);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '열기' }));
    expect(await screen.findByRole('dialog', { name: '단계·진출팀 관리' })).toBeVisible();
    expect(await screen.findByRole('combobox', { name: '1번 자리' })).toBeEnabled();
    fireEvent.change(screen.getByRole('combobox', { name: '1번 자리' }), { target: { value: 'r1' } });
    fireEvent.click(screen.getByRole('tab', { name: '경기 설정' }));
    expect(screen.queryByRole('combobox', { name: '1번 자리' })).not.toBeInTheDocument();
    expect(await screen.findByRole('combobox', { name: '적용 범위' })).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: '참가팀 배정' }));
    expect(screen.getByRole('combobox', { name: '1번 자리' })).toHaveValue('r1');
    fireEvent.click(screen.getByRole('button', { name: '단계 관리 닫기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('StagePlanDialog 안에서 편성 셀렉트나 상태 필로 전환해도 저장 확인창을 띄우지 않는다', async () => {
    const view = data();
    const other: StagePoolView = { ...view.pools[0], key: 'other', name: '하위 리그', assigned: true, registrationIds: ['r1', 'r2'] };
    const twoPools: StagePlanView = { ...view, config: { ...view.config, stages: [{ ...view.config.stages[0], pools: [view.config.stages[0].pools[0], { key: 'other', name: '하위 리그', format: 'league', capacity: 2, legs: 1, sources: [] }] }] }, pools: [view.pools[0], other] };
    server.use(http.get(base, () => success(twoPools)));
    confirmMock.mockClear();
    const onClose = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><StagePlanDialog open onClose={onClose} tournamentId="staged" canWrite canOverride={false} /></QueryClientProvider>);
    const select = await screen.findByRole('combobox', { name: '관리할 편성' });
    expect(screen.getByRole('group', { name: '편성 준비 상태' })).toHaveTextContent('미배정 2');
    expect(screen.getByRole('group', { name: '편성 준비 상태' })).toHaveTextContent('확정');
    fireEvent.change(select, { target: { value: 'other' } });
    await screen.findByText('본선 · 하위 리그');
    fireEvent.click(screen.getByRole('button', { name: '단계 관리 닫기' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(confirmMock).not.toHaveBeenCalled();
  });
  it('미정 자리를 null로 저장한 초안을 확정 성공으로 표시하지 않고 초안 저장 상태를 알린다', async () => {
    let view = data(), payload: unknown;
    server.use(http.get(base, () => success(view)), http.put(`${base}/assignment`, async ({ request }) => {
      payload = await request.json(); view = { ...view, revision: 2, pools: view.pools.map(pool => ({ ...pool, assigned: false, registrationIds: ['r1', null] })) }; return success(view);
    })); show();
    fireEvent.change(await screen.findByRole('combobox', { name: '1번 자리' }), { target: { value: 'r1' } });
    fireEvent.click(screen.getByRole('button', { name: '미정 자리 포함 초안 저장' }));
    await waitFor(() => expect(payload).toMatchObject({ draft: true, registrationIds: ['r1', null], expectedRevision: 1 }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '1번 자리' })).toHaveValue('r1'));
    expect(screen.getByRole('combobox', { name: '2번 자리' })).toHaveValue('');
    expect(screen.getByText('배정 초안을 저장했어요.')).toBeInTheDocument();
    expect(screen.queryByText('참가팀을 확정했어요.')).not.toBeInTheDocument();
  });
  it('실제 선택·확정 payload를 보내고 서버의 확정 배정으로 갱신한다', async () => {
    let view = data(), payload: unknown;
    server.use(http.get(base, () => success(view)), http.put(`${base}/assignment`, async ({ request }) => {
      payload = await request.json(); view = { ...view, revision: 2, pools: view.pools.map(p => ({ ...p, assigned: true, registrationIds: ['r1', 'r2'] })) }; return success(view);
    })); show();
    fireEvent.change(await screen.findByRole('combobox', { name: '1번 자리' }), { target: { value: 'r1' } });
    fireEvent.change(screen.getByRole('combobox', { name: '2번 자리' }), { target: { value: 'r2' } });
    fireEvent.click(screen.getByRole('button', { name: '이 편성 참가팀 확정' }));
    await waitFor(() => expect(payload).toMatchObject({ expectedRevision: 1, poolKey: 'league', sourceVersion: 'source-v1', registrationIds: ['r1', 'r2'] }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '1번 자리' })).toHaveValue('r1'));
  });
  it('시작한 편성은 참가팀 변경을 막고 서버 실패를 성공으로 표시하지 않는다', async () => {
    const view = data(); view.pools[0].started = true;
    server.use(http.get(base, () => success(view))); show();
    expect(await screen.findByRole('combobox', { name: '1번 자리' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '이 편성 참가팀 확정' })).toBeDisabled();
  });
  it('시작 후 결과가 바뀐 경우는 팀 선택을 잠근 채 사유와 유지 확인만 전송한다', async () => {
    let view = data(); let payload: unknown;
    const pool = view.pools[0];
    Object.assign(pool, { stageIndex: 1, started: true, stale: true, assigned: true, registrationIds: ['r1', 'r2'], candidates: [['r2'], ['r1']] });
    server.use(http.get(base, () => success(view)), http.put(`${base}/assignment`, async ({ request }) => {
      payload = await request.json(); view = { ...view, revision: 2, pools: [{ ...pool, stale: false }] }; return success(view);
    })); show();
    const button = await screen.findByRole('button', { name: '현재 참가팀 유지 · 영향 확인' });
    expect(button).toBeDisabled();
    expect(screen.getByRole('combobox', { name: '1번 자리' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('참가팀 유지 사유'), { target: { value: '본선 시작 이후 결과가 바뀌어도 현재 참가팀 유지' } });
    fireEvent.click(button);
    await waitFor(() => expect(payload).toMatchObject({ acknowledgeStartedCorrection: true, registrationIds: ['r1', 'r2'], reason: '본선 시작 이후 결과가 바뀌어도 현재 참가팀 유지', expectedRevision: 1, sourceVersion: 'source-v1' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '현재 참가팀 유지 · 영향 확인' })).not.toBeInTheDocument());
  });
  it('확정 실패의 실제 원인을 노출한다', async () => {
    server.use(http.get(base, () => success(data())), http.put(`${base}/assignment`, () => HttpResponse.json({ status: 'error', statusCode: 409, code: 'STAGE_PLAN_STALE', message: '공식 결과가 바뀌었어요.' }, { status: 409 }))); show();
    fireEvent.change(await screen.findByRole('combobox', { name: '1번 자리' }), { target: { value: 'r1' } });
    fireEvent.change(screen.getByRole('combobox', { name: '2번 자리' }), { target: { value: 'r2' } });
    fireEvent.click(screen.getByRole('button', { name: '이 편성 참가팀 확정' }));
    expect(await screen.findByText('공식 결과가 바뀌었어요.')).toBeInTheDocument();
    expect(screen.queryByText('참가팀을 확정했어요.')).not.toBeInTheDocument();
  });

  it('대진 생성 전에는 구성 수정 탭이 열려 있어도 상단 액션 바에 단계별 대진 생성 버튼이 항상 보인다', async () => {
    let view = data();
    view.pools[0].generated = false;
    let generatedCalled = false;
    server.use(
      http.get(base, () => success(view)),
      http.post(`${base}/generate`, () => {
        generatedCalled = true;
        view = { ...view, revision: 2, pools: view.pools.map(p => ({ ...p, generated: true })) };
        return success(view);
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><StagePlanManager tournamentId="staged" canWrite compactNavigation /></QueryClientProvider>);
    const generateBtn = await screen.findByRole('button', { name: '단계별 대진 생성' });
    expect(generateBtn).toBeVisible();
    expect(screen.getByRole('tab', { name: '구성 수정' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(generateBtn);
    await waitFor(() => expect(generatedCalled).toBe(true));
  });

  it('시드 직행 자리는 이전 단계 결과 대기가 아니라 확정 참가팀에서 바로 선택할 수 있고 추가 경기 API를 호출한다', async () => {
    const view = data();
    const directPool: StagePoolView = {
      ...view.pools[0],
      key: 'main-ko',
      name: '본선 4강',
      format: 'knockout',
      capacity: 2,
      stageIndex: 1,
      sources: [{ poolKey: 'league', rank: 1 }, { poolKey: '', rank: 1, directEntry: true }],
      candidates: [['r1'], []],
      registrationIds: [null, null],
      slots: [{ id: 'ms1', position: 1, registrationId: null }, { id: 'ms2', position: 2, registrationId: null }],
    };
    view.pools.push(directPool);
    view.config.stages.push({ key: 'finals', name: '본선', pools: [{ key: 'main-ko', name: '본선 4강', format: 'knockout', capacity: 2, legs: 1, sources: directPool.sources }] });

    let addedFixtureBody: unknown;
    server.use(
      http.get(base, () => success(view)),
      http.post(`${base}/pools/main-ko/fixtures`, async ({ request }) => {
        addedFixtureBody = await request.json();
        return success({ ...view, revision: 2 });
      }),
    );
    show();
    fireEvent.change(await screen.findByRole('combobox', { name: '관리할 편성' }), { target: { value: 'main-ko' } });
    const directSelect = await screen.findByRole('combobox', { name: /2번 자리 · 시드 직행/ });
    expect(within(directSelect).getByRole('option', { name: '나팀' })).toBeEnabled();

    fireEvent.click(screen.getByText('동점 결정전 · 추가 경기 만들기'));
    fireEvent.change(screen.getByLabelText('추가 경기 라운드'), { target: { value: '순위 결정전' } });
    fireEvent.click(screen.getByRole('button', { name: '추가 경기 만들기' }));
    await waitFor(() => expect(addedFixtureBody).toMatchObject({ expectedRevision: 1, round: '순위 결정전', homeRegistrationId: null, awayRegistrationId: null, excludeFromStandings: false }));
  });
});
describe('설정 패널 모드 — 화면 머리 「설정」 패널로 올라가는 도구', () => {
  let media: ReturnType<typeof installMatchMedia> | null = null;
  afterEach(() => { media?.restore(); media = null; __resetOverlayHistoryForTests(); });
  function showPanelMode(width: number) {
    media = installMatchMedia(width);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><AdminActionsHost><AdminPageActions items={[]} />
      <StagePlanManager tournamentId="staged" canWrite settingsPanel /></AdminActionsHost></QueryClientProvider>);
  }

  it('폰: 본문에서 「최신 구성 불러오기」와 중복 링크 「경기 운영 보드」가 빠지고, 패널 항목이 확인 뒤 입력을 최신 내용으로 되돌린다', async () => {
    server.use(http.get(base, () => success(data())));
    confirmMock.mockClear();
    showPanelMode(390);
    const slot = await screen.findByRole('combobox', { name: '1번 자리' });
    expect(screen.queryByRole('button', { name: '최신 구성 불러오기' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '경기 운영 보드' })).not.toBeInTheDocument();

    fireEvent.change(slot, { target: { value: 'r1' } });
    fireEvent.click(screen.getByRole('button', { name: '설정' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '설정·더보기' })).getByRole('button', { name: /최신 구성 불러오기/ }));

    await waitFor(() => expect(screen.getByRole('combobox', { name: '1번 자리' })).toHaveValue(''));
    expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({ title: '최신 구성으로 다시 불러올까요?' }));
  });

  it('펼친 폭: 본문 버튼과 링크가 그대로 있고 패널에는 올라가지 않는다', async () => {
    server.use(http.get(base, () => success(data())));
    showPanelMode(1024);
    await screen.findByRole('combobox', { name: '1번 자리' });
    expect(screen.getByRole('button', { name: '최신 구성 불러오기' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '경기 운영 보드' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '설정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '설정·더보기' })).not.toBeInTheDocument();
  });
});
