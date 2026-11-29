/**
 * 검색 결과에 쓰는 메타 설명과 SportsEvent 구조화 데이터 설명은 같은 문장이어야 한다.
 * 두 값을 각자 만들면 한쪽만 고쳐져 어긋나므로, 실제 페이지 두 군데(메타·본문)를 같은 응답으로 돌려 맞대어 본다.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicMatchDetail } from '@/components/public-game-records/types';
import type { V1TournamentDetail } from '@/types/api';

vi.mock('./tournament-detail-client', () => ({ TournamentDetailPageClient: () => null }));
vi.mock('./matches/[fixtureId]/match-page-client', () => ({ MatchPageClient: () => null }));

import TournamentDetailPage, { generateMetadata as tournamentMetadata } from './page';
import TournamentMatchPage, { generateMetadata as fixtureMetadata } from './matches/[fixtureId]/page';

function tournament(id: string, title: string): V1TournamentDetail {
  return {
    id, title, status: 'completed', kind: 'regular_tournament', format: 'group_knockout',
    sport: { code: 'futsal', name: '풋살' }, scheduledAt: '2026-11-15T01:00:00.000Z', scheduledEndAt: null,
    registrationDeadlineAt: '2026-11-10T14:59:00.000Z', venue: '소흘생활체육공원 축구장', entryFee: 250000,
    teamCount: 8, confirmedCount: 8, pendingPaymentCount: 0, prizeSummary: null, promoListSubtitle: null,
    coverImageUrl: null,
  } as unknown as V1TournamentDetail;
}

const DIVISIONS: Record<string, V1TournamentDetail> = {
  'd-1': tournament('d-1', '제3회 포천시 풋살연맹 회장배 전국풋살대회(3학년부)'),
  'd-2': tournament('d-2', '제3회 포천시 풋살연맹 회장배 전국풋살대회(남성부)'),
  'd-3': tournament('d-3', '제3회 포천시 풋살연맹 회장배 전국풋살대회(유치부)'),
};

const MATCH = {
  tournamentId: 'd-1', tournamentTitle: DIVISIONS['d-1'].title, fixtureId: 'f-1', round: '결승', fixtureNumber: 1,
  legNumber: 1, groupId: null, groupName: null, scheduledAt: '2026-11-15T05:00:00.000Z', venue: '소흘생활체육공원 축구장',
  fieldName: null, home: { registrationId: 'r-1', teamId: 'team-a', teamName: '송파 유나이티드' },
  away: { registrationId: 'r-2', teamId: 'team-b', teamName: '한강 로버스' }, status: 'completed',
  scoreStatus: 'official', score: { home: 2, away: 1, penalties: null },
} as unknown as PublicMatchDetail;

function jsonLdEvent(html: string): Record<string, unknown> {
  const nodes = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((found) => JSON.parse(found[1]));
  return nodes.find((node) => node['@type'] === 'SportsEvent');
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const path = String(input).replace(/^.*\/api\/v1/, '');
    const body = (data: unknown) => new Response(JSON.stringify({ status: 'success', data }), { status: 200 });
    if (path === '/tournaments/d-1/matches/f-1') return body(MATCH);
    const found = DIVISIONS[path.replace('/tournaments/', '')];
    return found ? body(found) : new Response('unexpected', { status: 500 });
  }));
});

afterEach(() => vi.unstubAllGlobals());

describe('대회 상세', () => {
  it('부문마다 메타 설명이 다르고, 구조화 데이터 설명·이미지가 메타와 같다', async () => {
    const seen: string[] = [];
    for (const id of Object.keys(DIVISIONS)) {
      const params = Promise.resolve({ id });
      const metadata = await tournamentMetadata({ params });
      const event = jsonLdEvent(renderToStaticMarkup(await TournamentDetailPage({ params: Promise.resolve({ id }) })));

      expect(String(metadata.description).startsWith(DIVISIONS[id].title)).toBe(true);
      expect(event.description).toBe(metadata.description);
      expect(event.image).toBe('https://teameet.co.kr/opengraph-image');
      seen.push(String(metadata.description));
    }
    expect(new Set(seen).size).toBe(3);
  });
});

describe('대회 경기 상세', () => {
  it('구조화 데이터 설명·이미지가 메타와 같고 두 팀이 performer 로 실린다', async () => {
    const params = { id: 'd-1', fixtureId: 'f-1' };
    const metadata = await fixtureMetadata({ params: Promise.resolve(params) });
    const event = jsonLdEvent(renderToStaticMarkup(await TournamentMatchPage({ params: Promise.resolve(params) })));

    expect(metadata.description).toContain('최종 스코어 송파 유나이티드 2 : 1 한강 로버스');
    expect(event.description).toBe(metadata.description);
    expect(event.image).toBe('https://teameet.co.kr/opengraph-image');
    expect((event.performer as Array<{ name: string }>).map((team) => team.name)).toEqual(['송파 유나이티드', '한강 로버스']);
  });
});
