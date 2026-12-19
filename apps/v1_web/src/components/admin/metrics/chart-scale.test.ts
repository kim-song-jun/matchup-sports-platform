import { describe, expect, it } from 'vitest';
import { dropOverlappingLabels, niceScale, pickTickIndexes, splitSegments } from './chart-scale';

describe('niceScale', () => {
  it('최대값을 덮는 깔끔한 눈금을 0 부터 만든다', () => {
    expect(niceScale(704)).toEqual({ max: 800, ticks: [0, 200, 400, 600, 800] });
    expect(niceScale(100)).toEqual({ max: 100, ticks: [0, 50, 100] });
  });

  it('작은 값(하루 신청 수 등)도 정수 눈금으로 만든다', () => {
    expect(niceScale(12)).toEqual({ max: 15, ticks: [0, 5, 10, 15] });
    expect(niceScale(21)).toEqual({ max: 30, ticks: [0, 10, 20, 30] });
  });

  it('값이 전부 0 이거나 없어도 눈금이 선다', () => {
    expect(niceScale(0).ticks).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('splitSegments', () => {
  it('기록 없음(null)에서 구간을 끊고, 0 은 값으로 이어 준다', () => {
    expect(splitSegments([1, 2, null, null, 0, 3, null, 4])).toEqual([[0, 1], [4, 5], [7]]);
  });

  it('전부 null 이면 구간이 없다', () => {
    expect(splitSegments([null, null])).toEqual([]);
  });
});

describe('pickTickIndexes', () => {
  it('칸이 적으면 전부, 많으면 처음과 끝을 포함한 균등 간격으로 고른다', () => {
    expect(pickTickIndexes(3, 5)).toEqual([0, 1, 2]);
    expect(pickTickIndexes(30, 5)).toEqual([0, 7, 15, 22, 29]);
    expect(pickTickIndexes(0, 5)).toEqual([]);
  });
});

describe('dropOverlappingLabels', () => {
  it('앞 라벨과 간격이 모자란 라벨은 밀어내지 않고 뺀다', () => {
    const kept = dropOverlappingLabels(
      [
        { id: 'a', y: 100 },
        { id: 'b', y: 108 },
        { id: 'c', y: 140 },
      ],
      16,
    );
    expect(kept.map((label) => label.id)).toEqual(['a', 'c']);
  });
});
