'use client';

import { useEffect, useState } from 'react';
import { KakaoMapPreview } from '@/components/v1-ui/kakao-map-preview';
import { detectPlaceNavPlatform, placeNavigationLinks, type PlaceNavPlatform } from '@/lib/place';
import styles from './rentals.module.css';

/** 시안의 위치 블록: 지도와 길찾기 버튼을 시트 없이 바로 늘어놓는다. 링크는 장소 카드와 같은 곳에서 온다. */
export function RentalLocation({ name, latitude, longitude, map = false }: { name: string; latitude: number | null; longitude: number | null; map?: boolean }) {
  const [platform, setPlatform] = useState<PlaceNavPlatform>('web');
  const [store, setStore] = useState<{ label: string; href: string } | null>(null);
  useEffect(() => setPlatform(detectPlaceNavPlatform()), []);

  return (
    <div className={styles.location}>
      {map && latitude !== null && longitude !== null ? <KakaoMapPreview name={name} latitude={latitude} longitude={longitude} /> : null}
      <div className={styles.navRow} role="group" aria-label="길찾기">
        {placeNavigationLinks({ name, latitude, longitude }, platform).map((link) =>
          link.onSelect ? (
            <button key={link.key} type="button" className="tm-btn tm-btn-md tm-btn-neutral" onClick={() => { setStore({ label: link.label, href: link.storeHref }); link.onSelect(); }}>{link.label}</button>
          ) : (
            <a key={link.key} className="tm-btn tm-btn-md tm-btn-neutral" href={link.href} {...(link.newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{link.label}</a>
          ),
        )}
      </div>
      {store ? <p className={styles.note}>{store.label} 앱이 열리지 않았다면 <a className={styles.textLink} href={store.href}>앱스토어에서 받기</a></p> : null}
    </div>
  );
}
