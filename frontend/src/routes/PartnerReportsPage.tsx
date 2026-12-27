import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import { fetchFacilityServices } from '../api/operations'
import {
  downloadFacilityReportCsv,
  fetchFacilityReportCounters,
  fetchFacilityReportDaily,
  fetchFacilityReportHourly,
  fetchFacilityReportServices,
  fetchFacilityReportSummary,
} from '../api/reports'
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
  DailyActivityChart,
  describeMetricStatSubline,
  formatCount,
  formatDurationSeconds,
  formatProvenanceClassLabel,
  formatRatePercent,
  getTodayInTimezone,
  HourlyActivityChart,
  inclusiveDaysBetween,
  MetricHelpTip,
  MetricStatusBadge,
  OutcomeDistributionBar,
  provenanceTone,
  ReportKpiTile,
  ReportWarningsBanner,
  shiftIsoDate,
} from '../components/reports/ReportVisuals'
import { usePartner } from '../context/PartnerContext'
import type { FacilityServiceSummaryItem } from '../types/operations'
import type {
  ExportDataset,
  FacilityCountersReportResponse,
  FacilityDailyReportResponse,
  FacilityHourlyReportResponse,
  FacilityReportSummaryResponse,
  FacilityServicesReportResponse,
} from '../types/reports'

type DatePreset = 'today' | '7d' | '30d' | 'custom'
type ReportTab = 'overview' | 'hourly' | 'services' | 'counters'

const PAGE_SIZE_TABLE = 20
const PAGE_SIZE_HOURLY = 24

function formatErrorByStatus(err: unknown): {
  kind: 'expired' | 'unauthorized' | 'validation' | 'rate_limited' | 'unavailable' | 'error'
  message: string
  retryAfter?: number
} {
  if (err instanceof ApiError) {
    if (err.status === 401) {
      return {
        kind: 'expired',
        message: 'Your session expired. Sign in again to view operational reports.',
      }
    }
    if (err.status === 403) {
      return {
        kind: 'unauthorized',
        message:
          err.detail ||
          'You do not have facility manager permissions to view reports for this facility.',
      }
    }
    if (err.status === 422) {
      return {
        kind: 'validation',
        message: err.detail || 'Invalid report filter or date range (maximum 93 inclusive days).',
      }
    }
    if (err.status === 429) {
      return {
        kind: 'rate_limited',
        message: `Reporting rate limit reached. Please retry in ${err.retryAfterSeconds ?? 15}s.`,
        retryAfter: err.retryAfterSeconds ?? 15,
      }
    }
    if (err.status === 503) {
      return {
        kind: 'unavailable',
        message: err.detail || 'Reporting service is temporarily unavailable. Please retry shortly.',
        retryAfter: err.retryAfterSeconds,
      }
    }
    return { kind: 'error', message: err.message }
  }
  return {
    kind: 'error',
    message: err instanceof Error ? err.message : 'Unable to load operational reports.',
  }
}

