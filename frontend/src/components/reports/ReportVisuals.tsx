import type React from 'react'
import { useState } from 'react'
import { useOptionalLanguage } from '../../i18n'
import { PORTAL_HI } from '../../i18n/portalCopy'
import type {
  DailyReportPoint,
  DataQualityWarning,
  HourlyReportPoint,
  IntakeCohortMetrics,
  MetricStats,
  ObservationStatus,
  ReportingProvenanceClass,
} from '../../types/reports'
import { PartnerBadge, PartnerIcon, type PartnerTone } from '../partner/PartnerPrimitives'

/** Formats duration in seconds honestly: null/undefined ALWAYS render as '—', never '0'. */
export function formatDurationSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—'
  const rounded = Math.round(seconds)
  if (rounded < 60) return `${rounded}s`
  const mins = Math.floor(rounded / 60)
  const rem = rounded % 60
  if (mins < 60) {
    return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`
  }
  const hrs = Math.floor(mins / 60)
  const remMins = mins % 60
  return remMins === 0 ? `${hrs}h` : `${hrs}h ${remMins}m`
}

/** Formats rate [0,1] honestly: null/undefined ALWAYS render as '—', never '0%'. */
export function formatRatePercent(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return '—'
  return `${(rate * 100).toFixed(1)}%`
}

export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return Math.round(value).toLocaleString('en-IN')
}

export function getTodayInTimezone(timeZone: string | null | undefined): string {
  try {
    const tz = (timeZone || 'UTC').trim() || 'UTC'
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date())
    const y = parts.find((p) => p.type === 'year')?.value
    const m = parts.find((p) => p.type === 'month')?.value
    const d = parts.find((p) => p.type === 'day')?.value
    if (y && m && d) return `${y}-${m}-${d}`
  } catch {
    // Invalid IANA timezone falls back explicitly to UTC
  }
  return new Date().toISOString().slice(0, 10)
}

export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return dt.toISOString().slice(0, 10)
}

export function inclusiveDaysBetween(startIso: string, endIso: string): number {
  const [sy, sm, sd] = startIso.split('-').map(Number)
  const [ey, em, ed] = endIso.split('-').map(Number)
  const startMs = Date.UTC(sy, sm - 1, sd)
  const endMs = Date.UTC(ey, em - 1, ed)
  return Math.floor((endMs - startMs) / 86_400_000) + 1
}

export function formatShortDay(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  if (!y || !m || !d) return isoDate
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
  })
}

export function formatProvenanceClassLabel(
  pc: ReportingProvenanceClass,
  isHi = false
): string {
  switch (pc) {
    case 'fully_simulated_fixture':
      return isHi ? 'सिमुलेटेड डेटा' : 'Simulated fixture'
    case 'mixed_provenance':
      return isHi ? 'मिश्रित स्रोत' : 'Mixed provenance'
    default:
      return isHi ? 'गैर-सिमुलेटेड' : 'Non-simulated'
  }
}

export function provenanceTone(pc: ReportingProvenanceClass): PartnerTone {
  switch (pc) {
    case 'fully_simulated_fixture':
      return 'warn'
    case 'mixed_provenance':
      return 'err'
    default:
      return 'info'
  }
}

export const MetricStatusBadge: React.FC<{
  status: ObservationStatus
  sampleCount?: number
}> = ({ status, sampleCount }) => {
  const isHi = useOptionalLanguage()?.language === 'hi'
  if (status === 'sufficient') {
    return null
  }
  if (status === 'insufficient_sample') {
    return (
      <PartnerBadge tone="warn">
        {isHi ? 'कम डेटा' : 'Low sample'}
        {sampleCount !== undefined ? ` · n=${sampleCount}` : ''}
      </PartnerBadge>
    )
  }
  if (status === 'no_valid_observations') {
    return <PartnerBadge tone="err">{isHi ? 'मान्य डेटा नहीं' : 'No valid data'}</PartnerBadge>
  }
  return <PartnerBadge tone="neutral">{isHi ? 'कोई गतिविधि नहीं' : 'No activity'}</PartnerBadge>
}

export function formatWarningTitle(code: string, isHi = false): string {
  switch (code) {
    case 'non_production_environment':
      return isHi ? 'गैर-प्रोडक्शन परिवेश' : 'Non-production environment'
    case 'simulated_fixture_included':
    case 'simulated_facility':
      return isHi ? 'सिमुलेटेड फ़िक्सचर डेटा' : 'Simulated fixture data'
    case 'mixed_provenance_facility':
    case 'mixed_provenance_included':
      return isHi ? 'मिश्रित डेटा स्रोत' : 'Mixed data sources'
    case 'legacy_sessions_without_issued_date':
      return isHi ? 'पुराने रिकॉर्ड शामिल नहीं' : 'Historical records excluded'
    case 'invalid_timezone_fallback':
    case 'timezone_fallback_applied':
      return isHi ? 'फ़ॉलबैक समय क्षेत्र लागू' : 'Timezone fallback applied'
    case 'missing_timestamp_anomalies':
      return isHi ? 'अधूरे टाइमस्टैम्प' : 'Missing timestamps'
    case 'negative_duration_anomalies':
      return isHi ? 'अमान्य अवधि शामिल नहीं' : 'Invalid durations excluded'
    case 'missing_first_call_events':
      return isHi ? 'पहली कॉल के रिकॉर्ड उपलब्ध नहीं' : 'Missing first-call records'
    case 'unknown_completion_counter':
      return isHi ? 'बिना काउंटर वाले पूर्ण सत्र' : 'Unattributed completions'
    case 'duplicate_terminal_events':
      return isHi ? 'दोहरे समापन ईवेंट' : 'Duplicate closing events'
    case 'conflicting_terminal_events':
      return isHi ? 'परस्पर विरोधी समापन ईवेंट' : 'Conflicting closing events'
    case 'duplicate_start_events':
      return isHi ? 'दोहरे प्रारंभ ईवेंट' : 'Duplicate start events'
    case 'duplicate_handoff_events':
      return isHi ? 'दोहरे हैंड ऑफ़ ईवेंट' : 'Duplicate handoff events'
    default: {
      const cleaned = code.replace(/_/g, ' ').trim()
      if (cleaned) return cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
      return isHi ? 'डेटा सूचना' : 'Data notice'
    }
  }
}

export function formatBasisLabel(basis: string, isHi = false): string {
  switch (basis) {
    case 'issued_date':
      return isHi ? 'जारी तिथि' : 'Issue date'
    case 'completed_at':
      return isHi ? 'पूर्णता समय' : 'Completion time'
    case 'live':
    case 'generated_at':
      return isHi ? 'अभी लाइव' : 'Live now'
    case 'posture':
      return isHi ? 'निर्देशिका स्थिति' : 'Directory status'
    default:
      return basis
  }
}

export const MetricHelpTip: React.FC<{
  label: string
  children: React.ReactNode
}> = ({ label, children }) => {
  const isHi = useOptionalLanguage()?.language === 'hi'
  const [open, setOpen] = useState(false)
  const tipId = `tip-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  return (
    <span className="relative inline-flex items-center align-middle">
      <button
        type="button"
        aria-label={isHi ? `${label} का विवरण देखें` : `Explain ${label}`}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false)
        }}
        className="w-4 h-4 rounded-full inline-flex items-center justify-center text-[var(--qb-text-muted)] hover:text-[var(--qb-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] cursor-pointer shrink-0"
      >
        {PartnerIcon.info('w-3.5 h-3.5')}
      </button>
      {open && (
        <span
          id={tipId}
          role="tooltip"
          className="absolute z-40 left-1/2 -translate-x-1/2 bottom-[calc(100%+6px)] w-[240px] max-w-[78vw] px-2.5 py-2 rounded-[7px] bg-[var(--qb-btn-dark-bg)] text-[var(--qb-btn-dark-ink)] text-[11px] leading-snug font-normal shadow-lg pointer-events-none"
        >
          {children}
        </span>
      )}
    </span>
  )
}

