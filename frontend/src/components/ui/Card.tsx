import type React from 'react'

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'elevated' | 'flat' | 'outline' | 'subtle'
  padding?: 'none' | 'sm' | 'md' | 'lg'
  interactive?: boolean
  className?: string
  children: React.ReactNode
}

export const Card: React.FC<CardProps> = ({
  variant = 'elevated',
  padding = 'md',
  interactive = false,
  className = '',
  children,
  ...props
}) => {
  const variantStyles = {
    elevated:
      'bg-[var(--qb-surface)] border border-[var(--qb-border)] shadow-[var(--qb-shadow-card)]',
    flat: 'bg-[var(--qb-surface)] border border-[var(--qb-border)]',
    outline: 'bg-transparent border border-[var(--qb-border-strong)]',
    subtle:
      'bg-[var(--qb-surface-subtle)] border border-[var(--qb-border-subtle)]',
  }[variant]

  const paddingStyles = {
    none: 'p-0',
    sm: 'p-4',
    md: 'p-5 sm:p-6',
    lg: 'p-6 sm:p-7',
  }[padding]

  const interactiveStyles = interactive
    ? 'cursor-pointer hover:border-[var(--qb-accent)] transition-colors duration-[var(--qb-motion-fast)]'
    : 'transition-colors duration-[var(--qb-motion-fast)]'

  return (
    <div
      className={`rounded-xl ${variantStyles} ${paddingStyles} ${interactiveStyles} ${className}`}
      {...props}
    >
      {children}
    </div>
  )
}

export const CardHeader: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <div
    className={`space-y-1 pb-4 border-b border-[var(--qb-border)] ${className}`}
    {...props}
  >
    {children}
  </div>
)

export const CardTitle: React.FC<React.HTMLAttributes<HTMLHeadingElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <h3
    className={`text-base sm:text-[17px] font-semibold text-[var(--qb-text)] tracking-tight ${className}`}
    {...props}
  >
    {children}
  </h3>
)

export const CardDescription: React.FC<React.HTMLAttributes<HTMLParagraphElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <p
    className={`text-[13px] sm:text-sm text-[var(--qb-text-secondary)] leading-relaxed ${className}`}
    {...props}
  >
    {children}
  </p>
)

export const CardContent: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <div className={`pt-4 ${className}`} {...props}>
    {children}
  </div>
)

export const CardFooter: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <div
    className={`pt-4 mt-4 border-t border-[var(--qb-border)] flex items-center justify-between gap-3 ${className}`}
    {...props}
  >
    {children}
  </div>
)
