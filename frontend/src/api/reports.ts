/**
 * Authenticated API client for Phase 2F.2 operational reporting & admin analytics.
 */

import type {
  AdminAnalyticsFacilitiesResponse,
  AdminAnalyticsOverviewResponse,
  ExportDataset,
  FacilityCountersReportResponse,
  FacilityDailyReportResponse,
  FacilityHourlyReportResponse,
  FacilityReportSummaryResponse,
  FacilityServicesReportResponse,
} from '../types/reports'
import { authenticatedFetch } from './auth'
import { API_BASE_URL, ApiError, parseRetryAfterSeconds } from './client'

export interface ReportFilterParams {
  startDate?: string
  endDate?: string
  serviceIds?: string[]
}

function buildReportQuery(
  filters: ReportFilterParams,
  extra: Record<string, string | number | boolean | undefined> = {}
): string {
  const params = new URLSearchParams()
  if (filters.startDate) params.set('start_date', filters.startDate)
  if (filters.endDate) params.set('end_date', filters.endDate)
  if (filters.serviceIds) {
    for (const id of filters.serviceIds) {
      if (id) params.append('service_id', id)
    }
  }
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined && value !== '') {
      params.set(key, String(value))
    }
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

async function parseJsonOrThrow<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) {
    let detail: string | undefined
    try {
      const body = await response.json()
      if (typeof body?.detail === 'string') {
        detail = body.detail
      } else if (Array.isArray(body?.detail) && body.detail.length > 0) {
        const first = body.detail[0]
        const loc = Array.isArray(first?.loc) ? first.loc.slice(1).join('.') : ''
        detail = loc ? `${loc}: ${first?.msg || 'Invalid value'}` : String(first?.msg || fallback)
      }
    } catch {
      // Ignore non-JSON error bodies
    }
    const retryAfter = parseRetryAfterSeconds(response.headers.get('Retry-After'))
    throw new ApiError(
      response.status,
      detail || `${fallback} (HTTP ${response.status})`,
      detail,
      retryAfter
    )
  }
  return response.json() as Promise<T>
}

export async function fetchFacilityReportSummary(
  facilityId: string,
  filters: ReportFilterParams = {},
  signal?: AbortSignal
): Promise<FacilityReportSummaryResponse> {
  const qs = buildReportQuery(filters)
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/reports/summary${qs}`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseJsonOrThrow<FacilityReportSummaryResponse>(res, 'Unable to load report summary')
}

export async function fetchFacilityReportDaily(
  facilityId: string,
  filters: ReportFilterParams = {},
  signal?: AbortSignal
): Promise<FacilityDailyReportResponse> {
  const qs = buildReportQuery(filters)
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/reports/daily${qs}`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseJsonOrThrow<FacilityDailyReportResponse>(res, 'Unable to load daily time series')
}

export async function fetchFacilityReportHourly(
  facilityId: string,
  filters: ReportFilterParams = {},
  options: { includeEmpty?: boolean; limit?: number; offset?: number } = {},
  signal?: AbortSignal
): Promise<FacilityHourlyReportResponse> {
  const qs = buildReportQuery(filters, {
    include_empty: options.includeEmpty ?? true,
    limit: options.limit ?? 168,
    offset: options.offset ?? 0,
  })
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/reports/hourly${qs}`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseJsonOrThrow<FacilityHourlyReportResponse>(res, 'Unable to load hourly time series')
}

export async function fetchFacilityReportServices(
  facilityId: string,
  filters: ReportFilterParams = {},
  options: { limit?: number; offset?: number } = {},
  signal?: AbortSignal
): Promise<FacilityServicesReportResponse> {
  const qs = buildReportQuery(filters, {
    limit: options.limit ?? 20,
    offset: options.offset ?? 0,
  })
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/reports/services${qs}`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseJsonOrThrow<FacilityServicesReportResponse>(res, 'Unable to load service breakdown')
}

