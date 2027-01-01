/**
 * 어드민 입력 폼 공용 클래스 (Level 2 Quiet Grid).
 *
 * - 모바일에서는 iOS Safari 자동 확대 방지를 위해 `var(--font-size-input)`(16px)을 유지한다.
 * - 데스크탑(`md:`)에서는 `var(--admin-field-h,36px)` · `var(--font-size-label)`(13px)으로
 *   `AdminSelect`·`AdminButton`과 동일한 밀도·높이를 맞춘다.
 */
export const ADMIN_INPUT_CLASS =
  'h-[var(--admin-field-h,36px)] w-full rounded-lg border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--blue500)] focus:outline-none focus:ring-2 focus:ring-blue-500/15 disabled:cursor-not-allowed disabled:opacity-50';

export const ADMIN_READONLY_INPUT_CLASS =
  'h-[var(--admin-field-h,36px)] w-full rounded-lg border border-[var(--list-row-border)] bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] text-[var(--text-muted)]';

export const ADMIN_TEXTAREA_CLASS =
  'w-full rounded-lg border border-[var(--border)] bg-[var(--card-surface)] px-3 py-2 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] leading-relaxed text-[var(--text-strong)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--blue500)] focus:outline-none focus:ring-2 focus:ring-blue-500/15 disabled:cursor-not-allowed disabled:opacity-50';

export const ADMIN_FIELD_LABEL_BASE_CLASS =
  'block text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]';

export const ADMIN_FIELD_LABEL_CLASS = `mb-1 ${ADMIN_FIELD_LABEL_BASE_CLASS}`;
