/** 경기 관리 탭 — 묶음·필터·지난 경기 접기·빈 목록·조회 실패. 줄을 가르는 규칙은 team-game-manage.test.ts 가 본다. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamGameManageTab } from './team-game-manage-tab';

const api = 'http://localhost/api/v1';
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();
const match = (id: string, overrides: Record<string, unknown> = {}) => ({
  teamMatchId: id, title: `친선 ${id}`, sportName: '풋살', startsAt: day(5), status: 'recruiting', relation: 'host_team',
  manageRoute: `/team-matches/${id}`, detailRoute: `/team-matches/${id}`, ...overrides,
});
const entry = (id: string, overrides: Record<string, unknown> = {}) => ({
  competitionId: `c-${id}`, competitionKind: 'tournament', title: `대회 ${id}`, status: 'recruiting', scheduledAt: day(9), scheduledEndAt: null,
  registrationId: id, registrationStatus: 'confirmed', playerCount: 11, rosterDeadlineAt: null, rosterEditable: true, rosterBlockedBy: null, ...overrides,
});
let matches: unknown[] = [];
let entries: unknown[] = [];
let failing: string[] = [];
let requests: URL[] = [];
const reply = (key: string, data: unknown) => failing.includes(key)
  ? HttpResponse.json({ status: 'error', statusCode: 503, code: 'X', message: '서버 응답' }, { status: 503 })
  : HttpResponse.json({ status: 'success', data });
const server = setupServer(
  http.get(`${api}/me/team-matches`, ({ request }) => {
    requests.push(new URL(request.url));
    return reply('matches', { items: matches, pageInfo: { nextCursor: null, hasNext: false } });
  }),
  http.get(`${api}/teams/team-1/upcoming-games`, () => reply('games', { items: [{ teamMatchId: 'm-lineup', competitionKind: 'FRIENDLY', lineupState: 'MISSING' }] })),
  http.get(`${api}/teams/team-1/competition-entries`, () => reply('entries', { teamId: 'team-1', viewerCanManageRoster: true, items: entries })),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', api);
  failing = [];
  requests = [];
  matches = [
    match('m-recruit'), match('m-lineup', { status: 'matched' }),
    ...[6, 9, 12].map((ago) => match(`m-done${ago}`, { status: 'completed', startsAt: day(-ago) })),
  ];
  entries = [entry('r-pay', { registrationStatus: 'awaiting_payment' }), entry('r-league', { competitionKind: 'regular_league' }), entry('r-old', { status: 'completed', scheduledAt: day(-60) })];
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

const renderTab = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TeamGameManageTab teamId="team-1" /></QueryClientProvider>,
);
const titles = (region: string) => within(screen.getByRole('region', { name: region })).getAllByRole('listitem').map((item) => item.querySelector('a span span')?.textContent);

describe('경기 관리 탭', () => {
  it('대회·리그·매치를 한 목록에 묶고 줄마다 버튼이 하나 있다', async () => {
    renderTab();
    await screen.findByRole('region', { name: '처리할 일' });
    expect(await screen.findByText('명단 미제출')).toBeInTheDocument();
    expect(titles('처리할 일')).toEqual(['친선 m-lineup', '대회 r-pay']);
    expect(titles('진행·예정')).toEqual(['친선 m-recruit', '대회 r-league']);
    for (const row of screen.getAllByRole('listitem')) expect(within(row).getAllByRole('link')).toHaveLength(2);
    expect(screen.getByRole('link', { name: '대회 r-pay 신청 정보' })).toHaveAttribute('href', '/teams/team-1/competition-entries/r-pay?tab=info');
    expect(screen.getByText('팀장·매니저에게만 보이는 탭이에요.')).toBeInTheDocument();
    expect(requests[0].searchParams.get('kind')).toBe('friendly');
    expect(requests[0].searchParams.get('teamId')).toBe('team-1');
  });

  it('필터는 가진 종류만 보이고, 고르면 그 종류만 남고 지난 묶음 이름도 바뀐다', async () => {
    const user = userEvent.setup();
    renderTab();
    const filter = await screen.findByRole('group', { name: '경기 종류 필터' });
    expect(within(filter).getAllByRole('button').map((button) => button.textContent)).toEqual(['전체', '대회', '리그', '매치']);
    await user.click(within(filter).getByRole('button', { name: '대회' }));
    expect(screen.getByRole('region', { name: '지난 대회' })).toBeInTheDocument();
    expect(titles('처리할 일')).toEqual(['대회 r-pay']);
    expect(screen.queryByRole('region', { name: '진행·예정' })).toBeNull();
  });

  it('종류가 하나뿐이면 필터를 숨긴다', async () => {
    entries = [];
    renderTab();
    await screen.findByRole('region', { name: '지난 경기' });
    expect(screen.queryByRole('group', { name: '경기 종류 필터' })).toBeNull();
  });

  it('지난 경기는 최근 3개만 보이고 더 보기로 펼친다', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByRole('region', { name: '지난 경기' });
    expect(titles('지난 경기')).toEqual(['친선 m-done6', '친선 m-done9', '친선 m-done12']);
    await user.click(screen.getByRole('button', { name: '지난 경기 더 보기 (+1)' }));
    expect(titles('지난 경기')).toHaveLength(4);
    expect(screen.getByRole('button', { name: '접기' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('아무것도 없으면 무엇을 하면 되는지 알린다', async () => {
    matches = [];
    entries = [];
    renderTab();
    expect(await screen.findByText('관리할 경기가 없어요')).toBeInTheDocument();
  });

  it('한쪽만 실패하면 나머지는 보여 주고 다시 시도하게 한다', async () => {
    failing = ['entries'];
    matches = [];
    const user = userEvent.setup();
    renderTab();
    expect(await screen.findByText('대회·리그를 불러오지 못했어요.')).toBeInTheDocument();
    // 못 불러온 것을 "없다"고 말하지 않는다.
    expect(screen.queryByText('관리할 경기가 없어요')).toBeNull();
    failing = [];
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByText('대회 r-pay')).toBeInTheDocument();
  });

  it('둘 다 실패하면 오류 화면을 보인다', async () => {
    failing = ['entries', 'matches'];
    renderTab();
    expect(await screen.findByText('경기를 불러오지 못했어요')).toBeInTheDocument();
  });
});
