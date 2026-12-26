import { Prisma } from '@prisma/client';
import { findProvinceByAlias } from '../../places/region-names';

/**
 * 공개 대회·리그 목록의 `query` 규칙. 공백으로 나눈 낱말이 **모두** 이름·리그 체계 이름·구장 이름·주소·지역(시·군·구,
 * 시·도) 중 하나에 맞아야 한다. 시·도의 다른 이름(「경기도」·「서울시」)은 그 시·도로 시작하는 주소와 연결 지역도 맞다.
 * raw SQL 목록(`tournament-list-query.ts`)과 Prisma 목록(`GET /league-matches`)이 모양만 다르게 쓴다 —
 * 한쪽을 바꾸면 다른 쪽도 바꾼다(통합 스펙이 두 결과를 맞춰 본다). 어느 쪽도 가시성 조건과 AND 로만 묶는다.
 */
const MAX_SEARCH_WORDS = 5;

const searchWords = (text: string) => text.split(/\s+/u).filter(Boolean).slice(0, MAX_SEARCH_WORDS);

/** `%`, `_`, `\` 를 글자 그대로 찾게 한다(`\` 는 LIKE 기본 이스케이프). Prisma `contains` 도 이스케이프해 주지 않는다. */
const escapeLike = (word: string) => word.replace(/[\\%_]/g, '\\$&');

/** `t` 는 `v1_tournaments` 의 별칭이다. */
function wordSql(word: string): Prisma.Sql {
  const pattern = `%${escapeLike(word)}%`;
  const province = findProvinceByAlias(word);
  const addressStart = province
    ? Prisma.join(province.forms.map((form) => Prisma.sql` OR t.venue_address ILIKE ${`${form} %`}`), '')
    : Prisma.empty;
  const regionName = province ? Prisma.sql` OR r.name = ${province.short} OR rp.name = ${province.short}` : Prisma.empty;
  return Prisma.sql`(t.title ILIKE ${pattern} OR t.venue ILIKE ${pattern} OR t.venue_address ILIKE ${pattern}${addressStart}
    OR EXISTS (SELECT 1 FROM v1_league_series ls WHERE ls.id = t.series_id AND ls.title ILIKE ${pattern})
    OR EXISTS (SELECT 1 FROM v1_regions r LEFT JOIN v1_regions rp ON rp.id = r.parent_id
      WHERE r.id = t.region_id AND (r.name ILIKE ${pattern} OR rp.name ILIKE ${pattern}${regionName})))`;
}

function wordWhere(word: string): Prisma.V1TournamentWhereInput {
  const contains = { contains: escapeLike(word), mode: 'insensitive' as const };
  const province = findProvinceByAlias(word);
  return {
    OR: [
      { title: contains },
      { series: { title: contains } },
      { venue: contains },
      { venueAddress: contains },
      { region: { name: contains } },
      { region: { parent: { name: contains } } },
      ...(province
        ? [
            ...province.forms.map((form) => ({ venueAddress: { startsWith: `${form} `, mode: 'insensitive' as const } })),
            { region: { name: province.short } },
            { region: { parent: { name: province.short } } },
          ]
        : []),
    ],
  };
}

/** `text` 는 앞뒤 공백을 뺀 비어 있지 않은 검색어다. */
export function competitionTextSearchSql(text: string): Prisma.Sql {
  return Prisma.join(searchWords(text).map(wordSql), ' AND ');
}

/** 낱말마다 하나씩 — 호출부가 `AND` 에 담는다. */
export function competitionTextSearchWhere(text: string): Prisma.V1TournamentWhereInput[] {
  return searchWords(text).map(wordWhere);
}
