import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TournamentOpsRoleProvider } from '@/components/tournament-ops/role-context';
import { makeFixture } from '@/test/bracket-canvas-fixtures';
import { installViewport } from '@/test/viewport';
import type { V1TournamentOperationsBoardItem, V1TournamentStaffRole } from '@/types/api';
import { OperationsBoardClient } from './operations-board-client';

vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/live/t-1/operations',
  useRouter: () => ({ replace: vi.fn(), back: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const kst = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+09:00`).toISOString();
const D20 = '2026-12-20';
const FIELD_NAMES: Record<string, string> = { fld1: '구장 1', fld2: '구장 2' };

interface Row {
  n: number;
  at: string;
  fieldId: string | null;
}

let rows: Row[];
let kind: string;
let bracketStatus: number;
let emptyBracket: boolean;
const patches: Array<{ id: string; body: Record<string, unknown> }> = [];

function boardItem(row: Row): V1TournamentOperationsBoardItem {
  return {
    fixtureId: `f${row.n}`,
    tournamentId: 't-1',
    round: '조별리그 1라운드',
    fixtureNumber: row.n,
    legNumber: null,
    groupName: 'A조',
    gameId: `g${row.n}`,
    gameState: 'SCHEDULED',
    fieldId: row.fieldId,
    fieldName: row.fieldId === null ? null : FIELD_NAMES[row.fieldId],
    homeRegistrationId: `rh${row.n}`,
    awayRegistrationId: `ra${row.n}`,
    scheduledAt: row.at,
    currentScore: null,
    currentRevisionState: null,
    warnings: [],
    version: 1,
    revisionId: null,
    stableRevision: `s${row.n}`,
  };
}

function bracketFixture(row: Row) {
  return makeFixture({
    id: `f${row.n}`,
    groupId: null,
    fixtureNumber: row.n,
    scheduledAt: row.at,
    fieldId: row.fieldId,
    venue: row.fieldId === null ? null : FIELD_NAMES[row.fieldId],
  });
}

const ok = (data: unknown) => HttpResponse.json({ status: 'success', timestamp: '2026-12-20T01:15:00.000Z', data });

const server = setupServer(
  http.get('*/api/v1/tournament-ops/tournaments/:id/operations', () =>
    ok({ items: rows.map(boardItem), nextCursor: null, watermark: 'w', liveWarnings: [] }),
  ),
  http.post('*/api/v1/logs/client-error', () => ok({})),
  http.get('*/api/v1/tournament-ops/tournaments/:id/fields', () =>
    ok({ items: Object.entries(FIELD_NAMES).map(([id, name], i) => ({ id, name, sortOrder: i, tournamentId: 't-1', scopeKey: id, active: true, version: 1 })) }),
  ),
  http.get('*/api/v1/tournament-ops/tournaments/:id/staff', () => ok({ items: [] })),
  http.get('*/api/v1/tournaments/:id', () =>
    ok({
      id: 't-1',
      title: '겨울 풋살컵',
      kind,
      status: 'in_progress',
      fixtures: rows.map((row) => ({ id: `f${row.n}`, homeTeamName: `홈${row.n}`, awayTeamName: `원정${row.n}`, homeSlotLabel: null, awaySlotLabel: null, round: '조별리그 1라운드', fixtureNumber: row.n })),
      leagueFixtures: [],
    }),
  ),
  http.get('*/api/v1/admin/tournaments/:id/bracket', () => {
    if (bracketStatus !== 200) return new HttpResponse(null, { status: bracketStatus });
    return ok({ groups: [], fixtures: emptyBracket ? [] : rows.map(bracketFixture), standings: [], slots: [] });
  }),
  http.get('*/api/v1/admin/tournaments/:id/schedule-times', () => ok({ items: [] })),
  http.get('*/api/v1/public/integrations/kakao-maps-key', () => ok({ kakaoMapsJsKey: null })),
  http.patch('*/api/v1/admin/fixtures/:id', async ({ request, params }) => {
    const body = (await request.json()) as Record<string, unknown>;
    const id = String(params.id);
    patches.push({ id, body });
    const row = rows.find((candidate) => `f${candidate.n}` === id);
    if (!row) return new HttpResponse(null, { status: 404 });
    if (typeof body.scheduledAt === 'string') row.at = body.scheduledAt;
    if ('fieldId' in body) row.fieldId = body.fieldId as string | null;
    return ok({ ...bracketFixture(row), startedTeamChange: null });
  }),
);

let restoreViewport: () => void;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  restoreViewport();
  vi.useRealTimers();
});
afterAll(() => server.close());
beforeEach(() => {
  rows = [
    { n: 1, at: kst(D20, '09:00'), fieldId: 'fld1' },
    { n: 2, at: kst(D20, '10:30'), fieldId: 'fld1' },
    { n: 3, at: kst(D20, '09:00'), fieldId: 'fld2' },
  ];
  kind = 'regular_tournament';
  bracketStatus = 200;
  emptyBracket = false;
  patches.length = 0;
  restoreViewport = installViewport(1280);
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(kst(D20, '08:00')));
});

function renderBoard(role: V1TournamentStaffRole = 'PLATFORM_OPS') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TournamentOpsRoleProvider role={role}>
        <OperationsBoardClient tournamentId="t-1" />
      </TournamentOpsRoleProvider>
    </QueryClientProvider>,
  );
}

const cardInfo = (title: string) => within(screen.getByRole('article', { name: title })).getByRole('button', { name: `${title} 경기 정보` });
const menuTrigger = (title: string) => within(screen.getByRole('article', { name: title })).queryByRole('button', { name: `${title} 더보기` });

describe('운영 보드 카드의 「⋯」 → 시간·구장 바꾸기', () => {
  it('넓은 화면: 메뉴에서 시트를 열어 시각을 바꾸면 시간만 저장되고 보드 카드가 새 시각으로 옮겨진다', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('article', { name: '홈1 vs 원정1' });
    expect(cardInfo('홈1 vs 원정1')).toHaveTextContent('09:00 · 1번 경기');

    await user.click(menuTrigger('홈1 vs 원정1')!);
    await user.click(await screen.findByRole('menuitem', { name: '시간·구장 바꾸기' }));

    const sheet = await screen.findByRole('dialog', { name: '홈1 vs 원정1 시간·구장 바꾸기' });
    await waitFor(() => expect(within(sheet).getByLabelText('시각')).toHaveValue('09:00'));
    expect(within(sheet).getByLabelText('날짜')).toHaveValue(D20);
    expect(within(sheet).getByLabelText('등록된 구장')).toHaveValue('fld1');

    fireEvent.change(within(sheet).getByLabelText('시각'), { target: { value: '12:00' } });
    await user.click(within(sheet).getByRole('button', { name: '저장' }));

    await waitFor(() => expect(patches).toEqual([{ id: 'f1', body: { scheduledAt: kst(D20, '12:00') } }]));
    await waitFor(() => expect(cardInfo('홈1 vs 원정1')).toHaveTextContent('12:00 · 1번 경기'));
    expect(within(sheet).getByRole('status')).toHaveTextContent('경기 정보를 저장했어요.');
  });

  it('시트는 시간·구장만 다룬다 — 팀 자리·부전승·표시 문구·경기 번호·이긴 팀이 갈 경기는 없다', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('article', { name: '홈1 vs 원정1' });
    await user.click(menuTrigger('홈1 vs 원정1')!);
    await user.click(await screen.findByRole('menuitem', { name: '시간·구장 바꾸기' }));
    const sheet = await screen.findByRole('dialog', { name: '홈1 vs 원정1 시간·구장 바꾸기' });
    await waitFor(() => expect(within(sheet).getByLabelText('시각')).toHaveValue('09:00'));

    expect(within(sheet).queryByText(/팀 자리|부전승|조 이름/)).toBeNull();
    expect(within(sheet).queryByRole('button', { name: /더 보기/ })).toBeNull();
    expect(within(sheet).queryByLabelText(/경기 번호|경기 제목|표시 문구/)).toBeNull();
    expect(within(sheet).queryByText(/이긴 팀이 갈 경기|경기 방식/)).toBeNull();
  });

  it('폰: 아래 시트로 구장을 바꾸면 구장만 저장되고 카드가 새 구장으로 옮겨진다', async () => {
    restoreViewport();
    restoreViewport = installViewport(390);
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('article', { name: '홈2 vs 원정2' });
    expect(cardInfo('홈2 vs 원정2')).toHaveTextContent('구장 1');

    await user.click(menuTrigger('홈2 vs 원정2')!);
    const menu = await screen.findByRole('dialog', { name: '홈2 vs 원정2' });
    await user.click(within(menu).getByRole('button', { name: '시간·구장 바꾸기' }));

    const sheet = await screen.findByRole('dialog', { name: '홈2 vs 원정2 시간·구장 바꾸기' });
    await waitFor(() => expect(within(sheet).getByLabelText('등록된 구장')).toHaveValue('fld1'));
    await user.selectOptions(within(sheet).getByLabelText('등록된 구장'), 'fld2');
    await user.click(within(sheet).getByRole('button', { name: '저장' }));

    await waitFor(() => expect(patches).toEqual([{ id: 'f2', body: { fieldId: 'fld2' } }]));
    await waitFor(() => expect(cardInfo('홈2 vs 원정2')).toHaveTextContent('구장 2'));
  });
});

describe('「⋯」를 누구에게 보이나', () => {
  it.each<[V1TournamentStaffRole, boolean]>([
    ['PLATFORM_OPS', true],
    ['TOURNAMENT_DIRECTOR', true],
    ['FIELD_OPERATOR', false],
    ['SUPPORT_READONLY', false],
  ])('%s → 항목 %s (시간·구장 저장 권한과 같다)', async (role, shown) => {
    renderBoard(role);
    await screen.findByRole('article', { name: '홈1 vs 원정1' });
    // 카드의 「<경기명> 더보기」만 센다 — 머리의 「설정·더보기」는 글자 사이에 공백이 없다.
    expect(screen.queryAllByRole('button', { name: / 더보기$/ })).toHaveLength(shown ? rows.length : 0);
  });

  it('정규 리그 보드에는 없다 — 리그 시간은 리그 일정 화면에서 바꾼다', async () => {
    kind = 'regular_league';
    renderBoard();
    await screen.findByRole('article', { name: '홈1 vs 원정1' });
    expect(screen.queryAllByRole('button', { name: / 더보기$/ })).toHaveLength(0);
  });
});

describe('시트 불러오기 실패', () => {
  async function openSheet() {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('article', { name: '홈1 vs 원정1' });
    await user.click(menuTrigger('홈1 vs 원정1')!);
    await user.click(await screen.findByRole('menuitem', { name: '시간·구장 바꾸기' }));
    return { user, sheet: await screen.findByRole('dialog', { name: '홈1 vs 원정1 시간·구장 바꾸기' }) };
  }

  it('대진을 못 불러오면 이유와 다시 시도를 보이고, 다시 시도하면 편집 칸이 열린다', async () => {
    bracketStatus = 500;
    const { user, sheet } = await openSheet();
    expect(await within(sheet).findByRole('alert')).toBeInTheDocument();
    expect(within(sheet).queryByLabelText('시각')).toBeNull();

    bracketStatus = 200;
    await user.click(within(sheet).getByRole('button', { name: '다시 시도하기' }));
    await waitFor(() => expect(within(sheet).getByLabelText('시각')).toHaveValue('09:00'));
  });

  it('대진에 그 경기가 없으면 편집 칸 대신 안내만 보인다', async () => {
    emptyBracket = true;
    const { sheet } = await openSheet();
    expect(await within(sheet).findByText('경기 정보를 찾지 못했어요. 보드를 새로고침한 뒤 다시 열어 주세요.')).toBeInTheDocument();
    expect(within(sheet).queryByLabelText('시각')).toBeNull();
  });
});

describe('목록 보기', () => {
  it.each([
    ['표(1280)', 1280],
    ['폰 카드 목록(390)', 390],
  ])('%s 에서도 같은 항목으로 시트를 연다', async (_name, width) => {
    restoreViewport();
    restoreViewport = installViewport(width);
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('article', { name: '홈1 vs 원정1' });
    await user.click(screen.getByRole('tab', { name: '목록' }));

    await user.click(await screen.findByRole('button', { name: '홈2 vs 원정2 더보기' }));
    const item = width >= 768 ? await screen.findByRole('menuitem', { name: '시간·구장 바꾸기' }) : within(await screen.findByRole('dialog', { name: '홈2 vs 원정2' })).getByRole('button', { name: '시간·구장 바꾸기' });
    await user.click(item);
    const sheet = await screen.findByRole('dialog', { name: '홈2 vs 원정2 시간·구장 바꾸기' });
    await waitFor(() => expect(within(sheet).getByLabelText('시각')).toHaveValue('10:30'));
  });
});
