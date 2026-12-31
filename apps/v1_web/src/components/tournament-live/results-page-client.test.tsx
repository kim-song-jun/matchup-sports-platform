import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TournamentOpsRoleProvider } from '@/components/tournament-ops/role-context';
import { installViewport } from '@/test/viewport';
import type { V1TournamentStaffRole } from '@/types/api';
import { ResultsPageClient } from './results-page-client';

const nav = vi.hoisted(() => ({ search: '', pathname: '/admin/live/t-1/results' }));

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ replace: vi.fn(), back: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

// 두 패널은 각자의 테스트가 있다. 여기서는 이 화면이 어느 패널을 어떤 인자로 여는지만 본다.
vi.mock('@/components/tournament-result-review/game-result-review-panel', () => ({
  GameResultReviewPanel: (props: { gameId: string; onOfficialized?: () => void; onSaved?: () => void; correctionsHref?: string }) => (
    <div data-testid="review-panel" data-game={props.gameId} data-corrections-href={props.correctionsHref ?? ''}>
      <button type="button" onClick={() => { props.onOfficialized?.(); props.onSaved?.(); }}>모의 결과 확정</button>
    </div>
  ),
}));
vi.mock('@/components/tournament-result-review/game-result-correction-panel', () => ({
  GameResultCorrectionPanel: (props: { gameId: string; autoOpen?: boolean; onReset?: () => void; onSaved?: () => void }) => (
    <div data-testid="correction-panel" data-game={props.gameId} data-auto-open={String(props.autoOpen === true)}>
      <button type="button" onClick={() => { props.onReset?.(); props.onSaved?.(); }}>모의 결과 무효</button>
    </div>
  ),
}));

const ok = (data: unknown) => HttpResponse.json({ status: 'success', timestamp: 't', data });

interface Row { fixtureId: string; gameId: string; revisionId: string | null; currentRevisionState?: string; fieldName?: string; fixtureNumber?: number; scheduledAt?: string; currentScore?: unknown; warnings?: string[] }
let pages: Array<{ items: Row[]; nextCursor: string | null }>;
let revisionStates: Record<string, string>;
let fixtures: unknown[];
let tournamentKind: 'regular_tournament' | 'regular_league' | undefined;
let liveWarnings: Array<{ fixtureId: string; warnings: string[] }>;
let bracketPublishedAt: string | null;
let bracketPublishScheduledAt: string | null;
let tournamentHidden: boolean;
const requestedCursors: Array<string | null> = [];

const server = setupServer(
  http.get('*/api/v1/tournament-ops/tournaments/:id/operations', ({ request }) => {
    const cursor = new URL(request.url).searchParams.get('cursor');
    requestedCursors.push(cursor);
    const page = pages[cursor === null ? 0 : Number(cursor.replace('c', ''))];
    return ok({ items: page.items.map(baseItem), nextCursor: page.nextCursor, watermark: 'w', liveWarnings });
  }),
  http.get('*/api/v1/tournaments/:id', () =>
    tournamentHidden
      ? HttpResponse.json({ status: 'error', statusCode: 404, code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' }, { status: 404 })
      : ok({ id: 't-1', title: '겨울 풋살컵', status: 'in_progress', bracketPublishedAt, bracketPublishScheduledAt, ...(tournamentKind === undefined ? {} : { kind: tournamentKind }), fixtures, leagueFixtures: [] }),
  ),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  http.get('*/api/v1/games/:gameId/result-revisions', ({ params }) => ok([{ id: `rv-${String(params.gameId)}`, state: revisionStates[String(params.gameId)] ?? 'OFFICIAL' }])),
);

function baseItem(row: Row) {
  return {
    tournamentId: 't-1', round: '조별리그 1라운드', legNumber: null, groupName: 'A조', gameState: 'ENDED', fieldId: 'fld1', homeRegistrationId: 'rh', awayRegistrationId: 'ra',
    warnings: [], version: 1, stableRevision: 's', currentScore: null, scheduledAt: '2026-12-20T00:30:00.000Z', fieldName: '구장 2', fixtureNumber: 7, ...row,
  };
}

const fixtureNames = (n: number, home: string, away: string) => ({ id: `f${n}`, homeTeamName: home, awayTeamName: away, homeSlotLabel: null, awaySlotLabel: null });

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

let restoreViewport: () => void;
beforeEach(() => {
  nav.search = '';
  nav.pathname = '/admin/live/t-1/results';
  requestedCursors.length = 0;
  tournamentKind = 'regular_tournament';
  bracketPublishedAt = '2026-12-01T00:00:00.000Z';
  bracketPublishScheduledAt = null;
  tournamentHidden = false;
  liveWarnings = [];
  restoreViewport = installViewport(1280);
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  pages = [
    {
      items: [
        { fixtureId: 'f1', gameId: 'g1', revisionId: null },
        { fixtureId: 'f2', gameId: 'g2', revisionId: 'r2', fieldName: '구장 1', fixtureNumber: 1, scheduledAt: '2026-12-20T00:00:00.000Z', currentScore: { home: 2, away: 1 } },
      ],
      nextCursor: null,
    },
  ];
  revisionStates = { g1: 'SUBMITTED', g2: 'OFFICIAL' };
  fixtures = [fixtureNames(1, '노원 킥스', '강서 드리블러'), fixtureNames(2, '잠실 레전드', '마포 FS')];
});
afterEach(() => restoreViewport());

function renderPage(role: V1TournamentStaffRole = 'PLATFORM_OPS') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <TournamentOpsRoleProvider role={role}>
          <ResultsPageClient tournamentId="t-1" />
        </TournamentOpsRoleProvider>
      </QueryClientProvider>,
    ),
  };
}

