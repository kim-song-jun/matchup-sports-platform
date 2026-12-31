import { pickForecast, weatherLabel, type ForecastPoint } from './rental-weather';

const point = (time: string, temp: number, symbol: string, rainMm = 0): ForecastPoint => ({
  time,
  data: { instant: { details: { air_temperature: temp } }, next_1_hours: { summary: { symbol_code: symbol }, details: { precipitation_amount: rainMm } }, next_6_hours: { summary: { symbol_code: symbol }, details: { precipitation_amount: rainMm } } },
});
// KST 18:00 = 09:00Z
const series = [point('2027-01-01T03:00:00Z', 1.4, 'cloudy'), point('2027-01-01T09:00:00Z', -2.6, 'clearsky_night'), point('2027-01-02T09:00:00Z', 3.2, 'lightrain', 1.3)];

describe('날씨 문구', () => {
  it('기호 이름을 한글로 바꾼다', () => {
    expect(weatherLabel('clearsky_day')).toBe('맑음');
    expect(weatherLabel('partlycloudy_night')).toBe('구름 조금');
    expect(weatherLabel('lightsleetshowers_day')).toBe('진눈깨비');
    expect(weatherLabel('heavyrain')).toBe('비');
    expect(weatherLabel('rainandthunder')).toBe('천둥번개');
  });
  it('그날 저녁 6시에 가장 가까운 예보를 고른다', () => {
    expect(pickForecast(series, '2027-01-01', new Date('2026-12-31T03:00:00Z'))).toEqual({ label: '맑음', temperatureC: -3, rainMm: 0 });
  });
  it('비가 오는 날은 강수량을 싣는다', () => {
    expect(pickForecast(series, '2027-01-02', new Date('2026-12-31T03:00:00Z'))).toEqual({ label: '비', temperatureC: 3, rainMm: 1.3 });
  });
  it('예보 범위를 벗어난 날은 null 이다', () => {
    expect(pickForecast(series, '2027-01-12', new Date('2026-12-31T03:00:00Z'))).toBeNull();
  });
  it('오늘 저녁이 이미 지났으면 지금에 가장 가까운 예보를 쓴다', () => {
    const late = [...series, point('2027-01-01T14:00:00Z', -5.4, 'fair_night')];
    expect(pickForecast(late, '2027-01-01', new Date('2027-01-01T14:10:00Z'))).toEqual({ label: '대체로 맑음', temperatureC: -5, rainMm: 0 });
  });
  it('가까운 예보가 다른 날 것이면 쓰지 않는다', () => {
    expect(pickForecast([point('2027-01-02T00:00:00Z', 1, 'cloudy')], '2027-01-01', new Date('2027-01-01T14:00:00Z'))).toBeNull();
  });
});
