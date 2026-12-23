import { IsOptional, IsString, MaxLength } from 'class-validator';
import { IsPlaceLatitude, IsPlaceLongitude, IsPlaceProvider, IsPlaceProviderId } from '../place-snapshot';

/** 일정·팀 내 경기가 받는 장소 칸. `placeName` 을 보내면 장소 전체를 바꾸고, null 이면 '장소 미정'으로 비운다. */
export class PlaceFieldsDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  placeName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  placeAddress?: string | null;

  @IsPlaceLatitude()
  placeLatitude?: number | null;

  @IsPlaceLongitude()
  placeLongitude?: number | null;

  @IsPlaceProvider()
  placeProvider?: string | null;

  @IsPlaceProviderId()
  placeProviderId?: string | null;
}
