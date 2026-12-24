import type React from 'react'

export interface EmptyStateProps {
  title: string
  description: string
  action?: React.ReactNode
  icon?: React.ReactNode
  compact?: boolean
  className?: string
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  action,
  icon,
  compact = false,
  className = '',
}) => {
  if (compact) {
    return (
      <div
        className={`p-4 rounded-xl border border-dashed border-[#C9D3CE] dark:border-[#2D4A66] bg-[#F8FAF7] dark:bg-[#12273D]/50 text-center space-y-1.5 ${className}`}
      >
        {icon && <div className="flex justify-center text-[#5A6778] dark:text-[#8EA3B8]">{icon}</div>}
        <div className="text-xs font-semibold text-[#0B2035] dark:text-[#EDF2F6]">{title}</div>
        <p className="text-xs text-[#5A6778] dark:text-[#8EA3B8] max-w-xs mx-auto leading-relaxed">
          {description}
        </p>
        {action && <div className="pt-1.5">{action}</div>}
      </div>
    )
  }

  return (
    <div className={`text-center py-8 sm:py-10 px-4 max-w-md mx-auto space-y-3 ${className}`}>
      {icon ? (
        <div className="flex justify-center text-[#5A6778] dark:text-[#8EA3B8]">{icon}</div>
      ) : (
        <div className="w-10 h-10 rounded-xl bg-[#E6F4F2] dark:bg-[#0D3333] border border-[#B7DFDB] dark:border-[#1C5552] mx-auto flex items-center justify-center text-[#087F78] dark:text-[#2BB5AC]">
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
        </div>
      )}
      <div className="space-y-1">
        <h4 className="text-sm sm:text-base font-semibold text-[#0B2035] dark:text-[#EDF2F6] tracking-tight">
          {title}
        </h4>
        <p className="text-xs sm:text-sm text-[#5A6778] dark:text-[#8EA3B8] max-w-sm mx-auto leading-relaxed">
          {description}
        </p>
      </div>
      {action && <div className="pt-2">{action}</div>}
    </div>
  )
}

export interface LoadingStateProps {
  title?: string
  description?: string
  className?: string
}

export const LoadingState: React.FC<LoadingStateProps> = ({
  title = 'Loading...',
  description,
  className = '',
}) => (
  <div
    role="status"
    aria-live="polite"
    className={`p-8 text-center rounded-xl border border-[#D8E0DC] dark:border-[#1E354D] bg-white dark:bg-[#0D1E30] space-y-2.5 ${className}`}
  >
    <div
      className="inline-block w-6 h-6 border-2 border-[#087F78] dark:border-[#2BB5AC] border-t-transparent rounded-full animate-spin"
      aria-hidden="true"
    />
    <div className="text-sm font-medium text-[#0B2035] dark:text-[#EDF2F6]">{title}</div>
    {description && (
      <p className="text-xs text-[#5A6778] dark:text-[#8EA3B8] max-w-sm mx-auto">{description}</p>
    )}
  </div>
)
