'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useV1PublicKakaoMapsKey } from '@/hooks/use-v1-api';
import { loadKakaoMapsSdk } from '@/lib/kakao-maps-sdk';
import { won } from './rental-format';
import type { RentalVenueCard } from './rental-list-model';
import styles from './rentals.module.css';

/** 구장마다 그날 가장 싼 값을 적은 핀. 좌표가 없는 구장은 지도에 못 올린다. */
export function RentalMap({ cards, hrefOf }: { cards: RentalVenueCard[]; hrefOf: (venueId: string) => string }) {
  const router = useRouter();
  const boxRef = useRef<HTMLDivElement>(null);
  const key = useV1PublicKakaoMapsKey();
  const appKey = key.data?.kakaoMapsJsKey ?? null;
  const [failed, setFailed] = useState(false);
  const pins = cards.filter((card) => card.venue.latitude !== null && card.venue.longitude !== null);
  const signature = pins.map((card) => `${card.venue.id}:${card.minAmountWon}`).join(',');

  useEffect(() => {
    if (!appKey || !boxRef.current || pins.length === 0) return;
    let cancelled = false;
    const box = boxRef.current;
    loadKakaoMapsSdk(appKey)
      .then(() => {
        if (cancelled || !window.kakao) return;
        const { maps } = window.kakao;
        const bounds = new maps.LatLngBounds();
        const map = new maps.Map(box, { center: new maps.LatLng(pins[0].venue.latitude!, pins[0].venue.longitude!), level: 5 });
        for (const card of pins) {
          const position = new maps.LatLng(card.venue.latitude!, card.venue.longitude!);
          const pin = document.createElement('button');
          pin.type = 'button';
          pin.className = styles.pin;
          pin.setAttribute('aria-label', `${card.venue.name} 보기`);
          const price = document.createElement('b');
          price.textContent = `${won(card.minAmountWon)}부터`;
          const name = document.createElement('small');
          name.textContent = card.venue.name;
          pin.append(price, name);
          pin.onclick = () => router.push(hrefOf(card.venue.id));
          new maps.CustomOverlay({ position, content: pin, yAnchor: 1, clickable: true }).setMap(map);
          bounds.extend(position);
        }
        if (pins.length > 1) map.setBounds(bounds);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      box.replaceChildren();
    };
    // 핀 목록은 signature 가 대신한다. hrefOf 는 날짜가 바뀔 때만 달라지고 그때 signature 도 다시 온다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appKey, signature]);

  if (pins.length === 0) return <p className={styles.mapNote}>지도에 표시할 수 있는 구장이 없어요. 목록으로 확인해 주세요.</p>;
  if (failed || (key.isSuccess && !appKey)) return <p className={styles.mapNote}>지도를 불러오지 못했어요. 목록으로 확인해 주세요.</p>;
  return (
    <>
      <div ref={boxRef} className={styles.map} />
      <p className={styles.note}>구장을 누르면 정보를 볼 수 있어요.</p>
    </>
  );
}
