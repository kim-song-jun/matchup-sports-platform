import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  IsPlaceLatitude,
  IsPlaceLongitude,
  IsPlaceProvider,
  IsPlaceProviderId,
  placeColumnsFromFields,
  resolvePlaceSnapshot,
  toPlaceColumns,
  toPlaceView,
} from './place-snapshot';

const picked = {
  name: ' 망원한강공원 풋살장 ',
  address: '서울 마포구 마포나루길 467',
  latitude: 37.5551,
  longitude: 126.8946,
  provider: 'kakao',
  providerPlaceId: '27355437',
};

describe('resolvePlaceSnapshot', () => {
  it('keeps a picked place whole and trims the name', () => {
    expect(resolvePlaceSnapshot(picked)).toEqual({
      name: '망원한강공원 풋살장',
      address: '서울 마포구 마포나루길 467',
      latitude: 37.5551,
      longitude: 126.8946,
      provider: 'kakao',
      providerPlaceId: '27355437',
    });
  });

  it('stores a manually typed place as name only', () => {
    expect(resolvePlaceSnapshot({ name: '동네 운동장', address: '  ' })).toEqual({
      name: '동네 운동장',
      address: null,
      latitude: null,
      longitude: null,
      provider: null,
      providerPlaceId: null,
    });
  });

  it('returns null for a blank name so the caller can apply its own default', () => {
    expect(resolvePlaceSnapshot({ name: '   ', address: ' ', latitude: null })).toBeNull();
  });

  it.each([
    ['a pin', { latitude: 37.5, longitude: 127, provider: 'kakao', providerPlaceId: '1' }],
    ['an address', { address: '서울 마포구 마포나루길 467' }],
  ])('rejects %s without a name instead of silently dropping it', (_label, rest) => {
    expect(() => resolvePlaceSnapshot({ name: '', ...rest })).toThrow(BadRequestException);
  });

  it.each([
    ['coordinates without provider', { latitude: 37.5, longitude: 127 }],
    ['provider without coordinates', { provider: 'kakao', providerPlaceId: '1' }],
    ['missing only the place id', { provider: 'kakao', latitude: 37.5, longitude: 127 }],
  ])('rejects a partial pin (%s)', (_label, partial) => {
    expect(() => resolvePlaceSnapshot({ name: '구장', ...partial })).toThrow(BadRequestException);
  });

  it('rejects an unknown provider', () => {
    expect(() => resolvePlaceSnapshot({ ...picked, provider: 'naver' })).toThrow(BadRequestException);
  });
});

describe('toPlaceColumns / toPlaceView', () => {
  it('공개 장소 이름은 배정 필드로 통일하고 주소와 좌표 스냅샷은 보존한다', () => {
    const columns = toPlaceColumns(resolvePlaceSnapshot(picked));
    expect(toPlaceView({ ...columns, field: { name: 'A필드' } })).toEqual({ ...toPlaceView(columns), name: 'A필드' });
    expect(columns.placeName).toBe(picked.name.trim());
  });
  it('round-trips a picked place through the place_* columns', () => {
    const columns = toPlaceColumns(resolvePlaceSnapshot(picked));
    expect(toPlaceView(columns)).toEqual({
      name: '망원한강공원 풋살장',
      address: '서울 마포구 마포나루길 467',
      latitude: 37.5551,
      longitude: 126.8946,
      provider: 'kakao',
      providerPlaceId: '27355437',
    });
  });

  it('clears every column when the place is removed', () => {
    expect(toPlaceColumns(null)).toEqual({
      placeName: null,
      placeAddress: null,
      placeLatitude: null,
      placeLongitude: null,
      placeProvider: null,
      placeProviderId: null,
    });
  });

  it('has no view without a name', () => {
    expect(toPlaceView(toPlaceColumns(null))).toBeNull();
  });
});

describe('place DTO decorators', () => {
  class Dto {
    @IsPlaceLatitude() lat?: number | null;
    @IsPlaceLongitude() lng?: number | null;
    @IsPlaceProvider() provider?: string | null;
    @IsPlaceProviderId() id?: string | null;
  }
  const errorsOf = (plain: object) => validateSync(plainToInstance(Dto, plain)).map((e) => e.property);

  it('accepts absent and null values', () => {
    expect(errorsOf({})).toEqual([]);
    expect(errorsOf({ lat: null, lng: null, provider: null, id: null })).toEqual([]);
  });

  it('rejects numeric strings so they never reach a Float column', () => {
    expect(errorsOf({ lat: '37.5', lng: '126.9' }).sort()).toEqual(['lat', 'lng']);
  });

  it('rejects out-of-range coordinates, unknown providers and oversized ids', () => {
    expect(errorsOf({ lat: 91, lng: 181, provider: 'naver', id: 'x'.repeat(65) }).sort()).toEqual(
      ['id', 'lat', 'lng', 'provider'],
    );
  });
});

describe('placeColumnsFromFields', () => {
  it('장소 칸을 안 보내면 건드리지 않는다', () => {
    expect(placeColumnsFromFields({})).toBeUndefined();
  });
  it('이름을 비워 보내면 전부 비운다(장소 미정)', () => {
    expect(placeColumnsFromFields({ placeName: null })).toEqual(toPlaceColumns(null));
  });
  it('직접 입력은 이름만 저장한다', () => {
    expect(placeColumnsFromFields({ placeName: ' 학교 운동장 ' })).toMatchObject({ placeName: '학교 운동장', placeProvider: null });
  });
  it('이름 없이 주소만 보내면 거절한다', () => {
    expect(() => placeColumnsFromFields({ placeAddress: '서울' })).toThrow();
  });
});
