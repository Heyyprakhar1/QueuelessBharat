import type React from 'react'
import { usePortalText } from '../../i18n'
import type {
  CounterStatus,
  PartnershipStatus,
  ServiceAvailabilityStatus,
} from '../../types/operations'
import type { QueueSessionStatus } from '../../types/queue'

export type PartnerConnectionState =
  | 'loading'
  | 'fresh'
  | 'stale'
  | 'disconnected'
  | 'expired'
  | 'unauthorized'
  | 'rate_limited'

export type PartnerTone = 'neutral' | 'ok' | 'warn' | 'err' | 'accent' | 'info'

export const partnerBtn =
  'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-[7px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] hover:bg-[var(--qb-surface-subtle)] text-[13px] font-medium text-[var(--qb-text)] whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]'

export const partnerBtnSm =
  'inline-flex items-center justify-center gap-1.5 min-h-[32px] px-2.5 rounded-[7px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] hover:bg-[var(--qb-surface-subtle)] text-[12px] font-medium text-[var(--qb-text)] whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]'

export const partnerBtnPrimary =
  'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3.5 rounded-[7px] border border-[var(--qb-accent)] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[13px] font-semibold text-[var(--qb-accent-ink)] whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--qb-ring-offset)]'

export const partnerBtnPrimaryLg =
  'inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-[9px] border border-[var(--qb-accent)] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[14px] font-semibold text-[var(--qb-accent-ink)] whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--qb-ring-offset)]'

export const partnerBtnWarn =
  'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-[7px] border border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] hover:brightness-95 text-[13px] font-semibold text-[var(--qb-warn-ink)] whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]'

export const partnerBtnDanger =
  'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-[7px] border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)] hover:brightness-95 text-[13px] font-semibold text-[var(--qb-err-ink)] whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]'

export const partnerInput =
  'w-full min-h-[38px] px-3 rounded-[7px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[13px] text-[var(--qb-text)] placeholder:text-[var(--qb-text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] disabled:opacity-50'

export const partnerSelect =
  'min-h-[36px] px-2.5 rounded-[7px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[12.5px] text-[var(--qb-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] disabled:opacity-50'

const TONE_CLASSES: Record<PartnerTone, string> = {
  neutral: 'bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)] border-[var(--qb-border)]',
  ok: 'bg-[var(--qb-ok-bg)] text-[var(--qb-ok-ink)] border-[var(--qb-ok-line)]',
  warn: 'bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] border-[var(--qb-warn-line)]',
  err: 'bg-[var(--qb-err-bg)] text-[var(--qb-err-ink)] border-[var(--qb-err-line)]',
  accent: 'bg-[var(--qb-accent-soft)] text-[var(--qb-accent-soft-ink)] border-[var(--qb-ok-line)]',
  info: 'bg-[var(--ctrl-info-bg)] text-[var(--ctrl-info-ink)] border-[var(--ctrl-info-line)]',
}

