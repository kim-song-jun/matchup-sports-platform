'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Point } from './rental-distance';

/**
 * 내 위치. 이미 허용해 둔 브라우저에서만 조용히 읽고, 처음이면 `request()` 를 누를 때(사용자가 누른 뒤)만 허락을 묻는다.
 * 위치는 이 기기 화면에서 거리를 계산하는 데만 쓰고 서버로 보내지 않는다.
 */
export function useMyPosition() {
  const [position, setPosition] = useState<Point | null>(null);
  const supported = typeof navigator !== 'undefined' && 'geolocation' in navigator;

  const request = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (next) => setPosition({ latitude: next.coords.latitude, longitude: next.coords.longitude }),
      () => undefined,
      { enableHighAccuracy: false, maximumAge: 300_000, timeout: 8000 },
    );
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return;
    let live = true;
    navigator.permissions.query({ name: 'geolocation' }).then((status) => { if (live && status.state === 'granted') request(); }, () => undefined);
    return () => { live = false; };
  }, [request]);

  return { position, supported, request };
}
