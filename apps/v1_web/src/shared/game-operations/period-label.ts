/**
 * 경기 시간 구간의 이름. 화면 어디서나 같은 말을 쓴다 — 정규 구간이 둘이면 "전반"·"후반"이고, 정규 구간 뒤는
 * 연장이다(단판은 "경기" 뒤가 연장 전반·후반). 정규 구간이 셋 이상인 경기(`periodCount`)와 그 밖의 구간은 번호로 부른다.
 * 연장이 한 구간뿐인 경기(`singleExtra`)는 전·후반을 가르지 않고 "연장"이다.
 */
export function periodLabel(periodNumber: number, periodCount?: number | null, singleExtra?: boolean): string {
  if (singleExtra === true && periodNumber === (periodCount ?? 2) + 1) return '연장';
  if (periodCount === 1) {
    if (periodNumber === 1) return '경기';
    if (periodNumber === 2) return '연장 전반';
    if (periodNumber === 3) return '연장 후반';
    return `${periodNumber}번째 경기 시간`;
  }
  if (periodNumber === 1) return '전반';
  if (periodNumber === 2) return '후반';
  const regularCount = periodCount ?? 2;
  if (periodNumber === 3 && regularCount < 3) return '연장 전반';
  if (periodNumber === 4 && regularCount < 3) return '연장 후반';
  return `${periodNumber}번째 경기 시간`;
}

/** 단판(정규 구간 1개) — 정규 구간은 가를 이유가 없어 시각 앞의 "전반" 같은 말머리를 뺀다. 연장 구간은 그대로 이름을 붙인다. */
export function isSinglePeriod(periodCount: number | null | undefined): boolean {
  return periodCount === 1;
}

/** "5:00" 같은 시각 앞에 붙는 말머리(끝 공백 포함). 단판의 정규 구간만 빈 문자열이다. */
export function periodPrefix(periodNumber: number, periodCount?: number | null, singleExtra?: boolean): string {
  return isSinglePeriod(periodCount) && periodNumber === 1 ? '' : `${periodLabel(periodNumber, periodCount, singleExtra)} `;
}

/** 기록에 구간을 고르는 칸이 필요한가. 단판이어도 연장 구간 행(`periodRowCount` 가 2 이상)이 있으면 필요하다. */
export function needsPeriodChoice(periodCount: number | null | undefined, periodRowCount: number): boolean {
  return !isSinglePeriod(periodCount) || periodRowCount > 1;
}

/** 지금 구간을 끝내는 버튼 문구. 단판의 유일한 정규 구간은 "정규 시간 종료"다. */
export function endPeriodLabel(periodNumber: number, periodCount?: number | null, singleExtra?: boolean): string {
  return isSinglePeriod(periodCount) && periodNumber === 1 ? '정규 시간 종료' : `${periodLabel(periodNumber, periodCount, singleExtra)} 종료`;
}

type PeriodDurationLike = ReadonlyArray<{ extraTime: boolean } | null> | null | undefined;

/** 연장이 한 구간뿐인 설정인가. */
export function isSingleExtraPeriod(periodDurations: PeriodDurationLike): boolean {
  return (periodDurations ?? []).filter((entry) => entry?.extraTime === true).length === 1;
}

/**
 * 앞 구간이 끝났고 아직 열지 않은 연장 구간의 번호. 뛰거나 쉬는 구간이 있거나, 다음 구간이 연장이 아니면 `null`.
 * 동점이어야 열 수 있는지는 호출부가 점수로 가른다.
 */
export function pendingExtraPeriodNumber(
  periods: ReadonlyArray<{ number: number; state: string }>,
  periodDurations: PeriodDurationLike,
): number | null {
  if (periods.some((period) => period.state === 'LIVE' || period.state === 'HALFTIME')) return null;
  if (!periods.some((period) => period.state === 'ENDED')) return null;
  const next = periods.filter((period) => period.state === 'SCHEDULED').sort((a, b) => a.number - b.number)[0];
  return next !== undefined && periodDurations?.[next.number - 1]?.extraTime === true ? next.number : null;
}

/**
 * 운영 상태의 피리어드 행에서 정규 피리어드 수를 센다. 연장 피리어드도 행이 되므로 길이 설정(`periodDurations`)의
 * `extraTime` 로 뺀다. 길이 설정이 없으면(레거시 `{count}` 설정) 연장 개념이 없으니 행 수가 곧 정규 수다.
 */
export function regularPeriodCountOf(
  periodRowCount: number,
  periodDurations: ReadonlyArray<{ extraTime: boolean } | null> | null | undefined,
): number | null {
  if (periodRowCount === 0) return null;
  if (!periodDurations) return periodRowCount;
  const regular = periodDurations.filter((entry) => entry === null || !entry.extraTime).length;
  return regular > 0 ? regular : null;
}
