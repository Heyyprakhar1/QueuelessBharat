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
        className={`p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-850/40 text-center space-y-1.5 ${className}`}
      >
        {icon && <div className="flex justify-center text-slate-400 dark:text-slate-500">{icon}</div>}
        <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
          {title}
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
          {description}
        </p>
        {action && <div className="pt-1.5">{action}</div>}
      </div>
    )
  }

  return (
    <div
      className={`text-center py-8 sm:py-12 px-4 max-w-md mx-auto space-y-3.5 ${className}`}
    >
      {icon ? (
        <div className="flex justify-center text-slate-400 dark:text-slate-500">{icon}</div>
      ) : (
        <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/50 border border-blue-100 dark:border-blue-900/60 mx-auto flex items-center justify-center text-blue-700 dark:text-blue-300 shadow-2xs">
          <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
        </div>
      )}
      <div className="space-y-1">
        <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tracking-tight">
          {title}
        </h4>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
          {description}
        </p>
      </div>
      {action && <div className="pt-2">{action}</div>}
    </div>
  )
}
