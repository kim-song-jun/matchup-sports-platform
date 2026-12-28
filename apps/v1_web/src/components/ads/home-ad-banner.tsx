'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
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
 * link is not safe or whose image fails is dropped. Two or more slide sideways (swipe, arrows, auto).
 */
export function HomeAdBanner() {
  const { data } = useV1ActiveAds();
  const ads = data?.banners ?? (data?.banner ? [data.banner] : []);
  if (ads.length === 0) return null;
  // A new creative starts from a clean loaded/failed state; the same creative keeps it across refetches.
  const slides = ads.map((ad) => <HomeAdBannerCreative key={`${ad.campaignId}:${ad.imageUrl}`} ad={ad} />);
  return slides.length === 1 ? slides[0] : <HomeAdBannerCarousel slides={slides} />;
}

function HomeAdBannerCarousel({ slides }: { slides: ReactNode[] }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const count = slides.length;

  const go = (next: number) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollTo?.({ left: ((next + count) % count) * track.clientWidth, behavior: 'smooth' });
    setIndex((next + count) % count);
  };

  useEffect(() => {
    if (paused || held || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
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
        {slides.map((slide, i) => <div key={i} className="tm-home-ad-slide">{slide}</div>)}
      </div>
      <div className="tm-home-ad-controls">
        <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="이전 광고" onClick={() => go(index - 1)}>‹</button>
        <span className="tm-text-caption tab-num">{index + 1} / {count}</span>
        <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="다음 광고" onClick={() => go(index + 1)}>›</button>
        <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" aria-pressed={paused} onClick={() => setPaused(!paused)}>
          {paused ? '자동 넘김 켜기' : '자동 넘김 멈춤'}
        </button>
      </div>
    </section>
  );
}

function HomeAdBannerCreative({ ad }: { ad: V1PublicAd }) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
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

  if (!link || failed) return null;

  const handleImageError = () => {
    setFailed(true);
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
