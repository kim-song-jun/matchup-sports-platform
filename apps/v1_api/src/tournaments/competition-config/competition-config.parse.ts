import type { Prisma } from '@prisma/client';
import type { CompetitionConfig } from './competition-config.types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads `lineup.positions`/`lineup.formations` back out of a stored
 * CompetitionConfig JSON blob for GET responses (T1-5). New rows are already
 * shape-validated at write time by `validateCompetitionConfig`, but this
 * reader stays tolerant of legacy config rows written before T1-5 added
 * positions/formations to the schema — such rows resolve to empty arrays
 * instead of throwing, which the frontend already treats as "no preset
 * catalog, 자유 배치 only" (formation-slots.ts, D-17) rather than a hard error.
 */
export function parseLineupCatalog(
  value: Prisma.JsonValue | null | undefined,
): Pick<CompetitionConfig['lineup'], 'positions' | 'formations'> {
  const lineup = isRecord(value) ? value : {};

  const rawPositions = Array.isArray(lineup.positions) ? lineup.positions : [];
  const positions = rawPositions.filter(
    (position): position is CompetitionConfig['lineup']['positions'][number] =>
      isRecord(position) &&
      typeof position.code === 'string' &&
      typeof position.label === 'string' &&
      typeof position.short === 'string',
  );

  const rawFormations = Array.isArray(lineup.formations) ? lineup.formations : [];
  const formations = rawFormations
    .filter(
      (formation): formation is CompetitionConfig['lineup']['formations'][number] =>
        isRecord(formation) &&
        typeof formation.code === 'string' &&
        typeof formation.label === 'string' &&
        Number.isInteger(formation.outfield) &&
        Array.isArray(formation.slots),
    )
    // Copilot review finding (PR #277): a legacy row could have `slots` be an
    // array without each element actually being `{ position, x, y }` — the
    // frontend's buildFormationPresets() reads slot.position/x/y unguarded,
    // so a malformed element would throw at render time instead of just
    // being dropped here. Validate every slot's shape, not only that the
    // container is an array.
    .filter((formation) =>
      formation.slots.every(
        (slot) =>
          isRecord(slot) &&
          typeof slot.position === 'string' &&
          typeof slot.x === 'number' &&
          typeof slot.y === 'number',
      ),
    );

  return { positions, formations };
}

/**
 * Reads `lineup.{minPlayers,maxPlayers,substitutions,maxSubstitutions}` back out of a
 * stored CompetitionConfig JSON blob for lineup-size validation. Shared by every write
 * path that must enforce the roster cap so the cap has exactly one parser — before this
 * was extracted, `team-match-lineup.service.ts` carried a private copy.
 * Same tolerant-defaults contract as `parseLineupCatalog` above: a malformed/legacy value
 * degrades to safe fallbacks (minPlayers 1, maxPlayers 11, substitutions 'limited',
 * maxSubstitutions null) instead of throwing — this is a read-path helper, not the
 * write-time validator (`validateCompetitionConfig` owns rejecting bad writes).
 */
export function parseLineupLimits(
  value: Prisma.JsonValue | null | undefined,
): Pick<CompetitionConfig['lineup'], 'minPlayers' | 'maxPlayers' | 'substitutions' | 'maxSubstitutions' | 'maxSubstitutionWindows' | 'halftimeSubstitutionFree'> {
  const lineup = isRecord(value) ? value : {};
  const minPlayers = typeof lineup.minPlayers === 'number' ? lineup.minPlayers : 1;
  const maxPlayers = typeof lineup.maxPlayers === 'number' ? lineup.maxPlayers : 11;
  const substitutions = lineup.substitutions === 'rolling' ? 'rolling' : 'limited';
  const maxSubstitutions = typeof lineup.maxSubstitutions === 'number' ? lineup.maxSubstitutions : null;
  return {
    minPlayers, maxPlayers, substitutions, maxSubstitutions,
    ...(typeof lineup.maxSubstitutionWindows === 'number' ? { maxSubstitutionWindows: lineup.maxSubstitutionWindows } : {}),
    ...(lineup.halftimeSubstitutionFree === true ? { halftimeSubstitutionFree: true as const } : {}),
  };
}

/**
 * The `lineupConfig` payload that lineup GET responses carry: the sport's position/formation
 * catalog **plus this tournament's configured squad size** (`lineup.{minPlayers,maxPlayers}`,
 * the "출전 인원" the admin picked — not `V1Tournament.minPlayers/maxPlayers`, which is the
 * registration roster size; `lineup-size.ts` documents that distinction).
 *
 * The frontend previously received only the catalog, so it had to infer which formations fit
 * by counting `starters − 골키퍼로 지정된 선수`. That count moves the moment a manager taps GK,
 * which swapped the whole preset list mid-edit (a 5-a-side squad with no GK assigned yet was
 * offered 6-a-side presets). Sending the configured size lets the screen tell the manager how
 * many players the competition actually expects instead of guessing from the current draft.
 *
 * Both lineup read paths (`games.service.ts`, `team-match-lineup.service.ts`) must use this
 * single helper — before it existed each one composed its own `lineupConfig` object and only
 * one of them would have gained the new field.
 */