export const ReportKpiTile: React.FC<{
  label: string
  value: string
  basis: string
  subline?: React.ReactNode
  badge?: React.ReactNode
  helpText?: string
  testId?: string
}> = ({ label, value, basis, subline, badge, helpText, testId }) => {
  const isHi = useOptionalLanguage()?.language === 'hi'
  const basisLabel = formatBasisLabel(basis)
  const basisHiMap: Record<string, string> = {
    'Issue date': 'जारी तिथि',
    'Completion time': 'पूर्णता समय',
    'Live now': 'अभी लाइव',
    'Directory status': 'निर्देशिका स्थिति',
  }
  return (
    <div
      data-testid={testId}
      className="bg-[var(--qb-surface)] border border-[var(--qb-border)] rounded-[10px] p-3.5 sm:p-4 flex flex-col gap-1.5 sm:gap-2 min-w-0"
    >
      <div className="flex flex-wrap items-start justify-between gap-1.5 min-w-0">
        <span className="inline-flex items-center gap-1 text-[11.5px] sm:text-[12px] font-medium text-[var(--qb-text-secondary)] leading-snug min-w-0">
          <span>{label}</span>
          {helpText && <MetricHelpTip label={label}>{helpText}</MetricHelpTip>}
        </span>
        <span className="text-[10px] font-medium px-1.5 py-[1px] rounded border border-[var(--qb-border)] bg-[var(--qb-surface-subtle)] text-[var(--qb-text-muted)] shrink-0">
          {isHi ? (basisHiMap[basisLabel] ?? basisLabel) : basisLabel}
        </span>
      </div>
      <div className="flex flex-wrap items-baseline gap-1.5 sm:gap-2 min-w-0">
        <span className="font-mono-num text-[21px] sm:text-[26px] font-semibold tracking-tight text-[var(--qb-text)] leading-none">
          {value}
        </span>
        {badge}
      </div>
      {subline && (
        <div className="text-[11px] sm:text-[11.5px] text-[var(--qb-text-muted)] leading-snug">
          {subline}
        </div>
      )}
    </div>
  )
}

