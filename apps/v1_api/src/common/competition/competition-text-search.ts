import { Prisma } from '@prisma/client';

/**
 * 공개 대회·리그 목록의 `query` 가 보는 값: 이름, 소속 리그 체계 이름, 구장 이름·주소, 지역(시·군·구와 시·도).
 * raw SQL 목록(`tournament-list-query.ts`)과 Prisma 목록(`GET /league-matches`)이 모양만 다르게 쓴다 —
 * 한쪽을 바꾸면 다른 쪽도 바꾼다(통합 스펙이 두 결과를 맞춰 본다).
 * 어느 쪽도 가시성 조건과 AND 로만 묶는다.
 */

/** `t` 는 `v1_tournaments` 의 별칭이다. `%`, `_`, `\` 는 글자 그대로 찾는다(`\` 는 LIKE 기본 이스케이프). */
export function competitionTextSearchSql(text: string): Prisma.Sql {
  const pattern = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
  return Prisma.sql`(t.title ILIKE ${pattern} OR t.venue ILIKE ${pattern} OR t.venue_address ILIKE ${pattern}
    OR EXISTS (SELECT 1 FROM v1_league_series ls WHERE ls.id = t.series_id AND ls.title ILIKE ${pattern})
    OR EXISTS (SELECT 1 FROM v1_regions r LEFT JOIN v1_regions rp ON rp.id = r.parent_id
      WHERE r.id = t.region_id AND (r.name ILIKE ${pattern} OR rp.name ILIKE ${pattern})))`;
}

export function competitionTextSearchWhere(text: string): Prisma.V1TournamentWhereInput[] {
  const contains = { contains: text, mode: 'insensitive' as const };
  return [
    { title: contains },
    { series: { title: contains } },
    { venue: contains },
    { venueAddress: contains },
    { region: { name: contains } },
    { region: { parent: { name: contains } } },
  ];
}
