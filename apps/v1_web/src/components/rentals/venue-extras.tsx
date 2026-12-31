'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useToast } from '@/components/v1-ui/toast';
import { useMyHomeVenues, useRentalVenueTeamMatches, useRentalVenueWeather, useSetHomeVenue } from '@/hooks/use-v1-rental';
import { extractErrorMessage } from '@/lib/error-message';
import type { RentalPublicVenue } from '@/types/rental';
import { dayLabel } from './rental-format';
import { distanceKm, kmLabel } from './rental-distance';
import { useMyPosition } from './use-my-position';
import styles from './rentals.module.css';
import extra from './venue-extras.module.css';

/** 주차 요금 칸. 숫자만 적혀 있으면 「무료」·「N원」으로, 글이면 그대로 보여 준다. */
export function parkingFeeLabel(fee: string): string {
  if (!/^\d+$/.test(fee.trim())) return fee;
  const amount = Number(fee);
  return amount === 0 ? '무료' : `${amount.toLocaleString('ko-KR')}원`;
}

/** 목록 카드 이름 앞의 「광고」·「우리 팀 홈구장」 표시. */
export function VenueBadges({ isAd, isHome }: { isAd: boolean; isHome: boolean }) {
  if (!isAd && !isHome) return null;
  return (
    <>
      {isAd ? <span className={extra.adTag}>광고</span> : null}
      {isHome ? <span className={`${extra.adTag} ${extra.homeTag}`}>우리 팀 홈구장</span> : null}
    </>
  );
}

/** 구장 이름 줄. 오른쪽에 홈구장 버튼 같은 것을 둔다. */
export function VenueTitle({ name, children }: { name: string; children?: ReactNode }) {
  return <div className={extra.headRow}><h1 className={styles.title}>{name}</h1>{children}</div>;
}

/** 구장까지 거리. 내 위치를 이미 허용한 브라우저면 바로, 아니면 누를 때 허락을 묻는다. */
export function VenueDistance({ latitude, longitude }: { latitude: number | null; longitude: number | null }) {
  const { position, supported, request } = useMyPosition();
  if (latitude === null || longitude === null) return null;
  if (position) return <span className={styles.note}>{kmLabel(distanceKm(position, { latitude, longitude }))}</span>;
  if (!supported) return null;
  return <button type="button" className={styles.textLink} onClick={request}>내 위치에서 거리 보기</button>;
}

/** 팀의 홈구장 정하기. 팀장·매니저가 있는 팀(여러 팀이면 지금 고른 팀)에 적용한다. */
export function HomeVenueButton({ venueId, team }: { venueId: string; team: { teamId: string; name: string } | null }) {
  const homes = useMyHomeVenues(team !== null);
  const set = useSetHomeVenue();
  const { showToast, toast } = useToast();
  if (!team || !homes.data) return null;
  const isHome = homes.data.items.find((item) => item.teamId === team.teamId)?.homeVenueId === venueId;
  return (
    <>
      <button
        type="button"
        className={extra.homeButton}
        aria-pressed={isHome}
        disabled={set.isPending}
        onClick={() => set.mutate(
          { teamId: team.teamId, venueId: isHome ? null : venueId },
          { onSuccess: () => showToast(isHome ? `${team.name}의 홈구장을 비웠어요` : `${team.name}의 홈구장으로 정했어요`), onError: (error) => showToast(extractErrorMessage(error, '홈구장을 바꾸지 못했어요.'), 'info') },
        )}
      >
        {isHome ? '우리 팀 홈구장' : '홈구장으로 정하기'}
      </button>
      {toast}
    </>
  );
}

/** 그날 날씨 한 줄. 실내 구장은 비 걱정이 없다는 안내, 위치·예보가 없거나 못 읽으면 줄을 빼 버린다. */
export function VenueWeatherLine({ venueId, date, today }: { venueId: string; date: string; today: string }) {
  const query = useRentalVenueWeather(venueId, date);
  if (!query.data) return null;
  if (query.data.indoor) return <div className={extra.weather}><b>실내 구장</b><span>비가 와도 그대로 할 수 있어요</span></div>;
  const weather = query.data.weather;
  if (!weather) return null;
  const rainy = weather.rainMm > 0;
  return (
    <div className={`${extra.weather}${rainy ? ` ${extra.rain}` : ''}`}>
      <b>{date === today ? '오늘' : dayLabel(date)} {weather.label} {weather.temperatureC}°</b>
      <span>{rainy ? `비 예상 ${weather.rainMm}mm · 이용할 수 있는지 구장에 확인해 주세요` : '비 소식은 없어요'}</span>
      {/* MET Norway 이용 조건: 출처를 화면에 밝힌다. */}
      <small className={extra.credit}>날씨 정보 MET Norway</small>
    </div>
  );
}

/** 이 구장에서 상대를 구하는 팀. 없으면 아무것도 그리지 않는다. */
export function VenueTeamMatches({ venueId }: { venueId: string }) {
  const query = useRentalVenueTeamMatches(venueId);
  const items = query.data?.items ?? [];
  if (!items.length) return null;
  return (
    <div className={styles.section}>
      <h2 className={styles.heading}>이 구장에서 상대를 구하는 팀</h2>
      <ul className={extra.matchList}>
        {items.map((item) => (
          <li key={item.id}>
            <Link href={`/team-matches/${item.id}`}>
              {item.title}
              <small>{[dayLabel(item.startsAt), item.hostTeamName].filter(Boolean).join(' · ')}</small>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 「이런 점이 좋았어요」. 후기가 없으면 어떻게 남기는지 알려 준다. */
export function VenueReviews({ reviews }: { reviews: RentalPublicVenue['reviews'] }) {
  const top = reviews.tags[0]?.count ?? 0;
  return (
    <section id="reviews" className={`${styles.section} ${styles.band}`}>
      <h2 className={styles.heading}>이런 점이 좋았어요</h2>
      {reviews.count === 0 ? (
        <p className={styles.note}>아직 후기가 없어요. 이용을 마친 예약에서 첫 후기를 남겨 보세요.</p>
      ) : (
        <>
          <div className={extra.bars}>
            {reviews.tags.map(({ tag, count }) => (
              <div key={tag} className={extra.bar}>
                <span>{tag}</span>
                <i><u style={{ width: `${(count / top) * 100}%` }} /></i>
                <b>{count}</b>
              </div>
            ))}
          </div>
          <p className={styles.note}>이용을 마친 {reviews.count}팀이 남겼어요.</p>
        </>
      )}
    </section>
  );
}

/** 주차·위치 칸에 들어가는 가까운 주차장·지하철 두 줄. */
export function VenueNearby({ station, parking }: { station: string | null; parking: string | null }) {
  return (
    <>
      {parking ? <div className={styles.kv}><span>가까운 주차장</span><span>{parking}</span></div> : null}
      {station ? <div className={styles.kv}><span>지하철</span><span>{station}</span></div> : null}
    </>
  );
}
