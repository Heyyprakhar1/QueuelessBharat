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
    'inline-flex items-center justify-center transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] dark:focus-visible:ring-[#2BB5AC] focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#0D1E30]'

  const sizeStyles = {
    xs: 'text-[11px] px-2.5 py-1 rounded-md gap-1 font-medium',
    sm: 'text-xs px-3 py-1.5 rounded-lg gap-1.5 font-medium',
    md: 'text-sm px-4 py-2 rounded-lg gap-2 font-semibold',
    lg: 'text-base px-5 py-2.5 rounded-xl gap-2 font-semibold',
  }[size]

  const variantStyles = {
    primary:
      'bg-[#087F78] hover:bg-[#066761] active:bg-[#05524D] text-white border border-transparent shadow-2xs dark:bg-[#0F9A91] dark:hover:bg-[#14B0A6]',
    secondary:
      'bg-[#F1F4F0] hover:bg-[#E5EBE6] active:bg-[#D8E0DC] text-[#0B2035] border border-[#D8E0DC] dark:bg-[#12273D] dark:hover:bg-[#19314A] dark:text-[#EDF2F6] dark:border-[#1E354D]',
    outline:
      'bg-white hover:bg-[#F8FAF7] active:bg-[#F1F4F0] text-[#344054] border border-[#C9D3CE] dark:bg-[#0D1E30] dark:hover:bg-[#12273D] dark:text-[#C4D1DE] dark:border-[#2D4A66]',
    danger:
      'bg-[#B42318] hover:bg-[#912018] active:bg-[#7A1B14] text-white border border-transparent shadow-2xs dark:bg-[#D92D20] dark:hover:bg-[#B42318]',
    success:
      'bg-[#067647] hover:bg-[#05603A] active:bg-[#054F31] text-white border border-transparent shadow-2xs dark:bg-[#079455] dark:hover:bg-[#067647]',
    ghost:
      'bg-transparent hover:bg-[#F1F4F0] active:bg-[#E5EBE6] text-[#344054] hover:text-[#0B2035] dark:text-[#9FB2C5] dark:hover:text-[#EDF2F6] dark:hover:bg-[#12273D]',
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
