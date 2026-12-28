'use client';

import Link from 'next/link';
import { HomeAdBanner } from '@/components/ads/home-ad-banner';
import { TrophyIcon } from '@/components/v1-ui/icons';
import { useV1AllTournaments, useV1LeagueMatches, useV1Tournaments } from '@/hooks/use-v1-api';
import { optimizedCssUrl } from '@/lib/assets';
import { competitionDetailHref } from '@/lib/fixture-detail-route';
import { getSortedTournamentPromos, resolveTournamentImage } from '@/lib/tournament-promo';
import { isRecruitingNow } from './home-recruiting';

const BANNER_PX = 640;

/** 안내 배너 — 로그인 전에는 홍보 대회 뒤에 늘 한 장 있고, 로그인하면 보여 줄 게 없을 때만 뜬다. */
const starter = (
  <Link key="starter" className="tm-home-promo tm-home-promo-starter" href="/teams/new">
    <span className="tm-home-promo-image" aria-hidden="true" style={{ backgroundImage: optimizedCssUrl('/illustrations/home-team-huddle.webp', BANNER_PX) }} />
    <span>팀밋이 처음이라면</span>
    <strong>팀을 만들고<br />경기를 시작해요</strong>
    <span>시작하기</span>
  </Link>
);

/** 배너 한 줄: 홈 홍보를 켠 모집 중 대회 → (로그인 전) 안내 배너 → 어드민 광고. */
export function HomeBanner({ starterSlide = false }: { starterSlide?: boolean }) {
  const tournaments = useV1AllTournaments({ status: 'open', promo: 'home' });
  const now = Date.now();
  const promos = getSortedTournamentPromos(tournaments.data ?? [], 'home').filter((item) => isRecruitingNow(item, now));
  const slides = promos.map((item) => {
    const image = resolveTournamentImage(item, 'home');
    return (
      <Link
        key={item.id}
        className="tm-home-promo"
        href={item.campaignSlug
          ? `/tournaments/campaigns/${item.campaignSlug}`
          : competitionDetailHref({ isRegularLeague: item.kind === 'regular_league', competitionId: item.id })}
      >
        {image ? <span className="tm-home-promo-image" aria-hidden="true" style={{ backgroundImage: optimizedCssUrl(image, BANNER_PX) }} /> : null}
        <span>{item.promoHomeBadgeText?.trim() || '참가팀 모집 중'}</span>
        <strong>{item.promoHomeTitle?.trim() || item.title}</strong>
        <span>{item.promoHomeDateText?.trim() || item.venue}</span>
      </Link>
    );
  });
  return (
    <div className="tm-home-hero-banner">
      <HomeAdBanner
        leading={starterSlide && !tournaments.isPending ? [...slides, starter] : slides}
        fallback={tournaments.isPending ? <div className="tm-home-promo tm-skeleton" aria-hidden="true" /> : starter}
      />
    </div>
  );
}

/** 진행 중인 대회·정규 리그. 없으면 칸째 그리지 않는다. */
export function HomeCompetitions() {
  const tournaments = useV1Tournaments({ status: 'in_progress', limit: 20 });
  const leagues = useV1LeagueMatches({ state: 'active', limit: 20 });
  const items = [
    ...(tournaments.data?.items ?? []).map((item) => ({
      id: item.id,
      title: item.title,
      href: competitionDetailHref({ isRegularLeague: item.kind === 'regular_league', competitionId: item.id }),
      status: '대회 진행 중',
    })),
    ...(leagues.data?.items ?? []).map((item) => ({ id: item.leagueId, title: item.title, href: `/tournaments/${item.leagueId}`, status: '정규 리그 진행 중' })),
  ];
  if (items.length === 0) return null;
  return (
    <section className="tm-home-comps" aria-label="진행 중인 대회">
      <h2>진행 중인 대회</h2>
      <div className="tm-home-comps-list">
        {items.map((item) => (
          <Link key={item.id} className="tm-home-comp tm-pressable" href={item.href}>
            <span className="tm-home-comp-icon"><TrophyIcon size={18} strokeWidth={2} aria-hidden="true" /></span>
            <span><strong>{item.title}</strong><small>{item.status}</small></span>
          </Link>
        ))}
      </div>
    </section>
  );
}
