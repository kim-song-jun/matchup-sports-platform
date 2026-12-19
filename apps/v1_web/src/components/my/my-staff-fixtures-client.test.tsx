import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render as rtlRender, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MyStaffFixturesPageClient, selectMyFixtures } from './my-staff-fixtures-client';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import type { V1MyTournamentStaffAssignment, V1MyTournamentStaffFixture } from '@/types/api';

/**
 * 필드 담당자가 자기 경기 콘솔에 도달하는 유일한 경로의 회귀 테스트.
 *
 * 배경(2026-08-13 alpha 실측): 마이페이지 카드가 역할과 무관하게 운영 보드로 링크해서
 * 필드 담당자는 403 → 깨진 CTA(404)로 이어지는 막다른 길에 갇혔다. 이 화면이 그 사이를
 * 메우므로, "담당 경기만 나온다 / 콘솔로 링크된다 / 배정 없으면 정직하게 알린다"를 못박는다.
 */

const apiMocks = vi.hoisted(() => ({
  useV1MyTournamentStaffAssignments: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  useV1MyTournamentStaffAssignments: apiMocks.useV1MyTournamentStaffAssignments,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/my/tournament-staff/t-1',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function render(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

// finding #76: `PublicScheduleEntry`(공유 타입, 이 배치 소유 아님)에는 아직 `fieldId`가
// 없지만 실제 API 응답에는 이미 실려 있다(public-tournament-records.service.ts).
// my-staff-fixtures-client.tsx 쪽의 동일한 지역 확장과 같은 이유로 여기서도 override
// 타입만 넓혀서 받는다 -- `types.ts`에 정식으로 추가하는 것은 별도 소유자의 후속 작업.
function entry(
  overrides: Partial<PublicScheduleEntry> & { fixtureId: string; fieldId?: string | null },
): PublicScheduleEntry {
  return {
    round: '조별 1라운드',
    fixtureNumber: 1,
    legNumber: 1,
    groupId: null,
    groupName: null,
    scheduledAt: null,
    venue: null,
    fieldId: null,
    fieldName: null,
    home: { registrationId: 'r-h', teamId: 'th', teamName: '성수 FC' },
    away: { registrationId: 'r-a', teamId: 'ta', teamName: '망원 FC' },
    visibilityMode: 'live',
    status: 'scheduled',
    resultState: 'none',
    scoreStatus: 'none',
    score: null,
    clock: null,
    periodBreak: null,
    scorers: [],
    hasVideo: false,
    ...overrides,
  } as PublicScheduleEntry;
}

function assignment(
  overrides: Partial<V1MyTournamentStaffAssignment> = {},
): V1MyTournamentStaffAssignment {
  return {
    id: 'a-1',
    role: 'FIELD_OPERATOR',
    fieldId: null,
    fieldName: null,
    fixtureIds: [],
    version: 0,
    expiresAt: null,
    ...overrides,
  } as V1MyTournamentStaffAssignment;
}

function fixtureFromEntry(item: PublicScheduleEntry): V1MyTournamentStaffFixture {
  return {
    fixtureId: item.fixtureId,
    gameId: 'game-1',
    tournamentId: 't-1',
    // 서버 title 은 팀 이름이 없는 "대회 · 조 · 라운드" 순번이다(alpha 실측).
    title: '(테스트)1010 · A조 · 조별리그 3라운드 3',
    homeTeamName: item.home?.teamName ?? null,
    awayTeamName: item.away?.teamName ?? null,
    scheduledAt: item.scheduledAt,
    status: item.status,
    gameState: null,
    round: item.round,
    fixtureNumber: item.fixtureNumber,
    legNumber: item.legNumber,
    groupName: item.groupName,
    displayTitle: item.displayTitle ?? null,
    fieldId: item.fieldId,
    fieldName: item.fieldName,
  };
}

function mockData(assignments: V1MyTournamentStaffAssignment[], entries: PublicScheduleEntry[]) {
  apiMocks.useV1MyTournamentStaffAssignments.mockReturnValue({
    data: {
      items: [
        {
          tournamentId: 't-1',
          tournamentTitle: '성수 5인제 컵',
          tournamentStatus: 'in_progress',
          tournamentPublic: true,
          assignments,
          fixtures: entries.map(fixtureFromEntry),
        },
      ],
    },
    isLoading: false,
    isError: false,
  });
}

describe('selectMyFixtures', () => {
  it('경기 스코프가 있으면 그 경기만 고른다', () => {
    const entries = [entry({ fixtureId: 'fx-1' }), entry({ fixtureId: 'fx-2' })];
    const picked = selectMyFixtures(entries.map(fixtureFromEntry), [assignment({ fixtureIds: ['fx-2'] })]);
    expect(picked.map((f) => f.fixtureId)).toEqual(['fx-2']);
  });

  it('필드 단위 배정은 같은 필드의 경기를 고른다', () => {
    const entries = [
      entry({ fixtureId: 'fx-1', fieldId: 'f-1', fieldName: 'A구장' }),
      entry({ fixtureId: 'fx-2', fieldId: 'f-2', fieldName: 'B구장' }),
    ];
    const picked = selectMyFixtures(entries.map(fixtureFromEntry), [assignment({ fieldId: 'f-1', fieldName: 'A구장' })]);
    expect(picked.map((f) => f.fixtureId)).toEqual(['fx-1']);
  });

  /**
   * finding #76 회귀: 이름이 같은 필드가 두 개(F1/F2, 서로 다른 fieldId) 있으면
   * F1 담당자는 F1 경기만 봐야 한다 — fieldName으로 매칭하던 예전 코드는 이 경우
   * F2 경기까지 "내 담당"으로 잘못 묶었다(이름 유일성 제약이 없어 실제로 발생 가능).
   */
  it('이름이 같은 다른 필드(fieldId 다름)의 경기는 고르지 않는다', () => {
    const entries = [
      entry({ fixtureId: 'fx-1', fieldId: 'f-1', fieldName: 'A구장' }),
      entry({ fixtureId: 'fx-2', fieldId: 'f-2', fieldName: 'A구장' }), // 동명이인 필드
    ];
    const picked = selectMyFixtures(entries.map(fixtureFromEntry), [assignment({ fieldId: 'f-1', fieldName: 'A구장' })]);
    expect(picked.map((f) => f.fixtureId)).toEqual(['fx-1']);
  });

  it('필드가 붙지 않은 경기는 필드 단위 배정으로 잡히지 않는다', () => {
    // alpha 실데이터가 정확히 이 상태다 — 경기에 필드가 하나도 배정돼 있지 않다.
    const entries = [entry({ fixtureId: 'fx-1', fieldId: null, fieldName: null })];
    expect(selectMyFixtures(entries.map(fixtureFromEntry), [assignment({ fieldId: 'f-1', fieldName: 'A구장' })])).toEqual([]);
  });

  it('구장 담당자 배정이 없으면 아무것도 고르지 않는다', () => {
    const entries = [entry({ fixtureId: 'fx-1' })];
    expect(selectMyFixtures(entries.map(fixtureFromEntry), [assignment({ role: 'TOURNAMENT_DIRECTOR' })])).toEqual([]);
  });
});

describe('MyStaffFixturesPageClient', () => {
  it('팀 이름이 아직 없는 경기는 서버 제목으로 보여준다', () => {
    mockData(
      [assignment({ fixtureIds: ['fx-1'] })],
      [entry({ fixtureId: 'fx-1', home: null, away: null })] as PublicScheduleEntry[],
    );

    render(<MyStaffFixturesPageClient tournamentId="t-1" />);

    expect(screen.getByRole('link', { name: /\(테스트\)1010 · A조 · 조별리그 3라운드 3, 경기 콘솔 열기/ })).toBeInTheDocument();
  });

  it('담당 경기만 보여주고 각 행이 경기 콘솔로 링크된다', () => {
    mockData(
      [assignment({ fixtureIds: ['fx-1'] })],
      [
        entry({ fixtureId: 'fx-1', home: { registrationId: 'r', teamId: 't', teamName: '성수 FC' } }),
        entry({ fixtureId: 'fx-9', home: { registrationId: 'r', teamId: 't', teamName: '남의 팀' } }),
      ] as PublicScheduleEntry[],
    );

    render(<MyStaffFixturesPageClient tournamentId="t-1" />);

    const link = screen.getByRole('link', { name: /성수 FC vs 망원 FC, 경기 콘솔 열기/ });
    expect(link).toHaveAttribute('href', '/tournament-ops/tournaments/t-1/fixtures/fx-1/operate?from=staff');
    expect(screen.queryByText(/남의 팀/)).toBeNull();
    expect(screen.queryByText(/\(테스트\)1010/)).toBeNull();
  });

  it.each([
    ['scheduled', '예정'],
    ['in_progress', '진행 중'],
    ['LIVE', '진행 중'],
    ['PAUSED', '일시중지'],
    ['paused', '일시중지'],
    ['completed', '끝남'],
    ['cancelled', '취소됨'],
    ['unexpected', '상태 확인 필요'],
  ])('%s 경기 상태를 색상 외 아이콘과 텍스트로 함께 표시한다', (status, label) => {
    mockData(
      [assignment({ fixtureIds: ['fx-1'] })],
      [entry({ fixtureId: 'fx-1', status })],
    );

    render(<MyStaffFixturesPageClient tournamentId="t-1" />);

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  // 같은 경기는 어디서나 같은 이름이다(2026-10-02 확정) — 조 경기는 조 이름과 라운드, 결선은 저장한 조 이름, 조 없음은 라운드만.
  it.each([
    ['조 경기', { round: 'league_r2', groupName: 'A조' }, 'A조 · 조별리그 2라운드 · 1번 경기'],
    ['결선', { round: 'semi', groupName: '본선' }, '본선 · 1번 경기'],
    ['조 없음', { round: 'league_r2', groupName: null }, '조별리그 2라운드 · 1번 경기'],
  ])('%s의 이름을 다른 화면과 같은 규칙으로 쓴다', (_case, over, name) => {
    mockData([assignment({ fixtureIds: ['fx-1'] })], [entry({ fixtureId: 'fx-1', ...over })]);

    render(<MyStaffFixturesPageClient tournamentId="t-1" />);

    expect(screen.getByText(`${name} · 일정 미정`)).toBeInTheDocument();
  });

  // 어드민에서 고친 경기 제목은 담당 경기 목록에도 같은 이름으로 보여야 한다.
  it('운영자가 정한 경기 제목이 있으면 라운드 이름 대신 그것을 쓴다', () => {
    mockData(
      [assignment({ fixtureIds: ['fx-1'] })],
      [entry({ fixtureId: 'fx-1', round: 'league_r5', groupName: 'A조', displayTitle: '풀리그 1라운드' })],
    );

    render(<MyStaffFixturesPageClient tournamentId="t-1" />);

    expect(screen.getByText('풀리그 1라운드 · 1번 경기 · 일정 미정')).toBeInTheDocument();
    expect(screen.queryByText(/조별리그 5라운드/)).not.toBeInTheDocument();
  });

  it('담당 경기가 없으면 이유를 정직하게 알린다', () => {
    mockData([assignment({ fieldId: 'f-1', fieldName: 'A구장' })], [entry({ fixtureId: 'fx-1', fieldName: null })]);

    render(<MyStaffFixturesPageClient tournamentId="t-1" />);

    expect(screen.getByText('아직 담당 경기가 배정되지 않았어요')).toBeInTheDocument();
  });

  it('이 대회 배정 자체가 없으면 배정 없음을 알린다', () => {
    apiMocks.useV1MyTournamentStaffAssignments.mockReturnValue({
      data: { items: [] },
      isLoading: false,
      isError: false,
    });
    render(<MyStaffFixturesPageClient tournamentId="t-1" />);

    expect(screen.getByText('이 대회의 담당 배정이 없어요')).toBeInTheDocument();
  });
});