export async function fetchFacilityReportCounters(
  facilityId: string,
  filters: ReportFilterParams = {},
  options: { limit?: number; offset?: number } = {},
  signal?: AbortSignal
): Promise<FacilityCountersReportResponse> {
  const qs = buildReportQuery(filters, {
    limit: options.limit ?? 20,
    offset: options.offset ?? 0,
  })
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/reports/counters${qs}`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseJsonOrThrow<FacilityCountersReportResponse>(res, 'Unable to load counter breakdown')
}

export async function downloadFacilityReportCsv(
  facilityId: string,
  dataset: ExportDataset,
  filters: ReportFilterParams = {},
  signal?: AbortSignal
): Promise<{ filename: string; blob: Blob }> {
  const qs = buildReportQuery(filters, { dataset })
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/reports/export.csv${qs}`,
    { headers: { Accept: 'text/csv' }, signal }
  )
  if (!res.ok) {
    let detail: string | undefined
    try {
      const body = await res.json()
      if (typeof body?.detail === 'string') detail = body.detail
    } catch {
      // Ignore non-JSON bodies
    }
    const retryAfter = parseRetryAfterSeconds(res.headers.get('Retry-After'))
    throw new ApiError(
      res.status,
      detail || `Unable to export CSV (HTTP ${res.status})`,
      detail,
      retryAfter
    )
  }
  const cd = res.headers.get('Content-Disposition') || ''
  const match = cd.match(/filename="([^"]+)"/)
  const rawName = match?.[1] || `facility-report-${dataset}.csv`
  const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_')
  const blob = await res.blob()
  return { filename: safeName, blob }
}

export interface AdminAnalyticsFilters {
  startDate?: string
  endDate?: string
  includeSimulated?: boolean
  includeMixedProvenance?: boolean
  partnershipStatus?: string
  publicationStatus?: string
  dataProvenance?: string
  limit?: number
  offset?: number
}

export async function fetchAdminAnalyticsOverview(
  filters: Pick<
    AdminAnalyticsFilters,
    'startDate' | 'endDate' | 'includeSimulated' | 'includeMixedProvenance'
  > = {},
  signal?: AbortSignal
): Promise<AdminAnalyticsOverviewResponse> {
  const params = new URLSearchParams()
  if (filters.startDate) params.set('start_date', filters.startDate)
  if (filters.endDate) params.set('end_date', filters.endDate)
  if (filters.includeSimulated !== undefined) {
    params.set('include_simulated', String(filters.includeSimulated))
  }
  if (filters.includeMixedProvenance !== undefined) {
    params.set('include_mixed_provenance', String(filters.includeMixedProvenance))
  }
  const qs = params.toString()
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/analytics/overview${qs ? `?${qs}` : ''}`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseJsonOrThrow<AdminAnalyticsOverviewResponse>(
    res,
    'Unable to load platform analytics overview'
  )
}

export async function fetchAdminAnalyticsFacilities(
  filters: AdminAnalyticsFilters = {},
  signal?: AbortSignal
): Promise<AdminAnalyticsFacilitiesResponse> {
  const params = new URLSearchParams()
  if (filters.startDate) params.set('start_date', filters.startDate)
  if (filters.endDate) params.set('end_date', filters.endDate)
  if (filters.includeSimulated !== undefined) {
    params.set('include_simulated', String(filters.includeSimulated))
  }
  if (filters.includeMixedProvenance !== undefined) {
    params.set('include_mixed_provenance', String(filters.includeMixedProvenance))
  }
  if (filters.partnershipStatus) params.set('partnership_status', filters.partnershipStatus)
  if (filters.publicationStatus) params.set('publication_status', filters.publicationStatus)
  if (filters.dataProvenance) params.set('data_provenance', filters.dataProvenance)
  params.set('limit', String(filters.limit ?? 20))
  params.set('offset', String(filters.offset ?? 0))
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/admin/analytics/facilities?${params.toString()}`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseJsonOrThrow<AdminAnalyticsFacilitiesResponse>(
    res,
    'Unable to load facility analytics breakdown'
  )
}
