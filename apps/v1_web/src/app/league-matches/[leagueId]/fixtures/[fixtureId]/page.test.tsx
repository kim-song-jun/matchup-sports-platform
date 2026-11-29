import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LeagueFixturePage, { generateMetadata } from './page';
import type { V1TeamMatch } from '@/types/api';

const { loadPublic } = vi.hoisted(() => ({ loadPublic: vi.fn() }));

vi.mock('../../load-public', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../load-public')>()),
  loadPublic,
}));

vi.mock('./league-fixture-detail-client', () => ({ default: () => null }));

describe('리그 경기 상세 JSON-LD', () => {
  beforeEach(() => {
    loadPublic.mockReset();
    loadPublic.mockImplementation(async (path: string) => {
      if (path === '/team-matches/f9') return {
        ok: true,
        data: {
          teamMatchId: 'f9', title: '1주차', sportName: '풋살', startsAt: '2026-09-20T01:00:00.000Z',
          placeName: '송파 풋살파크', status: 'matched',
          hostTeam: { teamId: 'team-a', name: '송파 유나이티드' },
          league: { leagueId: 'lg1', title: '송파 풋살 리그' },
        } as unknown as V1TeamMatch,
      };
      if (path === '/league-matches/lg1') return { ok: true, data: { fixtures: [] } };
      return { ok: false, data: null };
    });
  });

  it('경기 Event 를 유효한 자체 정보로 내고 리그는 BreadcrumbList 로 연결한다', async () => {
    const html = renderToStaticMarkup(await LeagueFixturePage({
      params: Promise.resolve({ leagueId: 'lg1', fixtureId: 'f9' }),
    }));
    const scripts = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((match) => JSON.parse(match[1]));
    const event = scripts.find((node) => node['@type'] === 'SportsEvent');
    const breadcrumb = scripts.find((node) => node['@type'] === 'BreadcrumbList');

    expect(event).toMatchObject({
      '@id': 'https://teameet.co.kr/league-matches/lg1/fixtures/f9#event',
      url: 'https://teameet.co.kr/league-matches/lg1/fixtures/f9',
      name: '1주차',
      startDate: '2026-09-20T01:00:00.000Z',
      location: { '@type': 'Place', name: '송파 풋살파크' },
    });
    expect(event).not.toHaveProperty('superEvent');
    expect(breadcrumb.itemListElement).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: '송파 풋살 리그', item: 'https://teameet.co.kr/tournaments/lg1' }),
    ]));
  });

  it('JSON-LD description 은 검색 메타 설명과 같고, 두 팀을 performer 로 싣는다', async () => {
    const params = { leagueId: 'lg1', fixtureId: 'f9' };
    loadPublic.mockImplementation(async (path: string) => {
      if (path === '/team-matches/f9') return {
        ok: true,
        data: {
          teamMatchId: 'f9', title: '1주차', sportName: '풋살', startsAt: '2026-09-20T01:00:00.000Z',
          placeName: '송파 풋살파크', status: 'matched',
          hostTeam: { teamId: 'team-a', name: '송파 유나이티드' },
          approvedOpponentTeam: { teamId: 'team-b', name: '한강 로버스' },
          league: { leagueId: 'lg1', title: '송파 풋살 리그' },
        } as unknown as V1TeamMatch,
      };
      return { ok: true, data: { fixtures: [] } };
    });

    const metadata = await generateMetadata({ params: Promise.resolve(params) });
    const html = renderToStaticMarkup(await LeagueFixturePage({ params: Promise.resolve(params) }));
    const event = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)]
      .map((match) => JSON.parse(match[1]))
      .find((node) => node['@type'] === 'SportsEvent');

    expect(metadata.description).toContain('송파 풋살 리그');
    expect(event.description).toBe(metadata.description);
    expect(event.performer.map((team: { name: string }) => team.name)).toEqual(['송파 유나이티드', '한강 로버스']);
  });

  it('경기 조회 upstream 실패는 indexable 빈 리그 경기 메타데이터를 내지 않는다', async () => {
    loadPublic.mockResolvedValueOnce({ ok: false });

    const metadata = await generateMetadata({
      params: Promise.resolve({ leagueId: 'lg1', fixtureId: 'f9' }),
    });

    expect(metadata.title).toBe('리그 경기 정보를 확인할 수 없어요');
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
  });

  it('필수 리그 조회 실패도 indexable 경기 메타데이터를 내지 않는다', async () => {
    loadPublic
      .mockResolvedValueOnce({
        ok: true,
        data: {
          teamMatchId: 'f9', title: '1주차', sportName: '풋살', startsAt: '2026-09-20T01:00:00.000Z',
          placeName: '송파 풋살파크', status: 'matched', league: { leagueId: 'lg1', title: '송파 풋살 리그' },
        } as unknown as V1TeamMatch,
      })
      .mockResolvedValueOnce({ ok: false });

    const metadata = await generateMetadata({
      params: Promise.resolve({ leagueId: 'lg1', fixtureId: 'f9' }),
    });

    expect(metadata.title).toBe('리그 경기 정보를 확인할 수 없어요');
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
  });

  it('리그 공개 페이지가 없으면 검색에서 빼고 없는 경기와 같은 제목을 낸다', async () => {
    loadPublic.mockImplementation(async (path: string) => {
      if (path === '/team-matches/f9') return {
        ok: true,
        data: { teamMatchId: 'f9', title: '1주차', startsAt: '2026-09-20T01:00:00.000Z', league: { leagueId: 'lg1', title: '송파 풋살 리그' } },
      };
      return { ok: true, data: null };
    });

    const metadata = await generateMetadata({
      params: Promise.resolve({ leagueId: 'lg1', fixtureId: 'f9' }),
    });

    expect(metadata.title).toBe('경기를 찾을 수 없어요');
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
  });

  it('요청 leagueId가 잘못돼도 metadata canonical은 경기의 실제 소속 리그를 쓴다', async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ leagueId: 'wrong-league', fixtureId: 'f9' }),
    });

    expect(metadata.alternates?.canonical).toBe('/league-matches/lg1/fixtures/f9');
    expect(metadata.robots).not.toMatchObject({ index: false });
  });
});
