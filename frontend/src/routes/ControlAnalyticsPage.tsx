import type React from 'react'
import { WORKSPACE_COPY, localizeEnum, useLanguage, usePortalText } from '../i18n'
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
}> = ({ data, title, description, testId }) => {
  const { isHi, pt } = usePortalText()
  return (
  <PartnerPanel className="p-4 sm:p-5 space-y-3 border-[var(--qb-warn-line)]/80">
    <div data-testid={testId} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-semibold text-[var(--qb-text)]">{title}</h3>
            <PartnerBadge tone={provenanceTone(data.provenance_classification)}>
              {formatProvenanceClassLabel(data.provenance_classification, isHi)} ·{' '}
              {formatCount(data.facility_count)}{' '}
              {isHi ? 'केंद्र' : `facilit${data.facility_count === 1 ? 'y' : 'ies'}`}
            </PartnerBadge>
          </div>
          <p className="text-[12px] text-[var(--qb-text-muted)] mt-0.5">{description}</p>
        </div>
        <PartnerBadge tone="neutral">
          {isHi ? 'गैर-सिमुलेटेड योग से बाहर' : 'Excluded from non-simulated totals'}
        </PartnerBadge>
      </div>

      <div className="grid grid-cols-1 min-[480px]:grid-cols-2 sm:grid-cols-4 gap-2.5">
        <ReportKpiTile
          label={isHi ? 'जारी टोकन' : 'Issued tokens'}
          value={formatCount(data.intake_cohort.total_issued)}
          basis="issued_date"
          subline={
            isHi
              ? `दर ${formatRatePercent(data.intake_cohort.completion_rate.rate)}`
              : `Rate ${formatRatePercent(data.intake_cohort.completion_rate.rate)}`
          }
        />
        <ReportKpiTile
          label={isHi ? 'पूर्ण सेवाएँ' : 'Completed services'}
          value={formatCount(data.completion_activity.completed_sessions)}
          basis="completed_at"
        />
        <ReportKpiTile
          label={isHi ? 'औसत प्रतीक्षा' : 'Avg wait'}
          value={formatDurationSeconds(data.completion_activity.total_queue_wait.avg_seconds)}
          basis="completed_at"
          subline={describeMetricStatSubline(data.completion_activity.total_queue_wait, undefined, isHi)}
        />
        <ReportKpiTile
          label={pt('Staffed / Active')}
          value={`${formatCount(data.current_snapshot.staffed_active_counters_now)} / ${formatCount(data.current_snapshot.active_counters_now)}`}
          basis="live"
          subline={
            isHi
              ? `${formatCount(data.current_snapshot.unstaffed_active_counters_now)} बिना स्टाफ़`
              : `${formatCount(data.current_snapshot.unstaffed_active_counters_now)} unstaffed`
          }
        />
      </div>
    </div>
  </PartnerPanel>
  )
}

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
    document.title = isHi
      ? 'एनालिटिक्स — कंट्रोल सेंटर — QueuelessBharat'
      : 'Analytics — Control Center — QueuelessBharat'
  }, [isHi])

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
    if (!startDate || !endDate) {
      return isHi
        ? 'प्रारंभ तिथि और अंतिम तिथि दोनों आवश्यक हैं।'
        : 'Both start date and end date are required.'
    }
    if (startDate > endDate) {
      return isHi
        ? 'प्रारंभ तिथि अंतिम तिथि के बाद नहीं हो सकती।'
        : 'Start date must not be after end date.'
    }
    const days = inclusiveDaysBetween(startDate, endDate)
    if (days > 93) {
      return isHi
        ? `तिथि सीमा अधिकतम 93 दिन हो सकती है (${days} दिन चुने गए)।`
        : `Date range cannot exceed 93 inclusive days (selected ${days}).`
    }
    return null
  }, [startDate, endDate, isHi])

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
        const wait = err.retryAfterSeconds ?? 15
        const msg =
          err.status === 429
            ? isHi
              ? `एनालिटिक्स अनुरोध सीमा पार हो गई है। कृपया ${wait} सेकंड बाद पुनः प्रयास करें।`
              : `Analytics rate limit reached. Retry in ${wait}s.`
            : isHi
              ? 'एनालिटिक्स लोड करने में समस्या हुई।'
              : err.detail || err.message
        setError({ status: err.status, message: msg })
      } else {
        setError({
          message: isHi
            ? 'प्लेटफ़ॉर्म एनालिटिक्स लोड नहीं हो सका।'
            : err instanceof Error
              ? err.message
              : 'Unable to load platform analytics.',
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
    isHi,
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
              ? 'प्रत्येक केंद्र के स्थानीय समय क्षेत्र के अनुसार संचालन गतिविधि। डेवलपमेंट/UAT में गैर-सिमुलेटेड रिकॉर्ड सत्यापित वास्तविक उपयोग नहीं हैं।'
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
                ? isHi ? 'प्रशासक अनुमति आवश्यक है' : 'Administrator access required'
                : error.status === 401
                  ? pt('Session expired')
                  : error.status === 429
                    ? pt('Rate limit reached')
                    : error.status === 503
                      ? isHi ? 'एनालिटिक्स अस्थायी रूप से अनुपलब्ध' : 'Analytics temporarily unavailable'
                      : isHi ? 'एनालिटिक्स लोड नहीं हो सका' : 'Unable to load analytics'}
            </div>
            <p className="text-[13px] text-[var(--qb-text-secondary)]">{error.message}</p>
            <button type="button" onClick={() => void loadAnalytics()} className={partnerBtnSm}>
              {pt('Retry')}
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
                  {isHi ? 'गैर-सिमुलेटेड संचालन योग' : 'Non-Simulated Operational Totals'}
                </h2>
                <PartnerBadge tone="info">
                  {formatCount(prov.non_simulated_facilities)}{' '}
                  {isHi
                    ? 'गैर-सिमुलेटेड केंद्र'
                    : `non-simulated facilit${prov.non_simulated_facilities === 1 ? 'y' : 'ies'}`}
                </PartnerBadge>
              </div>
              <span className="text-[11px] text-[var(--qb-text-muted)]">
                {isHi
                  ? 'सिमुलेटेड और मिश्रित स्रोत वाले रिकॉर्ड इन योगों में कभी शामिल नहीं किए जाते।'
                  : 'Simulated & mixed-provenance records are never included in these totals.'}
              </span>
            </div>

            <div
              data-testid="analytics-nonsim-totals"
              className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 sm:gap-3"
            >
              <ReportKpiTile
                testId="admin-kpi-issued"
                label={isHi ? 'जारी टोकन' : 'Tokens issued'}
                value={formatCount(intake.total_issued)}
                basis="issued_date"
                helpText={
                  isHi
                    ? 'चुनी गई अवधि में गैर-सिमुलेटेड केंद्रों पर जारी कुल टोकन।'
                    : 'Total tokens issued within the selected date window across non-simulated facilities.'
                }
                subline={
                  isHi
                    ? `${formatCount(intake.in_flight_count)} प्रक्रिया में`
                    : `${formatCount(intake.in_flight_count)} in flight`
                }
              />
              <ReportKpiTile
                testId="admin-kpi-completion-rate"
                label={isHi ? 'पूर्णता दर' : 'Completion rate'}
                value={formatRatePercent(intake.completion_rate.rate)}
                basis="issued_date"
                helpText={
                  isHi
                    ? 'केवल समाप्त परिणामों (पूर्ण + रद्द + अनुपस्थित) पर आधारित।'
                    : 'Denominator: finished outcomes only (Completed + Cancelled + No-show), excluding in-flight tokens.'
                }
                badge={
                  <MetricStatusBadge
                    status={intake.completion_rate.status}
                    sampleCount={intake.completion_rate.denominator_terminal}
                  />
                }
                subline={
                  intake.completion_rate.denominator_terminal === 0
                    ? isHi ? 'कोई समाप्त परिणाम नहीं' : 'No finished outcomes'
                    : isHi
                      ? `${formatCount(intake.completion_rate.numerator_completed)} ÷ ${formatCount(intake.completion_rate.denominator_terminal)} समाप्त`
                      : `${formatCount(intake.completion_rate.numerator_completed)} ÷ ${formatCount(intake.completion_rate.denominator_terminal)} finished`
                }
              />
              <ReportKpiTile
                testId="admin-kpi-completed"
                label={isHi ? 'पूर्ण सेवाएँ' : 'Completed services'}
                value={formatCount(comp.completed_sessions)}
                basis="completed_at"
                helpText={
                  isHi
                    ? 'चुनी गई अवधि में गैर-सिमुलेटेड केंद्रों पर पूरी हुई सेवाएँ।'
                    : 'Sessions completed during the selected window across non-simulated facilities.'
                }
              />
              <ReportKpiTile
                label={pt('Avg Wait')}
                value={formatDurationSeconds(comp.total_queue_wait.avg_seconds)}
                basis="completed_at"
                helpText={
                  isHi
                    ? 'पूर्ण सत्रों के लिए औसत प्रतीक्षा समय। कम नमूने होने पर परिणाम बदल सकते हैं।'
                    : 'Average elapsed queue wait for completed sessions. Low samples can be skewed by outliers.'
                }
                badge={
                  <MetricStatusBadge
                    status={comp.total_queue_wait.status}
                    sampleCount={comp.total_queue_wait.sample_count}
                  />
                }
                subline={describeMetricStatSubline(comp.total_queue_wait, undefined, isHi)}
              />
              <ReportKpiTile
                label={pt('Staffed / Active')}
                value={`${formatCount(snap.staffed_active_counters_now)} / ${formatCount(snap.active_counters_now)}`}
                basis="live"
                helpText={
                  isHi
                    ? 'वर्तमान में अधिकृत स्टाफ़ वाले सक्रिय काउंटर बनाम कुल सक्रिय काउंटर।'
                    : 'Present-time count of active counters with authorized assigned staff versus total active counters.'
                }
                subline={
                  isHi
                    ? `${formatCount(snap.unstaffed_active_counters_now)} बिना स्टाफ़`
                    : `${formatCount(snap.unstaffed_active_counters_now)} unstaffed`
                }
              />
            </div>
          </section>

          {/* Overlapping Directory & Partnership Posture */}
          <section aria-labelledby="heading-posture" className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="heading-posture" className="text-[13px] font-semibold text-[var(--qb-text)]">
                {isHi ? 'निर्देशिका और साझेदारी स्थिति' : 'Directory & Partnership Posture'}
              </h2>
              <span className="text-[11px] text-[var(--qb-text-muted)]">
                {isHi
                  ? 'परस्पर अतिव्यापी श्रेणियाँ — इन्हें जोड़कर एक कुल संख्या न मानें।'
                  : 'Overlapping governance categories — do not sum into a single total.'}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <ReportKpiTile
                label={pt('Active partners')}
                value={formatCount(posture.active_partners)}
                basis="posture"
              />
              <ReportKpiTile
                label={isHi ? 'प्रकाशित सूचियाँ' : 'Published listings'}
                value={formatCount(posture.published_listings)}
                basis="posture"
              />
              <ReportKpiTile
                label={isHi ? 'सत्यापित सूचियाँ' : 'Verified listings'}
                value={formatCount(posture.verified_listings)}
                basis="posture"
              />
              <ReportKpiTile
                label={pt('Onboarding')}
                value={formatCount(posture.onboarding_partners)}
                basis="posture"
                subline={
                  isHi
                    ? `${formatCount(posture.partner_requested)} अनुरोधित`
                    : `${formatCount(posture.partner_requested)} requested`
                }
              />
              <ReportKpiTile
                label={isHi ? 'ड्राफ़्ट सूचियाँ' : 'Draft listings'}
                value={formatCount(posture.draft_listings)}
                basis="posture"
                subline={
                  isHi
                    ? `${formatCount(posture.archived_listings)} संग्रहीत`
                    : `${formatCount(posture.archived_listings)} archived`
                }
              />
              <ReportKpiTile
                label={pt('Unpartnered')}
                value={formatCount(posture.unpartnered_facilities)}
                basis="posture"
                subline={
                  isHi
                    ? `${formatCount(posture.suspended_partners)} निलंबित`
                    : `${formatCount(posture.suspended_partners)} suspended`
                }
              />
            </div>

            <div className="text-[11.5px] text-[var(--qb-text-muted)] px-1 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                {isHi
                  ? 'प्रत्येक केंद्र एक से अधिक प्रशासनिक श्रेणी में आ सकता है।'
                  : posture.overlap_note}
              </span>
              <span className="font-mono-num">
                {isHi
                  ? `स्रोत के अनुसार केंद्र: ${prov.non_simulated_facilities} गैर-सिमुलेटेड · ${prov.mixed_provenance_facilities} मिश्रित · ${prov.fully_simulated_facilities} सिमुलेटेड`
                  : `Inventory by provenance (mutually exclusive): ${prov.non_simulated_facilities} non-simulated · ${prov.mixed_provenance_facilities} mixed · ${prov.fully_simulated_facilities} simulated`}
              </span>
            </div>
          </section>

          {/* Separate Simulated / Mixed Sections */}
          {overview.simulated_totals && (
            <IsolatedProvenanceSection
              testId="analytics-simulated-section"
              data={overview.simulated_totals}
              title={pt('Simulated Fixture Activity')}
              description={
                isHi
                  ? 'केवल डेवलपमेंट/टेस्टिंग के लिए सिंथेटिक रिकॉर्ड। यह वास्तविक उपयोग नहीं दर्शाता।'
                  : 'Synthetic development/test fixtures only. Never reflects real-world operational usage or customer adoption.'
              }
            />
          )}

          {overview.mixed_provenance_totals && (
            <IsolatedProvenanceSection
              testId="analytics-mixed-section"
              data={overview.mixed_provenance_totals}
              title={pt('Mixed-Provenance Facility Activity')}
              description={
                isHi
                  ? 'वे केंद्र जिनमें सिमुलेटेड और गैर-सिमुलेटेड दोनों रिकॉर्ड हैं। वास्तविक आँकड़े न बिगड़ें इसलिए अलग दिखाए गए हैं।'
                  : 'Facilities mixing simulated and non-simulated service records. Reported separately to avoid distorting operational metrics.'
              }
            />
          )}

          {/* Facility Breakdown Table */}
          <PartnerPanel className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-[14px] font-semibold text-[var(--qb-text)]">
                  {isHi ? 'केंद्र स्तर का एनालिटिक्स' : 'Facility-Level Analytics'}
                </h2>
                <p className="text-[12px] text-[var(--qb-text-muted)]">
                  {isHi
                    ? 'प्रत्येक पंक्ति उस केंद्र के स्थानीय समय क्षेत्र का उपयोग करती है। क्षमता वर्तमान लाइव स्थिति है।'
                    : "Each row applies that facility's resolved local timezone. Capacity reflects a live snapshot."}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={pt('Filter by partnership status')}
                  value={partnershipFilter}
                  onChange={(e) => {
                    setPartnershipFilter(e.target.value)
                    setOffset(0)
                  }}
                  className={`${partnerSelect} min-h-[32px]`}
                >
                  <option value="">{pt('All partnerships')}</option>
                  <option value="active_partner">{pt('Active partner')}</option>
                  <option value="onboarding">{pt('Onboarding')}</option>
                  <option value="partner_requested">{pt('Partner requested')}</option>
                  <option value="suspended">{pt('Suspended')}</option>
                  <option value="unpartnered">{pt('Unpartnered')}</option>
                </select>
                <select
                  aria-label={
                    isHi ? 'प्रकाशन स्थिति से फ़िल्टर करें' : 'Filter by publication status'
                  }
                  value={publicationFilter}
                  onChange={(e) => {
                    setPublicationFilter(e.target.value)
                    setOffset(0)
                  }}
                  className={`${partnerSelect} min-h-[32px]`}
                >
                  <option value="">{pt('All publication')}</option>
                  <option value="published">{pt('Published')}</option>
                  <option value="draft">{pt('Draft')}</option>
                  <option value="archived">{pt('Archived')}</option>
                </select>
                <select
                  aria-label={isHi ? 'डेटा स्रोत से फ़िल्टर करें' : 'Filter by data provenance'}
                  value={provenanceFilter}
                  onChange={(e) => {
                    setProvenanceFilter(e.target.value)
                    setOffset(0)
                  }}
                  className={`${partnerSelect} min-h-[32px]`}
                >
                  <option value="">{isHi ? 'सभी स्रोत' : 'All provenance'}</option>
                  <option value="verified_source">{pt('Verified source')}</option>
                  <option value="manually_maintained">{pt('Manually maintained')}</option>
                  <option value="unverified">{pt('Unverified')}</option>
                  <option value="simulated">{pt('Simulated')}</option>
                </select>
              </div>
            </div>

            {/* Mobile card layout for improved density and readability */}
            <div
              className="md:hidden space-y-2.5"
              aria-label={isHi ? 'केंद्र स्तर के एनालिटिक्स कार्ड' : 'Facility-level analytics cards'}
            >
              {!facilities || facilities.items.length === 0 ? (
                <div className="py-6 px-3 text-center text-[12.5px] text-[var(--qb-text-muted)] border border-[var(--qb-border)] rounded-[8px]">
                  {isHi
                    ? 'वर्तमान स्रोत और स्थिति फ़िल्टर से कोई केंद्र मेल नहीं खाता।'
                    : 'No facilities match the current provenance and status filters.'}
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
                          {f.city}, {f.state} · {localizeEnum('partnership', f.partnership_status, language)} ·{' '}
                          {localizeEnum('publication', f.publication_status, language)}
                        </div>
                      </div>
                      <PartnerBadge tone={provenanceTone(f.provenance_classification)}>
                        {formatProvenanceClassLabel(f.provenance_classification, isHi)}
                      </PartnerBadge>
                    </div>
                    <dl className="grid grid-cols-3 gap-2 text-[11.5px] pt-1 border-t border-[var(--qb-border)]">
                      <div>
                        <dt className="text-[var(--qb-text-muted)]">{isHi ? 'जारी' : 'Issued'}</dt>
                        <dd className="font-mono-num font-semibold text-[var(--qb-text)]">
                          {formatCount(f.intake_issued_count)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--qb-text-muted)]">{isHi ? 'दर' : 'Rate'}</dt>
                        <dd className="font-mono-num font-semibold text-[var(--qb-text)]">
                          {formatRatePercent(f.intake_completion_rate.rate)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--qb-text-muted)]">{pt('Completed')}</dt>
                        <dd className="font-mono-num font-semibold text-[var(--qb-text)]">
                          {formatCount(f.completed_activity_count)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--qb-text-muted)]">{pt('Avg Wait')}</dt>
                        <dd className="font-mono-num text-[var(--qb-text)]">
                          {formatDurationSeconds(f.total_queue_wait.avg_seconds)}{' '}
                          <span className="text-[10px] text-[var(--qb-text-muted)]">
                            (n={f.total_queue_wait.sample_count})
                          </span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--qb-text-muted)]">{pt('Staffed')}</dt>
                        <dd className="font-mono-num text-[var(--qb-text)]">
                          {formatCount(f.staffed_active_counters_now)} /{' '}
                          {formatCount(f.active_counters_now)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--qb-text-muted)]">{pt('Timezone')}</dt>
                        <dd className="font-mono-num text-[10.5px] text-[var(--qb-text-secondary)] truncate">
                          {f.resolved_timezone}
                          {f.timezone_fallback_applied ? (isHi ? ' (फ़ॉलबैक)' : ' (fb)') : ''}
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
              aria-label={isHi ? 'केंद्र स्तर की एनालिटिक्स तालिका' : 'Facility-level analytics table'}
              tabIndex={0}
            >
              <table
                data-testid="admin-analytics-facilities-table"
                className="w-full text-left text-[12px] border-collapse"
              >
                <caption className="sr-only">
                  {isHi
                    ? 'प्रत्येक केंद्र के स्थानीय समय क्षेत्र के अनुसार संचालन आँकड़े'
                    : "Per-facility operational metrics using each facility's resolved local timezone"}
                </caption>
                <thead className="bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)]">
                  <tr>
                    <th scope="col" className="py-2 px-3 font-medium">{pt('Facility')}</th>
                    <th scope="col" className="py-2 px-3 font-medium">{pt('Timezone')}</th>
                    <th scope="col" className="py-2 px-3 font-medium">{isHi ? 'स्रोत प्रकार' : 'Source type'}</th>
                    <th scope="col" className="py-2 px-3 font-medium text-right">{isHi ? 'जारी' : 'Issued'}</th>
                    <th scope="col" className="py-2 px-3 font-medium text-right">
                      <span className="inline-flex items-center gap-1 justify-end">
                        {isHi ? 'दर' : 'Rate'}
                        <MetricHelpTip label={isHi ? 'केंद्र पूर्णता दर' : 'Facility Completion Rate'}>
                          {isHi
                            ? 'पूर्ण ÷ समाप्त परिणाम (प्रक्रिया में चल रहे टोकन बाहर)।'
                            : 'Completed ÷ finished outcomes (excludes in-flight tokens).'}
                        </MetricHelpTip>
                      </span>
                    </th>
                    <th scope="col" className="py-2 px-3 font-medium text-right">{pt('Completed')}</th>
                    <th scope="col" className="py-2 px-3 font-medium text-right">{pt('Avg Wait')}</th>
                    <th scope="col" className="py-2 px-3 font-medium text-right">{pt('Staffed / Active')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--qb-border)]">
                  {!facilities || facilities.items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="py-6 px-3 text-center text-[var(--qb-text-muted)]"
                      >
                        {isHi
                          ? 'वर्तमान स्रोत और स्थिति फ़िल्टर से कोई केंद्र मेल नहीं खाता।'
                          : 'No facilities match the current provenance and status filters.'}
                      </td>
                    </tr>
                  ) : (
                    facilities.items.map((f) => (
                      <tr key={f.facility_id}>
                        <th scope="row" className="py-2.5 px-3 font-normal text-left">
                          <div className="font-medium text-[var(--qb-text)]">{f.name}</div>
                          <div className="text-[11px] text-[var(--qb-text-muted)]">
                            {f.city}, {f.state} · {localizeEnum('partnership', f.partnership_status, language)} ·{' '}
                            {localizeEnum('publication', f.publication_status, language)}
                          </div>
                        </th>
                        <td className="py-2.5 px-3 font-mono-num text-[11.5px] whitespace-nowrap">
                          {f.resolved_timezone}
                          {f.timezone_fallback_applied && (
                            <span className="ml-1 text-[var(--qb-warn-ink)]">
                              {isHi ? '(फ़ॉलबैक)' : '(fallback)'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <PartnerBadge tone={provenanceTone(f.provenance_classification)}>
                            {formatProvenanceClassLabel(f.provenance_classification, isHi)}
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
                  {isHi
                    ? `${facilities.total} में से ${facilities.total === 0 ? 0 : offset + 1}–${Math.min(offset + facilities.items.length, facilities.total)} दिखाए जा रहे हैं`
                    : `Showing ${facilities.total === 0 ? 0 : offset + 1}–${Math.min(offset + facilities.items.length, facilities.total)} of ${facilities.total}`}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className={partnerBtnSm}
                    disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                  >
                    {pt('Previous')}
                  </button>
                  <button
                    type="button"
                    className={partnerBtnSm}
                    disabled={offset + PAGE_SIZE >= facilities.total}
                    onClick={() => setOffset(offset + PAGE_SIZE)}
                  >
                    {pt('Next')}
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