export function parseLineupConfigForResponse(
  value: Prisma.JsonValue | null | undefined,
): Pick<CompetitionConfig['lineup'], 'positions' | 'formations' | 'minPlayers' | 'maxPlayers'> {
  const { minPlayers, maxPlayers } = parseLineupLimits(value);
  return { ...parseLineupCatalog(value), minPlayers, maxPlayers };
}

/**
 * Reads each period's `{durationMinutes, extraTime}` back out of a stored
 * CompetitionConfig JSON blob's `periods` column. Added for the alpha
 * "452′" clock-overrun incident (2026-08): `clockMs` has no upper-bound
 * validation anywhere on the write path (see `game-invariants.ts`'s comment
 * on `validateEventShape` and this repo's decision NOT to hard-reject a
 * suspiciously large clock -- an operator who is offline/behind must still
 * be able to record what happened). Instead, the operator console uses this
 * parsed duration to ask the operator to *confirm* a clock that runs far
 * past its period's configured length before it submits the event.
 *
 * Index `i` in the returned array corresponds to runtime period number
 * `i + 1` (`V1GamePeriod.number`) -- `advancePeriod()` (games.service.ts)
 * always walks `V1GamePeriod` rows in the same order this config's
 * `periods` array was written in at game creation, so array-index
 * alignment is safe (the same assumption this repo's operator console
 * `period-label.ts` already relies on: period 1 = the config's first
 * entry).
 *
 * Tolerant like `parseLineupCatalog`/`parseLineupLimits` above, but the
 * failure mode is `null` (rather than a numeric fallback) because a made-up
 * duration would drive a real UX decision (whether to interrupt an operator
 * with a confirmation) -- guessing wrong is worse than not warning at all.
 * A legacy config row can store `periods` as `{ count: N }` instead of an
 * array (`computePeriodCount` in `games.service.ts` handles that same
 * legacy shape); that shape carries no per-period duration, so this returns
 * `null` wholesale rather than guessing. A malformed individual entry
 * (missing/non-positive `durationMinutes`) degrades to `null` for just that
 * entry instead of invalidating the whole array, since one bad period
 * shouldn't silently disable the warning for every other period.
 */
export function parsePeriodDurations(
  value: Prisma.JsonValue | null | undefined,
): ReadonlyArray<{ durationMinutes: number; extraTime: boolean } | null> | null {
  if (!Array.isArray(value)) return null;
  return value.map((raw) => {
    if (!isRecord(raw)) return null;
    const durationMinutes = raw.durationMinutes;
    if (typeof durationMinutes !== 'number' || !Number.isFinite(durationMinutes) || durationMinutes <= 0) {
      return null;
    }
    return { durationMinutes, extraTime: raw.extraTime === true };
  });
}

/**
 * 정규 시간(분) — 연장(extraTime)을 뺀 피리어드 길이의 합. 경기 종료 시각을 따로 받지 않았을 때
 * "시작 + 피리어드 합계"(전·후반이든 단판이든)로 채우는 기준이다. 길이를 모르는 피리어드가 하나라도 있으면(레거시 `{count}`
 * 모양, 손상된 항목) null — 종료 시각을 지어내지 않는다.
 */
export function regulationMinutes(value: Prisma.JsonValue | null | undefined): number | null {
  const periods = parsePeriodDurations(value);
  if (periods === null || periods.length === 0 || periods.some((period) => period === null)) return null;
  const total = periods.reduce((sum, period) => sum + (period!.extraTime ? 0 : period!.durationMinutes), 0);
  return total > 0 ? total : null;
}

