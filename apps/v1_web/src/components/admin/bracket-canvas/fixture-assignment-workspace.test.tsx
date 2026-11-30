import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useIsFetching, useIsMutating } from '@tanstack/react-query';
import { useState } from 'react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useV1AdminBracket } from '@/hooks/use-v1-api';
import { makeBracket, makeFixture, makeGroup } from '@/test/bracket-canvas-fixtures';
import { FixtureAssignmentWorkspace } from './fixture-assignment-workspace';
import { FixtureMetadataEditor } from './fixture-metadata-editor';
import { formatKstDateShort, formatKstTime } from '@/lib/date-utils';
import type { V1AdminBracketFixture, V1TournamentField } from '@/types/api';

const viewport = vi.hoisted(() => ({ wide: true }));
vi.mock('@/hooks/use-media-query', () => ({ useMediaQuery: () => viewport.wide }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/components/admin/period-override-field', () => ({ PeriodOverrideField: () => null,
  useMatchPeriodOverride: () => ({ payload: null, save: async () => {}, pending: false }) }));
vi.mock('@/components/v1-ui/place-picker', () => ({ PlacePicker: ({ value, onChange }: { value: { name: string } | null; onChange: (value: unknown) => void }) =>
  <input aria-label="장소 직접 입력" value={value?.name ?? ''} onChange={event => onChange({ kind: 'manual', name: event.target.value })} /> }));

