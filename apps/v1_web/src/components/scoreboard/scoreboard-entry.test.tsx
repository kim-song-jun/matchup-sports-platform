import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { V1DataSourceProvider, liveV1DataSource } from '@/components/providers/v1-data-source';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { makeDetail, makeDetailFixture, makeEntry, makeGroup, makeLeagueDetail, makeLeagueEntry, makeSchedule } from '@/test/msw/scoreboard-fixtures';
import { createScoreboardBackend } from '@/test/msw/scoreboard-handlers';
import { SB_NOW_MS } from '@/test/scoreboard-fake-clock';
import type { V1TournamentDetail } from '@/types/api';
import type { V1LeagueFixture } from '@/types/league-match';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import { ScoreboardEntry, ScoreboardEntryButton, entryFieldOptions, shouldShowScoreboardEntry } from './scoreboard-entry';
import type { ScoreboardScopeDetail } from './scoreboard-model';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.useRealTimers();
  onlineManager.setOnline(true);
});
afterAll(() => server.close());

// 한국 시각 2026-12-06 14:08. Date 만 가짜로 돌려 MSW 응답과 RTL 대기는 실제 시계로 간다.
function fakeNow(nowMs: number = SB_NOW_MS): void {
  vi.useFakeTimers({ toFake: ['Date'], now: nowMs });
}

const TODAY_10 = '2026-12-06T01:00:00.000Z';
const TOMORROW_10 = '2026-12-07T01:00:00.000Z';
const YESTERDAY_10 = '2026-12-05T01:00:00.000Z';

let entrySeq = 0;
function fieldEntry(fieldName: string | null, overrides: Partial<PublicScheduleEntry> = {}): PublicScheduleEntry {
  entrySeq += 1;
  return makeEntry({
    fixtureId: `fx-${entrySeq}`,
    status: 'scheduled',
    fieldId: fieldName === null ? null : `id-${fieldName}`,
    fieldName,
    ...overrides,
  });
}

const tournament = (overrides: Partial<V1TournamentDetail> = {}) =>
  makeDetail({ id: 't1', fixtures: [makeDetailFixture()], ...overrides });
const league = (overrides: Partial<V1TournamentDetail> & { entries?: readonly PublicScheduleEntry[] } = {}) =>
  makeLeagueDetail({ id: 'lg1', ...overrides });
const leagueFixture = (overrides: Partial<V1LeagueFixture> = {}): V1LeagueFixture => ({
  teamMatchId: 'm1',
  title: '3주차',
  homeTeamId: 'a',
  awayTeamId: 'b',
  startAt: '2026-12-13T01:00:00.000Z',
  placeName: '망원 풋살장',
  status: 'matched',
  ...overrides,
});

describe('shouldShowScoreboardEntry — 대회', () => {
  beforeEach(() => fakeNow());

  it('진행 중·모집 마감 + 대진 공개 + 예정 시각이 있는 대진이면 보인다(옛 대회·리그 방식 대회 포함)', () => {
    expect(shouldShowScoreboardEntry(tournament())).toBe(true);
    expect(shouldShowScoreboardEntry(tournament({ status: 'closed' }))).toBe(true);
    expect(shouldShowScoreboardEntry(tournament({ kind: null }))).toBe(true);
    expect(shouldShowScoreboardEntry(tournament({ format: 'league' }))).toBe(true);
  });

  it.each(['completed', 'open', 'draft', 'cancelled'] as const)('상태 %s 에는 없다', (status) => {
    expect(shouldShowScoreboardEntry(tournament({ status }))).toBe(false);
  });

  it('대진이 공개되지 않았으면 없다. 예약 공개는 시각이 지나야 보인다', () => {
    expect(shouldShowScoreboardEntry(tournament({ bracketPublishedAt: null, bracketPublishScheduledAt: null }))).toBe(false);
    expect(shouldShowScoreboardEntry(tournament({ bracketPublishedAt: null, bracketPublishScheduledAt: '2026-12-07T00:00:00.000Z' }))).toBe(false);
    expect(shouldShowScoreboardEntry(tournament({ bracketPublishedAt: null, bracketPublishScheduledAt: '2026-12-05T00:00:00.000Z' }))).toBe(true);
  });

  it('예정 시각이 있는 대진이 하나도 없으면 없다 — 시각 없는 대진·취소 대진은 세지 않는다', () => {
    expect(shouldShowScoreboardEntry(tournament({ fixtures: [] }))).toBe(false);
    expect(shouldShowScoreboardEntry(tournament({ fixtures: [makeDetailFixture({ scheduledAt: null })] }))).toBe(false);
    expect(shouldShowScoreboardEntry(tournament({ fixtures: [makeDetailFixture({ status: 'cancelled', liveStatus: 'cancelled' })] }))).toBe(false);
    expect(
      shouldShowScoreboardEntry(
        tournament({ fixtures: [makeDetailFixture({ id: 'fx-c', liveStatus: 'cancelled' }), makeDetailFixture({ id: 'fx-ok' })] }),
      ),
    ).toBe(true);
  });

  it('대회는 리그 경기(leagueFixtures)를 보지 않는다', () => {
    expect(shouldShowScoreboardEntry(tournament({ fixtures: [], leagueFixtures: [leagueFixture()] }))).toBe(false);
  });
});

