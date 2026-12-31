import { Injectable, Logger } from '@nestjs/common';
import { IntegrationSettingsService } from '../integrations/integration-settings.service';
import { walkMinutes } from './rental-rules';

const KAKAO_CATEGORY_URL = 'https://dapi.kakao.com/v2/local/search/category.json';

export type NearbyPlaces = { station: string | null; parking: string | null };

/** 구장 좌표 가까이의 지하철역(SW8)과 주차장(PK6). 어드민이 장소를 고르면 등록 화면의 두 칸을 채워 주는 데 쓴다. */
@Injectable()
export class RentalNearbyService {
  private readonly logger = new Logger(RentalNearbyService.name);

  constructor(private readonly integrationSettings: IntegrationSettingsService) {}

  async around(latitude: number, longitude: number): Promise<NearbyPlaces> {
    const key = await this.integrationSettings.getKakaoRestApiKey();
    if (!key) return { station: null, parking: null };
    const [station, parking] = await Promise.all([this.nearest(key, 'SW8', 2000, latitude, longitude), this.nearest(key, 'PK6', 1000, latitude, longitude)]);
    return { station, parking };
  }

  private async nearest(key: string, group: 'SW8' | 'PK6', radius: number, latitude: number, longitude: number): Promise<string | null> {
    try {
      const url = `${KAKAO_CATEGORY_URL}?category_group_code=${group}&x=${longitude}&y=${latitude}&radius=${radius}&sort=distance&size=1`;
      const response = await fetch(url, { headers: { Authorization: `KakaoAK ${key}` }, signal: AbortSignal.timeout(4000) });
      if (!response.ok) throw new Error(`status ${response.status}`);
      const body = (await response.json()) as { documents?: { place_name?: string; distance?: string }[] };
      const doc = body.documents?.[0];
      const meters = Number(doc?.distance);
      return doc?.place_name && Number.isFinite(meters) ? `${doc.place_name} · 걸어서 ${walkMinutes(meters)}분` : null;
    } catch (error) {
      this.logger.warn(`nearby ${group} lookup failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }
}
