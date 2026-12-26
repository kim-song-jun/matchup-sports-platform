import type { PrismaService } from '../prisma/prisma.service';
import { normalizeRegionName } from './region-names';

export interface CompetitionRegion {
  /** 찾은 가장 좁은 지역의 코드 — 시·군·구를 모르면 시·도 코드. */
  code: string;
  sidoName: string;
  sigunguName: string | null;
}

interface RegionSource {
  regionId: string | null;
  venueAddress: string | null;
}

/**
 * 지역표를 한 번 읽어, 행마다 `regionId` → 없으면 주소 앞부분(「경기 수원시 …」) 순으로 지역을 읽는다.
 * 주소에서는 지역표에 있는 이름만 인정한다.
 */
export async function loadCompetitionRegionResolver(prisma: Pick<PrismaService, 'v1Region'>) {
  const regions = await prisma.v1Region.findMany({
    select: { id: true, parentId: true, code: true, name: true, level: true, isActive: true },
  });
  const byId = new Map(regions.map((region) => [region.id, region]));
  const active = regions.filter((region) => region.isActive);

  const present = (region: (typeof regions)[number]): CompetitionRegion | null => {
    if (region.level === 1) return { code: region.code, sidoName: region.name, sigunguName: null };
    const parent = region.parentId === null ? undefined : byId.get(region.parentId);
    return parent ? { code: region.code, sidoName: parent.name, sigunguName: region.name } : null;
  };

  return (row: RegionSource): CompetitionRegion | null => {
    const linked = row.regionId === null ? undefined : byId.get(row.regionId);
    if (linked) return present(linked);

    const [first, second] = row.venueAddress?.trim().split(/\s+/u) ?? [];
    const sidoName = normalizeRegionName(first);
    const sido = active.find((region) => region.level === 1 && region.name === sidoName);
    if (!sido) return null;
    const sigungu = active.find((region) => region.parentId === sido.id && region.name === second);
    return present(sigungu ?? sido);
  };
}
