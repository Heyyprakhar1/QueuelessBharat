import type {
  Location,
  MyActiveQueueSessionsResponse,
  OperatorDeskResponse,
  QueueSession,
  QueueStatusResponse,
  Service,
  UserQueueStatusResponse,
} from '../types/queue'
import { authenticatedFetch } from './auth'
import { API_BASE_URL, ApiError, parseRetryAfterSeconds } from './client'

async function throwQueueApiError(response: Response, fallback: string): Promise<never> {
  const errorBody = await response.json().catch(() => null)
  const detail = typeof errorBody?.detail === 'string' ? errorBody.detail : undefined
  throw new ApiError(
    response.status,
    detail || `${fallback}: HTTP ${response.status}`,
    detail,
    parseRetryAfterSeconds(response.headers.get('Retry-After'))
  )
}

/**
 * Fetches distinct cities with registered facilities.
 */
export async function fetchCities(): Promise<string[]> {
  const response = await authenticatedFetch(`${API_BASE_URL}/api/v1/locations/cities`, {
    headers: {
      Accept: 'application/json',
    },
  })
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to fetch cities')
  }
  return response.json()
}

/**
 * Fetches registered public service locations, optionally filtered by city.
 */
export async function fetchLocations(city?: string): Promise<Location[]> {
  const url = city
    ? `${API_BASE_URL}/api/v1/locations?city=${encodeURIComponent(city)}`
    : `${API_BASE_URL}/api/v1/locations`
  const response = await authenticatedFetch(url, {
    headers: {
      Accept: 'application/json',
    },
  })
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to fetch locations')
  }
  return response.json()
}

/**
 * Fetches services, optionally filtered by location ID.
 */
export async function fetchServices(locationId?: string): Promise<Service[]> {
  const url = locationId
    ? `${API_BASE_URL}/api/v1/services?location_id=${encodeURIComponent(locationId)}`
    : `${API_BASE_URL}/api/v1/services`
  const response = await authenticatedFetch(url, {
    headers: {
      Accept: 'application/json',
    },
  })
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to fetch services')
  }
  return response.json()
}

/**
 * Fetches queue state and deterministic wait projection for a specific service.
 */
export async function fetchQueueStatus(serviceId: string): Promise<QueueStatusResponse> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/services/${encodeURIComponent(serviceId)}/queue-status`,
    {
      headers: {
        Accept: 'application/json',
      },
    }
  )
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to fetch queue status')
  }
  return response.json()
}

/**
 * Checks in a citizen into a service queue (idempotent, authenticated).
 * @param serviceId Target service identifier
 * @param displayName Participant display name (defaults to account full name if omitted)
 * @param idempotencyKey Client deduplication key
 */
export async function checkInQueue(
  serviceId: string,
  displayName?: string,
  idempotencyKey?: string
): Promise<QueueSession> {
  const response = await authenticatedFetch(`${API_BASE_URL}/api/v1/queue/check-in`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    retryOn401: idempotencyKey ? 'idempotent' : 'none',
    idempotencyKey,
    body: JSON.stringify({
      service_id: serviceId,
      user_id: displayName || null,
      idempotency_key: idempotencyKey || null,
    }),
  })
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to check in')
  }
  return response.json()
}

/**
 * Fetches active queue sessions strictly owned by the authenticated caller (bounded, no-store).
 */
export async function fetchMyQueueSessions(options?: {
  includeRecentTerminal?: boolean
  limit?: number
  offset?: number
  signal?: AbortSignal
}): Promise<MyActiveQueueSessionsResponse> {
  const params = new URLSearchParams()
  if (options?.includeRecentTerminal) params.set('include_recent_terminal', 'true')
  if (options?.limit != null) params.set('limit', String(options.limit))
  if (options?.offset != null) params.set('offset', String(options.offset))
  const qs = params.toString()
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/queue/me/sessions${qs ? `?${qs}` : ''}`,
    {
      headers: {
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: options?.signal,
    }
  )
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to fetch active queue sessions')
  }
  return response.json()
}

/**
 * Fetches user-specific queue status including 1-based position and personal estimate.
 */
export async function fetchUserQueueStatus(sessionId: string): Promise<UserQueueStatusResponse> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/queue/${encodeURIComponent(sessionId)}/status`,
    {
      headers: {
        Accept: 'application/json',
      },
    }
  )
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to fetch ticket status')
  }
  return response.json()
}

/**
 * Calls the next FIFO waiting participant to the operator's counter (CALLED).
 */
export async function callNextParticipant(
  serviceId: string,
  counterId?: string,
  idempotencyKey?: string
): Promise<QueueSession | null> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/queue/services/${encodeURIComponent(serviceId)}/call-next`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      retryOn401: idempotencyKey ? 'idempotent' : 'none',
      idempotencyKey,
      body: JSON.stringify({
        counter_id: counterId || null,
        idempotency_key: idempotencyKey || null,
      }),
    }
  )
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to call next participant')
  }
  return response.json()
}

