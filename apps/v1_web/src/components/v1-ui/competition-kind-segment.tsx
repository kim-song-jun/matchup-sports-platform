import Link from 'next/link';
import { clearsTypeFilters, competitionDiscoveryHref, switchCompetitionKind, type CompetitionDiscoveryFilters } from '@/lib/competition-discovery';
import { gaClick } from '@/lib/click-analytics';

/**
 * 통합 대회 목록의 유형 축. 서버의 `COMPETITION_LIST_SURFACE` 키와 **같은 이름**을 쓴다 —
 * 이 값이 그대로 `?kind=` 로 나가서 서버의 목록 표면을 고른다.
 */
export const COMPETITION_KINDS = ['all', 'tournament', 'league'] as const;
export type CompetitionKind = (typeof COMPETITION_KINDS)[number];

/**
 * 쿼리스트링에서 유형을 읽는다. 모르는 값·없음은 `fallback` 으로 떨어진다 —
 * 주소창에 아무거나 쳐도 목록이 비거나 깨지지 않아야 한다(서버도 같은 이유로 기본값을 둔다).
 */
export function parseCompetitionKind(raw: string | null, fallback: CompetitionKind): CompetitionKind {
  return COMPETITION_KINDS.includes(raw as CompetitionKind) ? (raw as CompetitionKind) : fallback;
}

const TABS: Array<{ kind: CompetitionKind; label: string }> = [
  { kind: 'all', label: '전체' },
  { kind: 'tournament', label: '대회' },
  { kind: 'league', label: '리그' },
];

interface CompetitionKindSegmentProps {
  active: CompetitionKind;
  filters?: CompetitionDiscoveryFilters;
}

/**
 * 대회 화면 맨 위의 종류 탭. 홈·매치의 종류 탭(`match-type-segment`)과 같은 모양이고, 라우팅 링크라
 * role 대신 `aria-current` 로 현재 위치를 알린다.
 */
export function CompetitionKindSegment({ active, filters }: CompetitionKindSegmentProps) {
  return (
    <nav className="tm-match-type-segment" aria-label="대회 유형">
      {TABS.map(({ kind, label }) => (
        <Link
          key={kind}
          aria-current={kind === active ? 'page' : undefined}
          /* '전체' 는 쿼리 없는 `/tournaments` 로 보낸다 — 기본값이 `all` 이라 `?kind=all` 과
             같은 화면이고, 같은 화면에 주소가 둘이면 색인·공유 링크가 갈린다. */
          href={filters
            ? competitionDiscoveryHref(switchCompetitionKind(filters, kind), { cleared: clearsTypeFilters(filters, kind) })
            : kind === 'all' ? '/tournaments' : `/tournaments?kind=${kind}`}
          {...gaClick('competition_kind_segment', { option: kind })}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
