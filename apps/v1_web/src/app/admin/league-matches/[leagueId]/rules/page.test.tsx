import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminLeagueRulesPage from './page';
import AdminLeagueInfoAliasPage from '../info/page';

const { redirect } = vi.hoisted(() => ({ redirect: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect }));

describe('리그 /rules 및 /info 리다이렉트', () => {
  beforeEach(() => redirect.mockClear());

  it('/rules 진입 시 쿼리를 보존해 통합 리그 정보(/edit#rules)로 연결한다', async () => {
    await AdminLeagueRulesPage({
      params: Promise.resolve({ leagueId: 'league-1' }),
      searchParams: Promise.resolve({ from: '/admin/league-matches' }),
    });

    expect(redirect).toHaveBeenCalledWith(
      '/admin/league-matches/league-1/edit?from=%2Fadmin%2Fleague-matches#rules',
    );
  });

  it('/info 별칭 진입 시 쿼리를 보존해 통합 리그 정보(/edit)로 연결한다', async () => {
    await AdminLeagueInfoAliasPage({
      params: Promise.resolve({ leagueId: 'league-1' }),
      searchParams: Promise.resolve({ from: '/admin/league-matches' }),
    });

    expect(redirect).toHaveBeenCalledWith(
      '/admin/league-matches/league-1/edit?from=%2Fadmin%2Fleague-matches',
    );
  });
});