export const PartnerBadge: React.FC<{
  tone?: PartnerTone
  dot?: boolean
  className?: string
  children: React.ReactNode
}> = ({ tone = 'neutral', dot = false, className = '', children }) => (
  <span
    className={`inline-flex items-center gap-1.5 px-2 py-[2px] rounded-full border text-[11px] font-semibold whitespace-nowrap ${TONE_CLASSES[tone]} ${className}`}
  >
    {dot && <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-current opacity-85" />}
    {children}
  </span>
)

export const PartnerPanel: React.FC<{
  children: React.ReactNode
  className?: string
}> = ({ children, className = '' }) => (
  <div
    className={`bg-[var(--qb-surface)] border border-[var(--qb-border)] rounded-[10px] shadow-[0_1px_2px_rgba(16,20,23,0.04)] min-w-0 overflow-hidden ${className}`}
  >
    {children}
  </div>
)

export const PartnerFreshnessPill: React.FC<{
  state: PartnerConnectionState
  lastUpdatedAt: Date | null
  retrySeconds?: number | null
}> = ({ state, lastUpdatedAt, retrySeconds }) => {
  const { pt, isHi } = usePortalText()
  const clock = lastUpdatedAt ? formatClockTime(lastUpdatedAt) : null
  if (state === 'loading') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full border border-[var(--qb-border)] bg-[var(--qb-surface)] text-[11.5px] font-medium text-[var(--qb-text-muted)] whitespace-nowrap"
      >
        <span aria-hidden="true" className="w-2 h-2 rounded-full border border-current border-t-transparent animate-spin" />
        {pt('Syncing…')}
      </span>
    )
  }
  if (state === 'fresh') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full border border-[var(--qb-ok-line)] bg-[var(--qb-ok-bg)] text-[11.5px] font-semibold text-[var(--qb-ok-ink)] whitespace-nowrap"
      >
        <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-current" />
        {pt('Synced')}{clock ? ` · ${clock}` : ''}
      </span>
    )
  }
  if (state === 'stale') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full border border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] text-[11.5px] font-semibold text-[var(--qb-warn-ink)] whitespace-nowrap"
      >
        {PartnerIcon.alert('w-3.5 h-3.5')}
        {pt('Stale')}{clock ? (isHi ? ` · अंतिम ${clock}` : ` · last ${clock}`) : ''}
      </span>
    )
  }
  if (state === 'rate_limited') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full border border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] text-[11.5px] font-semibold text-[var(--qb-warn-ink)] whitespace-nowrap"
      >
        {PartnerIcon.clock('w-3.5 h-3.5')}
        {pt('Rate limited')}{retrySeconds ? ` (${retrySeconds}${isHi ? ' से.' : 's'})` : ''}
      </span>
    )
  }
  if (state === 'expired') {
    return (
      <span
        role="alert"
        className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)] text-[11.5px] font-semibold text-[var(--qb-err-ink)] whitespace-nowrap"
      >
        {PartnerIcon.lock('w-3.5 h-3.5')}
        {pt('Session expired')}
      </span>
    )
  }
  if (state === 'unauthorized') {
    return (
      <span
        role="alert"
        className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)] text-[11.5px] font-semibold text-[var(--qb-err-ink)] whitespace-nowrap"
      >
        {PartnerIcon.lock('w-3.5 h-3.5')}
        {pt('Unauthorized')}
      </span>
    )
  }
  return (
    <span
      role="alert"
      className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)] text-[11.5px] font-semibold text-[var(--qb-err-ink)] whitespace-nowrap"
    >
      {PartnerIcon.wifiOff('w-3.5 h-3.5')}
      {pt('Disconnected')}
    </span>
  )
}

export function formatPartnershipLabel(status: PartnershipStatus | string): string {
  switch (status) {
    case 'active_partner':
      return 'Active partner'
    case 'onboarding':
      return 'Onboarding'
    case 'partner_requested':
      return 'Requested'
    case 'suspended':
      return 'Suspended'
    default:
      return 'Unpartnered'
  }
}

export const PartnershipStateBadge: React.FC<{ status: PartnershipStatus | string }> = ({
  status,
}) => {
  const { pt } = usePortalText()
  const tone: PartnerTone =
    status === 'active_partner'
      ? 'ok'
      : status === 'onboarding' || status === 'partner_requested'
        ? 'warn'
        : status === 'suspended'
          ? 'err'
          : 'neutral'
  return (
    <PartnerBadge tone={tone} dot>
      {pt(formatPartnershipLabel(status))}
    </PartnerBadge>
  )
}

export const CounterStateBadge: React.FC<{ status: CounterStatus | string }> = ({ status }) => {
  const { pt } = usePortalText()
  const tone: PartnerTone =
    status === 'active'
      ? 'ok'
      : status === 'paused'
        ? 'warn'
        : status === 'maintenance'
          ? 'info'
          : 'neutral'
  const label =
    status === 'active'
      ? 'Active'
      : status === 'paused'
        ? 'Paused'
        : status === 'maintenance'
          ? 'Maintenance'
          : 'Inactive'
  return (
    <PartnerBadge tone={tone} dot>
      {pt(label)}
    </PartnerBadge>
  )
}

export const AvailabilityStateBadge: React.FC<{ status: ServiceAvailabilityStatus | string }> = ({
  status,
}) => {
  const { pt } = usePortalText()
  const tone: PartnerTone =
    status === 'available'
      ? 'ok'
      : status === 'paused' || status === 'temporarily_unavailable'
        ? 'warn'
        : status === 'discontinued'
          ? 'err'
          : 'neutral'
  const label =
    status === 'available'
      ? 'Available'
      : status === 'paused'
        ? 'Paused'
        : status === 'temporarily_unavailable'
          ? 'Temp. unavailable'
          : status === 'discontinued'
            ? 'Discontinued'
            : 'Unknown'
  return (
    <PartnerBadge tone={tone} dot>
      {pt(label)}
    </PartnerBadge>
  )
}

export const QueueStateBadge: React.FC<{ status: QueueSessionStatus | string }> = ({ status }) => {
  const { pt } = usePortalText()
  const tone: PartnerTone =
    status === 'IN_SERVICE'
      ? 'ok'
      : status === 'CALLED'
        ? 'accent'
        : status === 'WAITING'
          ? 'warn'
          : status === 'COMPLETED'
            ? 'info'
            : status === 'NO_SHOW' || status === 'CANCELLED'
              ? 'err'
              : 'neutral'
  const label =
    status === 'IN_SERVICE'
      ? 'In service'
      : status === 'CALLED'
        ? 'Called'
        : status === 'WAITING'
          ? 'Waiting'
          : status === 'COMPLETED'
            ? 'Completed'
            : status === 'NO_SHOW'
              ? 'No-show'
              : status === 'CANCELLED'
                ? 'Cancelled'
                : status
  return (
    <PartnerBadge tone={tone} dot>
      {pt(label)}
    </PartnerBadge>
  )
}

