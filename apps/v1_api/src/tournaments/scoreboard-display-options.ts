import { Transform } from 'class-transformer';
import { IsBoolean, ValidateIf } from 'class-validator';

export const SCOREBOARD_DISPLAY_OPTION_KEYS = [
  'standing',
  'fouls',
  'cards',
  'scorers',
  'clock',
] as const;

export type ScoreboardDisplayOptionKey = (typeof SCOREBOARD_DISPLAY_OPTION_KEYS)[number];
export type ScoreboardDisplayOptions = Record<ScoreboardDisplayOptionKey, boolean>;

export const DEFAULT_SCOREBOARD_DISPLAY_OPTIONS: ScoreboardDisplayOptions = {
  standing: true,
  fouls: true,
  cards: true,
  scorers: true,
  clock: true,
};

/**
 * DB JSONB(`scoreboard_display_options`) 또는 DTO 입력을 정규화한다.
 * - `null` / `undefined` / 비객체는 `null`("별도 제한 없음 — 대회 공개 범위 기본값")로 돌려준다.
 * - 객체는 5개 유효 키만 추출하고, 누락되거나 boolean 이 아닌 키는 `true` 로 채운다.
 */
export function normalizeScoreboardDisplayOptions(raw: unknown): ScoreboardDisplayOptions | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  return {
    standing: typeof record.standing === 'boolean' ? record.standing : DEFAULT_SCOREBOARD_DISPLAY_OPTIONS.standing,
    fouls: typeof record.fouls === 'boolean' ? record.fouls : DEFAULT_SCOREBOARD_DISPLAY_OPTIONS.fouls,
    cards: typeof record.cards === 'boolean' ? record.cards : DEFAULT_SCOREBOARD_DISPLAY_OPTIONS.cards,
    scorers: typeof record.scorers === 'boolean' ? record.scorers : DEFAULT_SCOREBOARD_DISPLAY_OPTIONS.scorers,
    clock: typeof record.clock === 'boolean' ? record.clock : DEFAULT_SCOREBOARD_DISPLAY_OPTIONS.clock,
  };
}

// 전역 ValidationPipe(enableImplicitConversion: true)가 'false', '0', 1 등을 boolean 으로
// 자동 변환하지 않도록 JSON 원문 값을 그대로 보존한다.
const rawJsonValue = ({ obj, key }: { obj: unknown; key: string }): unknown =>
  obj !== null && typeof obj === 'object' ? (obj as Record<string, unknown>)[key] : undefined;

export class ScoreboardDisplayOptionsDto {
  @Transform(rawJsonValue, { toClassOnly: true })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean({ message: '순위표 표시 여부는 켜짐/꺼짐으로 보내 주세요.' })
  standing?: boolean;

  @Transform(rawJsonValue, { toClassOnly: true })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean({ message: '팀 파울 표시 여부는 켜짐/꺼짐으로 보내 주세요.' })
  fouls?: boolean;

  @Transform(rawJsonValue, { toClassOnly: true })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean({ message: '카드 표시 여부는 켜짐/꺼짐으로 보내 주세요.' })
  cards?: boolean;

  @Transform(rawJsonValue, { toClassOnly: true })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean({ message: '득점자 표시 여부는 켜짐/꺼짐으로 보내 주세요.' })
  scorers?: boolean;

  @Transform(rawJsonValue, { toClassOnly: true })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean({ message: '경기 시계 표시 여부는 켜짐/꺼짐으로 보내 주세요.' })
  clock?: boolean;
}
