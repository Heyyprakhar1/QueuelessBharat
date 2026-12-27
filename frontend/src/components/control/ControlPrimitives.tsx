import type React from 'react'
import { useEffect, useRef } from 'react'
import { usePortalText } from '../../i18n'

export const ACRONYMS: Record<string, string> = {
  rto: 'RTO',
  ppp: 'PPP',
  api: 'API',
  db: 'DB',
  url: 'URL',
  opd: 'OPD',
  id: 'ID',
}

export function formatLabel(val?: string | null): string {
  if (!val) return '—'
  return val
    .replace(/_/g, ' ')
    .replace(/\b\w+\b/g, (w) => ACRONYMS[w.toLowerCase()] || w[0].toUpperCase() + w.slice(1))
}

export function formatShortDate(iso?: string | null): string {
  if (!iso) return 'Not reviewed'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' })
}

export function formatUtcDateTime(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.toISOString().replace('T', ' ').slice(0, 19)}Z`
}

export function isSafeHttpUrl(url?: string | null): boolean {
  if (!url) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function slugifyText(val: string): string {
  return (val || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/* Icons — clean, consistent stroke weight matching CitizenIcons */
export const CtrlIcon = {
  overview: (cls = 'w-4 h-4') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  ),
  building: (cls = 'w-4 h-4') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="3" width="16" height="18" rx="1.5" />
      <path d="M9 8h2M13 8h2M9 12h2M13 12h2M10 21v-4h4v4" />
    </svg>
  ),
  checkSquare: (cls = 'w-4 h-4') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5" />
    </svg>
  ),
  globe: (cls = 'w-4 h-4') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18" />
    </svg>
  ),
  layers: (cls = 'w-4 h-4') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m12 3 9 5-9 5-9-5 9-5z" />
      <path d="m3 13 9 5 9-5" />
      <path d="m3 17.5 9 5 9-5" />
    </svg>
  ),
  users: (cls = 'w-4 h-4') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" aria-hidden="true">
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c1.2-3.5 3.6-5.2 6.5-5.2s5.3 1.7 6.5 5.2" />
      <path d="M16 7a3 3 0 0 1 0 6M19 15c1.5.7 2.5 2.2 3 4.5" />
    </svg>
  ),
  fileText: (cls = 'w-4 h-4') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M8 13h8M8 17h6" />
    </svg>
  ),
  activity: (cls = 'w-4 h-4') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12h4l3-8 4 16 3-8h4" />
    </svg>
  ),
  lock: (cls = 'w-3 h-3') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  ),
  check: (cls = 'w-3 h-3') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  ),
  alert: (cls = 'w-3 h-3') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3 2.5 20h19L12 3z" />
      <path d="M12 9v4M12 17h.01" />
    </svg>
  ),
  info: (cls = 'w-3 h-3') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4M12 8h.01" />
    </svg>
  ),
  x: (cls = 'w-3.5 h-3.5') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  ),
  plus: (cls = 'w-3.5 h-3.5') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  ),
  search: (cls = 'w-4 h-4') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  ),
  filter: (cls = 'w-3.5 h-3.5') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
      <path d="M4 6h16M7 12h10M10 18h4" />
    </svg>
  ),
  logout: (cls = 'w-3.5 h-3.5') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
    </svg>
  ),
  sidebar: (cls = 'w-4 h-4') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M9 3v18" />
    </svg>
  ),
  menu: (cls = 'w-4 h-4') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  ),
  edit: (cls = 'w-3.5 h-3.5') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  ),
  ext: (cls = 'w-3 h-3 inline-block') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
      <path d="M14 5h5v5M10 14 19 5M19 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h6" />
    </svg>
  ),
  chevronRight: (cls = 'w-3.5 h-3.5') => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m9 18 6-6-6-6" />
    </svg>
  ),
}

type BadgeTone = 'neutral' | 'ok' | 'warn' | 'err' | 'info' | 'accent'

export const CtrlBadge: React.FC<{
  tone?: BadgeTone
  children: React.ReactNode
  className?: string
}> = ({ tone = 'neutral', children, className = '' }) => {
  const toneCls: Record<BadgeTone, string> = {
    neutral: 'bg-[var(--qb-surface-subtle)] border-[var(--qb-border-strong)]/60 text-[var(--qb-text-secondary)]',
    ok: 'bg-[var(--qb-ok-bg)] border-[var(--qb-ok-line)] text-[var(--qb-ok-ink)]',
    warn: 'bg-[var(--qb-warn-bg)] border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)]',
    err: 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]',
    info: 'bg-[var(--ctrl-info-bg)] border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)]',
    accent: 'bg-[var(--qb-accent-soft)] border-transparent text-[var(--qb-accent-soft-ink)] font-semibold',
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] border text-[11.5px] font-medium leading-[1.35] whitespace-nowrap ${toneCls[tone]} ${className}`}
    >
      {children}
    </span>
  )
}