/**
 * Reserves a specific waiting participant at the operator's counter (CALLED).
 */
export async function callQueueSession(
  sessionId: string,
  counterId?: string,
  idempotencyKey?: string
): Promise<QueueSession> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/queue/${encodeURIComponent(sessionId)}/call`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      retryOn401: idempotencyKey ? 'idempotent' : 'none',
      idempotencyKey,
      body: JSON.stringify({
        counter_id: counterId || null,
        idempotency_key: idempotencyKey || null,
      }),
    }
  )
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to call participant')
  }
  return response.json()
}

/**
 * Returns a CALLED participant back to WAITING under audited recall policy.
 */
export async function recallQueueSession(
  sessionId: string,
  reason?: string,
  idempotencyKey?: string
): Promise<QueueSession> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/queue/${encodeURIComponent(sessionId)}/recall`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      retryOn401: idempotencyKey ? 'idempotent' : 'none',
      idempotencyKey,
      body: JSON.stringify({
        reason: reason || 'Returned to waiting queue by operator',
        reason_code: 'operator_recall',
        idempotency_key: idempotencyKey || null,
      }),
    }
  )
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to recall participant')
  }
  return response.json()
}

/**
 * Marks a CALLED participant as NO_SHOW (explicit operator confirmation only).
 */
export async function markNoShow(
  sessionId: string,
  reason?: string,
  idempotencyKey?: string
): Promise<QueueSession> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/queue/${encodeURIComponent(sessionId)}/no-show`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      retryOn401: idempotencyKey ? 'idempotent' : 'none',
      idempotencyKey,
      body: JSON.stringify({
        reason: reason || 'Participant absent after call',
        reason_code: 'participant_absent',
        idempotency_key: idempotencyKey || null,
      }),
    }
  )
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to mark no-show')
  }
  return response.json()
}

/**
 * Starts service for a waiting or called participant (operator desk action).
 */
export async function startService(
  sessionId: string,
  counterId?: string,
  idempotencyKey?: string
): Promise<QueueSession> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/queue/${encodeURIComponent(sessionId)}/start`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      retryOn401: idempotencyKey ? 'idempotent' : 'none',
      idempotencyKey,
      body: JSON.stringify({
        counter_id: counterId || null,
        idempotency_key: idempotencyKey || null,
      }),
    }
  )
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to start service')
  }
  return response.json()
}

/**
 * Completes service for an active participant (operator desk action).
 */
export async function completeService(
  sessionId: string,
  idempotencyKey?: string
): Promise<QueueSession> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/queue/${encodeURIComponent(sessionId)}/complete`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      retryOn401: idempotencyKey ? 'idempotent' : 'none',
      idempotencyKey,
      body: JSON.stringify({
        idempotency_key: idempotencyKey || null,
      }),
    }
  )
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to complete service')
  }
  return response.json()
}

/**
 * Cancels a queue session (citizen departure or abandonment).
 */
export async function cancelQueueSession(
  sessionId: string,
  reason?: string,
  idempotencyKey?: string
): Promise<QueueSession> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/queue/${encodeURIComponent(sessionId)}/cancel`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      retryOn401: idempotencyKey ? 'idempotent' : 'none',
      idempotencyKey,
      body: JSON.stringify({
        reason: reason || 'Citizen requested departure',
        idempotency_key: idempotencyKey || null,
      }),
    }
  )
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to cancel session')
  }
  return response.json()
}

/**
 * Fetches the operator desk state (service info, active seated session, waiting queue).
 */
export async function fetchOperatorDesk(
  serviceId?: string,
  signal?: AbortSignal
): Promise<OperatorDeskResponse> {
  const url = serviceId
    ? `${API_BASE_URL}/api/v1/queue/services/${encodeURIComponent(serviceId)}/desk`
    : `${API_BASE_URL}/api/v1/queue/operator/desk`
  const response = await authenticatedFetch(url, {
    headers: {
      Accept: 'application/json',
    },
    signal,
  })
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to fetch operator desk')
  }
  return response.json()
}

/**
 * Fetches waiting queue sessions for a specific service in arrival order.
 */
export async function fetchWaitingSessions(serviceId: string): Promise<QueueSession[]> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/queue/services/${encodeURIComponent(serviceId)}/waiting`,
    {
      headers: {
        Accept: 'application/json',
      },
    }
  )
  if (!response.ok) {
    await throwQueueApiError(response, 'Failed to fetch waiting sessions')
  }
  return response.json()
}
