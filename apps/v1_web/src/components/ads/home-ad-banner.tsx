'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type MouseEvent, type ReactElement } from 'react';
import { useAdImpression } from '@/hooks/use-ad-impression';
import { useV1ActiveAds } from '@/hooks/use-v1-ads';
import { resolveAdLink } from '@/lib/ad-link';
import { trackAdClick } from '@/lib/ad-events';
import { optimizedImageSrc } from '@/lib/assets';
import { reportClientError } from '@/lib/client-error-reporter';
import type { V1PublicAd } from '@/types/ads';

/** The banner is widest in the desktop main column (636px); the optimizer picks the 2x size for this width. */
const BANNER_MEDIA_PX = 640;

const AUTO_SLIDE_MS = 5_000;

/**
 * Home banner ads. Renders nothing while loading, when no banner is live or when the request fails; a slide whose
 * link is not safe or whose image fails is dropped. The controls show even with one slide; two or more slide
 * sideways (swipe, arrows, auto).
 */
export function HomeAdBanner({ leading = [], fallback = null, loading = false }: { leading?: ReactElement[]; fallback?: ReactElement | null; loading?: boolean } = {}) {
  const { data, isPending } = useV1ActiveAds();
  const [failed, setFailed] = useState<string[]>([]);
  const ads = data?.banners ?? (data?.banner ? [data.banner] : []);
  // 링크가 안전하지 않거나 이미지가 깨진 광고는 빈 칸으로 남기지 않고 목록에서 뺀다.
  const live = ads.filter((ad) => !failed.includes(adKey(ad)));
  const slides = [
    ...leading,
    // A new creative starts from a clean loaded state; the same creative keeps it across refetches.
    ...live.map((ad) => <HomeAdBannerCreative key={adKey(ad)} ad={ad} onFail={() => setFailed((prev) => [...prev, adKey(ad)])} />),
  ];
  // 불러오는 동안에는 안내 배너를 먼저 띄웠다 바꾸지 않는다.
  if (slides.length === 0 && fallback && (isPending || loading)) return <div className="tm-home-promo tm-skeleton" aria-hidden="true" />;
  const shown = slides.length > 0 ? slides : fallback ? [fallback] : [];
  return shown.length > 0 ? <HomeAdBannerCarousel slides={shown} /> : null;
}

const adKey = (ad: V1PublicAd) => `${ad.campaignId}:${ad.imageUrl}`;

function HomeAdBannerCarousel({ slides }: { slides: ReactElement[] }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [rawIndex, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const count = slides.length;
  // 깨진 광고가 빠지면 위치가 남은 장수를 넘을 수 있다.
  const index = Math.min(rawIndex, count - 1);

  const go = (next: number) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollTo?.({ left: ((next + count) % count) * track.clientWidth, behavior: 'smooth' });
    setIndex((next + count) % count);
  };

  useEffect(() => {
    if (count < 2 || paused || held || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setTimeout(() => go(index + 1), AUTO_SLIDE_MS);
    return () => clearTimeout(timer);
  });

  return (
    <section
      className="tm-home-ad-carousel"
      aria-label="광고"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <div
        ref={trackRef}
        className="tm-home-ad-track"
        onScroll={(event) => {
          const { scrollLeft, clientWidth } = event.currentTarget;
          if (clientWidth > 0) setIndex(Math.round(scrollLeft / clientWidth));
        }}
      >
        {slides.map((slide, i) => <div key={slide.key ?? i} className="tm-home-ad-slide">{slide}</div>)}
      </div>
      <div className="tm-home-ad-controls">
        <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="이전 광고" onClick={() => go(index - 1)}>‹</button>
        <span className="tm-text-caption tab-num">{index + 1} / {count}</span>
        <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="다음 광고" onClick={() => go(index + 1)}>›</button>
        <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="자동 넘김 멈추기" aria-pressed={paused} onClick={() => setPaused(!paused)}>
          {paused ? '▶' : '⏸'}
        </button>
      </div>
    </section>
  );
}

function HomeAdBannerCreative({ ad, onFail }: { ad: V1PublicAd; onFail: () => void }) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  const [loaded, setLoaded] = useState(false);
  const link = resolveAdLink(ad.linkUrl);

  // Only a painted image can be seen, so the impression clock starts at `load`, not at render.
  useAdImpression(linkRef, { campaignId: ad.campaignId, channel: 'banner', enabled: loaded });

  useEffect(() => {
    if (link) return;
    reportClientError({
      message: 'Ad banner skipped: stored link is not safe',
      level: 'warn',
      context: { campaignId: ad.campaignId, channel: 'banner' },
    });
  }, [link, ad.campaignId]);
  useEffect(() => {
    if (!link) onFail();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 한 번만 알린다.
  }, []);

  if (!link) return null;

  const handleImageError = () => {
    onFail();
    reportClientError({
      message: 'Ad banner image failed to load',
      context: { campaignId: ad.campaignId, channel: 'banner', imageUrl: ad.imageUrl },
    });
  };
  const countClick = () => trackAdClick(ad.campaignId, 'banner');
  // A middle-click opens the link in a new tab and fires `auxclick` instead of `click`.
  const countMiddleClick = (event: MouseEvent) => {
    if (event.button === 1) countClick();
  };

  const content = (
    <>
      <span className="tm-home-ad-banner-badge">광고</span>
      {/* eslint-disable-next-line @next/next/no-img-element -- the fixed-ratio frame owns the size; src goes through optimizedImageSrc. */}
      <img
        className="tm-home-ad-banner-image"
        src={optimizedImageSrc(ad.imageUrl, BANNER_MEDIA_PX)}
        alt={ad.altText}
        loading="eager"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={handleImageError}
      />
    </>
  );
  const shared = {
    ref: linkRef,
    className: 'tm-home-ad-banner',
    onClick: countClick,
    onAuxClick: countMiddleClick,
  };

  return link.kind === 'internal' ? (
    <Link href={link.href} {...shared}>
      {content}
    </Link>
  ) : (
    <a href={link.href} target="_blank" rel="noopener noreferrer" {...shared}>
      {content}
    </a>
  );
}
