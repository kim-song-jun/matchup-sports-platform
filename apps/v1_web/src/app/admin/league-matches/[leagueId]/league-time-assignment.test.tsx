import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminActionsHost, AdminPageActions } from '@/components/admin';
import { LeagueTimeAssignment } from './league-time-assignment';
import { RegisteredFixtureTimePicker } from '@/components/admin/bracket-canvas/fixture-time-picker';
import type { V1LeagueFixture } from '@/types/league-match';
import { useState } from 'react';
import { formatKstDateShort, formatKstTime } from '@/lib/date-utils';

vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn(), replace: vi.fn() }), usePathname: () => '/admin/league-matches/l1/schedule' }));
const viewport = vi.hoisted(() => ({ wide: true }));
vi.mock('@/hooks/use-media-query', () => ({ MD_UP_MEDIA_QUERY: '(min-width: 768px)', useMediaQuery: () => viewport.wide }));
const stamp = '2026-11-21T01:00:00.000Z';
let items: { id: string; scheduledAt: string }[];
let fixture: V1LeagueFixture;
let patches: unknown[];
let fail: boolean;
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data });
const server = setupServer(
  http.post('*/api/v1/logs/client-error', () => ok({})),
  http.get('*/api/v1/tournament-ops/tournaments/l1/fields', () => ok({ items: [{ id: 'court2', name: 'B구장', active: true }] })),
  http.get('*/api/v1/admin/league-matches/l1/schedule-times', () => ok({ items })),
  http.post('*/api/v1/admin/league-matches/l1/schedule-times', async ({ request }) => {
    const input = await request.json() as { scheduledAt: string };
    const item = { id: 'new', ...input }; items.push(item); return ok({ item });
  }),
  http.patch('*/api/v1/admin/league-matches/l1/fixtures/f1', async ({ request }) => {
    const body = await request.json() as { startsAt?: string; fieldId?: string }; patches.push(body);
    if (fail) return HttpResponse.json({ status: 'error', statusCode: 409, code: 'CONFLICT', message: '일정을 다시 확인해 주세요.' }, { status: 409 });
    fixture = { ...fixture, startAt: body.startsAt ?? fixture.startAt, fieldId: body.fieldId ?? fixture.fieldId,
      ...(body.fieldId === 'court2' ? { placeName: 'B구장' } : {}) }; return ok({ teamMatchId: 'f1' });
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
afterEach(() => { cleanup(); server.resetHandlers(); });
beforeEach(() => {
  viewport.wide = true;
  items = [{ id: 'preset', scheduledAt: stamp }]; patches = []; fail = false;
  fixture = { teamMatchId: 'f1', title: '개막전', startAt: '2026-11-20T01:00:00.000Z', placeName: 'A구장', fieldId: 'court1', homeTeamId: 'home', awayTeamId: 'away', status: 'matched' };
});
function show(canWrite = true, refreshFail = false, additional: V1LeagueFixture[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const onEditCourt = vi.fn();
  function Page() {
    const [fixtures, setFixtures] = useState([fixture, ...additional]);
    return <LeagueTimeAssignment leagueId="l1" fixtures={fixtures} canWrite={canWrite} onEditCourt={onEditCourt} fixtureName={f => f.title}
      refresh={async () => { setFixtures([fixture]); return { isError: refreshFail }; }} showToast={vi.fn()} />;
  }
  render(<QueryClientProvider client={client}><AdminActionsHost><AdminPageActions items={[]} /><Page /></AdminActionsHost></QueryClientProvider>);
  openTool('시간 배정');
  return { onEditCourt };
}
/** 펼친 폭은 도구 버튼을, 폰은 「설정」 패널의 같은 이름 항목을 누른다. */
function openTool(name: string) {
  if (viewport.wide) {
    fireEvent.click(screen.getByRole('button', { name }));
    return;
  }
  fireEvent.click(screen.getByRole('button', { name: '설정' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: '설정·더보기' })).getByRole('button', { name: new RegExp(`^${name}`) }));
}
describe('league time assignment through the league API', () => {
  it('assigns a registered court without changing the time or teams', async () => {
    show();
    openTool('구장 배정');
    await screen.findByRole('option', { name: 'B구장' });
    fireEvent.change(screen.getByLabelText('등록된 구장'), { target: { value: 'court2' } });
    fireEvent.change(screen.getByLabelText('이 구장에 경기 배정'), { target: { value: 'f1' } });
    await waitFor(() => expect(patches).toEqual([{ fieldId: 'court2' }]));
    expect(fixture).toMatchObject({ startAt: '2026-11-20T01:00:00.000Z', fieldId: 'court2', placeName: 'B구장', homeTeamId: 'home', awayTeamId: 'away' });
    expect(await screen.findByRole('button', { name: /개막전.*B구장/ })).toBeInTheDocument();
  });
  it('opens court editing for the selected real fixture', async () => {
    const { onEditCourt } = show();
    openTool('구장 배정');
    fireEvent.click(await screen.findByRole('button', { name: /개막전.*A구장/ }));
    expect(onEditCourt).toHaveBeenCalledWith(fixture);
  });
  it('retains the court and time after the court API rejects a save', async () => {
    fail = true; show();
    openTool('구장 배정');
    await screen.findByRole('option', { name: 'B구장' });
    fireEvent.change(screen.getByLabelText('등록된 구장'), { target: { value: 'court2' } });
    fireEvent.change(screen.getByLabelText('이 구장에 경기 배정'), { target: { value: 'f1' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('일정을 다시 확인해 주세요.');
    expect(fixture).toMatchObject({ fieldId: 'court1', startAt: '2026-11-20T01:00:00.000Z' });
  });
  it('does not offer court writes to a read-only administrator', async () => {
    const { onEditCourt } = show(false);
    openTool('구장 배정');
    await screen.findByRole('option', { name: 'B구장' });
    fireEvent.change(screen.getByLabelText('등록된 구장'), { target: { value: 'court2' } });
    expect(screen.queryByLabelText('이 구장에 경기 배정')).not.toBeInTheDocument();
    expect(onEditCourt).not.toHaveBeenCalled();
    expect(patches).toEqual([]);
  });
  it.each([false, true])('구장이 겹치면 window.confirm 이 아니라 앱 확인 창을 띄운다 (그대로 배정: %s)', async accepted => {
    const native = vi.spyOn(window, 'confirm');
    try {
      show(true, false, [{ ...fixture, teamMatchId: 'f2', fieldId: 'court2', title: '겹치는 경기' }]);
      openTool('구장 배정');
      await screen.findByRole('option', { name: 'B구장' });
      fireEvent.change(screen.getByLabelText('등록된 구장'), { target: { value: 'court2' } });
      fireEvent.change(screen.getByLabelText('이 구장에 경기 배정'), { target: { value: 'f1' } });
      const dialog = await screen.findByRole('dialog', { name: '시간·구장이 겹쳐요' });
      expect(native).not.toHaveBeenCalled();
      expect(dialog).toHaveTextContent('겹치는 경기');
      expect(patches).toEqual([]);
      fireEvent.click(within(dialog).getByRole('button', { name: accepted ? '그대로 배정' : '취소' }));
      if (accepted) await waitFor(() => expect(fixture.fieldId).toBe('court2'));
      else await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(fixture.fieldId).toBe(accepted ? 'court2' : 'court1');
      expect(patches).toEqual(accepted ? [{ fieldId: 'court2' }] : []);
    } finally { native.mockRestore(); }
  });
  it('시간 미정 경기끼리는 같은 구장이어도 겹침으로 보지 않는다', async () => {
    const startAt = null as unknown as string; // 서버는 시간 미정을 null 로 보낸다.
    fixture = { ...fixture, startAt };
    show(true, false, [{ ...fixture, teamMatchId: 'f2', fieldId: 'court2', title: '다른 미정 경기' }]);
    openTool('구장 배정');
    await screen.findByRole('option', { name: 'B구장' });
    fireEvent.change(screen.getByLabelText('등록된 구장'), { target: { value: 'court2' } });
    fireEvent.change(screen.getByLabelText('이 구장에 경기 배정'), { target: { value: 'f1' } });
    await waitFor(() => expect(patches).toEqual([{ fieldId: 'court2' }]));
    expect(screen.queryByRole('dialog', { name: '시간·구장이 겹쳐요' })).toBeNull();
  });
  it.each([false, true])('시간을 옮길 때 겹치면 앱 확인 창을 띄운다 (그대로 배정: %s)', async accepted => {
    const native = vi.spyOn(window, 'confirm');
    try {
      show(true, false, [{ ...fixture, teamMatchId: 'f2', startAt: stamp, title: '겹치는 경기' }]);
      const group = within(await screen.findByRole('group', { name: `${formatKstDateShort(stamp)} ${formatKstTime(stamp)}에 경기 배정` }));
      fireEvent.click(group.getByRole('checkbox', { name: fixture.title }));
      fireEvent.click(group.getByRole('button', { name: '선택한 1경기 배정' }));
      const dialog = await screen.findByRole('dialog', { name: '시간·구장이 겹쳐요' });
      expect(native).not.toHaveBeenCalled();
      expect(dialog).toHaveTextContent('겹치는 경기');
      expect(patches).toEqual([]);
      fireEvent.click(within(dialog).getByRole('button', { name: accepted ? '그대로 배정' : '취소' }));
      if (accepted) await waitFor(() => expect(fixture.startAt).toBe(stamp));
      else await waitFor(() => expect(screen.queryByRole('dialog', { name: '시간·구장이 겹쳐요' })).toBeNull());
      expect(patches).toEqual(accepted ? [{ startsAt: stamp }] : []);
    } finally { native.mockRestore(); }
  });
  it('registers a KST time and moves a game using only startsAt, preserving court and teams', async () => {
    show();
    const input = await screen.findByLabelText('시간 추가 (한국 시간)');
    await waitFor(() => expect(input).toBeEnabled());
    fireEvent.change(input, { target: { value: '2026-11-22T10:00' } });
    fireEvent.click(screen.getByRole('button', { name: '추가' }));
    await waitFor(() => expect(items).toHaveLength(2));
    expect(items[1].scheduledAt).toBe('2026-11-22T01:00:00.000Z');
    const group = within(await screen.findByRole('group', { name: `${formatKstDateShort(stamp)} ${formatKstTime(stamp)}에 경기 배정` }));
    fireEvent.click(group.getByRole('checkbox', { name: fixture.title }));
    fireEvent.click(group.getByRole('button', { name: '선택한 1경기 배정' }));
    await waitFor(() => expect(patches).toEqual([{ startsAt: stamp }]));
    expect(fixture).toMatchObject({ startAt: stamp, fieldId: 'court1', placeName: 'A구장', homeTeamId: 'home', awayTeamId: 'away' });
    await waitFor(() => expect(screen.getByText('개막전 · A구장')).toBeInTheDocument());
  });
  it('keeps the original schedule and displays a server failure', async () => {
    fail = true; show();
    const group = within(await screen.findByRole('group', { name: `${formatKstDateShort(stamp)} ${formatKstTime(stamp)}에 경기 배정` }));
    fireEvent.click(group.getByRole('checkbox', { name: fixture.title }));
    fireEvent.click(group.getByRole('button', { name: '선택한 1경기 배정' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('일정을 다시 확인해 주세요.');
    expect(fixture.startAt).toBe('2026-11-20T01:00:00.000Z');
  });
  it('exposes only read access for support', async () => {
    show(false);
    expect(await screen.findByText('개막전 · A구장')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('시간 추가 (한국 시간)')).not.toBeInTheDocument();
  });
  it('hides the selection controls when a time is collapsed and retains the count', async () => {
    show();
    await screen.findByRole('group', { name: `${formatKstDateShort(stamp)} ${formatKstTime(stamp)}에 경기 배정` });
    const summary = screen.getByText(/1경기/, { selector: 'summary' });
    fireEvent.click(summary);
    expect(summary.closest('details')).not.toHaveAttribute('open');
    expect(screen.queryByText('개막전 · A구장')).not.toBeInTheDocument();
    expect(summary).toHaveTextContent('1경기');
    fireEvent.click(summary);
    expect(screen.getByText('개막전 · A구장')).toBeInTheDocument();
  });
  it('reports saved-but-refresh-failed separately from a rejected save', async () => {
    show(true, true);
    const group = within(await screen.findByRole('group', { name: `${formatKstDateShort(stamp)} ${formatKstTime(stamp)}에 경기 배정` }));
    fireEvent.click(group.getByRole('checkbox', { name: fixture.title }));
    fireEvent.click(group.getByRole('button', { name: '선택한 1경기 배정' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('배정은 저장됐지만 최신 대진을 불러오지 못했어요.');
    expect(fixture.startAt).toBe(stamp);
  });
  it('uses the shared bottom sheet below the desktop breakpoint', async () => {
    viewport.wide = false;
    show();
    const dialog = await screen.findByRole('dialog', { name: '시간 배정' });
    expect(dialog).toBeInTheDocument();
    expect(dialog.querySelector('.tm-filter-sheet-handle')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '시간 배정 닫기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
  it.each([false, true])('warns only for actual courts, not unset placeholders (actual court: %s)', async actualCourt => {
    if (!actualCourt) fixture = { ...fixture, fieldId: null, placeName: '장소 미정' };
    show(true, false, [{ ...fixture, teamMatchId: 'f2', title: '두번째 경기' }]);
    await screen.findByText('두번째 경기 · ' + fixture.placeName);
    const warning = screen.queryByText('같은 시간·구장에 여러 경기가 있어요. 일정을 확인해 주세요.');
    if (actualCourt) expect(warning).toBeInTheDocument();
    else expect(warning).not.toBeInTheDocument();
  });
  it('uses league presets in the shared selector without offering an unset start time', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onChange = vi.fn();
    render(<QueryClientProvider client={client}><RegisteredFixtureTimePicker tournamentId="l1" surface="league-matches" allowUnset={false}
      fixtures={[{ scheduledAt: fixture.startAt }]} value="2026-11-20T10:00" onChange={onChange} disabled={false} /></QueryClientProvider>);
    const select = screen.getByLabelText('시각 고르기');
    await waitFor(() => expect(select).toBeEnabled());
    expect(screen.getByRole('option', { name: '등록된 시간을 선택해 주세요' })).toBeDisabled();
    fireEvent.change(select, { target: { value: stamp } });
    expect(onChange).toHaveBeenCalledWith('2026-11-21T10:00');
  });

  it('경기가 없으면 시간 배정과 구장 배정 버튼을 숨기고 본문만 보여 준다', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <LeagueTimeAssignment leagueId="l1" fixtures={[]} canWrite fixtureName={f => f.title} refresh={async () => ({ isError: false })} showToast={vi.fn()}>
          <p>빈 보드 본문</p>
        </LeagueTimeAssignment>
      </QueryClientProvider>,
    );
    expect(screen.getByText('빈 보드 본문')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '시간 배정' })).toBeNull();
    expect(screen.queryByRole('button', { name: '구장 배정' })).toBeNull();
  });

  describe('폰(768 미만)', () => {
    beforeEach(() => { viewport.wide = false; });
    it('시간 배정·구장 배정 버튼은 화면에 없고 「설정」 패널의 「일정 도구」 묶음에 같은 두 항목이 있다', () => {
      show();
      // show() 가 이미 시간 배정 시트를 열었다 — 닫고 패널을 다시 본다.
      fireEvent.click(screen.getByRole('button', { name: '시간 배정 닫기' }));
      expect(screen.queryByRole('button', { name: '시간 배정' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '구장 배정' })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: '설정' }));
      const panel = within(screen.getByRole('dialog', { name: '설정·더보기' }));
      expect(panel.getByText('일정 도구')).toBeInTheDocument();
      expect(panel.getAllByRole('button').filter((row) => /^(시간|구장) 배정/.test(row.textContent ?? '')).map((row) => row.textContent?.slice(0, 5))).toEqual(['시간 배정', '구장 배정']);
    });
    it('구장 배정 항목을 고르면 구장 배정 구역이 열리고 구역의 「닫기」로 닫는다', async () => {
      show();
      fireEvent.click(screen.getByRole('button', { name: '시간 배정 닫기' }));
      openTool('구장 배정');
      const section = within(await screen.findByRole('region', { name: '구장 배정' }));
      fireEvent.click(section.getByRole('button', { name: '구장 배정 닫기' }));
      expect(screen.queryByRole('region', { name: '구장 배정' })).not.toBeInTheDocument();
    });
    it('저장하는 동안에는 패널의 시간 배정·구장 배정이 잠겨 저장 중인 시트를 닫지 못한다', async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      server.use(http.patch('*/api/v1/admin/league-matches/l1/fixtures/f1', async () => { await gate; return ok({ teamMatchId: 'f1' }); }));
      show();
      const group = within(await screen.findByRole('group', { name: `${formatKstDateShort(stamp)} ${formatKstTime(stamp)}에 경기 배정` }));
      fireEvent.click(group.getByRole('checkbox', { name: fixture.title }));
      fireEvent.click(group.getByRole('button', { name: '선택한 1경기 배정' }));

      fireEvent.click(screen.getByRole('button', { name: '설정' }));
      const panel = within(screen.getByRole('dialog', { name: '설정·더보기' }));
      await waitFor(() => expect(panel.getByRole('button', { name: /^구장 배정/ })).toBeDisabled());
      expect(panel.getByRole('button', { name: /^시간 배정/ })).toBeDisabled();
      release();
      await waitFor(() => expect(panel.getByRole('button', { name: /^구장 배정/ })).toBeEnabled());
    });
    it('경기가 없으면 「설정」도 없다', () => {
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <AdminActionsHost>
            <AdminPageActions items={[]} />
            <LeagueTimeAssignment leagueId="l1" fixtures={[]} canWrite onEditCourt={vi.fn()} fixtureName={f => f.title} refresh={async () => ({ isError: false })} showToast={vi.fn()} />
          </AdminActionsHost>
        </QueryClientProvider>,
      );
      expect(screen.queryByRole('button', { name: '설정' })).not.toBeInTheDocument();
    });
  });
});
