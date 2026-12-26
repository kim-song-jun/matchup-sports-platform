import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TournamentOpsRoleProvider } from '@/components/tournament-ops/role-context';
import { installViewport, resizeViewport } from '@/test/viewport';
import type { V1TournamentOperationsBoardItem, V1TournamentStaffRole } from '@/types/api';
import { OperationsBoardClient } from './operations-board-client';
import { PublicDetailAccessContext, type PublicDetailAccess } from './result-public-view';

vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/live/t-1/operations',
  useRouter: () => ({ replace: vi.fn(), back: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const kst = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+09:00`).toISOString();
const D20 = '2026-12-20';

function fx(n: number, fieldId: string | null, at: string | null, over: Partial<V1TournamentOperationsBoardItem> = {}): V1TournamentOperationsBoardItem {
  return {
    fixtureId: `f${n}`,
    tournamentId: 't-1',
    round: '조별리그 1라운드',
    fixtureNumber: n,
    legNumber: null,
    groupName: 'A조',
    gameId: `g${n}`,
    gameState: 'SCHEDULED',
    fieldId,
    fieldName: fieldId === null ? null : fieldId === 'fld1' ? '구장 1' : fieldId === 'fld2' ? '구장 2' : fieldId === 'fld3' ? '구장 3' : '구장 4',
    homeRegistrationId: `rh${n}`,
    awayRegistrationId: `ra${n}`,
    scheduledAt: at,
    currentScore: null,
    currentRevisionState: null,
    warnings: [],
    version: 1,
    revisionId: null,
    stableRevision: `s${n}`,
    ...over,
  };
}

const official = { gameState: 'ENDED' as const, revisionId: 'rev', currentRevisionState: 'OFFICIAL' as const };

function dayItems(): V1TournamentOperationsBoardItem[] {
  return [
    fx(1, 'fld1', kst(D20, '09:00'), { ...official, currentScore: { home: 2, away: 1 } }),
    fx(6, 'fld2', kst(D20, '09:00'), { ...official, currentScore: { home: 0, away: 0 } }),
    fx(7, 'fld2', kst(D20, '09:30'), { gameState: 'ENDED' }),
    fx(2, 'fld1', kst(D20, '10:00'), { gameState: 'LIVE' }),
    fx(8, 'fld2', kst(D20, '10:30'), {}),
    fx(3, 'fld1', kst(D20, '11:00'), {}),
    fx(12, 'fld2', kst(D20, '14:30'), {}),
    fx(90, 'fld1', null, {}),
    fx(91, 'fld1', null, {}),
  ];
}

function operator(fieldId: string, name: string, expiresAt: string | null) {
  return {
    id: `s-${fieldId}`, tournamentId: 't-1', userId: `u-${fieldId}`, role: 'FIELD_OPERATOR', fieldId, fixtureIds: [], version: 1,
    expiresAt, revokedAt: null, grantedByUserId: null, createdAt: '2026-12-01T00:00:00.000Z', nickname: name,
  };
}

interface Scenario {
  pages: Array<{ items: V1TournamentOperationsBoardItem[]; nextCursor: string | null }>;
  fields: Array<{ id: string; name: string; sortOrder: number }>;
  staff: unknown[];
  fixtures: unknown[];
  leagueFixtures: unknown[];
  kind: string;
  liveWarnings: Array<{ fixtureId: string; warnings: string[] }>;
}

let scenario: Scenario;
const operationRequests: string[] = [];
let boardFails = false;
// 비공개 대회는 공개 대회 상세가 404 로 답한다.
let tournamentHidden = false;
let hiddenMessage = '대회를 찾을 수 없어요.';
// 열어 두는 동안 공개 상세 응답을 붙들어 「아직 모르는」 순간을 만든다.
let detailGate: Promise<void> | null = null;
let detailRequests = 0;
const clientErrors: Array<{ context?: { path?: string } }> = [];
// 단계 구성은 대회 운영자·플랫폼 운영자만 읽는다. 기본은 단계형이 아닌 대회(서버가 422 로 답한다).
let stageView: unknown = null;
const stageRequests: string[] = [];

function defaultScenario(): Scenario {
  const items = dayItems();
  return {
    pages: [{ items, nextCursor: null }],
    fields: [{ id: 'fld1', name: '구장 1', sortOrder: 1 }, { id: 'fld2', name: '구장 2', sortOrder: 2 }],
    staff: [operator('fld1', '김도윤', null), operator('fld2', '이서연', kst(D20, '14:00'))],
    fixtures: items.map((item) => ({
      id: item.fixtureId, homeTeamName: `홈${item.fixtureNumber}`, awayTeamName: `원정${item.fixtureNumber}`, homeSlotLabel: null, awaySlotLabel: null,
      round: item.round, fixtureNumber: item.fixtureNumber, liveStatus: 'scheduled', status: 'scheduled',
    })),
    leagueFixtures: [],
    kind: 'regular_tournament',
    liveWarnings: [],
  };
}

const ok = (data: unknown) => HttpResponse.json({ status: 'success', timestamp: '2026-12-20T01:15:00.000Z', data });

const server = setupServer(
  http.get('*/api/v1/tournament-ops/tournaments/:id/operations', ({ request }) => {
    const cursor = new URL(request.url).searchParams.get('cursor');
    operationRequests.push(cursor ?? 'first');
    if (boardFails) return new HttpResponse(null, { status: 500 });
    const index = cursor === null ? 0 : Number(cursor.replace('c', ''));
    const page = scenario.pages[index];
    return ok({ items: page.items, nextCursor: page.nextCursor, watermark: 'w', liveWarnings: scenario.liveWarnings });
  }),
  // 500 응답은 클라이언트 오류 로그 전송을 부른다.
  http.post('*/api/v1/logs/client-error', async ({ request }) => {
    clientErrors.push(await request.json() as { context?: { path?: string } });
    return ok({});
  }),
  http.get('*/api/v1/admin/tournaments/:id/stages', ({ params }) => {
    stageRequests.push(String(params.id));
    return stageView === null
      ? HttpResponse.json({ status: 'error', statusCode: 422, code: 'STAGE_PLAN_INVALID', message: '단계형 대회에서만 사용할 수 있어요.' }, { status: 422 })
      : ok(stageView);
  }),
  http.get('*/api/v1/tournament-ops/tournaments/:id/fields', () =>
    ok({ items: scenario.fields.map((f) => ({ ...f, tournamentId: 't-1', scopeKey: f.id, active: true, version: 1 })) }),
  ),
  http.get('*/api/v1/tournament-ops/tournaments/:id/staff', () => ok({ items: scenario.staff })),
  http.get('*/api/v1/tournaments/:id', async () => {
    detailRequests += 1;
    if (detailGate) await detailGate;
    return tournamentHidden
      ? HttpResponse.json({ status: 'error', statusCode: 404, code: 'TOURNAMENT_NOT_FOUND', message: hiddenMessage }, { status: 404 })
      : ok({ id: 't-1', title: '겨울 풋살컵', kind: scenario.kind, status: 'in_progress', fixtures: scenario.fixtures, leagueFixtures: scenario.leagueFixtures });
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
  scenario = defaultScenario();
  operationRequests.length = 0;
  boardFails = false;
  tournamentHidden = false;
  hiddenMessage = '대회를 찾을 수 없어요.';
  detailGate = null;
  detailRequests = 0;
  clientErrors.length = 0;
  stageView = null;
  stageRequests.length = 0;
  restoreViewport = installViewport(1280);
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(kst(D20, '10:15')));
});

function renderBoard(role: V1TournamentStaffRole = 'PLATFORM_OPS', access: PublicDetailAccess = 'open') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PublicDetailAccessContext.Provider value={access}>
        <TournamentOpsRoleProvider role={role}>
          <OperationsBoardClient tournamentId="t-1" />
        </TournamentOpsRoleProvider>
      </PublicDetailAccessContext.Provider>
    </QueryClientProvider>,
  );
}

/** 폰은 「설정」 시트, 넓은 화면은 「설정·더보기」 팝오버를 연다. */
async function openHeaderPanel(user: ReturnType<typeof userEvent.setup>, phone: boolean) {
  await user.click(await screen.findByRole('button', { name: phone ? '설정' : '설정·더보기' }));
  return within(await screen.findByRole(phone ? 'dialog' : 'menu', { name: '설정·더보기' }));
}

/** 머리의 새로고침을 누른다 — 넓은 화면은 머리 버튼, 폰은 「설정」 시트의 같은 이름 행. */
async function pressHeaderRefresh(user: ReturnType<typeof userEvent.setup>, phone: boolean) {
  if (!phone) {
    await user.click(screen.getByRole('button', { name: '새로고침' }));
    return;
  }
  await user.click((await openHeaderPanel(user, true)).getByRole('button', { name: /^새로고침/ }));
}

describe('OperationsBoardClient — 데스크톱', () => {
  it('구장 열 머리와 시간 판을 그리고, 시간 미정 경기는 판 아래 묶음에 둔다', async () => {
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    expect(screen.getByRole('columnheader', { name: /구장 2/ })).toHaveTextContent('구장 담당자 이서연');
    expect(screen.getByRole('columnheader', { name: /구장 2/ })).toHaveTextContent('14:00까지');
    const table = screen.getByRole('table', { name: '구장별 경기 시간표' });
    const bundle = screen.getByRole('heading', { name: '시간 미정 2' });
    expect(table.compareDocumentPosition(bundle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('article', { name: '홈90 vs 원정90' })).toBeInTheDocument();
    expect(screen.getByRole('separator', { name: '지금 10:15' })).toBeInTheDocument();
  });

  it('상태·구장·경고 select 와 운영 콘솔 링크가 없고, 카드마다 할 일은 하나다', async () => {
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /운영 콘솔/ })).not.toBeInTheDocument();
    expect(screen.queryByText('전체 필드')).not.toBeInTheDocument();
    for (const article of screen.getAllByRole('article')) {
      expect(within(article).queryAllByRole('link').length).toBeLessThanOrEqual(1);
    }
    expect(within(screen.getByRole('article', { name: '홈7 vs 원정7' })).getByRole('link')).toHaveAttribute('href', '/admin/live/t-1/results?fixtureId=f7');
    expect(within(screen.getByRole('article', { name: '홈2 vs 원정2' })).getByRole('link')).toHaveAttribute('href', '/admin/live/t-1/fixtures/f2/operate');
    expect(within(screen.getByRole('article', { name: '홈1 vs 원정1' })).getByRole('link', { name: /결과 고치기/ })).toHaveAttribute('href', '/admin/live/t-1/results?fixtureId=f1');
  });

  it('머리말이 선택한 날 기준 개수와 15초 갱신을 알린다', async () => {
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    expect(screen.getByText(/겨울 풋살컵 · 12\. 20\.\(일\)/)).toBeInTheDocument();
    expect(screen.getByText(/끝남 3 · 진행 중 1 · 남은 경기 3 · 10:15 기준 · 15초마다 새로 고쳐요/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '새로고침' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /참가자 화면 보기/ })).toHaveAttribute('href', '/tournaments/t-1');
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['운영 보드']);
  });

  it('구장 4곳이면 앞 3곳만 열로 그리고, 칩은 최대 3곳까지 고른다', async () => {
    const items = [
      fx(1, 'fld1', kst(D20, '09:00')), fx(2, 'fld2', kst(D20, '09:00')), fx(3, 'fld3', kst(D20, '09:00')), fx(4, 'fld4', kst(D20, '09:00')),
    ];
    scenario.pages = [{ items, nextCursor: null }];
    scenario.fields = ['1', '2', '3', '4'].map((n, i) => ({ id: `fld${n}`, name: `구장 ${n}`, sortOrder: i }));
    scenario.staff = [];
    scenario.fixtures = items.map((item) => ({ id: item.fixtureId, homeTeamName: `홈${item.fixtureNumber}`, awayTeamName: `원정${item.fixtureNumber}`, homeSlotLabel: null, awaySlotLabel: null }));
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    const chips = within(screen.getByRole('group', { name: '구장 고르기' }));
    expect(screen.getAllByRole('columnheader').filter((h) => /^구장 \d/.test(h.textContent ?? ''))).toHaveLength(3);
    expect(chips.getByRole('button', { name: '구장 4' })).toBeDisabled();
    expect(chips.queryByRole('button', { name: '전체' })).not.toBeInTheDocument();

    await user.click(chips.getByRole('button', { name: '구장 1' }));
    expect(chips.getByRole('button', { name: '구장 4' })).toBeEnabled();
    await user.click(chips.getByRole('button', { name: '구장 4' }));
    expect(screen.getByRole('columnheader', { name: /구장 4/ })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /구장 1/ })).not.toBeInTheDocument();
  });

  it('구장 담당자가 한 곳도 없으면 보드 위 안내 한 줄만 두고 카드마다 경고하지 않는다', async () => {
    scenario.staff = [];
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    expect(screen.getAllByText('구장 담당자가 아직 없어요.', { exact: false })).toHaveLength(1);
    expect(screen.getByRole('link', { name: '스태프·구장' })).toHaveAttribute('href', '/admin/live/t-1/staff');
    expect(screen.queryByText('구장 담당자가 없어요')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /담당자 배정하기/ })).not.toBeInTheDocument();
  });

  it('지원은 확정·고치기·담당자 버튼 없이 결과 보기만 얻고 점수와 상태를 본다', async () => {
    renderBoard('SUPPORT_READONLY');
    await screen.findByRole('columnheader', { name: /구장 1/ });

    expect(screen.queryByRole('link', { name: /결과 확정|결과 고치기|담당자 배정하기/ })).not.toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: '홈7 vs 원정7' })).getByRole('link', { name: /결과 보기/ })).toHaveAttribute('href', '/admin/live/t-1/results?fixtureId=f7');
    expect(within(screen.getByRole('article', { name: '홈1 vs 원정1' })).getByRole('link', { name: /결과 보기/ })).toHaveAttribute('href', '/admin/live/t-1/results?fixtureId=f1');
    expect(screen.queryByText(/구장 담당자가 아직 없어요/)).not.toBeInTheDocument();
    expect(screen.getByRole('article', { name: '홈1 vs 원정1' })).toHaveTextContent('2 : 1');
    expect(screen.getByRole('article', { name: '홈7 vs 원정7' })).toHaveTextContent('결과 확정 대기');
  });

  it('먼 예정 경기의 제목을 누르면 경기 정보 시트에서 경기 콘솔로 갈 수 있다', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    await user.click(screen.getByRole('button', { name: '홈3 vs 원정3 경기 정보' }));

    const dialog = screen.getByRole('dialog', { name: '홈3 vs 원정3 경기 정보' });
    expect(within(dialog).getByRole('link', { name: '경기 콘솔 열기' })).toHaveAttribute('href', '/admin/live/t-1/fixtures/f3/operate');
    expect(within(dialog).getByRole('combobox', { name: '홈3 vs 원정3 구장' })).toHaveValue('fld1');
  });
});

function withFields(count: number, extra: V1TournamentOperationsBoardItem[]) {
  const items = [
    ...Array.from({ length: count }, (_, i) => fx(i + 1, `fld${i + 1}`, kst(D20, '09:00'))),
    ...extra,
  ];
  scenario.pages = [{ items, nextCursor: null }];
  scenario.fields = Array.from({ length: count }, (_, i) => ({ id: `fld${i + 1}`, name: `구장 ${i + 1}`, sortOrder: i }));
  scenario.staff = [];
  scenario.fixtures = items.map((item) => ({ id: item.fixtureId, homeTeamName: `홈${item.fixtureNumber}`, awayTeamName: `원정${item.fixtureNumber}`, homeSlotLabel: null, awaySlotLabel: null }));
}

describe('OperationsBoardClient — 데스크톱 머리 버튼과 ⋯', () => {
  it('새로고침·전체 화면 보기·참가자 화면 보기는 머리에 펼쳐 두고, ⋯ 에는 스태프·구장만 있다', async () => {
    const user = userEvent.setup();
    renderBoard('PLATFORM_OPS');
    await screen.findByRole('columnheader', { name: /구장 1/ });
    expect(await screen.findByRole('link', { name: /참가자 화면 보기/ })).toHaveAttribute('href', '/tournaments/t-1');
    expect(screen.getByRole('button', { name: '새로고침' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '전체 화면 보기' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '설정' })).not.toBeInTheDocument();

    const menu = await openHeaderPanel(user, false);

    expect(menu.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['스태프·구장구장 담당자를 정해요.']);
  });

  it('스태프를 정할 수 없는 역할은 ⋯ 자체가 없다 — 비어 있는 메뉴를 열게 하지 않는다', async () => {
    renderBoard('FIELD_OPERATOR');
    await screen.findByRole('columnheader', { name: /구장 1/ });

    expect(screen.queryByRole('button', { name: '설정·더보기' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '새로고침' })).toBeInTheDocument();
  });
});

describe('OperationsBoardClient — 구장 미정과 칩 모드', () => {
  const unassigned = () => fx(9, null, kst(D20, '10:00'), { warnings: ['MISSING_SCORER'] });

  it('구장 3곳 + 구장 미정은 구장 4열로 세지 않아 칩 모드가 아니고, 미정 열이 보이고 센다', async () => {
    withFields(3, [unassigned()]);
    renderBoard();

    await screen.findByRole('columnheader', { name: /구장 3/ });
    expect(screen.getByRole('columnheader', { name: /구장 미정/ })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: '홈9 vs 원정9' })).toBeInTheDocument();
    const chips = within(screen.getByRole('group', { name: '구장 고르기' }));
    expect(chips.getByRole('button', { name: '전체' })).toBeInTheDocument();
    expect(chips.getAllByRole('button').filter((b) => (b as HTMLButtonElement).disabled)).toHaveLength(0);
    expect(screen.getByRole('button', { name: '확인할 것 1' })).toBeInTheDocument();
  });

  it('구장 4곳 + 구장 미정은 구장 3곳만 열로 고르되 미정 열은 늘 보이고 센다', async () => {
    withFields(4, [unassigned()]);
    renderBoard();

    await screen.findByRole('columnheader', { name: /구장 1/ });
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent ?? '');
    expect(headers.filter((h) => /^구장 [1-4]/.test(h))).toHaveLength(3);
    expect(headers.some((h) => h.startsWith('구장 미정'))).toBe(true);
    expect(screen.getByRole('article', { name: '홈9 vs 원정9' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '확인할 것 1' })).toBeInTheDocument();

    const chips = within(screen.getByRole('group', { name: '구장 고르기' }));
    expect(chips.queryByRole('button', { name: '전체' })).not.toBeInTheDocument();
    expect(chips.queryByRole('button', { name: '구장 미정' })).not.toBeInTheDocument();
    expect(chips.getByRole('button', { name: '구장 4' })).toBeDisabled();
  });

  it('구장 4곳 중 하나를 바꿔 골라도 구장 미정 경기는 남는다', async () => {
    withFields(4, [unassigned()]);
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    const chips = within(screen.getByRole('group', { name: '구장 고르기' }));
    await user.click(chips.getByRole('button', { name: '구장 1' }));
    await user.click(chips.getByRole('button', { name: '구장 4' }));

    expect(screen.getByRole('article', { name: '홈9 vs 원정9' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '확인할 것 1' })).toBeInTheDocument();
  });
});

describe('OperationsBoardClient — 결과 무효', () => {
  it('무효 처리된 결과는 확정 대기가 아니라 「결과 무효」이고 결과 다시 입력으로 간다', async () => {
    scenario.pages = [{ items: [fx(5, 'fld1', kst(D20, '09:00'), { gameState: 'ENDED', revisionId: 'rev', currentRevisionState: 'VOID' })], nextCursor: null }];
    scenario.fixtures = [{ id: 'f5', homeTeamName: '홈5', awayTeamName: '원정5', homeSlotLabel: null, awaySlotLabel: null }];
    scenario.staff = [];
    const { container } = renderBoard();

    const card = await screen.findByRole('article', { name: '홈5 vs 원정5' });
    expect(within(card).getByText('결과 무효')).toBeInTheDocument();
    expect(within(card).queryByText('결과 확정 대기')).not.toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /결과 다시 입력/ })).toHaveAttribute('href', '/admin/live/t-1/results?fixtureId=f5');
    expect(container.textContent).toMatch(/끝남 1/);
  });
});

describe('OperationsBoardClient — 좁은 데스크톱', () => {
  it('1280 미만에서는 목록 보기가 일곱 칸 표가 아니라 카드 목록이다', async () => {
    restoreViewport();
    restoreViewport = installViewport(1100);
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    await user.click(screen.getByRole('tab', { name: '목록' }));

    expect(screen.queryByRole('columnheader', { name: '구장' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('listitem').length).toBeGreaterThanOrEqual(dayItems().length);
  });
});

describe('OperationsBoardClient — 확인할 것과 목록', () => {
  it('확인할 것을 켜면 담당자 없음 카드만 남고 개수가 같다(결과 확정 대기는 세지 않는다)', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    const toggle = screen.getByRole('button', { name: '확인할 것 1' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);

    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'))).toEqual(['홈12 vs 원정12']);
    expect(within(screen.getByRole('article', { name: '홈12 vs 원정12' })).getByRole('link', { name: /담당자 배정하기/ })).toHaveAttribute('href', '/admin/live/t-1/staff');
  });

  it('필터에 걸리는 경기가 없으면 안내 문구를 보여 준다', async () => {
    scenario.staff = [operator('fld1', '김도윤', null), operator('fld2', '이서연', null)];
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    await user.click(screen.getByRole('button', { name: '확인할 것 0' }));

    // 원인은 구장·날짜가 아니라 방금 켠 「확인할 것」이라, 그 토글을 풀 길을 준다.
    expect(screen.getByText('확인할 것이 없어요')).toBeInTheDocument();
    expect(screen.queryByText('조건에 맞는 경기가 없어요')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '모든 경기 보기' }));
    expect(screen.getByRole('article', { name: '홈2 vs 원정2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '확인할 것 0' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('목록 보기는 구장 열 머리와 행마다 할 일 하나를 준다', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    await user.click(screen.getByRole('tab', { name: '목록' }));

    expect(screen.getByRole('columnheader', { name: '구장' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '필드' })).not.toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(dayItems().length);
    for (const row of rows) {
      expect(within(row).getAllByRole('link')).toHaveLength(1);
    }
    expect(within(screen.getByRole('row', { name: /홈8 vs 원정8/ })).getByRole('link')).toHaveTextContent('경기 콘솔 열기');
    expect(within(screen.getByRole('row', { name: /홈1 vs 원정1/ })).getByText('2:1')).toBeInTheDocument();
  });
});

describe('OperationsBoardClient — 상태 필터', () => {
  it('그날 경기가 있는데 그 상태만 없으면, 배정이 없다고 말하지 않고 필터를 푼다', async () => {
    scenario.pages = [{ items: [fx(3, 'fld1', kst(D20, '11:00'))], nextCursor: null }];
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('article', { name: '홈3 vs 원정3' });

    await user.click(within(screen.getByRole('group', { name: '경기 상태 필터' })).getByRole('button', { name: '진행 중' }));

    expect(screen.getByText('이 상태의 경기가 없어요')).toBeInTheDocument();
    expect(screen.queryByText(/배정된 경기가 없어요/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /가까운 경기일/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '모든 경기 보기' }));
    expect(screen.getByRole('article', { name: '홈3 vs 원정3' })).toBeInTheDocument();
  });

  it('그날 경기가 하나도 없으면 상태를 골라도 경기 없음 안내 하나만 둔다', async () => {
    // 시간 미정 경기만 있는 대회 — 오늘 배정된 경기가 0건이다.
    scenario.pages = [{ items: [fx(3, 'fld1', null)], nextCursor: null }];
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/배정된 경기가 없어요/);

    await user.click(within(screen.getByRole('group', { name: '경기 상태 필터' })).getByRole('button', { name: '진행 중' }));

    expect(screen.getByText(/배정된 경기가 없어요/)).toBeInTheDocument();
    expect(screen.queryByText('이 상태의 경기가 없어요')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '모든 경기 보기' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: '목록' }));

    expect(screen.getByText(/배정된 경기가 없어요/)).toBeInTheDocument();
    expect(screen.queryByText('이 상태의 경기가 없어요')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

describe('OperationsBoardClient — 시작 지연', () => {
  // 시스템 시각은 KST 10:15. 서버가 경고를 준 경기(09:45 예정)만 확인할 것에 들어간다.
  function lateScenario() {
    const items = [fx(1, 'fld1', kst(D20, '09:45')), fx(2, 'fld1', kst(D20, '10:40'))];
    scenario.pages = [{ items, nextCursor: null }];
    scenario.staff = [operator('fld1', '김도윤', null)];
    scenario.fixtures = items.map((item) => ({ id: item.fixtureId, homeTeamName: `홈${item.fixtureNumber}`, awayTeamName: `원정${item.fixtureNumber}`, homeSlotLabel: null, awaySlotLabel: null }));
    scenario.liveWarnings = [{ fixtureId: 'f1', warnings: ['START_DELAYED'] }, { fixtureId: 'f2', warnings: [] }];
  }

  it('서버가 시작 지연으로 알린 경기를 확인할 것에 세고, 켜면 그 경기만 남는다', async () => {
    lateScenario();
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    const toggle = screen.getByRole('button', { name: '확인할 것 1' });
    await user.click(toggle);

    expect(screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'))).toEqual(['홈1 vs 원정1']);
  });

  it('목록 보기의 확인할 것 칸에 얼마나 늦었는지 적고, 늦지 않은 경기는 비워 둔다', async () => {
    lateScenario();
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    await user.click(screen.getByRole('tab', { name: '목록' }));

    expect(within(screen.getByRole('row', { name: /홈1 vs 원정1/ })).getByText('시작 30분 지남')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /홈2 vs 원정2/ })).queryByText(/시작 .* 지남/)).not.toBeInTheDocument();
  });

  it('서버 경고가 없으면 예정 시각이 지났어도 확인할 것에 세지 않는다 — 기준은 서버 한 곳이다', async () => {
    lateScenario();
    scenario.liveWarnings = [];
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    expect(screen.getByRole('button', { name: '확인할 것 0' })).toBeInTheDocument();
  });
});

describe('OperationsBoardClient — 날짜', () => {
  it('하루짜리 대회에는 날짜 넘기기가 없다', async () => {
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    expect(screen.queryByRole('button', { name: '다음 경기일' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '이전 경기일' })).not.toBeInTheDocument();
  });

  it('오늘 경기가 없으면 가장 가까운 경기일을 열고, 날짜를 넘길 수 있다', async () => {
    const items = [fx(1, 'fld1', kst('2026-12-19', '10:00')), fx(2, 'fld1', kst('2026-12-21', '10:00'))];
    scenario.pages = [{ items, nextCursor: null }];
    scenario.staff = [];
    scenario.fixtures = items.map((item) => ({ id: item.fixtureId, homeTeamName: `홈${item.fixtureNumber}`, awayTeamName: `원정${item.fixtureNumber}`, homeSlotLabel: null, awaySlotLabel: null }));
    const user = userEvent.setup();
    renderBoard();

    expect(await screen.findByRole('article', { name: '홈1 vs 원정1' })).toBeInTheDocument();
    expect(screen.getAllByText(/12\. 19\.\(토\)/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '오늘' })).not.toBeInTheDocument();
    expect(screen.queryByRole('separator', { name: /지금/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '이전 경기일' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '다음 경기일' }));

    expect(await screen.findByRole('article', { name: '홈2 vs 원정2' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: '홈1 vs 원정1' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다음 경기일' })).toBeDisabled();
  });

  it('오늘 경기가 있으면 오늘을 열고, 다른 날을 보다가 오늘로 돌아올 수 있다', async () => {
    const items = [fx(1, 'fld1', kst('2026-12-19', '10:00')), fx(2, 'fld1', kst(D20, '10:00')), fx(3, 'fld1', kst('2026-12-21', '10:00'))];
    scenario.pages = [{ items, nextCursor: null }];
    scenario.staff = [];
    scenario.fixtures = items.map((item) => ({ id: item.fixtureId, homeTeamName: `홈${item.fixtureNumber}`, awayTeamName: `원정${item.fixtureNumber}`, homeSlotLabel: null, awaySlotLabel: null }));
    const user = userEvent.setup();
    renderBoard();

    expect(await screen.findByRole('article', { name: '홈2 vs 원정2' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '오늘' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '이전 경기일' }));
    expect(await screen.findByRole('article', { name: '홈1 vs 원정1' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '오늘' }));
    expect(await screen.findByRole('article', { name: '홈2 vs 원정2' })).toBeInTheDocument();
  });

  it('KST 자정 앞뒤 경기는 서로 다른 날이다', async () => {
    const items = [fx(1, 'fld1', '2026-12-20T14:30:00.000Z'), fx(2, 'fld1', '2026-12-20T15:30:00.000Z')];
    scenario.pages = [{ items, nextCursor: null }];
    scenario.staff = [];
    scenario.fixtures = items.map((item) => ({ id: item.fixtureId, homeTeamName: `홈${item.fixtureNumber}`, awayTeamName: `원정${item.fixtureNumber}`, homeSlotLabel: null, awaySlotLabel: null }));
    renderBoard();

    expect(await screen.findByRole('article', { name: '홈1 vs 원정1' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: '홈2 vs 원정2' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다음 경기일' })).toBeEnabled();
  });

  it('서버 페이지가 둘이어도 끝까지 읽어 한 보드에 그린다', async () => {
    const first = [fx(1, 'fld1', kst(D20, '09:00'))];
    const second = [fx(2, 'fld1', kst(D20, '10:00'))];
    scenario.pages = [{ items: first, nextCursor: 'c1' }, { items: second, nextCursor: null }];
    scenario.staff = [];
    scenario.fixtures = [...first, ...second].map((item) => ({ id: item.fixtureId, homeTeamName: `홈${item.fixtureNumber}`, awayTeamName: `원정${item.fixtureNumber}`, homeSlotLabel: null, awaySlotLabel: null }));
    renderBoard();

    expect(await screen.findByRole('article', { name: '홈2 vs 원정2' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: '홈1 vs 원정1' })).toBeInTheDocument();
    expect(operationRequests).toEqual(['first', 'c1']);
  });
});

describe('OperationsBoardClient — 갱신 상태', () => {
  it('「기준」 시각은 기기 시계가 아니라 마지막으로 받은 시각이다', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });
    expect(screen.getByText(/10:15 기준 · 15초마다 새로 고쳐요/)).toBeInTheDocument();

    vi.setSystemTime(new Date(kst(D20, '10:20')));
    await user.click(screen.getByRole('button', { name: '새로고침' }));

    expect(await screen.findByText(/10:20 기준 · 15초마다 새로 고쳐요/)).toBeInTheDocument();
  });

  it('갱신이 실패하면 옛 카드 위에 마지막으로 받은 시각과 함께 알리고, 다시 시도하면 사라진다', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    boardFails = true;
    vi.setSystemTime(new Date(kst(D20, '10:25')));
    await user.click(screen.getByRole('button', { name: '새로고침' }));

    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('새로 고치지 못했어요. 10:15 기준 화면이에요.');
    expect(screen.getByText(/10:15 기준 · 새로 고치지 못했어요/)).toBeInTheDocument();
    expect(screen.queryByText(/15초마다 새로 고쳐요/)).not.toBeInTheDocument();
    expect(screen.getByRole('article', { name: '홈2 vs 원정2' })).toBeInTheDocument();

    boardFails = false;
    vi.setSystemTime(new Date(kst(D20, '10:30')));
    await user.click(within(notice).getByRole('button', { name: '다시 시도' }));

    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    expect(screen.getByText(/10:30 기준 · 15초마다 새로 고쳐요/)).toBeInTheDocument();
  });

  it('기기가 오프라인이라 갱신이 멈춰 있어도 같은 안내를 한다', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    onlineManager.setOnline(false);
    try {
      await user.click(screen.getByRole('button', { name: '새로고침' }));
      expect(await screen.findByRole('status')).toHaveTextContent('새로 고치지 못했어요. 10:15 기준 화면이에요.');
    } finally {
      onlineManager.setOnline(true);
    }
  });
});

describe('OperationsBoardClient — 폰', () => {
  it('구장 칩 하나가 열 하나이고, 끝난 경기는 한 줄로 접는다', async () => {
    restoreViewport();
    restoreViewport = installViewport(390);
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('article', { name: '홈2 vs 원정2' });

    const chips = within(screen.getByRole('group', { name: '구장 고르기' }));
    expect(chips.getAllByRole('button').map((b) => b.textContent)).toEqual(['전체', '구장 1', '구장 2']);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '끝난 경기 2' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('article', { name: '홈1 vs 원정1' })).not.toBeInTheDocument();
    expect(screen.getByRole('article', { name: '홈7 vs 원정7' })).toBeInTheDocument();

    await user.click(chips.getByRole('button', { name: '구장 2' }));

    expect(screen.queryByRole('article', { name: '홈2 vs 원정2' })).not.toBeInTheDocument();
    expect(screen.getByRole('article', { name: '홈8 vs 원정8' })).toBeInTheDocument();
    expect(screen.getByText(/구장 2 · 구장 담당자 이서연 · 14:00까지 · 경기 4/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '끝난 경기 1' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('머리말은 대회명·날짜 한 줄, 개수 한 줄, 갱신 안내 한 줄이고 h1 이 하나뿐이며 상단 바 제목을 되풀이하지 않는다', async () => {
    restoreViewport();
    restoreViewport = installViewport(390);
    renderBoard();
    await screen.findByRole('article', { name: '홈2 vs 원정2' });

    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings.map((h) => h.textContent)).toEqual(['겨울 풋살컵 · 12. 20.(일)']);
    expect(headings[0]).toHaveClass('truncate');
    expect(screen.queryByRole('heading', { name: '운영 보드' })).not.toBeInTheDocument();
    expect(screen.getByText('끝남 3 · 진행 중 1 · 남은 경기 3')).toBeInTheDocument();
    expect(screen.getByText('10:15 기준 · 15초마다 새로 고쳐요')).toBeInTheDocument();
  });

  it('머리에는 「설정」 하나만 있고 참가자 화면·전체 화면·새로고침 버튼은 화면에 없다', async () => {
    restoreViewport();
    restoreViewport = installViewport(390);
    renderBoard();
    await screen.findByRole('article', { name: '홈2 vs 원정2' });

    expect(screen.getAllByRole('button', { name: '설정' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '새로고침' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '전체 화면 보기' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /참가자 화면 보기/ })).not.toBeInTheDocument();
    // 보드 자체의 조작(구장 칩 등)은 머리 정리와 무관하게 그대로 있다.
    expect(screen.getByRole('group', { name: '구장 고르기' })).toBeInTheDocument();
  });

  it.each([390, 1440])('행동 줄의 버튼은 어드민 밀도 범위 안에서 같은 높이 변수와 44px 눌림 영역을 쓴다 — %i 폭', async (width) => {
    restoreViewport();
    restoreViewport = installViewport(width);
    renderBoard();
    await screen.findByRole('article', { name: '홈2 vs 원정2' });

    // 운영 보드는 어드민 셸 밖이라 범위를 직접 두르지 않으면 높이 변수가 비어 40px 로 떨어진다.
    const trigger = screen.getByRole('button', { name: width < 768 ? '설정' : '설정·더보기' });
    expect(trigger.closest('.tm-admin-scope')).not.toBeNull();
    expect(trigger.className).toContain('h-[var(--admin-control-h,40px)]');
    expect(trigger.className).toContain('tm-admin-hit');
  });

  it('「설정」 시트는 화면 보기 · 보드 · 운영 묶음 순서로 네 가지를 준다', async () => {
    restoreViewport();
    restoreViewport = installViewport(390);
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('article', { name: '홈2 vs 원정2' });
    await waitFor(() => expect(detailRequests).toBe(1));
    await settle();

    const panel = await openHeaderPanel(user, true);
    const text = screen.getByRole('dialog', { name: '설정·더보기' }).textContent ?? '';
    const order = ['화면 보기', '참가자 화면 보기', '전체 화면 보기', '보드', '새로고침', '운영', '스태프·구장'].map((label) => text.indexOf(label));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    const link = panel.getByRole('link', { name: /참가자 화면 보기/ });
    expect(link).toHaveAttribute('href', '/tournaments/t-1');
    expect(link).toHaveAttribute('target', '_blank');
    expect(panel.getByRole('link', { name: /스태프·구장/ })).toHaveAttribute('href', '/admin/live/t-1/staff');
  });

  it('시트의 새로고침은 운영 보드를 다시 읽는다', async () => {
    restoreViewport();
    restoreViewport = installViewport(390);
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('article', { name: '홈2 vs 원정2' });

    const before = operationRequests.length;
    await pressHeaderRefresh(user, true);

    await waitFor(() => expect(operationRequests.length).toBeGreaterThan(before));
  });

  it('시트의 전체 화면 보기는 전광판 시트를 연다', async () => {
    restoreViewport();
    restoreViewport = installViewport(390);
    server.use(http.get('*/api/v1/tournaments/:id/schedule', () => ok({ items: [], nextCursor: null })));
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('article', { name: '홈2 vs 원정2' });
    await waitFor(() => expect(detailRequests).toBe(1));
    await settle();

    await user.click((await openHeaderPanel(user, true)).getByRole('button', { name: /^전체 화면 보기/ }));

    const dialog = await screen.findByRole('dialog', { name: '전체 화면 보기' });
    expect(within(dialog).getByRole('link', { name: /새 창으로 열기/ })).toHaveAttribute('href', '/tournaments/t-1/scoreboard');
  });

  it.each<[V1TournamentStaffRole, boolean]>([
    ['PLATFORM_OPS', true],
    ['TOURNAMENT_DIRECTOR', true],
    ['FIELD_OPERATOR', false],
    ['SUPPORT_READONLY', false],
  ])('%s → 스태프·구장 항목 %s (스태프를 정할 수 있는 역할만)', async (role, shown) => {
    restoreViewport();
    restoreViewport = installViewport(390);
    const user = userEvent.setup();
    renderBoard(role);
    await screen.findByRole('article', { name: '홈2 vs 원정2' });

    const panel = await openHeaderPanel(user, true);

    expect(panel.queryAllByRole('link', { name: /스태프·구장/ })).toHaveLength(shown ? 1 : 0);
  });

  it('창 폭이 바뀌면 판과 목록이 바뀐다', async () => {
    renderBoard();
    await screen.findByRole('table', { name: '구장별 경기 시간표' });

    resizeViewport(390);

    await waitFor(() => expect(screen.queryByRole('table')).not.toBeInTheDocument());
    expect(screen.getByRole('group', { name: '구장 고르기' })).toBeInTheDocument();
  });
});

describe('OperationsBoardClient — 빈 상태·특수 응답', () => {
  it('경기가 하나도 없으면 대진 전 안내를 보여 준다', async () => {
    scenario.pages = [{ items: [], nextCursor: null }];
    scenario.fixtures = [];
    scenario.staff = [];
    renderBoard();

    expect(await screen.findByText('아직 대진이 없어요')).toBeInTheDocument();
    expect(screen.getByText('대진을 만들면 여기에서 경기를 운영해요.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '다음 경기일' })).not.toBeInTheDocument();
  });

  it('리그 행(라운드·번호 없음)에서 null·undefined 가 화면에 찍히지 않는다', async () => {
    const items = [
      fx(1, 'fld1', kst(D20, '10:00'), { round: null, fixtureNumber: null, legNumber: null, groupName: null }),
      fx(2, null, null, { round: null, fixtureNumber: null, legNumber: null, groupName: null }),
    ];
    scenario.pages = [{ items, nextCursor: null }];
    scenario.kind = 'regular_league';
    scenario.fixtures = [];
    scenario.leagueFixtures = [{ teamMatchId: 'f1', title: '1주차 1경기' }, { teamMatchId: 'f2', title: '1주차 2경기' }];
    scenario.staff = [];
    const { container } = renderBoard();

    expect(await screen.findByRole('article', { name: '1주차 1경기' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: '1주차 2경기' })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/null|undefined/);
    expect(screen.getByRole('link', { name: /참가자 화면 보기/ })).toHaveAttribute('href', '/league-matches/t-1');
  });

  it('체험(demo) 모양 응답(gameState·legNumber 만 있고 번호 일부가 비어도)에서 null·undefined 가 찍히지 않는다', async () => {
    const demoLike = { ...fx(1, 'fld1', kst(D20, '10:00')), gameState: undefined, gameId: undefined, version: undefined } as unknown as V1TournamentOperationsBoardItem;
    scenario.pages = [{ items: [demoLike], nextCursor: null }];
    scenario.staff = [];
    const { container } = renderBoard();

    expect(await screen.findByRole('article', { name: '홈1 vs 원정1' })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/null|undefined/);
  });

  it('팀이 정해지지 않은 쪽은 자리 이름으로 보여 준다', async () => {
    const items = [fx(1, 'fld1', kst(D20, '10:00'), { homeRegistrationId: null, awayRegistrationId: null })];
    scenario.pages = [{ items, nextCursor: null }];
    scenario.fixtures = [{ id: 'f1', homeTeamName: 'TBD', awayTeamName: null, homeSlotLabel: 'A조 1위', awaySlotLabel: null }];
    scenario.staff = [];
    renderBoard();

    expect(await screen.findByRole('article', { name: 'A조 1위 vs 팀 미정' })).toBeInTheDocument();
  });
});

describe('OperationsBoardClient — 비공개 대회', () => {
  const REASON = '대회를 공개하면 참가자 화면에서 볼 수 있어요.';

  it('데스크톱: 참가자 화면이 404 인 비공개 대회는 링크 대신 이유 한 줄을 보인다', async () => {
    tournamentHidden = true;
    renderBoard();

    expect(await screen.findByText(REASON)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /참가자 화면 보기/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '새로고침' })).toBeInTheDocument();
  });

  it('폰: 같은 이유를 머리말에 보이고 링크는 없다', async () => {
    restoreViewport();
    restoreViewport = installViewport(390);
    tournamentHidden = true;
    renderBoard();

    expect(await screen.findByText(REASON)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /참가자 화면 보기/ })).not.toBeInTheDocument();

    // 시트의 참가자 화면 행은 눌 수 없고 같은 이유를 적는다. 새로고침은 그대로 쓸 수 있다.
    const user = userEvent.setup();
    const panel = await openHeaderPanel(user, true);
    expect(panel.getByRole('button', { name: /참가자 화면 보기/ })).toBeDisabled();
    expect(panel.getByText(REASON)).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: /^전체 화면 보기/ })).not.toBeInTheDocument();
    expect(panel.getByRole('button', { name: /^새로고침/ })).toBeEnabled();
  });

  it('대조군: 공개 대회에는 이유 줄이 없고 링크가 있다', async () => {
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    expect(screen.getByRole('link', { name: /참가자 화면 보기/ })).toHaveAttribute('href', '/tournaments/t-1');
    expect(screen.queryByText(REASON)).not.toBeInTheDocument();
  });
});

describe('OperationsBoardClient — 공개 상세가 닫힌 대회는 공개 상세를 묻지 않는다', () => {
  const REASON = '대회를 공개하면 참가자 화면에서 볼 수 있어요.';

  // 내 배정 응답이 `tournamentPublic: false` 로 알려 준 대회다. 서버는 묻기만 하면 404 로 답한다.
  it.each([
    ['데스크톱', 1280],
    ['폰', 390],
  ])('%s: 보드는 이유 한 줄과 함께 그려지고, 공개 상세 요청은 새로고침 뒤에도 0 번이다', async (_label, width) => {
    restoreViewport();
    restoreViewport = installViewport(width);
    tournamentHidden = true;
    const user = userEvent.setup();
    renderBoard('TOURNAMENT_DIRECTOR', 'closed');

    expect(await screen.findByText(REASON)).toBeInTheDocument();
    expect((await screen.findAllByRole('article')).length).toBeGreaterThan(0);
    await pressHeaderRefresh(user, width < 768);
    await waitFor(() => expect(operationRequests.length).toBeGreaterThan(1));
    await settle();

    expect(detailRequests).toBe(0);
    expect(screen.queryByRole('link', { name: /참가자 화면 보기/ })).not.toBeInTheDocument();
  });

  it('대조군: 열린 대회는 공개 상세를 한 번 묻고 링크를 보인다', async () => {
    renderBoard('TOURNAMENT_DIRECTOR', 'open');

    expect(await screen.findByRole('link', { name: /참가자 화면 보기/ })).toHaveAttribute('href', '/tournaments/t-1');
    await settle();
    expect(detailRequests).toBe(1);
  });

  it('배정 응답을 기다리는 동안(unknown)에는 묻지 않고, 그때 새로고침을 눌러도 묻지 않는다', async () => {
    tournamentHidden = true;
    const user = userEvent.setup();
    renderBoard('TOURNAMENT_DIRECTOR', 'unknown');

    await screen.findByRole('button', { name: '새로고침' });
    await waitFor(() => expect(operationRequests.length).toBeGreaterThan(0));
    const boardRequests = operationRequests.length;
    await user.click(screen.getByRole('button', { name: '새로고침' }));
    await waitFor(() => expect(operationRequests.length).toBeGreaterThan(boardRequests));
    await settle();

    expect(detailRequests).toBe(0);
  });

  it('대조군: 열린 대회의 새로고침은 공개 상세를 한 번 더 묻는다', async () => {
    const user = userEvent.setup();
    renderBoard('TOURNAMENT_DIRECTOR', 'open');

    await screen.findByRole('link', { name: /참가자 화면 보기/ });
    await settle();
    const before = detailRequests;
    await user.click(screen.getByRole('button', { name: '새로고침' }));

    await waitFor(() => expect(detailRequests).toBe(before + 1));
  });
});

describe('OperationsBoardClient — 공개 상세를 읽기 전에는 참가자 화면 링크를 두지 않는다', () => {
  const REASON = '대회를 공개하면 참가자 화면에서 볼 수 있어요.';

  // 링크가 화면에 있으면 Next 가 그 주소를 미리 받는다. 공개 여부는 공개 상세가 와야 알 수 있어서,
  // 그 전에 링크를 두면 비공개 대회가 참가자 화면 404 를 맞는다.
  it.each([
    ['데스크톱', 1280],
    ['태블릿', 768],
    ['폰', 390],
  ])('%s: 비공개 대회는 응답을 기다리는 동안에도, 404 를 받은 뒤에도 링크가 한 번도 없다', async (_label, width) => {
    restoreViewport();
    restoreViewport = installViewport(width);
    tournamentHidden = true;
    let release!: () => void;
    detailGate = new Promise<void>((resolve) => { release = resolve; });
    const { container } = renderBoard();

    await screen.findByRole('button', { name: width < 768 ? '설정' : '새로고침' });
    expect(container.querySelector('a[href="/tournaments/t-1"]')).toBeNull();
    expect(screen.queryByText(REASON)).not.toBeInTheDocument();

    release();
    expect(await screen.findByText(REASON)).toBeInTheDocument();
    expect(container.querySelector('a[href="/tournaments/t-1"]')).toBeNull();
  });

  it('대조군: 공개 대회는 응답이 오면 링크가 생긴다 — 대회는 대회 주소로, 리그는 리그 주소로', async () => {
    let release!: () => void;
    detailGate = new Promise<void>((resolve) => { release = resolve; });
    scenario.kind = 'regular_league';
    scenario.fixtures = [];
    scenario.leagueFixtures = [{ teamMatchId: 'f1', title: '1주차 1경기' }];
    const { container } = renderBoard();

    await screen.findByRole('button', { name: '새로고침' });
    expect(screen.queryByRole('link', { name: /참가자 화면 보기/ })).not.toBeInTheDocument();
    expect(container.querySelector('a[href^="/tournaments/"]')).toBeNull();

    release();
    expect(await screen.findByRole('link', { name: /참가자 화면 보기/ })).toHaveAttribute('href', '/league-matches/t-1');
  });
});

/** 오류 로그 전송은 응답 처리와 따로 날아간다 — 보낼 기회를 한 번 준 뒤 센다. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('OperationsBoardClient — 비공개 대회는 오류 로그를 남기지 않는다', () => {
  it('공개 상세의 404(비공개)는 화면이 이유로 설명하므로 클라이언트 오류 로그를 보내지 않는다', async () => {
    tournamentHidden = true;
    // 리포터는 같은 문구를 10초 동안 한 번만 보낸다 — 다른 시험과 겹치지 않는 문구를 쓴다.
    hiddenMessage = '비공개 대회 로그 시험';
    renderBoard();

    expect(await screen.findByText('대회를 공개하면 참가자 화면에서 볼 수 있어요.')).toBeInTheDocument();
    await settle();
    expect(clientErrors.filter((body) => body.context?.path === '/tournaments/t-1')).toEqual([]);
  });

  it('단계형이 아닌 대회(422)도 운영자에게는 할 일이 아니라서 오류 로그 없이 지나간다', async () => {
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });
    await settle();

    expect(stageRequests).toEqual(['t-1']);
    expect(clientErrors.filter((body) => body.context?.path === '/admin/tournaments/t-1/stages')).toEqual([]);
    expect(screen.queryByRole('list', { name: '동률 결정' })).not.toBeInTheDocument();
  });
});

describe('OperationsBoardClient — 자동 진출 완전 동률', () => {
  function tiedStageView(assigned = false) {
    const base = { format: 'league', capacity: 2, legs: 1, generated: true, complete: false, stale: false, started: false, sourceVersion: 'v', fixtureIds: [], slots: [], standings: [], registrationIds: [null, null] };
    return {
      revision: 7, registrations: [],
      config: { version: 1, autoAdvance: true, stages: [] },
      pools: [{ ...base, key: 'main-2', name: '2위 리그', stageKey: 'main', stageName: '본선', stageIndex: 1, sources: [{ poolKey: 'pre-a', rank: 2 }, { poolKey: 'pre-e', rank: 2 }], assigned, candidates: [['a2'], ['e2', 'e3']] }],
    };
  }

  it('플랫폼 운영자: 보드 위 한 줄에서 어드민 대진 탭의 그 편성 결정으로 간다', async () => {
    stageView = tiedStageView();
    renderBoard('PLATFORM_OPS');

    const notice = await screen.findByRole('list', { name: '동률 결정' });
    expect(within(notice).getByText('동률 결정이 필요해요 · 2위 리그')).toBeInTheDocument();
    expect(within(notice).getByRole('link', { name: '2위 리그 동률 정하기' })).toHaveAttribute('href', '/admin/tournaments/t-1/bracket?tie=main-2');
  });

  it('대회 운영자: 같은 줄이 대회 운영자 화면의 대진 탭으로 간다', async () => {
    stageView = tiedStageView();
    renderBoard('TOURNAMENT_DIRECTOR');

    expect(await screen.findByRole('link', { name: '2위 리그 동률 정하기' })).toHaveAttribute('href', '/tournament-management/tournaments/t-1/bracket?tie=main-2');
  });

  it('구장 담당자는 단계 구성을 묻지 않고 줄도 없다(정할 수 없는 역할)', async () => {
    stageView = tiedStageView();
    renderBoard('FIELD_OPERATOR');
    await screen.findByRole('columnheader', { name: /구장 1/ });
    await settle();

    expect(stageRequests).toEqual([]);
    expect(screen.queryByRole('list', { name: '동률 결정' })).not.toBeInTheDocument();
  });

  it('대조군: 확정한 뒤에는 줄이 없다', async () => {
    stageView = tiedStageView(true);
    renderBoard('PLATFORM_OPS');
    await screen.findByRole('columnheader', { name: /구장 1/ });
    await waitFor(() => expect(stageRequests).toEqual(['t-1']));
    await settle();

    expect(screen.queryByRole('list', { name: '동률 결정' })).not.toBeInTheDocument();
  });
});

describe('OperationsBoardClient — 전광판 전체 화면 보기 입구', () => {
  it('공개 대회 보드 머리말에 전체 화면 보기 버튼이 있고 누르면 전광판 시트를 연다', async () => {
    server.use(
      http.get('*/api/v1/tournaments/:id/schedule', () =>
        ok({ items: [], nextCursor: null }),
      ),
    );
    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    const btn = screen.getByRole('button', { name: '전체 화면 보기' });
    expect(btn).toBeInTheDocument();
    await user.click(btn);
    const dialog = screen.getByRole('dialog', { name: '전체 화면 보기' });
    expect(within(dialog).getByRole('link', { name: /새 창으로 열기/ })).toHaveAttribute('href', '/tournaments/t-1/scoreboard');
  });

  it('비공개 대회에서는 전체 화면 보기 버튼을 숨긴다', async () => {
    tournamentHidden = true;
    renderBoard();
    expect(await screen.findByText('대회를 공개하면 참가자 화면에서 볼 수 있어요.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '전체 화면 보기' })).not.toBeInTheDocument();
  });
});

describe('OperationsBoardClient — 다중 구장 경고 사각지대 & 진행 중 일정 변경 가드', () => {
  it('4구장 이상에서 선택되지 않은 구장에 경고가 있으면 칩 경고 점과 전체 경고 개수를 함께 보여 준다', async () => {
    const items = [
      fx(1, 'fld1', kst(D20, '09:00')),
      fx(2, 'fld2', kst(D20, '09:00')),
      fx(3, 'fld3', kst(D20, '09:00')),
      fx(4, 'fld4', kst(D20, '09:00'), { warnings: ['MISSING_SCORER'] }),
    ];
    scenario.pages = [{ items, nextCursor: null }];
    scenario.fields = ['1', '2', '3', '4'].map((n, i) => ({ id: `fld${n}`, name: `구장 ${n}`, sortOrder: i }));
    scenario.staff = [];
    scenario.fixtures = items.map((item) => ({
      id: item.fixtureId,
      homeTeamName: `홈${item.fixtureNumber}`,
      awayTeamName: `원정${item.fixtureNumber}`,
      homeSlotLabel: null,
      awaySlotLabel: null,
    }));

    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    expect(screen.getByTestId('field-warning-dot-fld4')).toBeInTheDocument();
    expect(screen.getByText('최대 3구장')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '확인할 것 0' })).toBeInTheDocument();
    expect(screen.getByText('전체 1건 (다른 구장 1건)')).toBeInTheDocument();
  });

  it('진행 중(live) 경기를 드래그해 시간·구장을 바꿀 때는 확인 모달을 거친다', async () => {
    const patched: Array<{ id: string; body: Record<string, unknown> }> = [];
    server.use(
      http.patch('*/api/v1/admin/fixtures/:id', async ({ request, params }) => {
        const body = (await request.json()) as Record<string, unknown>;
        patched.push({ id: String(params.id), body });
        return ok({ id: String(params.id), scheduledAt: body.scheduledAt, fieldId: body.fieldId });
      }),
    );

    const user = userEvent.setup();
    renderBoard();
    await screen.findByRole('columnheader', { name: /구장 1/ });

    const cell = screen.getByRole('cell', { name: '구장 2 시간표 (클릭하여 경기 배정)' });
    vi.spyOn(cell, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      left: 0,
      right: 240,
      bottom: 1232,
      width: 240,
      height: 1232,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const triggerDrop = () => {
      const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
      // fld2 has 30-min gap (09:00, 09:30) -> 224px/hr, so y=672 is 3h past 08:00 = 11:00
      Object.defineProperty(dropEvent, 'clientY', { value: 672 });
      Object.defineProperty(dropEvent, 'dataTransfer', { value: { getData: () => 'f2' } });
      cell.dispatchEvent(dropEvent);
    };

    triggerDrop();
    const cancelDialog = await screen.findByRole('dialog');
    expect(within(cancelDialog).getByText('진행 중이거나 결과 확인 중인 경기예요. 시간/구장을 바꿀까요?')).toBeInTheDocument();
    await user.click(within(cancelDialog).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(patched).toHaveLength(0);

    triggerDrop();
    const confirmDialog = await screen.findByRole('dialog');
    await user.click(within(confirmDialog).getByRole('button', { name: '시간·구장 바꾸기' }));
    await waitFor(() => expect(patched).toHaveLength(1));
    expect(patched[0]).toEqual({
      id: 'f2',
      body: { scheduledAt: kst(D20, '11:00'), fieldId: 'fld2' },
    });
  });
});