export function describeMetricStatSubline(
  stat: MetricStats,
  prefix?: string,
  isHi = false
): string {
  const parts: string[] = []
  if (prefix) parts.push(prefix)
  if (stat.status === 'no_activity') {
    parts.push(isHi ? 'इस अवधि में कोई पूर्ण सत्र नहीं' : 'No completed sessions in window')
  } else if (stat.status === 'no_valid_observations') {
    parts.push(isHi ? '0 मान्य रिकॉर्ड' : '0 valid observations')
  } else {
    parts.push(`n=${formatCount(stat.sample_count)}`)
    if (stat.is_low_sample) {
      parts.push(
        isHi
          ? `न्यूनतम सीमा से कम (${stat.low_sample_threshold})`
          : `below threshold (${stat.low_sample_threshold})`
      )
    }
  }
  const excluded = stat.excluded_missing_count + stat.excluded_negative_count
  if (excluded > 0) {
    parts.push(isHi ? `${formatCount(excluded)} बाहर रखे गए` : `${formatCount(excluded)} excluded`)
  }
  return parts.join(' · ')
}

export const ReportWarningsBanner: React.FC<{
  warnings: DataQualityWarning[]
  testId?: string
}> = ({ warnings, testId }) => {
  const isHi = useOptionalLanguage()?.language === 'hi'
  if (!warnings.length) return null
  return (
    <div
      data-testid={testId}
      className="space-y-2"
      aria-label={isHi ? 'डेटा गुणवत्ता और टेलीमेट्री सूचनाएँ' : 'Data quality and telemetry notices'}
    >
      {warnings.map((w) => {
        const isWarn = w.severity === 'warning'
        const rawTitle = formatWarningTitle(w.code)
        const title = isHi ? (PORTAL_HI[rawTitle] ?? rawTitle) : rawTitle
        const message =
          isHi && w.code === 'non_production_environment'
            ? 'यह डेटा गैर-प्रोडक्शन (डेव/टेस्ट/यूएटी) वातावरण में बनाया गया है। इसे वास्तविक सार्वजनिक उपयोग न मानें।'
            : w.message
        return (
          <div
            key={`${w.code}-${w.count ?? 'na'}`}
            role="status"
            className={`px-3.5 py-2.5 rounded-[8px] border text-[12px] flex items-start gap-2.5 ${
              isWarn
                ? 'bg-[var(--qb-warn-bg)] border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)]'
                : 'bg-[var(--ctrl-info-bg)] border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)]'
            }`}
          >
            <span className="shrink-0 mt-[1px]">
              {isWarn ? PartnerIcon.alert('w-4 h-4') : PartnerIcon.info('w-4 h-4')}
            </span>
            <span className="min-w-0 leading-relaxed">
              <span className="font-semibold">{title}:</span> {message}
            </span>
          </div>
        )
      })}
    </div>
  )
}

