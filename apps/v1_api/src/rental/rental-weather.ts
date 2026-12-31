import { Injectable, Logger } from '@nestjs/common';
import { KST_OFFSET_MS } from '../common/kst-datetime';

/** MET Norway(api.met.no) 시간별 예보 한 칸. 필요한 칸만 적었다. */
export type ForecastPoint = {
  time: string;
  data: {
    instant: { details: { air_temperature?: number } };
    next_1_hours?: { summary: { symbol_code: string }; details: { precipitation_amount?: number } };
    next_6_hours?: { summary: { symbol_code: string }; details: { precipitation_amount?: number } };
  };
};

export type VenueWeather = { label: string; temperatureC: number; rainMm: number };

const HOUR_MS = 3_600_000;
/** 비가 온다고 말하는 최소 강수량(mm). 이보다 적으면 소식 없음으로 본다. */
const RAIN_MM = 0.2;

/** 기호 이름(clearsky_day, lightrain …)을 한글 날씨로. 낮밤 꼬리표는 뗀다. */
export function weatherLabel(symbolCode: string): string {
  const code = symbolCode.replace(/_(day|night|polartwilight)$/, '');
  if (code.includes('thunder')) return '천둥번개';
  if (code.includes('sleet')) return '진눈깨비';
  if (code.includes('snow')) return '눈';
  if (code.includes('rain')) return '비';
  if (code === 'clearsky') return '맑음';
  if (code === 'fair') return '대체로 맑음';
  if (code === 'partlycloudy') return '구름 조금';
  if (code === 'cloudy') return '흐림';
  if (code === 'fog') return '안개';
  return '흐림';
}

/**
 * 그날 저녁 6시(KST)에 가장 가까운 예보. 오늘이고 이미 지났으면 지금에 가장 가까운 것.
 * 예보가 그 시각에서 6시간 넘게 떨어져 있으면(예보 범위 밖) null.
 */
export function pickForecast(series: readonly ForecastPoint[], dateText: string, now: Date): VenueWeather | null {
  const evening = Date.parse(`${dateText}T18:00:00+09:00`);
  if (!Number.isFinite(evening)) return null;
  const target = Math.max(evening, now.getTime());
  let best: ForecastPoint | null = null;
  for (const point of series) {
    if (!best || Math.abs(Date.parse(point.time) - target) < Math.abs(Date.parse(best.time) - target)) best = point;
  }
  if (!best || Math.abs(Date.parse(best.time) - target) > 6 * HOUR_MS) return null;
  // 정한 날 안의 예보만 쓴다. 오늘 저녁이 지났는데 내일 예보를 오늘 것처럼 보이면 안 된다.
  const kstDay = (ms: number) => new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
  if (kstDay(Date.parse(best.time)) !== dateText) return null;
  const temperature = best.data.instant.details.air_temperature;
  const next = best.data.next_1_hours ?? best.data.next_6_hours;
  if (temperature === undefined || !next) return null;
  const rainMm = best.data.next_6_hours?.details.precipitation_amount ?? next.details.precipitation_amount ?? 0;
  const rainy = rainMm >= RAIN_MM;
  return { label: rainy && weatherLabel(next.summary.symbol_code) === '맑음' ? '흐림' : weatherLabel(next.summary.symbol_code), temperatureC: Math.round(temperature), rainMm: rainy ? Math.round(rainMm * 10) / 10 : 0 };
}

const TTL_MS = 30 * 60_000;
const MAX_KEYS = 200;

/**
 * 구장 위치의 날씨. 예보는 MET Norway(무료, 출처 표기 조건) 에서 받고, 구장 좌표(공개 정보)만 보낸다.
 * 소수 둘째 자리로 묶어 30분씩 기억하므로 같은 동네 구장은 한 번만 부른다. 실패하면 null — 화면은 날씨 줄을 뺀다.
 */
@Injectable()
export class RentalWeatherService {
  private readonly logger = new Logger(RentalWeatherService.name);
  private readonly cache = new Map<string, { at: number; series: Promise<ForecastPoint[] | null> }>();

  async forDate(latitude: number, longitude: number, dateText: string, now = new Date()): Promise<VenueWeather | null> {
    const series = await this.series(latitude, longitude, now.getTime());
    return series ? pickForecast(series, dateText, now) : null;
  }

  private series(latitude: number, longitude: number, nowMs: number): Promise<ForecastPoint[] | null> {
    const key = `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
    const hit = this.cache.get(key);
    if (hit && nowMs - hit.at < TTL_MS) return hit.series;
    if (this.cache.size >= MAX_KEYS) this.cache.delete(this.cache.keys().next().value as string);
    const series = this.fetchSeries(latitude.toFixed(2), longitude.toFixed(2));
    this.cache.set(key, { at: nowMs, series });
    // 실패는 오래 기억하지 않는다.
    void series.then((result) => { if (!result) this.cache.delete(key); });
    return series;
  }

  private async fetchSeries(lat: string, lon: string): Promise<ForecastPoint[] | null> {
    try {
      const response = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat}&lon=${lon}`, {
        headers: { 'User-Agent': 'Teameet/1.0 (+https://teameet.co.kr)' },
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) throw new Error(`status ${response.status}`);
      const body = (await response.json()) as { properties?: { timeseries?: ForecastPoint[] } };
      return Array.isArray(body.properties?.timeseries) ? body.properties.timeseries : null;
    } catch (error) {
      this.logger.warn(`weather lookup failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }
}