describe('shouldShowScoreboardEntry — 정규 리그(경기 당일이 아니어도, 대진 공개와 무관)', () => {
  beforeEach(() => fakeNow());

  it('진행 중·끝난 상태(closed) + 취소 아닌 경기 하나면 보인다 — 다음 주 경기뿐이어도, 대진 공개 시각이 없어도', () => {
    expect(shouldShowScoreboardEntry(league())).toBe(true);
    expect(shouldShowScoreboardEntry(league({ bracketPublishedAt: null, bracketPublishScheduledAt: null }))).toBe(true);
    expect(shouldShowScoreboardEntry(league({ status: 'closed' }))).toBe(true);
    expect(shouldShowScoreboardEntry(league({ leagueFixtures: [leagueFixture({ startAt: '2027-03-01T01:00:00.000Z' })] }))).toBe(true);
  });

  it.each(['completed', 'draft', 'open', 'cancelled'] as const)('상태 %s 에는 없다', (status) => {
    expect(shouldShowScoreboardEntry(league({ status }))).toBe(false);
  });

  it('취소가 아닌 경기가 없으면 없다 — 경기 없음, 팀 매치 취소, 경기(Game) 취소 모두', () => {
    expect(shouldShowScoreboardEntry(league({ leagueFixtures: [] }))).toBe(false);
    expect(shouldShowScoreboardEntry(league({ leagueFixtures: [leagueFixture({ status: 'cancelled' })] }))).toBe(false);
    expect(shouldShowScoreboardEntry(league({ leagueFixtures: [leagueFixture({ gameState: 'CANCELLED' })] }))).toBe(false);
    expect(
      shouldShowScoreboardEntry(
        league({ leagueFixtures: [leagueFixture({ status: 'cancelled' }), leagueFixture({ teamMatchId: 'm2', gameState: 'CANCELLED' })] }),
      ),
    ).toBe(false);
    expect(
      shouldShowScoreboardEntry(
        league({ leagueFixtures: [leagueFixture({ status: 'cancelled' }), leagueFixture({ teamMatchId: 'm2' })] }),
      ),
    ).toBe(true);
  });

  it('리그는 대회 대진(fixtures)을 보지 않는다', () => {
    expect(shouldShowScoreboardEntry(league({ leagueFixtures: [], fixtures: [makeDetailFixture()] }))).toBe(false);
  });
});

