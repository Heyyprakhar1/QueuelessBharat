import type { PaginatedResponse } from '../types/adminDirectory'
import type {
  CounterAssignmentItem,
  CounterStatus,
  FacilityCounterSummaryItem,
  FacilityMembershipItem,
  FacilityOperationalSettingsResponse,
  FacilityOperationalSettingsUpdatePayload,
  FacilityOperationalSummaryResponse,
  FacilityRole,
  FacilityServiceSummaryItem,
  OperatorScopeResponse,
  PartnershipReadinessResponse,
  ServiceAvailabilityResponse,
  ServiceAvailabilityStatus,
} from '../types/operations'
import type { Counter, QueueSession } from '../types/queue'
import { authenticatedFetch } from './auth'
import { API_BASE_URL, ApiError, parseRetryAfterSeconds } from './client'

async function parseOrThrow<T>(response: Response, fallback: string): Promise<T> {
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
      // Ignore non-JSON bodies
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

export async function fetchOperatorScope(signal?: AbortSignal): Promise<OperatorScopeResponse> {
  const res = await authenticatedFetch(`${API_BASE_URL}/api/v1/operations/me/scope`, {
    headers: { Accept: 'application/json' },
    signal,
  })
  return parseOrThrow<OperatorScopeResponse>(res, 'Unable to load operational scope')
}

export async function fetchFacilitySummary(
  facilityId: string,
  signal?: AbortSignal
): Promise<FacilityOperationalSummaryResponse> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/summary`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseOrThrow<FacilityOperationalSummaryResponse>(res, 'Unable to load facility summary')
}

export async function fetchFacilityServices(
  facilityId: string,
  signal?: AbortSignal
): Promise<FacilityServiceSummaryItem[]> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/services`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseOrThrow<FacilityServiceSummaryItem[]>(res, 'Unable to load facility services')
}

export async function fetchFacilityCounters(
  facilityId: string,
  signal?: AbortSignal
): Promise<FacilityCounterSummaryItem[]> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/counters`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseOrThrow<FacilityCounterSummaryItem[]>(res, 'Unable to load facility counters')
}

export async function fetchFacilityReadinessScoped(
  facilityId: string,
  signal?: AbortSignal
): Promise<PartnershipReadinessResponse> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/readiness`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseOrThrow<PartnershipReadinessResponse>(res, 'Unable to load readiness checklist')
}

export async function fetchFacilitySettings(
  facilityId: string,
  signal?: AbortSignal
): Promise<FacilityOperationalSettingsResponse> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/settings`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseOrThrow<FacilityOperationalSettingsResponse>(res, 'Unable to load facility settings')
}

export async function updateFacilitySettings(
  facilityId: string,
  payload: FacilityOperationalSettingsUpdatePayload
): Promise<FacilityOperationalSettingsResponse> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/settings`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseOrThrow<FacilityOperationalSettingsResponse>(
    res,
    'Unable to update facility settings'
  )
}

export async function createCounter(payload: {
  service_id: string
  name: string
  status?: CounterStatus
}): Promise<Counter> {
  const res = await authenticatedFetch(`${API_BASE_URL}/api/v1/counters`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseOrThrow<Counter>(res, 'Unable to create counter')
}

export async function updateCounterStatus(
  counterId: string,
  payload: { status: CounterStatus; reason?: string }
): Promise<Counter> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/counters/${encodeURIComponent(counterId)}/status`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseOrThrow<Counter>(res, 'Unable to update counter status')
}

export async function updateCounter(
  counterId: string,
  payload: { name?: string; service_id?: string; reason?: string }
): Promise<Counter> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/counters/${encodeURIComponent(counterId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseOrThrow<Counter>(res, 'Unable to update counter')
}

export async function updateServiceAvailability(
  serviceId: string,
  payload: { availability_status: ServiceAvailabilityStatus; reason?: string }
): Promise<ServiceAvailabilityResponse> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/services/${encodeURIComponent(serviceId)}/availability`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseOrThrow<ServiceAvailabilityResponse>(res, 'Unable to update service availability')
}

