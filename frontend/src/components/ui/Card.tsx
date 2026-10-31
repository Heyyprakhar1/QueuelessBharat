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
      'bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xs',
    flat: 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800',
    outline: 'bg-transparent border border-slate-300 dark:border-slate-750',
    subtle: 'bg-slate-50 dark:bg-slate-850 border border-slate-200/80 dark:border-slate-800',
  }[variant]

  const paddingStyles = {
    none: 'p-0',
    sm: 'p-3 sm:p-4',
    md: 'p-5 sm:p-6',
    lg: 'p-6 sm:p-8',
  }[padding]

  const interactiveStyles = interactive
    ? 'cursor-pointer hover:shadow-sm hover:border-blue-400 dark:hover:border-blue-600 active:scale-[0.99] transition-all duration-150'
    : 'transition-colors duration-150'

  return (
    <div
      className={`rounded-2xl ${variantStyles} ${paddingStyles} ${interactiveStyles} ${className}`}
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
  <div className={`space-y-1 pb-4 border-b border-slate-100 dark:border-slate-800 ${className}`} {...props}>
    {children}
  </div>
)

export const CardTitle: React.FC<React.HTMLAttributes<HTMLHeadingElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <h3 className={`text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 tracking-tight ${className}`} {...props}>
    {children}
  </h3>
)

export const CardDescription: React.FC<React.HTMLAttributes<HTMLParagraphElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <p className={`text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium ${className}`} {...props}>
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
  <div className={`pt-4 mt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 ${className}`} {...props}>
    {children}
  </div>
)
