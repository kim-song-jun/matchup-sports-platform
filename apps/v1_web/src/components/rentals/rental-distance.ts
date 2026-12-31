export interface Point { latitude: number; longitude: number }

/** 두 좌표 사이 직선거리(km). 하버사인. */
export function distanceKm(a: Point, b: Point): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/** 10km 아래는 소수 한 자리, 그 위는 정수로. */
export const kmLabel = (km: number) => (km < 10 ? `${km.toFixed(1)}km` : `${Math.round(km)}km`);
