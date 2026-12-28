import { describe, it, expect } from 'vitest';
import { applyLabel, getMatchCreateViewModel } from './matches.view-model';

describe('match create defaults', () => {
  it('does not prefill a mock image before the user uploads one', () => {
    expect(getMatchCreateViewModel('info').draft.image).toBe('');
  });
});

/**
 * 회귀 가드: 백엔드 getReasonMessage('OK')가 '신청할 수 있습니다.'(합니다체)에서
 * '신청할 수 있어요.'(해요체)로 바뀌어도 CTA 라벨이 깨지지 않아야 한다.
 * 과거엔 message 문자열을 OK sentinel과 비교해 거르다가 카피 변경 시 OK 메시지가
 * 그대로 라벨로 노출됐다 → eligible 불리언을 단일 진실원천으로 판단하도록 수정(Copilot).
 */
describe('applyLabel — 참가 CTA 라벨 계약', () => {
  it('eligible=true면 message 문자열과 무관하게 항상 "용병 신청하기"', () => {
    expect(applyLabel('guest', 'recruiting', true, '신청할 수 있어요.')).toBe('용병 신청하기');
    expect(applyLabel('guest', 'recruiting', true, '신청할 수 있습니다.')).toBe('용병 신청하기');
    expect(applyLabel('none', 'recruiting', true, undefined)).toBe('용병 신청하기');
  });

  it('eligible=false면 백엔드 차단 사유 메시지를 그대로 노출', () => {
    expect(applyLabel('guest', 'recruiting', false, '신청 마감된 매치예요.')).toBe('신청 마감된 매치예요.');
    expect(applyLabel('none', 'recruiting', false, '정원이 가득 찼어요.')).toBe('정원이 가득 찼어요.');
  });

  it('eligible=false인데 메시지가 없으면 "용병 신청하기"으로 fallback', () => {
    expect(applyLabel('guest', 'recruiting', false, undefined)).toBe('용병 신청하기');
  });

  it('호스트가 거절한 신청자만 "다시 신청하기" — 철회·만료·승인 취소 신청자의 버튼은 그대로 "용병 신청하기"', () => {
    expect(applyLabel('rejected', 'recruiting', true, '신청할 수 있어요.')).toBe('다시 신청하기');
    // 자격 확인이 끝나기 전에도 같은 말이라 버튼 글자가 바뀌어 보이지 않는다.
    expect(applyLabel('rejected', 'recruiting', undefined, undefined)).toBe('다시 신청하기');
    for (const state of ['withdrawn', 'expired', 'cancelled_by_host', 'none'] as const) {
      expect(applyLabel(state, 'recruiting', true, '신청할 수 있어요.')).toBe('용병 신청하기');
    }
  });

  it('거절된 신청자도 신청할 수 없는 매치면 차단 사유·마감 문구가 먼저다', () => {
    expect(applyLabel('rejected', 'recruiting', false, '정원이 가득 찼어요.')).toBe('정원이 가득 찼어요.');
    expect(applyLabel('rejected', 'closed', true)).toBe('신청 마감');
    expect(applyLabel('rejected', 'full', true)).toBe('신청 불가');
  });

  /**
   * [P2] status==='closed'(마감 시각이 지남)만 본문 상태 카드와 같은 말 '신청 마감'으로
   * 통일한다 — 카드 제목("신청이 마감됐어요")과 버튼이 다른 단어를 쓰면 어휘가 갈린다.
   * 정원 마감(full)·취소·완료·만료는 이유가 다르므로 기존 '신청 불가'를 그대로 유지한다.
   */
  it('마감 시각이 지난 status(closed)는 본문 상태 카드와 같은 말 "신청 마감"', () => {
    expect(applyLabel('guest', 'closed', true, '신청할 수 있어요.')).toBe('신청 마감');
  });

  it('마감 시각 외 종료 계열 status(cancelled/completed/expired/full)는 eligible과 무관하게 "신청 불가"', () => {
    for (const s of ['cancelled', 'completed', 'expired', 'full'] as const) {
      expect(applyLabel('guest', s, true, '신청할 수 있어요.')).toBe('신청 불가');
    }
  });

  it('viewerState 우선순위(host/requested/approved·participant)가 status·eligible보다 우선', () => {
    expect(applyLabel('host', 'recruiting', true)).toBe('매치 관리');
    expect(applyLabel('requested', 'recruiting', false)).toBe('신청 취소');
    expect(applyLabel('approved', 'recruiting', false)).toBe('승인 완료');
    expect(applyLabel('participant', 'recruiting', false)).toBe('승인 완료');
  });
});
