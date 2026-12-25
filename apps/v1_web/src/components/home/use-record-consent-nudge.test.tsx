import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { v1Get, v1Put, V1ApiError } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import { ownerRecordsResponse } from '@/components/public-game-records/user-records.fixtures';
import { useRecordConsentNudge } from './use-record-consent-nudge';

vi.mock('@/lib/api-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-client')>('@/lib/api-client');
  return { ...actual, v1Get: vi.fn(), v1Put: vi.fn() };
});

const v1GetMock = vi.mocked(v1Get);
const v1PutMock = vi.mocked(v1Put);

const USER = 'user-a';

function consentResponse(overrides: Record<string, unknown> = {}) {
  return { granted: false, effectiveAt: null, hasResponded: false, pendingRecordCount: 1, ...overrides };
}

/** 기본: 동의 응답 한 번(고정) + 내 기록 한 번. 테스트가 필요하면 함수로 바꿔 끼운다. */
function stubNetwork(options: { consent?: () => unknown; records?: () => Promise<unknown> } = {}) {
  v1GetMock.mockImplementation(async (path: string) => {
    if (path === '/me/record-consent') return (options.consent ?? (() => consentResponse()))() as never;
    if (path.startsWith('/users/') && path.endsWith('/records')) {
      return (options.records ? await options.records() : ownerRecordsResponse()) as never;
    }
    throw new Error(`예상하지 못한 요청: ${path}`);
  });
}

/** 서버의 영어 기본 문구라 화면에 그대로 보이지 않는 500 — 화면은 해요체 fallback 을 쓴다. */
function serverError() {
  return new V1ApiError({
    status: 'error',
    statusCode: 500,
    code: 'INTERNAL_ERROR',
    message: 'Internal server error',
    timestamp: '2026-12-21T00:00:00.000Z',
  });
}

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

