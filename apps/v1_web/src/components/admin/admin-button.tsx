import Link, { type LinkProps } from 'next/link';
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react';

export type AdminButtonVariant = 'primary' | 'secondary' | 'subtle' | 'accent' | 'ghost' | 'danger';
export type AdminButtonSize = 'md' | 'sm';

const VARIANT_CLASSES: Record<AdminButtonVariant, string> = {
  primary:
    'bg-[var(--blue500)] text-white hover:bg-[var(--blue600)]',
  secondary:
    'bg-[var(--surface-soft)] text-[var(--text-strong)] hover:bg-[var(--grey200)]',
  subtle:
    'tm-on-tint bg-[var(--surface-soft)]/70 text-[var(--text-body)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)]',
  accent:
    'bg-[var(--blue50)] text-[var(--blue700)] hover:bg-[var(--blue100)]',
  ghost:
    'text-[var(--text-body)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)]',
  danger:
    'bg-[var(--static-red)] text-[var(--static-white)] hover:brightness-95',
};

// md follows the admin density variable (36px inside the admin shell); the 40px fallback keeps
// the same button on non-admin surfaces (tournament live console) unchanged.
const SIZE_CLASSES: Record<AdminButtonSize, string> = {
  md: 'h-[var(--admin-control-h,40px)] px-4 rounded-xl text-[length:var(--font-size-label)]',
  sm: 'min-h-[36px] md:min-h-[32px] md:h-[32px] px-3 rounded-lg text-[length:var(--font-size-caption)]',
};

const POSITIONED = /(?:^|\s)(?:absolute|fixed|sticky|relative)(?:\s|$)/;

function buildButtonClasses(variant: AdminButtonVariant, size: AdminButtonSize, className?: string): string {
  return [
    'inline-flex shrink-0 items-center justify-center gap-1.5 font-semibold whitespace-nowrap transition-colors',
    // .tm-admin-hit grows the pointer target to 44px from a ::before that needs a positioned host.
    'tm-admin-hit',
    className && POSITIONED.test(className) ? '' : 'relative',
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

/** 어드민 공용 링크 버튼 — primary·danger 는 앵커 색 우선순위를 위해 var(--static-white) 를 유지한다. */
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
      style={variant === 'primary' || variant === 'danger' ? { color: 'var(--static-white)', ...style } : style}
      {...props}
    >
      {icon}
      {children}
    </Link>
  );
}
