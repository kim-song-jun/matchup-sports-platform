import { describe, expect, it, vi } from 'vitest';
import CompetitionEntriesPage from './competition-entries/page';
import MatchManagementPage from './match-management/page';

const redirect = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ redirect }));

describe('옛 관리 목록 주소', () => {
  it.each([['대회·리그 관리', CompetitionEntriesPage], ['매치 관리', MatchManagementPage]])('%s 주소는 팀 상세 경기 관리 탭으로 간다', async (_name, Page) => {
    await Page({ params: Promise.resolve({ id: 'team 1' }) });
    expect(redirect).toHaveBeenLastCalledWith('/teams/team%201?tab=manage');
  });
});
