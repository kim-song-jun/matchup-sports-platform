/** 선 차트의 계산 규칙(눈금·끊김·라벨 겹침). 그림과 분리해 숫자 계약만 시험한다. */

export interface NiceScale {
  max: number;
  ticks: number[];
}

/** 0 에서 시작하는 깔끔한 눈금. 값이 전부 0 이어도 눈금이 서도록 최소 4 칸을 준다. */
export function niceScale(maxValue: number, targetIntervals = 4): NiceScale {
  if (!(maxValue > 0)) return { max: targetIntervals, ticks: Array.from({ length: targetIntervals + 1 }, (_, i) => i) };
  const rawStep = maxValue / targetIntervals;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const residual = rawStep / magnitude;
  const step = (residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 5 ? 5 : 10) * magnitude;
  const intervals = Math.ceil(maxValue / step);
  return { max: intervals * step, ticks: Array.from({ length: intervals + 1 }, (_, i) => i * step) };
}

/**
 * 값이 있는 칸끼리 이어 붙인 구간 목록. 기록 없음(null)에서 선을 끊는다 — 이어 그리면 없는 날을
 * 보간해 지어내고, 0 으로 그리면 "그날 0명"이라는 거짓이 된다.
 */
export function splitSegments(values: ReadonlyArray<number | null>): number[][] {
  const segments: number[][] = [];
  let current: number[] = [];
  values.forEach((value, index) => {
    if (value === null) {
      if (current.length) segments.push(current);
      current = [];
    } else {
      current.push(index);
    }
  });
  if (current.length) segments.push(current);
  return segments;
}

/** x 축 눈금으로 쓸 칸 번호. 처음과 끝을 포함하고 같은 간격에 가깝게 고른다. */
export function pickTickIndexes(count: number, wanted: number): number[] {
  if (count <= 0) return [];
  if (count <= wanted) return Array.from({ length: count }, (_, i) => i);
  const picked = new Set<number>();
  for (let i = 0; i < wanted; i += 1) picked.add(Math.round((i * (count - 1)) / (wanted - 1)));
  return [...picked].sort((a, b) => a - b);
}

/**
 * 끝 라벨 겹침 정리. 라벨을 세로로 밀어 선에서 떼어 놓지 않고, 앞 라벨과 `minGap` 안에 들어온 것은
 * 뺀다(값은 툴팁과 표 보기가 그대로 갖고 있다).
 */
export function dropOverlappingLabels<T extends { y: number }>(labels: readonly T[], minGap: number): T[] {
  const kept: T[] = [];
  for (const label of [...labels].sort((a, b) => a.y - b.y)) {
    const previous = kept[kept.length - 1];
    if (!previous || label.y - previous.y >= minGap) kept.push(label);
  }
  return kept;
}
