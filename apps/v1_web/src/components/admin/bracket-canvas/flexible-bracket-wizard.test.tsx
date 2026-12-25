import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BracketTemplateDialog } from './bracket-template-dialog';

const hookMocks = vi.hoisted(() => ({ items: [] as Array<{ id: string; teamName: string; status: string }> }));
vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AdminTournamentRegistrations: () => ({ data: { items: hookMocks.items }, isPending: false }),
  useV1AdminTournament: () => ({ data: undefined }),
}));
const success = (data: unknown) => HttpResponse.json({ status: 'success', data });
const base = '*/api/v1/admin/tournaments/t-1/bracket/template';
const plan = { groups: [{ key: 'final', name: '결승', phase: 'final', advanceCount: null }],
  slots: [{ key: 'a', position: 1, kind: 'ENTRY' }, { key: 'b', position: 2, kind: 'ENTRY' }],
  fixtures: [{ key: 'match', groupKey: 'final', fixtureNumber: 5, homeSlotKey: 'a', awaySlotKey: 'b' }],
  edges: [], byeSlots: [{ sortOrder: 0 }, { sortOrder: 2 }], counts: { groups: 3, slots: 6, fixtures: 5, edges: 4 }, previewHash: 'preview-6' };
const server = setupServer(
  http.get(`${base}/capabilities`, () => success({ flexibleEnabled: true })),
  http.get(`${base}/draft`, () => success({ input: null, revision: 0 })),
  http.post(`${base}/preview`, () => success(plan)),
  http.post('*/api/v1/logs/client-error', () => success({})),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => { cleanup(); server.resetHandlers(); hookMocks.items = []; });
afterAll(() => server.close());
function show(overrides: Partial<React.ComponentProps<typeof BracketTemplateDialog>> = {}) {
  const props = { open: true, tournamentId: 't-1', format: 'knockout' as const, confirmedTeamCount: 6,
    hasExistingBracket: false, onClose: vi.fn(), showToast: vi.fn(), ...overrides };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><BracketTemplateDialog {...props} /></QueryClientProvider>);
  return props;
}
const next = () => fireEvent.click(screen.getByRole('button', { name: '다음' }));
async function preview() { next(); next(); next(); await screen.findByText(/총 5경기/); }

