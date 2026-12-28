import { describe, expect, it } from 'vitest';
import { listBrowsePatch, readListBrowse } from './browse-params';

const read = (query: string) => readListBrowse(new URLSearchParams(query));

describe('목록의 날짜·조건 URL', () => {
  it('날짜 모양이 아니면 버리고, 시간 조건은 날짜가 있을 때만 읽는다', () => {
    expect(read('date=2026-12-30&fromHour=20&fixed=1')).toEqual({ date: '2026-12-30', explicitDate: '2026-12-30', appliedDefault: undefined, fromHour: 20, fixedOnly: true });
    expect(read('date=tomorrow&fromHour=20')).toEqual({ date: null, explicitDate: null, appliedDefault: undefined, fromHour: null, fixedOnly: false });
    expect(read('date=2026-12-30&fromHour=99').fromHour).toBeNull();
  });

  it('날짜 없이 시간을 고르면 오늘을 함께 싣고, 이미 고른 날짜는 그대로 둔다', () => {
    expect(listBrowsePatch({ fromHour: 18 }, '2026-12-28', null)).toEqual({ fromHour: '18', date: '2026-12-28' });
    expect(listBrowsePatch({ fromHour: 18 }, '2026-12-28', '2026-12-30')).toEqual({ fromHour: '18' });
  });

  it('날짜가 없으면 기본 날짜를 쓰고, date=all 이면 쓰지 않는다', () => {
    const at = (query: string) => readListBrowse(new URLSearchParams(query), '2026-12-28');
    expect(at('')).toMatchObject({ date: '2026-12-28', explicitDate: null, appliedDefault: '2026-12-28' });
    expect(at('date=2026-12-30')).toMatchObject({ date: '2026-12-30', appliedDefault: undefined });
    expect(at('date=all')).toMatchObject({ date: null, appliedDefault: undefined });
  });

  it('조건을 풀면 파라미터를 지우고, 지역은 전체(all)로 남긴다', () => {
    expect(listBrowsePatch({ regionId: '', womenOnly: false, fixedOnly: false, fromHour: null }, '2026-12-28', null))
      .toEqual({ regionId: 'all', genderRule: null, fixed: null, fromHour: null });
  });
});
