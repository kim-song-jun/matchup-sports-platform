import Link, { type LinkProps } from 'next/link';
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react';

export type AdminButtonVariant = 'primary' | 'secondary' | 'subtle' | 'accent' | 'ghost';
export type AdminButtonSize = 'md' | 'sm';

const VARIANT_CLASSES: Record<AdminButtonVariant, string> = {
  primary:
    'bg-blue-500 text-white hover:bg-blue-600 shadow-[var(--shadow-card)]',
  secondary:
    'border border-[var(--border)] bg-[var(--card-surface)] text-[var(--text-strong)] hover:bg-[var(--card-surface-muted)]',
  subtle:
    'tm-on-tint bg-[var(--surface-soft)] text-[var(--text-muted)] hover:bg-[var(--grey300)] hover:text-[var(--text-strong)]',
  accent:
    'bg-[var(--blue50)] text-[var(--blue700)] hover:bg-[var(--blue100)]',
  ghost:
    'text-[var(--text-body)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)]',
};

const SIZE_CLASSES: Record<AdminButtonSize, string> = {
  md: 'h-[40px] md:h-[36px] px-3.5 rounded-xl text-[length:var(--font-size-label)]',
  sm: 'min-h-[38px] md:min-h-[32px] md:h-[32px] px-2.5 rounded-lg text-[length:var(--font-size-caption)]',
};

function buildButtonClasses(variant: AdminButtonVariant, size: AdminButtonSize, className?: string): string {
  return [
    'inline-flex shrink-0 items-center justify-center gap-1.5 font-semibold whitespace-nowrap transition-colors',
    'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
    'disabled:cursor-not-allowed disabled:opacity-50',
    SIZE_CLASSES[size],
    VARIANT_CLASSES[variant],
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
}

export interface AdminButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: AdminButtonVariant;
  size?: AdminButtonSize;
  icon?: ReactNode;
}

/** 어드민 전역 공용 액션 버튼 — 크기(md/sm)·강조 단계(primary/secondary/subtle/accent/ghost)를 통일한다. */
export function AdminButton({
  variant = 'secondary',
  size = 'md',
  icon,
  children,
  className,
  type = 'button',
  ...props
}: AdminButtonProps) {
  return (
    <button type={type} className={buildButtonClasses(variant, size, className)} {...props}>
      {icon}
      {children}
    </button>
  );
}

export interface AdminLinkButtonProps
  extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, keyof LinkProps>,
    LinkProps {
  variant?: AdminButtonVariant;
  size?: AdminButtonSize;
  icon?: ReactNode;
  children: ReactNode;
}

/** 어드민 공용 링크 버튼 — primary 는 앵커 색 우선순위를 위해 var(--static-white) 를 유지한다. */
export function AdminLinkButton({
  variant = 'secondary',
  size = 'md',
  icon,
  children,
  className,
  style,
  ...props
}: AdminLinkButtonProps) {
  return (
    <Link
      className={buildButtonClasses(variant, size, className)}
      style={variant === 'primary' ? { color: 'var(--static-white)', ...style } : style}
      {...props}
    >
      {icon}
      {children}
    </Link>
  );
}