describe('ResultsPageClient', () => {
  it('제목 아래 소개 문장이 없고, 끝난 경기가 없을 때 빈 상태도 제목만 말한다', async () => {
    pages = [{ items: [], nextCursor: null }];
    renderPage();

    expect(await screen.findByText('아직 끝난 경기가 없어요')).toBeInTheDocument();
    expect(screen.queryByText(/결과를 확정하거나 고쳐요/)).not.toBeInTheDocument();
    expect(screen.queryByText(/여기에서 결과를 확정해요/)).not.toBeInTheDocument();
  });

  it('끝난 경기를 확정 대기와 확정됨 두 묶음으로 보여 주고, 점수는 확정됨 줄에만 둔다', async () => {
    renderPage();

    const pendingSection = await screen.findByRole('region', { name: '확정 대기 1' });
    const confirmedSection = screen.getByRole('region', { name: '확정됨 1' });
    expect(screen.getByText('끝난 경기 2')).toBeInTheDocument();
    expect(within(pendingSection).getByText('노원 킥스 vs 강서 드리블러')).toBeInTheDocument();
    expect(within(pendingSection).getByText('확정 대기')).toBeInTheDocument();
    expect(within(pendingSection).getByText('구장 2 · 09:30 · 7번 경기')).toBeInTheDocument();
    expect(within(pendingSection).queryByText(/^\d+:\d+$/)).not.toBeInTheDocument();
    expect(within(confirmedSection).getByText('확정됨')).toBeInTheDocument();
    expect(within(confirmedSection).getByText('2:1')).toBeInTheDocument();
  });

  it('승부차기로 끝난 경기는 점수 아래 줄에 승부차기를 두고, 좁은 목록에서는 선축을 뺀다', async () => {
    pages[0].items[1].currentScore = { home: 1, away: 1, penalties: { home: 2, away: 0, firstKickSideKey: 'HOME' } };
    renderPage();

    const confirmedSection = await screen.findByRole('region', { name: '확정됨 1' });
    expect(within(confirmedSection).getByText('1:1')).toBeInTheDocument();
    expect(within(confirmedSection).getByText('승부차기 2:0')).toBeInTheDocument();
    expect(within(confirmedSection).queryByText(/선축/)).not.toBeInTheDocument();
  });

  it('데스크톱에서는 첫 확정 대기 경기가 골라져 확정 패널이 열리고, 확정된 줄은 고치기 패널을 연다', async () => {
    const user = userEvent.setup();
    renderPage();

    const review = await screen.findByTestId('review-panel');
    expect(review).toHaveAttribute('data-game', 'g1');
    expect(review).toHaveAttribute('data-corrections-href', '');
    expect(screen.getByRole('heading', { name: '노원 킥스 vs 강서 드리블러' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /잠실 레전드 vs 마포 FS/ }));

    const correction = await screen.findByTestId('correction-panel');
    expect(correction).toHaveAttribute('data-game', 'g2');
    expect(correction).toHaveAttribute('data-auto-open', 'false');
    expect(screen.getByRole('button', { name: /잠실 레전드 vs 마포 FS/ })).toHaveAttribute('aria-current', 'true');
  });

  it('확정된 경기 딥링크는 고치기 폼을 바로 열지만, 목록에서 직접 누르면 열지 않는다', async () => {
    nav.search = 'fixtureId=f2&from=admin';
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByTestId('correction-panel')).toHaveAttribute('data-auto-open', 'true');

    await user.click(screen.getByRole('button', { name: /노원 킥스 vs 강서 드리블러/ }));
    expect(await screen.findByTestId('review-panel')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /잠실 레전드 vs 마포 FS/ }));
    expect(await screen.findByTestId('correction-panel')).toHaveAttribute('data-auto-open', 'false');
  });

  it('지원(보기만)이 확정된 경기 딥링크로 들어와도 고치기 폼을 바로 열지 않는다', async () => {
    nav.search = 'fixtureId=f2';
    renderPage('SUPPORT_READONLY');

    expect(await screen.findByTestId('correction-panel')).toHaveAttribute('data-auto-open', 'false');
  });

  it('확정된 경기를 고르면 공개 경기 화면 링크가 나온다 — 링크에 ?from= 꼬리가 붙지 않는다', async () => {
    nav.search = 'fixtureId=f2';
    renderPage();

    await screen.findByTestId('correction-panel');
    expect(screen.getByRole('link', { name: '공개 화면에서 보기' })).toHaveAttribute(
      'href',
      '/tournaments/t-1/matches/f2',
    );
  });

  it('정규 리그는 리그 경기 라우트로 링크한다', async () => {
    tournamentKind = 'regular_league';
    nav.search = 'fixtureId=f2';
    renderPage();

    await screen.findByTestId('correction-panel');
    expect(screen.getByRole('link', { name: '공개 화면에서 보기' })).toHaveAttribute(
      'href',
      '/league-matches/t-1/fixtures/f2',
    );
  });

  it('스태프 표면에서도 같은 공개 경기 주소로 링크한다', async () => {
    nav.pathname = '/tournament-ops/tournaments/t-1/results';
    nav.search = 'fixtureId=f2';
    renderPage();

    await screen.findByTestId('correction-panel');
    expect(screen.getByRole('link', { name: '공개 화면에서 보기' })).toHaveAttribute(
      'href',
      '/tournaments/t-1/matches/f2',
    );
  });

  it('다른 경기를 고르면 공개 화면 링크도 그 경기로 바뀐다', async () => {
    pages = [
      {
        items: [
          { fixtureId: 'f2', gameId: 'g2', revisionId: 'r2' },
          { fixtureId: 'f3', gameId: 'g3', revisionId: 'r3', fixtureNumber: 3 },
        ],
        nextCursor: null,
      },
    ];
    fixtures = [fixtureNames(2, '잠실 레전드', '마포 FS'), fixtureNames(3, '성수 유나이티드', '한강 FC')];
    nav.search = 'fixtureId=f2';
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId('correction-panel');

    await user.click(screen.getByRole('button', { name: /성수 유나이티드 vs 한강 FC/ }));

    expect(screen.getByRole('link', { name: '공개 화면에서 보기' })).toHaveAttribute(
      'href',
      '/tournaments/t-1/matches/f3',
    );
  });

  it('무효 처리된 경기도 공개 화면으로 볼 수 있다', async () => {
    pages = [{ items: [{ fixtureId: 'f3', gameId: 'g3', revisionId: 'r3', currentRevisionState: 'VOID' }], nextCursor: null }];
    fixtures = [fixtureNames(3, '성수 유나이티드', '한강 FC')];
    nav.search = 'fixtureId=f3';
    renderPage();

    await screen.findByTestId('correction-panel');
    expect(screen.getByRole('link', { name: '공개 화면에서 보기' })).toHaveAttribute('href', expect.stringContaining('/tournaments/t-1/matches/f3'));
  });

  it('확정 대기 경기에는 공개 화면 링크가 없다 — 아직 참가자에게 보이는 결과가 없다', async () => {
    renderPage();

    await screen.findByTestId('review-panel');
    expect(screen.queryByRole('link', { name: '공개 화면에서 보기' })).not.toBeInTheDocument();
  });

  it('대회 종류가 아직 안 왔으면 링크를 만들지 않는다 — 리그가 대회 라우트로 링크돼 404 가 되지 않게', async () => {
    tournamentKind = undefined;
    nav.search = 'fixtureId=f2';
    renderPage();

    await screen.findByTestId('correction-panel');
    expect(screen.queryByRole('link', { name: '공개 화면에서 보기' })).not.toBeInTheDocument();
  });

  it('확정 대기 줄에는 득점자 미기재·검토 기한 초과 경고가 글자로 붙고, 확정됨 줄에는 없다', async () => {
    pages = [
      {
        items: [
          { fixtureId: 'f1', gameId: 'g1', revisionId: null, warnings: ['MISSING_SCORER'] },
          { fixtureId: 'f3', gameId: 'g3', revisionId: 'r3', currentRevisionState: 'SUBMITTED', fixtureNumber: 3 },
          { fixtureId: 'f2', gameId: 'g2', revisionId: 'r2', fieldName: '구장 1', fixtureNumber: 1, warnings: ['MISSING_SCORER'] },
        ],
        nextCursor: null,
      },
    ];
    fixtures = [fixtureNames(1, '노원 킥스', '강서 드리블러'), fixtureNames(2, '잠실 레전드', '마포 FS'), fixtureNames(3, '성수 유나이티드', '한강 FC')];
    liveWarnings = [{ fixtureId: 'f3', warnings: ['RESULT_REVIEW_OVERDUE'] }];
    renderPage();

    const pendingSection = await screen.findByRole('region', { name: '확정 대기 2' });
    const row1 = within(pendingSection).getByRole('button', { name: /노원 킥스 vs 강서 드리블러/ });
    const row3 = within(pendingSection).getByRole('button', { name: /성수 유나이티드 vs 한강 FC/ });
    expect(within(row1).getByText('득점자 미기재')).toBeInTheDocument();
    expect(within(row1).queryByText('검토 기한 초과')).not.toBeInTheDocument();
    expect(within(row3).getByText('검토 기한 초과')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: '확정됨 1' })).queryByText('득점자 미기재')).not.toBeInTheDocument();
  });

  it('고른 확정 대기 줄의 주황 칩만 고른 줄 표시를 달아 흰 바탕으로 바뀌고, 다른 줄을 고르면 표시가 따라 옮겨 간다', async () => {
    const user = userEvent.setup();
    pages = [
      {
        items: [
          { fixtureId: 'f1', gameId: 'g1', revisionId: null, warnings: ['MISSING_SCORER'] },
          { fixtureId: 'f3', gameId: 'g3', revisionId: 'r3', currentRevisionState: 'SUBMITTED', fixtureNumber: 3, warnings: ['MISSING_SCORER'] },
        ],
        nextCursor: null,
      },
    ];
    fixtures = [fixtureNames(1, '노원 킥스', '강서 드리블러'), fixtureNames(3, '성수 유나이티드', '한강 FC')];
    renderPage();

    const pendingSection = await screen.findByRole('region', { name: '확정 대기 2' });
    const row1 = () => within(pendingSection).getByRole('button', { name: /노원 킥스 vs 강서 드리블러/ });
    const row3 = () => within(pendingSection).getByRole('button', { name: /성수 유나이티드 vs 한강 FC/ });
    const chips = (row: HTMLElement) => [within(row).getByText('확정 대기'), within(row).getByText('득점자 미기재')];

    expect(row1()).toHaveAttribute('aria-current', 'true');
    for (const chip of chips(row1())) expect(chip).toHaveAttribute('data-on-selected', 'true');
    for (const chip of chips(row3())) expect(chip).not.toHaveAttribute('data-on-selected');

    await user.click(row3());

    expect(row3()).toHaveAttribute('aria-current', 'true');
    for (const chip of chips(row3())) expect(chip).toHaveAttribute('data-on-selected', 'true');
    for (const chip of chips(row1())) expect(chip).not.toHaveAttribute('data-on-selected');
  });

  it('확정 대기 경기 딥링크는 확정 패널을 연다', async () => {
    nav.search = 'fixtureId=f1';
    renderPage();

    expect(await screen.findByTestId('review-panel')).toHaveAttribute('data-game', 'g1');
    expect(screen.queryByTestId('correction-panel')).not.toBeInTheDocument();
  });

  it('결과를 무효로 해 경기가 목록에서 빠지면 "목록에 없어요" 대신 복구했다고 알려 준다', async () => {
    nav.search = 'fixtureId=f2';
    const user = userEvent.setup();
    renderPage();

    const reset = await screen.findByRole('button', { name: '모의 결과 무효' });
    pages = [{ items: pages[0].items.filter((item) => item.fixtureId !== 'f2'), nextCursor: null }];
    await user.click(reset);

    expect(await screen.findByTestId('review-panel')).toHaveAttribute('data-game', 'g1');
    expect(screen.getByRole('status')).toHaveTextContent('결과를 무효로 처리하고 시작 전으로 복구했어요.');
  });

  it('폰에서 결과를 무효로 하면 다른 경기의 패널이 아니라 목록으로 돌아가 복구를 알려 준다', async () => {
    restoreViewport();
    restoreViewport = installViewport(390);
    nav.search = 'fixtureId=f2';
    const user = userEvent.setup();
    renderPage();

    const reset = await screen.findByRole('button', { name: '모의 결과 무효' });
    pages = [{ items: pages[0].items.filter((item) => item.fixtureId !== 'f2'), nextCursor: null }];
    await user.click(reset);

    expect(await screen.findByRole('region', { name: '확정 대기 1' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('결과를 무효로 처리하고 시작 전으로 복구했어요.');
    expect(screen.queryByTestId('review-panel')).not.toBeInTheDocument();
  });

  it('목록에 없는 경기를 딥링크로 받으면 이유를 알려 준다', async () => {
    nav.search = 'fixtureId=nope';
    renderPage();

    expect(await screen.findByRole('status')).toHaveTextContent('전달받은 경기는 지금 목록에 없어요. 아직 끝나지 않았거나 이미 처리됐을 수 있어요.');
    expect(await screen.findByTestId('review-panel')).toHaveAttribute('data-game', 'g1');
  });

  it('15초 갱신으로 앞 번호 확정 대기 경기가 들어와도 자동으로 열린 경기는 바뀌지 않는다', async () => {
    const { client } = renderPage();
    expect(await screen.findByTestId('review-panel')).toHaveAttribute('data-game', 'g1');

    pages = [
      {
        items: [
          { fixtureId: 'f0', gameId: 'g0', revisionId: null, fixtureNumber: 3 },
          { fixtureId: 'f1', gameId: 'g1', revisionId: null },
          { fixtureId: 'f2', gameId: 'g2', revisionId: 'r2', fieldName: '구장 1', fixtureNumber: 1, scheduledAt: '2026-12-20T00:00:00.000Z', currentScore: { home: 2, away: 1 } },
        ],
        nextCursor: null,
      },
    ];
    fixtures = [fixtureNames(0, '성수 유나이티드', '한강 FC'), fixtureNames(1, '노원 킥스', '강서 드리블러'), fixtureNames(2, '잠실 레전드', '마포 FS')];
    revisionStates.g0 = 'SUBMITTED';
    await act(async () => {
      await client.refetchQueries();
    });

    expect(await screen.findByRole('region', { name: '확정 대기 2' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '노원 킥스 vs 강서 드리블러' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /노원 킥스 vs 강서 드리블러/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByTestId('review-panel')).toHaveAttribute('data-game', 'g1');
    expect(screen.getByRole('button', { name: /성수 유나이티드 vs 한강 FC/ })).not.toHaveAttribute('aria-current', 'true');
  });

  it('자동으로 열린 경기가 목록에서 사라지면 그때 첫 확정 대기 경기로 다시 고른다', async () => {
    const { client } = renderPage();
    expect(await screen.findByTestId('review-panel')).toHaveAttribute('data-game', 'g1');

    pages = [
      {
        items: [
          { fixtureId: 'f3', gameId: 'g3', revisionId: null, fixtureNumber: 3 },
          { fixtureId: 'f2', gameId: 'g2', revisionId: 'r2', fieldName: '구장 1', fixtureNumber: 1, scheduledAt: '2026-12-20T00:00:00.000Z', currentScore: { home: 2, away: 1 } },
        ],
        nextCursor: null,
      },
    ];
    fixtures = [fixtureNames(2, '잠실 레전드', '마포 FS'), fixtureNames(3, '성수 유나이티드', '한강 FC')];
    revisionStates.g3 = 'SUBMITTED';
    await act(async () => {
      await client.refetchQueries();
    });

    await waitFor(() => expect(screen.getByTestId('review-panel')).toHaveAttribute('data-game', 'g3'));
    expect(screen.getByRole('heading', { name: '성수 유나이티드 vs 한강 FC' })).toBeInTheDocument();
  });

  it('결과를 확정하면 안내 문구를 보이고 그 경기를 계속 보여 준다', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: '모의 결과 확정' }));

    expect(await screen.findByText('공식 결과로 확정했어요.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '노원 킥스 vs 강서 드리블러' })).toBeInTheDocument();
  });

  it('옛 용어(정정·결과 검토·고치고 확인)가 화면에 없다', async () => {
    const { container } = renderPage();
    await screen.findByTestId('review-panel');
    expect(container.textContent).not.toMatch(/정정|결과 검토|고치고 확인/);
  });

  it('보드 서버 페이지가 둘(101건)이어도 101번째 경기까지 목록에 있다', async () => {
    const first: Row[] = Array.from({ length: 100 }, (_, i) => ({ fixtureId: `f${i + 1}`, gameId: `g${i + 1}`, revisionId: `r${i + 1}`, fixtureNumber: i + 1 }));
    pages = [{ items: first, nextCursor: 'c1' }, { items: [{ fixtureId: 'f101', gameId: 'g101', revisionId: null, fixtureNumber: 101 }], nextCursor: null }];
    fixtures = Array.from({ length: 101 }, (_, i) => fixtureNames(i + 1, `홈${i + 1}`, `원정${i + 1}`));
    renderPage();

    expect(await screen.findByRole('region', { name: '확정됨 100' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '확정 대기 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /홈101 vs 원정101/ })).toBeInTheDocument();
    expect(requestedCursors).toEqual([null, 'c1']);
  });

  it('쪽 사이에 같은 경기가 두 번 와도 한 번만 센다', async () => {
    pages = [
      { items: [{ fixtureId: 'f1', gameId: 'g1', revisionId: null }, { fixtureId: 'f2', gameId: 'g2', revisionId: 'r2' }], nextCursor: 'c1' },
      { items: [{ fixtureId: 'f2', gameId: 'g2', revisionId: 'r2' }], nextCursor: null },
    ];
    renderPage();

    expect(await screen.findByText('끝난 경기 2')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /잠실 레전드 vs 마포 FS/ })).toHaveLength(1);
  });

  it('무효 처리된 결과는 확정 대기도 확정됨도 아닌 「결과 무효」 묶음에 있다', async () => {
    pages = [
      {
        items: [
          { fixtureId: 'f1', gameId: 'g1', revisionId: null },
          { fixtureId: 'f2', gameId: 'g2', revisionId: 'r2', currentRevisionState: 'OFFICIAL' },
          { fixtureId: 'f3', gameId: 'g3', revisionId: 'r3', currentRevisionState: 'VOID' },
        ],
        nextCursor: null,
      },
    ];
    fixtures = [fixtureNames(1, '노원 킥스', '강서 드리블러'), fixtureNames(2, '잠실 레전드', '마포 FS'), fixtureNames(3, '성수 유나이티드', '한강 FC')];
    renderPage();

    const voidSection = await screen.findByRole('region', { name: '결과 무효 1' });
    expect(within(voidSection).getByText('성수 유나이티드 vs 한강 FC')).toBeInTheDocument();
    expect(within(voidSection).getByText('결과 무효')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: '확정 대기 1' })).queryByText('성수 유나이티드 vs 한강 FC')).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: '확정됨 1' })).queryByText('성수 유나이티드 vs 한강 FC')).not.toBeInTheDocument();
    expect(screen.getByText('끝난 경기 3')).toBeInTheDocument();
  });

  it('무효 결과가 없으면 결과 무효 묶음을 그리지 않는다', async () => {
    renderPage();
    await screen.findByRole('region', { name: '확정 대기 1' });
    expect(screen.queryByRole('region', { name: /결과 무효/ })).not.toBeInTheDocument();
  });

  it('지원도 목록과 패널을 보고, 확정·고치기는 못 한다는 이유를 읽는다', async () => {
    renderPage('SUPPORT_READONLY');

    expect(await screen.findByTestId('review-panel')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '확정 대기 1' })).toBeInTheDocument();
    expect(screen.getByText('보기만 할 수 있어요. 결과 확정·고치기는 대회 운영자·플랫폼 운영자만 할 수 있어요.')).toBeInTheDocument();
    // 이 화면 자체의 확정·고치기 버튼은 없다(패널 안 버튼은 패널이 권한으로 숨긴다).
    expect(screen.queryByRole('button', { name: '결과 확정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '결과 고치기' })).not.toBeInTheDocument();
  });

  it('운영자에게는 읽기 전용 안내가 없다', async () => {
    renderPage('TOURNAMENT_DIRECTOR');
    await screen.findByTestId('review-panel');
    expect(screen.queryByText(/보기만 할 수 있어요/)).not.toBeInTheDocument();
  });

  it('확정 대기가 없으면 알리고 운영 보드로 가는 길을 준다', async () => {
    pages = [{ items: [{ fixtureId: 'f2', gameId: 'g2', revisionId: 'r2' }], nextCursor: null }];
    renderPage();

    const pendingSection = await screen.findByRole('region', { name: '확정 대기 0' });
    expect(within(pendingSection).getByText('지금 확정할 결과가 없어요')).toBeInTheDocument();
    expect(within(pendingSection).getByRole('link', { name: '운영 보드로 가기' })).toHaveAttribute('href', '/admin/live/t-1/operations');
  });

  it('확정 대기가 없으면 가장 늦게 치른 확정 경기를 자동으로 열어 오른쪽 칸을 비우지 않는다', async () => {
    pages = [
      {
        items: [
          { fixtureId: 'f2', gameId: 'g2', revisionId: 'r2', fixtureNumber: 1, scheduledAt: '2026-12-20T00:00:00.000Z' },
          { fixtureId: 'f4', gameId: 'g4', revisionId: 'r4', fixtureNumber: 4, scheduledAt: '2026-12-20T03:00:00.000Z' },
          { fixtureId: 'f3', gameId: 'g3', revisionId: 'r3', fixtureNumber: 3, scheduledAt: '2026-12-20T01:30:00.000Z' },
        ],
        nextCursor: null,
      },
    ];
    fixtures = [fixtureNames(2, '잠실 레전드', '마포 FS'), fixtureNames(3, '성수 유나이티드', '한강 FC'), fixtureNames(4, '노원 킥스', '강서 드리블러')];
    renderPage();

    expect(await screen.findByTestId('correction-panel')).toHaveAttribute('data-game', 'g4');
    expect(screen.getByRole('heading', { name: '노원 킥스 vs 강서 드리블러' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /노원 킥스 vs 강서 드리블러/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.queryByText(/왼쪽에서 경기를 고르면/)).not.toBeInTheDocument();
  });

  it('치른 시각이 같으면 번호가 큰 확정 경기를 연다', async () => {
    pages = [
      {
        items: [
          { fixtureId: 'f2', gameId: 'g2', revisionId: 'r2', fixtureNumber: 8 },
          { fixtureId: 'f3', gameId: 'g3', revisionId: 'r3', fixtureNumber: 9 },
          { fixtureId: 'f4', gameId: 'g4', revisionId: 'r4', fixtureNumber: 2 },
        ],
        nextCursor: null,
      },
    ];
    renderPage();

    expect(await screen.findByTestId('correction-panel')).toHaveAttribute('data-game', 'g3');
  });

  it('자동으로 열린 확정 경기는 15초 갱신에 더 늦은 확정 경기가 들어와도 바뀌지 않는다', async () => {
    pages = [{ items: [{ fixtureId: 'f2', gameId: 'g2', revisionId: 'r2', fixtureNumber: 1, scheduledAt: '2026-12-20T00:00:00.000Z' }], nextCursor: null }];
    fixtures = [fixtureNames(2, '잠실 레전드', '마포 FS'), fixtureNames(3, '성수 유나이티드', '한강 FC')];
    const { client } = renderPage();
    expect(await screen.findByTestId('correction-panel')).toHaveAttribute('data-game', 'g2');

    pages = [
      {
        items: [
          { fixtureId: 'f2', gameId: 'g2', revisionId: 'r2', fixtureNumber: 1, scheduledAt: '2026-12-20T00:00:00.000Z' },
          { fixtureId: 'f3', gameId: 'g3', revisionId: 'r3', fixtureNumber: 2, scheduledAt: '2026-12-20T02:00:00.000Z' },
        ],
        nextCursor: null,
      },
    ];
    await act(async () => {
      await client.refetchQueries();
    });

    expect(await screen.findByRole('region', { name: '확정됨 2' })).toBeInTheDocument();
    expect(await screen.findByTestId('correction-panel')).toHaveAttribute('data-game', 'g2');
  });

  it('직접 고른 경기는 확정 대기가 없어도 15초 갱신에 그대로다', async () => {
    pages = [
      {
        items: [
          { fixtureId: 'f2', gameId: 'g2', revisionId: 'r2', fixtureNumber: 1, scheduledAt: '2026-12-20T00:00:00.000Z' },
          { fixtureId: 'f3', gameId: 'g3', revisionId: 'r3', fixtureNumber: 2, scheduledAt: '2026-12-20T02:00:00.000Z' },
        ],
        nextCursor: null,
      },
    ];
    fixtures = [fixtureNames(2, '잠실 레전드', '마포 FS'), fixtureNames(3, '성수 유나이티드', '한강 FC'), fixtureNames(4, '노원 킥스', '강서 드리블러')];
    const user = userEvent.setup();
    const { client } = renderPage();
    expect(await screen.findByTestId('correction-panel')).toHaveAttribute('data-game', 'g3');
    await user.click(screen.getByRole('button', { name: /잠실 레전드 vs 마포 FS/ }));
    await waitFor(() => expect(screen.getByTestId('correction-panel')).toHaveAttribute('data-game', 'g2'));

    pages = [
      {
        items: [
          ...pages[0].items,
          { fixtureId: 'f4', gameId: 'g4', revisionId: 'r4', fixtureNumber: 3, scheduledAt: '2026-12-20T05:00:00.000Z' },
        ],
        nextCursor: null,
      },
    ];
    await act(async () => {
      await client.refetchQueries();
    });

    expect(await screen.findByRole('region', { name: '확정됨 3' })).toBeInTheDocument();
    expect(await screen.findByTestId('correction-panel')).toHaveAttribute('data-game', 'g2');
  });

  it('고를 만한 확정 경기도 대기도 없고 무효 결과만 있으면 오른쪽 칸에 안내 한 줄을 둔다', async () => {
    pages = [{ items: [{ fixtureId: 'f3', gameId: 'g3', revisionId: 'r3', currentRevisionState: 'VOID' }], nextCursor: null }];
    fixtures = [fixtureNames(3, '성수 유나이티드', '한강 FC')];
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('왼쪽에서 경기를 고르면 기록과 결과가 보여요.')).toBeInTheDocument();
    expect(screen.queryByTestId('review-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('correction-panel')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /성수 유나이티드 vs 한강 FC/ }));
    expect(await screen.findByTestId('correction-panel')).toHaveAttribute('data-game', 'g3');
    expect(screen.queryByText('왼쪽에서 경기를 고르면 기록과 결과가 보여요.')).not.toBeInTheDocument();
  });

  it('대진이 아직 공개 전이면 확정된 경기에도 공개 화면 링크 대신 이유를 알려 준다', async () => {
    bracketPublishedAt = null;
    nav.search = 'fixtureId=f2';
    renderPage();

    await screen.findByTestId('correction-panel');
    expect(screen.queryByRole('link', { name: '공개 화면에서 보기' })).not.toBeInTheDocument();
    expect(screen.getByText('대진을 공개하면 참가자 화면에서 볼 수 있어요.')).toBeInTheDocument();
  });

  it('공개 예약 시각이 이미 지났으면 공개된 대진으로 보고 링크를 낸다', async () => {
    bracketPublishedAt = null;
    bracketPublishScheduledAt = '2020-01-01T00:00:00.000Z';
    nav.search = 'fixtureId=f2';
    renderPage();

    await screen.findByTestId('correction-panel');
    expect(screen.getByRole('link', { name: '공개 화면에서 보기' })).toBeInTheDocument();
    expect(screen.queryByText(/대진을 공개하면/)).not.toBeInTheDocument();
  });

  it('공개 예약 시각이 아직 안 왔으면 이유를 알려 준다', async () => {
    bracketPublishedAt = null;
    bracketPublishScheduledAt = '2999-01-01T00:00:00.000Z';
    nav.search = 'fixtureId=f2';
    renderPage();

    await screen.findByTestId('correction-panel');
    expect(screen.queryByRole('link', { name: '공개 화면에서 보기' })).not.toBeInTheDocument();
    expect(screen.getByText('대진을 공개하면 참가자 화면에서 볼 수 있어요.')).toBeInTheDocument();
  });

  it('정규 리그는 대진 공개와 관계없이 공개 화면 링크를 낸다', async () => {
    tournamentKind = 'regular_league';
    bracketPublishedAt = null;
    nav.search = 'fixtureId=f2';
    renderPage();

    await screen.findByTestId('correction-panel');
    expect(screen.getByRole('link', { name: '공개 화면에서 보기' })).toBeInTheDocument();
    expect(screen.queryByText(/대진을 공개하면/)).not.toBeInTheDocument();
  });

  it('대회가 공개 화면에 없으면(초안·비공개) 링크 대신 대회를 공개하면 볼 수 있다고 알려 준다', async () => {
    tournamentHidden = true;
    nav.search = 'fixtureId=f2';
    renderPage();

    await screen.findByTestId('correction-panel');
    expect(await screen.findByText('대회를 공개하면 참가자 화면에서 볼 수 있어요.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '공개 화면에서 보기' })).not.toBeInTheDocument();
  });

  it('확정 대기 경기에는 링크도 이유도 없다 — 아직 참가자에게 보일 결과가 없다', async () => {
    bracketPublishedAt = null;
    renderPage();

    await screen.findByTestId('review-panel');
    expect(screen.queryByText(/공개하면 참가자 화면/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '공개 화면에서 보기' })).not.toBeInTheDocument();
  });

  it('끝난 경기가 하나도 없으면 그 사실을 알린다', async () => {
    pages = [{ items: [], nextCursor: null }];
    renderPage();

    expect(await screen.findByText('아직 끝난 경기가 없어요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '운영 보드로 가기' })).toHaveAttribute('href', '/admin/live/t-1/operations');
  });

  it('스태프 표면에서는 링크가 스태프 주소를 쓴다', async () => {
    nav.pathname = '/tournament-ops/tournaments/t-1/results';
    pages = [{ items: [], nextCursor: null }];
    renderPage();

    expect(await screen.findByRole('link', { name: '운영 보드로 가기' })).toHaveAttribute('href', '/tournament-ops/tournaments/t-1/operations');
  });
});

describe('ResultsPageClient — 폰', () => {
  beforeEach(() => {
    restoreViewport();
    restoreViewport = installViewport(390);
  });

  it('목록에 없는 경기를 딥링크로 받으면 패널 대신 목록과 이유를 보여 준다', async () => {
    nav.search = 'fixtureId=nope';
    renderPage();

    expect(await screen.findByRole('status')).toHaveTextContent('전달받은 경기는 지금 목록에 없어요');
    expect(screen.getByRole('region', { name: '확정 대기 1' })).toBeInTheDocument();
    expect(screen.queryByTestId('review-panel')).not.toBeInTheDocument();
  });

  it('목록에서 줄을 누르면 패널만 보이고, 목록으로 돌아올 수 있다', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole('region', { name: '확정 대기 1' });
    expect(screen.queryByTestId('review-panel')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '목록으로' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /노원 킥스 vs 강서 드리블러/ }));

    expect(await screen.findByTestId('review-panel')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '확정 대기 1' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '목록으로' }));
    await waitFor(() => expect(screen.getByRole('region', { name: '확정 대기 1' })).toBeInTheDocument());
    expect(screen.queryByTestId('review-panel')).not.toBeInTheDocument();
  });

  it('폰에서는 오른쪽 칸 안내를 두지 않는다 — 목록만 보인다', async () => {
    pages = [{ items: [{ fixtureId: 'f3', gameId: 'g3', revisionId: 'r3', currentRevisionState: 'VOID' }], nextCursor: null }];
    fixtures = [fixtureNames(3, '성수 유나이티드', '한강 FC')];
    renderPage();

    expect(await screen.findByRole('region', { name: '결과 무효 1' })).toBeInTheDocument();
    expect(screen.queryByText('왼쪽에서 경기를 고르면 기록과 결과가 보여요.')).not.toBeInTheDocument();
  });

  it('딥링크로 들어오면 바로 패널이 열린다', async () => {
    nav.search = 'fixtureId=f2';
    renderPage();

    expect(await screen.findByTestId('correction-panel')).toHaveAttribute('data-auto-open', 'true');
    expect(screen.getByRole('button', { name: '목록으로' })).toBeInTheDocument();
  });
});
