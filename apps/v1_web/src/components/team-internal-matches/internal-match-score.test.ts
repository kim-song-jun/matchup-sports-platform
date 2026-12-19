import { describe, expect, it } from 'vitest';
import { internalMatchScoreText } from './internal-match-score';

const match = (scores: Array<number | null>) => ({
  resultRecorded: scores[0] !== null,
  sides: scores.map((score, i) => ({ sideNumber: i + 1, name: `${i + 1}팀`, score, playerCount: 5 })),
});

describe('internalMatchScoreText', () => {
  it('결과가 없으면 "결과 미입력", 3팀 이상이면 팀별 점수를 모두 보여 준다', () => {
    expect(internalMatchScoreText(match([null, null]))).toBe('결과 미입력');
    expect(internalMatchScoreText(match([3, 2]))).toBe('1팀 3 : 2팀 2');
    expect(internalMatchScoreText(match([2, 1, 0]))).toBe('1팀 2 : 2팀 1 : 3팀 0');
  });
});