export const OutcomeDistributionBar: React.FC<{
  cohort: IntakeCohortMetrics
}> = ({ cohort }) => {
  const isHi = useOptionalLanguage()?.language === 'hi'
  const total = cohort.total_issued
  const segments = [
    { key: 'completed', label: isHi ? 'पूर्ण' : 'Completed', count: cohort.completed_count, color: 'var(--qb-accent)' },
    { key: 'in_flight', label: isHi ? 'प्रक्रिया में' : 'In flight', count: cohort.in_flight_count, color: 'var(--ctrl-info-ink)' },
    { key: 'cancelled', label: isHi ? 'रद्द' : 'Cancelled', count: cohort.cancelled_count, color: 'var(--qb-warn-ink)' },
    { key: 'no_show', label: isHi ? 'अनुपस्थित' : 'No-show', count: cohort.no_show_count, color: 'var(--qb-err-ink)' },
  ]

  if (total === 0) {
    return (
      <div className="py-6 text-center text-[13px] text-[var(--qb-text-muted)]">
        {isHi
          ? 'इस अवधि में कोई टोकन जारी नहीं हुआ।'
          : 'No tokens issued in this intake-cohort window.'}
      </div>
    )
  }

  return (
    <div className="space-y-3" data-testid="outcome-distribution-chart">
      <div
        className="w-full h-3.5 rounded-full overflow-hidden flex bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)]"
        role="img"
        aria-label={
          isHi
            ? `${total} जारी टोकन के परिणाम: ${cohort.completed_count} पूर्ण, ${cohort.in_flight_count} प्रक्रिया में, ${cohort.cancelled_count} रद्द, ${cohort.no_show_count} अनुपस्थित`
            : `Intake outcomes for ${total} issued tokens: ${cohort.completed_count} completed, ${cohort.in_flight_count} in flight, ${cohort.cancelled_count} cancelled, ${cohort.no_show_count} no-show`
        }
      >
        {segments.map((seg) => {
          if (seg.count <= 0) return null
          const pct = (seg.count / total) * 100
          return (
            <div
              key={seg.key}
              style={{ width: `${pct}%`, backgroundColor: seg.color }}
              title={`${seg.label}: ${formatCount(seg.count)} (${pct.toFixed(1)}%)`}
            />
          )
        })}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {segments.map((seg) => {
          const pct = total > 0 ? (seg.count / total) * 100 : 0
          return (
            <div
              key={seg.key}
              className="rounded-[8px] border border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/60 px-3 py-2"
            >
              <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--qb-text-secondary)]">
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: seg.color }}
                />
                <span>{seg.label}</span>
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="font-mono-num text-[15px] font-semibold text-[var(--qb-text)]">
                  {formatCount(seg.count)}
                </span>
                <span className="font-mono-num text-[11px] text-[var(--qb-text-muted)]">
                  {pct.toFixed(1)}%
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export const DailyActivityChart: React.FC<{
  items: DailyReportPoint[]
  timezone: string
}> = ({ items, timezone }) => {
  const isHi = useOptionalLanguage()?.language === 'hi'
  const [activeIdx, setActiveIdx] = useState<number | null>(null)
  const hasAny = items.some((p) => p.intake_issued_count > 0 || p.completed_activity_count > 0)
  const maxVal = Math.max(
    1,
    ...items.map((p) => Math.max(p.intake_issued_count, p.completed_activity_count))
  )

  if (!items.length || !hasAny) {
    return (
      <div className="py-10 text-center text-[13px] text-[var(--qb-text-muted)]">
        {isHi
          ? `इस अवधि (${timezone}) में कोई दैनिक गतिविधि दर्ज नहीं है।`
          : `No daily issued or completed activity recorded in this window (${timezone}).`}
      </div>
    )
  }

  const width = 760
  const height = 220
  const padL = 42
  const padR = 14
  const padT = 14
  const padB = 34
  const innerW = width - padL - padR
  const innerH = height - padT - padB
  const step = innerW / items.length
  const barW = Math.max(2, Math.min(18, step * 0.36))
  const labelStride = Math.max(1, Math.ceil(items.length / 8))
  const activePoint = activeIdx !== null ? items[activeIdx] : null

  return (
    <div className="space-y-3" data-testid="daily-activity-chart">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--qb-text-secondary)]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 rounded-[2px] bg-[var(--ctrl-info-ink)]"
            />
            {isHi ? 'जारी टोकन' : 'Issued tokens'}{' '}
            <span className="text-[var(--qb-text-muted)]">
              {isHi ? '(जारी तिथि से)' : '(by issue date)'}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 rounded-[2px] bg-[var(--qb-accent)]"
            />
            {isHi ? 'पूर्ण सेवाएँ' : 'Completed services'}{' '}
            <span className="text-[var(--qb-text-muted)]">
              {isHi ? '(पूर्णता समय से)' : '(by completion time)'}
            </span>
          </span>
        </div>
        <span className="font-mono-num text-[11px] text-[var(--qb-text-muted)]">
          {timezone} · {items.length} {isHi ? 'दिन' : `day${items.length === 1 ? '' : 's'}`}
        </span>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[320px] h-[220px] block"
          role="img"
          aria-label={
            isHi
              ? `${timezone} में ${items.length} दिनों का दैनिक गतिविधि चार्ट`
              : `Daily activity chart across ${items.length} days in ${timezone}`
          }
        >
          {[0, 0.5, 1].map((tick) => {
            const y = padT + innerH * (1 - tick)
            const val = Math.round(maxVal * tick)
            return (
              <g key={tick}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="var(--qb-border)"
                  strokeDasharray={tick === 0 ? undefined : '3 3'}
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill="var(--qb-text-muted)"
                  fontSize="10"
                  className="font-mono-num"
                >
                  {val}
                </text>
              </g>
            )
          })}

          {items.map((pt, idx) => {
            const cx = padL + idx * step + step / 2
            const issuedH = (pt.intake_issued_count / maxVal) * innerH
            const compH = (pt.completed_activity_count / maxVal) * innerH
            const isSelected = activeIdx === idx
            return (
              <g
                key={pt.local_date}
                tabIndex={0}
                role="button"
                aria-label={
                  isHi
                    ? `${pt.local_date}: ${pt.intake_issued_count} जारी, ${pt.completed_activity_count} पूर्ण`
                    : `${pt.local_date}: ${pt.intake_issued_count} issued, ${pt.completed_activity_count} completed`
                }
                onMouseEnter={() => setActiveIdx(idx)}
                onFocus={() => setActiveIdx(idx)}
                onMouseLeave={() => setActiveIdx(null)}
                onBlur={() => setActiveIdx(null)}
                className="outline-none cursor-pointer"
              >
                <rect
                  x={padL + idx * step}
                  y={padT}
                  width={step}
                  height={innerH}
                  fill={isSelected ? 'var(--qb-surface-subtle)' : 'transparent'}
                />
                {issuedH > 0 && (
                  <rect
                    x={cx - barW - 0.5}
                    y={padT + innerH - issuedH}
                    width={barW}
                    height={issuedH}
                    rx="1.5"
                    fill="var(--ctrl-info-ink)"
                    opacity={isSelected ? 1 : 0.85}
                  />
                )}
                {compH > 0 && (
                  <rect
                    x={cx + 0.5}
                    y={padT + innerH - compH}
                    width={barW}
                    height={compH}
                    rx="1.5"
                    fill="var(--qb-accent)"
                    opacity={isSelected ? 1 : 0.9}
                  />
                )}
                {(idx % labelStride === 0 || idx === items.length - 1) && (
                  <text
                    x={cx}
                    y={height - 10}
                    textAnchor="middle"
                    fill="var(--qb-text-muted)"
                    fontSize="10"
                    className="font-mono-num"
                  >
                    {formatShortDay(pt.local_date)}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      </div>

      <div
        className="min-h-[28px] px-3 py-1.5 rounded-[7px] bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] text-[11.5px] text-[var(--qb-text-secondary)] flex flex-wrap items-center gap-x-4 gap-y-1"
        aria-live="polite"
      >
        {activePoint ? (
          <>
            <span className="font-mono-num font-semibold text-[var(--qb-text)]">
              {activePoint.local_date}
            </span>
            <span>
              {isHi ? 'जारी:' : 'Issued:'} {formatCount(activePoint.intake_issued_count)}
            </span>
            <span>
              {isHi ? 'पूर्ण सेवाएँ:' : 'Completed activity:'}{' '}
              {formatCount(activePoint.completed_activity_count)}
            </span>
            <span>
              {isHi ? 'पूर्णता दर:' : 'Intake completion rate:'}{' '}
              {formatRatePercent(activePoint.intake_completion_rate.rate)}
            </span>
            <span>
              {isHi ? 'औसत प्रतीक्षा:' : 'Avg wait:'}{' '}
              {formatDurationSeconds(activePoint.total_queue_wait.avg_seconds)}
              {activePoint.total_queue_wait.is_low_sample
                ? isHi
                  ? ` (कम डेटा n=${activePoint.total_queue_wait.sample_count})`
                  : ` (low sample n=${activePoint.total_queue_wait.sample_count})`
                : ''}
            </span>
          </>
        ) : (
          <span className="text-[var(--qb-text-muted)]">
            {isHi
              ? 'उस दिन की संख्या और प्रतीक्षा आँकड़े देखने के लिए किसी बार पर होवर या फ़ोकस करें।'
              : 'Hover or focus a day bar to inspect cohort volume, completion activity, and wait stats.'}
          </span>
        )}
      </div>
    </div>
  )
}

export const HourlyActivityChart: React.FC<{
  items: HourlyReportPoint[]
  timezone: string
}> = ({ items, timezone }) => {
  const isHi = useOptionalLanguage()?.language === 'hi'
  const [activeIdx, setActiveIdx] = useState<number | null>(null)
  const hasAny = items.some((p) => p.checked_in_count > 0 || p.completed_activity_count > 0)
  const maxVal = Math.max(
    1,
    ...items.map((p) => Math.max(p.checked_in_count, p.completed_activity_count))
  )

  if (!items.length || !hasAny) {
    return (
      <div className="py-10 text-center text-[13px] text-[var(--qb-text-muted)]">
        {isHi
          ? `इस पृष्ठ (${timezone}) पर कोई प्रति-घंटा गतिविधि दर्ज नहीं है।`
          : `No hourly check-in or completion activity recorded on this page (${timezone}).`}
      </div>
    )
  }

  const width = 760
  const height = 210
  const padL = 42
  const padR = 14
  const padT = 14
  const padB = 34
  const innerW = width - padL - padR
  const innerH = height - padT - padB
  const step = innerW / items.length
  const barW = Math.max(1.5, Math.min(14, step * 0.36))
  const labelStride = Math.max(1, Math.ceil(items.length / 8))
  const activePoint = activeIdx !== null ? items[activeIdx] : null

  return (
    <div className="space-y-3" data-testid="hourly-activity-chart">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--qb-text-secondary)]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 rounded-[2px] bg-[var(--ctrl-info-ink)]"
            />
            {isHi ? 'चेक-इन' : 'Checked in'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 rounded-[2px] bg-[var(--qb-accent)]"
            />
            {isHi ? 'पूर्ण सेवाएँ' : 'Completed services'}
          </span>
        </div>
        <span className="font-mono-num text-[11px] text-[var(--qb-text-muted)]">
          {isHi ? `DST-सुरक्षित UTC बकेट · ${timezone}` : `DST-safe UTC buckets · ${timezone}`}
        </span>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[320px] h-[210px] block"
          role="img"
          aria-label={
            isHi
              ? `${timezone} में ${items.length} बकेट के साथ प्रति-घंटा गतिविधि चार्ट`
              : `Hourly activity chart with ${items.length} buckets in ${timezone}`
          }
        >
          {[0, 0.5, 1].map((tick) => {
            const y = padT + innerH * (1 - tick)
            return (
              <g key={tick}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="var(--qb-border)"
                  strokeDasharray={tick === 0 ? undefined : '3 3'}
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill="var(--qb-text-muted)"
                  fontSize="10"
                  className="font-mono-num"
                >
                  {Math.round(maxVal * tick)}
                </text>
              </g>
            )
          })}

          {items.map((pt, idx) => {
            const cx = padL + idx * step + step / 2
            const ciH = (pt.checked_in_count / maxVal) * innerH
            const compH = (pt.completed_activity_count / maxVal) * innerH
            const isSelected = activeIdx === idx
            const hh = String(pt.local_hour).padStart(2, '0')
            return (
              <g
                key={pt.bucket_start_utc}
                tabIndex={0}
                role="button"
                aria-label={
                  isHi
                    ? `${pt.local_date} ${hh}:00 ${pt.utc_offset_label}: ${pt.checked_in_count} चेक-इन, ${pt.completed_activity_count} पूर्ण`
                    : `${pt.local_date} ${hh}:00 ${pt.utc_offset_label}: ${pt.checked_in_count} checked in, ${pt.completed_activity_count} completed`
                }
                onMouseEnter={() => setActiveIdx(idx)}
                onFocus={() => setActiveIdx(idx)}
                onMouseLeave={() => setActiveIdx(null)}
                onBlur={() => setActiveIdx(null)}
                className="outline-none cursor-pointer"
              >
                <rect
                  x={padL + idx * step}
                  y={padT}
                  width={step}
                  height={innerH}
                  fill={isSelected ? 'var(--qb-surface-subtle)' : 'transparent'}
                />
                {ciH > 0 && (
                  <rect
                    x={cx - barW - 0.5}
                    y={padT + innerH - ciH}
                    width={barW}
                    height={ciH}
                    rx="1"
                    fill="var(--ctrl-info-ink)"
                  />
                )}
                {compH > 0 && (
                  <rect
                    x={cx + 0.5}
                    y={padT + innerH - compH}
                    width={barW}
                    height={compH}
                    rx="1"
                    fill="var(--qb-accent)"
                  />
                )}
                {(idx % labelStride === 0 || idx === items.length - 1) && (
                  <text
                    x={cx}
                    y={height - 10}
                    textAnchor="middle"
                    fill="var(--qb-text-muted)"
                    fontSize="10"
                    className="font-mono-num"
                  >
                    {hh}:00
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      </div>

      <div
        className="min-h-[28px] px-3 py-1.5 rounded-[7px] bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] text-[11.5px] text-[var(--qb-text-secondary)] flex flex-wrap items-center gap-x-4 gap-y-1"
        aria-live="polite"
      >
        {activePoint ? (
          <>
            <span className="font-mono-num font-semibold text-[var(--qb-text)]">
              {activePoint.local_date} {String(activePoint.local_hour).padStart(2, '0')}:00 (
              {activePoint.utc_offset_label})
            </span>
            <span>
              {isHi ? 'चेक-इन:' : 'Checked in:'} {formatCount(activePoint.checked_in_count)}
            </span>
            <span>
              {isHi ? 'पूर्ण:' : 'Completed:'} {formatCount(activePoint.completed_activity_count)}
            </span>
            <span>
              {isHi ? 'औसत प्रतीक्षा:' : 'Avg wait:'}{' '}
              {formatDurationSeconds(activePoint.total_queue_wait.avg_seconds)}
            </span>
          </>
        ) : (
          <span className="text-[var(--qb-text-muted)]">
            {isHi
              ? 'उस घंटे की संख्या और समय क्षेत्र ऑफ़सेट देखने के लिए किसी बार पर होवर या फ़ोकस करें।'
              : 'Hover or focus an hour bar to inspect local offset (preserves repeated DST hours) and counts.'}
          </span>
        )}
      </div>
    </div>
  )
}