/**
 * 승부차기 종료 판정 정책을 `result` 컬럼에서 **관용적으로** 읽는다.
 *
 * 왜 프리셋이 아니라 여기서 기본값을 주는가: canonical 프리셋
 * (`competition-config.presets.ts`)의 `result`를 건드리면 canonical row 2개의
 * `contentHash`가 바뀌어 백필 CLI가 `COMPETITION_CONFIG_SEED_DRIFT`(competition-config-
 * backfill.ts)로 실패하고, 이미 참조 중인 버전 row는 `COMPETITION_CONFIG_VERSION_IN_USE`
 * 트리거에 막혀 UPDATE 자체가 거부된다 — alpha·prod 양쪽에 운영 데이터 마이그레이션이
 * 필요해진다는 뜻이다. 기존 대회 row는 **전부** 이 키가 없으므로, 읽는 쪽이 기본값을
 * 주면 프리셋·저장 데이터를 하나도 건드리지 않고 정책이 선다.
 *
 * 기본값은 `earlyStop: true`다. 기본 3킥 구간에서 남은 킥을 모두 성공해도 따라잡을 수
 * 없으면 양 팀의 킥 수가 달라도 그 자리에서 종료한다.
 *
 * `parseLineupLimits`와 같은 관용 리더다 — throw하지 않고 필드 단위로 기본값에 떨어진다.
 * 다만 boolean은 **엄격 비교**한다: 문자열 `'false'`나 숫자 `0`을 false로 읽어 주면 오타
 * 하나가 조용히 정책을 뒤집어, 아직 결판나지 않은 승부차기를 종료할 수 있게 만든다
 * (이 파서가 고치려는 결함과 정확히 같은 부류다).
 */
export function parseResultPolicy(
  value: Prisma.JsonValue | null | undefined,
): { earlyStop: boolean; initialKicks: number } {
  const result = isRecord(value) ? value : {};
  const penaltyShootout = isRecord(result.penaltyShootout) ? result.penaltyShootout : {};
  const kicks = penaltyShootout.initialKicks;
  return {
    earlyStop: penaltyShootout.earlyStop !== false,
    initialKicks: typeof kicks === 'number' && Number.isInteger(kicks) && kicks >= 1 && kicks <= 11 ? kicks : DEFAULT_SHOOTOUT_KICKS,
  };
}

/** 승부차기 인원 기본값. 설정에 없는 기존 대회·리그는 모두 이 값이다. */
export const DEFAULT_SHOOTOUT_KICKS = 3;

/** 리그 「승부 가리기」 설정. 키가 없으면 꺼짐(승 2·패 1). */
export function parseDrawDecider(
  value: Prisma.JsonValue | null | undefined,
): NonNullable<CompetitionConfig['result']['drawDecider']> {
  const decider = isRecord(value) && isRecord(value.drawDecider) ? value.drawDecider : {};
  return { enabled: decider.enabled === true, shootoutWinPoints: decider.shootoutWinPoints === 3 ? 3 : 2 };
}

/**
 * 정규 피리어드 수 — 연장(extraTime)을 뺀 개수. `V1GamePeriod` 행은 연장 피리어드까지 만들어지므로
 * 행 수가 아니라 경기 설정 스냅샷의 `periods` 에서 센다. 레거시 `{ count: N }` 는 N, 읽을 수 없으면 null.
 */
export function regularPeriodCount(value: Prisma.JsonValue | null | undefined): number | null {
  if (Array.isArray(value)) {
    const regular = value.filter((raw) => isRecord(raw) && raw.extraTime !== true).length;
    return regular > 0 ? regular : null;
  }
  if (isRecord(value)) {
    const count = value.count;
    return typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : null;
  }
  return null;
}

/**
 * 정규 피리어드별 길이(분) — 연장(extraTime)을 뺀 것만 설정 순서대로. 공개 화면의 "단판 20분"·"전·후반 15분" 표기용이다.
 *
 * `regularPeriodCount` 와 같은 기준으로 정규 피리어드를 센다(배열의 레코드 중 `extraTime !== true`) — 그래서 값이 있으면
 * 길이는 항상 정규 피리어드 수와 같다. 길이를 읽을 수 없는 정규 피리어드가 하나라도 있으면(양수가 아닌 값·누락) 일부만
 * 내보내 "전반 10분" 같은 틀린 말을 만들지 않도록 통째로 null 이다. 레거시 `{ count: N }` 모양도 길이가 없어 null,
 * 정규 피리어드가 없어도 null — 화면은 그때 경기 방식 줄을 그리지 않는다.
 */
export function regularPeriodMinutes(value: Prisma.JsonValue | null | undefined): number[] | null {
  if (!Array.isArray(value)) return null;
  const minutes: number[] = [];
  for (const raw of value) {
    if (!isRecord(raw) || raw.extraTime === true) continue;
    const durationMinutes = raw.durationMinutes;
    if (typeof durationMinutes !== 'number' || !Number.isFinite(durationMinutes) || durationMinutes <= 0) return null;
    minutes.push(durationMinutes);
  }
  return minutes.length > 0 ? minutes : null;
}

/** 연장 구간별 길이(분). 연장이 없거나 읽을 수 없으면 빈 배열이다. */
export function extraPeriodMinutes(value: Prisma.JsonValue | null | undefined): number[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) =>
    isRecord(raw) && raw.extraTime === true && typeof raw.durationMinutes === 'number' && raw.durationMinutes > 0
      ? [raw.durationMinutes]
      : [],
  );
}
