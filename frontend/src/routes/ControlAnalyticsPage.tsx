import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import { fetchAdminAnalyticsFacilities, fetchAdminAnalyticsOverview } from '../api/reports'
import {
  PartnerBadge,
  PartnerIcon,
  PartnerPanel,
  partnerBtn,
  partnerBtnSm,
  partnerInput,
  partnerSelect,
} from '../components/partner/PartnerPrimitives'
import {
  describeMetricStatSubline,
  formatCount,
  formatDurationSeconds,
  formatProvenanceClassLabel,
  formatRatePercent,
  getTodayInTimezone,
  inclusiveDaysBetween,
  MetricHelpTip,
  MetricStatusBadge,
  provenanceTone,
  ReportKpiTile,
  ReportWarningsBanner,
  shiftIsoDate,
} from '../components/reports/ReportVisuals'
import type {
  AdminAnalyticsFacilitiesResponse,
  AdminAnalyticsOverviewResponse,
  ProvenanceScopedTotals,
} from '../types/reports'

type DatePreset = 'today' | '7d' | '30d' | 'custom'
const PAGE_SIZE = 20

const IsolatedProvenanceSection: React.FC<{
  data: ProvenanceScopedTotals
  title: string
  description: string
  testId: string
}> = ({ data, title, description, testId }) => (
  <PartnerPanel className="p-4 sm:p-5 space-y-3 border-[var(--qb-warn-line)]/80">
    <div data-testid={testId} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-semibold text-[var(--qb-text)]">{title}</h3>
            <PartnerBadge tone={provenanceTone(data.provenance_classification)}>
              {formatProvenanceClassLabel(data.provenance_classification)} ·{' '}
              {formatCount(data.facility_count)} facilit{data.facility_count === 1 ? 'y' : 'ies'}
            </PartnerBadge>
          </div>
          <p className="text-[12px] text-[var(--qb-text-muted)] mt-0.5">{description}</p>
        </div>
        <PartnerBadge tone="neutral">Excluded from non-simulated totals</PartnerBadge>
      </div>

      <div className="grid grid-cols-1 min-[480px]:grid-cols-2 sm:grid-cols-4 gap-2.5">
        <ReportKpiTile
          label="Issued tokens"
          value={formatCount(data.intake_cohort.total_issued)}
          basis="issued_date"
          subline={`Rate ${formatRatePercent(data.intake_cohort.completion_rate.rate)}`}
        />
        <ReportKpiTile
          label="Completed services"
          value={formatCount(data.completion_activity.completed_sessions)}
          basis="completed_at"
        />
        <ReportKpiTile
          label="Avg wait"
          value={formatDurationSeconds(data.completion_activity.total_queue_wait.avg_seconds)}
          basis="completed_at"
          subline={describeMetricStatSubline(data.completion_activity.total_queue_wait)}
        />
        <ReportKpiTile
          label="Staffed / Active"
          value={`${formatCount(data.current_snapshot.staffed_active_counters_now)} / ${formatCount(data.current_snapshot.active_counters_now)}`}
          basis="live"
          subline={`${formatCount(data.current_snapshot.unstaffed_active_counters_now)} unstaffed`}
        />
      </div>
    </div>
  </PartnerPanel>
)

