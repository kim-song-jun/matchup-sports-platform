import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1Tournament } from '@/types/api';
import AdminTournamentsPage from './page';

const row = {
  id: 'synthetic-tournament',
  title: '합성 대회 일정',
  status: 'in_progress',
  scheduledAt: '2026-10-11T16:24:00.000Z',
  scheduledEndAt: '2026-10-12T00:24:00.000Z',
  registrationDeadlineAt: '2026-10-04T15:24:00.000Z',
  entryFee: 0,
  registrationCount: 12,
  venue: null,
} satisfies Pick<V1Tournament,
  'id' | 'title' | 'status' | 'scheduledAt' | 'scheduledEndAt' | 'registrationDeadlineAt'
  | 'entryFee' | 'registrationCount' | 'venue'>;

vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/tournaments',
  useSearchParams: () => new URLSearchParams(),
}));

const listStatus = vi.hoisted(() => ({ value: 'in_progress' }));

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminMe: () => ({ data: { capabilities: [] } }),
}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1UpdateTournamentVisibility: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useV1MockSeedAvailability: () => ({ data: { enabled: false } }),
  useV1CreateMockTournament: () => ({ mutate: vi.fn(), isPending: false }),
  useV1AdminTournaments: () => ({
    data: {
      items: [{ ...row, status: listStatus.value }],
      pageInfo: { page: 1, limit: 20, totalPages: 1, total: 1 },
      summary: { total: 1, byStatus: { in_progress: 1 } },
    },
    isPending: false,
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

beforeEach(() => {
  listStatus.value = 'in_progress';
  window.history.replaceState(null, '', '/admin/tournaments');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('AdminTournamentsPage 실제 날짜 열 · MD-QA #27', () => {
  it('로컬 getter가 UTC 벽시계여도 실제 일정·접수 마감 열은 KST로 표시한다', () => {
    // Given: 실제 formatter는 유지하고 로컬 getter만 UTC 벽시계로 통제한다.
    // KST 개발 기기에서도 목록 caller가 공용 local formatter로 돌아가면 이 테스트가 깨진다.
    // 실제 호스트 TZ/offset 증명은 date-utils.test.ts의 새 Node 프로세스가 담당한다.
    vi.spyOn(Date.prototype, 'getMonth').mockImplementation(function (this: Date) { return this.getUTCMonth(); });
    vi.spyOn(Date.prototype, 'getDate').mockImplementation(function (this: Date) { return this.getUTCDate(); });
    vi.spyOn(Date.prototype, 'getHours').mockImplementation(function (this: Date) { return this.getUTCHours(); });
    vi.spyOn(Date.prototype, 'getMinutes').mockImplementation(function (this: Date) { return this.getUTCMinutes(); });

    // When: hook의 같은 ISO 원본을 실제 목록과 공유 테이블로 렌더한다.
    render(<AdminTournamentsPage />);

    // Then: 둘 다 개요의 고정 KST 날짜·시각과 일치한다.
    const table = within(screen.getByRole('table'));
    expect(table.getByRole('cell', { name: '10.12 01:24 ~ 10.12 09:24' })).toBeInTheDocument();
    expect(table.getByRole('cell', { name: '10.5 00:24' })).toBeInTheDocument();
  });
});

describe('AdminTournamentsPage 머리', () => {
  it('제목과 상태 필터가 말하는 것을 설명 줄로 되풀이하지 않는다', () => {
    render(<AdminTournamentsPage />);

    expect(screen.getByRole('heading', { name: '대회 관리' })).toBeInTheDocument();
    expect(screen.queryByText(/필터링하고 관리해요/)).not.toBeInTheDocument();
  });
});

describe('AdminTournamentsPage 상태 이름', () => {
  it('접수 마감 대회의 알약과 상태 필터가 상세 머리와 같은 「접수 마감」 이름을 쓴다', () => {
    listStatus.value = 'closed';
    render(<AdminTournamentsPage />);

    // 표의 알약과 상태 필터 칸이 같은 이름을 쓴다.
    const inTable = within(screen.getByRole('table')).getAllByText('접수 마감').length;
    expect(inTable).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('접수 마감').length).toBeGreaterThan(inTable);
    expect(screen.queryByText('마감', { exact: true })).not.toBeInTheDocument();
  });
});