const ok = (data: unknown) => HttpResponse.json({ status: 'success', data });
const path = '*/api/v1';
const group = makeGroup({ id: 'g1', name: 'A조', phase: 'group' });
const stamp = '2026-11-21T01:00:00.000Z';
let fixtures: V1AdminBracketFixture[];
let times: { id: string; scheduledAt: string }[];
let fields: V1TournamentField[];
let patches: Record<string, unknown>[];
let fail = false;
const server = setupServer(
  http.post(`${path}/logs/client-error`, () => ok({})),
  http.get(`${path}/admin/tournaments/t-1/bracket`, () => ok(makeBracket({ fixtures, groups: [group] }))),
  http.get(`${path}/admin/tournaments/t-1/schedule-times`, () => ok({ items: times })),
  http.post(`${path}/admin/tournaments/t-1/schedule-times`, async ({ request }) => {
    const input = await request.json() as { scheduledAt: string }; const item = { id: 'new', ...input }; times.push(item); return ok({ item });
  }),
  http.patch(`${path}/admin/tournaments/t-1/schedule-times`, async ({ request }) => {
    const body = await request.json() as { expectedScheduleTimeId: string | null; expectedFixtureIds?: string[]; expectedScheduledAt: string; scheduledAt: string }; patches.push(body);
    if (fail) return HttpResponse.json({ status: 'error', code: 'SCHEDULE_TIME_STALE', message: '시간 항목이 이미 변경됐어요.' }, { status: 409 });
    if (times.some(item => item.scheduledAt === body.scheduledAt)) return HttpResponse.json({ status: 'error', code: 'SCHEDULE_TIME_DUPLICATE', message: '이미 등록되거나 배정된 시간이에요.' }, { status: 409 });
    let item = times.find(row => row.scheduledAt === body.expectedScheduledAt);
    const assigned = fixtures.filter(row => row.scheduledAt === body.expectedScheduledAt);
    if ((item?.id ?? null) !== body.expectedScheduleTimeId || !item && JSON.stringify(assigned.map(row => row.id).sort()) !== JSON.stringify([...(body.expectedFixtureIds ?? [])].sort())) {
      return HttpResponse.json({ status: 'error', code: 'SCHEDULE_TIME_STALE', message: '시간 항목이 이미 변경됐어요.' }, { status: 409 });
    }
    if (!item && assigned.length === 0) return HttpResponse.json({ status: 'error', message: '시간 항목이 이미 변경됐어요.' }, { status: 409 });
    if (!item) { item = { id: 'legacy', scheduledAt: body.scheduledAt }; times.push(item); }
    item.scheduledAt = body.scheduledAt; assigned.forEach(row => { row.scheduledAt = body.scheduledAt; });
    return ok({ item, affectedFixtureCount: assigned.length });
  }),
  http.get(`${path}/tournament-ops/tournaments/t-1/fields`, () => ok({ items: fields })),
  http.post(`${path}/tournament-ops/tournaments/t-1/fields`, async ({ request }) => {
    const input = await request.json() as { name: string; scopeKey: string }; const item = { id: 'new-field', tournamentId: 't-1', active: true, version: 0, sortOrder: 0, ...input }; fields.push(item); return ok(item);
  }),
  http.patch(`${path}/tournament-ops/tournaments/t-1/fields/:fieldId`, async ({ params, request }) => {
    const body = await request.json() as { expectedVersion: number; name: string; syncAssignedFixtures: boolean }; patches.push(body);
    const field = fields.find(item => item.id === params.fieldId)!;
    if (fail || field.version !== body.expectedVersion) return HttpResponse.json({ status: 'error', code: 'STALE_FIELD_VERSION', message: '구장 정보가 이미 변경됐어요.' }, { status: 409 });
    if (fields.some(item => item.id !== field.id && item.name.toLowerCase() === body.name.trim().toLowerCase())) return HttpResponse.json({ status: 'error', code: 'FIELD_NAME_DUPLICATE', message: '이미 같은 이름의 경기장이 있어요.' }, { status: 409 });
    field.name = body.name.trim(); field.version += 1;
    if (body.syncAssignedFixtures) fixtures.filter(item => item.fieldId === field.id).forEach(item => { item.venue = field.name; });
    return ok(field);
  }),
  http.patch(`${path}/admin/fixtures/:id`, async ({ request, params }) => {
    const body = await request.json() as Record<string, unknown>; patches.push(body);
    if (fail) return HttpResponse.json({ status: 'error', statusCode: 409, code: 'SCHEDULE_CONFLICT', message: '일정을 다시 확인해 주세요.' }, { status: 409 });
    const fixture = fixtures.find(f => f.id === params.id)!; Object.assign(fixture, body);
    if (typeof body.fieldId === 'string') fixture.venue = fields.find(f => f.id === body.fieldId)!.name;
    if (body.venue === '') fixture.venue = null;
    return ok({ ...fixture, startedTeamChange: null });
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
afterEach(() => { cleanup(); server.resetHandlers(); });
beforeEach(() => {
  viewport.wide = true; fail = false; patches = []; times = [{ id: 'time1', scheduledAt: stamp }, { id: 'time2', scheduledAt: '2026-11-21T01:30:00.000Z' }];
  fields = [{ id: 'field-a', tournamentId: 't-1', name: 'A구장', active: true, version: 0, sortOrder: 0, scopeKey: 'a' }, { id: 'field-b', tournamentId: 't-1', name: 'B구장', active: true, version: 0, sortOrder: 1, scopeKey: 'b' }];
  fixtures = [makeFixture({ id: 'f1', fixtureNumber: 1, groupId: 'g1', homeTeamName: '서울', awayTeamName: '부산', homeRegistrationId: 'r1', awayRegistrationId: 'r2', scheduledAt: stamp, fieldId: 'field-a', venue: 'A구장' }),
    makeFixture({ id: 'f2', fixtureNumber: 2, groupId: 'g1' })];
});
function CurrentFixture() {
  const query = useV1AdminBracket('t-1');
  return query.data ? <FixtureMetadataEditor tournamentId="t-1" fixture={query.data.fixtures[0]} groups={query.data.groups} fixtures={query.data.fixtures} slots={[]} canWrite showToast={vi.fn()} /> : null;
}
// 패널을 여닫는 건 도구 메뉴의 몫이다 — 여기서는 같은 이름의 두 버튼이 그 메뉴 항목 역할을 한다.
// 저장·재조회(첫 조회 제외)가 끝나기 전에는 눌리지 않게 해, 요청 중에는 패널을 못 바꾸던 동기점을 둔다.
function Host({ canWrite, canManageFields, editor }: { canWrite: boolean; canManageFields: boolean; editor: boolean }) {
  const [mode, setMode] = useState<'time' | 'court' | null>(null);
  const inFlight = useIsMutating() > 0 || useIsFetching({ predicate: query => query.state.dataUpdateCount > 0 }) > 0;
  const toggle = (next: 'time' | 'court') => setMode(current => (current === next ? null : next));
  return <>
    <button type="button" disabled={inFlight} aria-expanded={mode === 'time'} onClick={() => toggle('time')}>시간 배정</button>
    <button type="button" disabled={inFlight} aria-expanded={mode === 'court'} onClick={() => toggle('court')}>구장 배정</button>
    <FixtureAssignmentWorkspace tournamentId="t-1" canWrite={canWrite} canManageFields={canManageFields} showToast={vi.fn()} mode={mode} onModeChange={setMode}>
      {editor ? <CurrentFixture /> : <p>대진표</p>}
    </FixtureAssignmentWorkspace>
  </>;
}
function show(canWrite = true, canManageFields = true, editor = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><Host canWrite={canWrite} canManageFields={canManageFields} editor={editor} /></QueryClientProvider>);
  return client;
}
const timeLabel = (stamp: string) => `${formatKstDateShort(stamp)} ${formatKstTime(stamp)}`;

function selectAndApply(group: HTMLElement, fixtureId: string, action: '배정' | '해제') {
  const checkbox = within(group).getAllByRole('checkbox').find(input => (input as HTMLInputElement).value === fixtureId);
  if (!checkbox) throw new Error('Fixture checkbox missing: ' + fixtureId);
  fireEvent.click(checkbox);
  fireEvent.click(within(group).getByRole('button', {name: '선택한 1경기 ' + action}));
}

describe('registered assignment option editing', () => {
  it('assigns time and court before teams are known and reloads the saved values', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    selectAndApply(await screen.findByLabelText(`${timeLabel(stamp)}에 경기 배정`), 'f2', '배정');
    await waitFor(() => expect(fixtures[1].scheduledAt).toBe(stamp));
    await waitFor(() => expect(screen.getByRole('button', { name: '구장 배정' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '구장 배정' }));
    selectAndApply(await screen.findByLabelText('B구장에 경기 배정'), 'f2', '배정');
    await waitFor(() => expect(fixtures[1]).toMatchObject({ scheduledAt: stamp, fieldId: 'field-b', venue: 'B구장', homeRegistrationId: null, awayRegistrationId: null }));
    await waitFor(() => expect(screen.getByRole('button', { name: '시간 배정' })).toBeEnabled());
    cleanup();
    show();
    fireEvent.click(screen.getByRole('button', { name: '구장 배정' }));
    const summary = (await screen.findByText('B구장', { selector: 'summary > span' })).closest('details')!;
    expect(summary).toHaveTextContent('1경기');
    expect(summary).toHaveTextContent(timeLabel(stamp));
    expect(patches).toEqual([{ scheduledAt: stamp }, { fieldId: 'field-b' }]);
  });
  it.each([false, true])('시간·구장이 겹치면 window.confirm 이 아니라 앱 확인 창을 띄운다 (그대로 배정: %s)', async accepted => {
    fixtures[1] = { ...fixtures[1], scheduledAt: stamp, fieldId: 'field-b', venue: 'B구장' };
    const native = vi.spyOn(window, 'confirm');
    try {
      show();
      fireEvent.click(screen.getByRole('button', { name: '구장 배정' }));
      selectAndApply(await screen.findByLabelText('B구장에 경기 배정'), 'f1', '배정');
      const dialog = await screen.findByRole('dialog');
      expect(native).not.toHaveBeenCalled();
      expect(dialog).toHaveTextContent('시간·구장이 겹쳐요');
      expect(dialog).toHaveTextContent('2번 경기');
      expect(patches).toEqual([]);
      fireEvent.click(within(dialog).getByRole('button', { name: accepted ? '그대로 배정' : '취소' }));
      if (accepted) await waitFor(() => expect(fixtures[0].fieldId).toBe('field-b'));
      else await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(fixtures[0].fieldId).toBe(accepted ? 'field-b' : 'field-a');
      expect(patches).toEqual(accepted ? [{ fieldId: 'field-b' }] : []);
    } finally { native.mockRestore(); }
  });
  it('keeps a local draft visible when a different operator replaces its time during a real refetch', async () => {
    const client = show(); fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    fireEvent.click(await screen.findByRole('button', { name: `${timeLabel(stamp)} 시간 수정` }));
    fireEvent.change(screen.getByLabelText('시간 수정 (한국 시간)'), { target: { value: '2026-11-21T11:00' } });
    times[0].scheduledAt = '2026-11-21T02:30:00.000Z'; fixtures[0].scheduledAt = times[0].scheduledAt;
    await act(async () => { await client.refetchQueries(); });
    expect(await screen.findByRole('alert')).toHaveTextContent('수정 중이던 항목을 최신 목록에서 확인할 수 없어요');
    expect(screen.getByLabelText('시간 수정 (한국 시간)')).toHaveValue('2026-11-21T11:00');
    expect(screen.getByLabelText('시간 수정 (한국 시간)')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: '저장' })).not.toBeInTheDocument();
    expect(patches).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.getByRole('region', { name: '시간 배정' })).toHaveFocus();
  });
  it('does not round an existing instant merely by opening and saving the minute-resolution editor', async () => {
    const precise = '2026-11-21T01:00:30.123Z'; times[0].scheduledAt = precise; fixtures[0].scheduledAt = precise;
    show(); fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    fireEvent.click(await screen.findByRole('button', { name: `${timeLabel(precise)} 시간 수정` }));
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(patches).toEqual([]); expect(times[0].scheduledAt).toBe(precise); expect(fixtures[0].scheduledAt).toBe(precise);
  });
  it('moves a time item and assigned games using the expected old instant, preserving the court', async () => {
    show(); fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    fireEvent.click(await screen.findByRole('button', { name: `${timeLabel(stamp)} 시간 수정` }));
    const input = screen.getByLabelText('시간 수정 (한국 시간)');
    expect(input).toHaveValue('2026-11-21T10:00');
    expect(screen.getByText('이 항목에 배정된 1경기의 시간도 함께 바뀌어요.')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: '2026-11-21T11:00' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await screen.findByRole('button', { name: `${timeLabel('2026-11-21T02:00:00Z')} 시간 수정` });
    expect(patches).toContainEqual({ expectedScheduleTimeId: 'time1', expectedScheduledAt: stamp, scheduledAt: '2026-11-21T02:00:00.000Z' });
    expect(times[0]).toEqual({ id: 'time1', scheduledAt: '2026-11-21T02:00:00.000Z' });
    expect(fixtures[0]).toMatchObject({ scheduledAt: '2026-11-21T02:00:00.000Z', fieldId: 'field-a', venue: 'A구장' });
  });

  it('renames an unused choice and lets cancellation leave the server untouched', async () => {
    show(); fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    fireEvent.click(await screen.findByRole('button', { name: `${timeLabel(times[1].scheduledAt)} 시간 수정` }));
    expect(screen.getByText('이 항목에 배정된 0경기의 시간도 함께 바뀌어요.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('시간 수정 (한국 시간)'), { target: { value: '2026-11-21T12:00' } });
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(patches).toEqual([]);
    expect(times[1].scheduledAt).toBe('2026-11-21T01:30:00.000Z');
    fireEvent.click(screen.getByRole('button', { name: `${timeLabel(times[1].scheduledAt)} 시간 수정` }));
    fireEvent.change(screen.getByLabelText('시간 수정 (한국 시간)'), { target: { value: '2026-11-21T12:00' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(times[1].scheduledAt).toBe('2026-11-21T03:00:00.000Z'));
    expect(fixtures[0].scheduledAt).toBe(stamp);
  });

  it.each(['stale', 'duplicate'])('keeps the draft and all old assignments after a %s response', async kind => {
    fail = kind === 'stale'; show(); fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    fireEvent.click(await screen.findByRole('button', { name: `${timeLabel(stamp)} 시간 수정` }));
    const draft = kind === 'duplicate' ? '2026-11-21T10:30' : '2026-11-21T11:00';
    fireEvent.change(screen.getByLabelText('시간 수정 (한국 시간)'), { target: { value: draft } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(kind === 'duplicate' ? '이미 등록되거나 배정된 시간이에요.' : '시간 항목이 이미 변경됐어요.');
    expect(screen.getByLabelText('시간 수정 (한국 시간)')).toHaveValue(draft);
    expect(fixtures[0].scheduledAt).toBe(stamp); expect(times[0].scheduledAt).toBe(stamp);
  });

  it('renames a registered court and its match labels, preserving stable identity and kickoff', async () => {
    show(); fireEvent.click(screen.getByRole('button', { name: '구장 배정' }));
    fireEvent.click(await screen.findByRole('button', { name: 'A구장 이름 수정' }));
    fireEvent.change(screen.getByLabelText('구장 이름 수정'), { target: { value: ' 메인 구장 ' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await screen.findByRole('button', { name: '메인 구장 이름 수정' });
    expect(patches).toContainEqual({ name: '메인 구장', expectedVersion: 0, syncAssignedFixtures: true });
    expect(fixtures[0]).toMatchObject({ fieldId: 'field-a', venue: '메인 구장', scheduledAt: stamp });
    expect(fields[0]).toMatchObject({ id: 'field-a', version: 1 });
  });

  it('submits the version captured when editing began and preserves the draft on a real stale response', async () => {
    show(); fireEvent.click(screen.getByRole('button', { name: '구장 배정' }));
    fireEvent.click(await screen.findByRole('button', { name: 'A구장 이름 수정' }));
    fields[0].version = 1;
    fireEvent.change(screen.getByLabelText('구장 이름 수정'), { target: { value: '수정 중 구장' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('구장 정보가 이미 변경됐어요.');
    expect(screen.getByLabelText('구장 이름 수정')).toHaveValue('수정 중 구장');
    expect(fields[0].name).toBe('A구장'); expect(fixtures[0].venue).toBe('A구장');
  });

  it('separates editing from collapse, supports Escape and retains field-management permissions', async () => {
    show(true, false); fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    const summary = (await screen.findByText(timeLabel(stamp), { selector: 'summary > span' })).closest('summary')!;
    fireEvent.click(summary);
    expect(summary.parentElement).not.toHaveAttribute('open');
    fireEvent.click(screen.getByRole('button', { name: `${timeLabel(stamp)} 시간 수정` }));
    expect(summary.parentElement).toHaveAttribute('open');
    expect(screen.getByLabelText('시간 수정 (한국 시간)')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('시간 수정 (한국 시간)'), { target: { value: '2026-11-21T11:45' } });
    fireEvent.click(summary);
    expect(summary.parentElement).not.toHaveAttribute('open');
    fireEvent.click(screen.getByRole('button', { name: `${timeLabel(stamp)} 시간 수정` }));
    expect(summary.parentElement).toHaveAttribute('open');
    expect(screen.getByLabelText('시간 수정 (한국 시간)')).toHaveValue('2026-11-21T11:45');
    expect(screen.getByLabelText('시간 수정 (한국 시간)')).toHaveFocus();
    fireEvent.keyDown(screen.getByLabelText('시간 수정 (한국 시간)'), { key: 'Escape' });
    expect(screen.queryByLabelText('시간 수정 (한국 시간)')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '구장 배정' }));
    await screen.findByText('구장 등록은 플랫폼 운영자가 할 수 있어요. 등록된 구장은 배정할 수 있어요.');
    expect(screen.queryByRole('button', { name: /이름 수정$/ })).not.toBeInTheDocument();
    cleanup(); show(false, false); fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    await screen.findByText(timeLabel(stamp), { selector: 'summary > span' });
    expect(screen.queryByRole('button', { name: /시간 수정$/ })).not.toBeInTheDocument();
  });
});

describe('real fixture assignment API and shared editor', () => {
  it('leaves mobile panel content gestures to scrolling and summary controls', async () => {
    viewport.wide = false;
    const originalCapture = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'setPointerCapture');
    const capture = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { configurable: true, value: capture });
    try {
      show();
      fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
      const summary = (await screen.findByText(timeLabel(stamp), { selector: 'summary > span' })).closest('summary')!;
      fireEvent.pointerDown(summary);
      expect(capture).not.toHaveBeenCalled();
      fireEvent.click(summary);
      expect(summary.parentElement).not.toHaveAttribute('open');
      expect(screen.getByRole('dialog', { name: '시간 배정' })).toBeInTheDocument();
    } finally {
      if (originalCapture) Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', originalCapture);
      else delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
    }
  });
  it('changes time and court independently, rehydrates the existing manual editor, and keeps collapsed sections', async () => {
    show(true, true, true);
    expect(await screen.findByLabelText('시각')).toHaveValue('10:00');
    fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    const selection = await screen.findByLabelText(`${timeLabel(times[1].scheduledAt)}에 경기 배정`);
    selectAndApply(selection, 'f1', '배정');
    await waitFor(() => expect(screen.getByLabelText('시각')).toHaveValue('10:30'));
    expect(patches[0]).toEqual({ scheduledAt: times[1].scheduledAt });
    expect(fixtures[0].fieldId).toBe('field-a');
    const summary = screen.getByText(timeLabel(stamp), { selector: 'summary > span' }).closest('summary')!;
    fireEvent.click(summary);
    expect(summary.parentElement).not.toHaveAttribute('open');
    fireEvent.click(screen.getByRole('button', { name: '구장 배정' }));
    selectAndApply(await screen.findByLabelText('B구장에 경기 배정'), 'f1', '배정');
    await waitFor(() => expect(screen.getByLabelText('등록된 구장')).toHaveValue('field-b'));
    expect(patches[1]).toEqual({ fieldId: 'field-b' });
    expect(fixtures[0].scheduledAt).toBe(times[1].scheduledAt);
    fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    expect(screen.getByText(timeLabel(stamp), { selector: 'summary > span' }).closest('details')).not.toHaveAttribute('open');
    fireEvent.change(screen.getByLabelText('시각'), { target: { value: '10:45' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await screen.findByLabelText(`${timeLabel('2026-11-21T01:45:00Z')}에 경기 배정`);
    expect(patches[2]).toEqual({ scheduledAt: '2026-11-21T01:45:00.000Z' });
  });
  it('clears only the selected field and preserves the counterpart', async () => {
    show(); fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    selectAndApply(await screen.findByRole('group', { name: timeLabel(stamp) + ' 경기 해제' }), 'f1', '해제');
    await waitFor(() => expect(fixtures[0].scheduledAt).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: '구장 배정' })).toBeEnabled());
    expect(fixtures[0].fieldId).toBe('field-a');
    fireEvent.click(screen.getByRole('button', { name: '구장 배정' }));
    selectAndApply(await screen.findByRole('group', { name: 'A구장 경기 해제' }), 'f1', '해제');
    await waitFor(() => expect(fixtures[0].fieldId).toBeNull());
    expect(patches).toEqual([{ scheduledAt: null }, { fieldId: null, venue: '' }]);
  });
  it.each(['시간', '구장'] as const)('uses select all to assign and clear multiple fixtures: %s', async label => {
    const isTime = label === '시간';
    const target = isTime ? timeLabel(times[1].scheduledAt) : 'B구장';
    const patch = isTime ? { scheduledAt: times[1].scheduledAt } : { fieldId: 'field-b' };
    const clear = isTime ? { scheduledAt: null } : { fieldId: null, venue: '' };
    const counterparts = fixtures.map(fixture => isTime ? fixture.fieldId : fixture.scheduledAt);
    show();
    fireEvent.click(screen.getByRole('button', { name: label + ' 배정' }));
    const assign = within(await screen.findByRole('group', { name: target + '에 경기 배정' }));
    fireEvent.click(assign.getByRole('checkbox', { name: '전체 선택' }));
    expect(patches).toEqual([]);
    fireEvent.click(assign.getByRole('button', { name: '선택한 2경기 배정' }));
    const remove = within(await screen.findByRole('group', { name: target + ' 경기 해제' }));
    await waitFor(() => expect(remove.getAllByRole('checkbox')).toHaveLength(3));
    await waitFor(() => expect(remove.getByRole('checkbox', { name: '전체 선택' })).toBeEnabled());
    fireEvent.click(remove.getByRole('checkbox', { name: '전체 선택' }));
    fireEvent.click(remove.getByRole('button', { name: '선택한 2경기 해제' }));
    await waitFor(() => expect(patches).toEqual([patch, patch, clear, clear]));
    expect(fixtures.map(fixture => isTime ? fixture.fieldId : fixture.scheduledAt)).toEqual(counterparts);
  });
  it('surfaces a failed save and does not move the game', async () => {
    fail = true; show(); fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    selectAndApply(await screen.findByLabelText(`${timeLabel(times[1].scheduledAt)}에 경기 배정`), 'f1', '배정');
    expect(await screen.findByRole('alert')).toHaveTextContent('일정을 다시 확인해 주세요');
    expect(fixtures[0].scheduledAt).toBe(stamp);
  });
  it('persists unused time and court choices and exposes read-only controls correctly', async () => {
    show(); fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    const input = await screen.findByLabelText('시간 추가 (한국 시간)');
    await waitFor(() => expect(input).toBeEnabled());
    fireEvent.change(input, { target: { value: '2026-11-21T12:00' } }); fireEvent.click(screen.getByRole('button', { name: '추가' }));
    await screen.findByLabelText(`${timeLabel('2026-11-21T03:00:00Z')}에 경기 배정`);
    expect(times).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: '구장 배정' }));
    fireEvent.change(await screen.findByLabelText('구장 추가'), { target: { value: 'C구장' } }); fireEvent.click(screen.getByRole('button', { name: '추가' }));
    await screen.findByLabelText('C구장에 경기 배정'); expect(fields).toHaveLength(3);
    cleanup(); show(false, false); fireEvent.click(screen.getByRole('button', { name: '시간 배정' }));
    await screen.findByText(timeLabel(stamp));
    expect(screen.queryByRole('button', { name: '추가' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(`${timeLabel(stamp)}에 경기 배정`)).not.toBeInTheDocument();
  });
});

describe('mode 를 부모가 쥔다', () => {
  function Controlled({ mode, onModeChange }: { mode: 'time' | 'court' | null; onModeChange: (next: 'time' | 'court' | null) => void }) {
    return <FixtureAssignmentWorkspace tournamentId="t-1" canWrite canManageFields showToast={vi.fn()} mode={mode} onModeChange={onModeChange}><p>대진표</p></FixtureAssignmentWorkspace>;
  }
  const mount = (mode: 'time' | 'court' | null, onModeChange = vi.fn()) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const view = render(<QueryClientProvider client={client}><Controlled mode={mode} onModeChange={onModeChange} /></QueryClientProvider>);
    return { view, client, onModeChange, again: (next: 'time' | 'court' | null) => view.rerender(<QueryClientProvider client={client}><Controlled mode={next} onModeChange={onModeChange} /></QueryClientProvider>) };
  };

  it('mode="time" 이 시간 배정 패널을, mode="court" 가 구장 배정 패널을 열고, null 이면 닫힌다', async () => {
    const { again } = mount('time');
    expect(await screen.findByRole('region', { name: '시간 배정' })).toBeInTheDocument();
    again('court');
    expect(await screen.findByRole('region', { name: '구장 배정' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '시간 배정' })).not.toBeInTheDocument();
    again(null);
    expect(screen.queryByRole('region', { name: '구장 배정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '시간 배정' })).not.toBeInTheDocument();
  });

  it('패널의 「닫기」가 onModeChange(null) 을 부르고, 내부에 「시간 배정」「구장 배정」 버튼이 없다', async () => {
    const { onModeChange } = mount('time');
    await screen.findByRole('region', { name: '시간 배정' });
    expect(screen.queryByRole('button', { name: '시간 배정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '구장 배정' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '시간 배정 닫기' }));
    expect(onModeChange).toHaveBeenCalledWith(null);
  });

  it('다른 패널로 바뀌면 쓰던 수정 입력은 버린다', async () => {
    const { again } = mount('time');
    fireEvent.click(await screen.findByRole('button', { name: `${timeLabel(stamp)} 시간 수정` }));
    expect(screen.getByLabelText('시간 수정 (한국 시간)')).toBeInTheDocument();
    again('court');
    await screen.findByRole('region', { name: '구장 배정' });
    again('time');
    await screen.findByRole('region', { name: '시간 배정' });
    expect(screen.queryByLabelText('시간 수정 (한국 시간)')).not.toBeInTheDocument();
  });
});
