import type React from 'react'

interface HonestEmptyStateProps {
  title: string
  description: string
  actions?: React.ReactNode
}

export const HonestEmptyState: React.FC<HonestEmptyStateProps> = ({
  title,
  description,
  actions,
}) => (
  <div className="max-w-lg mx-auto py-12 px-4 text-center">
    <svg
      width="72"
      height="24"
      viewBox="0 0 72 24"
      fill="none"
      aria-hidden="true"
      className="mx-auto mb-5 text-[var(--qb-text-muted)]"
    >
      <path d="M8 12h56" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 4" />
      <circle cx="8" cy="12" r="4" fill="var(--qb-accent)" />
      <circle cx="36" cy="12" r="4" fill="var(--qb-bg)" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="64" cy="12" r="4" fill="var(--qb-bg)" stroke="currentColor" strokeWidth="1.5" />
    </svg>
    <h2 className="font-display text-2xl sm:text-[26px] font-medium text-[var(--qb-text)]">
      {title}
    </h2>
    <p className="text-[15px] text-[var(--qb-text-secondary)] mt-2.5 leading-relaxed">
      {description}
    </p>
    {actions && (
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">{actions}</div>
    )}
  </div>
)

export const LoadingSkeleton: React.FC<{ label: string; rows?: number }> = ({
  label,
  rows = 3,
}) => (
  <div role="status" aria-live="polite" className="space-y-4 py-6">
    <span className="sr-only">{label}</span>
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="space-y-2 py-3 border-b border-[var(--qb-border)]">
        <div className="h-3.5 w-28 rounded bg-[var(--qb-surface-subtle)]" />
        <div className="h-5 w-2/5 rounded bg-[var(--qb-surface-subtle)]" />
        <div className="h-4 w-3/5 rounded bg-[var(--qb-surface-subtle)]" />
      </div>
    ))}
  </div>
)

interface ErrorStateProps {
  title: string
  description: string
  retryLabel: string
  onRetry: () => void
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title,
  description,
  retryLabel,
  onRetry,
}) => (
  <div
    role="alert"
    className="my-4 p-6 sm:p-8 rounded-2xl bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-center"
  >
    <h2 className="font-display text-lg sm:text-xl font-medium">{title}</h2>
    <p className="text-sm sm:text-[15px] mt-1.5 opacity-95">{description}</p>
    <button
      type="button"
      onClick={onRetry}
      className="mt-4 min-h-[44px] px-5 rounded-[10px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[var(--qb-accent-ink)] text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
    >
      {retryLabel}
    </button>
  </div>
)