describe('단계별 대진 설정', () => {
  it.each([
    { flexibleEnabled: true, sixTeamEligible: false, title: '전체 대진 만들기' },
    { flexibleEnabled: false, sixTeamEligible: false, title: '템플릿으로 대진 만들기' },
    { flexibleEnabled: true, sixTeamEligible: true, title: '6팀 토너먼트 방식' },
  ])('$title 팝업을 body에 띄우고 배경 클릭으로 닫는다', async (capabilities) => {
    server.use(http.get(`${base}/capabilities`, () => success(capabilities)));
    const props = show();
    const dialog = await screen.findByRole('dialog', { name: capabilities.title });
    const backdrop = dialog.parentElement!;
    expect(backdrop.parentElement).toBe(document.body);
    expect(backdrop).toHaveStyle({ zIndex: 'var(--z-modal)' });
    fireEvent.click(backdrop);
    await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
  });

  it('설정 로딩·오류 팝업도 페이지 밖에 띄우고 재시도로 설정을 연다', async () => {
    let fail = true;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    server.use(http.get(`${base}/capabilities`, async () => {
      await pending;
      return fail ? HttpResponse.json({ message: '설정을 불러오지 못했어요.' }, { status: 503 })
        : success({ flexibleEnabled: true });
    }));
    show();
    const loading = await screen.findByRole('dialog', { name: '대진 설정' });
    try {
      expect(loading.parentElement?.parentElement).toBe(document.body);
      expect(within(loading).getByRole('status')).toBeInTheDocument();
    } finally { release(); }
    await screen.findByText('대진 설정을 불러오지 못했어요.');
    expect(screen.getByRole('dialog').parentElement?.parentElement).toBe(document.body);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await screen.findByRole('dialog', { name: '전체 대진 만들기' });
  });

  it('설정 닫기 확인창을 원래 팝업보다 뒤에 렌더링해 같은 모달 레이어 위에서 확인한다', async () => {
    const props = show();
    const dialog = await screen.findByRole('dialog', { name: '전체 대진 만들기' });
    fireEvent.change(screen.getByLabelText('참가 팀 수'), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: '모달 닫기' }));
    const confirmation = await screen.findByRole('dialog', { name: '설정 닫기' });
    expect(dialog.compareDocumentPosition(confirmation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.click(within(confirmation).getByRole('button', { name: '나가기' }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
  });

  it('각 조 회전 수를 따로 선택하고 초안·미리보기·생성에 동일하게 전달한다', async () => {
    const payloads: Record<string, unknown>[] = [];
    server.use(http.put(`${base}/draft`, async ({ request }) => { const input = await request.json() as Record<string, unknown>; payloads.push(input); return success({ input, revision: 1 }); }),
      http.post(`${base}/preview`, async ({ request }) => { payloads.push(await request.json() as Record<string, unknown>); return success(plan); }),
      http.post(base, async ({ request }) => { payloads.push(await request.json() as Record<string, unknown>); return success(plan.counts); }));
    const props = show({ format: 'group_knockout', confirmedTeamCount: 6 });
    await screen.findByLabelText('참가 팀 수'); next();
    expect(screen.queryByLabelText('조별 회전')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('2번째 조 회전'), { target: { value: '2' } });
    expect(screen.getByLabelText('1번째 조 회전')).toHaveValue('1');
    expect(screen.getByText('3경기 · 팀당 2경기 · 67% 진출')).toBeInTheDocument();
    expect(screen.getByText('6경기 · 팀당 4경기 · 67% 진출')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '초안 저장' }));
    await waitFor(() => expect(payloads).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: '다음' })).toBeEnabled());
    next(); next(); await screen.findByText(/총 5경기/);
    fireEvent.click(screen.getByRole('button', { name: '이 설정으로 대진 만들기' }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
    expect(payloads).toHaveLength(3);
    for (const input of payloads) expect(input).toMatchObject({ groups: [
      { name: 'A조', capacity: 3, advanceCount: 2, legs: 1 }, { name: 'B조', capacity: 3, advanceCount: 2, legs: 2 },
    ] });
  });
  it.each([undefined, 1] as const)('초안의 조별 회전(%s)을 우선하고 없으면 전체 회전으로 복원한다', async (firstLegs) => {
    const saved = { schemaVersion: 2, kind: 'group_knockout', participantCount: 8, legs: 2, thirdPlace: false, drawSeed: 7, seedPolicy: 'random',
      groups: [{ name: 'A조', capacity: 4, advanceCount: 1, legs: firstLegs }, { name: 'B조', capacity: 4, advanceCount: 1 }] };
    server.use(http.get(`${base}/draft`, () => success({ input: saved, revision: 2 })));
    show({ format: 'group_knockout', confirmedTeamCount: 6 });
    fireEvent.click(await screen.findByRole('button', { name: '저장한 설정 불러오기' }));
    await waitFor(() => expect(screen.getByLabelText('참가 팀 수')).toHaveValue(8)); next();
    expect(screen.getByLabelText('1번째 조 회전')).toHaveValue(String(firstLegs ?? 2));
    expect(screen.getByLabelText('2번째 조 회전')).toHaveValue('2');
    fireEvent.change(screen.getByLabelText('1번째 조 회전'), { target: { value: '1' } });
    expect(screen.getByLabelText('2번째 조 회전')).toHaveValue('2');
  });
  it('출시 플래그가 꺼져 있으면 기존 템플릿을 제공한다', async () => {
    server.use(http.get(`${base}/capabilities`, () => success({ flexibleEnabled: false })));
    show({ confirmedTeamCount: 8 });
    expect(await screen.findByLabelText('8팀 대진 틀')).toBeChecked();
    expect(screen.queryByText('전체 대진 만들기')).not.toBeInTheDocument();
  });
  it('저장한 초안을 읽고 revision과 수정된 참가 수를 함께 저장한다', async () => {
    const saved = { schemaVersion: 2, kind: 'knockout', participantCount: 10, size: 10, legs: 1, thirdPlace: false, drawSeed: 123, seedPolicy: 'seeded' };
    let payload: unknown;
    server.use(http.get(`${base}/draft`, () => success({ input: saved, revision: 3 })),
      http.put(`${base}/draft`, async ({ request }) => { payload = await request.json(); return success({ input: payload, revision: 4 }); }));
    const props = show();
    fireEvent.click(await screen.findByRole('button', { name: '저장한 설정 불러오기' }));
    await waitFor(() => expect(screen.getByLabelText('참가 팀 수')).toHaveValue(10));
    fireEvent.change(screen.getByLabelText('참가 팀 수'), { target: { value: '18' } });
    fireEvent.click(screen.getByRole('button', { name: '초안 저장' }));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith('설정 초안을 저장했어요.', 'success'));
    expect(payload).toMatchObject({ participantCount: 18, size: 18, drawSeed: 123, expectedRevision: 3 });
  });
  it('기본 진입에서 6팀을 설정하고 서버 미리보기와 같은 입력으로 생성한다', async () => {
    let previewInput: Record<string, unknown> = {};
    let applied: Record<string, unknown> = {};
    server.use(http.post(`${base}/preview`, async ({ request }) => { previewInput = await request.json() as typeof previewInput; return success(plan); }),
      http.post(base, async ({ request }) => { applied = await request.json() as typeof applied; return success(plan.counts); }));
    const props = show();
    expect(await screen.findByLabelText('참가 팀 수')).toHaveValue(6);
    await preview();
    expect(screen.getByText(/#5.*1번 자리 vs 2번 자리/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '이 설정으로 대진 만들기' }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
    expect(applied).toMatchObject({ ...previewInput, schemaVersion: 2, size: 6, previewHash: 'preview-6', requestId: expect.any(String) });
    expect(props.showToast).toHaveBeenCalledWith('5경기 대진을 만들었어요.', 'success');
  });
  it('14팀을 4·4·3·3팀으로 추천하고 조별 진출 수 수정값을 미리보기에 전달한다', async () => {
    let input: Record<string, unknown> = {};
    server.use(http.post(`${base}/preview`, async ({ request }) => { input = await request.json() as typeof input; return success(plan); }));
    show({ format: 'group_knockout', confirmedTeamCount: 14 });
    await screen.findByLabelText('참가 팀 수');
    next();
    fireEvent.click(screen.getByRole('button', { name: '4개 조 · 4·4·3·3팀' }));
    fireEvent.change(screen.getByLabelText('4번째 조 진출 수'), { target: { value: '1' } });
    expect(screen.getByText('참가 14팀 중 14팀 편성 · 결선 7팀')).toBeInTheDocument();
    next(); next();
    await screen.findByText(/총 5경기/);
    expect(input).toMatchObject({ participantCount: 14, groups: [
      { name: 'A조', capacity: 4, advanceCount: 2 }, { name: 'B조', capacity: 4, advanceCount: 2 },
      { name: 'C조', capacity: 3, advanceCount: 2 }, { name: 'D조', capacity: 3, advanceCount: 1 },
    ] });
  });
  it('오래된 미리보기 오류를 표시하고 같은 설정 재시도에서 요청 ID를 유지한다', async () => {
    const ids: unknown[] = [];
    server.use(http.post(base, async ({ request }) => {
      ids.push((await request.json() as { requestId: string }).requestId);
      return HttpResponse.json({ status: 'error', statusCode: 409, code: 'BRACKET_PREVIEW_STALE', message: '대진이 바뀌었어요. 미리보기를 다시 확인해 주세요.' }, { status: 409 });
    }));
    const props = show(); await screen.findByLabelText('참가 팀 수'); await preview();
    fireEvent.click(screen.getByRole('button', { name: '이 설정으로 대진 만들기' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('대진이 바뀌었어요');
    await waitFor(() => expect(screen.getByRole('button', { name: '이 설정으로 대진 만들기' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '이 설정으로 대진 만들기' }));
    await waitFor(() => expect(ids).toHaveLength(2));
    expect(ids[0]).toBe(ids[1]); expect(props.onClose).not.toHaveBeenCalled();
  });
  it('홀수 참가 수를 허용하고 조 합계가 틀리면 다음 단계로 진행하지 못한다', async () => {
    show({ format: 'group_knockout' });
    await screen.findByLabelText('참가 팀 수');
    fireEvent.change(screen.getByLabelText('참가 팀 수'), { target: { value: '7' } });
    expect(screen.getByLabelText('참가 팀 수')).toHaveAttribute('step', '1');
    expect(screen.getByRole('button', { name: '다음' })).toBeEnabled();
    fireEvent.change(screen.getByLabelText('참가 팀 수'), { target: { value: '6' } }); next();
    fireEvent.change(screen.getByLabelText('1번째 조 팀 수'), { target: { value: '4' } });
    expect(screen.getByRole('alert')).toHaveTextContent('합계');
    expect(screen.getByRole('button', { name: '다음' })).toBeDisabled();
  });
  it.each(['knockout', 'group_knockout'] as const)('홀수 7팀 %s를 미리보고 동일한 참가 수로 생성한다', async (format) => {
    const payloads: Record<string, unknown>[] = [];
    server.use(http.post(`${base}/preview`, async ({ request }) => {
      payloads.push(await request.json() as Record<string, unknown>); return success(plan);
    }), http.post(base, async ({ request }) => {
      payloads.push(await request.json() as Record<string, unknown>); return success(plan.counts);
    }));
    const props = show({ format, confirmedTeamCount: 7 });
    await screen.findByLabelText('참가 팀 수');
    expect(screen.getByLabelText('참가 팀 수')).toHaveValue(7);
    await preview();
    fireEvent.click(screen.getByRole('button', { name: '이 설정으로 대진 만들기' }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
    expect(payloads).toHaveLength(2);
    for (const input of payloads) {
      expect(input).toMatchObject({ kind: format, participantCount: 7, schemaVersion: 2 });
      if (format === 'knockout') expect(input.size).toBe(7);
      else expect((input.groups as { capacity: number }[]).reduce((sum, group) => sum + group.capacity, 0)).toBe(7);
    }
  });

  it('생성 응답이 유실되면 요청 상태를 확인하고 같은 키의 저장 결과를 복구한다', async () => {
    const ids: string[] = [];
    let checked = false;
    server.use(http.post(base, async ({ request }) => {
      ids.push((await request.json() as { requestId: string }).requestId);
      return ids.length === 1 ? HttpResponse.json({ status: 'error', statusCode: 503, code: 'UNAVAILABLE', message: '응답을 확인하지 못했어요.' }, { status: 503 }) : success(plan.counts);
    }), http.get(`${base}/requests/:requestId`, ({ params }) => { checked = params.requestId === ids[0]; return success({ completed: true }); }));
    const props = show(); await screen.findByLabelText('참가 팀 수'); await preview();
    fireEvent.click(screen.getByRole('button', { name: '이 설정으로 대진 만들기' }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
    expect(checked).toBe(true); expect(ids).toHaveLength(2); expect(ids[0]).toBe(ids[1]);
  });

  it.each([
    [2, '결승만 — 2팀이 결승 1경기를 치러요.'],
    [3, '3팀 토너먼트 — 1팀은 부전승으로 결승에 올라가요.'],
  ] as const)('토너먼트 %i팀도 만들 수 있고 대진 모양을 설명하며 같은 크기로 미리보기·생성을 요청한다', async (count, shape) => {
    const payloads: Record<string, unknown>[] = [];
    const smallPlan = { ...plan, byeSlots: [], counts: { groups: 1, slots: count, fixtures: 1, edges: 0 }, previewHash: `preview-${count}` };
    server.use(http.post(`${base}/preview`, async ({ request }) => { payloads.push(await request.json() as Record<string, unknown>); return success(smallPlan); }),
      http.post(base, async ({ request }) => { payloads.push(await request.json() as Record<string, unknown>); return success(smallPlan.counts); }));
    const props = show({ confirmedTeamCount: count });
    expect(await screen.findByLabelText('참가 팀 수')).toHaveValue(count);
    expect(screen.getByText(shape)).toBeInTheDocument();
    expect(screen.getByText(/2~128팀으로 만들 수 있어요/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다음' })).toBeEnabled();
    next(); next(); next();
    await screen.findByText(/총 1경기/);
    fireEvent.click(screen.getByRole('button', { name: '이 설정으로 대진 만들기' }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
    expect(payloads).toHaveLength(2);
    for (const input of payloads) expect(input).toMatchObject({ kind: 'knockout', schemaVersion: 2, size: count, participantCount: count });
  });

  it('토너먼트는 1팀부터 막고, 2·3팀에서는 3·4위전을 고를 수 없다', async () => {
    show({ confirmedTeamCount: 2 });
    const count = await screen.findByLabelText('참가 팀 수');
    fireEvent.change(count, { target: { value: '1' } });
    expect(screen.getByRole('alert')).toHaveTextContent('2~128 사이의 정수를 입력해 주세요.');
    expect(screen.getByRole('button', { name: '다음' })).toBeDisabled();
    fireEvent.change(count, { target: { value: '3' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    next();
    expect(screen.getByRole('checkbox', { name: '3·4위전도 만들기' })).toBeDisabled();
    expect(screen.getByText('결선 4팀 이상일 때 3·4위전을 만들 수 있어요.')).toBeInTheDocument();
  });

  it('조별+토너먼트는 조 규칙 때문에 그대로 4팀부터다', async () => {
    show({ format: 'group_knockout', confirmedTeamCount: 6 });
    const count = await screen.findByLabelText('참가 팀 수');
    expect(screen.getByText(/4~64팀으로 만들 수 있어요/)).toBeInTheDocument();
    expect(screen.queryByText('결승만 — 2팀이 결승 1경기를 치러요.')).not.toBeInTheDocument();
    for (const value of ['3', '2']) {
      fireEvent.change(count, { target: { value } });
      expect(screen.getByRole('alert')).toHaveTextContent('4~64 사이의 정수를 입력해 주세요.');
      expect(screen.getByRole('button', { name: '다음' })).toBeDisabled();
    }
    fireEvent.change(count, { target: { value: '4' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다음' })).toBeEnabled();
  });
});

// `.tm-input` 은 층 밖에서 15px 을 지정해 Tailwind 유틸이 이길 수 없다. iOS 는 16px 미만 입력에 포커스하면 화면을 확대하므로
// 글자 크기는 인라인으로 준다.
describe('폰 입력 칸 글자 크기', () => {
  const PHONE_INPUT_SIZE = 'var(--font-size-input)';
  function textControls() {
    const dialog = screen.getByRole('dialog');
    return [...dialog.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input:not([type="checkbox"]), select')];
  }
  function expectAllPhoneSized() {
    const controls = textControls();
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) expect(control.style.fontSize).toBe(PHONE_INPUT_SIZE);
  }

  it('토너먼트: 참가 팀 수와 결선 시드 방식 칸이 16px 토큰을 쓴다', async () => {
    show({ format: 'knockout' });
    await screen.findByLabelText('참가 팀 수');
    expectAllPhoneSized();
    next(); next();
    expect(screen.getByLabelText('결선 시드 방식')).toBeInTheDocument();
    expectAllPhoneSized();
  });

  it('조별+결선: 참가 팀 수·조 수·조 이름·팀 수·진출 수·회전 칸이 모두 16px 토큰을 쓴다', async () => {
    show({ format: 'group_knockout', confirmedTeamCount: 6 });
    await screen.findByLabelText('참가 팀 수');
    expectAllPhoneSized();
    next();
    expect(screen.getByLabelText('조 수')).toBeInTheDocument();
    expect(textControls().length).toBeGreaterThanOrEqual(1 + 2 * 4);
    expectAllPhoneSized();
  });
});

describe('부분 참가팀 조 편성 및 계획 팀 수', () => {
  it('확정 팀이 계획 정원보다 적어도 시드 분산·무작위 배정 후 빈 자리는 null로 미리보기·생성한다', async () => {
    hookMocks.items = Array.from({ length: 5 }, (_, i) => ({ id: `p${i + 1}`, teamName: `부분팀 ${i + 1}`, status: 'confirmed' }));
    const payloads: Record<string, unknown>[] = [];
    server.use(
      http.post(`${base}/preview`, async ({ request }) => { payloads.push(await request.json() as Record<string, unknown>); return success(plan); }),
      http.post(base, async ({ request }) => { payloads.push(await request.json() as Record<string, unknown>); return success(plan.counts); }),
    );
    const props = show({ format: 'group_knockout', plannedTeamCount: 8, confirmedTeamCount: 5 });
    expect(await screen.findByLabelText('참가 팀 수')).toHaveValue(8);
    next(); // step 1: 8팀 -> A조 4팀, B조 4팀
    next(); // step 2: 팀 배정
    fireEvent.click(screen.getByRole('radio', { name: /확정 참가팀을 지금 배정하기/ }));
    expect(screen.getByText('확정 5팀 중 0팀 배정 · 8자리 미정 (나중에 대진에서 채울 수 있어요)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '참가팀 무작위 배정' }));
    expect(screen.getByText('확정 5팀 중 5팀 배정 · 3자리 미정 (나중에 대진에서 채울 수 있어요)')).toBeInTheDocument();
    next(); // step 3: 미리보기
    await screen.findByText(/총 5경기/);
    fireEvent.click(screen.getByRole('button', { name: '이 설정으로 대진 만들기' }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
    expect(payloads).toHaveLength(2);
    const ids = payloads[1].registrationIds as Array<string | null>;
    expect(ids).toHaveLength(8);
    expect(ids.filter((id) => id !== null)).toHaveLength(5);
    expect(ids.filter((id) => id === null)).toHaveLength(3);
  });

  it('0단계 팀 수 변경 시 1단계 조 편성을 자동 재분배하고, 2단계 카드 라디오 및 3단계 재추첨이 동작한다', async () => {
    hookMocks.items = Array.from({ length: 12 }, (_, i) => ({ id: `t${i + 1}`, teamName: `팀 ${i + 1}`, status: 'confirmed' }));
    const previewPayloads: Array<Record<string, unknown>> = [];
    server.use(
      http.post(`${base}/preview`, async ({ request }) => {
        previewPayloads.push(await request.json() as Record<string, unknown>);
        return success(plan);
      }),
    );
    show({ format: 'group_knockout', plannedTeamCount: 8, confirmedTeamCount: 12 });
    const countInput = await screen.findByLabelText('참가 팀 수');
    expect(countInput).toHaveValue(8);
    fireEvent.change(countInput, { target: { value: '12' } });
    next(); // step 1: auto-distributed 12 teams into 3 groups of 4
    expect(screen.getByLabelText('조 수')).toHaveValue('3');
    expect(screen.getByLabelText('3번째 조 팀 수')).toHaveValue(4);
    next(); // step 2
    const group = screen.getByRole('radiogroup', { name: '팀 배정 방식' });
    const emptyCard = within(group).getByRole('radio', { name: /빈 대진 먼저 만들기/ });
    const assignCard = within(group).getByRole('radio', { name: /확정 참가팀을 지금 배정하기/ });
    expect(emptyCard).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(assignCard);
    expect(assignCard).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(emptyCard);
    expect(emptyCard).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('button', { name: '결선 추첨 다시 하기' }));
    expect(screen.getByText('추첨 시드 #1 · 대진이 다시 섞였어요')).toBeInTheDocument();
    next(); // step 3
    await screen.findByText(/총 5경기/);
    fireEvent.click(screen.getByRole('button', { name: '결선 추첨 다시 하기' }));
    await waitFor(() => expect(previewPayloads).toHaveLength(2));
    expect(screen.getByText('추첨 시드 #2 · 대진이 다시 섞였어요')).toBeInTheDocument();
  });

  it('확정 0팀 상태에서도 128강(128팀) 및 임의 인원(100팀) 빈 대진을 생성할 수 있다', async () => {
    hookMocks.items = [];
    const payloads: Array<Record<string, unknown>> = [];
    const plan128 = {
      ...plan,
      groups: [{ key: 'ko:round128', name: '128강', phase: 'round128', advanceCount: null }],
      slots: Array.from({ length: 128 }, (_, i) => ({ key: `e-${i + 1}`, position: i + 1, kind: 'ENTRY', groupKey: 'ko:round128', sourceGroupKey: null })),
      fixtures: [{ key: 'f1', groupKey: 'ko:round128', fixtureNumber: 1, homeSlotKey: 'e-1', awaySlotKey: 'e-2' }],
      counts: { groups: 7, slots: 128, fixtures: 127, edges: 126 },
      previewHash: 'preview-128',
    };
    server.use(
      http.post(`${base}/preview`, async ({ request }) => {
        payloads.push(await request.json() as Record<string, unknown>);
        return success(plan128);
      }),
      http.post(base, async ({ request }) => {
        payloads.push(await request.json() as Record<string, unknown>);
        return success(plan128.counts);
      }),
    );
    const props = show({ format: 'knockout', plannedTeamCount: 128, confirmedTeamCount: 0, confirmedTeamCountStatus: 'pending' });
    const countInput = await screen.findByLabelText('참가 팀 수');
    expect(countInput).toHaveValue(128);
    expect(screen.getByText('128강 · 127경기')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '128팀' })).toBeInTheDocument();
    next(); // step 1
    next(); // step 2 (assignNow = false default)
    expect(screen.getByRole('radio', { name: /빈 대진 먼저 만들기/ })).toHaveAttribute('aria-checked', 'true');
    next(); // step 3 preview
    await screen.findByText(/총 127경기 · 참가 128팀/);
    fireEvent.click(screen.getByRole('button', { name: '이 설정으로 대진 만들기' }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
    expect(payloads).toHaveLength(2);
    expect(payloads[1]).toMatchObject({ kind: 'knockout', size: 128, participantCount: 128, previewHash: 'preview-128' });
    expect(payloads[1]).not.toHaveProperty('registrationIds');
  });
});
