import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as clientErrorReporter from '@/lib/client-error-reporter';
import { buildAdminMetricsFixture } from '@/test/msw/admin-metrics-handlers';
import type { AdminMetricsDay, AdminMetricsPeriod, AdminMetricsResponse } from '@/types/admin-metrics';
import { MetricsClient } from './metrics-client';

const NOW = '2026-12-19T00:00:00.000Z';
const server = setupServer();
const clients: QueryClient[] = [];
let requestedDays: string[];

type Mutate = (day: AdminMetricsDay, indexFromOldest: number) => AdminMetricsDay;

function success(data: unknown) {
  return HttpResponse.json({ status: 'success', data, timestamp: NOW });
}
function failure(status: number, message: string, code = 'METRICS_TEST_ERROR') {
  return HttpResponse.json({ status: 'error', statusCode: status, code, message, timestamp: NOW }, { status });
}

/** 요청한 기간대로 응답을 만든다. 요청 기록은 `requestedDays` 에 쌓인다. */
function serve(mutate?: Mutate) {
  server.use(
    http.get('*/api/v1/admin/metrics', ({ request }) => {
      const days = new URL(request.url).searchParams.get('days') ?? '';
      requestedDays.push(days);
      return success(buildAdminMetricsFixture(Number(days) as AdminMetricsPeriod, mutate));
    }),
  );
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  requestedDays = [];
  server.use(http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  server.resetHandlers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <MetricsClient />
    </QueryClientProvider>,
  );
}

// 카드 제목(h2)과 같은 이름이 있을 수 있어 KPI 라벨(p)만 고른다.
const tileOf = (label: string) =>
  screen.getAllByText(label).find((element) => element.tagName === 'P')?.parentElement as HTMLElement;
const isCurrent = (index: number, days: number) => index >= days;

