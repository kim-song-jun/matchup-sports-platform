import { describe, expect, it } from 'vitest';
import { distanceKm, kmLabel } from './rental-distance';

describe('구장까지 거리', () => {
  it('서울시청에서 강남역은 약 8.8km 다', () => {
    const km = distanceKm({ latitude: 37.5665, longitude: 126.978 }, { latitude: 37.4979, longitude: 127.0276 });
    expect(km).toBeGreaterThan(8.3);
    expect(km).toBeLessThan(9.3);
  });
  it('같은 자리는 0 이다', () => {
    expect(distanceKm({ latitude: 37, longitude: 127 }, { latitude: 37, longitude: 127 })).toBe(0);
  });
  it('10km 아래는 소수 한 자리로 적는다', () => {
    expect(kmLabel(2.14)).toBe('2.1km');
    expect(kmLabel(12.6)).toBe('13km');
  });
});