export const ControlAnalyticsPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].control.pages
  const [preset, setPreset] = useState<DatePreset>('7d')
  const [startDate, setStartDate] = useState<string>(() =>
    shiftIsoDate(getTodayInTimezone('UTC'), -6)
  )
  const [endDate, setEndDate] = useState<string>(() => getTodayInTimezone('UTC'))
  const [includeSimulated, setIncludeSimulated] = useState<boolean>(false)
  const [includeMixed, setIncludeMixed] = useState<boolean>(false)
  const [partnershipFilter, setPartnershipFilter] = useState<string>('')
  const [publicationFilter, setPublicationFilter] = useState<string>('')
  const [provenanceFilter, setProvenanceFilter] = useState<string>('')
  const [offset, setOffset] = useState<number>(0)

  const [overview, setOverview] = useState<AdminAnalyticsOverviewResponse | null>(null)
  const [facilities, setFacilities] = useState<AdminAnalyticsFacilitiesResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<{ status?: number; message: string } | null>(null)
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null)
  const [isStale, setIsStale] = useState<boolean>(false)

  const seqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    document.title = 'Analytics — Control Center — QueuelessBharat'
  }, [])

  const applyPreset = (next: DatePreset) => {
    setPreset(next)
    const today = getTodayInTimezone('UTC')
    if (next === 'today') {
      setStartDate(today)
      setEndDate(today)
    } else if (next === '7d') {
      setStartDate(shiftIsoDate(today, -6))
      setEndDate(today)
    } else if (next === '30d') {
      setStartDate(shiftIsoDate(today, -29))
      setEndDate(today)
    }
    setOffset(0)
  }

  const rangeError = useMemo(() => {
    if (!startDate || !endDate) return 'Both start date and end date are required.'
    if (startDate > endDate) return 'Start date must not be after end date.'
    const days = inclusiveDaysBetween(startDate, endDate)
    if (days > 93) return `Date range cannot exceed 93 inclusive days (selected ${days}).`
    return null
  }, [startDate, endDate])

  const loadAnalytics = useCallback(async () => {
    if (rangeError) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const seq = ++seqRef.current

    setLoading(true)
    setError(null)
    try {
      const [ov, fac] = await Promise.all([
        fetchAdminAnalyticsOverview(
          {
            startDate,
            endDate,
            includeSimulated,
            includeMixedProvenance: includeMixed,
          },
          controller.signal
        ),
        fetchAdminAnalyticsFacilities(
          {
            startDate,
            endDate,
            includeSimulated,
            includeMixedProvenance: includeMixed,
            partnershipStatus: partnershipFilter || undefined,
            publicationStatus: publicationFilter || undefined,
            dataProvenance: provenanceFilter || undefined,
            limit: PAGE_SIZE,
            offset,
          },
          controller.signal
        ),
      ])
      if (seq !== seqRef.current) return
      setOverview(ov)
      setFacilities(fac)
      setLastFetchedAt(Date.now())
      setIsStale(false)
    } catch (err) {
      if (controller.signal.aborted || seq !== seqRef.current) return
      if (err instanceof ApiError) {
        const msg =
          err.status === 429
            ? `Analytics rate limit reached. Retry in ${err.retryAfterSeconds ?? 15}s.`
            : err.detail || err.message
        setError({ status: err.status, message: msg })
      } else {
        setError({
          message: err instanceof Error ? err.message : 'Unable to load platform analytics.',
        })
      }
      setOverview(null)
      setFacilities(null)
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }, [
    rangeError,
    startDate,
    endDate,
    includeSimulated,
    includeMixed,
    partnershipFilter,
    publicationFilter,
    provenanceFilter,
    offset,
  ])

  useEffect(() => {
    void loadAnalytics()
    return () => {
      abortRef.current?.abort()
    }
  }, [loadAnalytics])

  useEffect(() => {
    if (!lastFetchedAt) return
    const timer = window.setInterval(() => {
      if (Date.now() - lastFetchedAt > 60_000) setIsStale(true)
    }, 10_000)
    return () => window.clearInterval(timer)
  }, [lastFetchedAt])

  const posture = overview?.directory_posture
  const prov = overview?.provenance_summary
  const intake = overview?.intake_cohort
  const comp = overview?.completion_activity
  const snap = overview?.current_snapshot

  return (
    <div className="space-y-5 min-w-0" data-testid="control-analytics-page">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-[20px] sm:text-[22px] font-semibold tracking-tight text-[var(--qb-text)]">
              {wc.analyticsTitle}
            </h1>
            <PartnerBadge tone="info">{pt('Non-simulated totals isolated')}</PartnerBadge>
            {overview && !overview.window.is_production_telemetry && (
              <PartnerBadge tone="warn">
                {isHi ? `गैर-प्रोडक्शन: ${overview.window.environment}` : `Non-production: ${overview.window.environment}`}
              </PartnerBadge>
            )}
            {isStale && <PartnerBadge tone="warn">{pt('Snapshot stale')}</PartnerBadge>}
          </div>
          <p className="text-[12.5px] text-[var(--qb-text-secondary)]">
            {isHi
              ? 'प्रत्येक केंद्र के स्थानीय समय क्षेत्र के अनुसार संचालन गतिविधि। डेवलपमेंट/UAT में गैर-सिम्युलेटेड रिकॉर्ड सत्यापित वास्तविक उपयोग नहीं हैं।'
              : "Cross-facility operational activity honoring each facility's resolved local timezone. Non-simulated records in development/UAT are not verified real-world adoption."}
          </p>
        </div>

        <button
          type="button"
          data-testid="btn-analytics-refresh"
          onClick={() => void loadAnalytics()}
          disabled={loading || !!rangeError}
          className={partnerBtn}
        >
          {PartnerIcon.refresh('w-3.5 h-3.5')}
          {pt('Refresh')}
        </button>
      </div>

      {/* Filters */}
      <PartnerPanel className="p-3.5 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-[var(--qb-text-muted)]">
              {pt('Date range')}
            </span>
            <div className="flex flex-wrap gap-1" role="group" aria-label={pt('Date range presets')}>
              {(
                [
                  { id: 'today', label: isHi ? 'आज' : 'Today' },
                  { id: '7d', label: isHi ? 'पिछले 7 दिन' : 'Last 7d' },
                  { id: '30d', label: isHi ? 'पिछले 30 दिन' : 'Last 30d' },
                  { id: 'custom', label: isHi ? 'कस्टम' : 'Custom' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={preset === item.id}
                  onClick={() => applyPreset(item.id)}
                  className={`min-h-[34px] px-2.5 rounded-[7px] border text-[12px] font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] ${
                    preset === item.id
                      ? 'bg-[var(--qb-accent-soft)] border-[var(--qb-ok-line)] text-[var(--qb-accent-soft-ink)] font-semibold'
                      : 'bg-[var(--qb-surface)] border-[var(--qb-border)] text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="analytics-start-date"
              className="block text-[11px] font-medium text-[var(--qb-text-muted)]"
            >
              {pt('Start date')}
            </label>
            <input
              id="analytics-start-date"
              type="date"
              value={startDate}
              onChange={(e) => {
                setPreset('custom')
                setStartDate(e.target.value)
                setOffset(0)
              }}
              className={`${partnerInput} min-h-[34px] w-[148px] font-mono-num text-[12px]`}
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="analytics-end-date"
              className="block text-[11px] font-medium text-[var(--qb-text-muted)]"
            >
              {pt('End date')}
            </label>
            <input
              id="analytics-end-date"
              type="date"
              value={endDate}
              onChange={(e) => {
                setPreset('custom')
                setEndDate(e.target.value)
                setOffset(0)
              }}
              className={`${partnerInput} min-h-[34px] w-[148px] font-mono-num text-[12px]`}
            />
          </div>

          <div className="flex flex-wrap items-center gap-4 pb-1.5">
            <label className="inline-flex items-center gap-2 text-[12px] text-[var(--qb-text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                data-testid="toggle-include-simulated"
                checked={includeSimulated}
                onChange={(e) => {
                  setIncludeSimulated(e.target.checked)
                  setOffset(0)
                }}
              />
              {pt('Show simulated section')}
            </label>
            <label className="inline-flex items-center gap-2 text-[12px] text-[var(--qb-text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                data-testid="toggle-include-mixed"
                checked={includeMixed}
                onChange={(e) => {
                  setIncludeMixed(e.target.checked)
                  setOffset(0)
                }}
              />
              {pt('Show mixed-provenance section')}
            </label>
          </div>
        </div>

        {rangeError && (
          <p role="alert" className="text-[12px] text-[var(--qb-err-ink)]">
            {rangeError}
          </p>
        )}
      </PartnerPanel>

      {/* Error */}
      {error && (
        <PartnerPanel className="p-6 border-[var(--qb-err-line)] bg-[var(--qb-err-bg)]/40">
          <div role="alert" data-testid="analytics-error" className="space-y-2">
            <div className="text-[14px] font-semibold text-[var(--qb-err-ink)]">
              {error.status === 403
                ? 'Administrator access required'
                : error.status === 401
                  ? 'Session expired'
                  : error.status === 429
                    ? 'Rate limit reached'
                    : error.status === 503
                      ? 'Analytics temporarily unavailable'
                      : 'Unable to load analytics'}
            </div>
            <p className="text-[13px] text-[var(--qb-text-secondary)]">{error.message}</p>
            <button type="button" onClick={() => void loadAnalytics()} className={partnerBtnSm}>
              Retry
            </button>
          </div>
        </PartnerPanel>
      )}

      {/* Warnings */}
      {overview && (
        <ReportWarningsBanner
          warnings={overview.data_quality.warnings}
          testId="analytics-warnings"
        />
      )}

      {/* Loading */}
      {loading && !overview && !error && (
        <div
          data-testid="analytics-loading"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
          aria-busy="true"
        >
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-[100px] rounded-[10px] border border-[var(--qb-border)] bg-[var(--qb-surface-subtle)] animate-pulse"
            />
          ))}
        </div>
      )}

      {overview && posture && prov && intake && comp && snap && !error && (
        <>
          {/* Non-simulated Operational Totals */}
          <section aria-labelledby="heading-nonsim-totals" className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="heading-nonsim-totals"
                  className="text-[13px] font-semibold text-[var(--qb-text)]"
                >
                  Non-Simulated Operational Totals
                </h2>
                <PartnerBadge tone="info">
                  {formatCount(prov.non_simulated_facilities)} non-simulated facilit
                  {prov.non_simulated_facilities === 1 ? 'y' : 'ies'}
                </PartnerBadge>
              </div>
              <span className="text-[11px] text-[var(--qb-text-muted)]">
                Simulated &amp; mixed-provenance records are never included in these totals.
              </span>
            </div>

            <div
              data-testid="analytics-nonsim-totals"
              className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 sm:gap-3"
            >
              <ReportKpiTile
                testId="admin-kpi-issued"
                label="Tokens issued"
                value={formatCount(intake.total_issued)}
                basis="issued_date"
                helpText="Total tokens issued within the selected date window across non-simulated facilities."
                subline={`${formatCount(intake.in_flight_count)} in flight`}
              />
              <ReportKpiTile
                testId="admin-kpi-completion-rate"
                label="Completion rate"
                value={formatRatePercent(intake.completion_rate.rate)}
                basis="issued_date"
                helpText="Denominator: finished outcomes only (Completed + Cancelled + No-show), excluding in-flight tokens."
                badge={
                  <MetricStatusBadge
                    status={intake.completion_rate.status}
                    sampleCount={intake.completion_rate.denominator_terminal}
                  />
                }
                subline={
                  intake.completion_rate.denominator_terminal === 0
                    ? 'No finished outcomes'
                    : `${formatCount(intake.completion_rate.numerator_completed)} ÷ ${formatCount(intake.completion_rate.denominator_terminal)} finished`
                }
              />
              <ReportKpiTile
                testId="admin-kpi-completed"
                label="Completed services"
                value={formatCount(comp.completed_sessions)}
                basis="completed_at"
                helpText="Sessions completed during the selected window across non-simulated facilities."
              />
              <ReportKpiTile
                label="Avg wait"
                value={formatDurationSeconds(comp.total_queue_wait.avg_seconds)}
                basis="completed_at"
                helpText="Average elapsed queue wait for completed sessions. Low samples can be skewed by outliers."
                badge={
                  <MetricStatusBadge
                    status={comp.total_queue_wait.status}
                    sampleCount={comp.total_queue_wait.sample_count}
                  />
                }
                subline={describeMetricStatSubline(comp.total_queue_wait)}
              />
              <ReportKpiTile
                label="Staffed / Active"
                value={`${formatCount(snap.staffed_active_counters_now)} / ${formatCount(snap.active_counters_now)}`}
                basis="live"
                helpText="Present-time count of active counters with authorized assigned staff versus total active counters."
                subline={`${formatCount(snap.unstaffed_active_counters_now)} unstaffed`}
              />
            </div>
          </section>

          {/* Overlapping Directory & Partnership Posture */}
          <section aria-labelledby="heading-posture" className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="heading-posture" className="text-[13px] font-semibold text-[var(--qb-text)]">
                Directory &amp; Partnership Posture
              </h2>
              <span className="text-[11px] text-[var(--qb-text-muted)]">
                Overlapping governance categories — do not sum into a single total.
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <ReportKpiTile
                label="Active partners"
                value={formatCount(posture.active_partners)}
                basis="posture"
              />
              <ReportKpiTile
                label="Published listings"
                value={formatCount(posture.published_listings)}
                basis="posture"
              />
              <ReportKpiTile
                label="Verified listings"
                value={formatCount(posture.verified_listings)}
                basis="posture"
              />
              <ReportKpiTile
                label="Onboarding"
                value={formatCount(posture.onboarding_partners)}
                basis="posture"
                subline={`${formatCount(posture.partner_requested)} requested`}
              />
              <ReportKpiTile
                label="Draft listings"
                value={formatCount(posture.draft_listings)}
                basis="posture"
                subline={`${formatCount(posture.archived_listings)} archived`}
              />
              <ReportKpiTile
                label="Unpartnered"
                value={formatCount(posture.unpartnered_facilities)}
                basis="posture"
                subline={`${formatCount(posture.suspended_partners)} suspended`}
              />
            </div>

            <div className="text-[11.5px] text-[var(--qb-text-muted)] px-1 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>{posture.overlap_note}</span>
              <span className="font-mono-num">
                Inventory by provenance (mutually exclusive): {prov.non_simulated_facilities}{' '}
                non-simulated · {prov.mixed_provenance_facilities} mixed ·{' '}
                {prov.fully_simulated_facilities} simulated
              </span>
            </div>
          </section>

          {/* Separate Simulated / Mixed Sections */}
          {overview.simulated_totals && (
            <IsolatedProvenanceSection
              testId="analytics-simulated-section"
              data={overview.simulated_totals}
              title="Simulated Fixture Activity"
              description="Synthetic development/test fixtures only. Never reflects real-world operational usage or customer adoption."
            />
          )}

          {overview.mixed_provenance_totals && (
            <IsolatedProvenanceSection
              testId="analytics-mixed-section"
              data={overview.mixed_provenance_totals}
              title="Mixed-Provenance Facility Activity"
              description="Facilities mixing simulated and non-simulated service records. Reported separately to avoid distorting operational metrics."
            />
          )}

          {/* Facility Breakdown Table */}
          <PartnerPanel className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-[14px] font-semibold text-[var(--qb-text)]">
                  Facility-Level Analytics
                </h2>
                <p className="text-[12px] text-[var(--qb-text-muted)]">
                  Each row applies that facility&apos;s resolved local timezone. Capacity reflects
                  a live snapshot.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter by partnership status"
                  value={partnershipFilter}
                  onChange={(e) => {
                    setPartnershipFilter(e.target.value)
                    setOffset(0)
                  }}
                  className={`${partnerSelect} min-h-[32px]`}
                >
                  <option value="">All partnerships</option>
                  <option value="active_partner">Active partner</option>
                  <option value="onboarding">Onboarding</option>
                  <option value="partner_requested">Partner requested</option>
                  <option value="suspended">Suspended</option>
                  <option value="unpartnered">Unpartnered</option>
                </select>
                <select
                  aria-label="Filter by publication status"
                  value={publicationFilter}
                  onChange={(e) => {
                    setPublicationFilter(e.target.value)
                    setOffset(0)
                  }}
                  className={`${partnerSelect} min-h-[32px]`}
                >
                  <option value="">All publication</option>
                  <option value="published">Published</option>
                  <option value="draft">Draft</option>
                  <option value="archived">Archived</option>
                </select>
                <select
                  aria-label="Filter by data provenance"
                  value={provenanceFilter}
                  onChange={(e) => {
                    setProvenanceFilter(e.target.value)
                    setOffset(0)
                  }}
                  className={`${partnerSelect} min-h-[32px]`}
                >
                  <option value="">All provenance</option>
                  <option value="verified_source">Verified source</option>
                  <option value="manually_maintained">Manually maintained</option>
                  <option value="unverified">Unverified</option>
                  <option value="simulated">Simulated</option>
                </select>
              </div>
            </div>

            {/* Mobile card layout for improved density and readability */}
            <div className="md:hidden space-y-2.5" aria-label="Facility-level analytics cards">
              {!facilities || facilities.items.length === 0 ? (
                <div className="py-6 px-3 text-center text-[12.5px] text-[var(--qb-text-muted)] border border-[var(--qb-border)] rounded-[8px]">
                  No facilities match the current provenance and status filters.
                </div>
              ) : (
                facilities.items.map((f) => (
                  <article
                    key={f.facility_id}
                    className="p-3 rounded-[8px] border border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/40 space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[var(--qb-text)]">
                          {f.name}
                        </div>
                        <div className="text-[11px] text-[var(--qb-text-muted)]">
                          {f.city}, {f.state} · {f.partnership_status.replace(/_/g, ' ')} ·{' '}
                          {f.publication_status}
                        </div>
                      </div>
                      <PartnerBadge tone={provenanceTone(f.provenance_classification)}>
                        {formatProvenanceClassLabel(f.provenance_classification)}
                      </PartnerBadge>
                    </div>
                    <dl className="grid grid-cols-3 gap-2 text-[11.5px] pt-1 border-t border-[var(--qb-border)]">
                      <div>
                        <dt className="text-[var(--qb-text-muted)]">Issued</dt>
                        <dd className="font-mono-num font-semibold text-[var(--qb-text)]">
                          {formatCount(f.intake_issued_count)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--qb-text-muted)]">Rate</dt>
                        <dd className="font-mono-num font-semibold text-[var(--qb-text)]">
                          {formatRatePercent(f.intake_completion_rate.rate)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--qb-text-muted)]">Completed</dt>
                        <dd className="font-mono-num font-semibold text-[var(--qb-text)]">
                          {formatCount(f.completed_activity_count)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--qb-text-muted)]">Avg Wait</dt>
                        <dd className="font-mono-num text-[var(--qb-text)]">
                          {formatDurationSeconds(f.total_queue_wait.avg_seconds)}{' '}
                          <span className="text-[10px] text-[var(--qb-text-muted)]">
                            (n={f.total_queue_wait.sample_count})
                          </span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--qb-text-muted)]">Staffed</dt>
                        <dd className="font-mono-num text-[var(--qb-text)]">
                          {formatCount(f.staffed_active_counters_now)} /{' '}
                          {formatCount(f.active_counters_now)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--qb-text-muted)]">Timezone</dt>
                        <dd className="font-mono-num text-[10.5px] text-[var(--qb-text-secondary)] truncate">
                          {f.resolved_timezone}
                          {f.timezone_fallback_applied ? ' (fb)' : ''}
                        </dd>
                      </div>
                    </dl>
                  </article>
                ))
              )}
            </div>

            <div
              className="hidden md:block overflow-x-auto border border-[var(--qb-border)] rounded-[8px]"
              role="region"
              aria-label="Facility-level analytics table"
              tabIndex={0}
            >
              <table
                data-testid="admin-analytics-facilities-table"
                className="w-full text-left text-[12px] border-collapse"
              >
                <caption className="sr-only">
                  Per-facility operational metrics using each facility&apos;s resolved local
                  timezone
                </caption>
                <thead className="bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)]">
                  <tr>
                    <th scope="col" className="py-2 px-3 font-medium">Facility</th>
                    <th scope="col" className="py-2 px-3 font-medium">Timezone</th>
                    <th scope="col" className="py-2 px-3 font-medium">Source type</th>
                    <th scope="col" className="py-2 px-3 font-medium text-right">Issued</th>
                    <th scope="col" className="py-2 px-3 font-medium text-right">
                      <span className="inline-flex items-center gap-1 justify-end">
                        Rate
                        <MetricHelpTip label="Facility Completion Rate">
                          Completed ÷ finished outcomes (excludes in-flight tokens).
                        </MetricHelpTip>
                      </span>
                    </th>
                    <th scope="col" className="py-2 px-3 font-medium text-right">Completed</th>
                    <th scope="col" className="py-2 px-3 font-medium text-right">Avg Wait</th>
                    <th scope="col" className="py-2 px-3 font-medium text-right">Staffed / Active</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--qb-border)]">
                  {!facilities || facilities.items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="py-6 px-3 text-center text-[var(--qb-text-muted)]"
                      >
                        No facilities match the current provenance and status filters.
                      </td>
                    </tr>
                  ) : (
                    facilities.items.map((f) => (
                      <tr key={f.facility_id}>
                        <th scope="row" className="py-2.5 px-3 font-normal text-left">
                          <div className="font-medium text-[var(--qb-text)]">{f.name}</div>
                          <div className="text-[11px] text-[var(--qb-text-muted)]">
                            {f.city}, {f.state} · {f.partnership_status.replace(/_/g, ' ')} ·{' '}
                            {f.publication_status}
                          </div>
                        </th>
                        <td className="py-2.5 px-3 font-mono-num text-[11.5px] whitespace-nowrap">
                          {f.resolved_timezone}
                          {f.timezone_fallback_applied && (
                            <span className="ml-1 text-[var(--qb-warn-ink)]">(fallback)</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <PartnerBadge tone={provenanceTone(f.provenance_classification)}>
                            {formatProvenanceClassLabel(f.provenance_classification)}
                          </PartnerBadge>
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-right">
                          {formatCount(f.intake_issued_count)}
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-right">
                          {formatRatePercent(f.intake_completion_rate.rate)}
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-right">
                          {formatCount(f.completed_activity_count)}
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-right">
                          <div>{formatDurationSeconds(f.total_queue_wait.avg_seconds)}</div>
                          <div className="text-[10.5px] text-[var(--qb-text-muted)]">
                            n={f.total_queue_wait.sample_count}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-right">
                          {formatCount(f.staffed_active_counters_now)} /{' '}
                          {formatCount(f.active_counters_now)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {facilities && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--qb-text-muted)]">
                <span className="font-mono-num">
                  Showing {facilities.total === 0 ? 0 : offset + 1}–
                  {Math.min(offset + facilities.items.length, facilities.total)} of{' '}
                  {facilities.total}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className={partnerBtnSm}
                    disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className={partnerBtnSm}
                    disabled={offset + PAGE_SIZE >= facilities.total}
                    onClick={() => setOffset(offset + PAGE_SIZE)}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </PartnerPanel>
        </>
      )}
    </div>
  )
}

export default ControlAnalyticsPage
