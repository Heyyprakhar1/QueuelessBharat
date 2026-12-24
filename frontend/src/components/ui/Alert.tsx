import type React from 'react'

export interface AlertProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'info' | 'success' | 'warning' | 'error' | 'neutral'
  title?: string
  icon?: React.ReactNode
  onClose?: () => void
  children: React.ReactNode
}

export const Alert: React.FC<AlertProps> = ({
  variant = 'info',
  title,
  icon,
  onClose,
  className = '',
  children,
  ...props
}) => {
  const variantStyles = {
    info: 'bg-[#E6F4F2]/70 border-[#B7DFDB] text-[#0B2035] dark:bg-[#0D3333]/60 dark:border-[#1C5552] dark:text-[#D5F2EF]',
    success:
      'bg-[#ECFDF3] border-[#ABEFC6] text-[#054F31] dark:bg-[#0B2E20]/70 dark:border-[#165438] dark:text-[#A6F4C5]',
    warning:
      'bg-[#FBF4E6] border-[#EAD09B] text-[#6B450C] dark:bg-[#2F230E]/70 dark:border-[#5C441A] dark:text-[#F5D89A]',
    error:
      'bg-[#FEF3F2] border-[#FECDCA] text-[#7A271A] dark:bg-[#331614]/70 dark:border-[#5E2622] dark:text-[#FDA29B]',
    neutral:
      'bg-[#F1F4F0] border-[#D8E0DC] text-[#344054] dark:bg-[#12273D] dark:border-[#1E354D] dark:text-[#C4D1DE]',
  }[variant]

  const defaultIcons = {
    info: (
      <svg className="w-4 h-4 text-[#087F78] dark:text-[#2BB5AC] mt-0.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
    success: (
      <svg className="w-4 h-4 text-[#079455] dark:text-[#47CD89] mt-0.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
    warning: (
      <svg className="w-4 h-4 text-[#B57B23] dark:text-[#D99B45] mt-0.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
      </svg>
    ),
    error: (
      <svg className="w-4 h-4 text-[#D92D20] dark:text-[#F97066] mt-0.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
    neutral: (
      <svg className="w-4 h-4 text-[#5A6778] dark:text-[#8EA3B8] mt-0.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
  }

  return (
    <div
      role="alert"
      className={`p-3.5 rounded-xl border text-xs sm:text-sm flex items-start justify-between gap-3 ${variantStyles} ${className}`}
      {...props}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {icon !== undefined ? icon : defaultIcons[variant]}
        <div className="space-y-0.5 min-w-0">
          {title && <div className="font-semibold tracking-tight">{title}</div>}
          <div className="leading-relaxed">{children}</div>
        </div>
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md opacity-70 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087F78] dark:focus-visible:ring-[#2BB5AC] cursor-pointer shrink-0 -mr-1 -mt-1"
          aria-label="Dismiss alert"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      )}
    </div>
  )
}
