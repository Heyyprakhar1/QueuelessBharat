import type React from 'react'

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'navy'
  size?: 'xs' | 'sm' | 'md'
  dot?: boolean
  children: React.ReactNode
}

export const Badge: React.FC<BadgeProps> = ({
  variant = 'neutral',
  size = 'md',
  dot = false,
  className = '',
  children,
  ...props
}) => {
  const sizeStyles = {
    xs: 'text-[11px] px-1.5 py-0.5 rounded font-semibold gap-1',
    sm: 'text-[11.5px] px-2 py-0.5 rounded-md font-medium gap-1.5',
    md: 'text-xs px-2.5 py-1 rounded-md font-medium gap-1.5',
  }[size]

  const variantStyles = {
    neutral:
      'bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)] border border-[var(--qb-border)]',
    primary:
      'bg-[var(--qb-accent-soft)] text-[var(--qb-accent-soft-ink)] border border-[var(--qb-ok-line)]',
    navy:
      'bg-[var(--ctrl-info-bg)] text-[var(--ctrl-info-ink)] border border-[var(--ctrl-info-line)]',
    success:
      'bg-[var(--qb-ok-bg)] text-[var(--qb-ok-ink)] border border-[var(--qb-ok-line)]',
    warning:
      'bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] border border-[var(--qb-warn-line)]',
    danger:
      'bg-[var(--qb-err-bg)] text-[var(--qb-err-ink)] border border-[var(--qb-err-line)]',
  }[variant]

  return (
    <span
      className={`inline-flex items-center shrink-0 whitespace-nowrap ${sizeStyles} ${variantStyles} ${className}`}
      {...props}
    >
      {dot && (
        <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-current opacity-85" aria-hidden="true" />
      )}
      <span>{children}</span>
    </span>
  )
}