/** "안 뜬다"를 단언하기 전에 동의 응답이 캐시에 들어와 화면이 그 응답으로 다시 그려질 때까지 기다린다. */
async function untilConsentApplied(queryClient: QueryClient) {
  await waitFor(() => expect(queryClient.getQueryData(v1Keys.recordConsent())).toBeDefined());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function mount(
  props: { enabled?: boolean; userId?: string | null; onGranted?: () => void; onDeclined?: () => void } = {},
  queryClient = newClient(),
) {
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  return renderHook(
    () =>
      useRecordConsentNudge({
        enabled: props.enabled ?? true,
        userId: props.userId === undefined ? USER : props.userId,
        onGranted: props.onGranted,
        onDeclined: props.onDeclined,
      }),
    { wrapper },
  );
}

describe('useRecordConsentNudge', () => {
  beforeEach(() => {
    window.localStorage.clear();
    stubNetwork();
  });
  afterEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('공개 대기 경기가 있으면 가장 최근 기록 한 줄과 함께 뜬다', async () => {
    const { result } = mount();

    await waitFor(() => expect(result.current.nudge).toBeDefined());
    expect(result.current.nudge).toMatchObject({
      pendingCount: 1,
      mentionsRanking: true,
      latestRecord: { matchup: '마포 FC vs 합정 유나이티드', result: 'WON', stats: '내 기록 · 1골 · 1도움' },
    });
    expect(result.current.nudge?.latestRecord?.caption).toBe('9/30 (수) · 마포 주말 리그');
  });

  it('넘기기 전에는 몇 번을 열어도(설정에 다녀와도) 소진되지 않는다', async () => {
    for (let visit = 0; visit < 4; visit += 1) {
      const { result, unmount } = mount();
      await waitFor(() => expect(result.current.nudge).toBeDefined());
      unmount();
    }
  });

  it('X 로 넘기면 같은 대기 경기 수에서는 다시 뜨지 않고, 새 대기 경기가 생기면 다시 뜬다', async () => {
    const first = mount();
    await waitFor(() => expect(first.result.current.nudge).toBeDefined());
    act(() => first.result.current.nudge?.onDismiss());
    expect(first.result.current.nudge).toBeUndefined();
    first.unmount();

    // 같은 수 -- 다시 열어도 안 뜬다. 뜨지 않음이 "아직 로딩 중"이 아님을 동의 응답이 반영된 뒤에 확인한다.
    const sameClient = newClient();
    const same = mount({}, sameClient);
    await untilConsentApplied(sameClient);
    expect(same.result.current.nudge).toBeUndefined();
    same.unmount();

    // 새 경기 한 판이 확정돼 2경기가 됐다.
    stubNetwork({ consent: () => consentResponse({ pendingRecordCount: 2 }) });
    const grown = mount();
    await waitFor(() => expect(grown.result.current.nudge).toMatchObject({ pendingCount: 2 }));
  });

  it('응답을 남긴 사람("공개 안 함"·공개)에게는 대기 경기가 있어도 뜨지 않는다', async () => {
    stubNetwork({ consent: () => consentResponse({ hasResponded: true, granted: false }) });
    const queryClient = newClient();
    const { result } = mount({}, queryClient);

    await untilConsentApplied(queryClient);
    // 대조: 같은 조건에서 hasResponded 만 false 이면 뜨는 것은 첫 테스트가 보여 준다.
    expect(result.current.nudge).toBeUndefined();
    expect(v1GetMock).not.toHaveBeenCalledWith(expect.stringContaining('/records'), expect.anything());
  });

  it('공개할 경기가 없으면 뜨지 않는다 — 답이 오기 전에는 「아직 모름」이고, 온 뒤에는 「없음」이다', async () => {
    stubNetwork({ consent: () => consentResponse({ pendingRecordCount: 0 }) });
    const queryClient = newClient();
    const { result } = mount({}, queryClient);
    expect(result.current).toEqual({ nudge: undefined, pending: true });

    await untilConsentApplied(queryClient);
    expect(result.current).toEqual({ nudge: undefined, pending: false });
    expect(v1GetMock).not.toHaveBeenCalledWith(expect.stringContaining('/records'), expect.anything());
  });

  it('답이 저장돼 있는 채로 홈에 돌아오면 첫 렌더부터 뜬다 — 「아직 모름」을 한 번 거치면 카드가 깜빡인다', async () => {
    const queryClient = newClient();
    const first = mount({}, queryClient);
    await waitFor(() => expect(first.result.current.nudge).toBeDefined());
    first.unmount();

    const renders: Array<ReturnType<typeof useRecordConsentNudge>> = [];
    renderHook(() => renders.push(useRecordConsentNudge({ enabled: true, userId: USER })), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
    });
    expect(renders[0]).toMatchObject({ nudge: { pendingCount: 1 }, pending: false });
  });

  it('다른 계정이 넘긴 기록은 내 배너를 가리지 않는다', async () => {
    const other = mount({ userId: 'user-b' });
    await waitFor(() => expect(other.result.current.nudge).toBeDefined());
    act(() => other.result.current.nudge?.onDismiss());
    other.unmount();

    const mine = mount({ userId: USER });
    await waitFor(() => expect(mine.result.current.nudge).toBeDefined());
  });

  it('내 기록을 불러오는 동안에는 뜨지 않고, 불러오지 못하면 기록 한 줄 없이 뜬다', async () => {
    let reject!: (reason: Error) => void;
    stubNetwork({ records: () => new Promise((_, rej) => { reject = rej; }) });
    const { result } = mount();

    await waitFor(() => expect(v1GetMock).toHaveBeenCalledWith(expect.stringContaining('/records'), expect.anything()));
    expect(result.current).toEqual({ nudge: undefined, pending: true });

    reject(new Error('network'));
    await waitFor(() => expect(result.current.nudge).toBeDefined());
    expect(result.current.pending).toBe(false);
    expect(result.current.nudge?.latestRecord).toBeUndefined();
    expect(result.current.nudge?.mentionsRanking).toBe(false);
    expect(result.current.nudge?.pendingCount).toBe(1);
  });

  it('로그인·온보딩 전(enabled=false)에는 동의 상태(/me/record-consent)도 기록도 조회하지 않는다 — 손님 홈의 401', async () => {
    const off = mount({ enabled: false });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(off.result.current).toEqual({ nudge: undefined, pending: false });
    expect(v1GetMock).not.toHaveBeenCalled();
  });

  it('계정을 모르면 기록을 조회하지 않는다', async () => {
    const anonymousClient = newClient();
    const anonymous = mount({ userId: null }, anonymousClient);

    await untilConsentApplied(anonymousClient);
    expect(anonymous.result.current.nudge).toBeUndefined();
    expect(v1GetMock).not.toHaveBeenCalledWith(expect.stringContaining('/records'), expect.anything());
  });

  it('공개하기는 고정 정책 해시로 granted:true 를 저장한다', async () => {
    v1PutMock.mockResolvedValue(consentResponse({ granted: true, hasResponded: true, pendingRecordCount: 0 }) as never);
    const { result } = mount();
    await waitFor(() => expect(result.current.nudge).toBeDefined());

    act(() => result.current.nudge?.onGrant());

    await waitFor(() =>
      expect(v1PutMock).toHaveBeenCalledWith('/me/record-consent', { granted: true, policyHash: 'v1-public-record-consent-1' }),
    );
    // 저장 응답이 캐시에 반영되면 배너는 스스로 사라진다.
    await waitFor(() => expect(result.current.nudge).toBeUndefined());
  });

  it('공개 저장이 실패하면 배너는 남고 「공개하지 못했어요」 문장이 실리며, 성공 안내는 나가지 않는다', async () => {
    v1PutMock.mockRejectedValue(serverError());
    const onGranted = vi.fn();
    const onDeclined = vi.fn();
    const { result } = mount({ onGranted, onDeclined });
    await waitFor(() => expect(result.current.nudge).toBeDefined());
    expect(result.current.nudge?.errorMessage).toBeUndefined();

    act(() => result.current.nudge?.onGrant());

    await waitFor(() => expect(result.current.nudge?.errorMessage).toBe('공개하지 못했어요. 잠시 후 다시 시도해 주세요.'));
    expect(result.current.nudge?.saving).toBe(false);
    expect(onGranted).not.toHaveBeenCalled();
    expect(onDeclined).not.toHaveBeenCalled();
  });

  it('실패한 뒤 다시 눌러 저장되면 오류가 걷히고 성공 안내가 한 번 나간다', async () => {
    v1PutMock.mockRejectedValueOnce(serverError());
    v1PutMock.mockResolvedValueOnce(consentResponse({ granted: true, hasResponded: true, pendingRecordCount: 0 }) as never);
    const onGranted = vi.fn();
    const { result } = mount({ onGranted });
    await waitFor(() => expect(result.current.nudge).toBeDefined());

    act(() => result.current.nudge?.onGrant());
    await waitFor(() => expect(result.current.nudge?.errorMessage).toBeDefined());
    act(() => result.current.nudge?.onGrant());

    await waitFor(() => expect(onGranted).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.nudge).toBeUndefined());
  });

  it('공개하지 않을래요는 고정 정책 해시로 granted:false 를 저장하고, 저장된 뒤 알린다 — 새 경기가 생겨도 다시 뜨지 않는다', async () => {
    v1PutMock.mockResolvedValue(consentResponse({ granted: false, hasResponded: true, pendingRecordCount: 1 }) as never);
    const onGranted = vi.fn();
    const onDeclined = vi.fn();
    const { result } = mount({ onGranted, onDeclined });
    await waitFor(() => expect(result.current.nudge).toBeDefined());

    act(() => result.current.nudge?.onDecline());

    await waitFor(() =>
      expect(v1PutMock).toHaveBeenCalledWith('/me/record-consent', { granted: false, policyHash: 'v1-public-record-consent-1' }),
    );
    await waitFor(() => expect(result.current.nudge).toBeUndefined());
    expect(onDeclined).toHaveBeenCalledTimes(1);
    expect(onGranted).not.toHaveBeenCalled();

    // X 와 달리 브라우저가 아니라 서버에 응답이 남는다: 다음 방문(새 경기 3건)에도, 브라우저 저장소 없이도 뜨지 않는다.
    window.localStorage.clear();
    stubNetwork({ consent: () => consentResponse({ granted: false, hasResponded: true, pendingRecordCount: 3 }) });
    const nextVisitClient = newClient();
    const nextVisit = mount({}, nextVisitClient);
    await untilConsentApplied(nextVisitClient);
    expect(nextVisit.result.current.nudge).toBeUndefined();
  });

  it('공개하지 않을래요가 실패하면 「공개 안 함」 문장만 실리고 알림은 나가지 않으며, 다시 눌러 저장되면 오류가 걷힌다', async () => {
    v1PutMock.mockRejectedValueOnce(serverError());
    v1PutMock.mockResolvedValueOnce(consentResponse({ granted: false, hasResponded: true }) as never);
    const onGranted = vi.fn();
    const onDeclined = vi.fn();
    const { result } = mount({ onGranted, onDeclined });
    await waitFor(() => expect(result.current.nudge).toBeDefined());

    act(() => result.current.nudge?.onDecline());

    await waitFor(() => expect(result.current.nudge?.errorMessage).toBe('공개 안 함을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.'));
    expect(result.current.nudge?.pendingCount).toBe(1);
    expect(result.current.nudge?.saving).toBe(false);
    expect(onDeclined).not.toHaveBeenCalled();
    expect(onGranted).not.toHaveBeenCalled();

    act(() => result.current.nudge?.onDecline());
    await waitFor(() => expect(result.current.nudge).toBeUndefined());
    expect(onDeclined).toHaveBeenCalledTimes(1);
  });

  it('저장하는 동안 어느 쪽 버튼을 눌렀는지 알려 준다 — 공개하기 글자는 공개하기를 눌렀을 때만 「적용 중」이다', async () => {
    let resolveDecline!: (value: unknown) => void;
    v1PutMock.mockReturnValueOnce(new Promise((resolve) => { resolveDecline = resolve; }) as never);
    const { result } = mount();
    await waitFor(() => expect(result.current.nudge).toBeDefined());
    expect(result.current.nudge).toMatchObject({ saving: false, granting: false });

    act(() => result.current.nudge?.onDecline());
    await waitFor(() => expect(result.current.nudge?.saving).toBe(true));
    expect(result.current.nudge?.granting).toBe(false);

    await act(async () => resolveDecline(consentResponse({ granted: false, hasResponded: true })));
    await waitFor(() => expect(result.current.nudge).toBeUndefined());

    let resolveGrant!: (value: unknown) => void;
    v1PutMock.mockReturnValueOnce(new Promise((resolve) => { resolveGrant = resolve; }) as never);
    const grantRun = mount();
    await waitFor(() => expect(grantRun.result.current.nudge).toBeDefined());

    act(() => grantRun.result.current.nudge?.onGrant());
    await waitFor(() => expect(grantRun.result.current.nudge).toMatchObject({ saving: true, granting: true }));

    await act(async () => resolveGrant(consentResponse({ granted: true, hasResponded: true, pendingRecordCount: 0 })));
    await waitFor(() => expect(grantRun.result.current.nudge).toBeUndefined());
  });
});
