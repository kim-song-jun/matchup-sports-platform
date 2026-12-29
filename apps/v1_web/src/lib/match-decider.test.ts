import { describe, expect, it } from 'vitest';
import { deciderError, deciderFlowText, deciderFormOf, deciderPayloadOf, deciderSummaryText } from './match-decider';

describe('match-decider', () => {
  it('설정이 없으면 연장 없이 승부차기 3명, 무승부 그대로다', () => {
    const form = deciderFormOf();
    expect(deciderPayloadOf(form, false)).toEqual({ extraTimeMinutes: [], shootoutKicks: 3 });
    expect(deciderPayloadOf(form, true)).toEqual({
      extraTimeMinutes: [], shootoutKicks: 3, decideDraws: false, shootoutWinPoints: 2,
    });
  });

  it('무승부를 그대로 두는 리그는 연장을 골라 뒀어도 보내지 않는다', () => {
    const form = { ...deciderFormOf(), extraEnabled: true };
    expect(deciderPayloadOf(form, true).extraTimeMinutes).toEqual([]);
    expect(deciderPayloadOf({ ...form, decideDraws: true }, true).extraTimeMinutes).toEqual([5, 5]);
  });

  it('승부차기 인원은 1~11 정수만, 연장 시간은 1분 이상만 저장한다', () => {
    const form = deciderFormOf();
    expect(deciderError({ ...form, shootoutKicks: '0' }, false)?.field).toBe('kicks');
    expect(deciderError({ ...form, shootoutKicks: '12' }, false)?.field).toBe('kicks');
    expect(deciderError({ ...form, shootoutKicks: '11' }, false)).toBeNull();
    expect(deciderError({ ...form, extraEnabled: true, extraMinutes: ['0'] }, false)?.field).toBe('minutes');
    expect(deciderError({ ...form, shootoutKicks: '' }, true)).toBeNull();
  });

  it('흐름 문구와 요약', () => {
    const decider = { extraTimeMinutes: [5, 5], shootoutKicks: 5 };
    expect(deciderFlowText(decider)).toBe('동점이면 연장 전·후반 5분 → 그래도 동점이면 승부차기 5명씩 → 갈릴 때까지 1명씩');
    expect(deciderSummaryText(decider, false)).toBe('연장 전·후반 5분 · 승부차기 5명');
    expect(deciderSummaryText({ extraTimeMinutes: [10], shootoutKicks: 3, decideDraws: true, shootoutWinPoints: 2 }, true))
      .toBe('연장 10분 · 승부차기 3명 · 승부차기 승점 승 2 · 패 1');
    expect(deciderSummaryText({ extraTimeMinutes: [], shootoutKicks: 3, decideDraws: false }, true)).toBe('무승부 그대로');
  });
});