export const VerificationBadge: React.FC<{ status: string }> = ({ status }) => {
  const { pt } = usePortalText()
  if (status === 'verified') {
    return (
      <CtrlBadge tone="ok">
        {CtrlIcon.check()}
        <span>{pt('Verified source')}</span>
      </CtrlBadge>
    )
  }
  if (status === 'in_review') {
    return (
      <CtrlBadge tone="info">
        {CtrlIcon.info()}
        <span>{pt('In review')}</span>
      </CtrlBadge>
    )
  }
  if (status === 'needs_reverification') {
    return (
      <CtrlBadge tone="warn">
        {CtrlIcon.alert()}
        <span>{pt('Needs re-review')}</span>
      </CtrlBadge>
    )
  }
  if (status === 'rejected') {
    return (
      <CtrlBadge tone="err">
        {CtrlIcon.x('w-3 h-3')}
        <span>{pt('Rejected')}</span>
      </CtrlBadge>
    )
  }
  return (
    <CtrlBadge tone="neutral">
      {CtrlIcon.info()}
      <span>{pt('Unverified')}</span>
    </CtrlBadge>
  )
}

export const PublicationBadge: React.FC<{ status: string; isArchived?: boolean }> = ({
  status,
  isArchived,
}) => {
  const { pt } = usePortalText()
  if (isArchived || status === 'archived') {
    return (
      <CtrlBadge tone="neutral">
        {CtrlIcon.lock()}
        <span>{pt('Archived')}</span>
      </CtrlBadge>
    )
  }
  if (status === 'published') {
    return (
      <CtrlBadge tone="ok">
        {CtrlIcon.globe('w-3 h-3')}
        <span>{pt('Published')}</span>
      </CtrlBadge>
    )
  }
  return (
    <CtrlBadge tone="info">
      {CtrlIcon.fileText('w-3 h-3')}
      <span>{pt('Draft')}</span>
    </CtrlBadge>
  )
}

export const PartnershipBadge: React.FC<{ status: string }> = ({ status }) => {
  const { pt } = usePortalText()
  if (status === 'active_partner') {
    return (
      <CtrlBadge tone="accent">
        {CtrlIcon.check()}
        <span>{pt('Active partner')}</span>
      </CtrlBadge>
    )
  }
  return (
    <CtrlBadge tone="neutral">
      {CtrlIcon.lock()}
      <span>{pt(formatLabel(status || 'unpartnered'))}</span>
    </CtrlBadge>
  )
}

export const ProvenanceBadgeCtrl: React.FC<{ status: string }> = ({ status }) => {
  const { pt } = usePortalText()
  if (status === 'simulated') {
    return (
      <CtrlBadge tone="warn">
        {CtrlIcon.alert()}
        <span>{pt('Simulated (dev)')}</span>
      </CtrlBadge>
    )
  }
  if (status === 'verified_source') {
    return (
      <CtrlBadge tone="ok">
        {CtrlIcon.check()}
        <span>{pt('Verified source')}</span>
      </CtrlBadge>
    )
  }
  if (status === 'manually_maintained') {
    return (
      <CtrlBadge tone="info">
        {CtrlIcon.fileText('w-3 h-3')}
        <span>{pt('Maintained')}</span>
      </CtrlBadge>
    )
  }
  return <CtrlBadge tone="neutral">{pt('Unverified')}</CtrlBadge>
}

/* Shared button & input class constants matching the refined localhost:8766 blueprint */
export const ctrlBtn =
  'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3.5 rounded-[7px] text-[13px] font-medium border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] active:scale-[0.985] cursor-pointer whitespace-nowrap transition-[background-color,transform] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]'
export const ctrlBtnPrimary =
  'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3.5 rounded-[7px] text-[13px] font-semibold border border-[var(--qb-accent)] bg-[var(--qb-accent)] text-[var(--qb-accent-ink)] hover:bg-[var(--qb-accent-hover)] active:scale-[0.985] cursor-pointer whitespace-nowrap transition-[background-color,transform] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--qb-surface)]'
export const ctrlBtnDanger =
  'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3.5 rounded-[7px] text-[13px] font-semibold border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)] text-[var(--qb-err-ink)] hover:opacity-90 active:scale-[0.985] cursor-pointer whitespace-nowrap transition-[opacity,transform] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]'
