import { loadCompetitionRegionResolver } from './competition-region';
import { normalizeRegionName } from './region-names';

const region = (id: string, name: string, parentId: string | null = null, isActive = true) => ({
  id, parentId, name, code: id, level: parentId === null ? 1 : 2, isActive,
});
const regions = [
  region('seoul', '서울'), region('incheon', '인천'), region('gwangju', '광주'),
  region('gyeonggi', '경기'), region('gyeongbuk', '경북'), region('gangwon', '강원'),
  region('gyeonggi-suwon', '수원시', 'gyeonggi'), region('gyeonggi-gwangju', '광주시', 'gyeonggi'),
  region('gyeongbuk-gumi', '구미시', 'gyeongbuk'), region('gangwon-gangneung', '강릉시', 'gangwon'),
  region('incheon-ganghwa', '강화군', 'incheon'), region('gwangju-buk', '북구', 'gwangju'),
  region('seoul-nowon', '노원구', 'seoul'), region('incheon-old', '폐지구', 'incheon', false),
];

describe('competition region', () => {
  const findMany = jest.fn().mockResolvedValue(regions);
  const load = () => loadCompetitionRegionResolver({ v1Region: { findMany } } as never);
  const fromAddress = async (venueAddress: string | null) => (await load())({ regionId: null, venueAddress });

  it.each([
    ['경기 수원시 권선구 온정로 45', '경기', '수원시', 'gyeonggi-suwon'],
    ['경기 광주시 초월읍 1', '경기', '광주시', 'gyeonggi-gwangju'],
    ['광주 북구 첨단로 1', '광주', '북구', 'gwangju-buk'],
    ['광주광역시 북구 첨단로 1', '광주', '북구', 'gwangju-buk'],
    ['경상북도 구미시 송정동 1', '경북', '구미시', 'gyeongbuk-gumi'],
    ['강원특별자치도 강릉시 교동 1', '강원', '강릉시', 'gangwon-gangneung'],
    ['  서울 노원구  동일로 1', '서울', '노원구', 'seoul-nowon'],
  ])('reads %s', async (address, sidoName, sigunguName, code) => {
    expect(await fromAddress(address)).toEqual({ code, sidoName, sigunguName });
  });

  it.each(['인천 서해구 청라대로 1', '인천 폐지구 1', '인천'])('keeps only the province for %s', async (address) => {
    expect(await fromAddress(address)).toEqual({ code: 'incheon', sidoName: '인천', sigunguName: null });
  });

  it.each([null, '', '광주시 초월읍 1', '수원시 권선구 1', '한강 둔치'])('reads nothing from %j', async (address) => {
    expect(await fromAddress(address)).toBeNull();
  });

  it('prefers the linked region over the address', async () => {
    const regionOf = await load();
    expect(regionOf({ regionId: 'gyeonggi-gwangju', venueAddress: '서울 노원구 1' }))
      .toEqual({ code: 'gyeonggi-gwangju', sidoName: '경기', sigunguName: '광주시' });
    expect(regionOf({ regionId: 'gwangju', venueAddress: null }))
      .toEqual({ code: 'gwangju', sidoName: '광주', sigunguName: null });
  });

  it('reads the region table once however many rows are resolved', async () => {
    findMany.mockClear();
    const regionOf = await load();
    for (let i = 0; i < 20; i += 1) regionOf({ regionId: null, venueAddress: '경기 수원시 1' });
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it.each([['충청남도', '충남'], ['전라남도', '전남'], ['전북특별자치도', '전북'], ['경상남도', '경남']])(
    'shortens %s to %s', (raw, short) => expect(normalizeRegionName(raw)).toBe(short));
});
