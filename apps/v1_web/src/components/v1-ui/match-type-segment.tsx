import Link from 'next/link';
import { gaClick } from '@/lib/click-analytics';

interface MatchTypeSegmentProps {
  active: 'all' | 'personal' | 'team' | 'rental';
  /** 시안의 탭에는 건수가 없다 — 호출부 호환을 위해 받기만 한다. */
  teamCount?: number;
  personalCount?: number;
}

const TABS = [
  { id: 'all', label: '전체', href: '/home' },
  { id: 'team', label: '팀매치', href: '/team-matches' },
  { id: 'personal', label: '용병', href: '/matches' },
  { id: 'rental', label: '대관', href: '/rentals' },
] as const;

/** 홈·매치 화면의 종류 탭. 라우팅 링크이므로 role 을 주지 않고 `aria-current` 로 알린다. */
export function MatchTypeSegment({ active }: MatchTypeSegmentProps) {
  return (
    <nav className="tm-match-type-segment" aria-label="매치 유형">
      {TABS.map((tab) => (
        <Link key={tab.id} href={tab.href} aria-current={tab.id === active ? 'page' : undefined} {...gaClick('match_type_segment', { option: tab.id })}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
