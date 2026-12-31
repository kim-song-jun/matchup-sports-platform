/** 종목 목록의 축구 코드는 `soccer`, 경기 설정(competition config)의 코드는 `football` 이다. 둘 다 축구다. */
export function isSoccerSportCode(code: string | null | undefined): boolean {
  return code === 'soccer' || code === 'football';
}