export function formatClockTime(isoOrDate: string | Date | null | undefined): string {
  if (!isoOrDate) return '—'
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

export function formatShortTime(isoOrDate: string | Date | null | undefined): string {
  if (!isoOrDate) return '—'
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })
}

export function getTodayIsoDate(timezone = 'Asia/Kolkata'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

export function formatRoleLabel(role: string): string {
  if (role === 'FACILITY_MANAGER') return 'Facility Manager'
  if (role === 'OPERATOR') return 'Operator'
  if (role === 'ADMIN') return 'Platform Admin'
  return role
}

export function formatProvenanceLabel(provenance: string): string {
  if (provenance === 'simulated') return 'Simulated fixture (development only)'
  if (provenance === 'official') return 'Official source record'
  if (provenance === 'verified') return 'Verified source record'
  if (provenance === 'unverified') return 'Unverified source record'
  return provenance
}

export function formatReadinessDetail(code: string, detail: string): string {
  if (code === 'non_simulated_facility') {
    if (detail.includes('unverified')) return 'Facility source record is non-simulated.'
    if (detail.includes('simulated')) {
      return 'Simulated fixtures can never be activated as real operational partners.'
    }
  }
  if (detail.includes('publication_status=draft')) {
    return 'Not yet published in the public directory (Draft).'
  }
  if (detail.includes('publication_status=archived')) {
    return 'Listing is archived and hidden from the public directory.'
  }
  return detail
}

const iconProps = (cls = 'w-4 h-4') => ({
  className: cls,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.85,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true as const,
})

export const PartnerIcon = {
  overview: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
    </svg>
  ),
  queue: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <path d="M8 6h13M8 12h13M8 18h13" />
      <circle cx="4" cy="6" r="1" fill="currentColor" stroke="none" />
      <circle cx="4" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" />
    </svg>
  ),
  walkIn: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <line x1="19" y1="8" x2="19" y2="14" />
      <line x1="22" y1="11" x2="16" y2="11" />
    </svg>
  ),
  counters: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <rect x="2" y="4" width="20" height="14" rx="2" />
      <line x1="8" y1="21" x2="16" y2="21" />
      <line x1="12" y1="18" x2="12" y2="21" />
    </svg>
  ),
  services: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <polygon points="12 2 2 7 12 12 22 7 12 2" />
      <polyline points="2 17 12 22 22 17" />
      <polyline points="2 12 12 17 22 12" />
    </svg>
  ),
  staff: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
  settings: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  ),
  alert: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  ),
  clock: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <circle cx="12" cy="12" r="9" />
      <polyline points="12 7 12 12 15 14" />
    </svg>
  ),
  refresh: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <polyline points="23 4 23 10 17 10" />
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
    </svg>
  ),
  reports: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <path d="M4 19h16" />
      <rect x="6" y="10" width="3" height="6" rx="0.5" />
      <rect x="11" y="6" width="3" height="10" rx="0.5" />
      <rect x="16" y="12" width="3" height="4" rx="0.5" />
    </svg>
  ),
  download: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <path d="M12 4v11" />
      <polyline points="8 11 12 15 16 11" />
      <path d="M4 19h16" />
    </svg>
  ),
  info: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4M12 8h.01" />
    </svg>
  ),
  menu: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  ),
  sidebar: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="9" y1="3" x2="9" y2="21" />
    </svg>
  ),
  logout: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  ),
  lock: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  ),
  wifiOff: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <line x1="1" y1="1" x2="23" y2="23" />
      <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55" />
      <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39" />
      <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
      <line x1="12" y1="20" x2="12.01" y2="20" />
    </svg>
  ),
  check: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <polyline points="20 6 9 17 4 12" />
    </svg>
  ),
  plus: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  ),
  x: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  ),
  swap: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <polyline points="17 1 21 5 17 9" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <polyline points="7 23 3 19 7 15" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </svg>
  ),
  shield: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
    </svg>
  ),
  copy: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  ),
  tv: (cls?: string) => (
    <svg {...iconProps(cls)}>
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <line x1="8" y1="21" x2="16" y2="21" />
      <line x1="12" y1="17" x2="12" y2="21" />
      <path d="M7 10h4M13 10h4M7 13h6" />
    </svg>
  ),
}
