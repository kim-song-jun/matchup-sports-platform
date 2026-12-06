/**
 * 대진 관리 조 카드(bracket-group-*.tsx)용 입력 클래스.
 *
 * tournament-detail-shared.tsx에도 동일한 이름의 상수가 있다. 그 파일을 이 파일이
 * import하면 순환 참조가 생기므로, 입력 CSS 토큰 문자열 1개만 여기 유지한다.
 */

export const inputCls = [
  'h-[44px] px-3 text-[length:var(--font-size-input)] bg-[var(--card-surface)] border border-[var(--border)] rounded-xl text-[var(--text-strong)]',
  'placeholder:text-[var(--text-muted)]',
  'focus:outline-none focus:border-[var(--blue500)] focus:ring-2 focus:ring-[var(--blue500)]/20',
  'transition-colors disabled:opacity-50 w-full',
].join(' ');