export const PartnerReportsPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].partner.pages
  const {
    selectedFacilityId,
    canManageFacility,
    scopeLoading,
    summary: liveOpSummary,
  } = usePartner()

  const facilityTz = liveOpSummary?.facility.timezone || 'Asia/Kolkata'

  const [preset, setPreset] = useState<DatePreset>('7d')
  const [startDate, setStartDate] = useState<string>(() =>
    shiftIsoDate(getTodayInTimezone('Asia/Kolkata'), -6)
  )
  const [endDate, setEndDate] = useState<string>(() => getTodayInTimezone('Asia/Kolkata'))
  const [selectedServiceId, setSelectedServiceId] = useState<string>('')
  const [activeTab, setActiveTab] = useState<ReportTab>('overview')

  const [servicesList, setServicesList] = useState<FacilityServiceSummaryItem[]>([])
  const [summaryData, setSummaryData] = useState<FacilityReportSummaryResponse | null>(null)
  const [dailyData, setDailyData] = useState<FacilityDailyReportResponse | null>(null)
  const [hourlyData, setHourlyData] = useState<FacilityHourlyReportResponse | null>(null)
  const [servicesData, setServicesData] = useState<FacilityServicesReportResponse | null>(null)
  const [countersData, setCountersData] = useState<FacilityCountersReportResponse | null>(null)

  const [hourlyIncludeEmpty, setHourlyIncludeEmpty] = useState<boolean>(true)
  const [hourlyOffset, setHourlyOffset] = useState<number>(0)
  const [servicesOffset, setServicesOffset] = useState<number>(0)
  const [countersOffset, setCountersOffset] = useState<number>(0)

  const [loading, setLoading] = useState<boolean>(false)
  const [tabLoading, setTabLoading] = useState<boolean>(false)
  const [errorState, setErrorState] = useState<ReturnType<typeof formatErrorByStatus> | null>(null)
  const [tabError, setTabError] = useState<ReturnType<typeof formatErrorByStatus> | null>(null)
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null)
  const [isStale, setIsStale] = useState<boolean>(false)

  const [exportDataset, setExportDataset] = useState<ExportDataset>('daily')
  const [exporting, setExporting] = useState<boolean>(false)
  const [exportNotice, setExportNotice] = useState<{ msg: string; isError: boolean } | null>(null)

  const mainSeqRef = useRef(0)
  const tabSeqRef = useRef(0)
  const mainAbortRef = useRef<AbortController | null>(null)
  const tabAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    document.title = 'Reports — Partner Portal — QueuelessBharat'
  }, [])

  // Reset facility-scoped filter state and abort obsolete requests whenever facility changes.
  useEffect(() => {
    mainAbortRef.current?.abort()
    tabAbortRef.current?.abort()
    setSelectedServiceId('')
    setServicesList([])
    setSummaryData(null)
    setDailyData(null)
    setHourlyData(null)
    setServicesData(null)
    setCountersData(null)
    setHourlyOffset(0)
    setServicesOffset(0)
    setCountersOffset(0)
    setErrorState(null)
    setTabError(null)
    setExportNotice(null)
    setLastFetchedAt(null)
    setIsStale(false)
  }, [selectedFacilityId])

  // Load service options for the selected facility (authorized managers only).
  useEffect(() => {
    if (!selectedFacilityId || !canManageFacility) return
    const controller = new AbortController()
    fetchFacilityServices(selectedFacilityId, controller.signal)
      .then((rows) => setServicesList(rows))
      .catch(() => {
        // Non-blocking filter dropdown; main report call surfaces auth/network errors
      })
    return () => controller.abort()
  }, [selectedFacilityId, canManageFacility])

  const applyPreset = (nextPreset: DatePreset) => {
    setPreset(nextPreset)
    const today = getTodayInTimezone(summaryData?.window.resolved_timezone || facilityTz)
    if (nextPreset === 'today') {
      setStartDate(today)
      setEndDate(today)
    } else if (nextPreset === '7d') {
      setStartDate(shiftIsoDate(today, -6))
      setEndDate(today)
    } else if (nextPreset === '30d') {
      setStartDate(shiftIsoDate(today, -29))
      setEndDate(today)
    }
    setHourlyOffset(0)
    setServicesOffset(0)
    setCountersOffset(0)
  }

  const rangeValidationError = useMemo(() => {
    if (!startDate || !endDate) return 'Both start date and end date are required.'
    if (startDate > endDate) return 'Start date must not be after end date.'
    const days = inclusiveDaysBetween(startDate, endDate)
    if (days > 93) return `Date range cannot exceed 93 inclusive days (selected ${days}).`
    return null
  }, [startDate, endDate])

  const filters = useMemo(
    () => ({
      startDate,
      endDate,
      serviceIds: selectedServiceId ? [selectedServiceId] : undefined,
    }),
    [startDate, endDate, selectedServiceId]
  )

  const loadPrimary = useCallback(async () => {
    if (!selectedFacilityId || !canManageFacility || rangeValidationError) return
    mainAbortRef.current?.abort()
    const controller = new AbortController()
    mainAbortRef.current = controller
    const seq = ++mainSeqRef.current

    setLoading(true)
    setErrorState(null)
    // Clear tab caches so switching tabs fetches fresh data for the new filter set
    setHourlyData(null)
    setServicesData(null)
    setCountersData(null)
    try {
      const [sumRes, dailyRes] = await Promise.all([
        fetchFacilityReportSummary(selectedFacilityId, filters, controller.signal),
        fetchFacilityReportDaily(selectedFacilityId, filters, controller.signal),
      ])
      if (seq !== mainSeqRef.current) return
      setSummaryData(sumRes)
      setDailyData(dailyRes)
      setLastFetchedAt(Date.now())
      setIsStale(false)
    } catch (err) {
      if (controller.signal.aborted || seq !== mainSeqRef.current) return
      setErrorState(formatErrorByStatus(err))
      setSummaryData(null)
      setDailyData(null)
    } finally {
      if (seq === mainSeqRef.current) setLoading(false)
    }
  }, [selectedFacilityId, canManageFacility, rangeValidationError, filters])

  const loadActiveTab = useCallback(async () => {
    if (!selectedFacilityId || !canManageFacility || rangeValidationError) return
    if (activeTab === 'overview') return
    tabAbortRef.current?.abort()
    const controller = new AbortController()
    tabAbortRef.current = controller
    const seq = ++tabSeqRef.current

    setTabLoading(true)
    setTabError(null)
    try {
      if (activeTab === 'hourly') {
        const res = await fetchFacilityReportHourly(
          selectedFacilityId,
          filters,
          { includeEmpty: hourlyIncludeEmpty, limit: PAGE_SIZE_HOURLY, offset: hourlyOffset },
          controller.signal
        )
        if (seq !== tabSeqRef.current) return
        setHourlyData(res)
      } else if (activeTab === 'services') {
        const res = await fetchFacilityReportServices(
          selectedFacilityId,
          filters,
          { limit: PAGE_SIZE_TABLE, offset: servicesOffset },
          controller.signal
        )
        if (seq !== tabSeqRef.current) return
        setServicesData(res)
      } else if (activeTab === 'counters') {
        const res = await fetchFacilityReportCounters(
          selectedFacilityId,
          filters,
          { limit: PAGE_SIZE_TABLE, offset: countersOffset },
          controller.signal
        )
        if (seq !== tabSeqRef.current) return
        setCountersData(res)
      }
    } catch (err) {
      if (controller.signal.aborted || seq !== tabSeqRef.current) return
      setTabError(formatErrorByStatus(err))
    } finally {
      if (seq === tabSeqRef.current) setTabLoading(false)
    }
  }, [
    selectedFacilityId,
    canManageFacility,
    rangeValidationError,
    activeTab,
    filters,
    hourlyIncludeEmpty,
    hourlyOffset,
    servicesOffset,
    countersOffset,
  ])

  useEffect(() => {
    void loadPrimary()
    return () => {
      mainAbortRef.current?.abort()
    }
  }, [loadPrimary])

  useEffect(() => {
    void loadActiveTab()
    return () => {
      tabAbortRef.current?.abort()
    }
  }, [loadActiveTab])

  // Flag snapshot as stale after 60s without manual refresh (no aggressive polling).
  useEffect(() => {
    if (!lastFetchedAt) return
    const timer = window.setInterval(() => {
      if (Date.now() - lastFetchedAt > 60_000) setIsStale(true)
    }, 10_000)
    return () => window.clearInterval(timer)
  }, [lastFetchedAt])

  const handleRefresh = () => {
    void loadPrimary()
    if (activeTab !== 'overview') void loadActiveTab()
  }

  const handleCsvExport = async () => {
    if (!selectedFacilityId || rangeValidationError || exporting) return
    setExporting(true)
    setExportNotice(null)
    try {
      const { filename, blob } = await downloadFacilityReportCsv(
        selectedFacilityId,
        exportDataset,
        filters
      )
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      setExportNotice({ msg: `Downloaded ${filename}`, isError: false })
    } catch (err) {
      const parsed = formatErrorByStatus(err)
      setExportNotice({ msg: parsed.message, isError: true })
    } finally {
      setExporting(false)
    }
  }

  if (scopeLoading) {
    return (
      <PartnerPanel className="p-8 text-center text-[13px] text-[var(--qb-text-muted)]">
        Checking authorized facility scope…
      </PartnerPanel>
    )
  }

  if (!canManageFacility) {
    return (
      <PartnerPanel className="p-8 max-w-[620px] mx-auto text-center space-y-3">
        <div
          data-testid="reports-unauthorized"
          className="w-10 h-10 rounded-full bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] grid place-items-center mx-auto"
        >
          {PartnerIcon.lock('w-5 h-5')}
        </div>
        <h1 className="font-display text-[18px] font-semibold text-[var(--qb-text)]">
          Manager Access Required
        </h1>
        <p className="text-[13px] text-[var(--qb-text-secondary)] leading-relaxed">
          Operational reports and aggregate CSV exports are restricted to authorized Facility
          Managers and Platform Administrators. Counter Operators do not have reporting access.
        </p>
      </PartnerPanel>
    )
  }

  if (!selectedFacilityId) {
    return (
      <PartnerPanel className="p-8 text-center text-[13px] text-[var(--qb-text-muted)]">
        Select an authorized facility to inspect operational reports.
      </PartnerPanel>
    )
  }

  const resolvedTz = summaryData?.window.resolved_timezone || facilityTz
  const snap = summaryData?.current_snapshot
  const intake = summaryData?.intake_cohort
  const comp = summaryData?.completion_activity

  return (
    <div className="space-y-5 min-w-0" data-testid="partner-reports-page">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-[20px] sm:text-[22px] font-semibold tracking-tight text-[var(--qb-text)]">
              {wc.reportsTitle}
            </h1>
            {summaryData && (
              <PartnerBadge tone={provenanceTone(summaryData.facility.provenance_classification)}>
                {formatProvenanceClassLabel(summaryData.facility.provenance_classification)}
              </PartnerBadge>
            )}
            {isStale && <PartnerBadge tone="warn">{pt('Snapshot stale')}</PartnerBadge>}
          </div>
          <p className="text-[12.5px] text-[var(--qb-text-secondary)]">
            {summaryData ? (
              <>
                {summaryData.facility.name} ·{' '}
                <span className="font-mono-num">{resolvedTz}</span>
                {summaryData.window.timezone_fallback_applied && (
                  <span className="text-[var(--qb-warn-ink)]">
                    {' '}
                    {isHi ? '(अमान्य समय क्षेत्र से फ़ॉलबैक)' : '(fallback from invalid timezone)'}
                  </span>
                )}{' '}
                · {summaryData.window.inclusive_days}{' '}
                {isHi ? 'दिन' : `inclusive day${summaryData.window.inclusive_days === 1 ? '' : 's'}`}
              </>
            ) : (
              isHi
                ? 'जारी टोकन समूह, सेवा पूर्णता और लाइव क्षमता को अलग दर्शाने वाले संचालन आँकड़े।'
                : 'Persisted operational metrics separating intake cohorts, completion activity, and live capacity.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="btn-reports-refresh"
            onClick={handleRefresh}
            disabled={loading || !!rangeValidationError}
            className={partnerBtn}
          >
            {PartnerIcon.refresh('w-3.5 h-3.5')}
            {pt('Refresh')}
          </button>

          <div className="flex items-center gap-1.5">
            <label htmlFor="report-export-dataset" className="sr-only">
              {isHi ? 'CSV एक्सपोर्ट डेटासेट' : 'CSV export dataset'}
            </label>
            <select
              id="report-export-dataset"
              value={exportDataset}
              onChange={(e) => setExportDataset(e.target.value as ExportDataset)}
              className={`${partnerSelect} min-h-[36px]`}
            >
              <option value="summary">{isHi ? 'सारांश CSV' : 'Summary CSV'}</option>
              <option value="daily">{isHi ? 'दैनिक CSV' : 'Daily CSV'}</option>
              <option value="hourly">{isHi ? 'घंटेवार CSV' : 'Hourly CSV'}</option>
              <option value="services">{isHi ? 'सेवा CSV' : 'Services CSV'}</option>
              <option value="counters">{isHi ? 'काउंटर CSV' : 'Counters CSV'}</option>
            </select>
            <button
              type="button"
              data-testid="btn-reports-export-csv"
              onClick={() => void handleCsvExport()}
              disabled={exporting || !!rangeValidationError || !!errorState}
              className={partnerBtn}
            >
              {PartnerIcon.download('w-3.5 h-3.5')}
              {exporting ? pt('Exporting…') : isHi ? 'एक्सपोर्ट' : 'Export'}
            </button>
          </div>
        </div>
      </div>

      {exportNotice && (
        <div
          role={exportNotice.isError ? 'alert' : 'status'}
          className={`px-3.5 py-2 rounded-[8px] border text-[12px] ${
            exportNotice.isError
              ? 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]'
              : 'bg-[var(--qb-ok-bg)] border-[var(--qb-ok-line)] text-[var(--qb-ok-ink)]'
          }`}
        >
          {exportNotice.msg}
        </div>
      )}

      {/* Filter Bar */}
      <PartnerPanel className="p-3.5">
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
                  data-testid={`preset-${item.id}`}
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
              htmlFor="report-start-date"
              className="block text-[11px] font-medium text-[var(--qb-text-muted)]"
            >
              {pt('Start date')}
            </label>
            <input
              id="report-start-date"
              type="date"
              value={startDate}
              onChange={(e) => {
                setPreset('custom')
                setStartDate(e.target.value)
                setHourlyOffset(0)
                setServicesOffset(0)
                setCountersOffset(0)
              }}
              className={`${partnerInput} min-h-[34px] w-[148px] font-mono-num text-[12px]`}
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="report-end-date"
              className="block text-[11px] font-medium text-[var(--qb-text-muted)]"
            >
              End date
            </label>
            <input
              id="report-end-date"
              type="date"
              value={endDate}
              onChange={(e) => {
                setPreset('custom')
                setEndDate(e.target.value)
                setHourlyOffset(0)
                setServicesOffset(0)
                setCountersOffset(0)
              }}
              className={`${partnerInput} min-h-[34px] w-[148px] font-mono-num text-[12px]`}
            />
          </div>

          <div className="space-y-1 min-w-[180px] flex-1 max-w-[260px]">
            <label
              htmlFor="report-service-filter"
              className="block text-[11px] font-medium text-[var(--qb-text-muted)]"
            >
              Service
            </label>
            <select
              id="report-service-filter"
              value={selectedServiceId}
              onChange={(e) => {
                setSelectedServiceId(e.target.value)
                setHourlyOffset(0)
                setServicesOffset(0)
                setCountersOffset(0)
              }}
              className={`${partnerSelect} w-full min-h-[34px]`}
            >
              <option value="">All services</option>
              {servicesList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {rangeValidationError && (
          <p
            role="alert"
            data-testid="reports-range-error"
            className="mt-2.5 text-[12px] text-[var(--qb-err-ink)]"
          >
            {rangeValidationError}
          </p>
        )}
      </PartnerPanel>

      {/* Error State */}
      {errorState && (
        <PartnerPanel className="p-6 border-[var(--qb-err-line)] bg-[var(--qb-err-bg)]/40">
          <div role="alert" data-testid="reports-error" className="space-y-2">
            <div className="text-[14px] font-semibold text-[var(--qb-err-ink)]">
              {errorState.kind === 'unauthorized'
                ? 'Access denied'
                : errorState.kind === 'expired'
                  ? 'Session expired'
                  : errorState.kind === 'rate_limited'
                    ? 'Rate limit reached'
                    : errorState.kind === 'unavailable'
                      ? 'Reporting temporarily unavailable'
                      : errorState.kind === 'validation'
                        ? 'Invalid report parameters'
                        : 'Unable to load reports'}
            </div>
            <p className="text-[13px] text-[var(--qb-text-secondary)]">{errorState.message}</p>
            {errorState.kind !== 'unauthorized' && errorState.kind !== 'validation' && (
              <button type="button" onClick={handleRefresh} className={partnerBtnSm}>
                Retry
              </button>
            )}
          </div>
        </PartnerPanel>
      )}

      {/* Warnings (non-production, simulated, mixed provenance, invalid TZ, anomalies) */}
      {summaryData && (
        <ReportWarningsBanner
          warnings={summaryData.data_quality.warnings}
          testId="reports-warnings"
        />
      )}

      {/* Loading skeleton */}
      {loading && !summaryData && !errorState && (
        <div
          data-testid="reports-loading"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
          aria-busy="true"
        >
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-[104px] rounded-[10px] border border-[var(--qb-border)] bg-[var(--qb-surface-subtle)] animate-pulse"
            />
          ))}
        </div>
      )}

      {/* Loaded Summary Sections */}
      {summaryData && intake && comp && snap && !errorState && (
        <>
          {/* Live Capacity Snapshot */}
          <section aria-labelledby="heading-live-snapshot" className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2
                  id="heading-live-snapshot"
                  className="text-[13px] font-semibold text-[var(--qb-text)]"
                >
                  Live Capacity Snapshot
                </h2>
                <PartnerBadge tone="accent" dot>
                  Live now
                </PartnerBadge>
                <MetricHelpTip label="Live Capacity Snapshot">
                  Present-time counts captured when this report loaded. Historical counter staffing
                  is not reconstructed from past dates.
                </MetricHelpTip>
              </div>
              <span className="text-[11px] text-[var(--qb-text-muted)]">
                Present-time only — uses strict active-staff membership checks.
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <ReportKpiTile
                testId="kpi-active-counters"
                label="Active counters"
                value={formatCount(snap.active_counters_now)}
                basis="live"
                subline={`${formatCount(snap.total_counters)} total configured`}
              />
              <ReportKpiTile
                testId="kpi-staffed-counters"
                label="Staffed active"
                value={formatCount(snap.staffed_active_counters_now)}
                basis="live"
                subline="Authorized & assigned"
              />
              <ReportKpiTile
                testId="kpi-unstaffed-counters"
                label="Unstaffed active"
                value={formatCount(snap.unstaffed_active_counters_now)}
                basis="live"
                subline="Open without staff"
              />
              <ReportKpiTile
                label="Waiting now"
                value={formatCount(snap.waiting_now)}
                basis="live"
              />
              <ReportKpiTile
                label="Called now"
                value={formatCount(snap.called_now)}
                basis="live"
              />
              <ReportKpiTile
                label="In service now"
                value={formatCount(snap.in_service_now)}
                basis="live"
                subline={`${formatCount(snap.paused_counters_now)} paused · ${formatCount(snap.maintenance_counters_now)} maint.`}
              />
            </div>
          </section>

          {/* Intake Cohort KPIs */}
          <section aria-labelledby="heading-intake-cohort" className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2
                  id="heading-intake-cohort"
                  className="text-[13px] font-semibold text-[var(--qb-text)]"
                >
                  Issued Token Cohort
                </h2>
                <PartnerBadge tone="info">By issue date</PartnerBadge>
                <MetricHelpTip label="Issued Token Cohort">
                  Groups tokens by the facility-local date they were issued, then tracks their
                  current outcome. In-flight tokens are excluded from Completion Rate.
                </MetricHelpTip>
              </div>
              {intake.legacy_without_issued_date_in_window > 0 && (
                <span className="text-[11.5px] text-[var(--qb-warn-ink)]">
                  {formatCount(intake.legacy_without_issued_date_in_window)} older record(s)
                  missing an issue date excluded
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <ReportKpiTile
                testId="kpi-tokens-issued"
                label="Tokens issued"
                value={formatCount(intake.total_issued)}
                basis="issued_date"
                helpText="All queue tokens issued on dates within the selected range in this facility's local timezone."
                subline={`${formatCount(intake.in_flight_count)} in flight · ${formatCount(intake.terminal_outcome_count)} finished`}
              />
              <ReportKpiTile
                testId="kpi-completion-rate"
                label="Completion rate"
                value={formatRatePercent(intake.completion_rate.rate)}
                basis="issued_date"
                helpText="Denominator: finished outcomes only (Completed + Cancelled + No-show). Excludes in-flight tokens so ongoing queues do not depress the rate."
                badge={
                  <MetricStatusBadge
                    status={intake.completion_rate.status}
                    sampleCount={intake.completion_rate.denominator_terminal}
                  />
                }
                subline={
                  intake.completion_rate.denominator_terminal === 0
                    ? 'No finished outcomes yet — rate unavailable'
                    : `${formatCount(intake.completion_rate.numerator_completed)} completed ÷ ${formatCount(intake.completion_rate.denominator_terminal)} finished (excludes ${formatCount(intake.completion_rate.in_flight_count)} in flight)`
                }
              />
              <ReportKpiTile
                label="Completed (cohort)"
                value={formatCount(intake.completed_count)}
                basis="issued_date"
                helpText="Tokens issued in this date range that have reached Completed status."
                subline={`${formatCount(intake.cancelled_count)} cancelled · ${formatCount(intake.no_show_count)} no-show`}
              />
            </div>
          </section>

          {/* Completion Activity KPIs */}
          <section aria-labelledby="heading-completion-activity" className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2
                  id="heading-completion-activity"
                  className="text-[13px] font-semibold text-[var(--qb-text)]"
                >
                  Completion Activity
                </h2>
                <PartnerBadge tone="accent">By completion time</PartnerBadge>
                <MetricHelpTip label="Completion Activity">
                  Measures completed visits finished during the selected window, regardless of when
                  the token was originally issued.
                </MetricHelpTip>
              </div>
              <span className="text-[11px] text-[var(--qb-text-muted)]">
                Completed visits only — excludes in-progress sessions and predicted wait times.
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 sm:gap-3">
              <ReportKpiTile
                testId="kpi-completed-services"
                label="Completed services"
                value={formatCount(comp.completed_sessions)}
                basis="completed_at"
                helpText="Total sessions completed during the selected window. Transferred sessions are counted once."
                subline="Transferred sessions counted once"
              />
              <ReportKpiTile
                testId="kpi-avg-wait"
                label="Avg / median wait"
                value={formatDurationSeconds(comp.total_queue_wait.avg_seconds)}
                basis="completed_at"
                helpText="Total elapsed time from check-in until service began, including any recall delays."
                badge={
                  <MetricStatusBadge
                    status={comp.total_queue_wait.status}
                    sampleCount={comp.total_queue_wait.sample_count}
                  />
                }
                subline={describeMetricStatSubline(
                  comp.total_queue_wait,
                  `Median ${formatDurationSeconds(comp.total_queue_wait.median_seconds)}`
                )}
              />
              <ReportKpiTile
                testId="kpi-p95-wait"
                label="P95 queue wait"
                value={formatDurationSeconds(comp.total_queue_wait.p95_seconds)}
                basis="completed_at"
                helpText="95th percentile total wait time. Small samples make P95 highly sensitive to a single long visit."
                badge={
                  <MetricStatusBadge
                    status={comp.total_queue_wait.status}
                    sampleCount={comp.total_queue_wait.sample_count}
                  />
                }
                subline={
                  comp.total_queue_wait.status === 'insufficient_sample'
                    ? `Insufficient sample (n=${formatCount(comp.total_queue_wait.sample_count)} of ${comp.total_queue_wait.low_sample_threshold}) · includes recall`
                    : describeMetricStatSubline(comp.total_queue_wait, 'Includes recall time')
                }
              />
              <ReportKpiTile
                label="First-call wait"
                value={formatDurationSeconds(comp.first_call_wait.avg_seconds)}
                basis="completed_at"
                helpText="Time from check-in until the first counter call event was recorded."
                badge={
                  <MetricStatusBadge
                    status={comp.first_call_wait.status}
                    sampleCount={comp.first_call_wait.sample_count}
                  />
                }
                subline={describeMetricStatSubline(comp.first_call_wait)}
              />
              <ReportKpiTile
                testId="kpi-service-duration"
                label="Service duration"
                value={formatDurationSeconds(comp.service_duration.avg_seconds)}
                basis="completed_at"
                helpText="Active counter time from service start to completion."
                badge={
                  <MetricStatusBadge
                    status={comp.service_duration.status}
                    sampleCount={comp.service_duration.sample_count}
                  />
                }
                subline={describeMetricStatSubline(
                  comp.service_duration,
                  `Median ${formatDurationSeconds(comp.service_duration.median_seconds)}`
                )}
              />
            </div>
          </section>

          {/* Tabs */}
          <div
            role="tablist"
            aria-label="Report views"
            className="flex flex-wrap gap-1 border-b border-[var(--qb-border)] pb-2"
          >
            {(
              [
                { id: 'overview', label: 'Overview & Daily Trends' },
                { id: 'hourly', label: 'Hourly Activity' },
                { id: 'services', label: 'Service Breakdown' },
                { id: 'counters', label: 'Counter Breakdown' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                role="tab"
                type="button"
                data-testid={`tab-report-${t.id}`}
                aria-selected={activeTab === t.id}
                onClick={() => setActiveTab(t.id)}
                className={`min-h-[34px] px-3 rounded-[7px] text-[12.5px] font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] ${
                  activeTab === t.id
                    ? 'bg-[var(--qb-surface)] border border-[var(--qb-border-strong)] text-[var(--qb-text)] font-semibold'
                    : 'border border-transparent text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Tab Panels */}
          {activeTab === 'overview' && (
            <div className="space-y-4">
              <PartnerPanel className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[var(--qb-text)]">
                      Daily Activity
                    </h3>
                    <p className="text-[12px] text-[var(--qb-text-muted)]">
                      Issued tokens are grouped by issue date; completed services are grouped by
                      completion time. Because they measure different groups, do not divide one by
                      the other.
                    </p>
                  </div>
                </div>
                <DailyActivityChart items={dailyData?.items || []} timezone={resolvedTz} />
              </PartnerPanel>

              <PartnerPanel className="p-4 sm:p-5 space-y-3">
                <div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-[14px] font-semibold text-[var(--qb-text)]">
                      Issued Token Outcome Distribution
                    </h3>
                    <MetricHelpTip label="Outcome Distribution Denominator">
                      Denominator: all {formatCount(intake.total_issued)} tokens issued in this
                      window (including in-flight tokens). By contrast, Completion Rate divides
                      only by finished outcomes ({formatCount(intake.terminal_outcome_count)}).
                    </MetricHelpTip>
                  </div>
                  <p className="text-[12px] text-[var(--qb-text-muted)]">
                    Share of <strong>all tokens issued</strong> in this window (includes in-flight
                    tokens). Completion Rate above excludes in-flight tokens.
                  </p>
                </div>
                <OutcomeDistributionBar cohort={intake} />
              </PartnerPanel>
            </div>
          )}

          {activeTab === 'hourly' && (
            <PartnerPanel className="p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-[14px] font-semibold text-[var(--qb-text)]">
                    Hourly Operational Activity
                  </h3>
                  <p className="text-[12px] text-[var(--qb-text-muted)]">
                    Each bucket carries its UTC offset label so repeated DST fall-back hours remain
                    separate.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-[12px] text-[var(--qb-text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hourlyIncludeEmpty}
                    onChange={(e) => {
                      setHourlyIncludeEmpty(e.target.checked)
                      setHourlyOffset(0)
                    }}
                  />
                  Include empty hours
                </label>
              </div>

              {tabError && (
                <div role="alert" className="text-[12.5px] text-[var(--qb-err-ink)]">
                  {tabError.message}
                </div>
              )}

              {tabLoading && !hourlyData ? (
                <div className="py-8 text-center text-[13px] text-[var(--qb-text-muted)]">
                  Loading hourly buckets…
                </div>
              ) : hourlyData ? (
                <>
                  <HourlyActivityChart items={hourlyData.items} timezone={resolvedTz} />

                  <div className="overflow-x-auto border border-[var(--qb-border)] rounded-[8px]">
                    <table className="w-full text-left text-[12px] border-collapse">
                      <caption className="sr-only">
                        Hourly operational activity breakdown in {resolvedTz}
                      </caption>
                      <thead className="bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)]">
                        <tr>
                          <th scope="col" className="py-2 px-3 font-medium">Local Date</th>
                          <th scope="col" className="py-2 px-3 font-medium">Hour &amp; Offset</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Checked In</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Completed</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Avg Wait</th>
                          <th scope="col" className="py-2 px-3 font-medium">Sample</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--qb-border)]">
                        {hourlyData.items.length === 0 ? (
                          <tr>
                            <td
                              colSpan={6}
                              className="py-6 px-3 text-center text-[var(--qb-text-muted)]"
                            >
                              No hourly buckets match this filter.
                            </td>
                          </tr>
                        ) : (
                          hourlyData.items.map((pt) => (
                            <tr key={pt.bucket_start_utc}>
                              <td className="py-2 px-3 font-mono-num">{pt.local_date}</td>
                              <td className="py-2 px-3 font-mono-num whitespace-nowrap">
                                {String(pt.local_hour).padStart(2, '0')}:00{' '}
                                <span className="text-[var(--qb-text-muted)]">
                                  ({pt.utc_offset_label})
                                </span>
                              </td>
                              <td className="py-2 px-3 font-mono-num text-right">
                                {formatCount(pt.checked_in_count)}
                              </td>
                              <td className="py-2 px-3 font-mono-num text-right">
                                {formatCount(pt.completed_activity_count)}
                              </td>
                              <td className="py-2 px-3 font-mono-num text-right">
                                {formatDurationSeconds(pt.total_queue_wait.avg_seconds)}
                              </td>
                              <td className="py-2 px-3">
                                <MetricStatusBadge
                                  status={pt.total_queue_wait.status}
                                  sampleCount={pt.total_queue_wait.sample_count}
                                />
                                {pt.total_queue_wait.status === 'sufficient' && (
                                  <span className="font-mono-num text-[var(--qb-text-muted)]">
                                    n={pt.total_queue_wait.sample_count}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--qb-text-muted)]">
                    <span className="font-mono-num">
                      Showing {hourlyData.total === 0 ? 0 : hourlyOffset + 1}–
                      {Math.min(hourlyOffset + hourlyData.items.length, hourlyData.total)} of{' '}
                      {hourlyData.total}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        className={partnerBtnSm}
                        disabled={hourlyOffset === 0}
                        onClick={() => setHourlyOffset(Math.max(0, hourlyOffset - PAGE_SIZE_HOURLY))}
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        className={partnerBtnSm}
                        disabled={hourlyOffset + PAGE_SIZE_HOURLY >= hourlyData.total}
                        onClick={() => setHourlyOffset(hourlyOffset + PAGE_SIZE_HOURLY)}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </>
              ) : null}
            </PartnerPanel>
          )}

          {activeTab === 'services' && (
            <PartnerPanel className="p-4 sm:p-5 space-y-4">
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--qb-text)]">
                  Service Breakdown
                </h3>
                <p className="text-[12px] text-[var(--qb-text-muted)]">
                  Server-side paginated metrics per service. Counter capacity columns reflect a
                  present-time live snapshot.
                </p>
              </div>

              {tabError && (
                <div role="alert" className="text-[12.5px] text-[var(--qb-err-ink)]">
                  {tabError.message}
                </div>
              )}

              {tabLoading && !servicesData ? (
                <div className="py-8 text-center text-[13px] text-[var(--qb-text-muted)]">
                  Loading service breakdown…
                </div>
              ) : servicesData ? (
                <>
                  <div className="overflow-x-auto border border-[var(--qb-border)] rounded-[8px]">
                    <table
                      data-testid="services-breakdown-table"
                      className="w-full text-left text-[12px] border-collapse"
                    >
                      <caption className="sr-only">
                        Service-level operational breakdown and current staffing
                      </caption>
                      <thead className="bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)]">
                        <tr>
                          <th scope="col" className="py-2 px-3 font-medium">Service</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Issued</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Completion Rate</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Completed</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Avg Wait</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Duration</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Live Queue</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">
                            Staffed / Active (Live)
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--qb-border)]">
                        {servicesData.items.length === 0 ? (
                          <tr>
                            <td
                              colSpan={8}
                              className="py-6 px-3 text-center text-[var(--qb-text-muted)]"
                            >
                              No services found for this filter.
                            </td>
                          </tr>
                        ) : (
                          servicesData.items.map((svc) => (
                            <tr key={svc.service_id}>
                              <td className="py-2.5 px-3">
                                <div className="font-medium text-[var(--qb-text)]">
                                  {svc.service_name}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                  <PartnerBadge tone={provenanceTone(svc.provenance_classification)}>
                                    {formatProvenanceClassLabel(svc.provenance_classification)}
                                  </PartnerBadge>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right">
                                {formatCount(svc.intake_cohort.total_issued)}
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right">
                                {formatRatePercent(svc.intake_cohort.completion_rate.rate)}
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right">
                                {formatCount(svc.completion_activity.completed_sessions)}
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right">
                                <div>
                                  {formatDurationSeconds(
                                    svc.completion_activity.total_queue_wait.avg_seconds
                                  )}
                                </div>
                                <div className="text-[10.5px] text-[var(--qb-text-muted)]">
                                  n={svc.completion_activity.total_queue_wait.sample_count}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right">
                                {formatDurationSeconds(
                                  svc.completion_activity.service_duration.avg_seconds
                                )}
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right">
                                {formatCount(svc.waiting_now)}W / {formatCount(svc.in_service_now)}S
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right">
                                {formatCount(svc.staffed_active_counters_now)} /{' '}
                                {formatCount(svc.active_counters_now)}
                                <div className="text-[10.5px] text-[var(--qb-text-muted)]">
                                  {formatCount(svc.unstaffed_active_counters_now)} unstaffed
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--qb-text-muted)]">
                    <span className="font-mono-num">
                      Showing {servicesData.total === 0 ? 0 : servicesOffset + 1}–
                      {Math.min(servicesOffset + servicesData.items.length, servicesData.total)} of{' '}
                      {servicesData.total}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        className={partnerBtnSm}
                        disabled={servicesOffset === 0}
                        onClick={() =>
                          setServicesOffset(Math.max(0, servicesOffset - PAGE_SIZE_TABLE))
                        }
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        className={partnerBtnSm}
                        disabled={servicesOffset + PAGE_SIZE_TABLE >= servicesData.total}
                        onClick={() => setServicesOffset(servicesOffset + PAGE_SIZE_TABLE)}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </>
              ) : null}
            </PartnerPanel>
          )}

          {activeTab === 'counters' && (
            <PartnerPanel className="p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-[14px] font-semibold text-[var(--qb-text)]">
                    Counter Attribution &amp; Handoffs
                  </h3>
                  <p className="text-[12px] text-[var(--qb-text-muted)]">
                    Distinguishes starting counter events, completing counter attribution, and
                    transfers. Per-counter durations, operator rankings, and SLA percentages are
                    intentionally omitted.
                  </p>
                </div>
                {countersData && (
                  <div className="flex flex-wrap gap-2 text-[11.5px]">
                    <PartnerBadge tone="neutral">
                      Unknown starts: {formatCount(countersData.unknown_starting_counter_count)}
                    </PartnerBadge>
                    <PartnerBadge
                      tone={countersData.unknown_completing_counter_count > 0 ? 'warn' : 'neutral'}
                    >
                      Unknown completions:{' '}
                      {formatCount(countersData.unknown_completing_counter_count)}
                    </PartnerBadge>
                  </div>
                )}
              </div>

              {tabError && (
                <div role="alert" className="text-[12.5px] text-[var(--qb-err-ink)]">
                  {tabError.message}
                </div>
              )}

              {tabLoading && !countersData ? (
                <div className="py-8 text-center text-[13px] text-[var(--qb-text-muted)]">
                  Loading counter attribution…
                </div>
              ) : countersData ? (
                <>
                  <div className="overflow-x-auto border border-[var(--qb-border)] rounded-[8px]">
                    <table
                      data-testid="counters-breakdown-table"
                      className="w-full text-left text-[12px] border-collapse"
                    >
                      <caption className="sr-only">
                        Counter attribution and session handoff breakdown
                      </caption>
                      <thead className="bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)]">
                        <tr>
                          <th scope="col" className="py-2 px-3 font-medium">Counter</th>
                          <th scope="col" className="py-2 px-3 font-medium">Service</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Started</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Completed</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Logged / Inferred</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Handoffs In</th>
                          <th scope="col" className="py-2 px-3 font-medium text-right">Handoffs Out</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--qb-border)]">
                        {countersData.items.length === 0 ? (
                          <tr>
                            <td
                              colSpan={7}
                              className="py-6 px-3 text-center text-[var(--qb-text-muted)]"
                            >
                              No counters found for this filter.
                            </td>
                          </tr>
                        ) : (
                          countersData.items.map((cnt) => (
                            <tr key={cnt.counter_id}>
                              <td className="py-2.5 px-3 font-medium text-[var(--qb-text)]">
                                {cnt.counter_name}
                                <span className="ml-2 text-[10.5px] font-normal text-[var(--qb-text-muted)]">
                                  {cnt.counter_status}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-[var(--qb-text-secondary)]">
                                {cnt.service_name}
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right">
                                {formatCount(cnt.started_sessions)}
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right font-semibold text-[var(--qb-text)]">
                                {formatCount(cnt.completed_sessions)}
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right text-[var(--qb-text-secondary)]">
                                {formatCount(cnt.completed_from_event)} /{' '}
                                {formatCount(cnt.completed_inferred_no_handoff)}
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right">
                                {formatCount(cnt.handoffs_in)}
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right">
                                {formatCount(cnt.handoffs_out)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  {countersData.metric_limitations.length > 0 && (
                    <ul className="list-disc pl-5 text-[11.5px] text-[var(--qb-text-muted)] space-y-1">
                      {countersData.metric_limitations.map((lim) => (
                        <li key={lim}>{lim}</li>
                      ))}
                    </ul>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--qb-text-muted)]">
                    <span className="font-mono-num">
                      Showing {countersData.total === 0 ? 0 : countersOffset + 1}–
                      {Math.min(countersOffset + countersData.items.length, countersData.total)} of{' '}
                      {countersData.total}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        className={partnerBtnSm}
                        disabled={countersOffset === 0}
                        onClick={() =>
                          setCountersOffset(Math.max(0, countersOffset - PAGE_SIZE_TABLE))
                        }
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        className={partnerBtnSm}
                        disabled={countersOffset + PAGE_SIZE_TABLE >= countersData.total}
                        onClick={() => setCountersOffset(countersOffset + PAGE_SIZE_TABLE)}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </>
              ) : null}
            </PartnerPanel>
          )}
        </>
      )}
    </div>
  )
}

export default PartnerReportsPage
