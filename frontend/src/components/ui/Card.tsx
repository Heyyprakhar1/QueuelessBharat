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
      'bg-white border border-[#D8E0DC] shadow-2xs dark:bg-[#0D1E30] dark:border-[#1E354D]',
    flat: 'bg-white border border-[#D8E0DC] dark:bg-[#0D1E30] dark:border-[#1E354D]',
    outline: 'bg-transparent border border-[#C9D3CE] dark:border-[#2D4A66]',
    subtle:
      'bg-[#F1F4F0] border border-[#E7ECE9] dark:bg-[#12273D] dark:border-[#1E354D]',
  }[variant]

  const paddingStyles = {
    none: 'p-0',
    sm: 'p-4',
    md: 'p-5 sm:p-6',
    lg: 'p-6 sm:p-8',
  }[padding]

  const interactiveStyles = interactive
    ? 'cursor-pointer hover:border-[#087F78] dark:hover:border-[#2BB5AC] transition-colors duration-150'
    : 'transition-colors duration-150'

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
    className={`space-y-1 pb-4 border-b border-[#E7ECE9] dark:border-[#1E354D] ${className}`}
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
    className={`text-base sm:text-lg font-semibold text-[#0B2035] dark:text-[#EDF2F6] tracking-tight ${className}`}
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
    className={`text-xs sm:text-sm text-[#5A6778] dark:text-[#8EA3B8] ${className}`}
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
    className={`pt-4 mt-4 border-t border-[#E7ECE9] dark:border-[#1E354D] flex items-center justify-between gap-3 ${className}`}
    {...props}
  >
    {children}
  </div>
)
