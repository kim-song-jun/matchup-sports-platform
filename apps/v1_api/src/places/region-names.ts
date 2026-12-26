const PROVINCE_SHORT_NAMES: Record<string, string> = {
  충청북: '충북',
  충청남: '충남',
  전라북: '전북',
  전라남: '전남',
  경상북: '경북',
  경상남: '경남',
};

// '서울특별시'·'경기도'·'경상북도' 같은 시·도 이름을 v1_regions.level=1 의 짧은 이름('서울'·'경기'·'경북')으로 맞춘다.
export function normalizeRegionName(value?: string | null) {
  if (!value) return null;
  const stem = value.trim().replace(/특별시$|광역시$|특별자치시$|특별자치도$|자치도$|도$/u, '');
  return PROVINCE_SHORT_NAMES[stem] ?? stem;
}

export function normalizeDistrictName(value?: string | null) {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const cityPart = trimmed.split(/\s+/u)[0];
  return cityPart || trimmed;
}