describe('entryFieldOptions — 오늘 경기장, 오늘이 없으면 가장 가까운 다음 경기일', () => {
  it('오늘 경기가 있으면 오늘 구장만, 자연 정렬로(내일 구장은 뺀다)', () => {
    const entries = [
      fieldEntry('구장 10', { scheduledAt: TODAY_10 }),
      fieldEntry('구장 2', { scheduledAt: TODAY_10 }),
      fieldEntry('구장 1', { scheduledAt: TODAY_10 }),
      fieldEntry('내일 구장', { scheduledAt: TOMORROW_10 }),
    ];
    expect(entryFieldOptions(entries, SB_NOW_MS)).toEqual(['구장 1', '구장 2', '구장 10']);
  });

  it('오늘 경기가 없으면 가장 가까운 다음 경기일의 구장 — 그다음 날 구장은 뺀다', () => {
    const entries = [
      fieldEntry('모레 구장', { scheduledAt: '2026-12-09T01:00:00.000Z' }),
      fieldEntry('성수 풋살장', { scheduledAt: TOMORROW_10 }),
      fieldEntry('망원 풋살장', { scheduledAt: TOMORROW_10 }),
    ];
    expect(entryFieldOptions(entries, SB_NOW_MS)).toEqual(['망원 풋살장', '성수 풋살장']);
  });

  it('취소 경기의 구장과 구장 미정은 고를 구장이 아니다 — 오늘 경기가 취소뿐이면 오늘 경기가 없는 것이다', () => {
    const entries = [
      fieldEntry('합정 풋살장', { scheduledAt: TODAY_10, status: 'cancelled' }),
      fieldEntry(null, { scheduledAt: TODAY_10 }),
      fieldEntry('망원 풋살장', { scheduledAt: TOMORROW_10 }),
      fieldEntry('성수 풋살장', { scheduledAt: TOMORROW_10 }),
      fieldEntry('연남 풋살장', { scheduledAt: TOMORROW_10, status: 'cancelled' }),
    ];
    expect(entryFieldOptions(entries, SB_NOW_MS)).toEqual(['망원 풋살장', '성수 풋살장']);
  });

  it('같은 이름의 구장은 한 번만 낸다', () => {
    const entries = [
      fieldEntry('A구장', { scheduledAt: TODAY_10, fieldId: 'id-1' }),
      fieldEntry('A구장', { scheduledAt: TODAY_10, fieldId: 'id-2' }),
    ];
    expect(entryFieldOptions(entries, SB_NOW_MS)).toEqual(['A구장']);
  });

  it('지난 경기뿐이거나 경기가 없으면 빈 목록', () => {
    expect(entryFieldOptions([fieldEntry('A구장', { scheduledAt: YESTERDAY_10, status: 'ended' })], SB_NOW_MS)).toEqual([]);
    expect(entryFieldOptions([], SB_NOW_MS)).toEqual([]);
  });
});