export async function updateServiceSettings(
  serviceId: string,
  payload: { token_prefix: string | null }
): Promise<ServiceAvailabilityResponse> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/services/${encodeURIComponent(serviceId)}/settings`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseOrThrow<ServiceAvailabilityResponse>(res, 'Unable to update token prefix')
}

export async function handoffQueueSession(
  sessionId: string,
  payload: {
    destination_counter_id: string
    reason?: string
    reason_code?: string
    idempotency_key?: string
  }
): Promise<QueueSession> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/queue/${encodeURIComponent(sessionId)}/handoff`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      retryOn401: payload.idempotency_key ? 'idempotent' : 'none',
      idempotencyKey: payload.idempotency_key,
      body: JSON.stringify(payload),
    }
  )
  return parseOrThrow<QueueSession>(res, 'Unable to hand off queue session')
}

export async function fetchFacilityMemberships(
  facilityId: string,
  includeInactive = false,
  signal?: AbortSignal
): Promise<PaginatedResponse<FacilityMembershipItem>> {
  const params = new URLSearchParams({
    include_inactive: String(includeInactive),
    limit: '100',
    offset: '0',
  })
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/facilities/${encodeURIComponent(facilityId)}/memberships?${params.toString()}`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseOrThrow<PaginatedResponse<FacilityMembershipItem>>(
    res,
    'Unable to load facility staff roster'
  )
}

export async function createFacilityMembership(
  facilityId: string,
  payload: {
    user_id: string
    facility_role: FacilityRole
    assigned_service_id?: string | null
    note?: string
  }
): Promise<FacilityMembershipItem> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/facilities/${encodeURIComponent(facilityId)}/memberships`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseOrThrow<FacilityMembershipItem>(res, 'Unable to add staff membership')
}

export async function updateFacilityMembership(
  facilityId: string,
  membershipId: string,
  payload: {
    facility_role?: FacilityRole
    assigned_service_id?: string | null
    is_active?: boolean
    note?: string
  }
): Promise<FacilityMembershipItem> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/facilities/${encodeURIComponent(facilityId)}/memberships/${encodeURIComponent(membershipId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseOrThrow<FacilityMembershipItem>(res, 'Unable to update staff membership')
}

export async function revokeFacilityMembership(
  facilityId: string,
  membershipId: string,
  note?: string
): Promise<FacilityMembershipItem> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/facilities/${encodeURIComponent(facilityId)}/memberships/${encodeURIComponent(membershipId)}/revoke`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ note: note || null }),
    }
  )
  return parseOrThrow<FacilityMembershipItem>(res, 'Unable to revoke staff membership')
}

export async function fetchCounterAssignments(
  facilityId: string,
  includeReleased = false,
  signal?: AbortSignal
): Promise<PaginatedResponse<CounterAssignmentItem>> {
  const params = new URLSearchParams({
    include_released: String(includeReleased),
    limit: '100',
    offset: '0',
  })
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/facilities/${encodeURIComponent(facilityId)}/counter-assignments?${params.toString()}`,
    { headers: { Accept: 'application/json' }, signal }
  )
  return parseOrThrow<PaginatedResponse<CounterAssignmentItem>>(
    res,
    'Unable to load counter assignments'
  )
}

export async function createCounterAssignment(
  facilityId: string,
  payload: { counter_id: string; facility_membership_id: string; note?: string }
): Promise<CounterAssignmentItem> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/facilities/${encodeURIComponent(facilityId)}/counter-assignments`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  return parseOrThrow<CounterAssignmentItem>(res, 'Unable to assign operator to counter')
}

export async function releaseCounterAssignment(
  facilityId: string,
  assignmentId: string,
  note?: string
): Promise<CounterAssignmentItem> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/facilities/${encodeURIComponent(facilityId)}/counter-assignments/${encodeURIComponent(assignmentId)}/release`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ note: note || null }),
    }
  )
  return parseOrThrow<CounterAssignmentItem>(res, 'Unable to release counter assignment')
}