export const ctrlBtnSm =
  'inline-flex items-center justify-center gap-1.5 min-h-[30px] px-2.5 rounded-[6px] text-xs font-medium border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer whitespace-nowrap transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]'
export const ctrlInput =
  'w-full h-[38px] px-3 rounded-[7px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[13px] text-[var(--qb-text)] placeholder:text-[var(--qb-text-muted)] focus:border-[var(--qb-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qb-accent-soft)] disabled:opacity-60'
export const ctrlSelect =
  'h-[36px] px-2.5 rounded-[7px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[12.5px] text-[var(--qb-text)] cursor-pointer focus:border-[var(--qb-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qb-accent-soft)] disabled:opacity-60'

export const Panel: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className = '',
}) => (
  <section
    className={`bg-[var(--qb-surface)] border border-[var(--qb-border)] rounded-[10px] min-w-0 shadow-[0_1px_2px_rgba(16,20,23,0.04)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.28)] ${className}`}
  >
    {children}
  </section>
)

export const SectionLoading: React.FC<{ label?: string; rows?: number }> = ({
  label = 'Loading…',
  rows = 3,
}) => {
  const { pt } = usePortalText()
  return (
    <div role="status" aria-live="polite" className="p-4 space-y-3">
      <span className="sr-only">{pt(label)}</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-9 rounded-md bg-[var(--qb-surface-subtle)]" />
      ))}
    </div>
  )
}

export const SectionError: React.FC<{
  title: string
  message: string
  onRetry?: () => void
}> = ({ title, message, onRetry }) => {
  const { pt } = usePortalText()
  return (
    <div role="alert" className="p-6 text-center space-y-2.5">
      <div className="inline-flex">
        <CtrlBadge tone="err">
          {CtrlIcon.alert()}
          <span>{pt('Unavailable')}</span>
        </CtrlBadge>
      </div>
      <h3 className="font-display text-base font-semibold text-[var(--qb-text)]">{pt(title)}</h3>
      <p className="text-[13px] text-[var(--qb-text-secondary)] max-w-md mx-auto">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className={ctrlBtnPrimary}>
          {pt('Retry')}
        </button>
      )}
    </div>
  )
}

export const SectionEmpty: React.FC<{
  title: string
  description: string
  action?: React.ReactNode
}> = ({ title, description, action }) => {
  const { pt } = usePortalText()
  return (
    <div className="py-10 px-4 text-center space-y-2.5">
      <h3 className="font-display text-base font-semibold text-[var(--qb-text)]">{pt(title)}</h3>
      <p className="text-[13px] text-[var(--qb-text-secondary)] max-w-md mx-auto">{pt(description)}</p>
      {action && <div className="pt-1 flex justify-center gap-2">{action}</div>}
    </div>
  )
}

/**
 * Accessible slide-over drawer with Escape dismissal, Tab focus trap, and focus return.
 */
export const ControlDrawer: React.FC<{
  isOpen: boolean
  title: string
  onClose: () => void
  children: React.ReactNode
}> = ({ isOpen, title, onClose, children }) => {
  const drawerRef = useRef<HTMLDivElement>(null)
  const prevFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!isOpen) return
    prevFocusRef.current = document.activeElement as HTMLElement | null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const raf = requestAnimationFrame(() => {
      drawerRef.current?.querySelector<HTMLElement>('button')?.focus()
    })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onCloseRef.current()
        return
      }
      if (e.key === 'Tab' && drawerRef.current) {
        const els = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((n) => n.offsetParent !== null)
        if (els.length === 0) return
        const first = els[0]
        const last = els[els.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      if (prevFocusRef.current && document.contains(prevFocusRef.current)) {
        prevFocusRef.current.focus()
      }
    }
  }, [isOpen])

  const { pt } = usePortalText()
  if (!isOpen) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 bg-[#0A0E11]/55 flex justify-end"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={drawerRef}
        className="w-full max-w-[480px] h-full bg-[var(--qb-surface)] border-l border-[var(--qb-border-strong)] flex flex-col shadow-2xl text-[var(--qb-text)]"
      >
        <div className="px-5 py-3.5 border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold truncate">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={pt('Close drawer')}
            className="w-8 h-8 rounded-md border border-[var(--qb-border)] bg-[var(--qb-surface)] grid place-items-center text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
          >
            {CtrlIcon.x('w-4 h-4')}
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1 space-y-4">{children}</div>
        <div className="px-5 py-3 border-t border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/50 flex justify-end">
          <button type="button" onClick={onClose} className={ctrlBtn}>
            {pt('Close')}
          </button>
        </div>
      </div>
    </div>
  )
}