describe('ScoreboardEntry — 고르기 창', () => {
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fakeNow();
    writeText = vi.fn().mockResolvedValue(undefined);
    // jsdom 에는 클립보드가 없다 — 불가피한 브라우저 API 대역.
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  });
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  function renderEntry(detail: V1TournamentDetail & Pick<ScoreboardScopeDetail, 'scoreboardDisplayOptions'>) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <ScoreboardEntry tournament={detail} />
      </QueryClientProvider>,
    );
  }
  function serve(
    entries: readonly PublicScheduleEntry[],
    detail: V1TournamentDetail & Pick<ScoreboardScopeDetail, 'scoreboardDisplayOptions'> = tournament(),
  ) {
    const backend = createScoreboardBackend({ detail: detail as V1TournamentDetail, schedule: makeSchedule(entries) });
    server.use(...backend.handlers);
    return backend;
  }
  const openSheet = () => fireEvent.click(screen.getByRole('button', { name: /전체 화면 보기/ }));
  const waitForFieldsReady = () => waitFor(() => expect(screen.getByRole('radio', { name: /한 구장/ })).toBeEnabled());
  const openLink = () => screen.getByRole('link', { name: /새 창으로 열기/ });
  const pickMode = (name: RegExp) => fireEvent.click(screen.getByRole('radio', { name }));
  const hrefOf = (link: HTMLElement) => new URL(link.getAttribute('href') ?? '', 'http://localhost');

  it('보이는 조건이 아니면 아무것도 그리지 않는다', () => {
    const { container } = renderEntry(tournament({ status: 'completed' }));
    expect(container).toBeEmptyDOMElement();
  });

  it('창을 열기 전에는 일정을 받지 않고, 열면 쪽 크기를 정해 받는다', async () => {
    const backend = serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })]);
    renderEntry(tournament());
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(backend.scheduleRequests).toHaveLength(0);

    openSheet();
    await waitForFieldsReady();
    expect(backend.scheduleRequests).toEqual([{ cursor: null, limit: String(SCOREBOARD_TIMING.schedulePageLimit) }]);
  });

  it('구장 일정은 화면에 주어진 데이터 소스로 받는다 — 전역 클라이언트를 직접 부르지 않는다', async () => {
    const v1Get = vi.fn().mockResolvedValue(makeSchedule([fieldEntry('A구장', { scheduledAt: TODAY_10 })]));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <V1DataSourceProvider source={{ ...liveV1DataSource, v1Get }}>
          <ScoreboardEntry tournament={tournament()} />
        </V1DataSourceProvider>
      </QueryClientProvider>,
    );
    openSheet();

    await waitForFieldsReady();
    expect(v1Get).toHaveBeenCalledWith('/tournaments/t1/schedule', { limit: SCOREBOARD_TIMING.schedulePageLimit });
  });

  it('모드·구장·화면색을 고르면 그대로 주소가 만들어지고 새 창으로 열린다', async () => {
    serve([
      fieldEntry('A구장', { scheduledAt: TODAY_10 }),
      fieldEntry('B구장', { scheduledAt: TODAY_10 }),
      fieldEntry('C구장', { scheduledAt: TODAY_10, status: 'cancelled' }),
    ]);
    renderEntry(tournament());
    openSheet();
    const dialog = await screen.findByRole('dialog', { name: '전체 화면 보기' });
    await waitForFieldsReady();
    expect(within(dialog).queryByRole('combobox', { name: '구장' })).toBeNull();

    pickMode(/한 구장/);
    await screen.findByRole('option', { name: 'B구장' });
    expect(within(dialog).getAllByRole('option').map((option) => option.textContent)).toEqual(['A구장', 'B구장']);
    fireEvent.change(screen.getByRole('combobox', { name: '구장' }), { target: { value: 'B구장' } });
    fireEvent.click(screen.getByRole('radio', { name: '라이트' }));

    const link = openLink();
    expect(link.getAttribute('href')).toBe('/tournaments/t1/scoreboard?mode=a&field=B%EA%B5%AC%EC%9E%A5&theme=light');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener');
  });

  it('화면색은 「경기장(기본)」과 「라이트」 두 가지이고, 경기장은 주소에 theme 를 싣지 않는다(옛 다크 주소와 같다)', async () => {
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })]);
    renderEntry(tournament());
    openSheet();
    const dialog = await screen.findByRole('dialog', { name: '전체 화면 보기' });
    await waitForFieldsReady();

    const colors = within(within(dialog).getByRole('radiogroup', { name: '화면색' })).getAllByRole('radio');
    expect(colors.map((radio) => radio.textContent)).toEqual(['경기장(기본)', '라이트']);
    expect(screen.getByRole('radio', { name: '경기장(기본)' })).toBeChecked();
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard');

    fireEvent.click(screen.getByRole('radio', { name: '라이트' }));
    fireEvent.click(screen.getByRole('radio', { name: '경기장(기본)' }));
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard');
  });

  it('「TV 에 띄우는 법」 접이식 안내가 열려 있고, 접을 수 있다', async () => {
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })]);
    renderEntry(tournament());
    openSheet();
    const dialog = await screen.findByRole('dialog', { name: '전체 화면 보기' });
    await waitForFieldsReady();

    const summary = within(dialog).getByText('TV 에 띄우는 법');
    const details = summary.closest('details')!;
    expect(details).toHaveProperty('open', true);
    expect(within(details).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'TV·PC 브라우저: 화면 오른쪽 위 「전체 화면」 버튼 또는 F11 키',
      '태블릿·폰: 공유 → 「홈 화면에 추가」로 열면 주소창이 없어요',
    ]);

    fireEvent.click(summary);
    expect(details).toHaveProperty('open', false);
  });

  it('「TV 에 띄우는 법」은 맥에서 F11 대신 Ctrl+⌘+F 를 안내한다', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })]);
    renderEntry(tournament());
    openSheet();
    const dialog = await screen.findByRole('dialog', { name: '전체 화면 보기' });
    await waitForFieldsReady();

    expect(within(dialog).getByText('TV·PC 브라우저: 화면 오른쪽 위 「전체 화면」 버튼 또는 Ctrl+⌘+F')).toBeInTheDocument();
    expect(dialog.textContent).not.toContain('F11');
  });

  it('시트 하단 URL 미리보기·불필요한 설명 문구는 숨기고, 복사·새 창 주소는 부호화된 그대로다', async () => {
    serve([fieldEntry('A 구장', { scheduledAt: TODAY_10 }), fieldEntry('B구장', { scheduledAt: TODAY_10 })]);
    renderEntry(tournament());
    openSheet();
    const dialog = await screen.findByRole('dialog', { name: '전체 화면 보기' });
    await waitForFieldsReady();
    expect(within(dialog).queryByText(/TV·모니터에 띄울 화면을 골라요/)).toBeNull();
    expect(within(dialog).queryByText(/이 대회에서 공개하는 항목만 고를 수 있어요/)).toBeNull();
    expect(dialog.textContent).not.toContain('/tournaments/t1/scoreboard');

    pickMode(/한 구장/);
    await screen.findByRole('option', { name: 'B구장' });
    fireEvent.change(screen.getByRole('combobox', { name: '구장' }), { target: { value: 'B구장' } });
    fireEvent.click(screen.getByRole('radio', { name: '라이트' }));
    expect(dialog.textContent).not.toContain(`${window.location.origin}/tournaments/t1/scoreboard`);

    fireEvent.change(screen.getByRole('combobox', { name: '구장' }), { target: { value: 'A 구장' } });

    const href = openLink().getAttribute('href');
    expect(href).toBe('/tournaments/t1/scoreboard?mode=a&field=A+%EA%B5%AC%EC%9E%A5&theme=light');
    fireEvent.click(screen.getByRole('button', { name: '주소 복사' }));
    expect(await screen.findByText('주소를 복사했어요')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}${href}`);
  });

  it('고르지 않으면 기본 진행판 주소이고, 한 구장은 첫 구장이 기본이며, 한 구장이 아니면 구장 선택과 주소 파라미터를 모두 숨긴다', async () => {
    serve([fieldEntry('B구장', { scheduledAt: TODAY_10 }), fieldEntry('A구장', { scheduledAt: TODAY_10 })]);
    renderEntry(tournament());
    openSheet();
    await waitForFieldsReady();
    expect(screen.queryByRole('combobox', { name: '구장' })).toBeNull();
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard');

    pickMode(/한 구장/);
    expect(screen.getByRole('combobox', { name: '구장' })).toBeEnabled();
    expect(hrefOf(openLink()).searchParams.get('field')).toBe('A구장');

    fireEvent.change(screen.getByRole('combobox', { name: '구장' }), { target: { value: 'B구장' } });
    pickMode(/구장 전체/);
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard?mode=b');
    expect(screen.queryByRole('combobox', { name: '구장' })).toBeNull();

    pickMode(/자동/);
    fireEvent.click(screen.getByRole('radio', { name: '라이트' }));
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard?mode=auto&theme=light');
  });

  it('리그: 오늘 경기가 없으면 다음 경기일의 경기장을 고르고, 취소 경기의 경기장은 없다', async () => {
    fakeNow(Date.parse('2026-12-01T03:00:00.000Z'));
    const lg = league();
    serve(
      [
        makeLeagueEntry({ fixtureId: 'l1', status: 'scheduled', scheduledAt: '2026-12-06T01:00:00.000Z', fieldId: 'f-seongsu', fieldName: '성수 풋살장' }),
        makeLeagueEntry({ fixtureId: 'l2', status: 'scheduled', scheduledAt: '2026-12-06T02:00:00.000Z', fieldId: 'f-mangwon', fieldName: '망원 풋살장' }),
        makeLeagueEntry({ fixtureId: 'l3', status: 'cancelled', scheduledAt: '2026-12-06T03:00:00.000Z', fieldId: 'f-hapjeong', fieldName: '합정 풋살장' }),
        makeLeagueEntry({ fixtureId: 'l4', status: 'scheduled', scheduledAt: '2026-12-13T01:00:00.000Z', fieldId: 'f-yeonnam', fieldName: '연남 풋살장' }),
      ],
      lg,
    );
    renderEntry(lg);
    openSheet();
    const dialog = await screen.findByRole('dialog', { name: '전체 화면 보기' });
    await waitForFieldsReady();

    pickMode(/한 구장/);
    await screen.findByRole('option', { name: '망원 풋살장' });
    expect(within(dialog).getAllByRole('option').map((option) => option.textContent)).toEqual(['망원 풋살장', '성수 풋살장']);
    const url = hrefOf(openLink());
    expect(url.pathname).toBe('/tournaments/lg1/scoreboard');
    expect(url.searchParams.get('mode')).toBe('a');
    expect(url.searchParams.get('field')).toBe('망원 풋살장');
  });

  it('구장을 받는 동안 안내하고 한 구장만 막는다', async () => {
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })]);
    renderEntry(tournament());
    openSheet();
    expect(screen.getByText('구장을 불러오는 중이에요')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /한 구장/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /구장 전체/ })).toBeEnabled();

    await waitForFieldsReady();
    expect(screen.queryByText('구장을 불러오는 중이에요')).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /한 구장/ })).toBeEnabled();
  });

  it('구장 불러오기에 실패하면 해요체로 알리고, 한 구장만 막힌 채 나머지 모드는 연다', async () => {
    server.use(http.get('*/api/v1/tournaments/:id/schedule', () => new HttpResponse(null, { status: 503 })));
    renderEntry(tournament());
    openSheet();
    expect(await screen.findByText(/구장을 불러오지 못했어요/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /한 구장/ })).toBeDisabled();
    expect(screen.queryByRole('combobox', { name: '구장' })).toBeNull();
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard');

    pickMode(/구장 전체/);
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard?mode=b');
  });

  it('기기가 오프라인이어도 구장 받기가 멈추지 않고 실패 안내로 끝난다', async () => {
    onlineManager.setOnline(false);
    server.use(http.get('*/api/v1/tournaments/:id/schedule', () => HttpResponse.error()));
    renderEntry(tournament());
    openSheet();
    expect(await screen.findByText(/구장을 불러오지 못했어요/)).toBeInTheDocument();
    expect(screen.queryByText('구장을 불러오는 중이에요')).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /한 구장/ })).toBeDisabled();
  });

  it('고른 화면 카드에는 색 말고도 확인 표시가 붙는다', async () => {
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })]);
    renderEntry(tournament());
    openSheet();
    await waitForFieldsReady();
    const marked = () =>
      screen.getAllByRole('radio').filter((radio) => radio.closest('label')?.querySelector('svg[aria-hidden="true"]'));

    expect(marked()).toEqual([screen.getByRole('radio', { name: /진행판/ })]);
    pickMode(/한 구장/);
    expect(marked()).toEqual([screen.getByRole('radio', { name: /한 구장/ })]);
  });

  it('고를 구장이 하나도 없으면 한 구장만 막는다', async () => {
    serve([fieldEntry('A구장', { scheduledAt: YESTERDAY_10, status: 'ended' })]);
    renderEntry(tournament());
    openSheet();
    expect(await screen.findByText(/오늘이나 다음 경기일에 쓰는 구장이 없어요/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /한 구장/ })).toBeDisabled();
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard');
  });

  it('주소 복사는 새 창으로 열 주소와 같은 절대 주소를 복사하고, 고른 것이 바뀌면 안내를 걷는다', async () => {
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })]);
    renderEntry(tournament());
    openSheet();
    await waitForFieldsReady();
    pickMode(/구장 전체/);

    fireEvent.click(screen.getByRole('button', { name: '주소 복사' }));
    expect(await screen.findByText('주소를 복사했어요')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/tournaments/t1/scoreboard?mode=b`);

    pickMode(/자동/);
    expect(screen.queryByText('주소를 복사했어요')).not.toBeInTheDocument();
  });

  it('주소 복사가 거절되면 브라우저 원문이 아니라 해요체로 알린다', async () => {
    writeText.mockRejectedValue(new DOMException('Write permission denied.', 'NotAllowedError'));
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })]);
    renderEntry(tournament());
    openSheet();
    await waitForFieldsReady();

    fireEvent.click(screen.getByRole('button', { name: '주소 복사' }));
    expect(await screen.findByText(/주소를 복사하지 못했어요/)).toBeInTheDocument();
    expect(screen.queryByText(/Write permission denied/)).not.toBeInTheDocument();
    expect(screen.queryByText('주소를 복사했어요')).not.toBeInTheDocument();
  });

  it('클립보드를 쓸 수 없는 환경(보안 연결이 아님)에서도 같은 안내를 한다', async () => {
    Reflect.deleteProperty(navigator, 'clipboard');
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })]);
    renderEntry(tournament());
    openSheet();
    await waitForFieldsReady();

    fireEvent.click(screen.getByRole('button', { name: '주소 복사' }));
    await waitFor(() => expect(screen.getByText(/주소를 복사하지 못했어요/)).toBeInTheDocument());
  });

  it('ScoreboardEntryButton은 전광판 설정 시트를 열고 이동 링크를 만든다', async () => {
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })]);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <V1DataSourceProvider source={liveV1DataSource}>
          <ScoreboardEntryButton tournamentId="t1" />
        </V1DataSourceProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '전체 화면 보기' }));
    const dialog = screen.getByRole('dialog', { name: '전체 화면 보기' });
    expect(dialog).toBeInTheDocument();
    await waitForFieldsReady();
    expect(within(dialog).getByRole('link', { name: /새 창으로 열기/ })).toHaveAttribute('href', '/tournaments/t1/scoreboard');
  });

  it('ScoreboardEntryButton defaultField를 주면 한 구장 크게 선택 시 해당 구장이 기본 선택된다', async () => {
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 }), fieldEntry('B구장', { scheduledAt: TODAY_10 })]);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <V1DataSourceProvider source={liveV1DataSource}>
          <ScoreboardEntryButton tournamentId="t1" defaultField="B구장" />
        </V1DataSourceProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '전체 화면 보기' }));
    await waitForFieldsReady();
    pickMode(/한 구장/);
    expect(screen.getByRole('combobox', { name: '구장' })).toHaveValue('B구장');
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard?mode=a&field=B%EA%B5%AC%EC%9E%A5');
  });

  it('표시 항목 체크를 끄면 hide 파라미터가 주소와 새 창 링크에 반영되고, 모두 켜면 기본 주소가 유지된다', async () => {
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })]);
    renderEntry(tournament());
    openSheet();
    await waitForFieldsReady();

    const foulsToggle = screen.getByRole('checkbox', { name: '팀 파울' });
    const cardsToggle = screen.getByRole('checkbox', { name: '경고 · 퇴장' });
    expect(foulsToggle).toBeChecked();
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard');

    fireEvent.click(foulsToggle);
    fireEvent.click(cardsToggle);
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard?hide=fouls%2Ccards');

    fireEvent.click(foulsToggle);
    fireEvent.click(cardsToggle);
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard');
  });

  it('표시 항목 칩은 보이는 크기는 그대로 두고 누를 영역만 44px 로 넓힌다', async () => {
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })]);
    renderEntry(tournament());
    openSheet();
    await waitForFieldsReady();

    const chips = screen.getAllByRole('checkbox').map((box) => box.closest('label'));
    expect(chips.length).toBeGreaterThan(1);
    for (const chip of chips) expect(chip).toHaveClass('tm-tap-44');
  });

  it('축구 조별리그 대회는 팀 파울을 빼고, 결선 토너먼트만 있으면 순위 · 골득실을 뺀다', async () => {
    const soccerGroup = tournament({
      sport: { code: 'soccer', name: '축구' },
      groups: [makeGroup({ phase: 'group' })],
    });
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })], soccerGroup);
    const view = renderEntry(soccerGroup);
    openSheet();
    await waitForFieldsReady();

    expect(screen.getByRole('checkbox', { name: '순위 · 골득실' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: '팀 파울' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: '경고 · 퇴장' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: '득점자' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: '경기 시계' })).toBeInTheDocument();
    view.unmount();

    const knockoutOnly = tournament({
      groups: [makeGroup({ id: 'qf', name: '8강', phase: 'quarter' })],
    });
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })], knockoutOnly);
    renderEntry(knockoutOnly);
    openSheet();
    await waitForFieldsReady();

    expect(screen.queryByRole('checkbox', { name: '순위 · 골득실' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: '팀 파울' })).toBeInTheDocument();
  });

  it('ScoreboardEntryButton도 대회 상세를 받아 공개하는 표시 항목만 걸러 보여 준다', async () => {
    const soccerDetail = tournament({
      sport: { code: 'soccer', name: '축구' },
      groups: [makeGroup({ phase: 'group' })],
    });
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })], soccerDetail);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <V1DataSourceProvider source={liveV1DataSource}>
          <ScoreboardEntryButton tournamentId="t1" />
        </V1DataSourceProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '전체 화면 보기' }));
    await waitForFieldsReady();
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: '팀 파울' })).toBeNull());
    expect(screen.getByRole('checkbox', { name: '순위 · 골득실' })).toBeInTheDocument();
  });

  it('진행 중·끝난 경기의 점수가 모두 비공개면 점수·시계 의존 표시 항목을 숨긴다', async () => {
    const groupDetail = tournament({ groups: [makeGroup({ phase: 'group' })] });
    serve([fieldEntry('A구장', { status: 'live', scoreStatus: 'unavailable', score: null, clock: null })], groupDetail);
    renderEntry(groupDetail);
    openSheet();
    await waitForFieldsReady();

    expect(screen.getByRole('checkbox', { name: '순위 · 골득실' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: '팀 파울' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: '경고 · 퇴장' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: '득점자' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: '경기 시계' })).toBeNull();
  });

  it('운영자 표시 설정에서 일부 항목이 꺼져 있으면 해당 칩을 숨기고 URL hide 에도 넣지 않는다', async () => {
    const restricted = {
      ...tournament({ groups: [makeGroup({ phase: 'group' })] }),
      scoreboardDisplayOptions: { fouls: false, cards: false },
    };
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })], restricted);
    renderEntry(restricted);
    openSheet();
    await waitForFieldsReady();

    expect(screen.getByRole('checkbox', { name: '순위 · 골득실' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: '팀 파울' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: '경고 · 퇴장' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: '득점자' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: '경기 시계' })).toBeInTheDocument();
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard');

    fireEvent.click(screen.getByRole('checkbox', { name: '득점자' }));
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard?hide=scorers');
  });

  it('운영자 표시 설정이 모두 꺼져 있으면 빈 칩 목록 대신 안내 문구를 보여 주고 기본 점수판 주소를 유지한다', async () => {
    const allDisabled = {
      ...tournament({ groups: [makeGroup({ phase: 'group' })] }),
      scoreboardDisplayOptions: { standing: false, fouls: false, cards: false, scorers: false, clock: false },
    };
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })], allDisabled);
    renderEntry(allDisabled);
    openSheet();
    const dialog = await screen.findByRole('dialog', { name: '전체 화면 보기' });
    await waitForFieldsReady();

    expect(within(dialog).queryAllByRole('checkbox')).toHaveLength(0);
    expect(dialog.querySelector('[class*="optionChips"]')).toBeNull();
    expect(within(dialog).getByText('운영자가 추가 표시 항목을 꺼 두었어요. 기본 점수판만 표시돼요.')).toBeInTheDocument();
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard');
  });

  it('ScoreboardEntryButton 이 조회한 상세에 따라 칩과 hide 파라미터가 정리된다', async () => {
    const restricted = {
      ...tournament({ groups: [makeGroup({ phase: 'group' })] }),
      scoreboardDisplayOptions: { fouls: false, cards: false },
    };
    serve([fieldEntry('A구장', { scheduledAt: TODAY_10 })], restricted);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <V1DataSourceProvider source={liveV1DataSource}>
          <ScoreboardEntryButton tournamentId="t1" />
        </V1DataSourceProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '전체 화면 보기' }));
    await waitForFieldsReady();
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: '팀 파울' })).toBeNull());
    expect(screen.queryByRole('checkbox', { name: '경고 · 퇴장' })).toBeNull();
    expect(openLink().getAttribute('href')).toBe('/tournaments/t1/scoreboard');
  });
});
