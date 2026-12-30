/** v1_regions.level=1 의 짧은 이름 → 검색어·주소·Kakao 응답에 나오는 다른 이름. 「광주시」는 경기 광주시와 겹쳐 넣지 않는다. */
const PROVINCE_ALIASES: Record<string, readonly string[]> = {
  서울: ['서울특별시', '서울시'],
  부산: ['부산광역시', '부산시'],
  대구: ['대구광역시', '대구시'],
  인천: ['인천광역시', '인천시'],
  광주: ['광주광역시'],
  대전: ['대전광역시', '대전시'],
  울산: ['울산광역시', '울산시'],
  세종: ['세종특별자치시', '세종시'],
  경기: ['경기도'],
  강원: ['강원특별자치도', '강원도'],
  충북: ['충청북도', '충북도'],
  충남: ['충청남도', '충남도'],
  전북: ['전북특별자치도', '전라북도', '전북도'],
  전남: ['전라남도', '전남도'],
  경북: ['경상북도', '경북도'],
  경남: ['경상남도', '경남도'],
  제주: ['제주특별자치도', '제주도'],
};

/** 시·도 짧은 이름 17개. */
export const PROVINCE_NAMES = Object.keys(PROVINCE_ALIASES);

/** 짧은 이름으로 부른 시·도의 모든 표기(짧은 이름 포함). */
export const provinceNameForms = (short: string): string[] => [short, ...(PROVINCE_ALIASES[short] ?? [])];

const SHORT_NAME_BY_ALIAS = new Map(
  Object.entries(PROVINCE_ALIASES).flatMap(([short, aliases]) => aliases.map((alias) => [alias, short] as const)),
);

/** `value` 가 시·도의 다른 이름이면 짧은 이름과 그 시·도의 모든 표기를 준다. 짧은 이름 자체는 null. */
export function findProvinceByAlias(value: string) {
  const short = SHORT_NAME_BY_ALIAS.get(value);
  return short === undefined ? null : { short, forms: [short, ...PROVINCE_ALIASES[short]] };
}

export function normalizeRegionName(value?: string | null) {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return SHORT_NAME_BY_ALIAS.get(trimmed) ?? trimmed;
}

export function normalizeDistrictName(value?: string | null) {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const cityPart = trimmed.split(/\s+/u)[0];
  return cityPart || trimmed;
}