describe('지표 화면 기간 전환', () => {
  it('기본 30일로 요청하고, 7일을 누르면 7일로 다시 요청해 범위가 바뀐다', async () => {
    serve();
    renderPage();

    expect(await screen.findByText(/11월 19일 ~ 12월 18일/)).toBeInTheDocument();
    expect(requestedDays).toEqual(['30']);
    expect(screen.getByRole('button', { name: '30일' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '7일' }));

    expect(await screen.findByText(/12월 12일 ~ 12월 18일/)).toBeInTheDocument();
    expect(requestedDays).toEqual(['30', '7']);
    expect(screen.getByRole('button', { name: '7일' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '30일' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('새 기간을 받아 오는 동안 직전 기간 화면을 그대로 두고, 도착하면 바꾼다', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get('*/api/v1/admin/metrics', async ({ request }) => {
        const days = new URL(request.url).searchParams.get('days') ?? '';
        requestedDays.push(days);
        if (days === '90') await gate;
        return success(buildAdminMetricsFixture(Number(days) as AdminMetricsPeriod));
      }),
    );
    renderPage();
    await screen.findByText(/11월 19일 ~ 12월 18일/);

    fireEvent.click(screen.getByRole('button', { name: '90일' }));
    await waitFor(() => expect(requestedDays).toEqual(['30', '90']));
    // 응답이 아직 없다 — 스켈레톤으로 바뀌지 않고 직전(30일) 화면이 남는다.
    expect(screen.getByText(/11월 19일 ~ 12월 18일/)).toBeInTheDocument();
    expect(screen.queryByLabelText('지표를 불러오는 중이에요')).toBeNull();

    release();
    expect(await screen.findByText(/9월 20일 ~ 12월 18일/)).toBeInTheDocument();
  });
});

describe('지표 화면 직전 기간 대비', () => {
  it('늘었으면 올림, 줄었으면 내림으로 방향과 크기를 함께 알린다', async () => {
    serve((day, index) => ({ ...day, activeUsers: isCurrent(index, 30) ? 110 : 100 }));
    renderPage();
    await screen.findByText(/11월 19일 ~ 12월 18일/);
    expect(tileOf('하루 평균 활성 사용자')).toHaveTextContent(/110/);
    expect(tileOf('하루 평균 활성 사용자')).toHaveTextContent(/10%\s*늘었어요/);
    expect(tileOf('하루 평균 활성 사용자')).toHaveTextContent('직전 30일보다');
    cleanup();

    serve((day, index) => ({ ...day, activeUsers: isCurrent(index, 30) ? 90 : 100 }));
    renderPage();
    await screen.findByText(/11월 19일 ~ 12월 18일/);
    expect(tileOf('하루 평균 활성 사용자')).toHaveTextContent(/10%\s*줄었어요/);
  });

  it('직전 기간 기록이 없으면 증감을 지어내지 않는다', async () => {
    serve((day, index) => ({ ...day, activeUsers: isCurrent(index, 30) ? 100 : null }));
    renderPage();
    await screen.findByText(/11월 19일 ~ 12월 18일/);
    expect(tileOf('하루 평균 활성 사용자')).toHaveTextContent('직전 30일과 비교할 기록이 아직 없어요');
    expect(tileOf('하루 평균 활성 사용자')).not.toHaveTextContent(/늘었어요|줄었어요/);
  });

  it('알림 열람률은 %p 로 비교하고, 앱 안 알림 기준임을 밝힌다', async () => {
    serve((day, index) => ({ ...day, notifications: { sent: 200, read: isCurrent(index, 30) ? 120 : 100 } }));
    renderPage();
    await screen.findByText(/11월 19일 ~ 12월 18일/);
    const tile = tileOf('알림 열람률');
    expect(tile).toHaveTextContent('60%');
    expect(tile).toHaveTextContent(/10%p\s*늘었어요/);
    expect(tile).toHaveTextContent('앱 안 알림 기준 · 푸시는 기록 전');
  });
});

describe('지표 화면 기록 없음', () => {
  const first10Missing: Mutate = (day, index) =>
    isCurrent(index, 30) && index - 30 < 10 ? { ...day, activeUsers: null } : isCurrent(index, 30) ? { ...day, activeUsers: 200 } : day;

  it('기록 없는 날은 평균에서 빠지고 표에서는 0 이 아니라 기록 없음으로 읽힌다', async () => {
    serve(first10Missing);
    renderPage();
    await screen.findByText(/11월 19일 ~ 12월 18일/);
    // 값이 있는 20일만 평균(200). 없는 날을 0 으로 세면 133 이 된다.
    expect(tileOf('하루 평균 활성 사용자')).toHaveTextContent('200');
    expect(tileOf('하루 평균 활성 사용자')).not.toHaveTextContent('133');

    fireEvent.click(screen.getByRole('button', { name: '표로 보기' }));
    const table = screen.getByRole('region', { name: '하루 활성 사용자 표' });
    expect(within(table).getAllByRole('row')).toHaveLength(31); // 머리글 + 30일
    expect(within(table).getAllByText('기록 없음')).toHaveLength(10);
  });

  it('집계 기록이 하나도 없으면 빈 상태를 보여 주고 CSV 는 막는다', async () => {
    const empty: AdminMetricsResponse = buildAdminMetricsFixture(30, (day) => ({
      ...day,
      activeUsers: null,
      applications: { match: null, teamMatch: null, tournament: null },
      signup: { completed: null, onboardingCompleted: null, firstApplication: null },
      notifications: { sent: null, read: null },
    }));
    server.use(http.get('*/api/v1/admin/metrics', () => success({ ...empty, aggregatedAt: null })));
    renderPage();

    expect(await screen.findByText('아직 집계된 지표가 없어요')).toBeInTheDocument();
    expect(screen.getByText('아직 집계된 기록이 없어요')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /CSV 내려받기/ })).toBeDisabled();
  });

  it('기록이 있으면 CSV 버튼이 켜져 있다', async () => {
    serve();
    renderPage();
    await screen.findByText(/11월 19일 ~ 12월 18일/);
    expect(screen.getByRole('button', { name: /CSV 내려받기/ })).toBeEnabled();
    expect(screen.getByText(/마지막 집계 2026\.12\.19 00:10/)).toBeInTheDocument();
  });
});

describe('지표 화면 권한·오류', () => {
  it('403 이면 권한 안내와 돌아갈 곳만 보여 주고 기간 선택은 두지 않으며, 클라이언트 오류로 보고하지 않는다', async () => {
    const reportSpy = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    server.use(http.get('*/api/v1/admin/metrics', () => failure(403, '지표는 owner·ops 관리자만 볼 수 있어요.', 'PERMISSION_DENIED')));
    renderPage();

    expect(await screen.findByText('지표를 볼 수 없는 계정이에요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '대시보드로 돌아가기' })).toHaveAttribute('href', '/admin');
    expect(screen.queryByRole('button', { name: '7일' })).toBeNull();
    expect(screen.queryByRole('button', { name: /CSV 내려받기/ })).toBeNull();
    // 다시 해도 소용없는 막힘이라 재시도 버튼도 없다.
    expect(screen.queryByRole('button', { name: '다시 시도하기' })).toBeNull();
    // 예상된 제품 상태라 모니터링에 오류로 쌓이지 않는다.
    expect(reportSpy).not.toHaveBeenCalled();
  });

  it('서버 오류면 사유와 다시 시도를 보여 주고, 다시 시도하면 다시 요청해 화면을 채운다', async () => {
    const reportSpy = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    let calls = 0;
    server.use(
      http.get('*/api/v1/admin/metrics', () => {
        calls += 1;
        return calls === 1 ? failure(500, '집계 표를 읽지 못했어요.') : success(buildAdminMetricsFixture(30));
      }),
    );
    renderPage();

    expect(await screen.findByText('지표를 불러오지 못했어요')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('집계 표를 읽지 못했어요.');
    expect(reportSpy).toHaveBeenCalledTimes(1);
    // 오류여도 기간은 바꿀 수 있다.
    expect(screen.getByRole('button', { name: '7일' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '다시 시도하기' }));
    expect(await screen.findByText(/11월 19일 ~ 12월 18일/)).toBeInTheDocument();
    expect(calls).toBe(2);
  });
});

describe('지표 화면 CSV 와 기간 전환', () => {
  it('새 기간을 받아 오는 동안에는 직전 기간 데이터가 남아 있어도 CSV 를 막고, 도착하면 푼다', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get('*/api/v1/admin/metrics', async ({ request }) => {
        const days = new URL(request.url).searchParams.get('days') ?? '';
        if (days === '7') await gate;
        return success(buildAdminMetricsFixture(Number(days) as AdminMetricsPeriod));
      }),
    );
    renderPage();
    await screen.findByText(/11월 19일 ~ 12월 18일/);
    expect(screen.getByRole('button', { name: /CSV 내려받기/ })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: '7일' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '7일' })).toHaveAttribute('aria-pressed', 'true'));
    // 화면에는 아직 30일 범위가 남아 있다.
    expect(screen.getByText(/11월 19일 ~ 12월 18일/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /CSV 내려받기/ })).toBeDisabled();

    release();
    expect(await screen.findByText(/12월 12일 ~ 12월 18일/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /CSV 내려받기/ })).toBeEnabled();
  });

  it('새 기간 요청이 실패하면 직전 기간 데이터로 CSV 를 받을 수 없다', async () => {
    server.use(
      http.get('*/api/v1/admin/metrics', ({ request }) => {
        const days = new URL(request.url).searchParams.get('days') ?? '';
        return days === '7' ? failure(500, '집계 표를 읽지 못했어요.') : success(buildAdminMetricsFixture(Number(days) as AdminMetricsPeriod));
      }),
    );
    renderPage();
    await screen.findByText(/11월 19일 ~ 12월 18일/);

    fireEvent.click(screen.getByRole('button', { name: '7일' }));
    expect(await screen.findByText('지표를 불러오지 못했어요')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /CSV 내려받기/ })).toBeDisabled();
  });
});

