import { TournamentTitle } from '@/components/tournaments/tournament-title';
import { optimizedCssUrl } from '@/lib/assets';
import { promoListLine } from '@/lib/tournament-promo';
import styles from './promo-card-preview.module.css';

/** 390px 카드를 고해상도 화면에서도 또렷하게 받는 폭. */
const PREVIEW_PX = 640;

export type PromoPreviewFields = {
  title: string;
  subtitle: string;
  badgeText: string;
  imageUrl: string;
  dateText: string;
  teamsText: string;
  locationText: string;
  prizeText: string;
};

export type PromoPreviewFallback = {
  /** 카드 제목이 비어 있을 때 대신 보여줄 대회명 */
  title: string;
  /** 홈 배너의 날짜 문구가 비어 있을 때 대신 보여줄 장소 */
  venue: string | null;
};

type PreviewProps = { fields: PromoPreviewFields; fallback: PromoPreviewFallback };

/** 홈 배너 미리보기 — 문구를 고르는 규칙은 `home-hero.tsx` 와 같아야 한다. */
export function PromoHomePreview({ fields, fallback }: PreviewProps) {
  return (
    <PreviewBanner
      badge={fields.badgeText.trim() || '참가팀 모집 중'}
      title={fields.title.trim() || fallback.title}
      line={fields.dateText.trim() || fallback.venue}
      imageUrl={fields.imageUrl.trim()}
    />
  );
}

/** 대회 목록 배너 미리보기 — 문구를 고르는 규칙은 `tournament-promo-carousel.tsx` 와 같아야 한다. */
export function PromoListPreview({ fields, fallback }: PreviewProps) {
  return (
    <PreviewBanner
      badge={fields.badgeText.trim() || '추천 대회'}
      title={fields.title.trim() || fallback.title}
      line={promoListLine(fields)}
      wide
      imageUrl={fields.imageUrl.trim()}
    />
  );
}

function PreviewBanner({ badge, title, line, imageUrl, wide = false }: { badge: string; title: string; line: string | null; imageUrl: string; wide?: boolean }) {
  return (
    <div className={`tm-home-promo ${wide ? 'tm-home-promo-wide ' : ''}${styles.banner}`}>
      {imageUrl ? <span className="tm-home-promo-image" aria-hidden="true" style={{ backgroundImage: optimizedCssUrl(imageUrl, PREVIEW_PX) }} /> : null}
      <span>{badge}</span>
      <strong><TournamentTitle title={title} /></strong>
      {line ? <span>{line}</span> : null}
    </div>
  );
}
