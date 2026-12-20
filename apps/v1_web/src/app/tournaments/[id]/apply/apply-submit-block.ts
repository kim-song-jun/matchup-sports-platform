/** Why the apply CTA is disabled, in the words shown next to the button; null when nothing user-fixable is missing. */
export function applySubmitBlockReason({
  requiredTermsAgreed,
  depositorNameMissing,
}: {
  requiredTermsAgreed: boolean;
  depositorNameMissing: boolean;
}): string | null {
  if (!requiredTermsAgreed && depositorNameMissing) return '필수 약관에 동의하고 입금자명을 적어 주세요.';
  if (!requiredTermsAgreed) return '필수 약관에 모두 동의해 주세요.';
  if (depositorNameMissing) return '입금자명을 적어 주세요.';
  return null;
}