describe('지표 화면 표·CSV', () => {
  it('표로 보기는 차트를 같은 숫자의 표로 바꾸고, 차트로 보기로 돌아온다', async () => {
    serve();
    renderPage();
    await screen.findByText(/11월 19일 ~ 12월 18일/);
    const completed = buildAdminMetricsFixture(30).current.signup.completed as number;

    expect(screen.getByRole('list', { name: '가입 퍼널' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '가입 퍼널 표' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '표로 보기' }));
    const funnelTable = screen.getByRole('region', { name: '가입 퍼널 표' });
    const firstRow = within(funnelTable).getAllByRole('row')[1];
    expect(firstRow).toHaveTextContent('가입 완료');
    expect(firstRow).toHaveTextContent(completed.toLocaleString('ko-KR'));
    expect(screen.queryByRole('list', { name: '가입 퍼널' })).toBeNull();
    expect(screen.getByRole('region', { name: '일별 신청 수 표' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '차트로 보기' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '차트로 보기' }));
    expect(screen.getByRole('list', { name: '가입 퍼널' })).toBeInTheDocument();
  });

  it('주별 요약은 7일이 안 되는 양 끝 주를 일수와 함께 밝힌다', async () => {
    serve();
    renderPage();
    await screen.findByText(/11월 19일 ~ 12월 18일/);
    const weekly = screen.getByRole('region', { name: '주별 요약 표' });
    // 2026-11-19(목) ~ 12-18(금): 앞 주는 4일, 마지막 주는 월~금 5일(아직 진행 중).
    expect(within(weekly).getByText('11/16 주 (4일만)')).toBeInTheDocument();
    expect(within(weekly).getByText('12/14 주 (진행 중, 5일)')).toBeInTheDocument();
    expect(within(weekly).getByText('12/7 주')).toBeInTheDocument();
    // 가장 최근 주가 맨 위다.
    expect(within(weekly).getAllByRole('row')[1]).toHaveTextContent('12/14 주');
  });

  it('CSV 는 BOM + 머리글 + 일별 한 줄이고, 기록 없는 칸은 비어 있으며, 파일 이름에 기간이 들어간다', async () => {
    serve((day, index) => (index === 30 ? { ...day, activeUsers: null, applications: { match: null, teamMatch: null, tournament: null }, signup: { completed: null, onboardingCompleted: null, firstApplication: null }, notifications: { sent: null, read: null } } : day));
    const blobs: Blob[] = [];
    // 브라우저 다운로드 API: jsdom 에는 없어 최소한으로 대체한다.
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return 'blob:metrics';
    });
    URL.revokeObjectURL = vi.fn();
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(this: HTMLAnchorElement) {
      downloads.push(this.download);
    });

    renderPage();
    await screen.findByText(/11월 19일 ~ 12월 18일/);
    fireEvent.click(screen.getByRole('button', { name: /CSV 내려받기/ }));

    expect(downloads).toEqual(['teameet-metrics-2026-11-19_2026-12-18.csv']);
    const bytes = await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blobs[0]);
    });
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const lines = new TextDecoder().decode(bytes.slice(3)).split('\r\n');
    expect(lines).toHaveLength(31);
    expect(lines[0]).toMatch(/^날짜,활성 사용자,/);
    expect(lines[1]).toBe('2026-11-19,,,,,,,,,,');
    expect(lines[30]).toMatch(/^2026-12-18,\d+,/);
  });
});
