import { describe, expect, it } from 'vitest';
import { applySubmitBlockReason } from './apply-submit-block';

describe('applySubmitBlockReason', () => {
  it.each([
    [{ requiredTermsAgreed: false, depositorNameMissing: true }, '필수 약관에 동의하고 입금자명을 적어 주세요.'],
    [{ requiredTermsAgreed: false, depositorNameMissing: false }, '필수 약관에 모두 동의해 주세요.'],
    [{ requiredTermsAgreed: true, depositorNameMissing: true }, '입금자명을 적어 주세요.'],
    [{ requiredTermsAgreed: true, depositorNameMissing: false }, null],
  ])('%j', (input, expected) => {
    expect(applySubmitBlockReason(input)).toBe(expected);
  });
});
