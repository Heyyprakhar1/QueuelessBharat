import type React from 'react'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'success' | 'ghost'
  size?: 'xs' | 'sm' | 'md' | 'lg'
  isLoading?: boolean
  loadingText?: string
  fullWidth?: boolean
  leftIcon?: React.ReactNode
  rightIcon?: React.ReactNode
  children: React.ReactNode
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  isLoading = false,
  loadingText,
  fullWidth = false,
  leftIcon,
  rightIcon,
  disabled,
  className = '',
  children,
  ...props
}) => {
  const baseStyles =
    'inline-flex items-center justify-center transition-[background-color,border-color,color,transform] duration-[var(--qb-motion-fast)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed select-none active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--qb-ring-offset)]'

  const sizeStyles = {
    xs: 'text-xs px-2.5 py-1 rounded-[7px] gap-1 font-medium',
    sm: 'text-xs sm:text-[13px] px-3 py-1.5 rounded-[8px] gap-1.5 font-medium',
    md: 'text-sm px-4 py-2 rounded-[9px] gap-2 font-semibold min-h-[38px]',
    lg: 'text-[15px] px-5 py-2.5 rounded-[10px] gap-2 font-semibold min-h-[44px]',
  }[size]

  const variantStyles = {
    primary:
      'bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[var(--qb-accent-ink)] border border-transparent shadow-2xs',
    secondary:
      'bg-[var(--qb-surface-subtle)] hover:bg-[var(--qb-surface-inset)] text-[var(--qb-text)] border border-[var(--qb-border)]',
    outline:
      'bg-[var(--qb-surface)] hover:bg-[var(--qb-surface-subtle)] text-[var(--qb-text)] border border-[var(--qb-border-strong)]',
    danger:
      'bg-[var(--qb-err-ink)] hover:brightness-95 text-white dark:bg-[#d9584d] dark:text-[#121518] border border-transparent shadow-2xs',
    success:
      'bg-[var(--qb-ok-ink)] hover:brightness-95 text-white dark:bg-[#47c5ad] dark:text-[#071714] border border-transparent shadow-2xs',
    ghost:
      'bg-transparent hover:bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] border border-transparent',
  }[variant]

  return (
    <button
      disabled={disabled || isLoading}
      aria-busy={isLoading || undefined}
      className={`${baseStyles} ${sizeStyles} ${variantStyles} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...props}
    >
      {isLoading ? (
        <svg
          className="animate-spin -ml-0.5 h-3.5 w-3.5 sm:h-4 sm:w-4 text-current shrink-0"
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <circle
            className="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            strokeWidth="4"
          />
          <path
            className="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
          />
        </svg>
      ) : (
        leftIcon && <span className="shrink-0">{leftIcon}</span>
      )}
      <span>{isLoading && loadingText ? loadingText : children}</span>
      {!isLoading && rightIcon && <span className="shrink-0">{rightIcon}</span>}
    </button>
  )
}
